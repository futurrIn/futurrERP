import type { VercelRequest, VercelResponse } from '@vercel/node';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { authenticateMcpRequest, sendMcpUnauthorized, type McpAuthContext } from './_lib/mcpAuth.js';
import {
  ALLOWED_GST_TYPES,
  logMcpCall,
  runCreateCustomer,
  runCreateQuotation,
  runGetQuotation,
  runGetQuotationPdf,
  runListQuotations,
  runSearchCustomers,
  runUpdateQuotation
} from './_lib/mcpQuotationService.js';

function createFuturrMcpServer(ctx: McpAuthContext): McpServer {
  const server = new McpServer({
    name: 'futurr-erp-quotations',
    version: '1.0.0'
  });

  // Helper to wrap tool execution with audit logging and safe error formatting
  const wrapTool = async <T>(
    toolName: string,
    fn: () => Promise<{ data: T; quotationId?: number | null; content?: any[] }>
  ) => {
    try {
      const outcome = await fn();
      await logMcpCall(ctx.adminClient, {
        userId: ctx.userId,
        userEmail: ctx.userEmail,
        toolName,
        quotationId: outcome.quotationId ?? null,
        success: true
      });
      return {
        content: outcome.content || [{ type: 'text' as const, text: JSON.stringify(outcome.data, null, 2) }]
      };
    } catch (err: any) {
      const message = err?.issues
        ? err.issues.map((i: any) => `${i.path?.join('.') || 'input'}: ${i.message}`).join('; ')
        : err?.message || 'Unexpected error';
      await logMcpCall(ctx.adminClient, {
        userId: ctx.userId,
        userEmail: ctx.userEmail,
        toolName,
        quotationId: null,
        success: false,
        errorMessage: message
      });
      return {
        isError: true,
        content: [{ type: 'text' as const, text: message }]
      };
    }
  };

  // 1. search_customers (read-only)
  server.registerTool(
    'search_customers',
    {
      title: 'Search Customers',
      description: 'Search existing customers by name, company, email, phone, or GSTIN.',
      inputSchema: {
        query: z.string().min(1).describe('Search text (name, company, email, phone, or GSTIN)')
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    async (args) =>
      wrapTool('search_customers', async () => {
        const data = await runSearchCustomers(ctx, args);
        return { data };
      })
  );

  // 2. create_customer
  server.registerTool(
    'create_customer',
    {
      title: 'Create Customer',
      description: 'Create a new customer record in Futurr ERP.',
      inputSchema: {
        name: z.string().min(1).describe('Customer full name'),
        company: z.string().optional().describe('Company or organization name'),
        phone: z.string().optional().describe('Phone number'),
        email: z.string().optional().describe('Email address'),
        address: z.string().optional().describe('Billing/street address'),
        gstin: z.string().optional().describe('GSTIN if applicable')
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
    },
    async (args) =>
      wrapTool('create_customer', async () => {
        const data = await runCreateCustomer(ctx, args);
        return { data };
      })
  );

  // 3. list_quotations (read-only)
  server.registerTool(
    'list_quotations',
    {
      title: 'List Quotations',
      description: 'List quotations with optional search text, date range, and limit.',
      inputSchema: {
        search: z.string().optional().describe('Filter by quotation number, customer, company, or item'),
        from_date: z.string().optional().describe('Start date (YYYY-MM-DD)'),
        to_date: z.string().optional().describe('End date (YYYY-MM-DD)'),
        limit: z.number().int().min(1).max(100).optional().describe('Max records to return (default 25)')
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    async (args) =>
      wrapTool('list_quotations', async () => {
        const data = await runListQuotations(ctx, args);
        return { data };
      })
  );

  // 4. get_quotation (read-only)
  server.registerTool(
    'get_quotation',
    {
      title: 'Get Quotation',
      description: 'Fetch full details of a quotation by numeric id or document_number.',
      inputSchema: {
        id: z.number().int().positive().optional().describe('Numeric quotation ID'),
        document_number: z.string().optional().describe('Quotation number, e.g. QUO-FUT-1001')
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    async (args) =>
      wrapTool('get_quotation', async () => {
        const data = await runGetQuotation(ctx, args);
        return { data, quotationId: data.quotation.id };
      })
  );

  // 5. create_quotation (never accepts total or document_number!)
  server.registerTool(
    'create_quotation',
    {
      title: 'Create Quotation',
      description:
        'Create a new quotation. Totals, GST, and the sequential quotation number are calculated automatically by the server. Never pass totals or quotation numbers.',
      inputSchema: {
        customer_id: z.string().optional().describe('Existing customer UUID'),
        customer: z
          .object({
            name: z.string().min(1),
            company: z.string().optional(),
            phone: z.string().optional(),
            email: z.string().optional(),
            address: z.string().optional(),
            gstin: z.string().optional()
          })
          .optional()
          .describe('New customer details (use instead of customer_id)'),
        event_date: z.string().optional().describe('Event / due date (YYYY-MM-DD)'),
        venue: z.string().optional().describe('Event or delivery venue'),
        items: z
          .array(
            z.object({
              description: z.string().min(1),
              category: z.string().optional(),
              quantity: z.number().positive(),
              rate: z.number().min(0)
            })
          )
          .min(1)
          .describe('Line items (non-empty; rates non-negative)'),
        transport: z.number().min(0).optional().describe('Transport & logistics charges (>= 0)'),
        discount: z.number().min(0).optional().describe('Discount amount (>= 0)'),
        gst_type: z.enum(ALLOWED_GST_TYPES).describe('Must be one of: not_applicable, cgst_sgst, igst'),
        terms: z.string().optional().describe('Terms and conditions text'),
        idempotency_key: z.string().optional().describe('Optional unique key so retries do not create duplicates')
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    async (args) =>
      wrapTool('create_quotation', async () => {
        const res = await runCreateQuotation(ctx, args);
        return {
          quotationId: res.quotationId,
          data: {
            deduplicated: res.deduplicated,
            quotation: res.quotation
          }
        };
      })
  );

  // 6. update_quotation (blocks converted invoices; never accepts total or document_number!)
  server.registerTool(
    'update_quotation',
    {
      title: 'Update Quotation',
      description:
        'Update selected fields on an unconverted quotation, recompute totals/GST server-side, and generate a new PDF version. Blocked if already converted to an invoice.',
      inputSchema: {
        id: z.number().int().positive().describe('Numeric quotation ID to update'),
        customer_id: z.string().optional().describe('Updated customer UUID'),
        customer: z
          .object({
            name: z.string().min(1),
            company: z.string().optional(),
            phone: z.string().optional(),
            email: z.string().optional(),
            address: z.string().optional(),
            gstin: z.string().optional()
          })
          .optional()
          .describe('New customer details to link'),
        event_date: z.string().optional().describe('Event / due date (YYYY-MM-DD)'),
        venue: z.string().optional().describe('Event or delivery venue'),
        items: z
          .array(
            z.object({
              description: z.string().min(1),
              category: z.string().optional(),
              quantity: z.number().positive(),
              rate: z.number().min(0)
            })
          )
          .min(1)
          .optional()
          .describe('Full replacement line items list'),
        transport: z.number().min(0).optional().describe('Transport & logistics charges (>= 0)'),
        discount: z.number().min(0).optional().describe('Discount amount (>= 0)'),
        gst_type: z.enum(ALLOWED_GST_TYPES).optional().describe('One of: not_applicable, cgst_sgst, igst'),
        terms: z.string().optional().describe('Terms and conditions text')
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
    },
    async (args) =>
      wrapTool('update_quotation', async () => {
        const res = await runUpdateQuotation(ctx, args);
        return {
          quotationId: res.quotationId,
          data: { quotation: res.quotation }
        };
      })
  );

  // 7. get_quotation_pdf (read-only) — returns embedded base64 PDF resource AND 10-minute signed URL
  server.registerTool(
    'get_quotation_pdf',
    {
      title: 'Get Quotation PDF',
      description:
        'Return the real A4 quotation PDF as an embedded application/pdf resource (base64) with its filename, plus a signed download link that expires in 10 minutes.',
      inputSchema: {
        id: z.number().int().positive().optional().describe('Numeric quotation ID'),
        document_number: z.string().optional().describe('Quotation number, e.g. QUO-FUT-1001')
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    async (args) =>
      wrapTool('get_quotation_pdf', async () => {
        const pdf = await runGetQuotationPdf(ctx, args);
        return {
          quotationId: pdf.quotationId,
          data: pdf,
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(
                {
                  quotation_id: pdf.quotationId,
                  document_number: pdf.documentNumber,
                  filename: pdf.filename,
                  pdf_version: pdf.pdfVersion,
                  signed_url: pdf.signedUrl,
                  expires_in_seconds: pdf.expiresIn
                },
                null,
                2
              )
            },
            {
              type: 'resource' as const,
              resource: {
                uri: `futurr://quotations/${pdf.quotationId}/${encodeURIComponent(pdf.filename)}`,
                mimeType: 'application/pdf',
                blob: pdf.base64
              }
            }
          ]
        };
      })
  );

  return server;
}

/**
 * Remote MCP Server endpoint using official @modelcontextprotocol/sdk Streamable HTTP (stateless).
 * Protected by OAuth 2.1 Bearer access tokens (RFC 9728 discovery challenge on 401).
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, Last-Event-ID');
  res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate, Mcp-Session-Id');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  // Strictly refuse any unauthenticated request before opening MCP transport
  const authCtx = await authenticateMcpRequest(req);
  if (!authCtx) {
    return sendMcpUnauthorized(req, res, 'Valid OAuth 2.1 Bearer token required for /api/mcp');
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed. Stateless Streamable HTTP accepts POST.' },
      id: null
    });
  }

  const server = createFuturrMcpServer(authCtx);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined
  });

  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req as any, res as any, req.body);
  } catch (err: any) {
    console.error('[api/mcp] Transport error:', err?.message || err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal MCP server error' },
        id: null
      });
    }
  }
}

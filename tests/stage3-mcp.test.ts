import { describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import {
  authenticateMcpRequest,
  isAllowedRedirectUri,
  sendMcpUnauthorized,
  sha256Base64Url,
  verifyPkceS256
} from '../api/_lib/mcpAuth';
import {
  CreateQuotationInputSchema,
  UpdateQuotationInputSchema,
  isQuotationConvertedToInvoice,
  runCreateQuotation,
  runUpdateQuotation
} from '../api/_lib/mcpQuotationService';

describe('Stage 3: OAuth 2.1 & MCP security helpers', () => {
  it('validates PKCE S256 strictly', () => {
    const verifier = crypto.randomBytes(48).toString('base64url');
    const challenge = sha256Base64Url(verifier);

    expect(verifyPkceS256(verifier, challenge)).toBe(true);
    expect(verifyPkceS256(verifier + 'x', challenge)).toBe(false);
    expect(verifyPkceS256('too-short', challenge)).toBe(false);
  });

  it('validates OAuth redirect URIs (HTTPS or localhost only, no wildcards/fragments)', () => {
    expect(isAllowedRedirectUri('https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(isAllowedRedirectUri('http://localhost:6274/oauth/callback')).toBe(true);
    expect(isAllowedRedirectUri('http://127.0.0.1:6274/callback')).toBe(true);

    expect(isAllowedRedirectUri('http://evil.example.com/callback')).toBe(false);
    expect(isAllowedRedirectUri('https://*.example.com/callback')).toBe(false);
    expect(isAllowedRedirectUri('https://example.com/cb#frag')).toBe(false);
    expect(isAllowedRedirectUri('javascript:alert(1)')).toBe(false);
  });

  it('refuses unauthenticated MCP requests with 401 and RFC 9728 WWW-Authenticate header', async () => {
    const req: any = {
      headers: { host: 'futurr-erp.vercel.app', 'x-forwarded-proto': 'https' },
      query: { token: 'secret-in-url-must-be-ignored' }
    };
    expect(await authenticateMcpRequest(req)).toBeNull();

    const headers: Record<string, string> = {};
    let statusCode = 0;
    let body: any = null;
    const res: any = {
      setHeader: (k: string, v: string) => {
        headers[k.toLowerCase()] = v;
      },
      status: (code: number) => {
        statusCode = code;
        return res;
      },
      json: (payload: any) => {
        body = payload;
        return res;
      }
    };

    sendMcpUnauthorized(req, res, 'Token missing');
    expect(statusCode).toBe(401);
    expect(headers['www-authenticate']).toContain(
      'resource_metadata="https://futurr-erp.vercel.app/.well-known/oauth-protected-resource"'
    );
    expect(headers['www-authenticate']).toContain('scope="mcp:quotations"');
    expect(body.error).toBe('unauthorized');
  });
});

describe('Stage 3: MCP input validation & business rules', () => {
  const validItem = { description: 'Unitree G1 Rental', category: 'Robot Rental', quantity: 1, rate: 90000 };

  it('accepts only not_applicable, cgst_sgst, or igst for gst_type', () => {
    for (const gst_type of ['not_applicable', 'cgst_sgst', 'igst'] as const) {
      const parsed = CreateQuotationInputSchema.safeParse({
        customer: { name: 'Asha' },
        items: [validItem],
        gst_type
      });
      expect(parsed.success).toBe(true);
    }

    for (const bad of ['exempt', 'none', 'vat', '18%']) {
      const parsed = CreateQuotationInputSchema.safeParse({
        customer: { name: 'Asha' },
        items: [validItem],
        gst_type: bad
      });
      expect(parsed.success).toBe(false);
    }
  });

  it('rejects empty items, negative rates/transport/discount, and spoofed total/number', () => {
    expect(
      CreateQuotationInputSchema.safeParse({
        customer: { name: 'Asha' },
        items: [],
        gst_type: 'not_applicable'
      }).success
    ).toBe(false);

    expect(
      CreateQuotationInputSchema.safeParse({
        customer: { name: 'Asha' },
        items: [{ ...validItem, rate: -100 }],
        gst_type: 'cgst_sgst'
      }).success
    ).toBe(false);

    expect(
      CreateQuotationInputSchema.safeParse({
        customer: { name: 'Asha' },
        items: [validItem],
        transport: -50,
        gst_type: 'igst'
      }).success
    ).toBe(false);

    expect(
      CreateQuotationInputSchema.safeParse({
        customer: { name: 'Asha' },
        items: [validItem],
        discount: -1,
        gst_type: 'igst'
      }).success
    ).toBe(false);

    // Caller must never pass total or document_number
    expect(
      CreateQuotationInputSchema.safeParse({
        customer: { name: 'Asha' },
        items: [validItem],
        gst_type: 'cgst_sgst',
        total: 100
      }).success
    ).toBe(false);

    expect(
      UpdateQuotationInputSchema.safeParse({
        id: 1,
        document_number: 'QUO-FUT-9999'
      }).success
    ).toBe(false);

    expect(
      UpdateQuotationInputSchema.safeParse({
        id: 1,
        items: []
      }).success
    ).toBe(false);
  });

  it('detects and blocks updates to quotations already converted to an invoice', async () => {
    const mockClient: any = {
      from: (table: string) => {
        if (table === 'sales') {
          return {
            select: () => ({
              eq: (col: string, val: any) => {
                if (col === 'id') {
                  return {
                    maybeSingle: async () => ({
                      data: {
                        id: val,
                        project_name: 'QUO-FUT-1001',
                        status: 'Quotation',
                        dynamic_fields: { mode: 'quotation', items: [{ name: 'Bot', quantity: 1, rate: 1000 }] }
                      },
                      error: null
                    })
                  };
                }
                // sourceQuotationId lookup -> returns linked invoice!
                return {
                  limit: async () => ({ data: [{ id: 99 }], error: null })
                };
              }
            })
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      }
    };

    const converted = await isQuotationConvertedToInvoice(mockClient, {
      id: 10,
      status: 'Quotation',
      dynamic_fields: { mode: 'quotation' }
    });
    expect(converted).toBe(true);

    const ctx: any = {
      userId: 'u1',
      userEmail: 'admin@futurr.in',
      userName: 'Admin',
      role: 'Admin',
      clientId: 'c1',
      scope: 'mcp:quotations',
      adminClient: mockClient
    };

    await expect(runUpdateQuotation(ctx, { id: 10, transport: 500 })).rejects.toThrow(
      /already been converted to an invoice/i
    );
  });

  it('returns existing quotation on create_quotation idempotency_key retry without calling insert', async () => {
    const insertSpy = vi.fn();
    const mockClient: any = {
      from: (table: string) => {
        if (table === 'mcp_idempotency_keys') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: { quotation_id: 42 }, error: null })
                })
              })
            })
          };
        }
        if (table === 'sales') {
          return {
            insert: insertSpy,
            select: () => ({
              eq: (col: string) => {
                if (col === 'id') {
                  return {
                    maybeSingle: async () => ({
                      data: {
                        id: 42,
                        project_name: 'QUO-FUT-1042',
                        status: 'Quotation',
                        customer_id: 'cust-1',
                        created_at: '2026-12-26T10:00:00Z',
                        customers: { id: 'cust-1', name: 'Asha' },
                        dynamic_fields: {
                          documentNumber: 'QUO-FUT-1042',
                          mode: 'quotation',
                          items: [{ name: 'Bot', quantity: 1, rate: 50000 }],
                          transportCharges: 5000,
                          discount: 2000,
                          gstType: 'igst',
                          gstRate: 18
                        }
                      },
                      error: null
                    })
                  };
                }
                return { limit: async () => ({ data: [], error: null }) };
              }
            })
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      }
    };

    const ctx: any = {
      userId: 'u1',
      userEmail: 'admin@futurr.in',
      userName: 'Admin',
      role: 'Admin',
      clientId: 'c1',
      scope: 'mcp:quotations',
      adminClient: mockClient
    };

    const res = await runCreateQuotation(ctx, {
      customer_id: '11111111-1111-4111-8111-111111111111',
      items: [{ description: 'Bot', quantity: 1, rate: 50000 }],
      gst_type: 'igst',
      idempotency_key: 'retry-key-123'
    });

    expect(res.deduplicated).toBe(true);
    expect(res.quotation.document_number).toBe('QUO-FUT-1042');
    expect(res.quotation.total).toBe(62540); // (50000 + 5000 - 2000) * 1.18
    expect(insertSpy).not.toHaveBeenCalled();
  });
});

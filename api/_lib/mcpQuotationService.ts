import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  DEFAULT_GST_RATE,
  DEFAULT_QUOTATION_TERMS,
  calculateTotals,
  isQuotationSaleRecord,
  isReceiptWordingTerms,
  normalizeCompanyAddress,
  normalizeCompanyName,
  normalizeGstType,
  normalizeLineItems,
  resolveSaleCustomerCompany,
  resolveSaleCustomerName,
  toExternalGstType
} from '../../shared/quotation.js';
import {
  generateAndStoreQuotationPdf,
  getSignedQuotationPdfUrl,
  renderQuotationPdfById
} from './quotationPdfService.js';
import type { McpAuthContext } from './mcpAuth.js';

export const ALLOWED_GST_TYPES = ['not_applicable', 'cgst_sgst', 'igst'] as const;

export const McpItemSchema = z
  .object({
    description: z.string().trim().min(1, 'Each item must have a non-empty description.').max(500),
    category: z.string().trim().max(120).optional().default('Service'),
    quantity: z.number().finite().positive('Item quantity must be greater than 0.'),
    rate: z.number().finite().min(0, 'Item rate cannot be negative.')
  })
  .strict();

export const InlineCustomerSchema = z
  .object({
    name: z.string().trim().min(1, 'Customer name is required.').max(200),
    company: z.string().trim().max(200).optional(),
    phone: z.string().trim().max(50).optional(),
    email: z.string().trim().email('Invalid customer email address.').optional().or(z.literal('')),
    address: z.string().trim().max(500).optional(),
    gstin: z.string().trim().max(30).optional()
  })
  .strict();

export const SearchCustomersInputSchema = z
  .object({
    query: z.string().trim().min(1, 'Search query is required.').max(200)
  })
  .strict();

export const CreateCustomerInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Customer name is required.').max(200),
    company: z.string().trim().max(200).optional(),
    phone: z.string().trim().max(50).optional(),
    email: z.string().trim().email('Invalid email address.').optional().or(z.literal('')),
    address: z.string().trim().max(500).optional(),
    gstin: z.string().trim().max(30).optional()
  })
  .strict();

export const ListQuotationsInputSchema = z
  .object({
    search: z.string().trim().max(200).optional(),
    from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'from_date must be YYYY-MM-DD').optional(),
    to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'to_date must be YYYY-MM-DD').optional(),
    limit: z.number().int().min(1).max(100).optional().default(25)
  })
  .strict();

export const GetQuotationInputSchema = z
  .object({
    id: z.number().int().positive().optional(),
    document_number: z.string().trim().min(1).max(80).optional()
  })
  .strict()
  .refine((v) => v.id !== undefined || v.document_number !== undefined, {
    message: 'Provide either id or document_number.'
  });

export const CreateQuotationInputSchema = z
  .object({
    customer_id: z.string().uuid('customer_id must be a valid UUID.').optional(),
    customer: InlineCustomerSchema.optional(),
    event_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'event_date must be YYYY-MM-DD').optional(),
    venue: z.string().trim().max(400).optional(),
    items: z.array(McpItemSchema).min(1, 'At least one line item is required.'),
    transport: z.number().finite().min(0, 'Transport cannot be negative.').optional().default(0),
    discount: z.number().finite().min(0, 'Discount cannot be negative.').optional().default(0),
    gst_type: z.enum(ALLOWED_GST_TYPES, {
      message: 'gst_type must be one of: not_applicable, cgst_sgst, igst.'
    }),
    terms: z.string().trim().max(2000).optional(),
    idempotency_key: z.string().trim().min(1).max(120).optional()
  })
  .strict()
  .refine((v) => Boolean(v.customer_id || v.customer), {
    message: 'Provide either customer_id or customer details.'
  });

export const UpdateQuotationInputSchema = z
  .object({
    id: z.number().int().positive('Quotation id must be a positive integer.'),
    customer_id: z.string().uuid('customer_id must be a valid UUID.').optional(),
    customer: InlineCustomerSchema.optional(),
    event_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'event_date must be YYYY-MM-DD').optional(),
    venue: z.string().trim().max(400).optional(),
    items: z.array(McpItemSchema).min(1, 'Items list cannot be empty when provided.').optional(),
    transport: z.number().finite().min(0, 'Transport cannot be negative.').optional(),
    discount: z.number().finite().min(0, 'Discount cannot be negative.').optional(),
    gst_type: z
      .enum(ALLOWED_GST_TYPES, {
        message: 'gst_type must be one of: not_applicable, cgst_sgst, igst.'
      })
      .optional(),
    terms: z.string().trim().max(2000).optional()
  })
  .strict();

export const GetQuotationPdfInputSchema = GetQuotationInputSchema;

export interface FormattedQuotation {
  id: number;
  document_number: string;
  status: string;
  converted_to_invoice: boolean;
  issue_date: string;
  event_date: string;
  venue: string;
  customer: {
    id: string | null;
    name: string;
    company: string;
    phone: string;
    email: string;
    address: string;
    gstin: string;
  };
  items: Array<{
    description: string;
    category: string;
    quantity: number;
    rate: number;
    amount: number;
  }>;
  subtotal: number;
  transport: number;
  discount: number;
  taxable_amount: number;
  gst_type: 'not_applicable' | 'cgst_sgst' | 'igst';
  gst_rate: number;
  cgst: number;
  sgst: number;
  igst: number;
  total_tax: number;
  total: number;
  terms: string;
  pdf_path: string | null;
  pdf_version: number;
  pdf_generated_at: string | null;
  pdf_error?: string;
}

/**
 * Audit logger for every MCP tool invocation. Never logs bank details or tokens.
 */
export async function logMcpCall(
  adminClient: SupabaseClient,
  params: {
    userId: string;
    userEmail: string;
    toolName: string;
    quotationId?: number | null;
    success: boolean;
    errorMessage?: string | null;
  }
): Promise<void> {
  try {
    await adminClient.from('mcp_audit_logs').insert([
      {
        user_id: params.userId,
        user_email: params.userEmail || null,
        tool_name: params.toolName,
        quotation_id: params.quotationId ?? null,
        success: params.success,
        error_message: params.errorMessage ? String(params.errorMessage).slice(0, 500) : null
      }
    ]);
  } catch (err: any) {
    // Do not mask the primary tool response if audit insert fails, but emit server error log
    console.error('[mcp-audit] Failed to write audit log:', err?.message || err);
  }
}

function escapePostgrestLike(raw: string): string {
  return raw.replace(/[%,()]/g, ' ').trim();
}

export async function isQuotationConvertedToInvoice(
  adminClient: SupabaseClient,
  sale: any
): Promise<boolean> {
  if (!sale) return false;
  if (!isQuotationSaleRecord(sale) && (sale.dynamic_fields?.mode === 'invoice' || sale.status !== 'Quotation')) {
    return true;
  }
  const { data: linked } = await adminClient
    .from('sales')
    .select('id')
    .eq('dynamic_fields->>sourceQuotationId', String(sale.id))
    .limit(1);
  return Array.isArray(linked) && linked.length > 0;
}

function formatQuotationResponse(
  sale: any,
  converted: boolean,
  pdfError?: string
): FormattedQuotation {
  const df = sale?.dynamic_fields || {};
  const fullDoc = df.fullDocData || {};
  const rawItems = Array.isArray(df.items) ? df.items : [];
  const normalizedItems = normalizeLineItems(rawItems);
  const internalGstType = normalizeGstType(df.gstType || (Number(sale?.tax) > 0 ? 'cgst_sgst' : 'exempt'));
  const gstRate = Number(df.gstRate ?? fullDoc.gstRate) || DEFAULT_GST_RATE;
  const transport = Number(df.transportCharges ?? fullDoc.transportCharges) || 0;
  const discount = Number(df.discount ?? sale?.discount) || 0;

  const totals = calculateTotals({
    items: normalizedItems,
    transportCharges: transport,
    discount,
    gstType: internalGstType,
    gstRate
  });

  const customerAddress =
    sale?.customers?.dynamic_fields?.address ||
    df.customerAddress ||
    fullDoc.customerAddress ||
    df.venue ||
    '';

  const result: FormattedQuotation = {
    id: sale.id,
    document_number: String(df.documentNumber || sale.project_name || `QUO-${sale.id}`),
    status: sale.status || 'Quotation',
    converted_to_invoice: converted,
    issue_date: String(df.issueDate || sale.created_at?.split('T')[0] || ''),
    event_date: String(df.dueDate || fullDoc.dueDate || ''),
    venue: String(df.venue || fullDoc.venue || ''),
    customer: {
      id: sale.customer_id || null,
      name: resolveSaleCustomerName(sale),
      company: resolveSaleCustomerCompany(sale),
      phone: String(sale.customers?.phone || df.customerPhone || fullDoc.customerPhone || ''),
      email: String(sale.customers?.email || df.customerEmail || fullDoc.customerEmail || ''),
      address: String(customerAddress),
      gstin: String(sale.customers?.gst || df.customerGst || fullDoc.customerGst || '')
    },
    items: normalizedItems.map((it) => ({
      description: it.name,
      category: it.category,
      quantity: it.quantity,
      rate: it.rate,
      amount: it.amount
    })),
    subtotal: totals.subtotal,
    transport: totals.transportCharges,
    discount: totals.discount,
    taxable_amount: totals.taxableAmount,
    gst_type: toExternalGstType(internalGstType),
    gst_rate: internalGstType === 'exempt' ? 0 : gstRate,
    cgst: totals.cgst,
    sgst: totals.sgst,
    igst: totals.igst,
    total_tax: totals.totalTax,
    total: totals.grandTotal,
    terms: String(df.termsAndConditions || fullDoc.termsAndConditions || ''),
    pdf_path: sale.pdf_path ?? null,
    pdf_version: Number(sale.pdf_version) || 0,
    pdf_generated_at: sale.pdf_generated_at ?? null
  };

  if (pdfError) {
    result.pdf_error = pdfError;
  }
  return result;
}

async function resolveQuotationRow(
  adminClient: SupabaseClient,
  lookup: { id?: number; document_number?: string }
): Promise<any> {
  if (lookup.id !== undefined) {
    const { data, error } = await adminClient
      .from('sales')
      .select('*, customers(*)')
      .eq('id', lookup.id)
      .maybeSingle();
    if (error) throw new Error(`Database error loading quotation: ${error.message}`);
    if (!data) throw new Error(`Quotation with id ${lookup.id} not found.`);
    return data;
  }

  const docNum = String(lookup.document_number || '').trim();
  if (!docNum) throw new Error('Provide either id or document_number.');

  const { data, error } = await adminClient
    .from('sales')
    .select('*, customers(*)')
    .or(`project_name.eq.${docNum},dynamic_fields->>documentNumber.eq.${docNum}`)
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(`Database error loading quotation ${docNum}: ${error.message}`);
  if (!data) throw new Error(`Quotation "${docNum}" not found.`);
  return data;
}

export async function runSearchCustomers(ctx: McpAuthContext, rawInput: unknown) {
  const input = SearchCustomersInputSchema.parse(rawInput);
  const safe = escapePostgrestLike(input.query);
  if (!safe) {
    throw new Error('Search query must contain alphanumeric characters.');
  }

  const { data, error } = await ctx.adminClient
    .from('customers')
    .select('id, name, company, phone, email, gst, dynamic_fields, created_at')
    .or(`name.ilike.%${safe}%,company.ilike.%${safe}%,email.ilike.%${safe}%,phone.ilike.%${safe}%,gst.ilike.%${safe}%`)
    .order('created_at', { ascending: false })
    .limit(20);

  if (error) throw new Error(`Customer search failed: ${error.message}`);

  return {
    customers: (data || []).map((c: any) => ({
      id: c.id,
      name: c.name || '',
      company: c.company || '',
      phone: c.phone || '',
      email: c.email || '',
      address: c.dynamic_fields?.address || '',
      gstin: c.gst || ''
    })),
    count: (data || []).length
  };
}

export async function runCreateCustomer(ctx: McpAuthContext, rawInput: unknown) {
  const input = CreateCustomerInputSchema.parse(rawInput);

  const payload = {
    name: input.name,
    company: input.company || null,
    phone: input.phone || null,
    email: input.email || null,
    gst: input.gstin || null,
    customer_type: input.company ? 'Business' : 'Individual',
    dynamic_fields: input.address ? { address: input.address } : {}
  };

  const { data, error } = await ctx.adminClient
    .from('customers')
    .insert([payload])
    .select('id, name, company, phone, email, gst, dynamic_fields, created_at')
    .single();

  if (error) throw new Error(`Failed to create customer: ${error.message}`);

  return {
    id: data.id,
    name: data.name || '',
    company: data.company || '',
    phone: data.phone || '',
    email: data.email || '',
    address: data.dynamic_fields?.address || '',
    gstin: data.gst || ''
  };
}

export async function runListQuotations(ctx: McpAuthContext, rawInput: unknown) {
  const input = ListQuotationsInputSchema.parse(rawInput || {});

  let query = ctx.adminClient
    .from('sales')
    .select(
      'id, customer_id, category, service_product, project_name, amount, discount, tax, final_amount, status, created_at, pdf_path, pdf_version, pdf_generated_at, df_customer_name:dynamic_fields->>customerName, df_customer_company:dynamic_fields->>customerCompany, df_mode:dynamic_fields->>mode, df_doc_number:dynamic_fields->>documentNumber, df_issue_date:dynamic_fields->>issueDate, df_due_date:dynamic_fields->>dueDate, df_full_customer_name:dynamic_fields->fullDocData->>customerName, df_full_customer_company:dynamic_fields->fullDocData->>customerCompany, customers(id, name, company)'
    )
    .or('status.eq.Quotation,dynamic_fields->>mode.eq.quotation,project_name.ilike.QUO-%')
    .order('created_at', { ascending: false })
    .limit(Math.min(200, input.limit * 2));

  if (input.from_date) {
    query = query.gte('created_at', `${input.from_date}T00:00:00Z`);
  }
  if (input.to_date) {
    query = query.lte('created_at', `${input.to_date}T23:59:59Z`);
  }

  const { data, error } = await query;
  if (error) throw new Error(`Failed to list quotations: ${error.message}`);

  const searchLower = input.search?.toLowerCase() || '';
  const filtered = (data || [])
    .filter((row: any) => isQuotationSaleRecord(row))
    .filter((row: any) => {
      if (!searchLower) return true;
      const docNum = String(row.df_doc_number || row.project_name || '').toLowerCase();
      const custName = resolveSaleCustomerName(row).toLowerCase();
      const custComp = resolveSaleCustomerCompany(row).toLowerCase();
      const svc = String(row.service_product || '').toLowerCase();
      return (
        docNum.includes(searchLower) ||
        custName.includes(searchLower) ||
        custComp.includes(searchLower) ||
        svc.includes(searchLower)
      );
    })
    .slice(0, input.limit);

  return {
    quotations: filtered.map((q: any) => ({
      id: q.id,
      document_number: String(q.df_doc_number || q.project_name || `QUO-${q.id}`),
      customer_name: resolveSaleCustomerName(q),
      customer_company: resolveSaleCustomerCompany(q),
      issue_date: q.df_issue_date || q.created_at?.split('T')[0] || '',
      event_date: q.df_due_date || '',
      total: Number(q.final_amount) || 0,
      status: q.status,
      pdf_version: Number(q.pdf_version) || 0,
      has_pdf: Boolean(q.pdf_path)
    })),
    count: filtered.length
  };
}

export async function runGetQuotation(ctx: McpAuthContext, rawInput: unknown) {
  const input = GetQuotationInputSchema.parse(rawInput);
  const sale = await resolveQuotationRow(ctx.adminClient, input);
  const converted = await isQuotationConvertedToInvoice(ctx.adminClient, sale);
  return { quotation: formatQuotationResponse(sale, converted) };
}

export async function runCreateQuotation(
  ctx: McpAuthContext,
  rawInput: unknown
): Promise<{ quotation: FormattedQuotation; quotationId: number; deduplicated: boolean }> {
  const input = CreateQuotationInputSchema.parse(rawInput);

  // Idempotency check so retries never create duplicates
  if (input.idempotency_key) {
    const { data: existingKey } = await ctx.adminClient
      .from('mcp_idempotency_keys')
      .select('quotation_id')
      .eq('user_id', ctx.userId)
      .eq('idempotency_key', input.idempotency_key)
      .maybeSingle();

    if (existingKey?.quotation_id) {
      const existingSale = await resolveQuotationRow(ctx.adminClient, { id: existingKey.quotation_id });
      const converted = await isQuotationConvertedToInvoice(ctx.adminClient, existingSale);
      return {
        quotation: formatQuotationResponse(existingSale, converted),
        quotationId: existingSale.id,
        deduplicated: true
      };
    }
  }

  // Resolve or create customer record
  let customerRow: any = null;
  if (input.customer_id) {
    const { data: found, error: findErr } = await ctx.adminClient
      .from('customers')
      .select('*')
      .eq('id', input.customer_id)
      .maybeSingle();
    if (findErr || !found) {
      throw new Error(`Customer ${input.customer_id} not found.`);
    }
    customerRow = found;
  } else if (input.customer) {
    customerRow = await runCreateCustomer(ctx, input.customer);
  }

  // Always allocate quotation number from DB sequence (never from caller)
  const { data: docNumber, error: seqErr } = await ctx.adminClient.rpc('next_document_number', {
    p_mode: 'quotation'
  });
  if (seqErr || !docNumber) {
    throw new Error(`Failed to allocate sequential quotation number: ${seqErr?.message || 'Empty response'}`);
  }

  // Fetch non-secret branding defaults from settings
  const { data: settings } = await ctx.adminClient
    .from('settings')
    .select('id, "companyName", "companyAddress", tagline, bank_name, bank_account, bank_ifsc, bank_upi, bank_accounts, doc_defaults')
    .eq('id', 1)
    .maybeSingle();

  const normalizedItems = normalizeLineItems(input.items);
  const internalGstType = normalizeGstType(input.gst_type);
  const gstRate = DEFAULT_GST_RATE;
  const totals = calculateTotals({
    items: normalizedItems,
    transportCharges: input.transport,
    discount: input.discount,
    gstType: internalGstType,
    gstRate
  });

  const today = new Date().toISOString().split('T')[0];
  const eventDate = input.event_date || today;
  const custAddr = customerRow?.dynamic_fields?.address || customerRow?.address || input.customer?.address || '';
  const venue = input.venue || custAddr || '';
  const companyName = normalizeCompanyName(settings?.companyName);
  const companyAddress = normalizeCompanyAddress(settings?.companyAddress);

  const defaultBank =
    Array.isArray(settings?.bank_accounts) && settings.bank_accounts.length > 0
      ? settings.bank_accounts.find((b: any) => b.isDefault) || settings.bank_accounts[0]
      : null;

  const bankDetails = defaultBank
    ? {
        id: defaultBank.id,
        label: defaultBank.label,
        bankName: defaultBank.bankName,
        accountNumber: defaultBank.accountNumber,
        ifsc: defaultBank.ifsc,
        accountHolder: defaultBank.accountHolder || companyName,
        upiId: defaultBank.upiId
      }
    : {
        bankName: settings?.bank_name || '',
        accountNumber: settings?.bank_account || '',
        ifsc: settings?.bank_ifsc || '',
        accountHolder: companyName,
        upiId: settings?.bank_upi || ''
      };

  const rawDefaultTerms = settings?.doc_defaults?.termsAndConditions;
  const termsText =
    input.terms ||
    (rawDefaultTerms && !isReceiptWordingTerms(rawDefaultTerms) ? rawDefaultTerms : DEFAULT_QUOTATION_TERMS);

  const dynamicFields = {
    documentNumber: docNumber,
    mode: 'quotation',
    issueDate: today,
    dueDate: eventDate,
    customerName: customerRow?.name || input.customer?.name || '',
    customerCompany: customerRow?.company || input.customer?.company || '',
    customerAddress: custAddr,
    companyAddress,
    customerEmail: customerRow?.email || input.customer?.email || '',
    customerPhone: customerRow?.phone || input.customer?.phone || '',
    customerGst: customerRow?.gst || customerRow?.gstin || input.customer?.gstin || '',
    venue,
    bookingRef: '',
    items: normalizedItems,
    transportCharges: totals.transportCharges,
    discount: totals.discount,
    gstType: internalGstType,
    gstRate,
    signatoryName: settings?.doc_defaults?.signatoryName || 'Albin - Operations Lead',
    signatoryDesignation:
      settings?.doc_defaults?.signatoryDesignation || `Authorized Signatory, ${companyName}`,
    termsAndConditions: termsText,
    bankDetails
  };

  const { data: inserted, error: insErr } = await ctx.adminClient
    .from('sales')
    .insert([
      {
        customer_id: customerRow?.id || null,
        category: 'Quotation / Proposal',
        service_product: normalizedItems.map((i) => i.name).join(', '),
        project_name: docNumber,
        amount: totals.subtotal,
        discount: totals.discount,
        tax: totals.totalTax,
        final_amount: totals.grandTotal,
        status: 'Quotation',
        dynamic_fields: dynamicFields,
        created_by: ctx.userId
      }
    ])
    .select('*, customers(*)')
    .single();

  if (insErr) {
    throw new Error(`Failed to save quotation: ${insErr.message}`);
  }

  if (input.idempotency_key) {
    await ctx.adminClient.from('mcp_idempotency_keys').insert([
      {
        idempotency_key: input.idempotency_key,
        user_id: ctx.userId,
        quotation_id: inserted.id
      }
    ]);
  }

  // Generate PDF v1 on the server (quotation remains saved if PDF generation fails)
  let pdfError: string | undefined;
  let finalRow = inserted;
  try {
    const pdfRes = await generateAndStoreQuotationPdf(ctx.adminClient, inserted.id, ctx.baseUrl);
    finalRow = {
      ...inserted,
      pdf_path: pdfRes.pdfPath,
      pdf_version: pdfRes.pdfVersion,
      pdf_generated_at: pdfRes.pdfGeneratedAt
    };
  } catch (err: any) {
    pdfError = err?.message || 'PDF generation failed';
  }

  return {
    quotation: formatQuotationResponse(finalRow, false, pdfError),
    quotationId: inserted.id,
    deduplicated: false
  };
}

export async function runUpdateQuotation(
  ctx: McpAuthContext,
  rawInput: unknown
): Promise<{ quotation: FormattedQuotation; quotationId: number }> {
  const input = UpdateQuotationInputSchema.parse(rawInput);
  const existing = await resolveQuotationRow(ctx.adminClient, { id: input.id });

  const converted = await isQuotationConvertedToInvoice(ctx.adminClient, existing);
  if (converted) {
    throw new Error(
      `Quotation #${existing.project_name || existing.id} has already been converted to an invoice and cannot be updated.`
    );
  }

  const df = { ...(existing.dynamic_fields || {}) };
  let nextCustomerId = existing.customer_id;

  if (input.customer_id !== undefined) {
    const { data: cust, error: custErr } = await ctx.adminClient
      .from('customers')
      .select('*')
      .eq('id', input.customer_id)
      .maybeSingle();
    if (custErr || !cust) {
      throw new Error(`Customer ${input.customer_id} not found.`);
    }
    nextCustomerId = cust.id;
    df.customerName = cust.name || '';
    df.customerCompany = cust.company || '';
    df.customerEmail = cust.email || '';
    df.customerPhone = cust.phone || '';
    df.customerGst = cust.gst || '';
    df.customerAddress = cust.dynamic_fields?.address || '';
  } else if (input.customer !== undefined) {
    const createdCust = await runCreateCustomer(ctx, input.customer);
    nextCustomerId = createdCust.id;
    df.customerName = createdCust.name;
    df.customerCompany = createdCust.company;
    df.customerEmail = createdCust.email;
    df.customerPhone = createdCust.phone;
    df.customerGst = createdCust.gstin;
    df.customerAddress = createdCust.address;
  }

  if (input.event_date !== undefined) df.dueDate = input.event_date;
  if (input.venue !== undefined) df.venue = input.venue;
  if (input.terms !== undefined) df.termsAndConditions = input.terms;

  const mergedItems = input.items !== undefined ? normalizeLineItems(input.items) : normalizeLineItems(df.items || []);
  if (mergedItems.length === 0) {
    throw new Error('Quotation must contain at least one line item.');
  }
  df.items = mergedItems;

  const nextTransport = input.transport !== undefined ? input.transport : Number(df.transportCharges) || 0;
  const nextDiscount = input.discount !== undefined ? input.discount : Number(df.discount ?? existing.discount) || 0;
  const nextGstType =
    input.gst_type !== undefined
      ? normalizeGstType(input.gst_type)
      : normalizeGstType(df.gstType || (Number(existing.tax) > 0 ? 'cgst_sgst' : 'exempt'));
  const gstRate = Number(df.gstRate) || DEFAULT_GST_RATE;

  df.transportCharges = nextTransport;
  df.discount = nextDiscount;
  df.gstType = nextGstType;
  df.gstRate = gstRate;

  // Keep fullDocData in sync if it existed on a quotation originally saved by Document Studio
  if (df.fullDocData && typeof df.fullDocData === 'object') {
    df.fullDocData = {
      ...df.fullDocData,
      customerId: nextCustomerId,
      customerName: df.customerName,
      customerCompany: df.customerCompany,
      customerAddress: df.customerAddress,
      customerEmail: df.customerEmail,
      customerPhone: df.customerPhone,
      customerGst: df.customerGst,
      dueDate: df.dueDate,
      venue: df.venue,
      items: mergedItems,
      transportCharges: nextTransport,
      discount: nextDiscount,
      gstType: nextGstType,
      gstRate,
      termsAndConditions: df.termsAndConditions
    };
  }

  const totals = calculateTotals({
    items: mergedItems,
    transportCharges: nextTransport,
    discount: nextDiscount,
    gstType: nextGstType,
    gstRate
  });

  const { data: updated, error: updErr } = await ctx.adminClient
    .from('sales')
    .update({
      customer_id: nextCustomerId,
      service_product: mergedItems.map((i) => i.name).join(', '),
      amount: totals.subtotal,
      discount: totals.discount,
      tax: totals.totalTax,
      final_amount: totals.grandTotal,
      dynamic_fields: df,
      updated_at: new Date().toISOString()
    })
    .eq('id', existing.id)
    .select('*, customers(*)')
    .single();

  if (updErr) throw new Error(`Failed to update quotation: ${updErr.message}`);

  // Always generate a NEW PDF version on update
  let pdfError: string | undefined;
  let finalRow = updated;
  try {
    const pdfRes = await generateAndStoreQuotationPdf(ctx.adminClient, updated.id, ctx.baseUrl);
    finalRow = {
      ...updated,
      pdf_path: pdfRes.pdfPath,
      pdf_version: pdfRes.pdfVersion,
      pdf_generated_at: pdfRes.pdfGeneratedAt
    };
  } catch (err: any) {
    pdfError = err?.message || 'PDF generation failed';
  }

  return {
    quotation: formatQuotationResponse(finalRow, false, pdfError),
    quotationId: updated.id
  };
}

export async function runGetQuotationPdf(ctx: McpAuthContext, rawInput: unknown) {
  const input = GetQuotationPdfInputSchema.parse(rawInput);
  const sale = await resolveQuotationRow(ctx.adminClient, input);

  const [{ buffer, filename, documentNumber, version }, pdfMeta] = await Promise.all([
    renderQuotationPdfById(ctx.adminClient, sale.id),
    getSignedQuotationPdfUrl(ctx.adminClient, sale.id, ctx.baseUrl)
  ]);

  // Backfill PDF metadata on legacy quotations (e.g. pdf_version === 0 or pdf_path missing)
  if (!sale.pdf_path || !sale.pdf_generated_at || (Number(sale.pdf_version) || 0) === 0) {
    const generatedAt = new Date().toISOString();
    const { error: backfillErr } = await ctx.adminClient
      .from('sales')
      .update({
        pdf_path: filename,
        pdf_version: Math.max(1, version),
        pdf_generated_at: generatedAt
      })
      .eq('id', sale.id);
    if (backfillErr) {
      console.warn(`[mcp] Could not backfill PDF metadata for quotation #${sale.id}:`, backfillErr.message);
    }
  }

  return {
    quotationId: sale.id,
    documentNumber: documentNumber || pdfMeta.documentNumber,
    filename: pdfMeta.filename,
    pdfPath: pdfMeta.pdfPath,
    pdfVersion: Math.max(1, pdfMeta.pdfVersion),
    signedUrl: pdfMeta.signedUrl,
    expiresIn: pdfMeta.expiresIn,
    base64: buffer.toString('base64')
  };
}

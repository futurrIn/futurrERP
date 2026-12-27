export type DocumentMode = 'quotation' | 'invoice' | 'receipt';

/** Internal GST type stored in DB and used by Document Studio */
export type InternalGstType = 'exempt' | 'cgst_sgst' | 'igst';

/** External/API GST type accepted by MCP and server validators */
export type ExternalGstType = 'not_applicable' | 'cgst_sgst' | 'igst';

export interface LineItemInput {
  id?: string;
  name?: string;
  description?: string;
  category?: string;
  quantity: number;
  rate: number;
  amount?: number;
}

export interface LineItem {
  id: string;
  name: string;
  category: string;
  quantity: number;
  rate: number;
  amount: number;
}

export interface BankDetails {
  id?: string;
  label?: string;
  bankName: string;
  accountNumber: string;
  ifsc: string;
  accountHolder: string;
  upiId: string;
}

export interface CalculationResult {
  subtotal: number;
  transportCharges: number;
  discount: number;
  taxableAmount: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalTax: number;
  grandTotal: number;
}

export interface TotalsInput {
  items: LineItemInput[];
  transportCharges?: number;
  discount?: number;
  gstType?: InternalGstType | ExternalGstType | string;
  gstRate?: number;
}

export const DEFAULT_GST_RATE = 18;
export const SIGNED_URL_TTL_SECONDS = 600; // 10 minutes

/**
 * Normalizes GST type from either internal ('exempt') or external ('not_applicable')
 * representation into the canonical internal value used by Document Studio & DB.
 */
export function normalizeGstType(raw?: string | null): InternalGstType {
  if (raw === 'cgst_sgst') return 'cgst_sgst';
  if (raw === 'igst') return 'igst';
  return 'exempt';
}

/**
 * Converts internal GST type to the public API/MCP enum value.
 */
export function toExternalGstType(raw?: string | null): ExternalGstType {
  if (raw === 'cgst_sgst') return 'cgst_sgst';
  if (raw === 'igst') return 'igst';
  return 'not_applicable';
}

/**
 * Normalizes line items and always recomputes `amount = quantity * rate` so
 * callers cannot spoof line-item totals.
 */
export function normalizeLineItems(items: LineItemInput[] = []): LineItem[] {
  return items.map((item, idx) => {
    const quantity = Number(item.quantity);
    const rate = Number(item.rate);
    const safeQty = Number.isFinite(quantity) ? quantity : 0;
    const safeRate = Number.isFinite(rate) ? rate : 0;
    const amount = Math.round(safeQty * safeRate * 100) / 100;
    const name = String(item.name ?? item.description ?? '').trim();

    return {
      id: item.id || `item_${idx + 1}`,
      name,
      category: String(item.category || 'Service').trim() || 'Service',
      quantity: safeQty,
      rate: safeRate,
      amount
    };
  });
}

/**
 * Single source of truth for subtotal, taxable amount, GST (CGST/SGST/IGST/none),
 * and grand total. Used by the frontend app, server PDF generator, and MCP server.
 *
 * Matches the existing app formula:
 *   taxableAmount = max(0, subtotal + transportCharges - discount)
 *   cgst_sgst: halfRate = (gstRate || 18) / 2; cgst = round(taxable * halfRate / 100); sgst = round(taxable * halfRate / 100)
 *   igst: rate = gstRate || 18; igst = round(taxable * rate / 100)
 *   grandTotal = taxableAmount + cgst + sgst + igst
 */
export function calculateTotals(input: TotalsInput): CalculationResult {
  const normalizedItems = normalizeLineItems(input.items || []);
  const subtotal = normalizedItems.reduce((sum, item) => sum + item.amount, 0);
  const transportCharges = Number(input.transportCharges) || 0;
  const discount = Number(input.discount) || 0;
  const gstType = normalizeGstType(input.gstType);
  const gstRate = Number(input.gstRate) || DEFAULT_GST_RATE;

  const taxableAmount = Math.max(0, subtotal + transportCharges - discount);

  let cgst = 0;
  let sgst = 0;
  let igst = 0;

  if (gstType === 'cgst_sgst') {
    const halfRate = gstRate / 2;
    cgst = Math.round((taxableAmount * halfRate) / 100);
    sgst = Math.round((taxableAmount * halfRate) / 100);
  } else if (gstType === 'igst') {
    igst = Math.round((taxableAmount * gstRate) / 100);
  }

  const totalTax = cgst + sgst + igst;
  const grandTotal = taxableAmount + totalTax;

  return {
    subtotal,
    transportCharges,
    discount,
    taxableAmount,
    cgst,
    sgst,
    igst,
    totalTax,
    grandTotal
  };
}

export function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 0
  }).format(Math.round(amount || 0));
}

export function sanitizePathSegment(value: string): string {
  const cleaned = String(value || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || 'DOC';
}

/**
 * Builds the canonical private Storage path for a quotation/invoice PDF version.
 * For quotations: quotations/{quotation_id}/{document_number}-v{version}.pdf
 */
export function buildPdfStoragePath(
  mode: DocumentMode,
  recordId: number | string,
  documentNumber: string,
  version: number
): string {
  const safeId = sanitizePathSegment(String(recordId));
  const safeDocNum = sanitizePathSegment(documentNumber || `DOC-${recordId}`);
  const safeVersion = Math.max(1, Math.floor(Number(version) || 1));
  const folder = mode === 'quotation' ? 'quotations' : mode === 'invoice' ? 'invoices' : 'receipts';
  return `${folder}/${safeId}/${safeDocNum}-v${safeVersion}.pdf`;
}

export function isQuotationSaleRecord(sale: any): boolean {
  if (!sale) return false;
  if (sale.status === 'Quotation') return true;
  if (sale.status !== 'Pending') return false;
  return (
    sale.dynamic_fields?.mode === 'quotation' ||
    sale.df_mode === 'quotation' ||
    sale.category === 'Quotation / Proposal' ||
    String(sale.project_name || '').startsWith('QUO-')
  );
}

/**
 * Resolves the real customer name for list/detail views without requiring heavy
 * full dynamic_fields blobs. Works with both full sales rows and lightweight
 * PostgREST JSON path projections (df_customer_name / df_full_customer_name).
 */
export function resolveSaleCustomerName(sale: any): string {
  const candidates = [
    sale?.customers?.name,
    sale?.df_customer_name,
    sale?.df_full_customer_name,
    sale?.dynamic_fields?.customerName,
    sale?.dynamic_fields?.fullDocData?.customerName
  ];
  for (const val of candidates) {
    const trimmed = typeof val === 'string' ? val.trim() : '';
    if (trimmed && trimmed.toLowerCase() !== 'contact not recorded') {
      return trimmed;
    }
  }
  return '';
}

export function resolveSaleCustomerCompany(sale: any): string {
  const candidates = [
    sale?.customers?.company,
    sale?.df_customer_company,
    sale?.df_full_customer_company,
    sale?.dynamic_fields?.customerCompany,
    sale?.dynamic_fields?.fullDocData?.customerCompany
  ];
  for (const val of candidates) {
    const trimmed = typeof val === 'string' ? val.trim() : '';
    if (trimmed) return trimmed;
  }
  return '';
}

export const CANONICAL_COMPANY_NAME = 'Futurr Innovations and Research';
export const DEFAULT_COMPANY_ADDRESS =
  'First Floor, AK Building, opposite KSRTC, Mannarcad Road, Perinthalmanna, Malappuram, Kerala-679322';

export function normalizeCompanyName(raw?: string | null): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return CANONICAL_COMPANY_NAME;
  if (/^futurr innovations and research$/i.test(trimmed)) {
    return CANONICAL_COMPANY_NAME;
  }
  return trimmed;
}

export const DEFAULT_QUOTATION_TERMS =
  'This quotation is valid for 15 days from the issue date. Booking is confirmed upon receipt of advance payment. All deployments are subject to operator safety clearance and site readiness.';

export function isReceiptWordingTerms(raw?: string | null): boolean {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!s) return false;
  return s.includes('payment received with thanks') || s.includes('official payment receipt');
}

export function normalizeCompanyAddress(raw?: string | null): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return '';
  return trimmed
    .replace(/\boppsosite\b/gi, 'opposite')
    .replace(/futurr innovations and research/gi, CANONICAL_COMPANY_NAME);
}

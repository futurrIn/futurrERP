import type { SupabaseClient } from '@supabase/supabase-js';
import {
  SIGNED_URL_TTL_SECONDS,
  normalizeCompanyAddress,
  normalizeCompanyName,
  normalizeGstType,
  normalizeLineItems,
  sanitizePathSegment,
  type DocumentMode
} from '../../shared/quotation.js';
import { createPdfDownloadToken } from './pdfDownloadToken.js';
import { generateDocumentPdfBuffer, type PdfDocumentInput } from './pdfGenerator.js';
import { HttpError } from './supabaseAdmin.js';

export interface GeneratedPdfResult {
  quotationId: number;
  documentNumber: string;
  pdfPath: string; // Logical filename (e.g. QUO-FUT-1001-v2.pdf) — rendered on the fly, no external storage
  pdfVersion: number;
  pdfGeneratedAt: string;
  signedUrl: string;
  expiresIn: number;
  filename: string;
}

function buildPdfInputFromSale(
  sale: any,
  settings: any
): { input: PdfDocumentInput; mode: DocumentMode; docNumber: string } {
  const df = sale?.dynamic_fields || {};
  const fullDoc = df.fullDocData || {};
  const mode: DocumentMode =
    df.mode === 'invoice'
      ? 'invoice'
      : df.mode === 'quotation' ||
        sale?.status === 'Quotation' ||
        String(sale?.category || '').toLowerCase().includes('quotation')
      ? 'quotation'
      : 'invoice';

  const docNumber = String(df.documentNumber || sale?.project_name || `DOC-${sale?.id}`);
  const customerAddress =
    sale?.customers?.dynamic_fields?.address ||
    fullDoc.customerAddress ||
    df.customerAddress ||
    df.venue ||
    '';

  const rawItems =
    Array.isArray(df.items) && df.items.length > 0
      ? df.items
      : [
          {
            id: 'item_1',
            name: sale?.service_product || 'Robotics Services',
            category: sale?.category || 'Service',
            quantity: 1,
            rate: Number(sale?.amount) || 0
          }
        ];

  const items = normalizeLineItems(rawItems);
  const bankRaw = fullDoc.bankDetails || df.bankDetails || {};

  const input: PdfDocumentInput = {
    mode,
    documentNumber: docNumber,
    issueDate: df.issueDate || sale?.created_at?.split('T')[0] || new Date().toISOString().split('T')[0],
    dueDate: df.dueDate || sale?.created_at?.split('T')[0] || new Date().toISOString().split('T')[0],
    customerName: sale?.customers?.name || fullDoc.customerName || df.customerName || '',
    customerCompany: sale?.customers?.company || fullDoc.customerCompany || df.customerCompany || '',
    customerAddress,
    customerEmail: sale?.customers?.email || fullDoc.customerEmail || df.customerEmail || '',
    customerPhone: sale?.customers?.phone || fullDoc.customerPhone || df.customerPhone || '',
    customerGst: sale?.customers?.gst || fullDoc.customerGst || df.customerGst || '',
    venue: fullDoc.venue || df.venue || customerAddress,
    bookingRef: df.bookingRef || `FUT-${sale?.id}`,
    items,
    transportCharges: Number(df.transportCharges ?? fullDoc.transportCharges) || 0,
    discount: Number(sale?.discount ?? df.discount) || 0,
    gstType: normalizeGstType(df.gstType || (Number(sale?.tax) > 0 ? 'cgst_sgst' : 'exempt')),
    gstRate: Number(df.gstRate ?? fullDoc.gstRate) || 18,
    logoUrl: settings?.logo || fullDoc.logoUrl || '/logo.svg',
    companyName: normalizeCompanyName(settings?.companyName || fullDoc.companyName),
    companyTagline: settings?.tagline || fullDoc.companyTagline,
    companyAddress: normalizeCompanyAddress(
      settings?.companyAddress || fullDoc.companyAddress || df.companyAddress
    ),
    signatoryName: fullDoc.signatoryName || df.signatoryName || 'Authorized Signatory',
    signatoryDesignation:
      fullDoc.signatoryDesignation ||
      df.signatoryDesignation ||
      `Authorized Signatory, ${normalizeCompanyName(settings?.companyName)}`,
    signatureDataUrl: settings?.signature || fullDoc.signatureDataUrl,
    termsAndConditions: fullDoc.termsAndConditions || df.termsAndConditions,
    bankDetails: {
      bankName: bankRaw.bankName || settings?.bank_name || '',
      accountNumber: bankRaw.accountNumber || settings?.bank_account || '',
      ifsc: bankRaw.ifsc || settings?.bank_ifsc || '',
      accountHolder:
        bankRaw.accountHolder || normalizeCompanyName(settings?.companyName),
      upiId: bankRaw.upiId || settings?.bank_upi || ''
    }
  };

  return { input, mode, docNumber };
}

function buildSignedDownloadUrl(params: {
  baseUrl: string;
  saleId: number;
  version: number;
  filename: string;
}): string {
  const token = createPdfDownloadToken({
    saleId: params.saleId,
    version: params.version,
    filename: params.filename,
    ttlSeconds: SIGNED_URL_TTL_SECONDS
  });
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  return `${cleanBase}/api/quotations/pdf-download?token=${encodeURIComponent(token)}`;
}

/**
 * Renders the real-text A4 PDF on the fly directly from Supabase Postgres (no external
 * storage bucket, no credit cards, no expiring OAuth tokens).
 */
export async function renderQuotationPdfById(
  adminClient: SupabaseClient,
  saleId: number
): Promise<{ buffer: Buffer; filename: string; documentNumber: string; version: number }> {
  if (!Number.isInteger(saleId) || saleId <= 0) {
    throw new HttpError(400, 'A valid numeric quotation/document id is required.');
  }

  const [{ data: sale, error: saleErr }, { data: settings }] = await Promise.all([
    adminClient.from('sales').select('*, customers(*)').eq('id', saleId).maybeSingle(),
    adminClient.from('settings').select('*').eq('id', 1).maybeSingle()
  ]);

  if (saleErr) {
    throw new HttpError(500, `Failed to load document #${saleId}: ${saleErr.message}`);
  }
  if (!sale) {
    throw new HttpError(404, `Document #${saleId} not found.`);
  }

  const { input, docNumber } = buildPdfInputFromSale(sale, settings);
  const version = Math.max(1, Number(sale.pdf_version) || 1);
  const filename = `${sanitizePathSegment(docNumber)}-v${version}.pdf`;
  const buffer = await generateDocumentPdfBuffer(input);

  return { buffer, filename, documentNumber: docNumber, version };
}

/**
 * Verifies the quotation PDF renders cleanly on the server, bumps pdf_version on the
 * quotation record (no external storage), and returns a fresh 10-minute signed download link.
 */
export async function generateAndStoreQuotationPdf(
  adminClient: SupabaseClient,
  saleId: number,
  baseUrl: string
): Promise<GeneratedPdfResult> {
  if (!Number.isInteger(saleId) || saleId <= 0) {
    throw new HttpError(400, 'A valid numeric quotation/document id is required.');
  }

  const [{ data: sale, error: saleErr }, { data: settings }] = await Promise.all([
    adminClient.from('sales').select('*, customers(*)').eq('id', saleId).maybeSingle(),
    adminClient.from('settings').select('*').eq('id', 1).maybeSingle()
  ]);

  if (saleErr) {
    throw new HttpError(500, `Failed to load document #${saleId}: ${saleErr.message}`);
  }
  if (!sale) {
    throw new HttpError(404, `Document #${saleId} not found.`);
  }

  const { input, docNumber } = buildPdfInputFromSale(sale, settings);

  // Verify the PDF actually renders without error before bumping version
  await generateDocumentPdfBuffer(input);

  const nextVersion = (Number(sale.pdf_version) || 0) + 1;
  const filename = `${sanitizePathSegment(docNumber)}-v${nextVersion}.pdf`;
  const generatedAt = new Date().toISOString();

  const { error: updateErr } = await adminClient
    .from('sales')
    .update({
      pdf_path: filename,
      pdf_version: nextVersion,
      pdf_generated_at: generatedAt
    })
    .eq('id', sale.id);

  if (updateErr) {
    throw new HttpError(500, `Failed to update PDF version metadata: ${updateErr.message}`);
  }

  const signedUrl = buildSignedDownloadUrl({
    baseUrl,
    saleId: sale.id,
    version: nextVersion,
    filename
  });

  return {
    quotationId: sale.id,
    documentNumber: docNumber,
    pdfPath: filename,
    pdfVersion: nextVersion,
    pdfGeneratedAt: generatedAt,
    signedUrl,
    expiresIn: SIGNED_URL_TTL_SECONDS,
    filename
  };
}

/**
 * Returns a fresh 10-minute signed download URL that streams the quotation PDF on the fly.
 */
export async function getSignedQuotationPdfUrl(
  adminClient: SupabaseClient,
  saleId: number,
  baseUrl: string
): Promise<GeneratedPdfResult> {
  if (!Number.isInteger(saleId) || saleId <= 0) {
    throw new HttpError(400, 'A valid numeric quotation/document id is required.');
  }

  const { data: sale, error: saleErr } = await adminClient
    .from('sales')
    .select('id, project_name, dynamic_fields, pdf_path, pdf_version, pdf_generated_at')
    .eq('id', saleId)
    .maybeSingle();

  if (saleErr) {
    throw new HttpError(500, `Failed to load document #${saleId}: ${saleErr.message}`);
  }
  if (!sale) {
    throw new HttpError(404, `Document #${saleId} not found.`);
  }

  const docNumber = String(sale.dynamic_fields?.documentNumber || sale.project_name || `DOC-${sale.id}`);
  const version = Math.max(1, Number(sale.pdf_version) || 1);
  const filename = `${sanitizePathSegment(docNumber)}-v${version}.pdf`;
  const generatedAt = sale.pdf_generated_at || new Date().toISOString();

  const signedUrl = buildSignedDownloadUrl({
    baseUrl,
    saleId: sale.id,
    version,
    filename
  });

  return {
    quotationId: sale.id,
    documentNumber: docNumber,
    pdfPath: filename,
    pdfVersion: version,
    pdfGeneratedAt: generatedAt,
    signedUrl,
    expiresIn: SIGNED_URL_TTL_SECONDS,
    filename
  };
}

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  SIGNED_URL_TTL_SECONDS,
  buildPdfStoragePath,
  normalizeCompanyAddress,
  normalizeCompanyName,
  normalizeGstType,
  normalizeLineItems,
  sanitizePathSegment,
  type DocumentMode
} from '../../shared/quotation.js';
import {
  createR2SignedDownloadUrl,
  deleteR2Object,
  downloadPdfFromR2,
  uploadPdfToR2
} from './r2Storage.js';
import { generateDocumentPdfBuffer, type PdfDocumentInput } from './pdfGenerator.js';
import { HttpError } from './supabaseAdmin.js';

export interface GeneratedPdfResult {
  quotationId: number;
  documentNumber: string;
  pdfPath: string; // Private R2 object key: quotations/{id}/{docNumber}-v{version}.pdf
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

function filenameFromKey(key: string, fallbackDocNum: string, version: number): string {
  const parts = key.split('/');
  const last = parts[parts.length - 1];
  if (last && last.toLowerCase().endsWith('.pdf')) return last;
  return `${sanitizePathSegment(fallbackDocNum)}-v${version}.pdf`;
}

/**
 * Generates a new versioned PDF on the server, uploads it to the PRIVATE Cloudflare R2
 * bucket under quotations/{id}/{document_number}-v{version}.pdf (never overwrites in place),
 * updates the sales record, and ONLY AFTER the DB update succeeds deletes the previous R2 object.
 */
export async function generateAndStoreQuotationPdf(
  adminClient: SupabaseClient,
  saleId: number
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

  const { input, mode, docNumber } = buildPdfInputFromSale(sale, settings);
  const pdfBuffer = await generateDocumentPdfBuffer(input);

  const nextVersion = (Number(sale.pdf_version) || 0) + 1;
  const newKey = buildPdfStoragePath(mode, sale.id, docNumber, nextVersion);
  const filename = filenameFromKey(newKey, docNumber, nextVersion);
  const previousKey: string | null = sale.pdf_path || null;

  // 1. Upload as a NEW versioned key in Cloudflare R2 (never overwrites existing file)
  await uploadPdfToR2({ key: newKey, pdfBuffer });

  // 2. Persist the new R2 key & version on the quotation record
  const generatedAt = new Date().toISOString();
  const { error: updateErr } = await adminClient
    .from('sales')
    .update({
      pdf_path: newKey,
      pdf_version: nextVersion,
      pdf_generated_at: generatedAt
    })
    .eq('id', sale.id);

  if (updateErr) {
    // Roll back orphan upload so R2 stays clean
    await deleteR2Object(newKey).catch((err) => {
      console.warn('[quotationPdfService] Could not delete orphan R2 object:', err?.message || err);
    });
    throw new HttpError(
      500,
      `PDF uploaded to Cloudflare R2 (${newKey}) but failed to update record metadata: ${updateErr.message}`
    );
  }

  // 3. Remove the previous version object ONLY AFTER the new file & DB update succeed
  if (previousKey && previousKey !== newKey && previousKey.includes('/')) {
    await deleteR2Object(previousKey).catch((err) => {
      console.warn(
        `[quotationPdfService] New PDF saved (${newKey}), but failed to remove old R2 object ${previousKey}:`,
        err?.message || err
      );
    });
  }

  const signedUrl = createR2SignedDownloadUrl({
    key: newKey,
    filename,
    expiresInSeconds: SIGNED_URL_TTL_SECONDS
  });

  return {
    quotationId: sale.id,
    documentNumber: docNumber,
    pdfPath: newKey,
    pdfVersion: nextVersion,
    pdfGeneratedAt: generatedAt,
    signedUrl,
    expiresIn: SIGNED_URL_TTL_SECONDS,
    filename
  };
}

/**
 * Returns a fresh 10-minute SigV4 presigned URL for the stored Cloudflare R2 PDF.
 * Optionally generates v1 if no PDF exists in R2 yet.
 */
export async function getSignedQuotationPdfUrl(
  adminClient: SupabaseClient,
  saleId: number,
  generateIfMissing = false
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

  if (!sale.pdf_path || !String(sale.pdf_path).includes('/')) {
    if (generateIfMissing) {
      return generateAndStoreQuotationPdf(adminClient, sale.id);
    }
    throw new HttpError(404, `No R2 PDF has been generated yet for document #${saleId}.`);
  }

  const docNumber = String(sale.dynamic_fields?.documentNumber || sale.project_name || `DOC-${sale.id}`);
  const version = Number(sale.pdf_version) || 1;
  const filename = filenameFromKey(sale.pdf_path, docNumber, version);

  const signedUrl = createR2SignedDownloadUrl({
    key: sale.pdf_path,
    filename,
    expiresInSeconds: SIGNED_URL_TTL_SECONDS
  });

  return {
    quotationId: sale.id,
    documentNumber: docNumber,
    pdfPath: sale.pdf_path,
    pdfVersion: version,
    pdfGeneratedAt: sale.pdf_generated_at || new Date().toISOString(),
    signedUrl,
    expiresIn: SIGNED_URL_TTL_SECONDS,
    filename
  };
}

/**
 * Downloads the raw PDF Buffer from private Cloudflare R2 by object key.
 */
export async function downloadStoredQuotationPdf(key: string): Promise<Buffer> {
  return downloadPdfFromR2(key);
}

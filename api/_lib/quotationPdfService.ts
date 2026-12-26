import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DOCUMENTS_BUCKET,
  SIGNED_URL_TTL_SECONDS,
  buildPdfStoragePath,
  normalizeCompanyAddress,
  normalizeCompanyName,
  normalizeGstType,
  normalizeLineItems,
  sanitizePathSegment,
  type DocumentMode
} from '../../shared/quotation';
import { generateDocumentPdfBuffer, type PdfDocumentInput } from './pdfGenerator';
import { HttpError } from './supabaseAdmin';

export interface GeneratedPdfResult {
  quotationId: number;
  documentNumber: string;
  pdfPath: string;
  pdfVersion: number;
  pdfGeneratedAt: string;
  signedUrl: string;
  expiresIn: number;
  filename: string;
}

function buildPdfInputFromSale(sale: any, settings: any): { input: PdfDocumentInput; mode: DocumentMode; docNumber: string } {
  const df = sale?.dynamic_fields || {};
  const fullDoc = df.fullDocData || {};
  const mode: DocumentMode =
    df.mode === 'invoice'
      ? 'invoice'
      : df.mode === 'quotation' || sale?.status === 'Quotation' || String(sale?.category || '').toLowerCase().includes('quotation')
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
    companyAddress: normalizeCompanyAddress(settings?.companyAddress || fullDoc.companyAddress || df.companyAddress),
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
      accountHolder: bankRaw.accountHolder || settings?.companyName || 'Futurr Innovations and Research',
      upiId: bankRaw.upiId || settings?.bank_upi || ''
    }
  };

  return { input, mode, docNumber };
}

/**
 * Generates a new versioned PDF on the server, uploads it to the PRIVATE 'documents'
 * Supabase Storage bucket at quotations/{id}/{document_number}-v{version}.pdf (never
 * overwriting previous versions), records pdf_path/pdf_version/pdf_generated_at on the
 * sale record, and returns a 10-minute signed URL.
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

  // Retry version bump if two concurrent requests race for the same version path
  let nextVersion = (Number(sale.pdf_version) || 0) + 1;
  let uploadedPath = '';
  let lastUploadError: any = null;

  for (let attempt = 0; attempt < 5; attempt++) {
    const candidatePath = buildPdfStoragePath(mode, sale.id, docNumber, nextVersion);
    const { error: uploadErr } = await adminClient.storage
      .from(DOCUMENTS_BUCKET)
      .upload(candidatePath, pdfBuffer, {
        contentType: 'application/pdf',
        cacheControl: 'private, max-age=3600',
        upsert: false
      });

    if (!uploadErr) {
      uploadedPath = candidatePath;
      break;
    }

    lastUploadError = uploadErr;
    const msg = String(uploadErr.message || '').toLowerCase();
    if (msg.includes('already exists') || msg.includes('duplicate') || msg.includes('409')) {
      nextVersion += 1;
      continue;
    }
    break;
  }

  if (!uploadedPath) {
    throw new HttpError(
      500,
      `Failed to store PDF in private bucket '${DOCUMENTS_BUCKET}': ${lastUploadError?.message || 'Unknown storage error'}`
    );
  }

  const generatedAt = new Date().toISOString();
  const { error: updateErr } = await adminClient
    .from('sales')
    .update({
      pdf_path: uploadedPath,
      pdf_version: nextVersion,
      pdf_generated_at: generatedAt
    })
    .eq('id', sale.id);

  if (updateErr) {
    throw new HttpError(500, `PDF uploaded (${uploadedPath}) but failed to update record metadata: ${updateErr.message}`);
  }

  const { data: signedData, error: signErr } = await adminClient.storage
    .from(DOCUMENTS_BUCKET)
    .createSignedUrl(uploadedPath, SIGNED_URL_TTL_SECONDS);

  if (signErr || !signedData?.signedUrl) {
    throw new HttpError(500, `PDF saved but failed to create signed download URL: ${signErr?.message || 'Unknown error'}`);
  }

  return {
    quotationId: sale.id,
    documentNumber: docNumber,
    pdfPath: uploadedPath,
    pdfVersion: nextVersion,
    pdfGeneratedAt: generatedAt,
    signedUrl: signedData.signedUrl,
    expiresIn: SIGNED_URL_TTL_SECONDS,
    filename: `${sanitizePathSegment(docNumber)}-v${nextVersion}.pdf`
  };
}

/**
 * Returns a fresh 10-minute signed URL for the stored PDF of a document.
 * Optionally generates v1 if no PDF has been stored yet.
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

  if (!sale.pdf_path) {
    if (generateIfMissing) {
      return generateAndStoreQuotationPdf(adminClient, sale.id);
    }
    throw new HttpError(404, `No PDF has been generated yet for document #${saleId}.`);
  }

  const docNumber = String(sale.dynamic_fields?.documentNumber || sale.project_name || `DOC-${sale.id}`);
  const version = Number(sale.pdf_version) || 1;

  const { data: signedData, error: signErr } = await adminClient.storage
    .from(DOCUMENTS_BUCKET)
    .createSignedUrl(sale.pdf_path, SIGNED_URL_TTL_SECONDS);

  if (signErr || !signedData?.signedUrl) {
    throw new HttpError(500, `Failed to create signed URL: ${signErr?.message || 'Unknown error'}`);
  }

  return {
    quotationId: sale.id,
    documentNumber: docNumber,
    pdfPath: sale.pdf_path,
    pdfVersion: version,
    pdfGeneratedAt: sale.pdf_generated_at || new Date().toISOString(),
    signedUrl: signedData.signedUrl,
    expiresIn: SIGNED_URL_TTL_SECONDS,
    filename: `${sanitizePathSegment(docNumber)}-v${version}.pdf`
  };
}

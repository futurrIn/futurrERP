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
import { downloadPdfFromDrive, trashDriveFile, uploadPdfToDrive } from './googleDrive.js';
import { createPdfDownloadToken } from './pdfDownloadToken.js';
import { generateDocumentPdfBuffer, type PdfDocumentInput } from './pdfGenerator.js';
import { HttpError } from './supabaseAdmin.js';

export interface GeneratedPdfResult {
  quotationId: number;
  documentNumber: string;
  pdfPath: string; // Google Drive filename (e.g. QUO-FUT-1001-v1.pdf)
  pdfDriveFileId: string;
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
  fileId: string;
  filename: string;
}): string {
  const token = createPdfDownloadToken({
    saleId: params.saleId,
    fileId: params.fileId,
    filename: params.filename,
    ttlSeconds: SIGNED_URL_TTL_SECONDS
  });
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  return `${cleanBase}/api/quotations/pdf-download?token=${encodeURIComponent(token)}`;
}

/**
 * Generates a new versioned PDF on the server, uploads it as a NEW file to the private
 * Google Drive folder (never overwrites in place), updates the sales record, and ONLY
 * AFTER the DB update succeeds moves the previous Drive file to Trash.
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
  const pdfBuffer = await generateDocumentPdfBuffer(input);

  const nextVersion = (Number(sale.pdf_version) || 0) + 1;
  const filename = `${sanitizePathSegment(docNumber)}-v${nextVersion}.pdf`;
  const previousFileId: string | null = sale.pdf_drive_file_id || null;

  // 1. Always upload as a NEW Google Drive file (never overwrites the original)
  const uploaded = await uploadPdfToDrive({
    filename,
    pdfBuffer
  });

  // 2. Persist the new Drive file ID & version on the quotation record
  const generatedAt = new Date().toISOString();
  const { error: updateErr } = await adminClient
    .from('sales')
    .update({
      pdf_path: uploaded.name,
      pdf_drive_file_id: uploaded.id,
      pdf_version: nextVersion,
      pdf_generated_at: generatedAt
    })
    .eq('id', sale.id);

  if (updateErr) {
    // Roll back orphan upload to Trash so Drive doesn't keep unreferenced duplicates
    await trashDriveFile(uploaded.id).catch((err) => {
      console.warn('[quotationPdfService] Could not trash orphan Drive file:', err?.message || err);
    });
    throw new HttpError(
      500,
      `PDF uploaded to Google Drive (${uploaded.name}) but failed to update record metadata: ${updateErr.message}`
    );
  }

  // 3. Move the previous Drive file to Trash ONLY AFTER the new file & DB update succeed
  if (previousFileId && previousFileId !== uploaded.id) {
    await trashDriveFile(previousFileId).catch((err) => {
      console.warn(
        `[quotationPdfService] New PDF saved (${uploaded.name}), but failed to move old file ${previousFileId} to Trash:`,
        err?.message || err
      );
    });
  }

  const signedUrl = buildSignedDownloadUrl({
    baseUrl,
    saleId: sale.id,
    fileId: uploaded.id,
    filename: uploaded.name
  });

  return {
    quotationId: sale.id,
    documentNumber: docNumber,
    pdfPath: uploaded.name,
    pdfDriveFileId: uploaded.id,
    pdfVersion: nextVersion,
    pdfGeneratedAt: generatedAt,
    signedUrl,
    expiresIn: SIGNED_URL_TTL_SECONDS,
    filename: uploaded.name
  };
}

/**
 * Returns a fresh 10-minute signed download URL for the stored Google Drive PDF.
 * Optionally generates v1 if no PDF has been uploaded to Drive yet.
 */
export async function getSignedQuotationPdfUrl(
  adminClient: SupabaseClient,
  saleId: number,
  baseUrl: string,
  generateIfMissing = false
): Promise<GeneratedPdfResult> {
  if (!Number.isInteger(saleId) || saleId <= 0) {
    throw new HttpError(400, 'A valid numeric quotation/document id is required.');
  }

  const { data: sale, error: saleErr } = await adminClient
    .from('sales')
    .select('id, project_name, dynamic_fields, pdf_path, pdf_drive_file_id, pdf_version, pdf_generated_at')
    .eq('id', saleId)
    .maybeSingle();

  if (saleErr) {
    throw new HttpError(500, `Failed to load document #${saleId}: ${saleErr.message}`);
  }
  if (!sale) {
    throw new HttpError(404, `Document #${saleId} not found.`);
  }

  if (!sale.pdf_drive_file_id) {
    if (generateIfMissing) {
      return generateAndStoreQuotationPdf(adminClient, sale.id, baseUrl);
    }
    throw new HttpError(404, `No Google Drive PDF has been generated yet for document #${saleId}.`);
  }

  const docNumber = String(sale.dynamic_fields?.documentNumber || sale.project_name || `DOC-${sale.id}`);
  const version = Number(sale.pdf_version) || 1;
  const filename = sale.pdf_path || `${sanitizePathSegment(docNumber)}-v${version}.pdf`;

  const signedUrl = buildSignedDownloadUrl({
    baseUrl,
    saleId: sale.id,
    fileId: sale.pdf_drive_file_id,
    filename
  });

  return {
    quotationId: sale.id,
    documentNumber: docNumber,
    pdfPath: filename,
    pdfDriveFileId: sale.pdf_drive_file_id,
    pdfVersion: version,
    pdfGeneratedAt: sale.pdf_generated_at || new Date().toISOString(),
    signedUrl,
    expiresIn: SIGNED_URL_TTL_SECONDS,
    filename
  };
}

/**
 * Downloads the raw PDF Buffer from Google Drive by file ID.
 */
export async function downloadStoredQuotationPdf(fileId: string): Promise<Buffer> {
  return downloadPdfFromDrive(fileId);
}

import { DocumentData } from '../types';
import {
  DEFAULT_QUOTATION_TERMS,
  isReceiptWordingTerms,
  normalizeCompanyAddress,
  normalizeCompanyName
} from '../../../../shared/quotation';

/**
 * Constructs a DocumentStudio-compatible DocumentData object from a saved `sales` record,
 * merging live customer and company settings data so edits always stay current.
 */
export function buildDocDataFromSale(
  sale: any,
  settings?: any,
  overrideMode?: 'quotation' | 'invoice',
  overrideDocNumber?: string
): DocumentData {
  const df = sale?.dynamic_fields || {};
  const fullDoc = df.fullDocData || {};
  const inferredMode: 'quotation' | 'invoice' =
    overrideMode ||
    (df.mode === 'quotation' || sale?.status === 'Quotation' || sale?.category?.toLowerCase().includes('quotation')
      ? 'quotation'
      : 'invoice');

  const customerAddress =
    sale?.customers?.dynamic_fields?.address ||
    fullDoc.customerAddress ||
    df.customerAddress ||
    df.venue ||
    '';

  return {
    ...fullDoc,
    id: overrideMode && overrideMode !== df.mode ? undefined : sale?.id,
    isPaymentReceiptView: false,
    paymentSummary: undefined,
    mode: inferredMode,
    documentNumber: overrideDocNumber || df.documentNumber || sale?.project_name || `DOC-${sale?.id}`,
    issueDate: overrideMode === 'invoice' && df.mode === 'quotation'
      ? new Date().toISOString().split('T')[0]
      : df.issueDate || sale?.created_at?.split('T')[0] || new Date().toISOString().split('T')[0],
    dueDate: df.dueDate || sale?.created_at?.split('T')[0] || new Date().toISOString().split('T')[0],
    customerId: sale?.customer_id || fullDoc.customerId || null,
    customerName: sale?.customers?.name || fullDoc.customerName || df.customerName || '',
    customerCompany: sale?.customers?.company || fullDoc.customerCompany || df.customerCompany || '',
    customerAddress,
    customerEmail: sale?.customers?.email || fullDoc.customerEmail || df.customerEmail || '',
    customerPhone: sale?.customers?.phone || fullDoc.customerPhone || df.customerPhone || '',
    customerGst: sale?.customers?.gst || fullDoc.customerGst || df.customerGst || '',
    venue: fullDoc.venue || df.venue || customerAddress,
    bookingRef: df.bookingRef || `FUT-${sale?.id}`,
    items:
      df.items && df.items.length > 0
        ? df.items
        : [
            {
              id: 'item_1',
              name: sale?.service_product || 'Robotics Services',
              category: sale?.category || 'Service',
              quantity: 1,
              rate: Number(sale?.amount) || 0,
              amount: Number(sale?.amount) || 0
            }
          ],
    transportCharges: Number(df.transportCharges ?? fullDoc.transportCharges) || 0,
    discount: Number(sale?.discount ?? df.discount) || 0,
    gstType: df.gstType || (Number(sale?.tax) > 0 ? 'cgst_sgst' : 'exempt'),
    gstRate: Number(df.gstRate ?? fullDoc.gstRate) || 18,
    logoUrl: settings?.logo || fullDoc.logoUrl || '/logo.svg',
    companyName: normalizeCompanyName(settings?.companyName || fullDoc.companyName),
    companyTagline: settings?.tagline || fullDoc.companyTagline || 'Advanced Humanoid & Quadruped Robotics, High-Tech Stage Deployments & Automation',
    companyAddress: normalizeCompanyAddress(settings?.companyAddress || fullDoc.companyAddress),
    brandPreset: fullDoc.brandPreset || 'Neo-Core',
    badgeBg: fullDoc.badgeBg || 'dark',
    signatoryName: fullDoc.signatoryName || 'Albin - Operations Lead',
    signatoryDesignation: fullDoc.signatoryDesignation || 'Authorized Signatory, Futurr Innovations and Research',
    signatureDataUrl: settings?.signature || fullDoc.signatureDataUrl,
    termsAndConditions:
      inferredMode === 'quotation' && isReceiptWordingTerms(fullDoc.termsAndConditions || df.termsAndConditions)
        ? DEFAULT_QUOTATION_TERMS
        : (fullDoc.termsAndConditions || df.termsAndConditions || DEFAULT_QUOTATION_TERMS),
    bankDetails: fullDoc.bankDetails ||
      df.bankDetails || {
        bankName: settings?.bank_name || 'HDFC Bank Ltd',
        accountNumber: settings?.bank_account || '50200088921044',
        ifsc: settings?.bank_ifsc || 'HDFC0001234',
        accountHolder: settings?.companyName || 'Futurr Innovations and Research',
        upiId: settings?.bank_upi || 'futurr@upi'
      },
    pdfPath: sale?.pdf_path ?? null,
    pdfVersion: Number(sale?.pdf_version) || 0,
    pdfGeneratedAt: sale?.pdf_generated_at ?? null
  };
}

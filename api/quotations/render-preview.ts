import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import {
  normalizeCompanyAddress,
  normalizeCompanyName,
  normalizeGstType,
  normalizeLineItems,
  sanitizePathSegment
} from '../../shared/quotation.js';
import { generateDocumentPdfBuffer } from '../_lib/pdfGenerator.js';
import { HttpError, requireAuthorizedUser } from '../_lib/supabaseAdmin.js';

const LineItemSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  description: z.string().optional(),
  category: z.string().optional(),
  quantity: z.coerce.number().min(0),
  rate: z.coerce.number().min(0)
});

const RenderPreviewSchema = z.object({
  mode: z.enum(['quotation', 'invoice', 'receipt']).default('quotation'),
  documentNumber: z.string().min(1).default('DRAFT'),
  issueDate: z.string().default(''),
  dueDate: z.string().default(''),
  customerName: z.string().default(''),
  customerCompany: z.string().optional(),
  customerAddress: z.string().optional(),
  customerEmail: z.string().optional(),
  customerPhone: z.string().optional(),
  customerGst: z.string().optional(),
  venue: z.string().optional(),
  bookingRef: z.string().optional(),
  items: z.array(LineItemSchema).default([]),
  transportCharges: z.coerce.number().min(0).default(0),
  discount: z.coerce.number().min(0).default(0),
  gstType: z.enum(['exempt', 'not_applicable', 'cgst_sgst', 'igst']).default('exempt'),
  gstRate: z.coerce.number().min(0).max(100).default(18),
  companyName: z.string().optional(),
  companyTagline: z.string().optional(),
  companyAddress: z.string().optional(),
  signatoryName: z.string().optional(),
  signatoryDesignation: z.string().optional(),
  termsAndConditions: z.string().optional(),
  bankDetails: z
    .object({
      bankName: z.string().optional(),
      accountNumber: z.string().optional(),
      ifsc: z.string().optional(),
      accountHolder: z.string().optional(),
      upiId: z.string().optional()
    })
    .optional()
});

/**
 * Renders an unsaved/dirty draft PDF on the server using the exact same generator
 * without writing to the database or Storage. Requires Admin/Accountant auth.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  try {
    const { adminClient } = await requireAuthorizedUser(req);
    const raw = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
    const parsed = RenderPreviewSchema.safeParse(raw);

    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid document payload.'
      });
    }

    const { data: settings } = await adminClient.from('settings').select('*').eq('id', 1).maybeSingle();
    const d = parsed.data;

    const buffer = await generateDocumentPdfBuffer({
      mode: d.mode,
      documentNumber: d.documentNumber,
      issueDate: d.issueDate,
      dueDate: d.dueDate,
      customerName: d.customerName,
      customerCompany: d.customerCompany,
      customerAddress: d.customerAddress,
      customerEmail: d.customerEmail,
      customerPhone: d.customerPhone,
      customerGst: d.customerGst,
      venue: d.venue,
      bookingRef: d.bookingRef,
      items: normalizeLineItems(d.items),
      transportCharges: d.transportCharges,
      discount: d.discount,
      gstType: normalizeGstType(d.gstType),
      gstRate: d.gstRate,
      logoUrl: settings?.logo || '/logo.svg',
      companyName: normalizeCompanyName(settings?.companyName || d.companyName),
      companyTagline: settings?.tagline || d.companyTagline,
      companyAddress: normalizeCompanyAddress(d.companyAddress || settings?.companyAddress),
      signatoryName: d.signatoryName || 'Authorized Signatory',
      signatoryDesignation:
        d.signatoryDesignation || `Authorized Signatory, ${normalizeCompanyName(settings?.companyName)}`,
      signatureDataUrl: settings?.signature,
      termsAndConditions: d.termsAndConditions,
      bankDetails: {
        bankName: d.bankDetails?.bankName || settings?.bank_name || '',
        accountNumber: d.bankDetails?.accountNumber || settings?.bank_account || '',
        ifsc: d.bankDetails?.ifsc || settings?.bank_ifsc || '',
        accountHolder: d.bankDetails?.accountHolder || settings?.companyName || 'Futurr Innovations and Research',
        upiId: d.bankDetails?.upiId || settings?.bank_upi || ''
      }
    });

    const filename = `${sanitizePathSegment(d.documentNumber)}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(buffer);
  } catch (err: any) {
    if (err instanceof HttpError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[render-preview] Error:', err?.message || err);
    return res.status(500).json({ error: 'Failed to render PDF preview on server.' });
  }
}

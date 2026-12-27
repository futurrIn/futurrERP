import type { VercelRequest, VercelResponse } from '@vercel/node';
import { verifyPdfDownloadToken } from '../_lib/pdfDownloadToken.js';
import { renderQuotationPdfById } from '../_lib/quotationPdfService.js';
import { HttpError, getServiceRoleClient } from '../_lib/supabaseAdmin.js';
import { sanitizePathSegment } from '../../shared/quotation.js';

/**
 * Generates and streams a quotation/invoice A4 PDF on the fly when accessed via a
 * valid 10-minute HMAC-signed link. No external storage bucket required.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'private, no-store');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed. Use GET.' });
  }

  try {
    const token = typeof req.query?.token === 'string' ? req.query.token : '';
    const payload = verifyPdfDownloadToken(token);
    const adminClient = getServiceRoleClient();
    const { buffer, filename } = await renderQuotationPdfById(adminClient, payload.saleId);

    const safeFilename = `${sanitizePathSegment((payload.filename || filename).replace(/\.pdf$/i, ''))}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    return res.status(200).send(buffer);
  } catch (err: any) {
    if (err instanceof HttpError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[pdf-download] Error:', err?.message || err);
    return res.status(500).json({ error: 'Failed to generate PDF on the fly.' });
  }
}

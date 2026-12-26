import type { VercelRequest, VercelResponse } from '@vercel/node';
import { downloadPdfFromDrive } from '../_lib/googleDrive.js';
import { verifyPdfDownloadToken } from '../_lib/pdfDownloadToken.js';
import { HttpError } from '../_lib/supabaseAdmin.js';
import { sanitizePathSegment } from '../../shared/quotation.js';

/**
 * Streams a private Google Drive PDF using a 10-minute HMAC-signed link.
 * Never exposes Google Drive credentials or requires public Drive folder sharing.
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
    const pdfBuffer = await downloadPdfFromDrive(payload.fileId);

    const safeFilename = `${sanitizePathSegment(payload.filename.replace(/\.pdf$/i, ''))}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    return res.status(200).send(pdfBuffer);
  } catch (err: any) {
    if (err instanceof HttpError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[pdf-download] Error:', err?.message || err);
    return res.status(500).json({ error: 'Failed to download PDF from Google Drive.' });
  }
}

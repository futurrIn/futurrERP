import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { HttpError, requireAuthorizedUser } from '../_lib/supabaseAdmin.js';
import { generateAndStoreQuotationPdf } from '../_lib/quotationPdfService.js';
import { getPublicBaseUrl } from '../_lib/mcpAuth.js';

const BodySchema = z.object({
  id: z.coerce.number().int().positive('A valid quotation/document id is required.')
});

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  try {
    const { adminClient } = await requireAuthorizedUser(req);
    const parsed = BodySchema.safeParse(typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid request body.'
      });
    }

    const result = await generateAndStoreQuotationPdf(
      adminClient,
      parsed.data.id,
      getPublicBaseUrl(req)
    );
    return res.status(200).json(result);
  } catch (err: any) {
    if (err instanceof HttpError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[generate-pdf] Error:', err?.message || err);
    return res.status(500).json({
      error: 'Failed to generate PDF on server. Please try again.'
    });
  }
}

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { HttpError, requireAuthorizedUser } from '../_lib/supabaseAdmin.js';
import { getSignedQuotationPdfUrl } from '../_lib/quotationPdfService.js';
import { getPublicBaseUrl } from '../_lib/mcpAuth.js';

const QuerySchema = z.object({
  id: z.coerce.number().int().positive('A valid quotation/document id is required.'),
  generateIfMissing: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === 'true' || v === '1')
});

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed. Use GET or POST.' });
  }

  try {
    const { adminClient } = await requireAuthorizedUser(req);
    const raw =
      req.method === 'POST'
        ? typeof req.body === 'string'
          ? JSON.parse(req.body || '{}')
          : req.body
        : req.query;

    const parsed = QuerySchema.safeParse(raw);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid parameters.'
      });
    }

    const result = await getSignedQuotationPdfUrl(
      adminClient,
      parsed.data.id,
      getPublicBaseUrl(req),
      Boolean(parsed.data.generateIfMissing)
    );
    return res.status(200).json(result);
  } catch (err: any) {
    if (err instanceof HttpError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[pdf-url] Error:', err?.message || err);
    return res.status(500).json({
      error: 'Failed to create signed PDF URL.'
    });
  }
}

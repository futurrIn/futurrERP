import crypto from 'node:crypto';
import { SIGNED_URL_TTL_SECONDS } from '../../shared/quotation.js';
import { HttpError } from './supabaseAdmin.js';

export interface PdfDownloadTokenPayload {
  saleId: number;
  fileId: string;
  filename: string;
  exp: number; // Unix seconds
}

function getSigningKey(): Buffer {
  const baseSecret = process.env.PDF_LINK_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!baseSecret) {
    throw new HttpError(500, 'Server misconfiguration: PDF_LINK_SECRET / SUPABASE_SERVICE_ROLE_KEY is missing.');
  }
  // Domain-separated HMAC key so raw server credentials are never used directly as signing keys
  return crypto.createHash('sha256').update(`futurr-pdf-link-v1:${baseSecret}`, 'utf8').digest();
}

/**
 * Creates a short-lived (default 10-minute) HMAC-SHA256 signed download token
 * for streaming a private Google Drive PDF without making the Drive file public.
 */
export function createPdfDownloadToken(params: {
  saleId: number;
  fileId: string;
  filename: string;
  ttlSeconds?: number;
}): string {
  const ttl = params.ttlSeconds ?? SIGNED_URL_TTL_SECONDS;
  const payload: PdfDownloadTokenPayload = {
    saleId: params.saleId,
    fileId: params.fileId,
    filename: params.filename,
    exp: Math.floor(Date.now() / 1000) + ttl
  };

  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningKey()).update(encoded, 'ascii').digest('base64url');
  return `${encoded}.${sig}`;
}

/**
 * Verifies a signed download token using constant-time HMAC comparison and expiry check.
 */
export function verifyPdfDownloadToken(token: string): PdfDownloadTokenPayload {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    throw new HttpError(401, 'Invalid download link.');
  }

  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new HttpError(401, 'Malformed download link.');
  }

  const [encoded, providedSig] = parts;
  const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(encoded, 'ascii').digest('base64url');

  const bufA = Buffer.from(providedSig, 'ascii');
  const bufB = Buffer.from(expectedSig, 'ascii');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    throw new HttpError(401, 'Download link signature is invalid.');
  }

  let parsed: PdfDownloadTokenPayload;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    throw new HttpError(401, 'Download link payload could not be decoded.');
  }

  if (!parsed?.fileId || !parsed?.filename || !Number.isFinite(parsed?.exp)) {
    throw new HttpError(401, 'Download link payload is incomplete.');
  }

  if (parsed.exp <= Math.floor(Date.now() / 1000)) {
    throw new HttpError(401, 'This download link has expired. Please request a fresh link.');
  }

  return parsed;
}

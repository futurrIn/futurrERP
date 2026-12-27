import crypto from 'node:crypto';
import { SIGNED_URL_TTL_SECONDS } from '../../shared/quotation.js';
import { HttpError } from './supabaseAdmin.js';

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
}

const EMPTY_PAYLOAD_HASH = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const REGION = 'auto';
const SERVICE = 's3';

export function getR2Config(): R2Config {
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = (process.env.R2_BUCKET_NAME || '').trim();

  const missing: string[] = [];
  if (!accountId) missing.push('R2_ACCOUNT_ID');
  if (!accessKeyId) missing.push('R2_ACCESS_KEY_ID');
  if (!secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
  if (!bucketName) missing.push('R2_BUCKET_NAME');

  if (missing.length > 0) {
    throw new HttpError(
      500,
      `Cloudflare R2 is not configured yet. Missing environment variable(s): ${missing.join(', ')}.`
    );
  }

  return { accountId, accessKeyId, secretAccessKey, bucketName };
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeKeyPath(key: string): string {
  return key
    .replace(/^\/+/, '')
    .split('/')
    .map(encodeRfc3986)
    .join('/');
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmac(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function getSigningKey(secretAccessKey: string, dateStamp: string): Buffer {
  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, REGION);
  const kService = hmac(kRegion, SERVICE);
  return hmac(kService, 'aws4_request');
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, ''); // YYYYMMDDTHHMMSSZ
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8)
  };
}

function buildEndpoint(config: R2Config, key: string): { host: string; canonicalUri: string; url: string } {
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = `/${encodeRfc3986(config.bucketName)}/${encodeKeyPath(key)}`;
  return {
    host,
    canonicalUri,
    url: `https://${host}${canonicalUri}`
  };
}

function signRequestHeaders(params: {
  config: R2Config;
  method: 'PUT' | 'GET' | 'DELETE';
  canonicalUri: string;
  host: string;
  payloadHash: string;
  contentType?: string;
  now?: Date;
}): Record<string, string> {
  const { amzDate, dateStamp } = formatAmzDate(params.now || new Date());
  const credentialScope = `${dateStamp}/${REGION}/${SERVICE}/aws4_request`;

  const headersToSign: Record<string, string> = {
    host: params.host,
    'x-amz-content-sha256': params.payloadHash,
    'x-amz-date': amzDate
  };
  if (params.contentType) {
    headersToSign['content-type'] = params.contentType;
  }

  const sortedKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersToSign[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    params.method,
    params.canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    params.payloadHash
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n');

  const signingKey = getSigningKey(params.config.secretAccessKey, dateStamp);
  const signature = crypto
    .createHmac('sha256', signingKey)
    .update(stringToSign, 'utf8')
    .digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${params.config.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const out: Record<string, string> = {
    Authorization: authorization,
    'x-amz-content-sha256': params.payloadHash,
    'x-amz-date': amzDate
  };
  if (params.contentType) {
    out['Content-Type'] = params.contentType;
  }
  return out;
}

/**
 * Uploads a PDF buffer to a private Cloudflare R2 bucket via SigV4 PUT.
 * Uses versioned keys (e.g. quotations/7/QUO-FUT-1001-v1.pdf) so files are never overwritten in place.
 */
export async function uploadPdfToR2(params: {
  key: string;
  pdfBuffer: Buffer;
}): Promise<{ key: string }> {
  const config = getR2Config();
  const { host, canonicalUri, url } = buildEndpoint(config, params.key);
  const payloadHash = sha256Hex(params.pdfBuffer);
  const headers = signRequestHeaders({
    config,
    method: 'PUT',
    canonicalUri,
    host,
    payloadHash,
    contentType: 'application/pdf'
  });

  const res = await fetch(url, {
    method: 'PUT',
    headers,
    body: new Uint8Array(params.pdfBuffer)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new HttpError(
      502,
      `Cloudflare R2 upload failed (HTTP ${res.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`
    );
  }

  return { key: params.key };
}

/**
 * Downloads raw PDF bytes from a private Cloudflare R2 bucket via SigV4 GET.
 */
export async function downloadPdfFromR2(key: string): Promise<Buffer> {
  if (!key || !key.trim()) {
    throw new HttpError(400, 'R2 object key is required.');
  }

  const config = getR2Config();
  const { host, canonicalUri, url } = buildEndpoint(config, key);
  const headers = signRequestHeaders({
    config,
    method: 'GET',
    canonicalUri,
    host,
    payloadHash: EMPTY_PAYLOAD_HASH
  });

  const res = await fetch(url, {
    method: 'GET',
    headers
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new HttpError(
      res.status === 404 ? 404 : 502,
      `Cloudflare R2 download failed (HTTP ${res.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`
    );
  }

  const arr = await res.arrayBuffer();
  return Buffer.from(arr);
}

/**
 * Deletes a previous object version from Cloudflare R2 via SigV4 DELETE.
 * Ignores 404 if the object was already removed.
 */
export async function deleteR2Object(key: string): Promise<boolean> {
  if (!key || !key.trim()) return false;

  const config = getR2Config();
  const { host, canonicalUri, url } = buildEndpoint(config, key);
  const headers = signRequestHeaders({
    config,
    method: 'DELETE',
    canonicalUri,
    host,
    payloadHash: EMPTY_PAYLOAD_HASH
  });

  const res = await fetch(url, {
    method: 'DELETE',
    headers
  });

  if (res.status === 404 || res.status === 204 || res.ok) {
    return true;
  }

  const errText = await res.text().catch(() => '');
  throw new HttpError(
    502,
    `Failed to delete old R2 object (HTTP ${res.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`
  );
}

/**
 * Generates a real AWS SigV4 presigned GET URL directly against the private Cloudflare R2
 * bucket, strictly expiring in 10 minutes (600s). Bucket stays 100% private.
 */
export function createR2SignedDownloadUrl(params: {
  key: string;
  filename: string;
  expiresInSeconds?: number;
  now?: Date;
}): string {
  const config = getR2Config();
  const { host, canonicalUri, url } = buildEndpoint(config, params.key);
  const expiresIn = Math.min(604800, Math.max(1, params.expiresInSeconds ?? SIGNED_URL_TTL_SECONDS));
  const { amzDate, dateStamp } = formatAmzDate(params.now || new Date());
  const credentialScope = `${dateStamp}/${REGION}/${SERVICE}/aws4_request`;
  const safeFilename = params.filename.replace(/["\\\r\n]/g, '_');

  const queryParams: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${config.accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresIn),
    'X-Amz-SignedHeaders': 'host',
    'response-content-disposition': `attachment; filename="${safeFilename}"`,
    'response-content-type': 'application/pdf'
  };

  const canonicalQueryString = Object.keys(queryParams)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryParams[k])}`)
    .join('&');

  const canonicalRequest = [
    'GET',
    canonicalUri,
    canonicalQueryString,
    `host:${host}\n`,
    'host',
    'UNSIGNED-PAYLOAD'
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n');

  const signingKey = getSigningKey(config.secretAccessKey, dateStamp);
  const signature = crypto
    .createHmac('sha256', signingKey)
    .update(stringToSign, 'utf8')
    .digest('hex');

  return `${url}?${canonicalQueryString}&X-Amz-Signature=${signature}`;
}

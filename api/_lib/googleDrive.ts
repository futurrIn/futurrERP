import { HttpError } from './supabaseAdmin.js';

export interface GoogleDriveConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  folderId: string;
}

export interface DriveUploadResult {
  id: string;
  name: string;
  webViewLink?: string;
}

let cachedToken: { accessToken: string; expiresAtMs: number } | null = null;

export function getGoogleDriveConfig(): GoogleDriveConfig {
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  const refreshToken = (process.env.GOOGLE_REFRESH_TOKEN || '').trim();
  const folderId = (process.env.GOOGLE_DRIVE_FOLDER_ID || '').trim();

  const missing: string[] = [];
  if (!clientId) missing.push('GOOGLE_CLIENT_ID');
  if (!clientSecret) missing.push('GOOGLE_CLIENT_SECRET');
  if (!refreshToken) missing.push('GOOGLE_REFRESH_TOKEN');
  if (!folderId) missing.push('GOOGLE_DRIVE_FOLDER_ID');

  if (missing.length > 0) {
    throw new HttpError(
      500,
      `Google Drive is not configured yet. Missing environment variable(s): ${missing.join(', ')}.`
    );
  }

  return { clientId, clientSecret, refreshToken, folderId };
}

async function getDriveAccessToken(config: GoogleDriveConfig): Promise<string> {
  if (cachedToken && cachedToken.expiresAtMs > Date.now() + 60_000) {
    return cachedToken.accessToken;
  }

  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: config.refreshToken,
    grant_type: 'refresh_token'
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });

  const payload: any = await res.json().catch(() => ({}));
  if (!res.ok || !payload.access_token) {
    throw new HttpError(
      502,
      `Google OAuth token refresh failed: ${payload.error_description || payload.error || `HTTP ${res.status}`}`
    );
  }

  const expiresInSec = Number(payload.expires_in) || 3500;
  cachedToken = {
    accessToken: payload.access_token,
    expiresAtMs: Date.now() + expiresInSec * 1000
  };
  return payload.access_token;
}

/**
 * Resets cached access token (primarily for tests).
 */
export function clearGoogleDriveTokenCache(): void {
  cachedToken = null;
}

/**
 * Uploads a new PDF file into the configured private Google Drive folder.
 * Always creates a brand-new Drive file ID so existing files are never overwritten.
 */
export async function uploadPdfToDrive(params: {
  filename: string;
  pdfBuffer: Buffer;
  folderId?: string;
}): Promise<DriveUploadResult> {
  const config = getGoogleDriveConfig();
  const accessToken = await getDriveAccessToken(config);
  const targetFolder = params.folderId || config.folderId;

  const boundary = `futurr_pdf_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const metadata = JSON.stringify({
    name: params.filename,
    mimeType: 'application/pdf',
    parents: [targetFolder]
  });

  const preamble = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
      `--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`,
    'utf8'
  );
  const closing = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const multipartBody = Buffer.concat([preamble, params.pdfBuffer, closing]);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`
      },
      body: multipartBody
    }
  );

  const payload: any = await res.json().catch(() => ({}));
  if (!res.ok || !payload.id) {
    throw new HttpError(
      502,
      `Google Drive upload failed: ${payload?.error?.message || `HTTP ${res.status}`}`
    );
  }

  return {
    id: String(payload.id),
    name: String(payload.name || params.filename),
    webViewLink: payload.webViewLink ? String(payload.webViewLink) : undefined
  };
}

/**
 * Downloads raw PDF bytes from a private Google Drive file by ID.
 */
export async function downloadPdfFromDrive(fileId: string): Promise<Buffer> {
  if (!fileId || !fileId.trim()) {
    throw new HttpError(400, 'Google Drive file ID is required.');
  }

  const config = getGoogleDriveConfig();
  const accessToken = await getDriveAccessToken(config);

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId.trim())}?alt=media`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new HttpError(
      res.status === 404 ? 404 : 502,
      `Google Drive download failed (HTTP ${res.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`
    );
  }

  const arr = await res.arrayBuffer();
  return Buffer.from(arr);
}

/**
 * Moves a Google Drive file to Trash (recoverable for 30 days, never permanently deletes).
 * Ignores 404 if the file was already removed manually.
 */
export async function trashDriveFile(fileId: string): Promise<boolean> {
  if (!fileId || !fileId.trim()) return false;

  const config = getGoogleDriveConfig();
  const accessToken = await getDriveAccessToken(config);

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId.trim())}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ trashed: true })
    }
  );

  if (res.status === 404) {
    return true;
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new HttpError(
      502,
      `Failed to move old Google Drive file to Trash (HTTP ${res.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`
    );
  }
  return true;
}

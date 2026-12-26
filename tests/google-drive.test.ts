import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearGoogleDriveTokenCache,
  trashDriveFile,
  uploadPdfToDrive
} from '../api/_lib/googleDrive';
import {
  createPdfDownloadToken,
  verifyPdfDownloadToken
} from '../api/_lib/pdfDownloadToken';
import { generateAndStoreQuotationPdf } from '../api/_lib/quotationPdfService';

describe('Google Drive PDF storage & signed download links', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_REFRESH_TOKEN = 'test-refresh-token';
    process.env.GOOGLE_DRIVE_FOLDER_ID = 'test-folder-123';
    process.env.PDF_LINK_SECRET = 'test-signing-secret-for-unit-tests';
    clearGoogleDriveTokenCache();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('signs and verifies 10-minute HMAC download tokens and rejects tampering/expiry', () => {
    const token = createPdfDownloadToken({
      saleId: 42,
      fileId: 'drive-file-abc',
      filename: 'QUO-FUT-1001-v1.pdf',
      ttlSeconds: 600
    });

    const decoded = verifyPdfDownloadToken(token);
    expect(decoded.saleId).toBe(42);
    expect(decoded.fileId).toBe('drive-file-abc');
    expect(decoded.filename).toBe('QUO-FUT-1001-v1.pdf');

    // Tampered token must fail with 401
    const [payloadPart, sigPart] = token.split('.');
    const badSig = sigPart.slice(0, -1) + (sigPart.endsWith('a') ? 'b' : 'a');
    expect(() => verifyPdfDownloadToken(`${payloadPart}.${badSig}`)).toThrow(/signature is invalid/i);

    // Expired token must fail with 401
    const expiredToken = createPdfDownloadToken({
      saleId: 42,
      fileId: 'drive-file-abc',
      filename: 'QUO-FUT-1001-v1.pdf',
      ttlSeconds: -10
    });
    expect(() => verifyPdfDownloadToken(expiredToken)).toThrow(/expired/i);
  });

  it('uploads a new PDF file without overwriting, updates DB, then moves the previous file to Trash', async () => {
    const events: string[] = [];

    globalThis.fetch = vi.fn(async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes('oauth2.googleapis.com/token')) {
        events.push('oauth-token');
        return new Response(JSON.stringify({ access_token: 'tok-1', expires_in: 3600 }), { status: 200 });
      }
      if (urlStr.includes('/upload/drive/v3/files')) {
        events.push('drive-upload-new');
        return new Response(JSON.stringify({ id: 'new-file-id-v2', name: 'QUO-FUT-1001-v2.pdf' }), { status: 200 });
      }
      if (urlStr.includes('/drive/v3/files/old-file-id-v1') && init?.method === 'PATCH') {
        const body = JSON.parse(init.body);
        expect(body).toEqual({ trashed: true });
        events.push('drive-trash-old');
        return new Response(JSON.stringify({ id: 'old-file-id-v1', trashed: true }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${urlStr}`);
    }) as any;

    const adminClient: any = {
      from: (table: string) => {
        if (table === 'sales') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: 7,
                    project_name: 'QUO-FUT-1001',
                    status: 'Quotation',
                    created_at: '2026-12-26T10:00:00Z',
                    pdf_path: 'QUO-FUT-1001-v1.pdf',
                    pdf_drive_file_id: 'old-file-id-v1',
                    pdf_version: 1,
                    customers: { name: 'Test Client' },
                    dynamic_fields: {
                      documentNumber: 'QUO-FUT-1001',
                      mode: 'quotation',
                      items: [{ name: 'Robot', quantity: 1, rate: 50000, amount: 50000 }],
                      transportCharges: 0,
                      discount: 0,
                      gstType: 'exempt',
                      gstRate: 18
                    }
                  },
                  error: null
                })
              })
            }),
            update: (payload: any) => ({
              eq: async () => {
                events.push('db-update');
                expect(payload.pdf_path).toBe('QUO-FUT-1001-v2.pdf');
                expect(payload.pdf_drive_file_id).toBe('new-file-id-v2');
                expect(payload.pdf_version).toBe(2);
                return { error: null };
              }
            })
          };
        }
        if (table === 'settings') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: 1, companyName: 'Futurr Innovations and Research' },
                  error: null
                })
              })
            })
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      }
    };

    const result = await generateAndStoreQuotationPdf(adminClient, 7, 'https://futurr-erp.vercel.app');

    expect(result.pdfVersion).toBe(2);
    expect(result.filename).toBe('QUO-FUT-1001-v2.pdf');
    expect(result.pdfDriveFileId).toBe('new-file-id-v2');
    expect(result.expiresIn).toBe(600);
    expect(result.signedUrl).toContain('https://futurr-erp.vercel.app/api/quotations/pdf-download?token=');

    // Crucial ordering guarantee: upload new -> DB update -> trash old
    expect(events).toEqual(['oauth-token', 'drive-upload-new', 'db-update', 'drive-trash-old']);
  });

  it('trashes the newly uploaded orphan file and leaves the old file intact if DB update fails', async () => {
    const trashedIds: string[] = [];

    globalThis.fetch = vi.fn(async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'tok-2', expires_in: 3600 }), { status: 200 });
      }
      if (urlStr.includes('/upload/drive/v3/files')) {
        return new Response(JSON.stringify({ id: 'orphan-file-id', name: 'QUO-FUT-1001-v2.pdf' }), { status: 200 });
      }
      if (init?.method === 'PATCH' && urlStr.includes('/drive/v3/files/')) {
        const id = decodeURIComponent(urlStr.split('/drive/v3/files/')[1]);
        trashedIds.push(id);
        return new Response(JSON.stringify({ id, trashed: true }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${urlStr}`);
    }) as any;

    const adminClient: any = {
      from: (table: string) => {
        if (table === 'sales') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: 7,
                    project_name: 'QUO-FUT-1001',
                    status: 'Quotation',
                    pdf_drive_file_id: 'keep-this-old-file',
                    pdf_version: 1,
                    dynamic_fields: {
                      documentNumber: 'QUO-FUT-1001',
                      mode: 'quotation',
                      items: [{ name: 'Robot', quantity: 1, rate: 50000, amount: 50000 }]
                    }
                  },
                  error: null
                })
              })
            }),
            update: () => ({
              eq: async () => ({ error: { message: 'simulated DB error' } })
            })
          };
        }
        return {
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: { id: 1 }, error: null }) })
          })
        };
      }
    };

    await expect(
      generateAndStoreQuotationPdf(adminClient, 7, 'https://futurr-erp.vercel.app')
    ).rejects.toThrow(/failed to update record metadata/i);

    expect(trashedIds).toEqual(['orphan-file-id']);
  });

  it('throws clear error listing missing Google Drive env vars', async () => {
    delete process.env.GOOGLE_REFRESH_TOKEN;
    delete process.env.GOOGLE_DRIVE_FOLDER_ID;
    await expect(
      uploadPdfToDrive({ filename: 'test.pdf', pdfBuffer: Buffer.from('%PDF-1.4') })
    ).rejects.toThrow(/GOOGLE_REFRESH_TOKEN.*GOOGLE_DRIVE_FOLDER_ID/);

    await expect(trashDriveFile('some-id')).rejects.toThrow(/GOOGLE_REFRESH_TOKEN/);
  });
});

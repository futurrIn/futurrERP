import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createR2SignedDownloadUrl,
  deleteR2Object,
  uploadPdfToR2
} from '../api/_lib/r2Storage';
import { generateAndStoreQuotationPdf } from '../api/_lib/quotationPdfService';

describe('Cloudflare R2 private PDF storage', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.R2_ACCOUNT_ID = 'acct123456';
    process.env.R2_ACCESS_KEY_ID = 'AKIA_TEST_KEY';
    process.env.R2_SECRET_ACCESS_KEY = 'secret_test_value_123456';
    process.env.R2_BUCKET_NAME = 'futurr-quotations';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('creates a valid SigV4 presigned GET URL expiring in 600s (10 min)', () => {
    const url = createR2SignedDownloadUrl({
      key: 'quotations/7/QUO-FUT-1001-v2.pdf',
      filename: 'QUO-FUT-1001-v2.pdf',
      expiresInSeconds: 600,
      now: new Date('2026-12-27T12:00:00Z')
    });

    const parsed = new URL(url);
    expect(parsed.hostname).toBe('acct123456.r2.cloudflarestorage.com');
    expect(parsed.pathname).toBe('/futurr-quotations/quotations/7/QUO-FUT-1001-v2.pdf');
    expect(parsed.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(parsed.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(parsed.searchParams.get('X-Amz-Credential')).toBe('AKIA_TEST_KEY/20261227/auto/s3/aws4_request');
    expect(parsed.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(parsed.searchParams.get('response-content-disposition')).toBe(
      'attachment; filename="QUO-FUT-1001-v2.pdf"'
    );
    expect(parsed.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/);
  });

  it('uploads a new versioned key, updates DB, then deletes the previous R2 object', async () => {
    const events: string[] = [];

    globalThis.fetch = vi.fn(async (url: any, init?: any) => {
      const urlStr = String(url);
      if (init?.method === 'PUT' && urlStr.endsWith('/quotations/7/QUO-FUT-1001-v2.pdf')) {
        events.push('r2-put-v2');
        expect(init.headers['Content-Type']).toBe('application/pdf');
        expect(init.headers['Authorization']).toContain('AWS4-HMAC-SHA256 Credential=AKIA_TEST_KEY/');
        return new Response(null, { status: 200 });
      }
      if (init?.method === 'DELETE' && urlStr.endsWith('/quotations/7/QUO-FUT-1001-v1.pdf')) {
        events.push('r2-delete-v1');
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${init?.method} ${urlStr}`);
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
                    created_at: '2026-12-27T10:00:00Z',
                    pdf_path: 'quotations/7/QUO-FUT-1001-v1.pdf',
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
                expect(payload.pdf_path).toBe('quotations/7/QUO-FUT-1001-v2.pdf');
                expect(payload.pdf_version).toBe(2);
                return { error: null };
              }
            })
          };
        }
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
    };

    const result = await generateAndStoreQuotationPdf(adminClient, 7);

    expect(result.pdfVersion).toBe(2);
    expect(result.pdfPath).toBe('quotations/7/QUO-FUT-1001-v2.pdf');
    expect(result.filename).toBe('QUO-FUT-1001-v2.pdf');
    expect(result.expiresIn).toBe(600);
    expect(result.signedUrl).toContain('r2.cloudflarestorage.com/futurr-quotations/quotations/7/QUO-FUT-1001-v2.pdf');

    // Crucial ordering guarantee: upload new -> DB update -> delete old
    expect(events).toEqual(['r2-put-v2', 'db-update', 'r2-delete-v1']);
  });

  it('rolls back orphan R2 upload and preserves the old version when DB update fails', async () => {
    const deletedKeys: string[] = [];

    globalThis.fetch = vi.fn(async (url: any, init?: any) => {
      const urlStr = String(url);
      if (init?.method === 'PUT') return new Response(null, { status: 200 });
      if (init?.method === 'DELETE') {
        const parsed = new URL(urlStr);
        deletedKeys.push(parsed.pathname.replace('/futurr-quotations/', ''));
        return new Response(null, { status: 204 });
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
                    pdf_path: 'quotations/7/QUO-FUT-1001-v1.pdf',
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

    await expect(generateAndStoreQuotationPdf(adminClient, 7)).rejects.toThrow(
      /failed to update record metadata/i
    );
    expect(deletedKeys).toEqual(['quotations/7/QUO-FUT-1001-v2.pdf']);
  });

  it('throws clear error listing missing R2 env vars', async () => {
    delete process.env.R2_ACCESS_KEY_ID;
    delete process.env.R2_BUCKET_NAME;
    await expect(
      uploadPdfToR2({ key: 'test.pdf', pdfBuffer: Buffer.from('%PDF-1.4') })
    ).rejects.toThrow(/R2_ACCESS_KEY_ID.*R2_BUCKET_NAME/);

    await expect(deleteR2Object('test.pdf')).rejects.toThrow(/R2_ACCESS_KEY_ID/);
  });
});

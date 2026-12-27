import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createPdfDownloadToken,
  verifyPdfDownloadToken
} from '../api/_lib/pdfDownloadToken';
import {
  generateAndStoreQuotationPdf,
  getSignedQuotationPdfUrl,
  renderQuotationPdfById
} from '../api/_lib/quotationPdfService';

function makeMockAdminClient(initialSale: any) {
  let sale = { ...initialSale };
  return {
    getSale: () => sale,
    client: {
      from: (table: string) => {
        if (table === 'sales') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { ...sale }, error: null })
              })
            }),
            update: (payload: any) => ({
              eq: async () => {
                sale = { ...sale, ...payload };
                return { error: null };
              }
            })
          };
        }
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: 1,
                  companyName: 'Futurr Innovations and Research',
                  companyAddress: 'First Floor, AK Building, opposite KSRTC, Perinthalmanna'
                },
                error: null
              })
            })
          })
        };
      }
    } as any
  };
}

describe('On-the-fly server PDF generation (zero external storage)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.PDF_LINK_SECRET = 'unit-test-pdf-link-secret';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('signs and verifies 10-minute HMAC download tokens and blocks tampering/expiry', () => {
    const token = createPdfDownloadToken({
      saleId: 12,
      version: 2,
      filename: 'QUO-FUT-1001-v2.pdf',
      ttlSeconds: 600
    });

    const verified = verifyPdfDownloadToken(token);
    expect(verified.saleId).toBe(12);
    expect(verified.version).toBe(2);
    expect(verified.filename).toBe('QUO-FUT-1001-v2.pdf');

    const [p, s] = token.split('.');
    const tampered = `${p}.${s.slice(0, -1)}${s.endsWith('a') ? 'b' : 'a'}`;
    expect(() => verifyPdfDownloadToken(tampered)).toThrow(/signature is invalid/i);

    const expired = createPdfDownloadToken({
      saleId: 12,
      version: 2,
      filename: 'QUO-FUT-1001-v2.pdf',
      ttlSeconds: -5
    });
    expect(() => verifyPdfDownloadToken(expired)).toThrow(/expired/i);
  });

  it('bumps version metadata and returns a 10-minute signed link with zero external storage calls', async () => {
    const mock = makeMockAdminClient({
      id: 7,
      project_name: 'QUO-FUT-1001',
      status: 'Quotation',
      created_at: '2026-12-27T10:00:00Z',
      pdf_path: 'QUO-FUT-1001-v1.pdf',
      pdf_version: 1,
      customers: { name: 'Real Client' },
      dynamic_fields: {
        documentNumber: 'QUO-FUT-1001',
        mode: 'quotation',
        items: [{ name: 'Unitree G1', quantity: 1, rate: 90000, amount: 90000 }],
        transportCharges: 5000,
        discount: 0,
        gstType: 'cgst_sgst',
        gstRate: 18
      }
    });

    const res = await generateAndStoreQuotationPdf(
      mock.client,
      7,
      'https://futurr-erp.vercel.app'
    );

    expect(res.pdfVersion).toBe(2);
    expect(res.filename).toBe('QUO-FUT-1001-v2.pdf');
    expect(res.expiresIn).toBe(600);
    expect(res.signedUrl).toContain('https://futurr-erp.vercel.app/api/quotations/pdf-download?token=');
    expect(mock.getSale().pdf_version).toBe(2);
    expect(mock.getSale().pdf_path).toBe('QUO-FUT-1001-v2.pdf');

    const freshLink = await getSignedQuotationPdfUrl(
      mock.client,
      7,
      'https://futurr-erp.vercel.app'
    );
    expect(freshLink.pdfVersion).toBe(2);
    expect(freshLink.expiresIn).toBe(600);

    const rendered = await renderQuotationPdfById(mock.client, 7);
    expect(rendered.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(rendered.filename).toBe('QUO-FUT-1001-v2.pdf');
  });
});

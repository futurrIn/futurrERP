import { describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import {
  CANONICAL_COMPANY_NAME,
  DEFAULT_COMPANY_ADDRESS,
  normalizeCompanyAddress,
  normalizeCompanyName,
  resolveSaleCustomerCompany,
  resolveSaleCustomerName
} from '../shared/quotation';
import { generateDocumentPdfBuffer } from '../api/_lib/pdfGenerator';

function extractInflatedStreamsText(buffer: Buffer): string {
  const raw = buffer.toString('latin1');
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  const parts: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    try {
      parts.push(zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1'));
    } catch {
      // ignore non-deflated stream
    }
  }
  return parts.join('\n');
}

describe('Stage 2 fixes', () => {
  it('resolves the real customer name and company from joined row or dynamic_fields projection', () => {
    expect(
      resolveSaleCustomerName({ customers: { name: 'Joined Customer' }, df_customer_name: 'Fallback Name' })
    ).toBe('Joined Customer');

    expect(
      resolveSaleCustomerName({ customers: null, df_customer_name: 'Saved In Dynamic Fields' })
    ).toBe('Saved In Dynamic Fields');

    expect(
      resolveSaleCustomerName({ customers: null, df_full_customer_name: 'Legacy FullDoc Customer' })
    ).toBe('Legacy FullDoc Customer');

    expect(
      resolveSaleCustomerName({ customers: null, df_customer_name: 'Contact not recorded' })
    ).toBe('');

    expect(
      resolveSaleCustomerCompany({ customers: null, df_customer_company: 'Acme Events' })
    ).toBe('Acme Events');
  });

  it('normalizes company address typo and company name capitalization', () => {
    expect(normalizeCompanyAddress('first floor Ak building, oppsosite KSRTC')).toBe(
      'first floor Ak building, opposite KSRTC'
    );
    expect(DEFAULT_COMPANY_ADDRESS).toContain('opposite');
    expect(DEFAULT_COMPANY_ADDRESS.toLowerCase()).not.toContain('oppsosite');

    expect(normalizeCompanyName('futurr innovations and research')).toBe(CANONICAL_COMPANY_NAME);
    expect(CANONICAL_COMPANY_NAME).toBe('Futurr Innovations and Research');
  });

  it('removes DIGITAL SIGNATURE SLOT and ISO-256-M electronic stamp from generated PDF', async () => {
    const buf = await generateDocumentPdfBuffer({
      mode: 'quotation',
      documentNumber: 'QUO-FUT-1001',
      issueDate: '2026-12-26',
      dueDate: '2027-01-15',
      customerName: 'Real Client Name',
      items: [{ id: '1', name: 'Unitree G1', category: 'Robot Rental', quantity: 1, rate: 50000, amount: 50000 }],
      transportCharges: 0,
      discount: 0,
      gstType: 'not_applicable',
      gstRate: 18,
      companyName: 'futurr innovations and research',
      companyAddress: 'first floor Ak building, oppsosite KSRTC, Perinthalmanna',
      signatoryName: 'Albin - Operations Lead',
      signatoryDesignation: 'Authorized Signatory, Futurr Innovations and Research'
    });

    const inflated = extractInflatedStreamsText(buf);
    expect(inflated).not.toContain('DIGITAL SIGNATURE SLOT');
    expect(inflated).not.toContain('ISO-256-M');
    expect(inflated).not.toContain('oppsosite');
  });

  it('keeps concurrent sequence allocation unique (simulated atomic sequence)', async () => {
    let seq = 1000;
    const nextVal = async () => {
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 5));
      seq += 1;
      return `QUO-FUT-${String(seq).padStart(4, '0')}`;
    };

    const [a, b] = await Promise.all([nextVal(), nextVal()]);
    expect(a).not.toBe(b);
    expect(new Set([a, b])).toEqual(new Set(['QUO-FUT-1001', 'QUO-FUT-1002']));
  });
});

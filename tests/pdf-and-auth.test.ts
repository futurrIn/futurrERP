import { describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import { generateDocumentPdfBuffer } from '../api/_lib/pdfGenerator';
import { HttpError, requireAuthorizedUser } from '../api/_lib/supabaseAdmin';

function countPdfPages(buffer: Buffer): number {
  const str = buffer.toString('latin1');
  const matches = str.match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? matches.length : 0;
}

function hasEmbeddedToUnicodeRupee(buffer: Buffer): boolean {
  const raw = buffer.toString('latin1');
  // PDFKit compresses ToUnicode CMap streams with FlateDecode; decompress every stream and check for U+20B9 mapping
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    const chunk = Buffer.from(match[1], 'latin1');
    try {
      const inflated = zlib.inflateSync(chunk).toString('latin1');
      if (inflated.includes('<20b9>') || inflated.includes('<20B9>')) {
        return true;
      }
    } catch {
      // Not a FlateDecode stream
    }
  }
  return false;
}

describe('server PDF generation & auth guard', () => {
  it('generates a real-text A4 quotation PDF with embedded ₹ (U+20B9) glyph', async () => {
    const buf = await generateDocumentPdfBuffer({
      mode: 'quotation',
      documentNumber: 'QUO-FUT-0101',
      issueDate: '2026-12-26',
      dueDate: '2027-01-15',
      customerName: 'Test Customer',
      customerCompany: 'Acme Robotics Pvt Ltd',
      customerAddress: 'MG Road, Kochi, Kerala',
      customerGst: '32ABCDE1234F1Z5',
      venue: 'Lulu Convention Centre, Kochi',
      bookingRef: 'FUT-TEST-1',
      items: [
        { id: '1', name: 'Humanoid Robot Deployment', category: 'Robot Rental', quantity: 1, rate: 90000, amount: 90000 },
        { id: '2', name: 'Stage Setup & Calibration', category: 'Engineering', quantity: 2, rate: 15000, amount: 30000 }
      ],
      transportCharges: 10000,
      discount: 5000,
      gstType: 'cgst_sgst',
      gstRate: 18,
      companyName: 'Futurr Innovations and Research',
      companyAddress: 'First Floor AK Building, opposite KSRTC, Mannarcad Road, Perinthalmanna, Malappuram, Kerala-679322',
      signatoryName: 'Albin - Operations Lead',
      signatoryDesignation: 'Authorized Signatory, Futurr Innovations and Research',
      bankDetails: {
        bankName: 'HDFC Bank Ltd',
        accountNumber: '50200088921044',
        ifsc: 'HDFC0001234',
        upiId: 'futurr@upi'
      }
    });

    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(10_000);
    expect(countPdfPages(buf)).toBe(1);
    // Real embedded TrueType font with ToUnicode mapping for ₹ (U+20B9)
    expect(buf.toString('latin1')).toContain('/FontFile2');
    expect(hasEmbeddedToUnicodeRupee(buf)).toBe(true);
  });

  it('paginates cleanly across multiple A4 pages when items exceed single-page height', async () => {
    const manyItems = Array.from({ length: 24 }, (_, idx) => ({
      id: `item_${idx + 1}`,
      name: `Robotics Module #${idx + 1} with Operator Calibration & Safety Check`,
      category: 'Rental',
      quantity: 1,
      rate: 5000,
      amount: 5000
    }));

    const buf = await generateDocumentPdfBuffer({
      mode: 'quotation',
      documentNumber: 'QUO-FUT-0102',
      issueDate: '2026-12-26',
      dueDate: '2027-01-20',
      customerName: 'Multi-Page Test Client',
      items: manyItems,
      transportCharges: 0,
      discount: 0,
      gstType: 'igst',
      gstRate: 18,
      companyName: 'Futurr Innovations and Research'
    });

    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(countPdfPages(buf)).toBeGreaterThan(1);
  });

  it('refuses API requests without sign-in token (401)', async () => {
    const fakeReq: any = { headers: {} };
    await expect(requireAuthorizedUser(fakeReq)).rejects.toMatchObject<Partial<HttpError>>({
      statusCode: 401
    });
  });
});

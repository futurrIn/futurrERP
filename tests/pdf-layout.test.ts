import { describe, expect, it } from 'vitest';
import {
  CANONICAL_COMPANY_NAME,
  DEFAULT_QUOTATION_TERMS,
  isReceiptWordingTerms,
  normalizeCompanyAddress
} from '../shared/quotation';
import { generateDocumentPdfBuffer } from '../api/_lib/pdfGenerator';

function countPdfPages(buffer: Buffer): number {
  const matches = buffer.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? matches.length : 0;
}

describe('PDF layout & quotation content fixes', () => {
  it('capitalizes Futurr Innovations and Research inside company addresses and fixes oppsosite', () => {
    expect(
      normalizeCompanyAddress('futurr innovations and Research, first floor Ak building, oppsosite KSRTC, Kerala-679322')
    ).toBe(`${CANONICAL_COMPANY_NAME}, first floor Ak building, opposite KSRTC, Kerala-679322`);
  });

  it('detects receipt wording in quotation terms', () => {
    expect(
      isReceiptWordingTerms('Payment received with thanks. Official payment receipt generated electronically by Futurr Innovations and Research.')
    ).toBe(true);
    expect(isReceiptWordingTerms(DEFAULT_QUOTATION_TERMS)).toBe(false);
  });

  it('renders cleanly with long address, long UPI ID, receipt terms stripped, and many items', async () => {
    const manyItems = Array.from({ length: 22 }, (_, i) => ({
      id: `item_${i + 1}`,
      name: `Robotics Deployment Package #${i + 1} with Full Stage Support and Safety Inspection`,
      category: 'Service',
      quantity: 1,
      rate: 12000,
      amount: 12000
    }));

    const buf = await generateDocumentPdfBuffer({
      mode: 'quotation',
      documentNumber: 'QUO-FUT-1001',
      issueDate: '2026-12-27',
      dueDate: '2027-01-16',
      customerName: 'Acme Events India Pvt Ltd',
      customerCompany: 'Corporate Events Division',
      customerAddress: 'Suite 402, Tower B, CyberPark Phase 2, Near High Court Junction, Ernakulam, Kochi, Kerala - 682031',
      venue: 'Lulu Bolgatty International Convention Centre, Kochi',
      items: manyItems,
      transportCharges: 15000,
      discount: 10000,
      gstType: 'cgst_sgst',
      gstRate: 18,
      companyName: 'Futurr Innovations and Research',
      companyAddress:
        'futurr innovations and Research, First Floor AK Building, oppsosite KSRTC Bus Stand, Mannarcad Road, Perinthalmanna, Malappuram District, Kerala - 679322, India',
      termsAndConditions:
        'Payment received with thanks. Official payment receipt generated electronically by Futurr Innovations and Research.',
      bankDetails: {
        bankName: 'CANARA BANK PERINTHALMANNA BRANCH',
        accountNumber: '0801127000229001',
        ifsc: 'CNRB0000801',
        upiId: 'futurr.innovations.operations.very.long@okicici'
      }
    });

    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(countPdfPages(buf)).toBeGreaterThan(1);
    expect(buf.toString('latin1')).toContain('/FontFile2');
  });
});

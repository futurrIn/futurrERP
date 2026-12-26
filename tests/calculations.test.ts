import { describe, expect, it } from 'vitest';
import {
  buildPdfStoragePath,
  calculateTotals,
  normalizeGstType,
  normalizeLineItems,
  toExternalGstType
} from '../shared/quotation';

describe('shared/quotation calculations', () => {
  const baseItems = [
    { name: 'Unitree G1 Humanoid Robot', category: 'Robot Rental', quantity: 2, rate: 90000 },
    { name: 'Operator Support', category: 'Service', quantity: 1, rate: 10000 }
  ];

  it('computes totals with no GST (not_applicable / exempt), transport, and discount', () => {
    const res1 = calculateTotals({
      items: baseItems,
      transportCharges: 15000,
      discount: 5000,
      gstType: 'not_applicable'
    });
    const res2 = calculateTotals({
      items: baseItems,
      transportCharges: 15000,
      discount: 5000,
      gstType: 'exempt'
    });

    // subtotal = 190000, taxable = 190000 + 15000 - 5000 = 200000
    expect(res1).toEqual({
      subtotal: 190000,
      transportCharges: 15000,
      discount: 5000,
      taxableAmount: 200000,
      cgst: 0,
      sgst: 0,
      igst: 0,
      totalTax: 0,
      grandTotal: 200000
    });
    expect(res2).toEqual(res1);
  });

  it('computes totals with CGST + SGST (18%), transport, and discount', () => {
    const res = calculateTotals({
      items: baseItems,
      transportCharges: 15000,
      discount: 5000,
      gstType: 'cgst_sgst',
      gstRate: 18
    });

    // taxable = 200000, CGST 9% = 18000, SGST 9% = 18000, grandTotal = 236000
    expect(res.subtotal).toBe(190000);
    expect(res.taxableAmount).toBe(200000);
    expect(res.cgst).toBe(18000);
    expect(res.sgst).toBe(18000);
    expect(res.igst).toBe(0);
    expect(res.totalTax).toBe(36000);
    expect(res.grandTotal).toBe(236000);
  });

  it('computes totals with IGST (18%), transport, and discount', () => {
    const res = calculateTotals({
      items: baseItems,
      transportCharges: 15000,
      discount: 5000,
      gstType: 'igst',
      gstRate: 18
    });

    expect(res.subtotal).toBe(190000);
    expect(res.taxableAmount).toBe(200000);
    expect(res.cgst).toBe(0);
    expect(res.sgst).toBe(0);
    expect(res.igst).toBe(36000);
    expect(res.totalTax).toBe(36000);
    expect(res.grandTotal).toBe(236000);
  });

  it('recomputes item.amount from quantity * rate and ignores spoofed totals', () => {
    const normalized = normalizeLineItems([
      { description: 'Robot', category: 'Rental', quantity: 3, rate: 10000, amount: 1 }
    ]);
    expect(normalized[0].name).toBe('Robot');
    expect(normalized[0].amount).toBe(30000);

    const totals = calculateTotals({
      items: [{ name: 'Robot', quantity: 3, rate: 10000, amount: 1 }],
      gstType: 'not_applicable'
    });
    expect(totals.subtotal).toBe(30000);
    expect(totals.grandTotal).toBe(30000);
  });

  it('floors taxableAmount at zero when discount exceeds subtotal + transport', () => {
    const res = calculateTotals({
      items: [{ name: 'Demo', quantity: 1, rate: 1000 }],
      transportCharges: 500,
      discount: 9999,
      gstType: 'igst',
      gstRate: 18
    });
    expect(res.taxableAmount).toBe(0);
    expect(res.totalTax).toBe(0);
    expect(res.grandTotal).toBe(0);
  });

  it('maps GST types and builds safe versioned storage paths', () => {
    expect(normalizeGstType('not_applicable')).toBe('exempt');
    expect(normalizeGstType('exempt')).toBe('exempt');
    expect(normalizeGstType('cgst_sgst')).toBe('cgst_sgst');
    expect(normalizeGstType('igst')).toBe('igst');
    expect(toExternalGstType('exempt')).toBe('not_applicable');

    expect(buildPdfStoragePath('quotation', 42, 'QUO-FUT-0101', 2)).toBe(
      'quotations/42/QUO-FUT-0101-v2.pdf'
    );
    expect(buildPdfStoragePath('quotation', 7, '../bad/doc#1', 1)).toBe(
      'quotations/7/bad-doc-1-v1.pdf'
    );
  });
});

import { LineItem } from '../types';

function parseNumericToken(raw: string): number {
  const cleaned = raw.replace(/[₹,\s]/g, '').replace(/^(rs\.?|inr)/i, '').replace(/\/-$/, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

function isHeaderOrSummaryLine(line: string): boolean {
  const lower = line.toLowerCase().trim();
  if (!lower) return true;
  if (/^(sl\.?\s*no|s\.?\s*no|#|item|particulars|description|product|service)\b/i.test(lower) &&
      /\b(qty|quantity|rate|price|amount|total)\b/i.test(lower)) {
    return true;
  }
  if (/^(sub\s*total|subtotal|grand\s*total|total\s*amount|gst|tax|discount)\s*[:\-–]/i.test(lower)) {
    return true;
  }
  return false;
}

function stripLeadingIndex(line: string): string {
  return line
    .replace(/^\s*(?:\d+[.)\]\s]+|[-•*▪◦]+\s+)/, '')
    .trim();
}

function makeLineItem(
  name: string,
  quantity: number,
  rate: number,
  category: string,
  index: number
): LineItem {
  const safeQty = quantity > 0 ? quantity : 1;
  const safeRate = rate >= 0 ? rate : 0;
  return {
    id: `paste_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || `Item ${index + 1}`,
    category: category.trim() || 'Service',
    quantity: safeQty,
    rate: safeRate,
    amount: safeQty * safeRate
  };
}

/**
 * Parses pasted tabular or freeform item lines (from Excel, WhatsApp, emails, etc.)
 * into structured LineItem entries with item name, category, quantity, rate, and amount.
 */
export function parseBulkItemsText(rawText: string, defaultCategory: string = 'Service'): LineItem[] {
  if (!rawText || !rawText.trim()) return [];

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !isHeaderOrSummaryLine(l));

  const results: LineItem[] = [];

  lines.forEach((rawLine, idx) => {
    const line = stripLeadingIndex(rawLine);
    if (!line) return;

    // 1. Tab or Pipe delimited (Excel / Google Sheets / Markdown-like)
    if (line.includes('\t') || line.includes('|')) {
      const sep = line.includes('\t') ? '\t' : '|';
      const cols = line
        .split(sep)
        .map((c) => c.trim())
        .filter((c) => c.length > 0);

      // Strip leading serial number column if col[0] is purely digits like "1"
      if (cols.length >= 3 && /^\d+$/.test(cols[0])) {
        cols.shift();
      }

      if (cols.length >= 2) {
        const numericCols: { idx: number; val: number }[] = [];
        cols.forEach((col, cIdx) => {
          const val = parseNumericToken(col.replace(/\s*(nos?|pcs?|units?|days?|hrs?)\.?$/i, ''));
          if (!Number.isNaN(val)) {
            numericCols.push({ idx: cIdx, val });
          }
        });

        if (numericCols.length >= 1) {
          const firstNumIdx = numericCols[0].idx;
          const textCols = cols.slice(0, firstNumIdx);
          const itemName = textCols[0] || cols[0];
          const itemCategory = textCols.length >= 2 ? textCols[1] : defaultCategory;

          let qty = 1;
          let rate = 0;

          if (numericCols.length === 1) {
            rate = numericCols[0].val;
          } else if (numericCols.length === 2) {
            qty = numericCols[0].val || 1;
            rate = numericCols[1].val;
          } else {
            // 3+ numbers: likely Qty, Rate, Amount
            const q = numericCols[0].val || 1;
            const r = numericCols[1].val;
            const tot = numericCols[2].val;
            qty = q;
            rate = Math.abs(q * r - tot) <= 1 ? r : (r || tot / q);
          }

          results.push(makeLineItem(itemName, qty, rate, itemCategory, idx));
          return;
        }
      }
    }

    // 2. Pattern: "Qty x Item @ Rate" or "Qty x Item - Price" (e.g., "2x Bumblebee Suit @ 28,000")
    const leadingQtyMatch = line.match(
      /^(\d+(?:\.\d+)?)\s*(?:x|×|nos?|pcs?|units?|days?)\s+(.+?)\s*(?:@|at|-|–|:|=)\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(?:\/-)?$/i
    );
    if (leadingQtyMatch) {
      const qty = Number(leadingQtyMatch[1]) || 1;
      const name = leadingQtyMatch[2].trim();
      const num = parseNumericToken(leadingQtyMatch[3]);
      const isTotal = line.includes('=');
      const rate = isTotal ? num / qty : num;
      results.push(makeLineItem(name, qty, rate, defaultCategory, idx));
      return;
    }

    // 3. Pattern: "Item ... Qty x Rate" or "Item - Qty x Rate = Total"
    const qtyTimesRateMatch = line.match(
      /^(.+?)\s*(?:[-–:|,]|\s)\s*(\d+(?:\.\d+)?)\s*(?:nos?|pcs?|units?|days?)?\s*(?:x|×|\*|@)\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)(?:\s*=\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?))?\s*(?:\/-)?$/i
    );
    if (qtyTimesRateMatch) {
      const name = qtyTimesRateMatch[1].replace(/[-–:|,]+$/, '').trim();
      const qty = Number(qtyTimesRateMatch[2]) || 1;
      const rate = parseNumericToken(qtyTimesRateMatch[3]);
      results.push(makeLineItem(name, qty, rate, defaultCategory, idx));
      return;
    }

    // 4. Pattern: "Item (Qty: 2) - ₹90,000" or "Item - 2 days - ₹15,000" or "Item, 2, 90000"
    const qtyAndPriceMatch = line.match(
      /^(.+?)(?:\s*\(?\s*(?:qty|quantity)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*\)?|\s*[-–|:,]\s*(\d+(?:\.\d+)?)\s*(?:nos?|pcs?|units?|days?|qty)?)\s*[-–|:,@=]+\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(?:\/-)?$/i
    );
    if (qtyAndPriceMatch) {
      const name = qtyAndPriceMatch[1].replace(/[-–:|,]+$/, '').trim();
      const qty = Number(qtyAndPriceMatch[2] || qtyAndPriceMatch[3]) || 1;
      const num = parseNumericToken(qtyAndPriceMatch[4]);
      const isExplicitTotal = /=/.test(line);
      const rate = isExplicitTotal ? num / qty : num;
      results.push(makeLineItem(name, qty, rate, defaultCategory, idx));
      return;
    }

    // 5. Pattern: "Item - ₹35,000" or "Item : 35000" or "Item 35000"
    const trailingPriceMatch = line.match(
      /^(.+?)\s*(?:[-–|:,]|\s)\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(?:\/-)?$/i
    );
    if (trailingPriceMatch) {
      const name = trailingPriceMatch[1].replace(/[-–:|,]+$/, '').trim();
      const rate = parseNumericToken(trailingPriceMatch[2]);
      if (!Number.isNaN(rate) && name.length > 0) {
        results.push(makeLineItem(name, 1, rate, defaultCategory, idx));
        return;
      }
    }

    // 6. Fallback: item name only with qty 1, rate 0 (editable in preview)
    results.push(makeLineItem(line, 1, 0, defaultCategory, idx));
  });

  return results;
}

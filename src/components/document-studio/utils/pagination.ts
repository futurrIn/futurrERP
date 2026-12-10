import { LineItem } from '../types';

export interface PageChunk {
  pageNumber: number;
  totalPages: number;
  isFirstPage: boolean;
  isLastPage: boolean;
  items: LineItem[];
  startIndex: number;
}

export interface PaginationOptions {
  hasPaymentSummary?: boolean;
}

/**
 * Calculates physical row height in pixels based on item name length, explicit line breaks, and wrapping.
 * The Item/Service column (~310px) fits ~40 characters per line at 12px font.
 */
export function calculateItemRowHeight(item: LineItem): number {
  const rawName = (item.name || '').trim();
  if (!rawName) return 36;

  const segments = rawName.split(/\r?\n/);
  const totalLines = segments.reduce((sum, seg) => {
    const len = seg.trim().length;
    return sum + Math.max(1, Math.ceil(len / 40));
  }, 0);

  return 22 + totalLines * 16;
}

// Exact ISO A4 pixel dimensions at 96 DPI (210mm x 297mm)
export const A4_TOTAL_WIDTH = 794; // px
export const A4_TOTAL_HEIGHT = 1123; // px

// Non-item overhead budgets with safety buffers to guarantee footers never clip
// Single Page: Header (~125) + Client (~95) + thead (~32) + Terms/Totals (~185) + Footer (~140) + buffer (~45)
export const SINGLE_PAGE_MAX_ITEMS_HEIGHT = 495; // px

// Multi-Page Page 1: Header (~125) + Client (~95) + thead (~32) + Running Footer (~90) + buffer (~45)
export const PAGE_1_MAX_ITEMS_HEIGHT = 735; // px

// Multi-Page Middle Pages: Running Header (~60) + thead (~32) + Running Footer (~90) + buffer (~40)
export const MIDDLE_PAGE_MAX_ITEMS_HEIGHT = 900; // px

// Multi-Page Last Page: Running Header (~60) + thead (~32) + Terms/Totals (~185) + Signature Footer (~140) + buffer (~40)
export const LAST_PAGE_MAX_ITEMS_HEIGHT = 660; // px

// Extra height reserved on final page when Receipt displays the Payment/Installment Balance Summary box
const RECEIPT_SUMMARY_EXTRA_HEIGHT = 100;

/**
 * Dynamic A4 Multi-Page Pagination Algorithm:
 * 1. Checks if all items + terms & totals fit safely within a single A4 page.
 *    If yes -> returns 1 single page.
 * 2. If items exceed single-page capacity -> splits into exact A4 chunks.
 *    Page 1 fills first up to capacity, overflowing items spill onto middle pages,
 *    and Terms & Financial Summary + Digital Signature render strictly on the final page.
 */
export function paginateDocumentItems(
  items: LineItem[],
  options: PaginationOptions = {}
): PageChunk[] {
  if (!items || items.length === 0) {
    return [
      {
        pageNumber: 1,
        totalPages: 1,
        isFirstPage: true,
        isLastPage: true,
        items: [],
        startIndex: 0
      }
    ];
  }

  const extraReserve = options.hasPaymentSummary ? RECEIPT_SUMMARY_EXTRA_HEIGHT : 0;
  const singlePageBudget = SINGLE_PAGE_MAX_ITEMS_HEIGHT - extraReserve;
  const lastPageBudget = LAST_PAGE_MAX_ITEMS_HEIGHT - extraReserve;

  const totalItemsHeight = items.reduce((sum, it) => sum + calculateItemRowHeight(it), 0);

  // Scenario 1: All items fit comfortably on a single A4 page
  if (totalItemsHeight <= singlePageBudget) {
    return [
      {
        pageNumber: 1,
        totalPages: 1,
        isFirstPage: true,
        isLastPage: true,
        items,
        startIndex: 0
      }
    ];
  }

  // Scenario 2: Multi-page document. Fill Page 1 first to capacity!
  const rawChunks: { items: LineItem[]; startIndex: number }[] = [];

  let p1Index = 0;
  let p1CurrentHeight = 0;
  // Leave at least 1 item for the final page so Totals/Signature never sits on a blank items page
  const maxP1Items = Math.max(1, items.length - 1);

  while (p1Index < maxP1Items) {
    const nextItemHeight = calculateItemRowHeight(items[p1Index]);
    if (p1CurrentHeight + nextItemHeight > PAGE_1_MAX_ITEMS_HEIGHT) {
      break;
    }
    p1CurrentHeight += nextItemHeight;
    p1Index++;
  }

  p1Index = Math.max(1, p1Index);

  rawChunks.push({
    items: items.slice(0, p1Index),
    startIndex: 0
  });

  let offset = p1Index;

  // Fill subsequent middle pages and last page
  while (offset < items.length) {
    const remainingItems = items.slice(offset);
    const remainingHeight = remainingItems.reduce((sum, it) => sum + calculateItemRowHeight(it), 0);

    if (remainingHeight <= lastPageBudget) {
      rawChunks.push({
        items: remainingItems,
        startIndex: offset
      });
      break;
    }

    let midIndex = offset;
    let midCurrentHeight = 0;
    const maxMidItems = Math.max(offset + 1, items.length - 1);

    while (midIndex < maxMidItems) {
      const nextHeight = calculateItemRowHeight(items[midIndex]);
      if (midCurrentHeight + nextHeight > MIDDLE_PAGE_MAX_ITEMS_HEIGHT) {
        break;
      }
      midCurrentHeight += nextHeight;
      midIndex++;
    }

    const count = Math.max(1, midIndex - offset);
    rawChunks.push({
      items: items.slice(offset, offset + count),
      startIndex: offset
    });
    offset += count;
  }

  const totalPages = rawChunks.length;
  return rawChunks.map((chunk, index) => ({
    pageNumber: index + 1,
    totalPages,
    isFirstPage: index === 0,
    isLastPage: index === totalPages - 1,
    items: chunk.items,
    startIndex: chunk.startIndex
  }));
}

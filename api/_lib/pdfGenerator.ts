import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_QUOTATION_TERMS,
  calculateTotals,
  formatINR,
  isReceiptWordingTerms,
  normalizeCompanyAddress,
  normalizeCompanyName,
  normalizeGstType,
  normalizeLineItems,
  type BankDetails,
  type DocumentMode,
  type LineItem
} from '../../shared/quotation.js';
import { paginateDocumentItems } from '../../shared/pagination.js';

export interface PdfDocumentInput {
  mode: DocumentMode;
  documentNumber: string;
  issueDate: string;
  dueDate: string;
  customerName: string;
  customerCompany?: string;
  customerAddress?: string;
  customerEmail?: string;
  customerPhone?: string;
  customerGst?: string;
  venue?: string;
  bookingRef?: string;
  items: LineItem[];
  transportCharges: number;
  discount: number;
  gstType: 'exempt' | 'cgst_sgst' | 'igst' | 'not_applicable';
  gstRate: number;
  logoUrl?: string;
  companyName: string;
  companyTagline?: string;
  companyAddress?: string;
  signatoryName?: string;
  signatoryDesignation?: string;
  signatureDataUrl?: string;
  termsAndConditions?: string;
  bankDetails?: Partial<BankDetails>;
}

// ISO A4 in PDF points (210mm x 297mm)
const A4_W = 595.28;
const A4_H = 841.89;
const PX_TO_PT = A4_W / 794; // ~0.74972
const pt = (px: number) => px * PX_TO_PT;

const PAD_X = pt(28);
const CONTENT_W = A4_W - PAD_X * 2;

const COLORS = {
  bannerStart: '#180928',
  bannerMid: '#2b0c57',
  bannerEnd: '#151030',
  purpleBorder: '#8b5cf6',
  purpleLight: '#e9d5ff',
  purpleSoft: '#f3e8ff',
  purpleAccent: '#c084fc',
  purpleText: '#6d28d9',
  purpleIcon: '#7c3aed',
  slate900: '#0f172a',
  slate700: '#334155',
  slate600: '#475569',
  slate500: '#64748b',
  slate400: '#94a3b8',
  slate200: '#e2e8f0',
  slate100: '#f1f5f9',
  slate50: '#f8fafc',
  zebra: '#fafafa',
  white: '#ffffff',
  emerald600: '#059669',
  sigBg: '#faf5ff',
  sigBorder: '#c084fc',
  sigDivider: '#e9d5ff',
  deepPurple: '#1e0b36'
};

function resolveFontsDir(): string {
  const candidates: string[] = [];
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    candidates.push(path.join(here, 'fonts'));
  } catch {
    // ignore
  }
  candidates.push(
    path.join(process.cwd(), 'api', '_lib', 'fonts'),
    path.join(process.cwd(), '_lib', 'fonts')
  );
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'NotoSans-Regular.ttf'))) {
      return dir;
    }
  }
  throw new Error(`PDF font directory not found. Checked: ${candidates.join(', ')}`);
}

function getModeBadge(mode: DocumentMode): { title: string; bg: string; fg: string } {
  switch (mode) {
    case 'invoice':
      return { title: 'TAX INVOICE', bg: '#34d399', fg: '#064e3b' };
    case 'receipt':
      return { title: 'OFFICIAL RECEIPT', bg: '#818cf8', fg: '#1e1b4b' };
    default:
      return { title: 'OFFICIAL QUOTATION', bg: '#fbbf24', fg: '#451a03' };
  }
}

async function resolveImageBuffer(src?: string): Promise<Buffer | null> {
  if (!src || typeof src !== 'string') return null;
  const trimmed = src.trim();
  if (!trimmed) return null;

  // Raster base64 data URLs supported natively by PDFKit
  const dataMatch = trimmed.match(/^data:image\/(png|jpe?g);base64,(.+)$/i);
  if (dataMatch) {
    return Buffer.from(dataMatch[2], 'base64');
  }

  // Skip SVG/relative paths (SVG falls back to exact vector logo paths below)
  if (trimmed.startsWith('data:image/svg') || trimmed.endsWith('.svg') || trimmed.startsWith('/')) {
    return null;
  }

  // Remote HTTP(S) PNG/JPEG images
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(trimmed, { signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') || '';
      if (!/image\/(png|jpe?g)/i.test(contentType)) return null;
      const arr = await res.arrayBuffer();
      return Buffer.from(arr);
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Draws the official Futurr 2-path geometric logo vector (identical to public/logo.svg).
 */
function drawFuturrLogoVector(doc: PDFKit.PDFDocument, x: number, y: number, size: number) {
  const s = size / 512;
  doc.save();
  doc.translate(x, y);
  doc.scale(s);
  doc
    .path('M128 102.4C128 102.4 128 409.6 128 409.6C128 409.6 211.2 326.4 211.2 326.4V185.6L435.2 102.4H128Z')
    .fill('#8B5CF6');
  doc
    .path('M256 224V435.2L307.2 384V281.6L409.6 224H256Z')
    .fill('#8B5CF6');
  doc.restore();
}

function drawPinIcon(doc: PDFKit.PDFDocument, x: number, y: number, size: number, color: string) {
  const r = size * 0.34;
  const cx = x + size / 2;
  const cy = y + size * 0.38;
  doc.save();
  doc.lineWidth(0.9).strokeColor(color);
  doc.circle(cx, cy, r).stroke();
  doc.moveTo(cx - r * 0.7, cy + r * 0.65).lineTo(cx, y + size * 0.96).lineTo(cx + r * 0.7, cy + r * 0.65).stroke();
  doc.circle(cx, cy, r * 0.32).fill(color);
  doc.restore();
}

function drawBannerGradient(doc: PDFKit.PDFDocument, height: number) {
  const grad = doc.linearGradient(0, 0, A4_W, height);
  grad.stop(0, COLORS.bannerStart);
  grad.stop(0.55, COLORS.bannerMid);
  grad.stop(1, COLORS.bannerEnd);
  doc.rect(0, 0, A4_W, height).fill(grad);
  doc.rect(0, height - pt(3), A4_W, pt(3)).fill(COLORS.purpleBorder);
}

/**
 * Generates a real-text A4 PDF matching DocumentA4Preview.tsx.
 * Embeds Noto Sans TTF so the Indian Rupee symbol (₹, U+20B9) renders accurately
 * and all text remains selectable and searchable.
 */
export async function generateDocumentPdfBuffer(input: PdfDocumentInput): Promise<Buffer> {
  const fontsDir = resolveFontsDir();
  const logoBuffer = await resolveImageBuffer(input.logoUrl);
  const signatureBuffer = await resolveImageBuffer(input.signatureDataUrl);

  const normalizedItems = normalizeLineItems(input.items || []);
  const gstType = normalizeGstType(input.gstType);
  const gstRate = Number(input.gstRate) || 18;
  const totals = calculateTotals({
    items: normalizedItems,
    transportCharges: input.transportCharges,
    discount: input.discount,
    gstType,
    gstRate
  });

  const badge = getModeBadge(input.mode);
  const pages = paginateDocumentItems(normalizedItems);
  const companyName = normalizeCompanyName(input.companyName);
  const companyTagline =
    input.companyTagline ||
    'Advanced Humanoid & Quadruped Robotics, High-Tech Stage Deployments & Automation';
  const companyAddress = normalizeCompanyAddress(input.companyAddress);
  const signatoryName = input.signatoryName || 'Authorized Signatory';
  const signatoryDesignation =
    input.signatoryDesignation || `Authorized Signatory, ${companyName}`;
  const rawTerms = input.termsAndConditions?.trim() || '';
  const termsText =
    input.mode === 'quotation'
      ? (!rawTerms || isReceiptWordingTerms(rawTerms) ? DEFAULT_QUOTATION_TERMS : rawTerms)
      : (rawTerms || DEFAULT_QUOTATION_TERMS);

  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    compress: true,
    info: {
      Title: `${input.documentNumber} - ${companyName}`,
      Author: companyName,
      Subject: input.mode === 'invoice' ? 'Tax Invoice' : 'Official Quotation',
      Creator: 'Futurr ERP Document Studio'
    }
  });

  doc.registerFont('Sans', path.join(fontsDir, 'NotoSans-Regular.ttf'));
  doc.registerFont('Sans-Semi', path.join(fontsDir, 'NotoSans-SemiBold.ttf'));
  doc.registerFont('Sans-Bold', path.join(fontsDir, 'NotoSans-Bold.ttf'));
  doc.registerFont('Sans-Italic', path.join(fontsDir, 'NotoSans-Italic.ttf'));
  doc.registerFont('Mono', path.join(fontsDir, 'NotoSansMono-Regular.ttf'));
  doc.registerFont('Mono-Bold', path.join(fontsDir, 'NotoSansMono-Bold.ttf'));

  const chunks: Buffer[] = [];
  const pdfPromise = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  pages.forEach((page, pageIdx) => {
    if (pageIdx > 0) {
      doc.addPage({ size: 'A4', margin: 0 });
    }

    // White page canvas
    doc.rect(0, 0, A4_W, A4_H).fill(COLORS.white);

    let cursorY = 0;

    if (page.isFirstPage) {
      // --- PAGE 1 HEADER BANNER ---
      const companyTextW = pt(400);
      doc.font('Sans-Bold').fontSize(pt(21));
      const nameH = doc.heightOfString(companyName, { width: companyTextW });
      doc.font('Sans').fontSize(pt(10.5));
      const tagH = doc.heightOfString(companyTagline, { width: companyTextW, lineGap: 1 });
      let addrH = 0;
      if (companyAddress) {
        doc.font('Sans').fontSize(pt(8.8));
        addrH = doc.heightOfString(companyAddress, { width: companyTextW - pt(14), lineGap: 0.8 }) + pt(4);
      }
      const leftHeight = nameH + pt(3) + tagH + pt(4) + pt(12) + addrH;
      const bannerH = Math.max(pt(112), pt(36) + leftHeight);

      drawBannerGradient(doc, bannerH);

      // Logo box
      const logoBoxSize = pt(56);
      const logoBoxX = PAD_X;
      const logoBoxY = (bannerH - pt(3) - logoBoxSize) / 2;
      doc.save();
      doc.roundedRect(logoBoxX, logoBoxY, logoBoxSize, logoBoxSize, pt(14)).fillOpacity(0.08).fill(COLORS.white);
      doc.fillOpacity(1);
      doc.roundedRect(logoBoxX, logoBoxY, logoBoxSize, logoBoxSize, pt(14)).lineWidth(0.75).strokeOpacity(0.22).stroke(COLORS.white);
      doc.strokeOpacity(1);
      doc.restore();

      const innerLogoSize = pt(36);
      const innerLogoX = logoBoxX + (logoBoxSize - innerLogoSize) / 2;
      const innerLogoY = logoBoxY + (logoBoxSize - innerLogoSize) / 2;
      if (logoBuffer) {
        try {
          doc.image(logoBuffer, innerLogoX, innerLogoY, {
            fit: [innerLogoSize, innerLogoSize],
            align: 'center',
            valign: 'center'
          });
        } catch {
          drawFuturrLogoVector(doc, innerLogoX, innerLogoY, innerLogoSize);
        }
      } else {
        drawFuturrLogoVector(doc, innerLogoX, innerLogoY, innerLogoSize);
      }

      // Company text left
      const textX = logoBoxX + logoBoxSize + pt(14);
      let infoY = pt(16);
      doc.font('Sans-Bold').fontSize(pt(21)).fillColor(COLORS.white);
      doc.text(companyName, textX, infoY, { width: companyTextW, lineBreak: true });
      infoY += nameH + pt(3);

      doc.font('Sans').fontSize(pt(10.5)).fillColor(COLORS.purpleSoft);
      doc.text(companyTagline, textX, infoY, { width: companyTextW, lineGap: 1 });
      infoY += tagH + pt(4);

      doc.font('Sans-Bold').fontSize(pt(8.5)).fillColor(COLORS.purpleLight);
      doc.text('PAN-INDIA DEPLOYMENTS', textX, infoY, { continued: true, characterSpacing: 0.4 });
      doc.fillColor(COLORS.purpleAccent).text('  •  ', { continued: true });
      doc.fillColor(COLORS.purpleLight).text('R&D OPERATIONS');
      infoY += pt(13);

      if (companyAddress) {
        drawPinIcon(doc, textX, infoY + pt(1), pt(9), COLORS.purpleAccent);
        doc.font('Sans').fontSize(pt(8.8)).fillColor(COLORS.purpleLight);
        doc.text(companyAddress, textX + pt(13), infoY, {
          width: companyTextW - pt(14),
          lineGap: 0.8
        });
      }

      // Right side badge & document metadata
      const rightW = pt(195);
      const rightX = A4_W - PAD_X - rightW;
      let ry = pt(20);

      doc.font('Sans-Bold').fontSize(pt(9.5));
      const badgeLabelW = doc.widthOfString(badge.title, { characterSpacing: 0.6 }) + pt(20);
      const badgeH = pt(20);
      const badgeX = A4_W - PAD_X - badgeLabelW;
      doc.roundedRect(badgeX, ry, badgeLabelW, badgeH, pt(5)).fill(badge.bg);
      doc.fillColor(badge.fg).text(badge.title, badgeX, ry + pt(4.2), {
        width: badgeLabelW,
        align: 'center',
        characterSpacing: 0.6
      });
      ry += badgeH + pt(8);

      doc.font('Sans-Bold').fontSize(pt(17.5)).fillColor(COLORS.white);
      doc.text(input.documentNumber || 'Auto-assigned on save', rightX, ry, {
        width: rightW,
        align: 'right'
      });
      ry += pt(24);

      // Draw right-aligned label + value using explicit measured X coordinates
      // (avoids PDFKit's continued:true + align:'right' overlap bug)
      const drawRightMetaRow = (label: string, value: string, y: number) => {
        doc.font('Sans').fontSize(pt(10.5));
        const labelW = doc.widthOfString(label);
        doc.font('Sans-Bold').fontSize(pt(10.5));
        const valueW = doc.widthOfString(value);
        const startX = A4_W - PAD_X - labelW - valueW;

        doc.font('Sans').fontSize(pt(10.5)).fillColor(COLORS.purpleSoft);
        doc.text(label, startX, y, { lineBreak: false });
        doc.font('Sans-Bold').fontSize(pt(10.5)).fillColor(COLORS.white);
        doc.text(value, startX + labelW, y, { lineBreak: false });
      };

      drawRightMetaRow('Date: ', input.issueDate || 'YYYY-MM-DD', ry);
      ry += pt(15);
      drawRightMetaRow('Event / Due: ', input.dueDate || 'YYYY-MM-DD', ry);

      cursorY = bannerH;

      // --- CLIENT & BOOKING METADATA BAND ---
      const metaLeftW = CONTENT_W * 0.54;
      const metaGap = pt(28);
      const metaRightX = PAD_X + metaLeftW + metaGap;
      const metaRightW = CONTENT_W - metaLeftW - metaGap;

      const displayName = input.customerName || 'Client not specified';
      const displayAddress = input.customerAddress || input.venue || '';

      doc.font('Sans-Bold').fontSize(pt(14));
      let mLeftH = pt(16) + doc.heightOfString(displayName, { width: metaLeftW });
      if (input.customerCompany) {
        doc.font('Sans-Semi').fontSize(pt(11));
        mLeftH += pt(2) + doc.heightOfString(input.customerCompany, { width: metaLeftW });
      }
      if (displayAddress) {
        doc.font('Sans').fontSize(pt(10.5));
        mLeftH += pt(4) + doc.heightOfString(displayAddress, { width: metaLeftW - pt(14) });
      }
      if (input.customerGst) {
        mLeftH += pt(15);
      }

      let mRightH = pt(16) + pt(15) + pt(15);
      if (input.venue) {
        doc.font('Sans-Bold').fontSize(pt(10.5));
        mRightH += doc.heightOfString(`Venue: ${input.venue}`, { width: metaRightW }) + pt(2);
      }

      const metaH = Math.max(pt(72), pt(24) + Math.max(mLeftH, mRightH));
      doc.rect(0, cursorY, A4_W, metaH).fill(COLORS.slate50);
      doc.rect(0, cursorY + metaH - 0.75, A4_W, 0.75).fill(COLORS.slate200);

      // Left column
      let ly = cursorY + pt(12);
      const billedLabel =
        input.mode === 'invoice'
          ? 'BILLED TO:'
          : input.mode === 'receipt'
          ? 'RECEIVED FROM:'
          : 'BILLED / QUOTED TO:';
      doc.font('Sans-Bold').fontSize(pt(8.8)).fillColor(COLORS.slate500);
      doc.text(billedLabel, PAD_X, ly, { characterSpacing: 0.7 });
      ly += pt(14);

      doc.font('Sans-Bold').fontSize(pt(14)).fillColor(COLORS.slate900);
      doc.text(displayName, PAD_X, ly, { width: metaLeftW });
      ly += doc.heightOfString(displayName, { width: metaLeftW }) + pt(2);

      if (input.customerCompany) {
        doc.font('Sans-Semi').fontSize(pt(10.5)).fillColor(COLORS.slate600);
        doc.text(input.customerCompany, PAD_X, ly, { width: metaLeftW });
        ly += doc.heightOfString(input.customerCompany, { width: metaLeftW }) + pt(3);
      }

      if (displayAddress) {
        drawPinIcon(doc, PAD_X, ly + pt(1.5), pt(10), COLORS.purpleIcon);
        doc.font('Sans').fontSize(pt(10)).fillColor(COLORS.slate600);
        doc.text(displayAddress, PAD_X + pt(14), ly, { width: metaLeftW - pt(14), lineGap: 1 });
        ly += doc.heightOfString(displayAddress, { width: metaLeftW - pt(14), lineGap: 1 }) + pt(3);
      }

      if (input.customerGst) {
        doc.font('Mono').fontSize(pt(9.5)).fillColor(COLORS.slate500);
        doc.text('GSTIN: ', PAD_X, ly, { continued: true });
        doc.font('Mono-Bold').fillColor(COLORS.slate900).text(input.customerGst);
      }

      // Right column
      let rmy = cursorY + pt(12);
      doc.font('Sans-Bold').fontSize(pt(8.8)).fillColor(COLORS.slate500);
      doc.text('BOOKING & DISPATCH REFERENCE:', metaRightX, rmy, { characterSpacing: 0.7 });
      rmy += pt(15);

      doc.font('Sans').fontSize(pt(10.5)).fillColor(COLORS.slate600);
      doc.text('Event Date: ', metaRightX, rmy, { continued: true });
      doc.font('Sans-Bold').fillColor(COLORS.slate900).text(input.dueDate || 'N/A');
      rmy += pt(15);

      doc.font('Sans').fontSize(pt(10.5)).fillColor(COLORS.slate600);
      doc.text('Ref / Booking: ', metaRightX, rmy, { continued: true });
      doc.font('Sans-Bold').fillColor(COLORS.purpleText).text(input.bookingRef || input.documentNumber);
      rmy += pt(15);

      if (input.venue) {
        doc.font('Sans').fontSize(pt(10.5)).fillColor(COLORS.slate600);
        doc.text('Venue: ', metaRightX, rmy, { width: metaRightW, continued: true });
        doc.font('Sans-Bold').fillColor(COLORS.slate900).text(input.venue, { width: metaRightW });
      }

      cursorY += metaH;
    } else {
      // --- RUNNING HEADER FOR PAGES 2+ ---
      const runH = pt(62);
      drawBannerGradient(doc, runH);

      const logoBoxSize = pt(38);
      const logoBoxX = PAD_X;
      const logoBoxY = (runH - pt(3) - logoBoxSize) / 2;
      doc.roundedRect(logoBoxX, logoBoxY, logoBoxSize, logoBoxSize, pt(10)).fillOpacity(0.08).fill(COLORS.white);
      doc.fillOpacity(1);
      doc.roundedRect(logoBoxX, logoBoxY, logoBoxSize, logoBoxSize, pt(10)).lineWidth(0.75).strokeOpacity(0.22).stroke(COLORS.white);
      doc.strokeOpacity(1);

      const inner = pt(26);
      if (logoBuffer) {
        try {
          doc.image(logoBuffer, logoBoxX + (logoBoxSize - inner) / 2, logoBoxY + (logoBoxSize - inner) / 2, {
            fit: [inner, inner]
          });
        } catch {
          drawFuturrLogoVector(doc, logoBoxX + (logoBoxSize - inner) / 2, logoBoxY + (logoBoxSize - inner) / 2, inner);
        }
      } else {
        drawFuturrLogoVector(doc, logoBoxX + (logoBoxSize - inner) / 2, logoBoxY + (logoBoxSize - inner) / 2, inner);
      }

      const tx = logoBoxX + logoBoxSize + pt(12);
      doc.font('Sans-Bold').fontSize(pt(14)).fillColor(COLORS.white);
      doc.text(companyName, tx, pt(13));
      doc.font('Sans-Bold').fontSize(pt(8)).fillColor(COLORS.purpleLight);
      doc.text('PAN-INDIA DEPLOYMENTS', tx, pt(31), { continued: true, characterSpacing: 0.35 });
      doc.fillColor(COLORS.purpleAccent).text('  •  ', { continued: true });
      doc.fillColor(COLORS.purpleLight).text('R&D OPERATIONS', { continued: Boolean(input.customerName) });
      if (input.customerName) {
        doc.fillColor(COLORS.purpleAccent).text('  •  ', { continued: true });
        doc.fillColor(COLORS.purpleSoft).text(`CLIENT: ${input.customerName}`);
      }

      // Badge right
      doc.font('Sans-Bold').fontSize(pt(8.5));
      const bw = doc.widthOfString(badge.title, { characterSpacing: 0.5 }) + pt(16);
      const bx = A4_W - PAD_X - bw;
      doc.roundedRect(bx, pt(20), bw, pt(18), pt(4)).fill(badge.bg);
      doc.fillColor(badge.fg).text(badge.title, bx, pt(23.5), { width: bw, align: 'center', characterSpacing: 0.5 });

      const metaRightEdge = bx - pt(14);
      const metaX = metaRightEdge - pt(130);
      doc.font('Sans-Bold').fontSize(pt(12)).fillColor(COLORS.white);
      doc.text(input.documentNumber, metaX, pt(14), { width: pt(130), align: 'right' });

      const runDateLabel = 'Date: ';
      const runDateVal = input.issueDate || 'YYYY-MM-DD';
      doc.font('Sans').fontSize(pt(8.5));
      const rlw = doc.widthOfString(runDateLabel);
      doc.font('Sans-Bold').fontSize(pt(8.5));
      const rvw = doc.widthOfString(runDateVal);
      const rStart = metaRightEdge - rlw - rvw;
      doc.font('Sans').fontSize(pt(8.5)).fillColor(COLORS.purpleSoft);
      doc.text(runDateLabel, rStart, pt(30), { lineBreak: false });
      doc.font('Sans-Bold').fontSize(pt(8.5)).fillColor(COLORS.white);
      doc.text(runDateVal, rStart + rlw, pt(30), { lineBreak: false });

      cursorY = runH;
    }

    // --- LINE ITEMS TABLE ---
    cursorY += pt(14);
    const cols = [
      { key: 'num', label: '#', w: pt(34), align: 'center' as const },
      { key: 'name', label: 'ITEM / SERVICE', w: pt(304), align: 'left' as const },
      { key: 'cat', label: 'CATEGORY', w: pt(112), align: 'center' as const },
      { key: 'qty', label: 'QTY / DAYS', w: pt(72), align: 'center' as const },
      { key: 'rate', label: 'UNIT RATE (₹)', w: pt(102), align: 'right' as const },
      { key: 'amt', label: 'AMOUNT (₹)', w: pt(114), align: 'right' as const }
    ];

    const headerY = cursorY;
    const headerH = pt(26);
    let colX = PAD_X;
    doc.font('Sans-Bold').fontSize(pt(8.5)).fillColor(COLORS.slate600);
    for (const c of cols) {
      doc.text(c.label, colX + pt(6), headerY + pt(6), {
        width: c.w - pt(12),
        align: c.align,
        characterSpacing: 0.35
      });
      colX += c.w;
    }
    doc.rect(PAD_X, headerY + headerH - pt(1.5), CONTENT_W, pt(1.5)).fill(COLORS.slate900);
    cursorY = headerY + headerH;

    if (page.items.length === 0) {
      doc.font('Sans-Italic').fontSize(pt(10.5)).fillColor(COLORS.slate400);
      doc.text('No line items added.', PAD_X, cursorY + pt(20), {
        width: CONTENT_W,
        align: 'center'
      });
      cursorY += pt(46);
    } else {
      page.items.forEach((item, idx) => {
        const globalIdx = page.startIndex + idx + 1;
        const itemName = item.name || 'Untitled Service';
        const catText = item.category || 'Service';

        doc.font('Sans-Bold').fontSize(pt(10.5));
        const textH = doc.heightOfString(itemName, { width: cols[1].w - pt(12), lineGap: 1.2 });
        const rowH = Math.max(pt(30), textH + pt(14));

        // Zebra stripe background + row divider
        if (idx % 2 === 1) {
          doc.rect(PAD_X, cursorY, CONTENT_W, rowH).fill(COLORS.zebra);
        }
        doc.rect(PAD_X, cursorY + rowH - 0.5, CONTENT_W, 0.5).fill(COLORS.slate100);

        const midY = cursorY + (rowH - pt(12)) / 2;
        let rx = PAD_X;

        // #
        doc.font('Sans-Bold').fontSize(pt(10.5)).fillColor(COLORS.slate400);
        doc.text(String(globalIdx), rx, midY, { width: cols[0].w, align: 'center' });
        rx += cols[0].w;

        // Name
        doc.font('Sans-Bold').fontSize(pt(10.5)).fillColor(COLORS.slate900);
        doc.text(itemName, rx + pt(6), cursorY + (rowH - textH) / 2, {
          width: cols[1].w - pt(12),
          lineGap: 1.2
        });
        rx += cols[1].w;

        // Category pill
        doc.font('Sans-Semi').fontSize(pt(8.5));
        const pillTextW = Math.min(cols[2].w - pt(10), doc.widthOfString(catText) + pt(14));
        const pillH = pt(16);
        const pillX = rx + (cols[2].w - pillTextW) / 2;
        const pillY = cursorY + (rowH - pillH) / 2;
        doc.roundedRect(pillX, pillY, pillTextW, pillH, pt(4)).fill(COLORS.slate100);
        doc.roundedRect(pillX, pillY, pillTextW, pillH, pt(4)).lineWidth(0.5).stroke(COLORS.slate200);
        doc.fillColor(COLORS.slate600).text(catText, pillX + pt(4), pillY + pt(2.6), {
          width: pillTextW - pt(8),
          align: 'center',
          ellipsis: true,
          lineBreak: false
        });
        rx += cols[2].w;

        // Qty
        doc.font('Sans-Bold').fontSize(pt(10.5)).fillColor(COLORS.slate900);
        doc.text(String(item.quantity), rx, midY, { width: cols[3].w, align: 'center' });
        rx += cols[3].w;

        // Rate (₹)
        doc.font('Mono').fontSize(pt(10)).fillColor(COLORS.slate700);
        doc.text(`₹${formatINR(item.rate)}`, rx + pt(4), midY, {
          width: cols[4].w - pt(10),
          align: 'right'
        });
        rx += cols[4].w;

        // Amount (₹)
        doc.font('Mono-Bold').fontSize(pt(10)).fillColor(COLORS.slate900);
        doc.text(`₹${formatINR(item.amount)}`, rx + pt(4), midY, {
          width: cols[5].w - pt(10),
          align: 'right'
        });

        cursorY += rowH;
      });
    }

    // --- BOTTOM FOOTER GEOMETRY (Dynamically measured so address & GST never overlap) ---
    const footLeftW = pt(375);
    let measuredAddrH = 0;
    if (companyAddress) {
      doc.font('Sans').fontSize(pt(8.2));
      measuredAddrH = doc.heightOfString(companyAddress, { width: footLeftW - pt(12), lineGap: 0.9 }) + pt(4);
    }
    const footLeftContentH = pt(14) + pt(17) + pt(14) + measuredAddrH + pt(14) + pt(12);
    const sigBoxMinH = page.isLastPage ? pt(76) + pt(28) : pt(56) + pt(22);
    const footerH = Math.max(page.isLastPage ? pt(106) : pt(78), footLeftContentH, sigBoxMinH);
    const footerY = A4_H - footerH;

    // --- TERMS, BANK DETAILS & FINANCIAL SUMMARY (Strictly on Last Page) ---
    if (page.isLastPage) {
      const gap = pt(24);
      const leftW = CONTENT_W * 0.56 - gap / 2;
      const rightW = CONTENT_W - leftW - gap;
      const rightX = PAD_X + leftW + gap;

      // Measure bank details lines & summary height accurately before drawing
      const bd = input.bankDetails;
      const bankLines: string[] = [];
      if (bd) {
        const bankName = bd.bankName || 'HDFC Bank Ltd';
        const accNum = bd.accountNumber || '';
        const ifsc = bd.ifsc || '';
        const upi = bd.upiId || '';

        const bankAccLine = accNum ? `Bank: ${bankName}  •  A/C: ${accNum}` : `Bank: ${bankName}`;
        bankLines.push(bankAccLine);
        if (ifsc) bankLines.push(`IFSC: ${ifsc}`);
        if (upi) bankLines.push(`UPI: ${upi}`);
      }

      const bankTextW = leftW - pt(20);
      let bankLinesH = 0;
      doc.font('Sans-Bold').fontSize(pt(8.6));
      for (const line of bankLines) {
        bankLinesH += doc.heightOfString(line, { width: bankTextW, lineGap: 1.0 }) + pt(2.5);
      }
      const bankBoxH = bd ? pt(22) + bankLinesH + pt(8) : 0;

      doc.font('Sans').fontSize(pt(9));
      const measuredTermsH = doc.heightOfString(termsText, { width: leftW, lineGap: 1.5 });
      const leftTotalH = pt(14) + measuredTermsH + (bd ? pt(10) + bankBoxH : 0);

      const rows: Array<{ label: string; value: string; color?: string; badge?: boolean }> = [
        { label: 'Items Subtotal:', value: `₹${formatINR(totals.subtotal)}` }
      ];
      if (totals.transportCharges > 0) {
        rows.push({ label: 'Transport & Logistics:', value: `₹${formatINR(totals.transportCharges)}` });
      }
      if (totals.discount > 0) {
        rows.push({ label: 'Discount:', value: `-₹${formatINR(totals.discount)}`, color: COLORS.emerald600 });
      }
      if (gstType === 'exempt') {
        rows.push({ label: 'GST:', value: 'Not Applicable', badge: true });
      } else if (gstType === 'cgst_sgst') {
        const half = gstRate / 2;
        rows.push({ label: `CGST (${half}%):`, value: `₹${formatINR(totals.cgst)}` });
        rows.push({ label: `SGST (${half}%):`, value: `₹${formatINR(totals.sgst)}` });
      } else {
        rows.push({ label: `IGST (${gstRate}%):`, value: `₹${formatINR(totals.igst)}` });
      }

      const cardPad = pt(12);
      const rowStep = pt(17);
      const cardH = cardPad * 2 + rows.length * rowStep + pt(42);
      const blockH = Math.max(leftTotalH, cardH);

      let summaryY = Math.min(cursorY + pt(16), footerY - blockH - pt(14));
      summaryY = Math.max(cursorY + pt(12), summaryY);

      // Left column: Terms & Bank details
      let termY = summaryY;
      doc.font('Sans-Bold').fontSize(pt(9.5)).fillColor(COLORS.slate900);
      doc.text('TERMS & BANKING DETAILS:', PAD_X, termY, { characterSpacing: 0.4 });
      termY += pt(14);

      doc.font('Sans').fontSize(pt(9)).fillColor(COLORS.slate600);
      doc.text(termsText, PAD_X, termY, { width: leftW, lineGap: 1.5 });
      termY += measuredTermsH + pt(10);

      if (bd) {
        doc.roundedRect(PAD_X, termY, leftW, bankBoxH, pt(10)).fill(COLORS.slate50);
        doc.roundedRect(PAD_X, termY, leftW, bankBoxH, pt(10)).lineWidth(0.75).stroke(COLORS.slate200);

        let by = termY + pt(8);
        doc.font('Sans-Bold').fontSize(pt(8)).fillColor(COLORS.slate500);
        doc.text('DIRECT SETTLEMENT ACCOUNT', PAD_X + pt(10), by, {
          width: bankTextW,
          characterSpacing: 0.4
        });
        by += pt(13);

        const bankName = bd.bankName || 'HDFC Bank Ltd';
        const accNum = bd.accountNumber || '';
        const ifsc = bd.ifsc || '';
        const upi = bd.upiId || '';

        const drawKvLine = (pairs: Array<{ label: string; value: string; font: string; color: string }>) => {
          const fullText = pairs.map((p) => `${p.label}${p.value}`).join('  •  ');
          doc.font('Sans-Bold').fontSize(pt(8.6));
          const h = doc.heightOfString(fullText, { width: bankTextW, lineGap: 1.0 });

          if (pairs.length === 1) {
            const p = pairs[0];
            doc.font('Sans').fontSize(pt(8.6)).fillColor(COLORS.slate700);
            const lw = doc.widthOfString(p.label);
            if (lw + doc.widthOfString(p.value) <= bankTextW) {
              doc.text(p.label, PAD_X + pt(10), by, { lineBreak: false });
              doc.font(p.font).fontSize(pt(8.4)).fillColor(p.color);
              doc.text(p.value, PAD_X + pt(10) + lw, by, { width: bankTextW - lw, lineBreak: false });
            } else {
              doc.text(`${p.label}${p.value}`, PAD_X + pt(10), by, { width: bankTextW, lineGap: 1.0 });
            }
          } else {
            doc.font('Sans-Bold').fontSize(pt(8.5)).fillColor(COLORS.slate900);
            doc.text(fullText, PAD_X + pt(10), by, { width: bankTextW, lineGap: 1.0 });
          }
          by += h + pt(2.5);
        };

        const line1Pairs = [{ label: 'Bank: ', value: bankName, font: 'Sans-Bold', color: COLORS.slate900 }];
        if (accNum) line1Pairs.push({ label: 'A/C: ', value: accNum, font: 'Mono-Bold', color: COLORS.slate900 });
        drawKvLine(line1Pairs);

        if (ifsc) {
          drawKvLine([{ label: 'IFSC: ', value: ifsc, font: 'Mono-Bold', color: COLORS.slate900 }]);
        }
        if (upi) {
          drawKvLine([{ label: 'UPI: ', value: upi, font: 'Mono-Bold', color: COLORS.purpleIcon }]);
        }
      }

      // Right column: Financial summary card

      doc.roundedRect(rightX, summaryY, rightW, cardH, pt(10)).fill(COLORS.white);
      doc.roundedRect(rightX, summaryY, rightW, cardH, pt(10)).lineWidth(0.75).stroke(COLORS.slate200);

      let sy = summaryY + cardPad;
      for (const r of rows) {
        doc.font('Sans-Semi').fontSize(pt(10)).fillColor(r.color || COLORS.slate500);
        doc.text(r.label, rightX + cardPad, sy, { width: rightW * 0.58 });

        if (r.badge) {
          doc.font('Sans-Bold').fontSize(pt(8.5));
          const bw = doc.widthOfString(r.value) + pt(12);
          const bx = rightX + rightW - cardPad - bw;
          doc.roundedRect(bx, sy - pt(1), bw, pt(15), pt(4)).fill(COLORS.slate100);
          doc.roundedRect(bx, sy - pt(1), bw, pt(15), pt(4)).lineWidth(0.5).stroke(COLORS.slate200);
          doc.fillColor(COLORS.slate600).text(r.value, bx, sy + pt(1.5), { width: bw, align: 'center' });
        } else {
          doc.font('Mono-Bold').fontSize(pt(10)).fillColor(r.color || COLORS.slate900);
          doc.text(r.value, rightX + cardPad, sy, {
            width: rightW - cardPad * 2,
            align: 'right'
          });
        }
        sy += rowStep;
      }

      // Grand Total divider & row
      doc.rect(rightX + cardPad, sy + pt(2), rightW - cardPad * 2, pt(1.5)).fill(COLORS.slate900);
      sy += pt(9);

      doc.font('Sans-Bold').fontSize(pt(12)).fillColor(COLORS.slate900);
      doc.text('Grand Total:', rightX + cardPad, sy + pt(2), { width: rightW * 0.45 });

      doc.font('Mono-Bold').fontSize(pt(16.5)).fillColor(COLORS.deepPurple);
      doc.text(`₹${formatINR(totals.grandTotal)}`, rightX + cardPad, sy - pt(2), {
        width: rightW - cardPad * 2,
        align: 'right'
      });

      const footnote =
        gstType === 'exempt'
          ? '* GST Not Applicable (Exempt / Nil)'
          : `* Inclusive of ${gstRate}% Applicable GST`;
      doc.font('Sans-Italic').fontSize(pt(8.2)).fillColor(COLORS.slate400);
      doc.text(footnote, rightX + cardPad, sy + pt(21), {
        width: rightW - cardPad * 2,
        align: 'center'
      });
    }

    // --- PAGE FOOTER ---
    doc.rect(0, footerY, A4_W, footerH).fill(COLORS.white);
    doc.rect(0, footerY, A4_W, 0.75).fill(COLORS.slate200);

    // Left Legal Info (footerLeftW & dynamic footerH already measured above)
    let fy = footerY + pt(14);

    doc.font('Sans-Bold').fontSize(pt(10.5)).fillColor(COLORS.slate900);
    const footNameW = doc.widthOfString(companyName);
    doc.text(companyName, PAD_X, fy);

    const pgLabel = `Page ${page.pageNumber} of ${page.totalPages}`;
    doc.font('Sans-Bold').fontSize(pt(7.8));
    const pgBadgeW = doc.widthOfString(pgLabel) + pt(12);
    const pgBadgeX = Math.min(PAD_X + footNameW + pt(8), PAD_X + footLeftW - pgBadgeW);
    doc.roundedRect(pgBadgeX, fy + pt(0.5), pgBadgeW, pt(13), pt(3.5)).fill(COLORS.slate100);
    doc.roundedRect(pgBadgeX, fy + pt(0.5), pgBadgeW, pt(13), pt(3.5)).lineWidth(0.5).stroke(COLORS.slate200);
    doc.fillColor(COLORS.slate600).text(pgLabel, pgBadgeX, fy + pt(2.2), { width: pgBadgeW, align: 'center' });
    fy += pt(17);

    doc.font('Sans-Semi').fontSize(pt(9.5)).fillColor(COLORS.purpleText);
    doc.text('Advanced Robotics & Autonomous Systems Division', PAD_X, fy, { width: footLeftW });
    fy += pt(14);

    if (companyAddress) {
      drawPinIcon(doc, PAD_X, fy + pt(1), pt(9), COLORS.purpleIcon);
      doc.font('Sans').fontSize(pt(8.2)).fillColor(COLORS.slate500);
      const addrHeight = doc.heightOfString(companyAddress, {
        width: footLeftW - pt(12),
        lineGap: 0.9
      });
      doc.text(companyAddress, PAD_X + pt(12), fy, {
        width: footLeftW - pt(12),
        lineGap: 0.9
      });
      fy += addrHeight + pt(4);
    }

    const gstStatus =
      gstType === 'exempt'
        ? 'GST Status: Not Applicable (Exempt / Nil)'
        : `GST Status: Registered (${input.customerGst || 'Standard'})`;
    doc.font('Sans').fontSize(pt(8.5)).fillColor(COLORS.slate400);
    doc.text(gstStatus, PAD_X, fy, { width: footLeftW });

    // Right: Signature block on last page, continuation box on earlier pages
    const sigW = pt(256);
    const sigX = A4_W - PAD_X - sigW;

    if (page.isLastPage) {
      const sigH = pt(76);
      const sigY = footerY + pt(15);
      doc.roundedRect(sigX, sigY, sigW, sigH, pt(10)).fill(COLORS.sigBg);
      doc.roundedRect(sigX, sigY, sigW, sigH, pt(10)).lineWidth(0.75).stroke(COLORS.sigDivider);

      // Signature image or text fallback
      const sigImgY = sigY + pt(8);
      const sigImgH = pt(32);
      if (signatureBuffer) {
        try {
          doc.image(signatureBuffer, sigX + pt(28), sigImgY, {
            fit: [sigW - pt(56), sigImgH],
            align: 'center',
            valign: 'center'
          });
        } catch {
          doc.font('Sans-Italic').fontSize(pt(10.5)).fillColor('#1e1b4b');
          doc.text(signatoryName, sigX + pt(10), sigImgY + pt(8), { width: sigW - pt(20), align: 'center' });
        }
      } else {
        doc.font('Sans-Italic').fontSize(pt(10.5)).fillColor('#1e1b4b');
        doc.text(signatoryName, sigX + pt(10), sigImgY + pt(8), { width: sigW - pt(20), align: 'center' });
      }

      // Signatory divider & info (no slot label or electronic stamp line)
      const divY = sigY + pt(44);
      doc.rect(sigX + pt(12), divY, sigW - pt(24), 0.75).fill(COLORS.sigDivider);

      doc.font('Sans-Bold').fontSize(pt(9.5)).fillColor(COLORS.slate900);
      doc.text(signatoryName, sigX + pt(10), divY + pt(4), { width: sigW - pt(20), align: 'center', ellipsis: true, lineBreak: false });

      doc.font('Sans').fontSize(pt(7.8)).fillColor(COLORS.slate500);
      doc.text(signatoryDesignation, sigX + pt(10), divY + pt(16), { width: sigW - pt(20), align: 'center', ellipsis: true, lineBreak: false });
    } else {
      const boxH = pt(56);
      const boxY = footerY + pt(11);
      doc.roundedRect(sigX, boxY, sigW, boxH, pt(10)).fill(COLORS.slate50);
      doc.save();
      doc.roundedRect(sigX, boxY, sigW, boxH, pt(10)).dash(3, { space: 2.5 }).lineWidth(0.8).stroke('#cbd5e1');
      doc.undash();
      doc.restore();

      doc.font('Sans-Bold').fontSize(pt(9.5)).fillColor(COLORS.slate600);
      doc.text(`CONTINUED ON PAGE ${page.pageNumber + 1}`, sigX + pt(8), boxY + pt(12), {
        width: sigW - pt(16),
        align: 'center',
        characterSpacing: 0.4
      });
      doc.font('Sans').fontSize(pt(7.8)).fillColor(COLORS.slate400);
      doc.text('Financial Summary & Authorization on Final Page', sigX + pt(8), boxY + pt(26), {
        width: sigW - pt(16),
        align: 'center'
      });
      doc.font('Mono-Bold').fontSize(pt(7)).fillColor(COLORS.purpleText);
      doc.text(`${input.documentNumber} • Page ${page.pageNumber} of ${page.totalPages}`, sigX + pt(8), boxY + pt(39), {
        width: sigW - pt(16),
        align: 'center'
      });
    }
  });

  doc.end();
  return pdfPromise;
}

import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas-pro';
import { toast } from 'react-hot-toast';

const COMPUTED_STYLE_PROPS = [
  'boxSizing',
  'display',
  'position',
  'flexDirection',
  'flexWrap',
  'justifyContent',
  'alignItems',
  'alignContent',
  'alignSelf',
  'flexGrow',
  'flexShrink',
  'flexBasis',
  'gap',
  'rowGap',
  'columnGap',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderTopStyle',
  'borderRightStyle',
  'borderBottomStyle',
  'borderLeftStyle',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomRightRadius',
  'borderBottomLeftRadius',
  'borderCollapse',
  'borderSpacing',
  'tableLayout',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'lineHeight',
  'letterSpacing',
  'wordSpacing',
  'textAlign',
  'textTransform',
  'textDecorationLine',
  'whiteSpace',
  'verticalAlign',
  'color',
  'backgroundColor',
  'backgroundImage',
  'backgroundSize',
  'backgroundPosition',
  'backgroundRepeat',
  'boxShadow',
  'opacity',
  'overflow',
  'overflowX',
  'overflowY'
] as const;

/**
 * Copies resolved computed styles from the live source DOM subtree onto the
 * cloned DOM subtree so Tailwind CSS v4 (@layer utilities / CSS variables)
 * renders identically inside html2canvas-pro's isolated iframe.
 */
function syncComputedStylesToClone(sourceRoot: HTMLElement, clonedRoot: HTMLElement): void {
  const walk = (src: Element, dst: Element, isRoot: boolean) => {
    if (!isRoot && src instanceof HTMLElement && dst instanceof HTMLElement) {
      const computed = window.getComputedStyle(src);
      for (const prop of COMPUTED_STYLE_PROPS) {
        const val = computed[prop];
        if (val !== undefined && val !== '') {
          (dst.style as any)[prop] = val;
        }
      }

      // Preserve explicit measured column widths on table cells
      if (src.tagName === 'TH' || src.tagName === 'TD') {
        const rect = src.getBoundingClientRect();
        if (rect.width > 0) {
          dst.style.width = `${rect.width}px`;
        }
      }
    }

    const srcChildren = Array.from(src.children);
    const dstChildren = Array.from(dst.children).filter(
      (el) => !el.tagName.toUpperCase().startsWith('HTML2CANVAS')
    );

    const count = Math.min(srcChildren.length, dstChildren.length);
    for (let i = 0; i < count; i++) {
      walk(srcChildren[i], dstChildren[i], false);
    }
  };

  walk(sourceRoot, clonedRoot, true);
}

export async function exportA4PDF(elementId: string, filename: string): Promise<boolean> {
  const toastId = toast.loading('Rendering high-clarity A4 PDF...');

  // Save the state of the preview outer container & scale wrapper to avoid zoom-induced distortion
  const outerContainer = document.getElementById('document-a4-outer-container');
  const scaleWrapper = document.getElementById('document-a4-scale-wrapper');

  const prevOuterWidth = outerContainer ? outerContainer.style.width : '';
  const prevOuterHeight = outerContainer ? outerContainer.style.height : '';
  const prevOuterMaxWidth = outerContainer ? outerContainer.style.maxWidth : '';

  const prevTransform = scaleWrapper ? scaleWrapper.style.transform : '';
  const prevTransition = scaleWrapper ? scaleWrapper.style.transition : '';
  const prevWidth = scaleWrapper ? scaleWrapper.style.width : '';
  const prevHeight = scaleWrapper ? scaleWrapper.style.height : '';

  const savedScrolls: { el: HTMLElement; top: number; left: number }[] = [];

  try {
    // Reset scroll offsets on any scrollable ancestor containers (e.g. Receipt Preview Modal)
    let scrollAncestor: HTMLElement | null = outerContainer?.parentElement || null;
    while (scrollAncestor && scrollAncestor !== document.body) {
      if (scrollAncestor.scrollTop !== 0 || scrollAncestor.scrollLeft !== 0) {
        savedScrolls.push({
          el: scrollAncestor,
          top: scrollAncestor.scrollTop,
          left: scrollAncestor.scrollLeft
        });
        scrollAncestor.scrollTop = 0;
        scrollAncestor.scrollLeft = 0;
      }
      scrollAncestor = scrollAncestor.parentElement;
    }

    // Temporarily reset zoom transform & container constraints so html2canvas measures at true 1:1 A4 geometry (794px x 1123px)
    if (outerContainer) {
      outerContainer.style.width = '794px';
      outerContainer.style.height = 'auto';
      outerContainer.style.maxWidth = 'none';
    }
    if (scaleWrapper) {
      scaleWrapper.style.transform = 'none';
      scaleWrapper.style.transition = 'none';
      scaleWrapper.style.width = '794px';
      scaleWrapper.style.height = 'auto';
    }

    // Ensure all web and system fonts are fully loaded
    if (document.fonts) {
      await document.fonts.ready;
    }

    // Allow DOM to settle at unscaled layout
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Find all individual A4 page elements
    let pageElements = Array.from(document.querySelectorAll<HTMLElement>('.document-a4-page'));
    if (pageElements.length === 0) {
      const fallbackEl = document.getElementById(elementId) || document.getElementById('document-a4-sheet');
      if (fallbackEl) {
        pageElements = [fallbackEl];
      }
    }

    if (pageElements.length === 0) {
      toast.error('Document preview elements not found', { id: toastId });
      return false;
    }

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true
    });

    // Exact A4 dimensions in mm
    const pdfWidth = 210;
    const pdfHeight = 297;
    const targetAspect = pdfWidth / pdfHeight; // ~0.70707

    for (let i = 0; i < pageElements.length; i++) {
      const pageEl = pageElements[i];
      if (i > 0) {
        pdf.addPage('a4', 'portrait');
      }

      // html2canvas-pro natively parses modern CSS color spaces with high clarity
      const canvas = await html2canvas(pageEl, {
        scale: 2.0, // 2.0x retina clarity (1588x2246 px) for ultra-sharp text without browser canvas limits
        useCORS: true,
        logging: false,
        backgroundColor: '#ffffff',
        width: 794,
        height: 1123,
        scrollX: 0,
        scrollY: 0,
        windowWidth: 1200,
        windowHeight: 1600,
        onclone: (clonedDoc, clonedEl) => {
          // Strip any residual transforms, scroll offsets, and constraints from ancestors in cloned document
          let cur: HTMLElement | null = clonedEl;
          while (cur && cur !== clonedDoc.body) {
            cur.style.transform = 'none';
            cur.style.transition = 'none';
            cur.style.maxWidth = 'none';
            cur.scrollTop = 0;
            cur.scrollLeft = 0;
            cur = cur.parentElement;
          }

          // Copy live Chrome-computed Tailwind v4 styles into the clone before bounding overrides
          syncComputedStylesToClone(pageEl, clonedEl);

          // Enforce exact A4 bounding box on the cloned page
          clonedEl.style.display = 'flex';
          clonedEl.style.flexDirection = 'column';
          clonedEl.style.justifyContent = 'space-between';
          clonedEl.style.width = '794px';
          clonedEl.style.height = '1123px';
          clonedEl.style.minHeight = '1123px';
          clonedEl.style.maxHeight = '1123px';
          clonedEl.style.overflow = 'hidden';
          clonedEl.style.boxSizing = 'border-box';
          clonedEl.style.margin = '0px';
          clonedEl.style.padding = '0px';
          clonedEl.style.backgroundColor = '#ffffff';

          // Enforce clean typography & font stack
          clonedEl.style.fontFamily = '"Segoe UI", Roboto, -apple-system, BlinkMacSystemFont, Arial, sans-serif';
          clonedEl.style.letterSpacing = '0.012em';
          clonedEl.style.wordSpacing = '0.04em';
          clonedEl.style.marginBottom = '0px';

          // Strictly bound all images inside clonedEl to prevent intrinsic dimension blowout
          const imgs = clonedEl.querySelectorAll('img');
          imgs.forEach((img: HTMLImageElement) => {
            const alt = (img.getAttribute('alt') || '').toLowerCase();
            const src = img.src || '';

            if (alt.includes('logo') || src.includes('logo')) {
              img.style.width = '36px';
              img.style.height = '36px';
              img.style.maxWidth = '36px';
              img.style.maxHeight = '36px';
              img.style.objectFit = 'contain';
              img.style.display = 'block';
              img.width = 36;
              img.height = 36;
            } else if (alt.includes('signature') || src.startsWith('data:image')) {
              img.style.maxHeight = '40px';
              img.style.maxWidth = '180px';
              img.style.height = '40px';
              img.style.width = 'auto';
              img.style.objectFit = 'contain';
              img.style.display = 'block';
              img.height = 40;
            } else {
              img.style.maxWidth = '100%';
              img.style.maxHeight = '100%';
              img.style.objectFit = 'contain';
            }
          });
        }
      });

      // Calculate canvas aspect ratio to guarantee 0% stretching distortion
      const canvasAspect = canvas.width / canvas.height;
      let renderWidth = pdfWidth;
      let renderHeight = pdfHeight;
      let offsetX = 0;
      let offsetY = 0;

      // Fit inside 210 x 297 mm preserving aspect ratio exactly
      if (Math.abs(canvasAspect - targetAspect) > 0.005) {
        if (canvasAspect > targetAspect) {
          renderHeight = pdfWidth / canvasAspect;
          offsetY = (pdfHeight - renderHeight) / 2;
        } else {
          renderWidth = pdfHeight * canvasAspect;
          offsetX = (pdfWidth - renderWidth) / 2;
        }
      }

      // High quality JPEG for crisp text with small file size (~200KB - 300KB per page)
      const imgData = canvas.toDataURL('image/jpeg', 0.92);
      pdf.addImage(imgData, 'JPEG', offsetX, offsetY, renderWidth, renderHeight, undefined, 'FAST');
    }

    const finalName = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
    pdf.save(finalName);

    toast.success(
      pageElements.length > 1
        ? `Multi-page PDF (${pageElements.length} pages) downloaded successfully!`
        : 'High-clarity A4 PDF downloaded successfully!',
      { id: toastId }
    );
    return true;
  } catch (error: any) {
    console.error('PDF Export Error:', error);
    toast.error('Failed to generate PDF: ' + (error?.message || 'Unknown error'), { id: toastId });
    return false;
  } finally {
    // Restore original interactive zoom transform and container styling
    if (outerContainer) {
      outerContainer.style.width = prevOuterWidth;
      outerContainer.style.height = prevOuterHeight;
      outerContainer.style.maxWidth = prevOuterMaxWidth;
    }
    if (scaleWrapper) {
      scaleWrapper.style.transform = prevTransform;
      scaleWrapper.style.transition = prevTransition;
      scaleWrapper.style.width = prevWidth;
      scaleWrapper.style.height = prevHeight;
    }
    savedScrolls.forEach(({ el, top, left }) => {
      el.scrollTop = top;
      el.scrollLeft = left;
    });
  }
}

export function triggerA4Print(): void {
  window.print();
}

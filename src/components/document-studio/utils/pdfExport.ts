import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas-pro';
import { toast } from 'react-hot-toast';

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

  try {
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
        windowWidth: 1200,
        windowHeight: 1600,
        onclone: (clonedDoc, clonedEl) => {
          // Strip any residual transforms and constraints from ancestors in cloned document
          let cur: HTMLElement | null = clonedEl;
          while (cur && cur !== clonedDoc.body) {
            cur.style.transform = 'none';
            cur.style.transition = 'none';
            cur.style.maxWidth = 'none';
            cur = cur.parentElement;
          }

          // Enforce exact A4 bounding box on the cloned page
          clonedEl.style.width = '794px';
          clonedEl.style.height = '1123px';
          clonedEl.style.minHeight = '1123px';
          clonedEl.style.maxHeight = '1123px';
          clonedEl.style.overflow = 'hidden';
          clonedEl.style.boxSizing = 'border-box';
          clonedEl.style.margin = '0px';
          clonedEl.style.padding = '0px';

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
              // Logo: max 36px inside 56px padded box
              img.style.width = '36px';
              img.style.height = '36px';
              img.style.maxWidth = '36px';
              img.style.maxHeight = '36px';
              img.style.objectFit = 'contain';
              img.style.display = 'block';
              img.width = 36;
              img.height = 36;
            } else if (alt.includes('signature') || src.startsWith('data:image')) {
              // Signature: max 40px height, max 180px width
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
          // Canvas is slightly wider than A4
          renderHeight = pdfWidth / canvasAspect;
          offsetY = (pdfHeight - renderHeight) / 2;
        } else {
          // Canvas is slightly taller than A4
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
    }
  }
}

export function triggerA4Print(): void {
  window.print();
}

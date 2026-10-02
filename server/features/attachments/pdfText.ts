const MAX_PDF_TEXT_CHARS = 100_000;
const MAX_PDF_PAGES = 100;

/** Bounded text fallback; image-only/encrypted/malformed PDFs remain available as originals. */
export async function extractPdfText(data: Uint8Array): Promise<{ text: string; notice?: string }> {
  let task: { destroy(): Promise<void> } | undefined;
  try {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loading = getDocument({ data: new Uint8Array(data), useSystemFonts: true, verbosity: 0 });
    task = loading;
    const document = await loading.promise;
    let text = '';
    let truncated = document.numPages > MAX_PDF_PAGES;
    for (let pageNumber = 1; pageNumber <= Math.min(document.numPages, MAX_PDF_PAGES); pageNumber++) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = content.items.map((item) => 'str' in item ? `${item.str}${item.hasEOL ? '\n' : ' '}` : '').join('').trim();
      if (pageText) text += `Page ${pageNumber}:\n${pageText}\n\n`;
      page.cleanup();
      if (text.length > MAX_PDF_TEXT_CHARS) { text = text.slice(0, MAX_PDF_TEXT_CHARS); truncated = true; break; }
    }
    return {
      text: text.trim(),
      ...(truncated ? { notice: 'PDF text preview truncated; the original PDF is available.' }
        : !text.trim() ? { notice: 'No readable PDF text found. Scanned pages require native PDF input or OCR.' } : {}),
    };
  } catch {
    return { text: '', notice: 'Could not extract PDF text (the PDF may be encrypted or malformed). The original is available.' };
  } finally {
    await task?.destroy().catch(() => {});
  }
}

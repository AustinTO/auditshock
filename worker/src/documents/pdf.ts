import { PDFDocument } from 'pdf-lib';

export const MAX_PDF_PAGES = 100;
export const MAX_CLAIRIC_PDF_BYTES = 4 * 1024 * 1024;

export interface SplitPdfPage {
  pageNumber: number;
  bytes: Uint8Array;
  exceedsClairicLimit: boolean;
}

export interface PdfInspectionResult {
  encrypted: boolean;
  pageCount: number;
  pages: SplitPdfPage[];
}

/**
 * Chunked base64 encoder safe for large binary buffers inside Cloudflare Workers.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(''));
}

/**
 * Inspects a PDF using pure-JS pdf-lib inside the Worker:
 * - Detects encrypted PDFs before calling Clairic (which rejects them).
 * - Enforces MAX_PDF_PAGES cap to prevent CPU/memory exhaustion.
 * - Splits multi-page PDFs into 1-page PDFs so Clairic never re-bills unrelated pages
 *   across multi-pass text fields or exceeds its 4 MiB / 32-page cap.
 */
export async function inspectAndSplitPdf(bytes: Uint8Array): Promise<PdfInspectionResult> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (doc.isEncrypted) {
    return { encrypted: true, pageCount: 0, pages: [] };
  }

  const pageCount = doc.getPageCount();
  if (pageCount === 0) {
    return { encrypted: false, pageCount: 0, pages: [] };
  }
  if (pageCount > MAX_PDF_PAGES) {
    throw new Error(`PDF exceeds maximum ${MAX_PDF_PAGES} page limit`);
  }

  if (pageCount === 1 && bytes.byteLength <= MAX_CLAIRIC_PDF_BYTES) {
    return {
      encrypted: false,
      pageCount: 1,
      pages: [{ pageNumber: 1, bytes, exceedsClairicLimit: false }],
    };
  }

  const pages: SplitPdfPage[] = [];
  for (let index = 0; index < pageCount; index++) {
    const single = await PDFDocument.create();
    const [copied] = await single.copyPages(doc, [index]);
    if (copied) single.addPage(copied);
    const pageBytes = await single.save();
    pages.push({
      pageNumber: index + 1,
      bytes: pageBytes,
      exceedsClairicLimit: pageBytes.byteLength > MAX_CLAIRIC_PDF_BYTES,
    });
  }

  return { encrypted: false, pageCount, pages };
}

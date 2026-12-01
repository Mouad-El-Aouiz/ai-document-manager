import { createRequire } from 'node:module';
import type { TextExtractor, ExtractedText } from './types.js';
import { NoTextLayerError, CorruptedFileError } from './types.js';

// pdfjs-dist est ESM-only en v4. On utilise createRequire pour éviter les soucis
// de résolution dans un contexte CJS-like (Vitest).
const require = createRequire(import.meta.url);

interface PdfTextItem {
  str: string;
}

interface PdfPageData {
  items: PdfTextItem[];
}

interface PdfPage {
  getTextContent(): Promise<PdfPageData>;
}

interface PdfDocument {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPage>;
}

export class PdfExtractor implements TextExtractor {
  readonly supportedMimeTypes = ['application/pdf'] as const;

  async extract(buffer: Buffer): Promise<ExtractedText> {
    let pdf: PdfDocument;
    try {
      // pdfjs-dist/legacy/build/pdf.mjs est la version compatible Node
      const pdfjs = require('pdfjs-dist/legacy/build/pdf.mjs') as {
        getDocument: (opts: { data: Uint8Array }) => { promise: Promise<PdfDocument> };
      };
      const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
      pdf = await loadingTask.promise;
    } catch (error: unknown) {
      throw new CorruptedFileError('Failed to parse PDF', { cause: error });
    }

    const pages: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      try {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        const pageText = content.items.map((it) => it.str).join(' ');
        pages.push(pageText);
      } catch (error: unknown) {
        throw new CorruptedFileError(`Failed to extract page ${String(i)}`, { cause: error });
      }
    }

    const text = pages.join('\n\n').trim();
    if (text.length === 0) {
      throw new NoTextLayerError();
    }

    return { text, pageCount: pdf.numPages };
  }
}

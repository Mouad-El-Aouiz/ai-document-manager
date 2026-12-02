import type { TextExtractor } from './types.js';
import { UnsupportedMimeError } from './types.js';
import { PdfExtractor } from './pdf.extractor.js';
import { DocxExtractor } from './docx.extractor.js';
import { XlsxExtractor } from './xlsx.extractor.js';
import { PlainTextExtractor } from './plaintext.extractor.js';

export class ExtractorRegistry {
  private readonly extractors: TextExtractor[];

  constructor(
    extractors: TextExtractor[] = [
      new PdfExtractor(),
      new DocxExtractor(),
      new XlsxExtractor(),
      new PlainTextExtractor(),
    ],
  ) {
    this.extractors = extractors;
  }

  get(mimeType: string): TextExtractor {
    const extractor = this.extractors.find((e) => e.supportedMimeTypes.includes(mimeType));
    if (!extractor) {
      throw new UnsupportedMimeError(mimeType);
    }
    return extractor;
  }

  supports(mimeType: string): boolean {
    return this.extractors.some((e) => e.supportedMimeTypes.includes(mimeType));
  }
}

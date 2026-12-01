import type { TextExtractor, ExtractedText } from './types.js';
import { NoTextLayerError } from './types.js';

export class PlainTextExtractor implements TextExtractor {
  readonly supportedMimeTypes = ['text/plain', 'text/markdown', 'text/csv'] as const;

  extract(buffer: Buffer): Promise<ExtractedText> {
    const text = buffer.toString('utf-8').trim();
    if (text.length === 0) {
      return Promise.reject(new NoTextLayerError());
    }
    return Promise.resolve({ text });
  }
}

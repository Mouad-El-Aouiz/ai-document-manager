import mammoth from 'mammoth';
import type { TextExtractor, ExtractedText } from './types.js';
import { CorruptedFileError, NoTextLayerError } from './types.js';

export class DocxExtractor implements TextExtractor {
  readonly supportedMimeTypes = [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ] as const;

  async extract(buffer: Buffer): Promise<ExtractedText> {
    let result: { value: string };
    try {
      result = await mammoth.extractRawText({ buffer });
    } catch (error: unknown) {
      throw new CorruptedFileError('Failed to parse DOCX', { cause: error });
    }

    const text = result.value.trim();
    if (text.length === 0) {
      throw new NoTextLayerError();
    }

    return { text };
  }
}

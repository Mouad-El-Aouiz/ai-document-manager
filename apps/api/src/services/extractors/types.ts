export class NoTextLayerError extends Error {
  constructor() {
    super(
      'The document has no extractable text layer (likely a scanned PDF). OCR is not supported.',
    );
    this.name = 'NoTextLayerError';
  }
}

export class CorruptedFileError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'CorruptedFileError';
  }
}

export class UnsupportedMimeError extends Error {
  constructor(mimeType: string) {
    super(`Unsupported MIME type: ${mimeType}`);
    this.name = 'UnsupportedMimeError';
  }
}

export interface ExtractedText {
  text: string;
  pageCount?: number;
  metadata?: Record<string, unknown>;
}

export interface TextExtractor {
  readonly supportedMimeTypes: readonly string[];
  extract(buffer: Buffer, mimeType: string): Promise<ExtractedText>;
}

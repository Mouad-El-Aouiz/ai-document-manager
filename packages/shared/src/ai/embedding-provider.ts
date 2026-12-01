export class EmbeddingError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'EmbeddingError';
  }
}

export interface EmbeddingProvider {
  readonly dimension: number;
  readonly modelName: string;
  embedOne(text: string): Promise<number[]>;
  embedBatch(texts: string[]): Promise<number[][]>;
}

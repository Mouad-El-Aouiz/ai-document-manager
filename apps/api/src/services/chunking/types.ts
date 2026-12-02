export interface Chunk {
  content: string;
  chunkIndex: number;
  pageNumber?: number;
  startOffset: number;
  endOffset: number;
}

export interface ChunkingOptions {
  maxTokens: number;
  overlapTokens: number;
  minTextLength?: number;
  maxChunksPerDocument?: number;
}

export class ChunkingError extends Error {
  constructor(
    message: string,
    public readonly reason: 'TOO_MANY_CHUNKS' | 'INVALID_OPTIONS',
  ) {
    super(message);
    this.name = 'ChunkingError';
  }
}

export interface ChunkWithEmbedding extends Chunk {
  embedding: number[];
}

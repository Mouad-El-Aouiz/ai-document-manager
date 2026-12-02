export interface Chunk {
  content: string;
  chunkIndex: number;
  pageNumber?: number;
  startOffset: number;
  endOffset: number;
}

export interface ChunkWithEmbedding extends Chunk {
  embedding: number[];
}

export interface ChunkingOptions {
  maxTokens: number;
  overlapTokens: number;
  minTextLength?: number;
  maxChunksPerDocument?: number;
}

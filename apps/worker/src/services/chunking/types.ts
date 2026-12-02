export type { Chunk, ChunkWithEmbedding, ChunkingOptions } from '@aidm/shared';

export class ChunkingError extends Error {
  constructor(
    message: string,
    public readonly reason: 'TOO_MANY_CHUNKS' | 'INVALID_OPTIONS',
  ) {
    super(message);
    this.name = 'ChunkingError';
  }
}

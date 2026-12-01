import { createHash } from 'node:crypto';
import type { EmbeddingProvider } from './embedding-provider.js';

export class FakeEmbeddingProvider implements EmbeddingProvider {
  public readonly dimension: number;
  public readonly modelName = 'fake-embedding-model';

  constructor(dimension = 768) {
    this.dimension = dimension;
  }

  embedOne(text: string): Promise<number[]> {
    return Promise.resolve(this.generateVector(text));
  }

  embedBatch(texts: string[]): Promise<number[][]> {
    return Promise.resolve(texts.map((t) => this.generateVector(t)));
  }

  private generateVector(text: string): number[] {
    const hash = createHash('sha256').update(text).digest();
    const vector: number[] = [];

    for (let i = 0; i < this.dimension; i++) {
      const byte = hash[i % hash.length] ?? 0;
      vector.push((byte / 255) * 2 - 1);
    }

    const norm = Math.sqrt(vector.reduce((sum, val) => sum + val * val, 0));
    return vector.map((v) => v / (norm || 1));
  }
}

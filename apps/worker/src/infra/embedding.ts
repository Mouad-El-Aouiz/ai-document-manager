import { OllamaEmbeddingProvider, FakeEmbeddingProvider } from '@aidm/shared';
import type { EmbeddingProvider } from '@aidm/shared';
import type { Env } from '../config/env.js';

export function createEmbeddingProvider(env: Env): EmbeddingProvider {
  if (env.NODE_ENV === 'test') {
    return new FakeEmbeddingProvider(env.EMBEDDING_DIMENSION);
  }
  return new OllamaEmbeddingProvider({
    url: env.OLLAMA_URL,
    modelName: env.EMBEDDING_MODEL,
    dimension: env.EMBEDDING_DIMENSION,
  });
}

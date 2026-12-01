import { describe, expect, it } from 'vitest';
import { OllamaEmbeddingProvider } from './ollama.provider.js';

// Ces tests ne tournent que si USE_REAL_OLLAMA_IN_TESTS est défini
describe.skipIf(!process.env['USE_REAL_OLLAMA_IN_TESTS'])(
  'OllamaEmbeddingProvider (Integration)',
  () => {
    const provider = new OllamaEmbeddingProvider({
      url: process.env['OLLAMA_URL'] ?? 'http://localhost:11434',
      modelName: process.env['EMBEDDING_MODEL'] ?? 'nomic-embed-text',
      dimension: 768,
    });

    it('should embed a single text', async () => {
      const vec = await provider.embedOne('Hello, world!');
      expect(vec).toHaveLength(768);
      expect(typeof vec[0]).toBe('number');
    });

    it('should embed a batch and preserve order', async () => {
      const texts = ['First text', 'Second text', 'Third text'];
      const vecs = await provider.embedBatch(texts);

      expect(vecs).toHaveLength(3);
      expect(vecs[0]).toHaveLength(768);
      expect(vecs[1]).toHaveLength(768);
      expect(vecs[2]).toHaveLength(768);

      // Vérifie que le premier texte et le troisième n'ont pas le même vecteur
      expect(vecs[0]).not.toEqual(vecs[2]);
    });
  },
);

describe('FakeEmbeddingProvider', () => {
  // Tests unitaires basiques sur le fake (toujours exécutés)
  it('should be deterministic', async () => {
    const { FakeEmbeddingProvider } = await import('./fake.provider.js');
    const fake = new FakeEmbeddingProvider();
    const vec1 = await fake.embedOne('test');
    const vec2 = await fake.embedOne('test');
    expect(vec1).toEqual(vec2);
  });
});

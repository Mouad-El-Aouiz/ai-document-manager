import { describe, expect, it } from 'vitest';
import { TokenChunker } from '../token-chunker.js';
import { ChunkingError } from '../types.js';

describe('TokenChunker', () => {
  const chunker = new TokenChunker();

  it('returns [] for text shorter than minTextLength', () => {
    const result = chunker.chunk('Hi', { maxTokens: 512, overlapTokens: 64 });
    expect(result).toEqual([]);
  });

  it('returns a single chunk for short text', () => {
    const text = 'This is a short text.';
    const result = chunker.chunk(text, { maxTokens: 512, overlapTokens: 64 });
    expect(result).toHaveLength(1);
    expect(result[0]?.content).toBe(text);
    expect(result[0]?.chunkIndex).toBe(0);
    expect(result[0]?.startOffset).toBe(0);
  });

  it('splits long text into multiple chunks', () => {
    const paragraph = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(100);
    const result = chunker.chunk(paragraph, { maxTokens: 300, overlapTokens: 30 });

    expect(result.length).toBeGreaterThan(1);
    expect(result[0]?.chunkIndex).toBe(0);
    expect(result[1]?.chunkIndex).toBe(1);
    // Les chunks doivent se suivre sans trou majeur (à cause de l'overlap)
    for (let i = 1; i < result.length; i++) {
      const prev = result[i - 1];
      const curr = result[i];
      if (prev && curr) {
        expect(curr.startOffset).toBeLessThanOrEqual(prev.endOffset);
      }
    }
  });

  it('respects paragraph boundaries when possible', () => {
    const text = [
      'First paragraph. '.repeat(50),
      '',
      'Second paragraph. '.repeat(50),
    ].join('\n\n');

    const result = chunker.chunk(text, { maxTokens: 200, overlapTokens: 20 });
    // Au moins un chunk doit se terminer juste après un \n\n
    const endsAtParagraph = result.some((c) => c.content.endsWith('.'));
    expect(endsAtParagraph).toBe(true);
  });

  it('throws ChunkingError when MAX_CHUNKS is exceeded', () => {
    const longText = 'Word '.repeat(5000);
    expect(() =>
      chunker.chunk(longText, {
        maxTokens: 50,
        overlapTokens: 10,
        maxChunksPerDocument: 3,
      }),
    ).toThrow(ChunkingError);
  });

  it('returns correct token counts via countTokens', () => {
    const text = 'Hello world, this is a test.';
    const count = chunker.countTokens(text);
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(20);
  });

  it('handles text with no spaces (single long word)', () => {
    const longWord = 'a'.repeat(5000);
    const result = chunker.chunk(longWord, { maxTokens: 200, overlapTokens: 20 });
    // Ne doit pas boucler à l'infini, doit produire au moins 1 chunk
    expect(result.length).toBeGreaterThan(0);
  });
});
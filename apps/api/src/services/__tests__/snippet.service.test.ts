import { describe, expect, it } from 'vitest';
import { generateSnippet } from '../snippet.service.js';

describe('generateSnippet', () => {
  it('highlights the matched word in context', () => {
    const content =
      'Lorem ipsum dolor sit amet, consectetur adipiscing elit. La recherche sémantique est utile. Sed do eiusmod tempor.';
    const result = generateSnippet(content, 'recherche', { windowSize: 40 });

    expect(result.snippet).toContain('<mark>recherche</mark>');
    expect(result.hasHighlight).toBe(true);
    expect(result.snippetStartOffset).toBeGreaterThan(0);
    expect(result.snippetEndOffset).toBeLessThanOrEqual(content.length);
  });

  it('handles multiple words in query (OR semantics)', () => {
    const content = 'The quick brown fox jumps over the lazy dog and sleeps.';
    const result = generateSnippet(content, 'fox dog');

    expect(result.snippet).toContain('<mark>fox</mark>');
    expect(result.hasHighlight).toBe(true);
  });

  it('escapes HTML in the snippet to prevent XSS', () => {
    const content = 'Evil <script>alert("xss")</script> content with fox here.';
    const result = generateSnippet(content, 'fox');

    expect(result.snippet).not.toContain('<script>');
    expect(result.snippet).toContain('&lt;script&gt;');
    expect(result.snippet).toContain('<mark>fox</mark>');
  });

  it('returns unhighlighted snippet if no match (vector-only case)', () => {
    const content =
      'This chunk is about something semantically related but does not contain the exact query words.';
    const result = generateSnippet(content, 'chien');

    expect(result.hasHighlight).toBe(false);
    expect(result.snippet).not.toContain('<mark>');
    expect(result.snippetStartOffset).toBe(0);
  });

  it('truncates long content with ellipsis', () => {
    const longContent = 'word '.repeat(200) + 'target' + ' more '.repeat(200);
    const result = generateSnippet(longContent, 'target', { windowSize: 40 });

    expect(result.snippet).toContain('…');
    expect(result.snippet).toContain('<mark>target</mark>');
  });

  it('ignores words shorter than minWordLength', () => {
    const content = 'a b c d target here in the middle.';
    const result = generateSnippet(content, 'a b target', { minWordLength: 3 });

    // 'a' et 'b' ignorés (< 3 chars), seul 'target' est cherché
    expect(result.snippet).toContain('<mark>target</mark>');
  });

  it('returns snippet from start if no words after extraction', () => {
    const content = 'Some content here';
    const result = generateSnippet(content, 'a b', { minWordLength: 3 });

    expect(result.hasHighlight).toBe(false);
    expect(result.snippet).toBe('Some content here');
  });
});

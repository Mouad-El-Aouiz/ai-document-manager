import { getEncoding, type Tiktoken } from 'js-tiktoken';
import type { Chunk } from '@aidm/shared';
import type { ChunkingOptions } from './types.js'; 
import { ChunkingError } from './types.js';

const MIN_TEXT_LENGTH_DEFAULT = 10;
const MAX_CHUNKS_DEFAULT = 5000;

export class TokenChunker {
  private readonly encoder: Tiktoken;

  constructor() {
    this.encoder = getEncoding('cl100k_base');
  }

  /**
   * Découpe un texte en chunks de taille cible (en tokens), avec overlap.
   * Respecte les frontières de paragraphes puis de phrases.
   */
  chunk(text: string, options: ChunkingOptions): Chunk[] {
    const minLength = options.minTextLength ?? MIN_TEXT_LENGTH_DEFAULT;
    const maxChunks = options.maxChunksPerDocument ?? MAX_CHUNKS_DEFAULT;

    const trimmed = text.trim();
    if (trimmed.length < minLength) {
      return [];
    }

    const totalTokens = this.encoder.encode(trimmed).length;
    if (totalTokens <= options.maxTokens) {
      return [
        {
          content: trimmed,
          chunkIndex: 0,
          startOffset: 0,
          endOffset: trimmed.length,
        },
      ];
    }

    const chunks: Chunk[] = [];
    let cursor = 0;
    let chunkIndex = 0;

    while (cursor < trimmed.length) {
      if (chunkIndex >= maxChunks) {
        throw new ChunkingError(
          `Document produces more than ${String(maxChunks)} chunks (limit reached)`,
          'TOO_MANY_CHUNKS',
        );
      }

      const remaining = trimmed.slice(cursor);
      const window = this.encoder.encode(remaining);

      // Si le reste tient dans un chunk, on le termine
      if (window.length <= options.maxTokens) {
        chunks.push({
          content: remaining.trim(),
          chunkIndex,
          startOffset: cursor,
          endOffset: cursor + remaining.length,
        });
        break;
      }

      // Sinon, on cherche la meilleure frontière dans les maxTokens premiers tokens
      const targetTokens = window.slice(0, options.maxTokens);
      const targetText = this.encoder.decode(targetTokens);

      const breakPoint = this.findBreakPoint(targetText, remaining);
      const contentEnd = cursor + breakPoint;

      chunks.push({
        content: trimmed.slice(cursor, contentEnd).trim(),
        chunkIndex,
        startOffset: cursor,
        endOffset: contentEnd,
      });

      // Overlap : on recule de N tokens avant le point de coupe
      const overlapTokens = window.slice(
        Math.max(0, targetTokens.length - options.overlapTokens),
        targetTokens.length,
      );
      const overlapText = this.encoder.decode(overlapTokens);
      const overlapLength = overlapText.length;

      // On recule le curseur de la taille de l'overlap (mais on avance d'au moins 1 char)
      cursor = Math.max(contentEnd - overlapLength, cursor + 1);
      chunkIndex++;
    }

    return chunks;
  }

  /**
   * Cherche le meilleur point de coupe dans `text`, en priorisant :
   * 1. Fin de paragraphe (\n\n)
   * 2. Fin de phrase (. ! ? ;)
   * 3. Dernier espace
   * 4. Coupe forcée à la fin du texte
   * Retourne un offset dans `text`.
   */
  private findBreakPoint(targetText: string, _remaining: string): number {
    const minUsefulLength = Math.floor(targetText.length * 0.5);

    // 1. Cherche la dernière double-newline après la moitié du texte
    const paragraphBreak = targetText.lastIndexOf('\n\n');
    if (paragraphBreak >= minUsefulLength) {
      return paragraphBreak + 2;
    }

    // 2. Cherche la dernière fin de phrase après la moitié du texte
    const sentenceEnd = this.findLastSentenceEnd(targetText, minUsefulLength);
    if (sentenceEnd > 0) {
      return sentenceEnd;
    }

    // 3. Dernier espace
    const lastSpace = targetText.lastIndexOf(' ');
    if (lastSpace >= minUsefulLength) {
      return lastSpace + 1;
    }

    // 4. Coupe forcée
    return targetText.length;
  }

  private findLastSentenceEnd(text: string, minIndex: number): number {
    const punctuation = ['.', '!', '?', ';'];
    let lastPos = -1;

    for (const punct of punctuation) {
      const pos = text.lastIndexOf(punct);
      if (pos > lastPos) {
        lastPos = pos;
      }
    }

    if (lastPos < minIndex) {
      return -1;
    }

    // Inclut le caractère de ponctuation + l'espace suivant éventuel
    let end = lastPos + 1;
    while (end < text.length && text[end] === ' ') {
      end++;
    }
    return end;
  }

  /**
   * Compte les tokens d'un texte (utile pour les garde-fous).
   */
  countTokens(text: string): number {
    return this.encoder.encode(text).length;
  }
}

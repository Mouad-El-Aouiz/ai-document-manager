import type { RetrievedChunk } from './rag.service.js';

export interface Citation {
  index: number;
  chunkId: string;
  documentId: string;
  documentName: string;
  versionId: string;
  versionNumber: number;
  pageNumber: number | null;
  snippet: string;
  score: number;
}

const CITATION_REGEX = /\[(\d+)\]/g;

/**
 * Extrait les marqueurs [N] de la réponse, les mappe aux chunks fournis,
 * filtre les indices invalides (hallucinations type [99]) et déduplique.
 * Retourne un tableau trié par index croissant.
 */
export function parseCitations(
  answer: string,
  chunks: RetrievedChunk[],
): Citation[] {
  const seen = new Set<number>();
  let match: RegExpExecArray | null;

  // reset lastIndex au cas où la regex aurait été utilisée ailleurs
  CITATION_REGEX.lastIndex = 0;

  while ((match = CITATION_REGEX.exec(answer)) !== null) {
    const raw = match[1];
    if (raw === undefined) continue;
    const idx = parseInt(raw, 10);
    if (!Number.isInteger(idx) || idx < 1) continue;
    if (idx > chunks.length) continue; // hallucination hors bornes
    seen.add(idx);
  }

  const chunkByIndex = new Map(chunks.map((c) => [c.index, c]));

  return Array.from(seen)
    .sort((a, b) => a - b)
    .map((idx) => {
      const chunk = chunkByIndex.get(idx);
      if (!chunk) {
        throw new Error(`Internal: chunk with index ${String(idx)} not found`);
      }
      return {
        index: chunk.index,
        chunkId: chunk.chunkId,
        documentId: chunk.documentId,
        documentName: chunk.documentName,
        versionId: chunk.versionId,
        versionNumber: chunk.versionNumber,
        pageNumber: chunk.pageNumber,
        snippet: chunk.snippet,
        score: chunk.score,
      };
    });
}
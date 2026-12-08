import { getEncoding } from 'js-tiktoken';
import type { TenantTx } from '@aidm/shared';
import type { SearchService } from './search.service.js';
import type { HybridChunkResult } from '../repositories/search.repository.js';
import type { Env } from '../config/env.js';

const encoder = getEncoding('cl100k_base');

export interface RetrievedChunk {
  index: number;
  chunkId: string;
  documentId: string;
  documentName: string;
  versionId: string;
  versionNumber: number;
  pageNumber: number | null;
  content: string;
  snippet: string;
  score: number;
}

export interface RagContext {
  chunks: RetrievedChunk[];
  formattedContext: string;
  totalTokens: number;
}

export class RagService {
  constructor(
    private readonly searchService: SearchService,
    private readonly env: Env,
  ) {}

  async retrieve(
    tx: TenantTx,
    query: string,
    options?: { topK?: number; maxTokens?: number; folderId?: string | null },
  ): Promise<RagContext> {
    const topK = options?.topK ?? this.env.RAG_TOP_K;
    const maxTokens = options?.maxTokens ?? this.env.RAG_MAX_CONTEXT_TOKENS;

    const searchResult = await this.searchService.searchHybrid(tx, {
      query,
      limit: topK,
      folderId: options?.folderId,
      highlight: false, // pas besoin de highlight pour le contexte LLM
    });

    const chunks: RetrievedChunk[] = [];
    const contextParts: string[] = [];
    let totalTokens = 0;

    for (let i = 0; i < searchResult.results.length; i++) {
      const r = searchResult.results[i] as HybridChunkResult;
      const marker = `[${String(i + 1)}]`;
      const entry =
        `${marker} Document: "${r.document.name}"` +
        (r.pageNumber !== null ? ` (page ${String(r.pageNumber)})` : '') +
        `\n${r.content}`;

      const entryTokens = encoder.encode(entry).length;
      if (totalTokens + entryTokens > maxTokens) break;

      contextParts.push(entry);
      totalTokens += entryTokens;

      chunks.push({
        index: i + 1,
        chunkId: r.chunkId,
        documentId: r.document.id,
        documentName: r.document.name,
        versionId: r.version.id,
        versionNumber: r.version.versionNumber,
        pageNumber: r.pageNumber,
        content: r.content,
        snippet: r.content.slice(0, 200),
        score: r.rrfScore,
      });
    }

    return {
      chunks,
      formattedContext: contextParts.join('\n\n'),
      totalTokens,
    };
  }
}

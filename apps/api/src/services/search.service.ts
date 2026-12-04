import type { TenantTx } from '@aidm/shared';
import {
  searchRepository,
  type FullTextSearchResult,
} from '../repositories/search.repository.js';
import { AppError } from '../errors/AppError.js';

const MIN_QUERY_LENGTH = 2;
const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 20;

export interface FullTextSearchInput {
  query: string;
  limit?: number;
  cursor?: string;
  folderId?: string | null;
  tagName?: string;
  documentId?: string;
}

interface CursorPayload {
  rank: number;
  id: string;
}

function encodeCursor(rank: number, id: string): string {
  return Buffer.from(JSON.stringify({ r: rank, i: id })).toString('base64url');
}

function decodeCursor(cursor: string): CursorPayload {
  try {
    const json = Buffer.from(cursor, 'base64url').toString('utf-8');
    const parsed: unknown = JSON.parse(json);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('r' in parsed) ||
      !('i' in parsed) ||
      typeof (parsed as { r: unknown }).r !== 'number' ||
      typeof (parsed as { i: unknown }).i !== 'string'
    ) {
      throw new Error('Invalid cursor shape');
    }
    return { rank: (parsed as { r: number }).r, id: (parsed as { i: string }).i };
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid cursor');
  }
}

export class SearchService {
  async searchFullText(
    tx: TenantTx,
    input: FullTextSearchInput,
  ): Promise<{ results: FullTextSearchResult['results']; nextCursor: string | null }> {
    const trimmed = input.query.trim();
    if (trimmed.length < MIN_QUERY_LENGTH) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Query must be at least ${String(MIN_QUERY_LENGTH)} characters`,
      );
    }

    const limit = Math.min(input.limit ?? DEFAULT_LIMIT, MAX_LIMIT);
    const cursor =
      input.cursor !== undefined ? decodeCursor(input.cursor) : undefined;

    const result = await searchRepository.searchFullText(tx, {
      query: trimmed,
      limit,
      cursor,
      folderId: input.folderId,
      tagName: input.tagName,
      documentId: input.documentId,
    });

    return {
      results: result.results,
      nextCursor:
        result.nextCursor !== null
          ? encodeCursor(result.nextCursor.rank, result.nextCursor.id)
          : null,
    };
  }
}
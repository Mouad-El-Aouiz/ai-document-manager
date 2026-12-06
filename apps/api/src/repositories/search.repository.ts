import { Prisma } from '@prisma/client';
import type { TenantTx } from '@aidm/shared';

export interface FullTextSearchParams {
  query: string;
  limit: number;
  cursor?: { rank: number; id: string } | undefined;
  folderId?: string | null | undefined;
  tagName?: string | undefined;
  documentId?: string | undefined;
}

export interface ChunkSearchResult {
  chunkId: string;
  chunkIndex: number;
  content: string;
  pageNumber: number | null;
  startOffset: number;
  endOffset: number;
  rank: number;
  document: {
    id: string;
    name: string;
    folderId: string | null;
  };
  version: {
    id: string;
    versionNumber: number;
    mimeType: string;
    originalFilename: string;
  };
}

export interface FullTextSearchResult {
  results: ChunkSearchResult[];
  nextCursor: { rank: number; id: string } | null;
}

// Types à ajouter
export interface VectorSearchParams {
  embedding: number[];
  limit: number;
  folderId?: string | null | undefined;
  tagName?: string | undefined;
  documentId?: string | undefined;
  minSimilarity?: number | undefined;
}

export interface VectorChunkMatch {
  chunkId: string;
  chunkIndex: number;
  content: string;
  pageNumber: number | null;
  startOffset: number;
  endOffset: number;
  similarity: number;
  document: {
    id: string;
    name: string;
    folderId: string | null;
  };
  version: {
    id: string;
    versionNumber: number;
    mimeType: string;
    originalFilename: string;
  };
}

export interface VectorSearchResult {
  results: VectorChunkMatch[];
}

interface RawRow {
  chunkId: string;
  chunkIndex: number;
  content: string;
  pageNumber: number | null;
  startOffset: number;
  endOffset: number;
  rank: number;
  docId: string;
  docName: string;
  docFolderId: string | null;
  versionId: string;
  versionNumber: number;
  mimeType: string;
  originalFilename: string;
}

export interface SearchRepository {
  searchFullText(tx: TenantTx, params: FullTextSearchParams): Promise<FullTextSearchResult>;
  searchVector(tx: TenantTx, params: VectorSearchParams): Promise<VectorSearchResult>;
  searchHybrid(tx: TenantTx, params: HybridSearchParams): Promise<HybridSearchResult>;
}

export interface HybridSearchParams {
  query: string;
  embedding: number[];
  limit: number;
  folderId?: string | null | undefined;
  tagName?: string | undefined;
  documentId?: string | undefined;
  minSimilarity?: number | undefined;
  rrfK?: number | undefined;
}

export interface HybridChunkResult {
  chunkId: string;
  chunkIndex: number;
  content: string;
  pageNumber: number | null;
  startOffset: number;
  endOffset: number;
  ftRank: number | null;
  vecRank: number | null;
  ftScore: number;
  vecScore: number;
  rrfScore: number;
  document: {
    id: string;
    name: string;
    folderId: string | null;
  };
  version: {
    id: string;
    versionNumber: number;
    mimeType: string;
    originalFilename: string;
  };
}

export interface HybridSearchResult {
  results: HybridChunkResult[];
}

export const searchRepository: SearchRepository = {
  searchFullText: async (tx, params) => {
    // Construction dynamique des filtres (paramétrés)
    const filters: Prisma.Sql[] = [];
    if (params.folderId !== undefined) {
      filters.push(
        params.folderId === null
          ? Prisma.sql`d."folderId" IS NULL`
          : Prisma.sql`d."folderId" = ${params.folderId}`,
      );
    }
    if (params.documentId !== undefined) {
      filters.push(Prisma.sql`d.id = ${params.documentId}`);
    }
    if (params.tagName !== undefined) {
      filters.push(Prisma.sql`EXISTS (
        SELECT 1 FROM "DocumentTag" dt
        INNER JOIN "Tag" t ON t.id = dt."tagId"
        WHERE dt."documentId" = d.id AND t.name = ${params.tagName}
      )`);
    }

    const cursorClause =
      params.cursor !== undefined
        ? Prisma.sql`AND (
            rank < ${params.cursor.rank}
            OR (rank = ${params.cursor.rank} AND "chunkId" < ${params.cursor.id})
          )`
        : Prisma.sql``;

    const rows = await tx.$queryRaw<RawRow[]>`
      WITH q AS (
        SELECT websearch_to_tsquery('french', ${params.query}) AS query
      ),
      ranked AS (
        SELECT
          c.id AS "chunkId",
          c."chunkIndex",
          c.content,
          c."pageNumber",
          c."startOffset",
          c."endOffset",
          ts_rank(c."searchVector", q.query)::double precision AS rank,
          d.id AS "docId",
          d.name AS "docName",
          d."folderId" AS "docFolderId",
          v.id AS "versionId",
          v."versionNumber",
          v."mimeType",
          v."originalFilename"
        FROM "DocumentChunk" c
        INNER JOIN "Document" d ON d.id = c."documentId"
        INNER JOIN "DocumentVersion" v ON v.id = c."documentVersionId"
        CROSS JOIN q
        WHERE c."searchVector" @@ q.query
          AND d."deletedAt" IS NULL
          AND d."currentVersionId" = v.id
          ${filters.length > 0 ? Prisma.sql`AND ${Prisma.join(filters, ' AND ')}` : Prisma.sql``}
      )
      SELECT * FROM ranked
      WHERE 1=1 ${cursorClause}
      ORDER BY rank DESC, "chunkId" DESC
      LIMIT ${params.limit + 1}
    `;

    const hasMore = rows.length > params.limit;
    const results = (hasMore ? rows.slice(0, params.limit) : rows).map((r) => ({
      chunkId: r.chunkId,
      chunkIndex: r.chunkIndex,
      content: r.content,
      pageNumber: r.pageNumber,
      startOffset: r.startOffset,
      endOffset: r.endOffset,
      rank: r.rank,
      document: {
        id: r.docId,
        name: r.docName,
        folderId: r.docFolderId,
      },
      version: {
        id: r.versionId,
        versionNumber: r.versionNumber,
        mimeType: r.mimeType,
        originalFilename: r.originalFilename,
      },
    }));

    const last = results[results.length - 1];
    const nextCursor = hasMore && last ? { rank: last.rank, id: last.chunkId } : null;

    return { results, nextCursor };
  },
  searchVector: async (tx, params) => {
    const vectorLiteral = `[${params.embedding.join(',')}]`;

    const filters: Prisma.Sql[] = [Prisma.sql`c."embedding" IS NOT NULL`];
    if (params.folderId !== undefined) {
      filters.push(
        params.folderId === null
          ? Prisma.sql`d."folderId" IS NULL`
          : Prisma.sql`d."folderId" = ${params.folderId}`,
      );
    }
    if (params.documentId !== undefined) {
      filters.push(Prisma.sql`d.id = ${params.documentId}`);
    }
    if (params.tagName !== undefined) {
      filters.push(Prisma.sql`EXISTS (
        SELECT 1 FROM "DocumentTag" dt
        INNER JOIN "Tag" t ON t.id = dt."tagId"
        WHERE dt."documentId" = d.id AND t.name = ${params.tagName}
      )`);
    }

    const minSimilarityClause =
      params.minSimilarity !== undefined
        ? Prisma.sql`AND (1 - (c."embedding" <=> ${vectorLiteral}::vector)) >= ${params.minSimilarity}`
        : Prisma.sql``;

    const rows = await tx.$queryRaw<
      {
        chunkId: string;
        chunkIndex: number;
        content: string;
        pageNumber: number | null;
        startOffset: number;
        endOffset: number;
        similarity: number;
        docId: string;
        docName: string;
        docFolderId: string | null;
        versionId: string;
        versionNumber: number;
        mimeType: string;
        originalFilename: string;
      }[]
    >`
      SELECT
        c.id AS "chunkId",
        c."chunkIndex",
        c.content,
        c."pageNumber",
        c."startOffset",
        c."endOffset",
        (1 - (c."embedding" <=> ${vectorLiteral}::vector))::double precision AS similarity,
        d.id AS "docId",
        d.name AS "docName",
        d."folderId" AS "docFolderId",
        v.id AS "versionId",
        v."versionNumber",
        v."mimeType",
        v."originalFilename"
      FROM "DocumentChunk" c
      INNER JOIN "Document" d ON d.id = c."documentId"
      INNER JOIN "DocumentVersion" v ON v.id = c."documentVersionId"
      WHERE ${Prisma.join(filters, ' AND ')}
        AND d."deletedAt" IS NULL
        AND d."currentVersionId" = v.id
        ${minSimilarityClause}
      ORDER BY c."embedding" <=> ${vectorLiteral}::vector
      LIMIT ${params.limit}
    `;

    const results: VectorChunkMatch[] = rows.map((r) => ({
      chunkId: r.chunkId,
      chunkIndex: r.chunkIndex,
      content: r.content,
      pageNumber: r.pageNumber,
      startOffset: r.startOffset,
      endOffset: r.endOffset,
      similarity: r.similarity,
      document: {
        id: r.docId,
        name: r.docName,
        folderId: r.docFolderId,
      },
      version: {
        id: r.versionId,
        versionNumber: r.versionNumber,
        mimeType: r.mimeType,
        originalFilename: r.originalFilename,
      },
    }));

    return { results };
  },
  searchHybrid: async (tx, params) => {
    const rrfK = params.rrfK ?? 60;
    const candidatesPerSource = params.limit * 2;

    // 1. Récupérer candidats full-text et vectoriels (séquentiel : Prisma ne parallélise pas dans une tx)
    const ft = await searchRepository.searchFullText(tx, {
      query: params.query,
      limit: candidatesPerSource,
      cursor: undefined,
      folderId: params.folderId,
      tagName: params.tagName,
      documentId: params.documentId,
    });

    const vec = await searchRepository.searchVector(tx, {
      embedding: params.embedding,
      limit: candidatesPerSource,
      folderId: params.folderId,
      tagName: params.tagName,
      documentId: params.documentId,
      minSimilarity: params.minSimilarity,
    });

    // 2. Merge via RRF
    interface MergedEntry {
      chunk: ChunkSearchResult | VectorChunkMatch;
      ftRank: number | null;
      vecRank: number | null;
      ftScore: number;
      vecScore: number;
      rrfScore: number;
    }

    const merged = new Map<string, MergedEntry>();

    // Full-text contributes 1/(k + rank)
    ft.results.forEach((r, idx) => {
      const rank = idx + 1;
      merged.set(r.chunkId, {
        chunk: r,
        ftRank: rank,
        vecRank: null,
        ftScore: r.rank,
        vecScore: 0,
        rrfScore: 1 / (rrfK + rank),
      });
    });

    // Vector contributes 1/(k + rank)
    vec.results.forEach((r, idx) => {
      const rank = idx + 1;
      const existing = merged.get(r.chunkId);
      if (existing) {
        existing.vecRank = rank;
        existing.vecScore = r.similarity;
        existing.rrfScore += 1 / (rrfK + rank);
      } else {
        merged.set(r.chunkId, {
          chunk: r,
          ftRank: null,
          vecRank: rank,
          ftScore: 0,
          vecScore: r.similarity,
          rrfScore: 1 / (rrfK + rank),
        });
      }
    });

    // 3. Trier par RRF décroissant et limiter
    const sorted = Array.from(merged.values())
      .sort((a, b) => b.rrfScore - a.rrfScore)
      .slice(0, params.limit);

    const results: HybridChunkResult[] = sorted.map((entry) => {
      const c = entry.chunk;
      // Both types have the same shape on these fields
      return {
        chunkId: c.chunkId,
        chunkIndex: c.chunkIndex,
        content: c.content,
        pageNumber: c.pageNumber,
        startOffset: c.startOffset,
        endOffset: c.endOffset,
        ftRank: entry.ftRank,
        vecRank: entry.vecRank,
        ftScore: entry.ftScore,
        vecScore: entry.vecScore,
        rrfScore: entry.rrfScore,
        document: c.document,
        version: c.version,
      };
    });

    return { results };
  },
};

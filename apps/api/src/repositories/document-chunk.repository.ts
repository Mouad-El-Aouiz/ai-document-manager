import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { TenantTx } from '@aidm/shared';
import type { ChunkWithEmbedding } from '../services/chunking/types.js';

export interface DocumentChunkRepository {
  deleteByVersion(tx: TenantTx, versionId: string): Promise<number>;
  countByVersion(tx: TenantTx, versionId: string): Promise<number>;
  insertMany(
    tx: TenantTx,
    params: {
      documentId: string;
      organizationId: string;
      documentVersionId: string;
      embeddingModel: string;
      chunks: ChunkWithEmbedding[];
    },
  ): Promise<void>;
}

export const documentChunkRepository: DocumentChunkRepository = {
  deleteByVersion: async (tx, versionId) => {
    const result = await tx.documentChunk.deleteMany({
      where: { documentVersionId: versionId },
    });
    return result.count;
  },

  countByVersion: (tx, versionId) =>
    tx.documentChunk.count({ where: { documentVersionId: versionId } }),

  insertMany: async (tx, params) => {
    if (params.chunks.length === 0) return;

    // Prisma ne type pas les colonnes "Unsupported" (vector).
    // On compose des fragments SQL sûrs via Prisma.sql + Prisma.join.
    const rows = params.chunks.map((chunk) => {
      const vectorLiteral = `[${chunk.embedding.join(',')}]`;
      return Prisma.sql`(
        ${randomUUID()},
        ${params.documentId},
        ${params.organizationId},
        ${params.documentVersionId},
        ${chunk.chunkIndex},
        ${chunk.content},
        ${vectorLiteral}::vector,
        ${params.embeddingModel},
        ${chunk.pageNumber ?? null},
        ${chunk.startOffset},
        ${chunk.endOffset}
      )`;
    });

    await tx.$executeRaw`
      INSERT INTO "DocumentChunk" (
        "id",
        "documentId",
        "organizationId",
        "documentVersionId",
        "chunkIndex",
        "content",
        "embedding",
        "embeddingModel",
        "pageNumber",
        "startOffset",
        "endOffset"
      ) VALUES ${Prisma.join(rows)}
    `;
  },
};

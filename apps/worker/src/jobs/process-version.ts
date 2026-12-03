import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { withTenant, type EmbeddingProvider } from '@aidm/shared';
import type { WorkerStorage } from '../infra/storage.js';
import {
  ExtractorRegistry,
  UnsupportedMimeError,
  NoTextLayerError,
  CorruptedFileError,
} from '../services/extractors/index.js';
import { TokenChunker, ChunkingError } from '../services/chunking/index.js';
import type { Env } from '../config/env.js';

export interface ProcessVersionDeps {
  prisma: PrismaClient;
  storage: WorkerStorage;
  embedding: EmbeddingProvider;
  env: Env;
}

export async function processVersion(
  deps: ProcessVersionDeps,
  versionId: string,
  organizationId: string,
): Promise<void> {
  const { prisma, storage, embedding, env } = deps;

  const version = await withTenant(prisma, organizationId, (tx) =>
    tx.documentVersion.findUnique({ where: { id: versionId } }),
  );

  if (!version) throw new Error(`Version ${versionId} not found`);
  if (version.status === 'READY') return;

  // Skip images (OCR hors périmètre)
  if (version.mimeType.startsWith('image/')) {
    return;
  }

  // Statut PROCESSING + Audit
  await withTenant(prisma, organizationId, async (tx) => {
    await tx.documentVersion.update({
      where: { id: versionId },
      data: { status: 'PROCESSING', errorCode: null, errorMessage: null },
    });
    await tx.auditLog.create({
      data: {
        action: 'DOCUMENT_PROCESSING_STARTED',
        entityType: 'DocumentVersion',
        entityId: versionId,
        organizationId,
        userId: version.uploadedById,
        metadata: { versionNumber: version.versionNumber },
      },
    });
  });

  try {
    const buffer = await storage.getObject(version.storageKey);

    const registry = new ExtractorRegistry();
    const extractor = registry.get(version.mimeType);
    const extracted = await extractor.extract(buffer, version.mimeType);

    const chunker = new TokenChunker();
    const chunks = chunker.chunk(extracted.text, {
      maxTokens: env.CHUNK_SIZE_TOKENS,
      overlapTokens: env.CHUNK_OVERLAP_TOKENS,
      maxChunksPerDocument: env.MAX_CHUNKS_PER_DOCUMENT,
    });

    if (chunks.length === 0) throw new NoTextLayerError();

    const embeddings = await embedding.embedBatch(chunks.map((c) => c.content));

    await withTenant(prisma, organizationId, async (tx) => {
      await tx.documentChunk.deleteMany({ where: { documentVersionId: versionId } });

      const rows = chunks.map((c, i) => {
        const vec = embeddings[i];
        if (!vec) throw new Error(`Embedding missing for chunk ${String(i)}`);
        return Prisma.sql`(
          ${randomUUID()}, 
          ${version.documentId}, 
          ${organizationId}, 
          ${versionId},
          ${c.chunkIndex}, 
          ${c.content}, 
          ${`[${vec.join(',')}]`}::vector, 
          ${embedding.modelName},
          ${c.pageNumber ?? null}, 
          ${c.startOffset}, 
          ${c.endOffset}
        )`;
      });

      await tx.$executeRaw`
        INSERT INTO "DocumentChunk" (
          "id", "documentId", "organizationId", "documentVersionId", 
          "chunkIndex", "content", "embedding", "embeddingModel", 
          "pageNumber", "startOffset", "endOffset"
        ) VALUES ${Prisma.join(rows)}
      `;

      await tx.documentVersion.update({
        where: { id: versionId },
        data: { status: 'READY' },
      });

      await tx.auditLog.create({
        data: {
          action: 'DOCUMENT_PROCESSING_COMPLETED',
          entityType: 'DocumentVersion',
          entityId: versionId,
          organizationId,
          userId: version.uploadedById,
          metadata: { chunkCount: chunks.length },
        },
      });
    });

  } catch (error: unknown) {
    let code = 'PROCESSING_ERROR';
    const message = error instanceof Error ? error.message : 'Unknown error';

    if (error instanceof NoTextLayerError) code = 'NO_TEXT_LAYER';
    else if (error instanceof CorruptedFileError) code = 'CORRUPTED_FILE';
    else if (error instanceof UnsupportedMimeError) code = 'UNSUPPORTED_MIME';
    else if (error instanceof ChunkingError) code = error.reason;

    await withTenant(prisma, organizationId, async (tx) => {
      await tx.documentVersion.update({
        where: { id: versionId },
        data: { status: 'FAILED', errorCode: code, errorMessage: message.slice(0, 500) },
      });
      await tx.auditLog.create({
        data: {
          action: 'DOCUMENT_PROCESSING_FAILED',
          entityType: 'DocumentVersion',
          entityId: versionId,
          organizationId,
          userId: version.uploadedById,
          metadata: { errorCode: code, errorMessage: message.slice(0, 500) },
        },
      });
    });
    throw error;
  }
}
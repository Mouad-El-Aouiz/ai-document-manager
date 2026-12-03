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

  // 1. Récupérer la version
  const version = await withTenant(prisma, organizationId, (tx) =>
    tx.documentVersion.findUnique({ where: { id: versionId } }),
  );

  if (!version) throw new Error(`Version ${versionId} not found`);
  if (version.status === 'READY') return; // Idempotence

  // 2. Passer en PROCESSING
  await withTenant(prisma, organizationId, (tx) =>
    tx.documentVersion.update({
      where: { id: versionId },
      data: { status: 'PROCESSING', errorCode: null, errorMessage: null },
    }),
  );

  try {
    // 3. Télécharger le fichier S3 (hors transaction)
    const buffer = await storage.getObject(version.storageKey);

    // 4. Extraction (hors transaction)
    const registry = new ExtractorRegistry();
    const extractor = registry.get(version.mimeType);
    const extracted = await extractor.extract(buffer, version.mimeType);

    // 5. Chunking (hors transaction)
    const chunker = new TokenChunker();
    const chunks = chunker.chunk(extracted.text, {
      maxTokens: env.CHUNK_SIZE_TOKENS,
      overlapTokens: env.CHUNK_OVERLAP_TOKENS,
      maxChunksPerDocument: env.MAX_CHUNKS_PER_DOCUMENT,
    });

    if (chunks.length === 0) throw new NoTextLayerError();

    // 6. Embeddings (hors transaction)
    const embeddings = await embedding.embedBatch(chunks.map((c) => c.content));

    // 7. Insertion en base (transaction courte)
    await withTenant(prisma, organizationId, async (tx) => {
      // Supprimer les anciens chunks (idempotence)
      await tx.documentChunk.deleteMany({ where: { documentVersionId: versionId } });

      // Préparer l'insertion
      const rows = chunks.map((c, i) => {
        const vec = embeddings[i];
        if (!vec) throw new Error(`Embedding missing for chunk ${String(i)}`);
        const vectorLiteral = `[${vec.join(',')}]`;

        return Prisma.sql`(
          ${randomUUID()}, 
          ${version.documentId}, 
          ${organizationId}, 
          ${versionId},
          ${c.chunkIndex}, 
          ${c.content}, 
          ${vectorLiteral}::vector, 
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

      // Mettre à jour le statut à READY
      await tx.documentVersion.update({
        where: { id: versionId },
        data: { status: 'READY' },
      });
    });
  } catch (error: unknown) {
    let code = 'PROCESSING_ERROR';
    const message = error instanceof Error ? error.message : 'Unknown error';

    if (error instanceof NoTextLayerError) code = 'NO_TEXT_LAYER';
    else if (error instanceof CorruptedFileError) code = 'CORRUPTED_FILE';
    else if (error instanceof UnsupportedMimeError) code = 'UNSUPPORTED_MIME';
    else if (error instanceof ChunkingError) code = error.reason;

    // Mettre à jour le statut à FAILED
    await withTenant(prisma, organizationId, (tx) =>
      tx.documentVersion.update({
        where: { id: versionId },
        data: { status: 'FAILED', errorCode: code, errorMessage: message.slice(0, 500) },
      }),
    );

    throw error; // On relance pour que BullMQ gère le retry
  }
}

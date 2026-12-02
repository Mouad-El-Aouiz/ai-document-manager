import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { withTenant } from '@aidm/shared';
import { documentChunkRepository } from '../document-chunk.repository.js';
import { randomUUID } from 'node:crypto';

const appUrl = process.env.DATABASE_URL;
if (!appUrl) throw new Error('DATABASE_URL required');
const appPrisma = new PrismaClient({ datasourceUrl: appUrl });

const adminUrl = process.env.DATABASE_URL_MIGRATE;
if (!adminUrl) throw new Error('DATABASE_URL_MIGRATE required');
const adminPrisma = new PrismaClient({ datasourceUrl: adminUrl });

describe('DocumentChunkRepository', () => {
  let orgId = '';
  let userId = '';
  let documentId = '';
  let versionId = '';

  beforeAll(async () => {
    const org = await adminPrisma.organization.findUniqueOrThrow({ where: { slug: 'acme-corp' } });
    const user = await adminPrisma.user.findUniqueOrThrow({ where: { email: 'alice@acme.com' } });
    orgId = org.id;
    userId = user.id;

    // Crée un document + une version UPLOADED dédiés à ces tests
    const docId = randomUUID();
    const verId = randomUUID();
    await adminPrisma.document.create({
      data: {
        id: docId,
        name: `chunk-repo-test-${docId}.txt`,
        organizationId: orgId,
        uploadedById: userId,
      },
    });
    await adminPrisma.documentVersion.create({
      data: {
        id: verId,
        documentId: docId,
        organizationId: orgId,
        versionNumber: 1,
        storageKey: `org/${orgId}/doc/${docId}/v/${verId}`,
        originalFilename: 'test.txt',
        mimeType: 'text/plain',
        sizeBytes: 100,
        checksumSha256: '',
        status: 'UPLOADED',
        uploadedById: userId,
      },
    });
    documentId = docId;
    versionId = verId;
  });

  afterAll(async () => {
    // Nettoyage cascade : supprimer le document supprime la version et ses chunks
    if (documentId) {
      await adminPrisma.document.deleteMany({ where: { id: documentId } });
    }
    await appPrisma.$disconnect();
    await adminPrisma.$disconnect();
  });

  function makeChunks(
    count: number,
  ): {
    content: string;
    chunkIndex: number;
    startOffset: number;
    endOffset: number;
    embedding: number[];
  }[] {
    return Array.from({ length: count }, (_, i) => ({
      content: `Chunk content ${String(i)}`,
      chunkIndex: i,
      startOffset: i * 100,
      endOffset: i * 100 + 50,
      embedding: Array.from({ length: 768 }, (_, k) => (k + i) / 1000),
    }));
  }

  it('inserts chunks with embeddings and reads them back', async () => {
    const chunks = makeChunks(3);
    await withTenant(appPrisma, orgId, (tx) =>
      documentChunkRepository.insertMany(tx, {
        documentId,
        organizationId: orgId,
        documentVersionId: versionId,
        embeddingModel: 'nomic-embed-text',
        chunks,
      }),
    );

    const count = await withTenant(appPrisma, orgId, (tx) =>
      documentChunkRepository.countByVersion(tx, versionId),
    );
    expect(count).toBe(3);

    // Vérifie que l'embedding est bien stocké et relisible via $queryRaw
    const rows = await withTenant(
      appPrisma,
      orgId,
      (tx) =>
        tx.$queryRaw<{ chunkIndex: number; dim: number }[]>`
        SELECT "chunkIndex", array_length(string_to_array(trim(both '[]' from embedding::text), ','), 1)::int AS dim
        FROM "DocumentChunk"
        WHERE "documentVersionId" = ${versionId}
        ORDER BY "chunkIndex"
      `,
    );
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.dim === 768)).toBe(true);
  });

  it('is idempotent: deleteByVersion + insertMany produces a clean state', async () => {
    await withTenant(appPrisma, orgId, (tx) =>
      documentChunkRepository.deleteByVersion(tx, versionId),
    );
    const afterDelete = await withTenant(appPrisma, orgId, (tx) =>
      documentChunkRepository.countByVersion(tx, versionId),
    );
    expect(afterDelete).toBe(0);

    const chunks = makeChunks(2);
    await withTenant(appPrisma, orgId, (tx) =>
      documentChunkRepository.insertMany(tx, {
        documentId,
        organizationId: orgId,
        documentVersionId: versionId,
        embeddingModel: 'nomic-embed-text',
        chunks,
      }),
    );
    const afterInsert = await withTenant(appPrisma, orgId, (tx) =>
      documentChunkRepository.countByVersion(tx, versionId),
    );
    expect(afterInsert).toBe(2);
  });

  it('enforces unique (documentVersionId, chunkIndex)', async () => {
    await withTenant(appPrisma, orgId, (tx) =>
      documentChunkRepository.deleteByVersion(tx, versionId),
    );

    const dup = makeChunks(2);
    await withTenant(appPrisma, orgId, (tx) =>
      documentChunkRepository.insertMany(tx, {
        documentId,
        organizationId: orgId,
        documentVersionId: versionId,
        embeddingModel: 'nomic-embed-text',
        chunks: dup,
      }),
    );

    const firstChunk = dup[0];
    if (!firstChunk) throw new Error('Expected at least one chunk');

    await expect(
      withTenant(appPrisma, orgId, (tx) =>
        documentChunkRepository.insertMany(tx, {
          documentId,
          organizationId: orgId,
          documentVersionId: versionId,
          embeddingModel: 'nomic-embed-text',
          chunks: [firstChunk],
        }),
      ),
    ).rejects.toThrow(/Unique constraint/i);
  });

  it('cascades delete when the version is deleted (DB-level FK)', async () => {
    // Crée une 2e version + chunks
    const v2Id = randomUUID();
    await adminPrisma.documentVersion.create({
      data: {
        id: v2Id,
        documentId,
        organizationId: orgId,
        versionNumber: 2,
        storageKey: `org/${orgId}/doc/${documentId}/v/${v2Id}`,
        originalFilename: 'v2.txt',
        mimeType: 'text/plain',
        sizeBytes: 100,
        checksumSha256: '',
        status: 'UPLOADED',
        uploadedById: userId,
      },
    });
    await withTenant(appPrisma, orgId, (tx) =>
      documentChunkRepository.insertMany(tx, {
        documentId,
        organizationId: orgId,
        documentVersionId: v2Id,
        embeddingModel: 'nomic-embed-text',
        chunks: makeChunks(2),
      }),
    );

    // Vérifie qu'il y a bien 2 chunks avant suppression
    const before = await adminPrisma.documentChunk.count({
      where: { documentVersionId: v2Id },
    });
    expect(before).toBe(2);

    // Supprime la version en SQL brut : PostgreSQL applique ON DELETE CASCADE
    await adminPrisma.$executeRaw`DELETE FROM "DocumentVersion" WHERE id = ${v2Id}`;

    // Les chunks doivent avoir disparu (cascade côté DB)
    const orphans = await adminPrisma.documentChunk.count({
      where: { documentVersionId: v2Id },
    });
    expect(orphans).toBe(0);
  });
});

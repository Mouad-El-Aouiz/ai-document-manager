import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomUUID, createHash } from 'node:crypto';
import { FakeEmbeddingProvider } from '@aidm/shared';
import { processVersion } from '../process-version.js';
import { FakeStorageProvider } from '../../infra/storage.fake.js';
import { loadEnv } from '../../config/env.js';

const adminUrl = process.env.DATABASE_URL_MIGRATE;
if (!adminUrl) throw new Error('DATABASE_URL_MIGRATE required');
const adminPrisma = new PrismaClient({ datasourceUrl: adminUrl });

const env = loadEnv();

describe('AI Pipeline (full lifecycle)', () => {
  let orgId = '';
  let userId = '';
  const createdDocIds: string[] = [];

  beforeAll(async () => {
    const org = await adminPrisma.organization.findUniqueOrThrow({
      where: { slug: 'acme-corp' },
    });
    const user = await adminPrisma.user.findUniqueOrThrow({
      where: { email: 'alice@acme.com' },
    });
    orgId = org.id;
    userId = user.id;
  });

  afterAll(async () => {
    if (createdDocIds.length > 0) {
      await adminPrisma.document.deleteMany({ where: { id: { in: createdDocIds } } });
    }
    await adminPrisma.$disconnect();
  });

  async function createDocWithVersion(params: {
    filename: string;
    mimeType: string;
    content: string;
  }): Promise<{ documentId: string; versionId: string }> {
    const documentId = randomUUID();
    const versionId = randomUUID();

    await adminPrisma.document.create({
      data: {
        id: documentId,
        name: params.filename,
        organizationId: orgId,
        uploadedById: userId,
      },
    });
    await adminPrisma.documentVersion.create({
      data: {
        id: versionId,
        documentId,
        organizationId: orgId,
        versionNumber: 1,
        storageKey: `test/${documentId}/${versionId}`,
        originalFilename: params.filename,
        mimeType: params.mimeType,
        sizeBytes: params.content.length,
        checksumSha256: createHash('sha256').update(params.content).digest('base64'),
        status: 'UPLOADED',
        uploadedById: userId,
      },
    });
    createdDocIds.push(documentId);
    return { documentId, versionId };
  }

  it('processes a TXT document end-to-end and produces chunks with embeddings', async () => {
    const content = 'The quick brown fox jumps over the lazy dog. '.repeat(50);
    const { documentId, versionId } = await createDocWithVersion({
      filename: 'e2e.txt',
      mimeType: 'text/plain',
      content,
    });

    const storage = new FakeStorageProvider();
    storage._set(`test/${documentId}/${versionId}`, content, 'text/plain');
    const embedding = new FakeEmbeddingProvider(768);

    // Le processVersion a la signature (deps, versionId, orgId)
    await processVersion(
      { prisma: adminPrisma, storage, embedding, env },
      versionId,
      orgId,
    );

    const version = await adminPrisma.documentVersion.findUniqueOrThrow({
      where: { id: versionId },
    });
    expect(version.status).toBe('READY');
    expect(version.errorCode).toBeNull();

    const chunks = await adminPrisma.documentChunk.findMany({
      where: { documentVersionId: versionId },
      orderBy: { chunkIndex: 'asc' },
    });
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((c) => c.embeddingModel === 'fake-embedding-model')).toBe(true);

    const dims = await adminPrisma.$queryRaw<{ dim: number }[]>`
      SELECT array_length(string_to_array(trim(both '[]' from embedding::text), ','), 1)::int AS dim
      FROM "DocumentChunk"
      WHERE "documentVersionId" = ${versionId}
    `;
    expect(dims.every((d) => d.dim === 768)).toBe(true);
  });

  it('marks version as FAILED for corrupted PDF', async () => {
    const { documentId, versionId } = await createDocWithVersion({
      filename: 'corrupt.pdf',
      mimeType: 'application/pdf',
      content: 'this is not a pdf',
    });

    const storage = new FakeStorageProvider();
    storage._set(`test/${documentId}/${versionId}`, 'this is not a pdf', 'application/pdf');
    const embedding = new FakeEmbeddingProvider(768);

    await expect(
      processVersion({ prisma: adminPrisma, storage, embedding, env }, versionId, orgId),
    ).rejects.toThrow();

    const version = await adminPrisma.documentVersion.findUniqueOrThrow({
      where: { id: versionId },
    });
    expect(version.status).toBe('FAILED');
    expect(version.errorCode).toBe('CORRUPTED_FILE');
  });

  it('marks version as FAILED for empty text (no text layer)', async () => {
    const { documentId, versionId } = await createDocWithVersion({
      filename: 'empty.txt',
      mimeType: 'text/plain',
      content: '   \n\n   ',
    });

    const storage = new FakeStorageProvider();
    storage._set(`test/${documentId}/${versionId}`, '   \n\n   ', 'text/plain');
    const embedding = new FakeEmbeddingProvider(768);

    await expect(
      processVersion({ prisma: adminPrisma, storage, embedding, env }, versionId, orgId),
    ).rejects.toThrow();

    const version = await adminPrisma.documentVersion.findUniqueOrThrow({
      where: { id: versionId },
    });
    expect(version.status).toBe('FAILED');
    expect(version.errorCode).toBe('NO_TEXT_LAYER');
  });

  it('skips images without failing', async () => {
    const { documentId, versionId } = await createDocWithVersion({
      filename: 'photo.png',
      mimeType: 'image/png',
      content: 'fake png',
    });

    const storage = new FakeStorageProvider();
    storage._set(`test/${documentId}/${versionId}`, 'fake png', 'image/png');
    const embedding = new FakeEmbeddingProvider(768);

    await processVersion({ prisma: adminPrisma, storage, embedding, env }, versionId, orgId);

    const version = await adminPrisma.documentVersion.findUniqueOrThrow({
      where: { id: versionId },
    });
    expect(version.status).toBe('UPLOADED');
  });

  it('is idempotent: reprocessing produces the same number of chunks', async () => {
    const content = 'Idempotence test content. '.repeat(30);
    const { documentId, versionId } = await createDocWithVersion({
      filename: 'idem.txt',
      mimeType: 'text/plain',
      content,
    });

    const storage = new FakeStorageProvider();
    storage._set(`test/${documentId}/${versionId}`, content, 'text/plain');
    const embedding = new FakeEmbeddingProvider(768);

    await processVersion({ prisma: adminPrisma, storage, embedding, env }, versionId, orgId);
    const firstCount = await adminPrisma.documentChunk.count({
      where: { documentVersionId: versionId },
    });

    await adminPrisma.documentVersion.update({
      where: { id: versionId },
      data: { status: 'UPLOADED' },
    });
    await processVersion({ prisma: adminPrisma, storage, embedding, env }, versionId, orgId);
    const secondCount = await adminPrisma.documentChunk.count({
      where: { documentVersionId: versionId },
    });

    expect(secondCount).toBe(firstCount);
  });
});
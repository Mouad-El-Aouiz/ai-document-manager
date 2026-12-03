import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { processVersion } from '../process-version.js';
import { FakeEmbeddingProvider } from '@aidm/shared';
import { FakeStorageProvider } from '../../infra/storage.fake.js';
import { loadEnv } from '../../config/env.js';

const adminUrl = process.env.DATABASE_URL_MIGRATE;
if (!adminUrl) throw new Error('DATABASE_URL_MIGRATE required');
const adminPrisma = new PrismaClient({ datasourceUrl: adminUrl });

describe('processVersion (E2E)', () => {
  let orgId = '';
  let userId = '';
  let documentId = '';
  let versionId = '';
  let storage: FakeStorageProvider;

  const env = loadEnv();

  beforeAll(async () => {
    const org = await adminPrisma.organization.findUniqueOrThrow({ where: { slug: 'acme-corp' } });
    const user = await adminPrisma.user.findUniqueOrThrow({ where: { email: 'alice@acme.com' } });
    orgId = org.id;
    userId = user.id;

    documentId = randomUUID();
    versionId = randomUUID();

    await adminPrisma.document.create({
      data: { id: documentId, name: 'test.txt', organizationId: orgId, uploadedById: userId },
    });
    await adminPrisma.documentVersion.create({
      data: {
        id: versionId,
        documentId,
        organizationId: orgId,
        versionNumber: 1,
        storageKey: `test/${documentId}/${versionId}`,
        originalFilename: 'test.txt',
        mimeType: 'text/plain',
        sizeBytes: 100,
        checksumSha256: '',
        status: 'UPLOADED',
        uploadedById: userId,
      },
    });

    storage = new FakeStorageProvider();
    storage._set(`test/${documentId}/${versionId}`, 'Hello, this is a test.');
  });

  afterAll(async () => {
    await adminPrisma.document.deleteMany({ where: { id: documentId } });
    await adminPrisma.$disconnect();
  });

  it('should process a TXT document and set it to READY', async () => {
    const embedding = new FakeEmbeddingProvider(768);

    await processVersion({ prisma: adminPrisma, storage, embedding, env }, versionId, orgId);

    const version = await adminPrisma.documentVersion.findUniqueOrThrow({
      where: { id: versionId },
    });
    expect(version.status).toBe('READY');

    const chunks = await adminPrisma.documentChunk.findMany({
      where: { documentVersionId: versionId },
    });
    expect(chunks.length).toBeGreaterThan(0);
  });
});

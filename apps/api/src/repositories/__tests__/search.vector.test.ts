import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { withTenant, FakeEmbeddingProvider } from '@aidm/shared';
import { searchRepository } from '../search.repository.js';
import { SearchService } from '../../services/search.service.js';

const appUrl = process.env.DATABASE_URL;
if (!appUrl) throw new Error('DATABASE_URL required');
const appPrisma = new PrismaClient({ datasourceUrl: appUrl });

const adminUrl = process.env.DATABASE_URL_MIGRATE;
if (!adminUrl) throw new Error('DATABASE_URL_MIGRATE required');
const adminPrisma = new PrismaClient({ datasourceUrl: adminUrl });

describe('SearchRepository (vector)', () => {
  let orgId = '';
  let userId = '';
  let docId = '';
  let versionId = '';
  const embedding = new FakeEmbeddingProvider(768);

  const sampleChunks = [
    'The quick brown fox jumps over the lazy dog',
    'A lazy dog sleeping in the sun',
    'A cat watching birds from the window',
  ];

  beforeAll(async () => {
    const org = await adminPrisma.organization.findUniqueOrThrow({ where: { slug: 'acme-corp' } });
    const user = await adminPrisma.user.findUniqueOrThrow({ where: { email: 'alice@acme.com' } });
    orgId = org.id;
    userId = user.id;

    docId = randomUUID();
    versionId = randomUUID();

    await adminPrisma.document.create({
      data: {
        id: docId,
        name: 'vector-search-test.txt',
        organizationId: orgId,
        uploadedById: userId,
      },
    });
    await adminPrisma.documentVersion.create({
      data: {
        id: versionId,
        documentId: docId,
        organizationId: orgId,
        versionNumber: 1,
        storageKey: `test/${docId}/${versionId}`,
        originalFilename: 'test.txt',
        mimeType: 'text/plain',
        sizeBytes: 100,
        checksumSha256: '',
        status: 'READY',
        uploadedById: userId,
      },
    });
    await adminPrisma.document.update({
      where: { id: docId },
      data: { currentVersionId: versionId },
    });

    // Insert 3 chunks with deterministic embeddings
    for (let i = 0; i < sampleChunks.length; i++) {
      const content = sampleChunks[i];
      if (!content) continue;
      const vec = await embedding.embedOne(content);
      const vectorLiteral = `[${vec.join(',')}]`;
      await adminPrisma.$executeRaw`
        INSERT INTO "DocumentChunk" (
          "id", "documentId", "organizationId", "documentVersionId",
          "chunkIndex", "content", "embedding", "embeddingModel",
          "pageNumber", "startOffset", "endOffset"
        ) VALUES (
          ${randomUUID()}, ${docId}, ${orgId}, ${versionId},
          ${i}, ${content}, ${vectorLiteral}::vector, ${'fake-embedding-model'},
          ${null}, ${i * 50}, ${i * 50 + content.length}
        )
      `;
    }
  });

  afterAll(async () => {
    if (docId) {
      await adminPrisma.document.deleteMany({ where: { id: docId } });
    }
    await appPrisma.$disconnect();
    await adminPrisma.$disconnect();
  });

  it('returns the most similar chunk for an identical query', async () => {
    const query = await embedding.embedOne('The quick brown fox jumps over the lazy dog');
    const result = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchVector(tx, { embedding: query, limit: 3 }),
    );

    expect(result.results).toHaveLength(3);
    expect(result.results[0]?.content).toBe('The quick brown fox jumps over the lazy dog');
    expect(result.results[0]?.similarity).toBeCloseTo(1.0, 3);
  });

  it('orders by similarity (descending)', async () => {
    const query = await embedding.embedOne('The quick brown fox jumps over the lazy dog');
    const result = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchVector(tx, { embedding: query, limit: 3 }),
    );

    const sims = result.results.map((r) => r.similarity);
    for (let i = 1; i < sims.length; i++) {
      const current = sims[i];
      const previous = sims[i - 1];
      if (current === undefined || previous === undefined) continue;
      expect(current).toBeLessThanOrEqual(previous);
    }
  });

  it('applies minSimilarity threshold', async () => {
    const query = await embedding.embedOne('The quick brown fox jumps over the lazy dog');
    const result = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchVector(tx, {
        embedding: query,
        limit: 10,
        minSimilarity: 0.99,
      }),
    );

    // Only the identical chunk should pass 0.99 threshold
    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.content).toBe('The quick brown fox jumps over the lazy dog');
  });

  it('respects documentId filter', async () => {
    const query = await embedding.embedOne('test');
    const result = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchVector(tx, {
        embedding: query,
        limit: 10,
        documentId: docId,
      }),
    );

    expect(result.results.every((r) => r.document.id === docId)).toBe(true);
  });

  it('returns empty when documentId does not match', async () => {
    const query = await embedding.embedOne('test');
    const result = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchVector(tx, {
        embedding: query,
        limit: 10,
        documentId: randomUUID(), // inexistant
      }),
    );

    expect(result.results).toHaveLength(0);
  });

  it('respects RLS isolation', async () => {
    const betaOrg = await adminPrisma.organization.findUniqueOrThrow({
      where: { slug: 'beta-corp' },
    });
    const query = await embedding.embedOne('The quick brown fox');
    const result = await withTenant(appPrisma, betaOrg.id, (tx) =>
      searchRepository.searchVector(tx, { embedding: query, limit: 10 }),
    );

    expect(result.results).toHaveLength(0);
  });
});

describe('SearchService.searchVector', () => {
  let orgId = '';
  const service = new SearchService(new FakeEmbeddingProvider(768));

  beforeAll(async () => {
    const org = await adminPrisma.organization.findUniqueOrThrow({ where: { slug: 'acme-corp' } });
    orgId = org.id;
  });

  it('embeds the query and delegates to the repository', async () => {
    const result = await withTenant(appPrisma, orgId, (tx) =>
      service.searchVector(tx, { query: 'The quick brown fox', limit: 3 }),
    );

    expect(result.results.length).toBeGreaterThan(0);
    expect(result.results[0]?.similarity).toBeGreaterThan(0);
  });

  it('rejects queries shorter than 2 characters', async () => {
    await expect(
      withTenant(appPrisma, orgId, (tx) => service.searchVector(tx, { query: 'a' })),
    ).rejects.toThrow(/at least 2 characters/);
  });
});

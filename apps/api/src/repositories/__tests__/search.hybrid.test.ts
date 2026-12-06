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

describe('SearchRepository (hybrid RRF)', () => {
  let orgId = '';
  let userId = '';
  let docId = '';
  let versionId = '';
  const embedding = new FakeEmbeddingProvider(768);

  // Chunks designed so that:
  // - chunk A matches "chien" strongly in full-text AND is close in vector
  // - chunk B matches "chien" loosely in full-text only
  // - chunk C matches "chat" only in vector
  const chunks = [
    'Le chien aboie dans le jardin et le chien mange sa nourriture.', // A: "chien" x2
    'Un animal domestique peut être un chien ou un félin.', // B: "chien" x1
    'Le chat dort sur le canapé toute la journée.', // C: "chat" (feline concept)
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
        name: 'hybrid-test.txt',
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

    for (let i = 0; i < chunks.length; i++) {
      const content = chunks[i];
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
          ${null}, ${i * 100}, ${i * 100 + content.length}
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

  it('combines full-text and vector results', async () => {
    const queryEmbedding = await embedding.embedOne('chien');
    const result = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchHybrid(tx, {
        query: 'chien',
        embedding: queryEmbedding,
        limit: 10,
      }),
    );

    expect(result.results.length).toBeGreaterThan(0);
    // At least one result must appear in full-text AND vector
    const bothSources = result.results.filter((r) => r.ftRank !== null && r.vecRank !== null);
    expect(bothSources.length).toBeGreaterThan(0);
  });

  it('orders by RRF score (descending)', async () => {
    const queryEmbedding = await embedding.embedOne('chien');
    const result = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchHybrid(tx, {
        query: 'chien',
        embedding: queryEmbedding,
        limit: 10,
      }),
    );

    const scores = result.results.map((r) => r.rrfScore);
    for (let i = 1; i < scores.length; i++) {
      const current = scores[i];
      const previous = scores[i - 1];
      if (current === undefined || previous === undefined) continue;
      expect(current).toBeLessThanOrEqual(previous);
    }
  });

  it('boosts chunks that match in both sources', async () => {
    const queryEmbedding = await embedding.embedOne('chien');
    const result = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchHybrid(tx, {
        query: 'chien',
        embedding: queryEmbedding,
        limit: 10,
      }),
    );

    const both = result.results.find((r) => r.ftRank !== null && r.vecRank !== null);
    const onlyFt = result.results.find((r) => r.ftRank !== null && r.vecRank === null);
    const onlyVec = result.results.find((r) => r.ftRank === null && r.vecRank !== null);

    if (both && onlyFt) {
      expect(both.rrfScore).toBeGreaterThan(onlyFt.rrfScore);
    }
    if (both && onlyVec) {
      expect(both.rrfScore).toBeGreaterThan(onlyVec.rrfScore);
    }
  });

  it('respects documentId filter', async () => {
    const queryEmbedding = await embedding.embedOne('chien');
    const result = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchHybrid(tx, {
        query: 'chien',
        embedding: queryEmbedding,
        limit: 10,
        documentId: docId,
      }),
    );

    expect(result.results.every((r) => r.document.id === docId)).toBe(true);
  });

  it('respects RLS isolation', async () => {
    const betaOrg = await adminPrisma.organization.findUniqueOrThrow({
      where: { slug: 'beta-corp' },
    });
    const queryEmbedding = await embedding.embedOne('chien');
    const result = await withTenant(appPrisma, betaOrg.id, (tx) =>
      searchRepository.searchHybrid(tx, {
        query: 'chien',
        embedding: queryEmbedding,
        limit: 10,
      }),
    );

    expect(result.results).toHaveLength(0);
  });

  it('uses custom rrfK if provided', async () => {
    const queryEmbedding = await embedding.embedOne('chien');
    const defaultK = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchHybrid(tx, {
        query: 'chien',
        embedding: queryEmbedding,
        limit: 3,
      }),
    );
    const customK = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchHybrid(tx, {
        query: 'chien',
        embedding: queryEmbedding,
        limit: 3,
        rrfK: 1,
      }),
    );

    // With k=1, scores are much higher (1/2 vs 1/61)
    const defaultTop = defaultK.results[0]?.rrfScore ?? 0;
    const customTop = customK.results[0]?.rrfScore ?? 0;
    expect(customTop).toBeGreaterThan(defaultTop);
  });
});

describe('SearchService.searchHybrid', () => {
  let orgId = '';
  const service = new SearchService(new FakeEmbeddingProvider(768));

  beforeAll(async () => {
    const org = await adminPrisma.organization.findUniqueOrThrow({ where: { slug: 'acme-corp' } });
    orgId = org.id;
  });

  it('embeds the query and delegates to the repository', async () => {
    const result = await withTenant(appPrisma, orgId, (tx) =>
      service.searchHybrid(tx, { query: 'chien', limit: 5 }),
    );

    expect(result.results.length).toBeGreaterThan(0);
    expect(result.results[0]?.rrfScore).toBeGreaterThan(0);
  });

  it('rejects queries shorter than 2 characters', async () => {
    await expect(
      withTenant(appPrisma, orgId, (tx) => service.searchHybrid(tx, { query: 'a' })),
    ).rejects.toThrow(/at least 2 characters/);
  });
});

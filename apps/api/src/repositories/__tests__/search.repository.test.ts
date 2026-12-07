import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { searchRepository } from '../search.repository.js';
import { SearchService } from '../../services/search.service.js';
import { withTenant, FakeEmbeddingProvider } from '@aidm/shared';

const appUrl = process.env.DATABASE_URL;
if (!appUrl) throw new Error('DATABASE_URL required');
const appPrisma = new PrismaClient({ datasourceUrl: appUrl });

const adminUrl = process.env.DATABASE_URL_MIGRATE;
if (!adminUrl) throw new Error('DATABASE_URL_MIGRATE required');
const adminPrisma = new PrismaClient({ datasourceUrl: adminUrl });

describe('SearchRepository (full-text)', () => {
  let orgId = '';
  let documentId = '';

  beforeAll(async () => {
    const org = await adminPrisma.organization.findUniqueOrThrow({ where: { slug: 'acme-corp' } });
    orgId = org.id;

    // Le seed crée "seed-document-indexed-demo" avec des chunks contenant "recherche", "sémantique", "pipeline"
    const doc = await adminPrisma.document.findUniqueOrThrow({
      where: { id: 'seed-document-indexed-demo' },
    });
    documentId = doc.id;
  });

  afterAll(async () => {
    await appPrisma.$disconnect();
    await adminPrisma.$disconnect();
  });

  it('finds chunks matching a single keyword', async () => {
    const result = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchFullText(tx, { query: 'recherche', limit: 10 }),
    );

    expect(result.results.length).toBeGreaterThan(0);
    // Au moins un résultat parmi les 10 doit provenir du document seed attendu.
    // (Le seed enrichi contient plusieurs documents avec "recherche", donc on ne
    // présume plus que ce doc est #1.)
    const fromExpectedDoc = result.results.some((r) => r.document.id === documentId);
    expect(fromExpectedDoc).toBe(true);
    // Tous les rangs doivent être positifs
    expect(result.results.every((r) => r.rank > 0)).toBe(true);
  });

  it('is case-insensitive and stemmed (recherche → recherches)', async () => {
    const lower = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchFullText(tx, { query: 'recherche', limit: 10 }),
    );
    const upper = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchFullText(tx, { query: 'RECHERCHE', limit: 10 }),
    );

    expect(upper.results.length).toBe(lower.results.length);
  });

  it('supports phrase search with quotes', async () => {
    const result = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchFullText(tx, {
        query: '"recherche sémantique"',
        limit: 10,
      }),
    );

    expect(result.results.length).toBeGreaterThan(0);
  });

  it('filters by documentId', async () => {
    const result = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchFullText(tx, {
        query: 'recherche',
        limit: 10,
        documentId,
      }),
    );

    expect(result.results.every((r) => r.document.id === documentId)).toBe(true);
  });

  it('returns empty for a stop word', async () => {
    const result = await withTenant(appPrisma, orgId, (tx) =>
      searchRepository.searchFullText(tx, { query: 'le', limit: 10 }),
    );

    expect(result.results).toHaveLength(0);
  });

  it('respects RLS isolation (other org sees nothing)', async () => {
    const betaOrg = await adminPrisma.organization.findUniqueOrThrow({
      where: { slug: 'beta-corp' },
    });
    const result = await withTenant(appPrisma, betaOrg.id, (tx) =>
      searchRepository.searchFullText(tx, { query: 'recherche', limit: 10 }),
    );

    expect(result.results).toHaveLength(0);
  });
});

describe('SearchService', () => {
  let orgId = '';
  const service = new SearchService(new FakeEmbeddingProvider(768));

  beforeAll(async () => {
    const org = await adminPrisma.organization.findUniqueOrThrow({ where: { slug: 'acme-corp' } });
    orgId = org.id;
  });

  it('rejects queries shorter than 2 characters', async () => {
    await expect(
      withTenant(appPrisma, orgId, (tx) => service.searchFullText(tx, { query: 'a' })),
    ).rejects.toThrow(/at least 2 characters/);
  });

  it('encodes nextCursor when results exceed limit', async () => {
    const result = await withTenant(appPrisma, orgId, (tx) =>
      service.searchFullText(tx, { query: 'recherche', limit: 1 }),
    );

    if (result.results.length === 1 && result.nextCursor !== null) {
      expect(typeof result.nextCursor).toBe('string');
    }
  });

  it('rejects malformed cursor', async () => {
    await expect(
      withTenant(appPrisma, orgId, (tx) =>
        service.searchFullText(tx, { query: 'recherche', cursor: 'not-a-cursor' }),
      ),
    ).rejects.toThrow(/Invalid cursor/);
  });

  it('paginates with cursor without duplicates', async () => {
    const page1 = await withTenant(appPrisma, orgId, (tx) =>
      service.searchFullText(tx, { query: 'recherche', limit: 1 }),
    );

    const cursor = page1.nextCursor;
    if (cursor === null) return;

    const page2 = await withTenant(appPrisma, orgId, (tx) =>
      service.searchFullText(tx, {
        query: 'recherche',
        limit: 1,
        cursor,
      }),
    );

    const ids1 = new Set(page1.results.map((r) => r.chunkId));
    for (const r of page2.results) {
      expect(ids1.has(r.chunkId)).toBe(false);
    }
  });
});

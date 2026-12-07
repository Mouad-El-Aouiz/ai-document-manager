import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { FakeEmbeddingProvider } from '@aidm/shared';
import { createApp } from '../app.js';
import { parseEnv } from '../config/env.js';
import { createLogger } from '../infra/logger.js';
import { createPrismaClient } from '../infra/prisma.js';
import { createRedisClient } from '../infra/redis.js';

interface SearchItem {
    chunkId: string;
    content: string;
    snippet: string;
    hasHighlight: boolean;
    snippetStartOffset: number;
    snippetEndOffset: number;
    document: { id: string; name: string; folderId: string | null };
    version: { id: string; versionNumber: number };
    rank?: number;
    similarity?: number;
    rrfScore?: number;
    ftRank?: number | null;
    vecRank?: number | null;
}

interface SearchResponse {
    mode: 'fulltext' | 'vector' | 'hybrid';
    results: SearchItem[];
    nextCursor?: string | null;
}

describe('GET /api/v1/search (full E2E)', () => {
    const env = parseEnv({
        NODE_ENV: 'test',
        DATABASE_URL: process.env.DATABASE_URL,
        DATABASE_URL_MIGRATE: process.env.DATABASE_URL_MIGRATE,
        REDIS_URL: process.env.REDIS_URL,
        JWT_ACCESS_SECRET: 'a'.repeat(32),
        JWT_REFRESH_SECRET: 'b'.repeat(32),
        CORS_ORIGINS: 'http://localhost:3000',
        ALLOWED_MIME_TYPES: 'text/plain',
        S3_ENDPOINT: process.env.S3_ENDPOINT,
        S3_PUBLIC_ENDPOINT: process.env.S3_PUBLIC_ENDPOINT,
        S3_ACCESS_KEY: process.env.S3_ACCESS_KEY,
        S3_SECRET_KEY: process.env.S3_SECRET_KEY,
        S3_BUCKET: process.env.S3_BUCKET,
    });

    const logger = createLogger(env);
    logger.level = 'silent';
    const prisma = createPrismaClient();
    const redis = createRedisClient(env.REDIS_URL);

    const adminUrl = process.env.DATABASE_URL_MIGRATE;
    if (!adminUrl) throw new Error('DATABASE_URL_MIGRATE required');
    const adminPrisma = new PrismaClient({ datasourceUrl: adminUrl });

    const app = createApp({ env, logger, prisma, redis });
    const embedding = new FakeEmbeddingProvider(768);

    let aliceToken = '';
    let charlieToken = '';
    let acmeOrgId = '';
    let betaOrgId = '';

    // Dataset isolé pour ces tests
    const testIds = {
        acmeDocId: '',
        acmeVersionId: '',
        acmeFolderId: '',
        acmeTagId: '',
        betaDocId: '',
        betaVersionId: '',
    };

    async function insertChunk(params: {
        documentId: string;
        versionId: string;
        orgId: string;
        chunkIndex: number;
        content: string;
    }): Promise<void> {
        const vec = await embedding.embedOne(params.content);
        const vectorLiteral = `[${vec.join(',')}]`;
        await adminPrisma.$executeRaw`
      INSERT INTO "DocumentChunk" (
        "id", "documentId", "organizationId", "documentVersionId",
        "chunkIndex", "content", "embedding", "embeddingModel",
        "pageNumber", "startOffset", "endOffset"
      ) VALUES (
        ${randomUUID()},
        ${params.documentId},
        ${params.orgId},
        ${params.versionId},
        ${params.chunkIndex},
        ${params.content},
        ${vectorLiteral}::vector,
        ${'fake-embedding-model'},
        ${null},
        ${0},
        ${params.content.length}
      )
    `;
    }

    beforeAll(async () => {
        const alice = await adminPrisma.user.findUniqueOrThrow({ where: { email: 'alice@acme.com' } });
        const charlie = await adminPrisma.user.findUniqueOrThrow({
            where: { email: 'charlie@beta.com' },
        });
        acmeOrgId = alice.organizationId;
        betaOrgId = charlie.organizationId;

        // Login
        const aliceLogin = await request(app)
            .post('/api/v1/auth/login')
            .send({ email: 'alice@acme.com', password: 'alice' });
        aliceToken = (aliceLogin.body as { accessToken: string }).accessToken;

        const charlieLogin = await request(app)
            .post('/api/v1/auth/login')
            .send({ email: 'charlie@beta.com', password: 'charlie' });
        charlieToken = (charlieLogin.body as { accessToken: string }).accessToken;

        // ─── Dataset Acme ───
        testIds.acmeFolderId = randomUUID();
        await adminPrisma.folder.create({
            data: {
                id: testIds.acmeFolderId,
                name: `search-e2e-folder-${testIds.acmeFolderId.slice(0, 8)}`,
                organizationId: acmeOrgId,
                createdById: alice.id,
            },
        });

        testIds.acmeTagId = randomUUID();
        await adminPrisma.tag.create({
            data: {
                id: testIds.acmeTagId,
                organizationId: acmeOrgId,
                name: `search-e2e-tag-${testIds.acmeTagId.slice(0, 8)}`,
            },
        });

        testIds.acmeDocId = randomUUID();
        testIds.acmeVersionId = randomUUID();
        await adminPrisma.document.create({
            data: {
                id: testIds.acmeDocId,
                name: 'search-e2e-animaux.txt',
                organizationId: acmeOrgId,
                uploadedById: alice.id,
                folderId: testIds.acmeFolderId,
            },
        });
        await adminPrisma.documentVersion.create({
            data: {
                id: testIds.acmeVersionId,
                documentId: testIds.acmeDocId,
                organizationId: acmeOrgId,
                versionNumber: 1,
                storageKey: `test/${testIds.acmeDocId}/${testIds.acmeVersionId}`,
                originalFilename: 'animaux.txt',
                mimeType: 'text/plain',
                sizeBytes: 500,
                checksumSha256: '',
                status: 'READY',
                uploadedById: alice.id,
            },
        });
        await adminPrisma.document.update({
            where: { id: testIds.acmeDocId },
            data: { currentVersionId: testIds.acmeVersionId },
        });
        await adminPrisma.documentTag.create({
            data: { documentId: testIds.acmeDocId, tagId: testIds.acmeTagId },
        });

        // 3 chunks avec mots-clés distincts
        await insertChunk({
            documentId: testIds.acmeDocId,
            versionId: testIds.acmeVersionId,
            orgId: acmeOrgId,
            chunkIndex: 0,
            content: 'Le chien aboie fort dans le jardin. Le chien mange sa nourriture.',
        });
        await insertChunk({
            documentId: testIds.acmeDocId,
            versionId: testIds.acmeVersionId,
            orgId: acmeOrgId,
            chunkIndex: 1,
            content: 'Le chat dort sur le canapé toute la journée, un animal paisible.',
        });
        await insertChunk({
            documentId: testIds.acmeDocId,
            versionId: testIds.acmeVersionId,
            orgId: acmeOrgId,
            chunkIndex: 2,
            content: 'Les oiseaux chantent au lever du soleil dans la forêt.',
        });

        // ─── Dataset Beta (pour test isolation) ───
        testIds.betaDocId = randomUUID();
        testIds.betaVersionId = randomUUID();
        await adminPrisma.document.create({
            data: {
                id: testIds.betaDocId,
                name: 'beta-animaux.txt',
                organizationId: betaOrgId,
                uploadedById: charlie.id,
            },
        });
        await adminPrisma.documentVersion.create({
            data: {
                id: testIds.betaVersionId,
                documentId: testIds.betaDocId,
                organizationId: betaOrgId,
                versionNumber: 1,
                storageKey: `test/${testIds.betaDocId}/${testIds.betaVersionId}`,
                originalFilename: 'beta.txt',
                mimeType: 'text/plain',
                sizeBytes: 100,
                checksumSha256: '',
                status: 'READY',
                uploadedById: charlie.id,
            },
        });
        await adminPrisma.document.update({
            where: { id: testIds.betaDocId },
            data: { currentVersionId: testIds.betaVersionId },
        });
        await insertChunk({
            documentId: testIds.betaDocId,
            versionId: testIds.betaVersionId,
            orgId: betaOrgId,
            chunkIndex: 0,
            content: 'Le chien de Charlie est très grand.',
        });
    });

    afterAll(async () => {
        // Cleanup ordonné (évite les FK)
        if (testIds.acmeDocId)
            await adminPrisma.document.deleteMany({ where: { id: testIds.acmeDocId } });
        if (testIds.betaDocId)
            await adminPrisma.document.deleteMany({ where: { id: testIds.betaDocId } });
        if (testIds.acmeFolderId)
            await adminPrisma.folder.deleteMany({ where: { id: testIds.acmeFolderId } });
        if (testIds.acmeTagId) await adminPrisma.tag.deleteMany({ where: { id: testIds.acmeTagId } });
        await prisma.$disconnect();
        await adminPrisma.$disconnect();
        await redis.quit();
    });

    it('401 sans token', async () => {
        const res = await request(app).get('/api/v1/search?q=chien');
        expect(res.status).toBe(401);
    });

    it('400 si query < 2 chars', async () => {
        const res = await request(app)
            .get('/api/v1/search?q=a')
            .set('Authorization', `Bearer ${aliceToken}`);
        expect(res.status).toBe(400);
    });

    it('400 si mode invalide', async () => {
        const res = await request(app)
            .get('/api/v1/search?q=chien&mode=invalid')
            .set('Authorization', `Bearer ${aliceToken}`);
        expect(res.status).toBe(400);
    });

    it('fulltext: retourne le chunk contenant "chien" avec <mark>', async () => {
        const res = await request(app)
            .get('/api/v1/search?q=chien&mode=fulltext')
            .set('Authorization', `Bearer ${aliceToken}`);

        expect(res.status).toBe(200);
        const body = res.body as SearchResponse;
        expect(body.mode).toBe('fulltext');
        expect(body.results.length).toBeGreaterThan(0);

        const top = body.results[0];
        expect(top?.content).toContain('chien');
        expect(top?.snippet).toContain('<mark>chien</mark>');
        expect(top?.hasHighlight).toBe(true);
        expect('nextCursor' in body).toBe(true);
    });

    it('fulltext: query "chat" ne retourne que le chunk avec "chat"', async () => {
        const res = await request(app)
            .get('/api/v1/search?q=chat&mode=fulltext')
            .set('Authorization', `Bearer ${aliceToken}`);

        const body = res.body as SearchResponse;
        expect(body.results.length).toBeGreaterThan(0);
        expect(body.results.every((r) => r.content.includes('chat'))).toBe(true);
    });

    it('vector: retourne des résultats triés par similarité', async () => {
        const res = await request(app)
            .get('/api/v1/search?q=chien&mode=vector')
            .set('Authorization', `Bearer ${aliceToken}`);

        const body = res.body as SearchResponse;
        expect(body.mode).toBe('vector');
        expect(body.nextCursor).toBeUndefined();

        const sims = body.results.map((r) => r.similarity ?? 0);
        for (let i = 1; i < sims.length; i++) {
            const current = sims[i];
            const previous = sims[i - 1];
            if (current === undefined || previous === undefined) continue;
            expect(current).toBeLessThanOrEqual(previous);
        }
    });

    it('hybrid: retourne ftRank et vecRank et rrfScore', async () => {
        const res = await request(app)
            .get('/api/v1/search?q=chien&mode=hybrid')
            .set('Authorization', `Bearer ${aliceToken}`);

        const body = res.body as SearchResponse;
        expect(body.mode).toBe('hybrid');
        expect(body.results.length).toBeGreaterThan(0);

        const top = body.results[0];
        expect(top?.rrfScore).toBeGreaterThan(0);
        expect(typeof top?.ftRank === 'number' || top?.ftRank === null).toBe(true);
        expect(typeof top?.vecRank === 'number' || top?.vecRank === null).toBe(true);
    });

    it("isolation: Charlie ne voit pas les chunks d'Alice", async () => {
        const res = await request(app)
            .get('/api/v1/search?q=chien&mode=hybrid')
            .set('Authorization', `Bearer ${charlieToken}`);

        const body = res.body as SearchResponse;
        // Charlie a son propre "chien", mais ne doit voir QUE le sien
        for (const r of body.results) {
            expect(r.document.id).toBe(testIds.betaDocId);
        }
    });

    it('filtre folderId: ne retourne que les docs du dossier', async () => {
        const res = await request(app)
            .get(`/api/v1/search?q=chien&folderId=${testIds.acmeFolderId}`)
            .set('Authorization', `Bearer ${aliceToken}`);

        const body = res.body as SearchResponse;
        for (const r of body.results) {
            expect(r.document.folderId).toBe(testIds.acmeFolderId);
        }
    });

    it('filtre tag: ne retourne que les docs avec ce tag', async () => {
        const tagName = await adminPrisma.tag
            .findUniqueOrThrow({ where: { id: testIds.acmeTagId } })
            .then((t) => t.name);

        const res = await request(app)
            .get(`/api/v1/search?q=chien&tag=${encodeURIComponent(tagName)}`)
            .set('Authorization', `Bearer ${aliceToken}`);

        const body = res.body as SearchResponse;
        for (const r of body.results) {
            expect(r.document.id).toBe(testIds.acmeDocId);
        }
    });

    it('filtre documentId: ne retourne que ce document', async () => {
        const res = await request(app)
            .get(`/api/v1/search?q=chien&documentId=${testIds.acmeDocId}`)
            .set('Authorization', `Bearer ${aliceToken}`);

        const body = res.body as SearchResponse;
        for (const r of body.results) {
            expect(r.document.id).toBe(testIds.acmeDocId);
        }
    });

    it('snippet XSS-safe: contenu avec <script> est échappé', async () => {
        // Insérer un chunk malveillant dans le dataset Acme
        await insertChunk({
            documentId: testIds.acmeDocId,
            versionId: testIds.acmeVersionId,
            orgId: acmeOrgId,
            chunkIndex: 99,
            content: 'Evil <script>alert("xss")</script> chien content.',
        });

        const res = await request(app)
            .get('/api/v1/search?q=chien&mode=fulltext')
            .set('Authorization', `Bearer ${aliceToken}`);

        const body = res.body as SearchResponse;
        const evilResult = body.results.find((r) => r.content.includes('<script>'));
        if (evilResult) {
            expect(evilResult.snippet).not.toContain('<script>');
            expect(evilResult.snippet).toContain('&lt;script&gt;');
        }
    });
});

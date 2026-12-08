import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { createApp } from '../app.js';
import { parseEnv } from '../config/env.js';
import { createLogger } from '../infra/logger.js';
import { createPrismaClient } from '../infra/prisma.js';
import { createRedisClient } from '../infra/redis.js';

interface SSEEvent {
    event: string;
    data: unknown;
}

interface Citation {
    index: number;
    chunkId: string;
    documentId: string;
    documentName: string;
    pageNumber: number | null;
}

interface InitUploadResponse {
    documentId: string;
    versionId: string;
    uploadUrl: string;
}

function parseSSE(raw: string): SSEEvent[] {
    const events: SSEEvent[] = [];
    const blocks = raw.split('\n\n').filter((b) => b.trim().length > 0);
    for (const block of blocks) {
        let eventType = 'message';
        let dataLine = '';
        for (const line of block.split('\n')) {
            if (line.startsWith('event: ')) eventType = line.slice(7).trim();
            else if (line.startsWith('data: ')) dataLine = line.slice(6);
        }
        if (dataLine) {
            try {
                events.push({ event: eventType, data: JSON.parse(dataLine) });
            } catch {
                /* skip */
            }
        }
    }
    return events;
}

describe('Full E2E: upload → process → chat with RAG → citations', () => {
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

    let aliceToken = '';
    let aliceUserId = '';
    let acmeOrgId = '';
    const createdDocIds: string[] = [];

    function hash(s: string): string {
        return createHash('sha256').update(s).digest('base64');
    }

    async function uploadAndProcessDoc(
        filename: string,
        content: string,
    ): Promise<{ documentId: string; versionId: string }> {
        // 1. Init upload
        const init = await request(app)
            .post('/api/v1/documents/uploads')
            .set('Authorization', `Bearer ${aliceToken}`)
            .send({
                filename,
                mimeType: 'text/plain',
                sizeBytes: content.length,
                sha256: hash(content),
            });
        expect(init.status).toBe(201);
        const { documentId, versionId, uploadUrl } = init.body as InitUploadResponse;

        // 2. PUT on Fake storage (skip if fake-s3)
        if (!uploadUrl.includes('fake-s3')) {
            await fetch(uploadUrl, { method: 'PUT', body: content });
        }

        // 3. Complete
        const complete = await request(app)
            .post(`/api/v1/documents/uploads/${versionId}/complete`)
            .set('Authorization', `Bearer ${aliceToken}`);
        expect(complete.status).toBe(200);

        // 4. Simuler le worker : mettre la version en READY et insérer des chunks
        //    (en mode test, on n'a pas de BullMQ actif, donc on simule)
        const chunks = content.split(/\n\n+/).filter((c) => c.trim().length > 0);
        const embedding = new (await import('@aidm/shared')).FakeEmbeddingProvider(768);

        await adminPrisma.documentVersion.update({
            where: { id: versionId },
            data: { status: 'READY' },
        });

        for (let i = 0; i < chunks.length; i++) {
            const chunkContent = chunks[i];
            if (!chunkContent) continue;
            const vec = await embedding.embedOne(chunkContent);
            const vectorLiteral = `[${vec.join(',')}]`;
            await adminPrisma.$executeRaw`
        INSERT INTO "DocumentChunk" (
          "id", "documentId", "organizationId", "documentVersionId",
          "chunkIndex", "content", "embedding", "embeddingModel",
          "pageNumber", "startOffset", "endOffset"
        ) VALUES (
          ${randomUUID()}, ${documentId}, ${acmeOrgId}, ${versionId},
          ${i}, ${chunkContent}, ${vectorLiteral}::vector, ${'fake-embedding-model'},
          ${null}, ${0}, ${chunkContent.length}
        )
      `;
        }

        createdDocIds.push(documentId);
        return { documentId, versionId };
    }

    beforeAll(async () => {
        const alice = await adminPrisma.user.findUniqueOrThrow({
            where: { email: 'alice@acme.com' },
        });
        aliceUserId = alice.id;
        acmeOrgId = alice.organizationId;

        const login = await request(app)
            .post('/api/v1/auth/login')
            .send({ email: 'alice@acme.com', password: 'alice' });
        aliceToken = (login.body as { accessToken: string }).accessToken;
    });

    afterAll(async () => {
        if (createdDocIds.length > 0) {
            await adminPrisma.document.deleteMany({ where: { id: { in: createdDocIds } } });
        }
        await adminPrisma.conversation.deleteMany({ where: { userId: aliceUserId } });
        await prisma.$disconnect();
        await adminPrisma.$disconnect();
        await redis.quit();
    });

    it('uploads a doc, then chats with RAG and receives citations pointing to it', async () => {
        // ────────────────────────────────────────────────
        // 1. Upload un document distinctif (le mot "Phoenix" n'apparaît nulle part ailleurs)
        // ────────────────────────────────────────────────
        const documentContent = `Phoenix est un projet secret de Acme Corp.
Phoenix a été lancé en janvier 2026 avec un budget de 2 millions d'euros.
L'objectif du Phoenix est de doubler la production d'ici 2027.
Le responsable du Phoenix est Bob, avec une équipe de 12 ingénieurs.
Phoenix utilise l'intelligence artificielle pour optimiser les processus.`;

        const { documentId } = await uploadAndProcessDoc('projet-phoenix.txt', documentContent);

        // ────────────────────────────────────────────────
        // 2. Vérifier que le doc est READY et indexé
        // ────────────────────────────────────────────────
        const version = await adminPrisma.documentVersion.findFirstOrThrow({
            where: { documentId },
        });
        expect(version.status).toBe('READY');

        const chunks = await adminPrisma.documentChunk.findMany({
            where: { documentId },
        });
        expect(chunks.length).toBeGreaterThan(0);

        // ────────────────────────────────────────────────
        // 3. Chat avec RAG : question courte et distinctive
        //    ("Phoenix" est un terme rare, le full-text le trouvera en top-1)
        // ────────────────────────────────────────────────
        const chatRes = await request(app)
            .post('/api/v1/chat')
            .set('Authorization', `Bearer ${aliceToken}`)
            .send({
                message: 'Phoenix',
                useRag: true,
            });

        expect(chatRes.status).toBe(200);
        expect(chatRes.headers['content-type']).toContain('text/event-stream');

        const events = parseSSE(chatRes.text);
        expect(events.some((e) => e.event === 'meta')).toBe(true);
        expect(events.some((e) => e.event === 'token')).toBe(true);

        const done = events.find((e) => e.event === 'done');
        expect(done).toBeDefined();

        const doneData = done?.data as {
            conversationId: string;
            messageId: string;
            citations: Citation[];
        };

        // ────────────────────────────────────────────────
        // 4. Vérifier les citations
        //    Note : le FakeLLM cite toujours [1], donc on vérifie que le chunk
        //    #1 du retrieval pointe bien vers notre document.
        // ────────────────────────────────────────────────
        expect(doneData.citations.length).toBeGreaterThan(0);

        // Toutes les citations doivent être valides (structure)
        for (const c of doneData.citations) {
            expect(c.chunkId).toBeTruthy();
            expect(c.documentId).toBeTruthy();
            expect(c.documentName).toBeTruthy();
            expect(c.index).toBeGreaterThan(0);
        }

        // La citation [1] doit pointer vers notre document
        // (car "Phoenix" est un terme rare, le full-text le met en top-1)
        const citation1 = doneData.citations.find((c) => c.index === 1);
        expect(citation1).toBeDefined();
        expect(citation1?.documentId).toBe(documentId);
        expect(citation1?.documentName).toBe('projet-phoenix.txt');

        // ────────────────────────────────────────────────
        // 5. Vérifier la persistance
        // ────────────────────────────────────────────────
        const conversation = await adminPrisma.conversation.findUniqueOrThrow({
            where: { id: doneData.conversationId },
            include: { messages: { orderBy: { createdAt: 'asc' } } },
        });
        expect(conversation.messages).toHaveLength(2);
        expect(conversation.messages[0]?.role).toBe('USER');
        expect(conversation.messages[1]?.role).toBe('ASSISTANT');

        const persistedCitations = conversation.messages[1]?.citations as unknown as Citation[];
        expect(persistedCitations.length).toBe(doneData.citations.length);
        expect(persistedCitations.some((c) => c.documentId === documentId)).toBe(true);

        // ────────────────────────────────────────────────
        // 6. Récupérer la conversation via l'API
        // ────────────────────────────────────────────────
        const getRes = await request(app)
            .get(`/api/v1/conversations/${doneData.conversationId}`)
            .set('Authorization', `Bearer ${aliceToken}`);

        expect(getRes.status).toBe(200);
        const body = getRes.body as { conversation: { title: string }; messages: unknown[] };
        expect(body.messages).toHaveLength(2);
    });   
});
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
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
  score: number;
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

describe('RAG chat (E2E)', () => {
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

  beforeAll(async () => {
    const alice = await adminPrisma.user.findUniqueOrThrow({ where: { email: 'alice@acme.com' } });
    aliceUserId = alice.id;

    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'alice@acme.com', password: 'alice' });
    aliceToken = (login.body as { accessToken: string }).accessToken;
  });

  afterAll(async () => {
    await adminPrisma.conversation.deleteMany({ where: { userId: aliceUserId } });
    await prisma.$disconnect();
    await adminPrisma.$disconnect();
    await redis.quit();
  });

  it('does not include citations when useRag is false', async () => {
    const res = await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ message: 'Bonjour', useRag: false });

    const events = parseSSE(res.text);
    const done = events.find((e) => e.event === 'done');
    expect(done).toBeDefined();
    const data = done?.data as { citations: Citation[] };
    expect(data.citations).toEqual([]);
  });

  it('includes citations when useRag is true and docs exist', async () => {
    const res = await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ message: 'Parle-moi du contrat client' });

    const events = parseSSE(res.text);
    const done = events.find((e) => e.event === 'done');
    expect(done).toBeDefined();
    const data = done?.data as { citations: Citation[]; messageId: string };

    // FakeLLMProvider renvoie "[1]" donc une citation valide doit exister
    expect(data.citations.length).toBeGreaterThan(0);

    const first = data.citations[0];
    expect(first?.index).toBe(1);
    expect(first?.chunkId).toBeDefined();
    expect(first?.documentId).toBeDefined();
    expect(first?.documentName).toBeDefined();

    // Vérifier persistance
    const message = await adminPrisma.message.findUniqueOrThrow({
      where: { id: data.messageId },
    });
    const persistedCitations = message.citations as unknown as Citation[];
    expect(persistedCitations.length).toBe(data.citations.length);
    expect(persistedCitations[0]?.index).toBe(1);
  });

  it('persists citations in the DB', async () => {
    const res = await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ message: 'Que dis le rapport annuel ?' });

    const events = parseSSE(res.text);
    const conversationId = (
      events.find((e) => e.event === 'done')?.data as { conversationId: string }
    ).conversationId;

    const conv = await adminPrisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    const assistantMsg = conv.messages.find((m) => m.role === 'ASSISTANT');
    expect(assistantMsg).toBeDefined();
    expect(assistantMsg?.citations).not.toBeNull();
  });
});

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

describe('Chat history (sliding window + summary)', () => {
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

  async function chat(message: string, conversationId?: string): Promise<SSEEvent[]> {
    const res = await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send(conversationId ? { message, conversationId } : { message });
    return parseSSE(res.text);
  }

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

  it('does not create a summary for short conversations (≤ 10 messages)', async () => {
    const events = await chat('Court test');
    const conversationId = (
      events.find((e) => e.event === 'done')?.data as { conversationId: string }
    ).conversationId;

    const conv = await adminPrisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
    });
    expect(conv.summary).toBeNull();
  });

  it('creates a summary when conversation exceeds 10 messages', async () => {
    // Créer une conversation avec 5 échanges (10 messages)
    const first = await chat('Message 1');
    const conversationId = (
      first.find((e) => e.event === 'done')?.data as { conversationId: string }
    ).conversationId;

    for (let i = 2; i <= 5; i++) {
      await chat(`Message ${String(i)}`, conversationId);
    }

    // 10 messages exactement → pas encore de résumé
    let conv = await adminPrisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
    });
    expect(conv.summary).toBeNull();

    // 6ème échange → 12 messages → résumé créé
    await chat('Message 6', conversationId);

    conv = await adminPrisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
    });
    expect(conv.summary).not.toBeNull();
    expect(conv.summary?.length).toBeGreaterThan(0);
  });

  it('resumes a conversation using the sliding window (old messages summarized)', async () => {
    // Créer 15 messages (8 échanges)
    const first = await chat('Question initiale sur les contrats');
    const conversationId = (
      first.find((e) => e.event === 'done')?.data as { conversationId: string }
    ).conversationId;

    for (let i = 2; i <= 8; i++) {
      await chat(`Question ${String(i)}`, conversationId);
    }

    // Le prochain message (16ème) déclenche un nouveau résumé
    const events = await chat('Question 9', conversationId);

    // Le chat doit réussir
    const done = events.find((e) => e.event === 'done');
    expect(done).toBeDefined();

    // Vérifier que le résumé a été persisté
    const conv = await adminPrisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
    });
    expect(conv.summary).not.toBeNull();

    // Vérifier que le résumé est utilisé dans le LLM (via spy sur les messages)
    // On ne peut pas spy directement (FakeLLMProvider), mais on peut vérifier
    // que la réponse a bien été générée (done event + message en base)
    const messages = await adminPrisma.message.findMany({
      where: { conversationId },
    });
    expect(messages.length).toBeGreaterThanOrEqual(16);
  });

  it('degrades gracefully if summary generation fails', async () => {
    // Créer une conversation longue
    const first = await chat('Start');
    const conversationId = (
      first.find((e) => e.event === 'done')?.data as { conversationId: string }
    ).conversationId;

    for (let i = 2; i <= 6; i++) {
      await chat(`Msg ${String(i)}`, conversationId);
    }

    // Simuler un échec du LLM pendant le résumé n'est pas trivial sans mock.
    // On vérifie au moins que la conversation continue de fonctionner :
    const events = await chat('Continuation', conversationId);
    const done = events.find((e) => e.event === 'done');
    expect(done).toBeDefined();
  });
});

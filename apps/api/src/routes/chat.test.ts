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
        // skip invalid
      }
    }
  }
  return events;
}

describe('POST /api/v1/chat (E2E)', () => {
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
  let charlieToken = '';
  let aliceUserId = '';
  let charlieUserId = '';

  beforeAll(async () => {
    const alice = await adminPrisma.user.findUniqueOrThrow({ where: { email: 'alice@acme.com' } });
    const charlie = await adminPrisma.user.findUniqueOrThrow({
      where: { email: 'charlie@beta.com' },
    });
    aliceUserId = alice.id;
    charlieUserId = charlie.id;

    const aliceLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'alice@acme.com', password: 'alice' });
    aliceToken = (aliceLogin.body as { accessToken: string }).accessToken;

    const charlieLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'charlie@beta.com', password: 'charlie' });
    charlieToken = (charlieLogin.body as { accessToken: string }).accessToken;
  });

  afterAll(async () => {
    await adminPrisma.conversation.deleteMany({
      where: { userId: { in: [aliceUserId, charlieUserId] } },
    });
    await prisma.$disconnect();
    await adminPrisma.$disconnect();
    await redis.quit();
  });

  it('returns 401 without token', async () => {
    const res = await request(app).post('/api/v1/chat').send({ message: 'Bonjour' });
    expect(res.status).toBe(401);
  });

  it('returns 400 with empty message', async () => {
    const res = await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ message: '' });
    expect(res.status).toBe(400);
  });

  it('streams a chat and persists conversation + messages', async () => {
    const res = await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ message: 'Bonjour, peux-tu te présenter ?' });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');

    const events = parseSSE(res.text);
    expect(events.some((e) => e.event === 'meta')).toBe(true);
    expect(events.some((e) => e.event === 'token')).toBe(true);
    expect(events.some((e) => e.event === 'done')).toBe(true);

    const doneEv = events.find((e) => e.event === 'done');
    if (!doneEv) throw new Error('No done event');
    const doneData = doneEv.data as { conversationId: string; messageId: string };
    expect(doneData.conversationId).toBeDefined();
    expect(doneData.messageId).toBeDefined();

    // Vérifier en base
    const conversation = await adminPrisma.conversation.findUniqueOrThrow({
      where: { id: doneData.conversationId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    expect(conversation.messages).toHaveLength(2);
    expect(conversation.messages[0]?.role).toBe('USER');
    expect(conversation.messages[1]?.role).toBe('ASSISTANT');
  });

  it('continues an existing conversation', async () => {
    const first = await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ message: 'Question 1' });
    const firstEvents = parseSSE(first.text);
    const firstDone = firstEvents.find((e) => e.event === 'done');
    const conversationId = (firstDone?.data as { conversationId: string }).conversationId;

    const second = await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ message: 'Question 2', conversationId });

    expect(second.status).toBe(200);
    const secondEvents = parseSSE(second.text);
    const secondDone = secondEvents.find((e) => e.event === 'done');
    const secondConvId = (secondDone?.data as { conversationId: string }).conversationId;
    expect(secondConvId).toBe(conversationId);
  });

  it('returns 404 for conversation from another user', async () => {
    // Alice crée une conversation
    const first = await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ message: 'Private' });
    const events = parseSSE(first.text);
    const conversationId = (
      events.find((e) => e.event === 'done')?.data as { conversationId: string }
    ).conversationId;

    // Charlie tente de continuer
    const res = await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${charlieToken}`)
      .send({ message: 'Hijack', conversationId });

    expect(res.status).toBe(404);
  });

  it('lists conversations for the current user', async () => {
    await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ message: 'Conv list test' });

    const res = await request(app)
      .get('/api/v1/conversations')
      .set('Authorization', `Bearer ${aliceToken}`);

    expect(res.status).toBe(200);
    const body = res.body as { conversations: unknown[]; nextCursor: string | null };
    expect(body.conversations.length).toBeGreaterThan(0);
  });

  it('gets a conversation with its messages', async () => {
    const first = await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ message: 'Get test' });
    const events = parseSSE(first.text);
    const conversationId = (
      events.find((e) => e.event === 'done')?.data as { conversationId: string }
    ).conversationId;

    const res = await request(app)
      .get(`/api/v1/conversations/${conversationId}`)
      .set('Authorization', `Bearer ${aliceToken}`);

    expect(res.status).toBe(200);
    const body = res.body as { conversation: unknown; messages: unknown[] };
    expect(body.messages).toHaveLength(2);
  });

  it('deletes a conversation (soft) and hides it from listing', async () => {
    const first = await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ message: 'To delete' });
    const events = parseSSE(first.text);
    const conversationId = (
      events.find((e) => e.event === 'done')?.data as { conversationId: string }
    ).conversationId;

    const delRes = await request(app)
      .delete(`/api/v1/conversations/${conversationId}`)
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(delRes.status).toBe(204);

    const getRes = await request(app)
      .get(`/api/v1/conversations/${conversationId}`)
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(getRes.status).toBe(404);
  });
});

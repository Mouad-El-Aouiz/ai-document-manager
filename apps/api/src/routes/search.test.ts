import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../app.js';
import { parseEnv } from '../config/env.js';
import { createLogger } from '../infra/logger.js';
import { createPrismaClient } from '../infra/prisma.js';
import { createRedisClient } from '../infra/redis.js';

interface SearchResultItem {
  chunkId: string;
  content: string;
  document: { id: string; name: string };
  rank?: number;
  similarity?: number;
  rrfScore?: number;
}

interface SearchResponse {
  mode: 'fulltext' | 'vector' | 'hybrid';
  results: SearchResultItem[];
  nextCursor?: string | null;
}

describe('GET /api/v1/search (E2E)', () => {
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

  beforeAll(async () => {
    const alice = await adminPrisma.user.findUniqueOrThrow({ where: { email: 'alice@acme.com' } });
    if (!alice) throw new Error('Seed missing');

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
    await prisma.$disconnect();
    await adminPrisma.$disconnect();
    await redis.quit();
  });

  it('returns 401 without token', async () => {
    const res = await request(app).get('/api/v1/search?q=recherche');
    expect(res.status).toBe(401);
  });

  it('returns 400 if query is shorter than 2 chars', async () => {
    const res = await request(app)
      .get('/api/v1/search?q=a')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('searches in fulltext mode and returns nextCursor field', async () => {
    const res = await request(app)
      .get('/api/v1/search?q=recherche&mode=fulltext&limit=5')
      .set('Authorization', `Bearer ${aliceToken}`);

    expect(res.status).toBe(200);
    const body = res.body as SearchResponse;
    expect(body.mode).toBe('fulltext');
    expect(Array.isArray(body.results)).toBe(true);
    expect('nextCursor' in body).toBe(true);
  });

  it('searches in vector mode without nextCursor', async () => {
    const res = await request(app)
      .get('/api/v1/search?q=recherche&mode=vector&limit=5')
      .set('Authorization', `Bearer ${aliceToken}`);

    expect(res.status).toBe(200);
    const body = res.body as SearchResponse;
    expect(body.mode).toBe('vector');
    expect(Array.isArray(body.results)).toBe(true);
    expect(body.nextCursor).toBeUndefined();
  });

  it('searches in hybrid mode (default) and returns rrfScore', async () => {
    const res = await request(app)
      .get('/api/v1/search?q=recherche&limit=5')
      .set('Authorization', `Bearer ${aliceToken}`);

    expect(res.status).toBe(200);
    const body = res.body as SearchResponse;
    expect(body.mode).toBe('hybrid');
    if (body.results.length > 0) {
      expect(body.results[0]?.rrfScore).toBeDefined();
      expect(typeof body.results[0]?.rrfScore).toBe('number');
    }
  });

  it('respects RLS: Charlie cannot see Acme results', async () => {
    const res = await request(app)
      .get('/api/v1/search?q=recherche&limit=10')
      .set('Authorization', `Bearer ${charlieToken}`);

    expect(res.status).toBe(200);
    const body = res.body as SearchResponse;
    expect(body.results).toHaveLength(0);
  });

  it('filters by folderId=null (root documents)', async () => {
    const res = await request(app)
      .get('/api/v1/search?q=recherche&mode=fulltext&folderId=null')
      .set('Authorization', `Bearer ${aliceToken}`);

    expect(res.status).toBe(200);
    const body = res.body as SearchResponse;
    expect(body.mode).toBe('fulltext');
  });
});

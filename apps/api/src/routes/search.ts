import { Router } from 'express';
import type { SearchController } from '../controllers/search.controller.js';
import type { Env } from '../config/env.js';
import type { PrismaClient } from '../infra/prisma.js';
import { authenticate } from '../middlewares/authenticate.js';
import { tenantMiddleware } from '../middlewares/tenant.middleware.js';
import { requirePermission } from '../middlewares/rbac.js';

export function searchRouter(
  controller: SearchController,
  env: Env,
  prisma: PrismaClient,
): Router {
  const router = Router();
  router.use(authenticate(env));
  router.use(tenantMiddleware(prisma));

  router.get(
    '/',
    requirePermission('document:read'),
    controller.search.bind(controller),
  );

  return router;
}
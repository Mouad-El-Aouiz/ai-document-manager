import { Router } from 'express';
import type { ChatController } from '../controllers/chat.controller.js';
import type { ConversationController } from '../controllers/conversation.controller.js';
import type { Env } from '../config/env.js';
import type { PrismaClient } from '../infra/prisma.js';
import { authenticate } from '../middlewares/authenticate.js';
import { tenantMiddleware } from '../middlewares/tenant.middleware.js';

export function chatRouter(
  chatController: ChatController,
  conversationController: ConversationController,
  env: Env,
  prisma: PrismaClient,
): Router {
  const router = Router();
  router.use(authenticate(env));
  router.use(tenantMiddleware(prisma));

  // Chat (SSE)
  router.post('/chat', chatController.chat.bind(chatController));

  // Conversations (CRUD)
  router.get('/conversations', conversationController.list.bind(conversationController));
  router.get('/conversations/:id', conversationController.get.bind(conversationController));
  router.delete('/conversations/:id', conversationController.delete.bind(conversationController));

  return router;
}

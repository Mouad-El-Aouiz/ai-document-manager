import type { Request, Response } from 'express';
import { z } from 'zod';
import type { ChatService } from '../services/chat.service.js';
import { AppError } from '../errors/AppError.js';
import type { AccessTokenPayload } from '../services/token.service.js';

const chatBodySchema = z.object({
  message: z.string().min(1, 'Message cannot be empty').max(4000),
  conversationId: z.string().uuid().optional(),
  useRag: z.boolean().optional().default(true),
  folderId: z.string().uuid().nullable().optional(),
});

function getContext(req: Request): {
  auth: AccessTokenPayload;
  withTenant: NonNullable<Request['withTenant']>;
} {
  if (!req.auth || !req.withTenant) {
    throw new AppError(500, 'INTERNAL_ERROR', 'Context missing');
  }
  return { auth: req.auth, withTenant: req.withTenant };
}

export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  async chat(req: Request, res: Response): Promise<void> {
    const parsed = chatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request body',
          details: parsed.error.flatten().fieldErrors,
        },
      });
      return;
    }

    const { auth, withTenant } = getContext(req);

    // Étape 1 : résoudre la conversation AVANT d'ouvrir le SSE.
    let conversation;
    try {
      conversation = await this.chatService.resolveOrCreateConversation({
        conversationId: parsed.data.conversationId,
        message: parsed.data.message,
        organizationId: auth.org,
        userId: auth.sub,
        withTenant,
      });
    } catch (error: unknown) {
      if (error instanceof AppError) {
        res.status(error.statusCode).json({
          error: {
            code: error.code,
            message: error.message,
            requestId: res.getHeader('X-Request-Id')?.toString() ?? 'unknown',
          },
        });
        return;
      }
      throw error;
    }

    // Étape 2 : ouvrir le SSE
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const connectionState = { disconnected: false };
    res.on('close', () => {
      if (!res.writableEnded) {
        connectionState.disconnected = true;
      }
    });

    const writeEvent = (event: string, data: unknown): void => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    // Étape 3 : stream LLM
    try {
      for await (const ev of this.chatService.streamChat({
        message: parsed.data.message,
        conversation,
        organizationId: auth.org,
        useRag: parsed.data.useRag,
        folderId: parsed.data.folderId,
        withTenant,
      })) {
        if (connectionState.disconnected) break;

        if (ev.type === 'meta') {
          writeEvent('meta', {
            conversationId: ev.conversationId,
            assistantMessageId: ev.assistantMessageId,
          });
        } else if (ev.type === 'token') {
          writeEvent('token', { token: ev.token });
        } else {
          // Seul cas restant : 'done'
          writeEvent('done', {
            conversationId: ev.conversationId,
            messageId: ev.messageId,
            citations: ev.citations,
          });
        }
      }
    } catch (error: unknown) {
      const msg = error instanceof AppError ? error.message : 'Internal error';
      const code = error instanceof AppError ? error.code : 'INTERNAL_ERROR';
      writeEvent('error', { code, message: msg });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  }
}

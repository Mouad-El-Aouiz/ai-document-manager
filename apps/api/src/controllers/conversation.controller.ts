import type { Request, Response } from 'express';
import { z } from 'zod';
import type { ChatService } from '../services/chat.service.js';
import { AppError } from '../errors/AppError.js';
import type { AccessTokenPayload } from '../services/token.service.js';

const listQuerySchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const paramsSchema = z.object({
  id: z.string().uuid(),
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

export class ConversationController {
  constructor(private readonly chatService: ChatService) {}

  async list(req: Request, res: Response): Promise<void> {
    const { auth, withTenant } = getContext(req);
    const parsed = listQuerySchema.parse(req.query);

    const result = await this.chatService.listConversations(
      auth.sub,
      {
        limit: parsed.limit,
        ...(parsed.cursor !== undefined ? { cursor: parsed.cursor } : {}),
      },
      withTenant,
    );

    res.status(200).json(result);
  }

  async get(req: Request, res: Response): Promise<void> {
    const { auth, withTenant } = getContext(req);
    const { id } = paramsSchema.parse(req.params);

    const result = await this.chatService.getConversation(id, auth.sub, withTenant);
    res.status(200).json(result);
  }

  async delete(req: Request, res: Response): Promise<void> {
    const { auth, withTenant } = getContext(req);
    const { id } = paramsSchema.parse(req.params);

    await this.chatService.deleteConversation(id, auth.sub, withTenant);
    res.status(204).send();
  }
}

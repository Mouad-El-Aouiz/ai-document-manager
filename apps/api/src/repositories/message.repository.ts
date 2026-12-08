import type { Prisma, Message } from '@prisma/client';
import type { TenantTx } from '@aidm/shared';

export interface MessageRepository {
  create(tx: TenantTx, data: Prisma.MessageUncheckedCreateInput): Promise<Message>;
  findRecent(tx: TenantTx, conversationId: string, limit: number): Promise<Message[]>;
  findAllInConversation(tx: TenantTx, conversationId: string): Promise<Message[]>;
  countByConversation(tx: TenantTx, conversationId: string): Promise<number>;
}

export const messageRepository: MessageRepository = {
  create: (tx, data) => tx.message.create({ data }),

  findRecent: async (tx, conversationId, limit) => {
    const messages = await tx.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return messages.reverse();
  },

  findAllInConversation: (tx, conversationId) =>
    tx.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'asc' },
    }),

  countByConversation: (tx, conversationId) =>
    tx.message.count({ where: { conversationId } }),
};

import type { Prisma, Conversation } from '@prisma/client';
import type { TenantTx } from '@aidm/shared';

export interface ConversationListOptions {
  cursor?: string | undefined;
  limit: number;
}

export interface ConversationRepository {
  create(tx: TenantTx, data: Prisma.ConversationUncheckedCreateInput): Promise<Conversation>;
  findByIdForUser(tx: TenantTx, id: string, userId: string): Promise<Conversation | null>;
  listForUser(
    tx: TenantTx,
    userId: string,
    options: ConversationListOptions,
  ): Promise<Conversation[]>;
  softDelete(tx: TenantTx, id: string, userId: string): Promise<boolean>;
  updateTitle(tx: TenantTx, id: string, title: string): Promise<Conversation>;
  updateSummary(tx: TenantTx, id: string, summary: string): Promise<Conversation>;

}

export const conversationRepository: ConversationRepository = {
  create: (tx, data) => tx.conversation.create({ data }),

  findByIdForUser: (tx, id, userId) =>
    tx.conversation.findFirst({
      where: { id, userId, deletedAt: null },
    }),

  listForUser: (tx, userId, options) =>
    tx.conversation.findMany({
      where: { userId, deletedAt: null },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: options.limit + 1,
      ...(options.cursor !== undefined ? { cursor: { id: options.cursor }, skip: 1 } : {}),
    }),

  softDelete: async (tx, id, userId) => {
    const result = await tx.conversation.updateMany({
      where: { id, userId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    return result.count > 0;
  },

  updateTitle: (tx, id, title) =>
    tx.conversation.update({
      where: { id },
      data: { title },
    }),

  updateSummary: (tx, id, summary) =>
    tx.conversation.update({
      where: { id },
      data: { summary },
    }),
};

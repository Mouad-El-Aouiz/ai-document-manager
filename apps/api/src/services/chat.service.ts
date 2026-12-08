import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Conversation, Message } from '@prisma/client';
import type { TenantTx, LLMProvider, LLMMessage } from '@aidm/shared';
import { conversationRepository } from '../repositories/conversation.repository.js';
import { messageRepository } from '../repositories/message.repository.js';
import type { RagService } from './rag.service.js';
import { buildSystemPrompt } from './prompt.service.js';
import { parseCitations, type Citation } from './citation.service.js';
import { AppError } from '../errors/AppError.js';
import type { ChatHistoryService } from './chat-history.service.js';

const TITLE_MAX_LENGTH = 50;

export type ChatStreamEvent =
  | { type: 'meta'; conversationId: string; assistantMessageId: string }
  | { type: 'token'; token: string }
  | {
    type: 'done';
    conversationId: string;
    messageId: string;
    citations: Citation[];
  };

export interface ResolveConversationParams {
  conversationId?: string | undefined;
  message: string;
  organizationId: string;
  userId: string;
  withTenant: <T>(fn: (tx: TenantTx) => Promise<T>) => Promise<T>;
}

export interface StreamChatParams {
  message: string;
  conversation: Conversation;
  organizationId: string;
  useRag: boolean;
  folderId?: string | null | undefined;
  withTenant: <T>(fn: (tx: TenantTx) => Promise<T>) => Promise<T>;
}

export class ChatService {
  constructor(
    private readonly llm: LLMProvider,
    private readonly ragService: RagService,
    private readonly historyService: ChatHistoryService,
  ) { }

  async resolveOrCreateConversation(params: ResolveConversationParams): Promise<Conversation> {
    if (params.conversationId !== undefined) {
      const conversationId = params.conversationId;
      const existing = await params.withTenant((tx) =>
        conversationRepository.findByIdForUser(tx, conversationId, params.userId),
      );
      if (!existing) {
        throw new AppError(404, 'NOT_FOUND', 'Conversation not found');
      }
      return existing;
    }

    const title =
      params.message.length > TITLE_MAX_LENGTH
        ? `${params.message.slice(0, TITLE_MAX_LENGTH)}…`
        : params.message;

    return params.withTenant((tx) =>
      conversationRepository.create(tx, {
        organizationId: params.organizationId,
        userId: params.userId,
        title,
      }),
    );
  }

  async *streamChat(params: StreamChatParams): AsyncIterable<ChatStreamEvent> {
    const { message, conversation, organizationId, useRag, folderId, withTenant } = params;

    // 1. Sauvegarder le message user AVANT le stream
    await withTenant((tx) =>
      messageRepository.create(tx, {
        conversationId: conversation.id,
        organizationId,
        role: 'USER',
        content: message,
      }),
    );

    // 2. RAG (optionnel) — retrieve AVANT de charger l'historique
    let ragContext = null;
    if (useRag) {
      ragContext = await withTenant((tx) =>
        this.ragService.retrieve(
          tx,
          message,
          folderId !== undefined ? { folderId } : {},
        ),
      );
    }

    // 3. Charger les N derniers messages
    const history = await withTenant((tx) =>
      this.historyService.loadHistory(tx, conversation),
    );

    // 4. Construire les messages LLM
    const systemPrompt = buildSystemPrompt(ragContext);
    const llmMessages: LLMMessage[] = [
      { role: 'system', content: systemPrompt },
    ];

    if (history.systemSummary !== null && history.systemSummary.length > 0) {
      llmMessages.push({
        role: 'system',
        content: `Résumé de la conversation précédente :\n${history.systemSummary}`,
      });
    }

    llmMessages.push(
      ...history.recentMessages.map<LLMMessage>((m: Message) => ({
        role: m.role === 'USER' ? 'user' : m.role === 'ASSISTANT' ? 'assistant' : 'system',
        content: m.content,
      })),
    );

    const assistantMessageId = randomUUID();

    // 5. Émettre meta
    yield {
      type: 'meta',
      conversationId: conversation.id,
      assistantMessageId,
    };

    // 6. Stream LLM
    let fullResponse = '';
    try {
      for await (const token of this.llm.streamChat(llmMessages)) {
        fullResponse += token;
        yield { type: 'token', token };
      }
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      throw new AppError(502, 'INTERNAL_ERROR', `LLM error: ${msg}`);
    }

    // 7. Parser les citations
    const citations = ragContext ? parseCitations(fullResponse, ragContext.chunks) : [];

    // 8. Sauvegarder la réponse complète + citations
    const assistantMessage = await withTenant((tx) =>
      messageRepository.create(tx, {
        id: assistantMessageId,
        conversationId: conversation.id,
        organizationId,
        role: 'ASSISTANT',
        content: fullResponse,
        citations: citations as unknown as Prisma.InputJsonValue,
      }),
    );

    // 9. Done
    yield {
      type: 'done',
      conversationId: conversation.id,
      messageId: assistantMessage.id,
      citations,
    };
  }

  async listConversations(
    userId: string,
    options: { cursor?: string; limit?: number },
    withTenant: <T>(fn: (tx: TenantTx) => Promise<T>) => Promise<T>,
  ): Promise<{ conversations: Conversation[]; nextCursor: string | null }> {
    const limit = Math.min(options.limit ?? 20, 50);
    const rows = await withTenant((tx) =>
      conversationRepository.listForUser(tx, userId, {
        cursor: options.cursor,
        limit,
      }),
    );

    const hasMore = rows.length > limit;
    const conversations = hasMore ? rows.slice(0, limit) : rows;
    const last = conversations[conversations.length - 1];
    return {
      conversations,
      nextCursor: hasMore && last ? last.id : null,
    };
  }

  async getConversation(
    id: string,
    userId: string,
    withTenant: <T>(fn: (tx: TenantTx) => Promise<T>) => Promise<T>,
  ): Promise<{ conversation: Conversation; messages: Message[] }> {
    const conversation = await withTenant((tx) =>
      conversationRepository.findByIdForUser(tx, id, userId),
    );
    if (!conversation) {
      throw new AppError(404, 'NOT_FOUND', 'Conversation not found');
    }
    const messages = await withTenant((tx) =>
      messageRepository.findAllInConversation(tx, conversation.id),
    );
    return { conversation, messages };
  }

  async deleteConversation(
    id: string,
    userId: string,
    withTenant: <T>(fn: (tx: TenantTx) => Promise<T>) => Promise<T>,
  ): Promise<void> {
    const deleted = await withTenant((tx) =>
      conversationRepository.softDelete(tx, id, userId),
    );
    if (!deleted) {
      throw new AppError(404, 'NOT_FOUND', 'Conversation not found');
    }
  }
}
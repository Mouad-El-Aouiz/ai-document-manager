import type { Conversation, Message } from '@prisma/client';
import type { TenantTx, LLMProvider, LLMMessage } from '@aidm/shared';
import { messageRepository } from '../repositories/message.repository.js';
import { conversationRepository } from '../repositories/conversation.repository.js';
import type { Logger } from 'pino';
import type { Env } from '../config/env.js';

const SUMMARY_SYSTEM_PROMPT = `Tu es un assistant qui résume des conversations.
Résume la conversation suivante en 2 à 4 phrases concises.
Conserve les faits, décisions, chiffres, noms et préférences importantes.
Ignore les salutations, remerciements et banalités.
Réponds uniquement par le résumé, sans introduction.`;

export interface HistoryLoadResult {
  systemSummary: string | null;
  recentMessages: Message[];
  totalMessages: number;
}

export class ChatHistoryService {
  constructor(
    private readonly llm: LLMProvider,
    private readonly logger: Logger,
    private readonly env: Env,
  ) {}

  /**
   * Charge l'historique d'une conversation avec fenêtre glissante.
   * - Si total ≤ recentWindow : tous les messages, pas de résumé.
   * - Si total > recentWindow : résume les anciens (via LLM), garde les recentWindow derniers.
   * Si le résumé échoue, on retourne null + les messages récents (dégradation gracieuse).
   */
  async loadHistory(
    tx: TenantTx,
    conversation: Conversation,
    options?: { recentWindow?: number },
  ): Promise<HistoryLoadResult> {
    const recentWindow = options?.recentWindow ?? this.env.CHAT_RECENT_WINDOW;

    const totalMessages = await messageRepository.countByConversation(tx, conversation.id);

    if (totalMessages <= recentWindow) {
      const recent = await messageRepository.findRecent(tx, conversation.id, recentWindow);
      return {
        systemSummary: null,
        recentMessages: recent,
        totalMessages,
      };
    }

    // Fetch all messages to split window
    const allMessages = await messageRepository.findAllInConversation(tx, conversation.id);
    const cutoff = allMessages.length - recentWindow;
    const oldMessages = allMessages.slice(0, cutoff);
    const recentMessages = allMessages.slice(cutoff);

    // Generate summary (graceful degradation if LLM fails)
    let systemSummary: string | null = null;
    try {
      systemSummary = await this.summarizeMessages(oldMessages);
      // Persist for transparency / future caching
      await conversationRepository.updateSummary(tx, conversation.id, systemSummary);
    } catch (error: unknown) {
      this.logger.warn(
        { err: error, conversationId: conversation.id },
        'Failed to generate conversation summary, continuing without it',
      );
      systemSummary = null;
    }

    return {
      systemSummary,
      recentMessages,
      totalMessages,
    };
  }

  /**
   * Résume un lot de messages via le LLM.
   * Utilise les rôles user/assistant pour la cohérence.
   */
  private async summarizeMessages(messages: Message[]): Promise<string> {
    if (messages.length === 0) return '';

    const transcript = messages
      .filter((m) => m.role !== 'SYSTEM')
      .map((m) => `${m.role === 'USER' ? 'Utilisateur' : 'Assistant'}: ${m.content}`)
      .join('\n\n');

    const llmMessages: LLMMessage[] = [
      { role: 'system', content: SUMMARY_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Voici la conversation à résumer :\n\n${transcript}\n\nRésumé :`,
      },
    ];

    let summary = '';
    for await (const token of this.llm.streamChat(llmMessages, {
      temperature: 0.3,
      maxTokens: 300,
    })) {
      summary += token;
    }

    return summary.trim();
  }
}

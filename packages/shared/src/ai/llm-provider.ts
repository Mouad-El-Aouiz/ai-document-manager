export class LLMError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'LLMError';
  }
}

export type LLMRole = 'system' | 'user' | 'assistant';

export interface LLMMessage {
  role: LLMRole;
  content: string;
}

export interface LLMChatOptions {
  temperature?: number;
  maxTokens?: number;
  stop?: string[];
}

/**
 * Abstraction d'un LLM conversationnel.
 * Stream les tokens de la réponse un par un.
 * L'implémentation doit être annulable : si le consommateur arrête
 * l'itération (break, throw), le stream sous-jacent est fermé.
 */
export interface LLMProvider {
  readonly modelName: string;
  streamChat(messages: LLMMessage[], options?: LLMChatOptions): AsyncIterable<string>;
}

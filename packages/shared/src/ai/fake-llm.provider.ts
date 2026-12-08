import type { LLMProvider, LLMMessage, LLMChatOptions } from './llm-provider.js';

/**
 * Provider déterministe pour les tests.
 * Retourne une réponse prévisible basée sur le dernier message user.
 * Simule le streaming avec des délais courts.
 */
export class FakeLLMProvider implements LLMProvider {
  public readonly modelName = 'fake-llm-model';
  private readonly delayMs: number;

  constructor(delayMs = 1) {
    this.delayMs = delayMs;
  }

  async *streamChat(messages: LLMMessage[], _options?: LLMChatOptions): AsyncIterable<string> {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    const reply = `Réponse fake à la question : "${lastUser?.content ?? 'vide'}". Voici une citation [1] pour tester.`;

    const tokens = reply.split(/(\s+)/); // garde les espaces
    for (const token of tokens) {
      if (token.length === 0) continue;
      if (this.delayMs > 0) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, this.delayMs);
        });
      }
      yield token;
    }
  }
}

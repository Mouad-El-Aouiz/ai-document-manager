import { z } from 'zod';
import {
  LLMError,
  type LLMProvider,
  type LLMMessage,
  type LLMChatOptions,
} from './llm-provider.js';

const ollamaChatChunkSchema = z.object({
  message: z.object({
    role: z.string(),
    content: z.string(),
  }),
  done: z.boolean(),
});

export interface OllamaLLMConfig {
  url: string;
  modelName: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 60_000;

export class OllamaLLMProvider implements LLMProvider {
  public readonly modelName: string;
  private readonly url: string;
  private readonly timeoutMs: number;

  constructor(config: OllamaLLMConfig) {
    this.modelName = config.modelName;
    this.url = config.url.replace(/\/$/, '');
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async *streamChat(messages: LLMMessage[], options?: LLMChatOptions): AsyncIterable<string> {
    if (messages.length === 0) {
      throw new LLMError('At least one message is required');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, this.timeoutMs);

    let response: Response;
    try {
      response = await fetch(`${this.url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.modelName,
          messages,
          stream: true,
          options: {
            temperature: options?.temperature ?? 0.7,
            num_predict: options?.maxTokens,
            stop: options?.stop,
          },
        }),
        signal: controller.signal,
      });
    } catch (error: unknown) {
      clearTimeout(timeoutId);
      const msg = error instanceof Error ? error.message : String(error);
      throw new LLMError(`Failed to connect to Ollama: ${msg}`, { cause: error });
    }

    if (!response.ok) {
      clearTimeout(timeoutId);
      const errorText = await response.text().catch(() => 'Unknown error');
      throw new LLMError(`Ollama HTTP ${String(response.status)}: ${errorText}`);
    }

    if (!response.body) {
      clearTimeout(timeoutId);
      throw new LLMError('Ollama returned no body');
    }

    const decoder = new TextDecoder();
    let buffer = '';

    try {
      for await (const chunk of response.body as ReadableStream<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (line.trim() === '') continue;

          let parsed: unknown;
          try {
            parsed = JSON.parse(line);
          } catch (error: unknown) {
            throw new LLMError('Invalid JSON chunk from Ollama', { cause: error });
          }

          const result = ollamaChatChunkSchema.safeParse(parsed);
          if (!result.success) {
            throw new LLMError(`Invalid Ollama chunk shape: ${result.error.message}`);
          }

          if (result.data.message.content.length > 0) {
            yield result.data.message.content;
          }

          if (result.data.done) {
            return;
          }
        }
      }

      // Si le stream se termine sans 'done: true', on traite la dernière ligne du buffer
      if (buffer.trim() !== '') {
        try {
          const parsed = ollamaChatChunkSchema.parse(JSON.parse(buffer));
          if (parsed.message.content.length > 0) {
            yield parsed.message.content;
          }
        } catch {
          // Buffer incomplet en fin de stream, on ignore
        }
      }
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

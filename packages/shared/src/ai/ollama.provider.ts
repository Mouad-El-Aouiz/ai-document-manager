import { z } from 'zod';
import { EmbeddingError, type EmbeddingProvider } from './embedding-provider.js';

const ollamaResponseSchema = z.object({
  embeddings: z.array(z.array(z.number())),
});

export interface OllamaProviderConfig {
  url: string;
  modelName: string;
  dimension: number;
  batchSize?: number;
  timeoutMs?: number;
}

export class OllamaEmbeddingProvider implements EmbeddingProvider {
  public readonly dimension: number;
  public readonly modelName: string;
  private readonly url: string;
  private readonly batchSize: number;
  private readonly timeoutMs: number;

  constructor(config: OllamaProviderConfig) {
    this.dimension = config.dimension;
    this.modelName = config.modelName;
    this.url = config.url.replace(/\/$/, '');
    this.batchSize = config.batchSize ?? 10;
    this.timeoutMs = config.timeoutMs ?? 30_000;
  }

  async embedOne(text: string): Promise<number[]> {
    const results = await this.embedBatch([text]);
    const embedding = results[0];
    if (!embedding) throw new EmbeddingError('Ollama returned no embedding');
    return embedding;
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];

    const results: number[][] = [];

    for (let i = 0; i < texts.length; i += this.batchSize) {
      const batch = texts.slice(i, i + this.batchSize);
      const embeddings = await this.fetchWithRetry(batch);
      results.push(...embeddings);
    }

    return results;
  }

  private async fetchWithRetry(texts: string[], attempt = 1): Promise<number[][]> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        controller.abort();
      }, this.timeoutMs);

      const response = await fetch(`${this.url}/api/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.modelName,
          input: texts,
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorText = await response.text().catch(() => 'Unknown error');
        throw new Error(`HTTP ${String(response.status)}: ${errorText}`);
      }

      const json: unknown = await response.json();
      const parsed = ollamaResponseSchema.safeParse(json);

      if (!parsed.success) {
        throw new Error(`Invalid Ollama response format: ${parsed.error.message}`);
      }

      for (const vec of parsed.data.embeddings) {
        if (vec.length !== this.dimension) {
          throw new Error(
            `Dimension mismatch: expected ${String(this.dimension)}, got ${String(vec.length)}`,
          );
        }
      }

      return parsed.data.embeddings;
    } catch (error: unknown) {
      if (attempt >= 3) {
        const msg = error instanceof Error ? error.message : String(error);
        throw new EmbeddingError(`Ollama failed after 3 attempts: ${msg}`, { cause: error });
      }

      const delay = attempt * 1000;
      await new Promise<void>((resolve) => {
        setTimeout(resolve, delay);
      });

      return this.fetchWithRetry(texts, attempt + 1);
    }
  }
}

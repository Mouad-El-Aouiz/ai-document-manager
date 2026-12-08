import { FakeLLMProvider, OllamaLLMProvider, type LLMProvider } from '@aidm/shared';
import type { Env } from '../config/env.js';

export function createLLMProvider(env: Env): LLMProvider {
  if (env.NODE_ENV === 'test') {
    return new FakeLLMProvider();
  }
  return new OllamaLLMProvider({
    url: env.OLLAMA_URL,
    modelName: env.OLLAMA_LLM_MODEL,
    timeoutMs: env.OLLAMA_LLM_TIMEOUT_MS,
  });
}

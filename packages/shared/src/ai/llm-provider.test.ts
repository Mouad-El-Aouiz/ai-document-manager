import { describe, expect, it } from 'vitest';
import { FakeLLMProvider } from './fake-llm.provider.js';
import { OllamaLLMProvider } from './ollama-llm.provider.js';

describe('FakeLLMProvider', () => {
  it('streams a deterministic response', async () => {
    const provider = new FakeLLMProvider(0);
    const tokens: string[] = [];

    for await (const token of provider.streamChat([{ role: 'user', content: 'Bonjour' }])) {
      tokens.push(token);
    }

    const full = tokens.join('');
    expect(full).toContain('Bonjour');
    expect(full).toContain('[1]'); // simule une citation
    expect(tokens.length).toBeGreaterThan(1); // vraiment streamé
  });

  it('is case-preserving and deterministic', async () => {
    const provider = new FakeLLMProvider(0);
    const collect = async (): Promise<string> => {
      let s = '';
      for await (const t of provider.streamChat([{ role: 'user', content: 'ABC' }])) {
        s += t;
      }
      return s;
    };

    const a = await collect();
    const b = await collect();
    expect(a).toBe(b);
    expect(a).toContain('ABC');
  });
});

describe.skipIf(!process.env['USE_REAL_OLLAMA_IN_TESTS'])('OllamaLLMProvider (integration)', () => {
  const provider = new OllamaLLMProvider({
    url: process.env['OLLAMA_URL'] ?? 'http://localhost:11434',
    modelName: process.env['OLLAMA_LLM_MODEL'] ?? 'llama3.2:3b',
    timeoutMs: 120_000,
  });

  it('streams a response to a simple prompt', async () => {
    const tokens: string[] = [];
    for await (const token of provider.streamChat(
      [{ role: 'user', content: 'Dis simplement "OK".' }],
      { maxTokens: 20, temperature: 0 },
    )) {
      tokens.push(token);
    }
    expect(tokens.length).toBeGreaterThan(0);
    expect(tokens.join('').toLowerCase()).toContain('ok');
  }, 120_000);
});

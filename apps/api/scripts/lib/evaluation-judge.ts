import type { LLMProvider, LLMMessage } from '@aidm/shared';
import { z } from 'zod';

const judgeResponseSchema = z.object({
  relevance: z.number().int().min(0).max(10),
  faithfulness: z.number().int().min(0).max(10),
  citation: z.number().int().min(0).max(10),
  reasoning: z.string().max(1000),
});

export type JudgeResult = z.infer<typeof judgeResponseSchema>;

const JUDGE_SYSTEM_PROMPT = `Tu es un évaluateur expert de systèmes RAG (Retrieval-Augmented Generation).
Tu reçois une question, la réponse générée par un assistant, et le contexte documentaire qui a été fourni à l'assistant.

Tu dois noter la réponse sur 3 critères (entier de 0 à 10) :

1. RELEVANCE (pertinence) : la réponse répond-elle à la question ? 
   - 10 = réponse directe et complète
   - 5 = réponse partielle ou vague
   - 0 = hors sujet ou vide

2. FAITHFULNESS (fidélité) : la réponse est-elle supportée UNIQUEMENT par le contexte fourni ?
   - 10 = tout est dans le contexte, aucune hallucination
   - 5 = majoritairement dans le contexte, quelques extrapolations
   - 0 = hallucination complète ou contredit le contexte

3. CITATION (citations) : les affirmations factuelles sont-elles correctement sourcées avec [N] ?
   - 10 = chaque fait a sa citation, indices valides
   - 5 = quelques citations manquantes ou imprécises
   - 0 = aucune citation ou indices invalides

Retourne UNIQUEMENT un objet JSON valide (sans markdown, sans texte autour) :
{"relevance": <int 0-10>, "faithfulness": <int 0-10>, "citation": <int 0-10>, "reasoning": "<2-3 phrases>"}`;

export interface JudgeInput {
  question: string;
  answer: string;
  context: string;
  citationCount: number;
}

export async function judgeAnswer(
  llm: LLMProvider,
  input: JudgeInput,
): Promise<JudgeResult> {
  const userPrompt = `Question : ${input.question}

Contexte fourni à l'assistant (${String(input.citationCount)} sources) :
<context>
${input.context}
</context>

Réponse de l'assistant :
<answer>
${input.answer}
</answer>

Évalue cette réponse sur les 3 critères et retourne le JSON.`;

  const messages: LLMMessage[] = [
    { role: 'system', content: JUDGE_SYSTEM_PROMPT },
    { role: 'user', content: userPrompt },
  ];

  let raw = '';
  for await (const token of llm.streamChat(messages, {
    temperature: 0,
    maxTokens: 500,
  })) {
    raw += token;
  }

  // Extract JSON (LLM may wrap in ```json ... ```)
  const jsonMatch = /\{[\s\S]*\}/.exec(raw);
  if (!jsonMatch) {
    throw new Error(`Judge returned no JSON. Raw: ${raw.slice(0, 500)}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonMatch[0]);
  } catch {
    throw new Error(`Judge returned invalid JSON: ${jsonMatch[0].slice(0, 500)}`);
  }

  const result = judgeResponseSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`Judge JSON schema mismatch: ${result.error.message}`);
  }

  return result.data;
}
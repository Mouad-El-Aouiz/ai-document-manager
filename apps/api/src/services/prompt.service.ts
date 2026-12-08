import type { RagContext } from './rag.service.js';

export function buildSystemPrompt(ragContext: RagContext | null): string {
  if (!ragContext || ragContext.chunks.length === 0) {
    return `Tu es un assistant documentaire utile et concis.
Réponds en français, de manière claire et structurée.
Aucun document pertinent n'a été trouvé pour cette question. Tu peux répondre de manière générale, mais précise que tu n'as pas trouvé de source dans les documents.`;
  }

  const sourceCount = ragContext.chunks.length;
  const citationExamples = Array.from({ length: sourceCount }, (_, i) => `[${String(i + 1)}]`).join(
    ', ',
  );

  return `Tu es un assistant documentaire utile et concis. Tu réponds en français.

RÈGLES IMPORTANTES :
1. Tu dois répondre en te basant UNIQUEMENT sur le contexte fourni ci-dessous.
2. Chaque affirmation factuelle doit être suivie d'un marqueur de citation : ${citationExamples}.
3. Ne cite JAMAIS une source qui n'est pas dans le contexte (pas de [${String(sourceCount + 1)}] ou au-delà).
4. Si le contexte ne contient pas la réponse, dis-le explicitement : "Je ne trouve pas cette information dans les documents fournis."
5. N'invente rien. Si tu utilises tes connaissances générales, précise "D'après mes connaissances générales (non sourcées)…".
6. Sois concis. Pas de phrases inutiles.

Contexte documentaire :
<context>
${ragContext.formattedContext}
</context>

Réponds maintenant à la question de l'utilisateur en respectant ces règles.`;
}

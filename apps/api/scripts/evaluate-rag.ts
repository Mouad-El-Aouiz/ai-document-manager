import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { PrismaClient } from '@prisma/client';
import {
  OllamaLLMProvider,
  FakeLLMProvider,
  FakeEmbeddingProvider,
  OllamaEmbeddingProvider,
  withTenant,
  type LLMProvider,
  type EmbeddingProvider,
} from '@aidm/shared';
import { loadEnv } from '../src/config/env.js';
import { createLogger } from '../src/infra/logger.js';
import { SearchService } from '../src/services/search.service.js';
import { RagService } from '../src/services/rag.service.js';
import { ChatService } from '../src/services/chat.service.js';
import { ChatHistoryService } from '../src/services/chat-history.service.js';
import { judgeAnswer, type JudgeResult } from './lib/evaluation-judge.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

interface CliArgs {
  mock: boolean;
  output: string;
}

function parseArgs(): CliArgs {
  const args = process.argv.slice(2);
  const mock = args.includes('--mock');
  const outputIdx = args.indexOf('--output');

  let output = 'eval-report';
  if (outputIdx !== -1) {
    const next = args[outputIdx + 1];
    if (next !== undefined) {
      output = next;
    }
  }

  return { mock, output };
}

const datasetSchema = z.object({
  version: z.string(),
  questions: z.array(
    z.object({
      id: z.string(),
      question: z.string(),
      expectedKeywords: z.array(z.string()),
      expectedSourceHint: z.string().nullable(),
      category: z.string(),
      shouldSayNotInContext: z.boolean().optional(),
    }),
  ),
});

interface QuestionResult {
  id: string;
  question: string;
  category: string;
  answer: string;
  citationCount: number;
  keywordHits: number;
  expectedKeywordCount: number;
  judge: JudgeResult | null;
  judgeError: string | null;
  durationMs: number;
}

/**
 * Mock judge pour le mode --mock : retourne un JSON valide pour tester
 * la mécanique du script sans dépendre d'un vrai LLM juge.
 */
function mockJudge(): JudgeResult {
  return {
    relevance: 7,
    faithfulness: 7,
    citation: 7,
    reasoning: 'Mock judge : score fixe pour valider la mécanique du script.',
  };
}

function countKeywordHits(answer: string, keywords: string[]): number {
  if (keywords.length === 0) return 0;
  const lowerAnswer = answer.toLowerCase();
  return keywords.filter((kw) => lowerAnswer.includes(kw.toLowerCase())).length;
}

async function askChat(
  chatService: ChatService,
  ragService: RagService,
  question: string,
  orgId: string,
  userId: string,
  prisma: PrismaClient,
): Promise<{ answer: string; citations: unknown[]; context: string }> {
  const withTenantFn = <T>(
    fn: (tx: Parameters<Parameters<typeof withTenant>[2]>[0]) => Promise<T>,
  ) => withTenant(prisma, orgId, fn);

  const conversation = await chatService.resolveOrCreateConversation({
    message: question,
    organizationId: orgId,
    userId,
    withTenant: withTenantFn,
  });

  let answer = '';
  let citations: unknown[] = [];

  for await (const ev of chatService.streamChat({
    message: question,
    conversation,
    organizationId: orgId,
    useRag: true,
    withTenant: withTenantFn,
  })) {
    if (ev.type === 'token') answer += ev.token;
    else if (ev.type === 'done') citations = ev.citations;
  }

  // Contexte pour le juge (via RagService réutilisé, pas de re-instanciation)
  const ragCtx = await withTenantFn((tx) => ragService.retrieve(tx, question));
  const context = ragCtx.formattedContext;

  // Cleanup
  await withTenantFn((tx) => tx.conversation.delete({ where: { id: conversation.id } }));

  return { answer, citations, context };
}

function formatMarkdownReport(
  results: QuestionResult[],
  meta: { model: string; mock: boolean; timestamp: string; totalDurationMs: number },
): string {
  const lines: string[] = [];
  lines.push(`# Rapport d'évaluation RAG`);
  lines.push('');
  lines.push(`- **Date** : ${meta.timestamp}`);
  lines.push(`- **Modèle** : ${meta.model}${meta.mock ? ' (MOCK)' : ''}`);
  lines.push(`- **Durée totale** : ${(meta.totalDurationMs / 1000).toFixed(1)}s`);
  lines.push('');

  const validJudges = results.filter((r) => r.judge !== null);
  const avgRelevance =
    validJudges.length > 0
      ? validJudges.reduce((s, r) => s + (r.judge?.relevance ?? 0), 0) / validJudges.length
      : 0;
  const avgFaithfulness =
    validJudges.length > 0
      ? validJudges.reduce((s, r) => s + (r.judge?.faithfulness ?? 0), 0) / validJudges.length
      : 0;
  const avgCitation =
    validJudges.length > 0
      ? validJudges.reduce((s, r) => s + (r.judge?.citation ?? 0), 0) / validJudges.length
      : 0;
  const globalScore = (avgRelevance + avgFaithfulness + avgCitation) / 3;

  lines.push(`## Scores globaux (moyenne sur ${String(validJudges.length)} questions)`);
  lines.push('');
  lines.push(`| Critère | Score |`);
  lines.push(`|---|---|`);
  lines.push(`| Pertinence | ${avgRelevance.toFixed(2)} / 10 |`);
  lines.push(`| Fidélité | ${avgFaithfulness.toFixed(2)} / 10 |`);
  lines.push(`| Citations | ${avgCitation.toFixed(2)} / 10 |`);
  lines.push(`| **Global** | **${globalScore.toFixed(2)} / 10** |`);
  lines.push('');

  lines.push(`## Détail par question`);
  lines.push('');
  lines.push(`| ID | Catégorie | Pert. | Fid. | Cit. | Keywords | Durée |`);
  lines.push(`|---|---|---|---|---|---|---|`);
  for (const r of results) {
    const kw =
      r.expectedKeywordCount > 0
        ? `${String(r.keywordHits)}/${String(r.expectedKeywordCount)}`
        : '—';
    if (r.judge) {
      lines.push(
        `| ${r.id} | ${r.category} | ${String(r.judge.relevance)} | ${String(r.judge.faithfulness)} | ${String(r.judge.citation)} | ${kw} | ${(r.durationMs / 1000).toFixed(1)}s |`,
      );
    } else {
      lines.push(
        `| ${r.id} | ${r.category} | ERR | ERR | ERR | ${kw} | ${(r.durationMs / 1000).toFixed(1)}s |`,
      );
    }
  }
  lines.push('');

  const failures = results.filter((r) => r.judge === null);
  if (failures.length > 0) {
    lines.push(`## Échecs`);
    lines.push('');
    for (const f of failures) {
      lines.push(`- **${f.id}** : ${f.judgeError ?? 'unknown error'}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

async function main(): Promise<void> {
  const args = parseArgs();
  const env = loadEnv();
  const logger = createLogger(env);
  logger.level = 'warn';

  console.log(`▶ Mode: ${args.mock ? 'MOCK (FakeLLM)' : 'REAL (Ollama)'}`);
  console.log(`▶ Modèle: ${env.OLLAMA_LLM_MODEL}`);

  const datasetPath = join(__dirname, 'fixtures', 'rag-eval-dataset.json');
  const rawDataset = JSON.parse(readFileSync(datasetPath, 'utf-8')) as unknown;
  const dataset = datasetSchema.parse(rawDataset);
  console.log(`▶ Dataset: ${String(dataset.questions.length)} questions (v${dataset.version})`);

  const prismaUrl = process.env.DATABASE_URL_MIGRATE;
  if (!prismaUrl) throw new Error('DATABASE_URL_MIGRATE required for eval');
  const prisma = new PrismaClient({ datasourceUrl: prismaUrl });

  const llm: LLMProvider = args.mock
    ? new FakeLLMProvider()
    : new OllamaLLMProvider({
        url: env.OLLAMA_URL,
        modelName: env.OLLAMA_LLM_MODEL,
        timeoutMs: 120_000,
      });

  const embedding: EmbeddingProvider = args.mock
    ? new FakeEmbeddingProvider(768)
    : new OllamaEmbeddingProvider({
        url: env.OLLAMA_URL,
        modelName: env.EMBEDDING_MODEL,
        dimension: env.EMBEDDING_DIMENSION,
      });

  const searchService = new SearchService(embedding);
  const ragService = new RagService(searchService, env);
  const historyService = new ChatHistoryService(llm, logger, env);
  const chatService = new ChatService(llm, ragService, historyService);

  const org = await prisma.organization.findUniqueOrThrow({ where: { slug: 'acme-corp' } });
  const user = await prisma.user.findUniqueOrThrow({ where: { email: 'alice@acme.com' } });

  console.log(`▶ Org: ${org.name} | User: ${user.email}`);
  console.log('');

  const results: QuestionResult[] = [];
  const startTime = Date.now();

  for (const q of dataset.questions) {
    process.stdout.write(`  [${q.id}] `);
    const qStart = Date.now();

    try {
      const { answer, citations, context } = await askChat(
        chatService,
        ragService,
        q.question,
        org.id,
        user.id,
        prisma,
      );
      const durationMs = Date.now() - qStart;

      const keywordHits = countKeywordHits(answer, q.expectedKeywords);

      let judge: JudgeResult | null = null;
      let judgeError: string | null = null;

      if (args.mock) {
        // En mode mock, on utilise un juge fixe pour tester la mécanique.
        judge = mockJudge();
      } else {
        try {
          judge = await judgeAnswer(llm, {
            question: q.question,
            answer,
            context,
            citationCount: citations.length,
          });
        } catch (error: unknown) {
          judgeError = error instanceof Error ? error.message : 'unknown';
        }
      }

      results.push({
        id: q.id,
        question: q.question,
        category: q.category,
        answer,
        citationCount: citations.length,
        keywordHits,
        expectedKeywordCount: q.expectedKeywords.length,
        judge,
        judgeError,
        durationMs,
      });

      const judgeLabel = judge
        ? `R=${String(judge.relevance)} F=${String(judge.faithfulness)} C=${String(judge.citation)}`
        : 'ERR';
      console.log(`${judgeLabel} (${(durationMs / 1000).toFixed(1)}s)`);
    } catch (error: unknown) {
      const durationMs = Date.now() - qStart;
      const msg = error instanceof Error ? error.message : 'unknown';
      console.log(`FAIL (${msg.slice(0, 80)})`);
      results.push({
        id: q.id,
        question: q.question,
        category: q.category,
        answer: '',
        citationCount: 0,
        keywordHits: 0,
        expectedKeywordCount: q.expectedKeywords.length,
        judge: null,
        judgeError: msg,
        durationMs,
      });
    }
  }

  const totalDurationMs = Date.now() - startTime;

  const timestamp = new Date().toISOString();
  const reportDir = join(__dirname, '..', '..', '..', 'eval-reports');
  mkdirSync(reportDir, { recursive: true });

  const reportBase = join(reportDir, `${args.output}-${timestamp.replace(/[:.]/g, '-')}`);

  writeFileSync(
    `${reportBase}.json`,
    JSON.stringify(
      {
        meta: {
          model: env.OLLAMA_LLM_MODEL,
          mock: args.mock,
          timestamp,
          totalDurationMs,
          datasetVersion: dataset.version,
        },
        results,
      },
      null,
      2,
    ),
  );

  writeFileSync(
    `${reportBase}.md`,
    formatMarkdownReport(results, {
      model: env.OLLAMA_LLM_MODEL,
      mock: args.mock,
      timestamp,
      totalDurationMs,
    }),
  );

  const valid = results.filter((r) => r.judge !== null);
  const avg =
    valid.length > 0
      ? valid.reduce(
          (s, r) =>
            s +
            ((r.judge?.relevance ?? 0) + (r.judge?.faithfulness ?? 0) + (r.judge?.citation ?? 0)) /
              3,
          0,
        ) / valid.length
      : 0;

  console.log('');
  console.log(`✅ Rapport écrit : ${reportBase}.{json,md}`);
  console.log(
    `📊 Score global : ${avg.toFixed(2)}/10 sur ${String(valid.length)}/${String(results.length)} questions`,
  );

  await prisma.$disconnect();

  if (avg < 5) {
    console.error('❌ Score global < 5/10');
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});

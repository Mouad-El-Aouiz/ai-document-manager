export interface SnippetResult {
  snippet: string;          // HTML échappé, avec <mark> autour des matches
  snippetStartOffset: number;
  snippetEndOffset: number;
  hasHighlight: boolean;
}

export interface HighlightOptions {
  windowSize?: number;   // chars autour du premier match (défaut 160)
  minWordLength?: number; // ignorer les mots < 3 chars (défaut 3)
}

const DEFAULT_WINDOW = 160;
const DEFAULT_MIN_WORD = 3;
const ELLIPSIS = '…';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractWords(query: string, minLength: number): string[] {
  return query
    .split(/[\s\p{P}]+/u)
    .map((w) => w.trim())
    .filter((w) => w.length >= minLength);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Trouve la meilleure fenêtre de contexte autour du premier match, l'ajuste
 * aux frontières de mots, échappe le HTML, entoure les matches de <mark>.
 * Retourne les offsets absolus (dans le contenu ORIGINAL, pas le snippet).
 */
export function generateSnippet(
  content: string,
  query: string,
  options: HighlightOptions = {},
): SnippetResult {
  const windowSize = options.windowSize ?? DEFAULT_WINDOW;
  const minWord = options.minWordLength ?? DEFAULT_MIN_WORD;
  const totalLength = content.length;

  const words = extractWords(query, minWord);

  // 1. Si aucun mot exploitable → snippet tronqué sans highlight
  if (words.length === 0) {
    const end = Math.min(totalLength, windowSize);
    const raw = content.slice(0, end);
    const suffix = end < totalLength ? ELLIPSIS : '';
    return {
      snippet: escapeHtml(raw) + suffix,
      snippetStartOffset: 0,
      snippetEndOffset: end,
      hasHighlight: false,
    };
  }

  // 2. Construire la regex (échappée, case-insensitive)
  const pattern = new RegExp(
    `\\b(${words.map(escapeRegex).join('|')})\\b`,
    'i',
  );
  const firstMatch = pattern.exec(content);

  // 3. Pas de match → snippet tronqué depuis le début
  if (!firstMatch) {
    const end = Math.min(totalLength, windowSize);
    const raw = content.slice(0, end);
    const suffix = end < totalLength ? ELLIPSIS : '';
    return {
      snippet: escapeHtml(raw) + suffix,
      snippetStartOffset: 0,
      snippetEndOffset: end,
      hasHighlight: false,
    };
  }

  const matchStart = firstMatch.index;
  const matchLength = firstMatch[0].length;

  // 4. Calculer la fenêtre (match + windowSize/2 avant + windowSize/2 après)
  const halfWindow = Math.floor(windowSize / 2);
  let start = Math.max(0, matchStart - halfWindow);
  let end = Math.min(totalLength, matchStart + matchLength + halfWindow);

  // 5. Ajuster aux frontières de mots
  if (start > 0) {
    const nextSpace = content.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace < matchStart) start = nextSpace + 1;
  }
  if (end < totalLength) {
    const prevSpace = content.lastIndexOf(' ', end);
    if (prevSpace > matchStart + matchLength) end = prevSpace;
  }

  const rawSnippet = content.slice(start, end);
  const prefix = start > 0 ? ELLIPSIS : '';
  const suffix = end < totalLength ? ELLIPSIS : '';

  // 6. Échapper, puis wrapper les matches
  const escaped = escapeHtml(rawSnippet);
  const highlightRegex = new RegExp(
    `\\b(${words.map((w) => escapeRegex(escapeHtml(w))).join('|')})\\b`,
    'gi',
  );
  const withMarks = escaped.replace(highlightRegex, '<mark>$1</mark>');

  return {
    snippet: `${prefix}${withMarks}${suffix}`,
    snippetStartOffset: start,
    snippetEndOffset: end,
    hasHighlight: pattern.test(rawSnippet),
  };
}
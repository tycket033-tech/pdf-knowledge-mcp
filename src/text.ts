const WORD_PATTERN = /\/?[a-zA-Z][a-zA-Z0-9_.:-]*|[0-9]+(?:\.[0-9]+)?/g;
const HAN_PATTERN = /[\u3400-\u9fff]+/gu;

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "how",
  "in",
  "into",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "to",
  "with",
  "when",
  "which",
  "why",
  "怎么",
  "如何",
  "什么",
]);

export interface TextChunk {
  text: string;
  charStart: number;
  charEnd: number;
}

export function normalizeText(text: string): string {
  return text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

export function stripHtml(html: string): string {
  return normalizeText(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<\/(?:p|div|section|article|header|footer|li|tr|h[1-6])>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'"),
  );
}

export function splitIntoChunks(text: string, chunkSize: number, chunkOverlap: number): TextChunk[] {
  const normalized = normalizeText(text);
  if (!normalized) {
    return [];
  }

  const chunks: TextChunk[] = [];
  let start = 0;

  while (start < normalized.length) {
    const maxEnd = Math.min(normalized.length, start + chunkSize);
    const end = chooseChunkEnd(normalized, start, maxEnd, chunkSize);
    const rawChunk = normalized.slice(start, end);
    const leadingWhitespace = rawChunk.match(/^\s*/)?.[0].length ?? 0;
    const trailingWhitespace = rawChunk.match(/\s*$/)?.[0].length ?? 0;
    const textStart = start + leadingWhitespace;
    const textEnd = Math.max(textStart, end - trailingWhitespace);
    const chunkText = normalized.slice(textStart, textEnd);

    if (chunkText) {
      chunks.push({
        text: chunkText,
        charStart: textStart,
        charEnd: textEnd,
      });
    }

    if (end >= normalized.length) {
      break;
    }

    start = Math.max(end - chunkOverlap, start + 1);
  }

  return chunks;
}

export function tokenize(text: string): string[] {
  const normalized = text.toLowerCase();
  const tokens: string[] = [];

  for (const match of normalized.matchAll(WORD_PATTERN)) {
    const token = match[0];
    addToken(tokens, token);
    if (token.startsWith("/") && token.length > 1) {
      addToken(tokens, token.slice(1));
    }
  }

  for (const match of normalized.matchAll(HAN_PATTERN)) {
    const chars = Array.from(match[0]);
    for (const char of chars) {
      addToken(tokens, char);
    }
    for (let index = 0; index < chars.length - 1; index += 1) {
      addToken(tokens, `${chars[index]}${chars[index + 1]}`);
    }
  }

  return tokens;
}

export function termFrequency(tokens: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const token of tokens) {
    counts[token] = (counts[token] ?? 0) + 1;
  }
  return counts;
}

export function excerpt(text: string, queryTokens: string[], maxChars = 420): string {
  if (text.length <= maxChars) {
    return text;
  }

  const lower = text.toLowerCase();
  const firstMatch = queryTokens
    .map((token) => lower.indexOf(token.toLowerCase()))
    .filter((index) => index >= 0)
    .sort((left, right) => left - right)[0];

  const center = firstMatch ?? 0;
  const start = Math.max(0, center - Math.floor(maxChars / 3));
  const end = Math.min(text.length, start + maxChars);
  const prefix = start > 0 ? "..." : "";
  const suffix = end < text.length ? "..." : "";
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

export function extractRelevantSentences(text: string, queryTokens: string[], maxSentences: number): string[] {
  const sentences = text
    .split(/(?<=[。！？.!?])\s+|\n+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean);

  const scored = sentences.map((sentence, index) => ({
    sentence,
    index,
    score: scoreSentence(sentence, queryTokens),
  }));

  const selected = scored
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, maxSentences)
    .sort((left, right) => left.index - right.index)
    .map((item) => item.sentence);

  if (selected.length > 0) {
    return selected;
  }

  return [excerpt(text, queryTokens, 360)];
}

function chooseChunkEnd(text: string, start: number, maxEnd: number, chunkSize: number): number {
  if (maxEnd >= text.length) {
    return text.length;
  }

  const minEnd = start + Math.floor(chunkSize * 0.55);
  const candidates = ["\n\n", "\n", "。", ".", "；", ";", "，", ",", " "];
  for (const delimiter of candidates) {
    const index = text.lastIndexOf(delimiter, maxEnd);
    if (index >= minEnd) {
      return index + delimiter.length;
    }
  }

  return maxEnd;
}

function addToken(tokens: string[], token: string): void {
  const trimmed = token.trim().toLowerCase();
  if (!trimmed || STOP_WORDS.has(trimmed)) {
    return;
  }

  tokens.push(trimmed);
}

function scoreSentence(sentence: string, queryTokens: string[]): number {
  const lower = sentence.toLowerCase();
  let score = 0;
  for (const token of new Set(queryTokens)) {
    if (lower.includes(token.toLowerCase())) {
      score += token.length > 1 ? 2 : 1;
    }
  }
  return score;
}

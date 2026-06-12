import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { getStorePath } from "./config.js";
import { excerpt, normalizeText, splitIntoChunks, stripHtml, termFrequency, tokenize } from "./text.js";
import type {
  IngestDocumentInput,
  KnowledgeChunk,
  KnowledgeDocument,
  KnowledgeIndex,
  SearchKnowledgeInput,
  SearchResult,
} from "./types.js";

export async function ingestDocument(input: IngestDocumentInput): Promise<{
  storePath: string;
  document: KnowledgeDocument;
  chunksAdded: number;
  chunksTotal: number;
  replacedDocuments: number;
}> {
  const storePath = getStorePath();
  const index = await loadIndex(storePath);
  const content = await loadInputContent(input);
  const normalizedContent = normalizeText(content);
  if (!normalizedContent) {
    throw new Error("Cannot ingest an empty document.");
  }

  const source = input.source?.trim() || (input.filePath ? path.resolve(input.filePath) : `inline:${hashText(normalizedContent).slice(0, 12)}`);
  const title = input.title?.trim() || (input.filePath ? path.basename(input.filePath) : source);
  const contentHash = hashText(normalizedContent);
  const now = new Date().toISOString();
  let replacedDocuments = 0;

  if (input.replaceExisting) {
    const removedDocumentIds = new Set(index.documents.filter((document) => document.source === source).map((document) => document.id));
    replacedDocuments = removedDocumentIds.size;
    if (removedDocumentIds.size > 0) {
      index.documents = index.documents.filter((document) => !removedDocumentIds.has(document.id));
      index.chunks = index.chunks.filter((chunk) => !removedDocumentIds.has(chunk.documentId));
    }
  }

  const documentId = uniqueId(index.documents.map((document) => document.id), `doc-${hashText(`${source}\0${contentHash}`).slice(0, 16)}`);
  const textChunks = splitIntoChunks(normalizedContent, input.chunkSize, input.chunkOverlap);
  if (textChunks.length === 0) {
    throw new Error("Document did not produce any searchable chunks.");
  }

  const chunks: KnowledgeChunk[] = textChunks.map((chunk, chunkIndex) => {
    const tokens = tokenize(chunk.text);
    const tf = termFrequency(tokens);
    return {
      id: `${documentId}-${chunkIndex + 1}`,
      documentId,
      chunkIndex,
      title,
      source,
      tags: input.tags,
      text: chunk.text,
      tokens,
      termFrequency: tf,
      norm: vectorNorm(Object.values(tf)),
      charStart: chunk.charStart,
      charEnd: chunk.charEnd,
      createdAt: now,
    };
  });

  const document: KnowledgeDocument = {
    id: documentId,
    title,
    source,
    tags: input.tags,
    createdAt: now,
    updatedAt: now,
    contentHash,
    chunkIds: chunks.map((chunk) => chunk.id),
  };

  index.documents.push(document);
  index.chunks.push(...chunks);
  rebuildDocumentFrequency(index);
  await saveIndex(storePath, index);

  return {
    storePath,
    document,
    chunksAdded: chunks.length,
    chunksTotal: index.chunks.length,
    replacedDocuments,
  };
}

export async function searchKnowledge(input: SearchKnowledgeInput): Promise<{
  storePath: string;
  totalChunks: number;
  results: SearchResult[];
  queryTokens: string[];
}> {
  const storePath = getStorePath();
  const index = await loadIndex(storePath);
  const queryTokens = tokenize(input.query);
  const queryTf = termFrequency(queryTokens);
  const filters = new Set(input.tags?.map((tag) => tag.toLowerCase()));
  const candidates = filters.size > 0 ? index.chunks.filter((chunk) => hasAllTags(chunk.tags, filters)) : index.chunks;

  const results = candidates
    .map((chunk) => scoreChunk(index, chunk, queryTf, input.query))
    .filter((result): result is SearchResult => result !== null)
    .sort((left, right) => right.score - left.score || left.chunk.chunkIndex - right.chunk.chunkIndex)
    .slice(0, input.limit);

  return {
    storePath,
    totalChunks: index.chunks.length,
    results,
    queryTokens,
  };
}

export async function loadIndex(storePath = getStorePath()): Promise<KnowledgeIndex> {
  try {
    const raw = await readFile(storePath, "utf8");
    return normalizeIndex(JSON.parse(raw) as KnowledgeIndex);
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "ENOENT") {
      return createEmptyIndex();
    }

    throw error;
  }
}

export async function saveIndex(storePath: string, index: KnowledgeIndex): Promise<void> {
  await mkdir(path.dirname(storePath), { recursive: true });
  index.updatedAt = new Date().toISOString();
  await writeFile(storePath, `${JSON.stringify(index, null, 2)}\n`, "utf8");
}

export function createEmptyIndex(): KnowledgeIndex {
  const now = new Date().toISOString();
  return {
    version: 1,
    createdAt: now,
    updatedAt: now,
    documents: [],
    chunks: [],
    documentFrequency: {},
    totalChunks: 0,
  };
}

export function formatSearchResult(result: SearchResult, queryTokens: string[]): {
  score: number;
  documentId: string;
  chunkId: string;
  chunkIndex: number;
  title: string;
  source: string;
  tags: string[];
  charRange: { start: number; end: number };
  matchedTerms: string[];
  excerpt: string;
} {
  return {
    score: Number(result.score.toFixed(4)),
    documentId: result.chunk.documentId,
    chunkId: result.chunk.id,
    chunkIndex: result.chunk.chunkIndex,
    title: result.chunk.title,
    source: result.chunk.source,
    tags: result.chunk.tags,
    charRange: {
      start: result.chunk.charStart,
      end: result.chunk.charEnd,
    },
    matchedTerms: result.matchedTerms,
    excerpt: excerpt(result.chunk.text, queryTokens),
  };
}

async function loadInputContent(input: IngestDocumentInput): Promise<string> {
  if (input.content !== undefined) {
    return input.content;
  }

  if (!input.filePath) {
    throw new Error("Either content or filePath is required.");
  }

  const resolvedPath = path.resolve(input.filePath);
  const raw = await readFile(resolvedPath, "utf8");
  const extension = path.extname(resolvedPath).toLowerCase();
  if (extension === ".html" || extension === ".htm") {
    return stripHtml(raw);
  }

  return raw;
}

function normalizeIndex(index: KnowledgeIndex): KnowledgeIndex {
  if (index.version !== 1) {
    throw new Error(`Unsupported knowledge index version: ${String(index.version)}`);
  }

  index.documents ??= [];
  index.chunks ??= [];
  rebuildDocumentFrequency(index);
  return index;
}

function rebuildDocumentFrequency(index: KnowledgeIndex): void {
  const df: Record<string, number> = {};
  for (const chunk of index.chunks) {
    for (const token of new Set(chunk.tokens)) {
      df[token] = (df[token] ?? 0) + 1;
    }
  }

  index.documentFrequency = df;
  index.totalChunks = index.chunks.length;
}

function scoreChunk(index: KnowledgeIndex, chunk: KnowledgeChunk, queryTf: Record<string, number>, rawQuery: string): SearchResult | null {
  const queryTerms = Object.keys(queryTf);
  if (queryTerms.length === 0) {
    return null;
  }

  let dot = 0;
  let queryNorm = 0;
  let chunkNorm = 0;
  const matchedTerms: string[] = [];
  const terms = new Set([...queryTerms, ...Object.keys(chunk.termFrequency)]);

  for (const term of terms) {
    const idf = inverseDocumentFrequency(index, term);
    const queryWeight = weight(queryTf[term] ?? 0, idf);
    const chunkWeight = weight(chunk.termFrequency[term] ?? 0, idf);
    dot += queryWeight * chunkWeight;
    queryNorm += queryWeight * queryWeight;
    chunkNorm += chunkWeight * chunkWeight;

    if ((queryTf[term] ?? 0) > 0 && (chunk.termFrequency[term] ?? 0) > 0) {
      matchedTerms.push(term);
    }
  }

  if (dot <= 0 || queryNorm <= 0 || chunkNorm <= 0) {
    return null;
  }

  let score = dot / (Math.sqrt(queryNorm) * Math.sqrt(chunkNorm));
  const query = rawQuery.trim().toLowerCase();
  if (query && chunk.text.toLowerCase().includes(query)) {
    score += 0.12;
  }

  return {
    chunk,
    score,
    matchedTerms: matchedTerms.sort(),
  };
}

function inverseDocumentFrequency(index: KnowledgeIndex, term: string): number {
  return Math.log((1 + index.totalChunks) / (1 + (index.documentFrequency[term] ?? 0))) + 1;
}

function weight(termCount: number, idf: number): number {
  return termCount > 0 ? (1 + Math.log(termCount)) * idf : 0;
}

function vectorNorm(values: number[]): number {
  return Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
}

function hasAllTags(chunkTags: string[], filters: Set<string>): boolean {
  const available = new Set(chunkTags.map((tag) => tag.toLowerCase()));
  for (const tag of filters) {
    if (!available.has(tag)) {
      return false;
    }
  }
  return true;
}

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function uniqueId(existingIds: string[], baseId: string): string {
  const existing = new Set(existingIds);
  if (!existing.has(baseId)) {
    return baseId;
  }

  let suffix = 2;
  while (existing.has(`${baseId}-${suffix}`)) {
    suffix += 1;
  }
  return `${baseId}-${suffix}`;
}

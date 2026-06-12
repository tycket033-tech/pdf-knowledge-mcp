import { z } from "zod";
import { ingestDocument, searchKnowledge, formatSearchResult } from "./knowledge-store.js";
import { extractRelevantSentences } from "./text.js";

const TagsArg = z.array(z.string().min(1)).optional().default([]).describe("Optional tags for classifying or filtering knowledge, such as parsing, rendering, font, ocr, pdfa, signature.");

export const IngestDocumentArgs = z.object({
  content: z.string().optional().describe("Raw text or Markdown content to ingest. Use this or filePath."),
  filePath: z.string().min(1).optional().describe("Path to a UTF-8 text, Markdown, JSON, or HTML document. Relative paths are resolved from the MCP server process cwd."),
  title: z.string().min(1).optional().describe("Human readable title. Defaults to the file name or source."),
  source: z.string().min(1).optional().describe("Stable source identifier, such as a file path, URL, note id, or repository path."),
  tags: TagsArg,
  chunkSize: z.number().int().min(300).max(12000).optional().default(1800).describe("Approximate maximum characters per chunk."),
  chunkOverlap: z.number().int().min(0).max(3000).optional().default(200).describe("Approximate overlapping characters between adjacent chunks."),
  replaceExisting: z.boolean().optional().default(true).describe("Replace existing documents with the same source before ingesting."),
});

export const SearchKnowledgeArgs = z.object({
  query: z.string().min(1).describe("PDF development question, keyword, API name, error symptom, or concept to search for."),
  limit: z.number().int().min(1).max(30).optional().default(8).describe("Maximum number of chunks to return."),
  tags: z.array(z.string().min(1)).optional().describe("Only search chunks that contain all of these tags."),
});

export const AskPdfExpertArgs = z.object({
  question: z.string().min(1).describe("PDF development question to answer with retrieved local knowledge."),
  limit: z.number().int().min(1).max(12).optional().default(5).describe("Maximum number of retrieved chunks to use."),
  tags: z.array(z.string().min(1)).optional().describe("Only use chunks that contain all of these tags."),
  maxContextChars: z.number().int().min(1000).max(30000).optional().default(8000).describe("Maximum retrieved context characters to include in the answer."),
});

export type IngestDocumentArgsInput = z.infer<typeof IngestDocumentArgs>;
export type SearchKnowledgeArgsInput = z.infer<typeof SearchKnowledgeArgs>;
export type AskPdfExpertArgsInput = z.infer<typeof AskPdfExpertArgs>;

export async function runIngestDocument(args: unknown): Promise<string> {
  const input = IngestDocumentArgs.parse(args);
  validateIngestInput(input);
  const result = await ingestDocument({
    ...input,
    tags: normalizeTags(input.tags),
  });

  return json({
    ok: true,
    storePath: result.storePath,
    document: result.document,
    chunksAdded: result.chunksAdded,
    chunksTotal: result.chunksTotal,
    replacedDocuments: result.replacedDocuments,
  });
}

export async function runSearchKnowledge(args: unknown): Promise<string> {
  const input = SearchKnowledgeArgs.parse(args);
  const result = await searchKnowledge({
    ...input,
    tags: input.tags ? normalizeTags(input.tags) : undefined,
  });

  return json({
    query: input.query,
    storePath: result.storePath,
    totalChunks: result.totalChunks,
    returned: result.results.length,
    results: result.results.map((searchResult) => formatSearchResult(searchResult, result.queryTokens)),
  });
}

export async function runAskPdfExpert(args: unknown): Promise<string> {
  const input = AskPdfExpertArgs.parse(args);
  const result = await searchKnowledge({
    query: input.question,
    limit: input.limit,
    tags: input.tags ? normalizeTags(input.tags) : undefined,
  });

  if (result.results.length === 0) {
    return isChinese(input.question)
      ? `知识库中没有找到与“${input.question}”相关的 PDF 开发经验。可以先用 ingest_document 导入解析、渲染、字体、OCR、签名等经验文档。`
      : `No PDF development knowledge was found for "${input.question}". Ingest relevant notes first with ingest_document.`;
  }

  return buildAnswer(input, result);
}

function buildAnswer(input: AskPdfExpertArgsInput, result: Awaited<ReturnType<typeof searchKnowledge>>): string {
  const chinese = isChinese(input.question);
  const lines: string[] = [];
  let usedChars = 0;

  if (chinese) {
    lines.push(`问题：${input.question}`, "", "基于知识库检索结果的回答：");
  } else {
    lines.push(`Question: ${input.question}`, "", "Answer from retrieved local knowledge:");
  }

  for (const [index, searchResult] of result.results.entries()) {
    if (usedChars >= input.maxContextChars) {
      break;
    }

    const remaining = input.maxContextChars - usedChars;
    const sentences = extractRelevantSentences(searchResult.chunk.text.slice(0, remaining), result.queryTokens, 2);
    const citation = `[${index + 1}] ${searchResult.chunk.title} (${searchResult.chunk.source})`;
    if (chinese) {
      lines.push("", `${index + 1}. ${sentences.join(" ")}`, `   来源：${citation}`);
    } else {
      lines.push("", `${index + 1}. ${sentences.join(" ")}`, `   Source: ${citation}`);
    }

    usedChars += sentences.join("\n").length;
  }

  lines.push("", chinese ? "可追溯来源：" : "Sources:");
  for (const [index, searchResult] of result.results.entries()) {
    lines.push(
      chinese
        ? `- [${index + 1}] ${searchResult.chunk.title} | ${searchResult.chunk.source} | score=${searchResult.score.toFixed(4)} | chunk=${searchResult.chunk.chunkIndex}`
        : `- [${index + 1}] ${searchResult.chunk.title} | ${searchResult.chunk.source} | score=${searchResult.score.toFixed(4)} | chunk=${searchResult.chunk.chunkIndex}`,
    );
  }

  return lines.join("\n");
}

function normalizeTags(tags: string[]): string[] {
  return [...new Set(tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean))];
}

function validateIngestInput(input: IngestDocumentArgsInput): void {
  if (!input.content && !input.filePath) {
    throw new Error("Either content or filePath is required.");
  }

  if (input.chunkOverlap >= input.chunkSize) {
    throw new Error("chunkOverlap must be smaller than chunkSize.");
  }
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function isChinese(text: string): boolean {
  return /[\u3400-\u9fff]/u.test(text);
}

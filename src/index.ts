#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  AskPdfExpertArgs,
  IngestDocumentArgs,
  SearchKnowledgeArgs,
  runAskPdfExpert,
  runIngestDocument,
  runSearchKnowledge,
} from "./tools.js";

const server = new McpServer({
  name: "pdf-knowledge-mcp",
  version: "0.1.0",
});

server.tool(
  "ingest_document",
  "Ingest a PDF development experience document into the local RAG knowledge base. The server chunks, vectorizes, indexes, and persists the content locally.",
  IngestDocumentArgs.shape,
  async (args) => textContent(await runIngestDocument(args)),
);

server.tool(
  "search_knowledge",
  "Search the local PDF development knowledge base with semantic-style TF-IDF vector retrieval and return ranked chunks with source references.",
  SearchKnowledgeArgs.shape,
  async (args) => textContent(await runSearchKnowledge(args)),
);

server.tool(
  "ask_pdf_expert",
  "Answer a PDF development question by retrieving relevant local knowledge first and returning an answer with citations.",
  AskPdfExpertArgs.shape,
  async (args) => textContent(await runAskPdfExpert(args)),
);

const transport = new StdioServerTransport();
await server.connect(transport);

function textContent(text: string) {
  return {
    content: [
      {
        type: "text" as const,
        text,
      },
    ],
  };
}

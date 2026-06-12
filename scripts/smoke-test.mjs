import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const projectRoot = path.resolve(import.meta.dirname, "..");

async function main() {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "pdf-knowledge-mcp-"));
  const storePath = path.join(tempDir, "knowledge.json");
  process.env.PDF_KNOWLEDGE_STORE_PATH = storePath;

  try {
    const tools = await import(pathToFileURL(path.join(projectRoot, "dist", "tools.js")).href);

    const ingestParsing = JSON.parse(
      await tools.runIngestDocument({
        title: "PDF text extraction notes",
        source: "fixture://text-extraction",
        tags: ["parsing", "text"],
        content:
          "When extracting text from PDF content streams, do not assume drawing order equals reading order. " +
          "Use text matrices, glyph positions, marked content, and font encodings. ToUnicode CMaps are essential " +
          "for reliable Unicode output, especially for embedded subset fonts.",
        chunkSize: 400,
        chunkOverlap: 40,
      }),
    );

    assert(ingestParsing.ok === true, "ingest should succeed");
    assert(ingestParsing.chunksAdded >= 1, "ingest should create chunks");

    await tools.runIngestDocument({
      title: "PDF rendering notes",
      source: "fixture://rendering",
      tags: ["rendering", "performance"],
      content:
        "For PDF rendering performance, cache decoded images, parsed fonts, color spaces, and transparency groups. " +
        "Large pages should render tile by tile with cancellation checkpoints. Avoid sharing mutable page render state " +
        "across threads unless the underlying PDF library explicitly supports it.",
      chunkSize: 400,
      chunkOverlap: 40,
    });

    const search = JSON.parse(
      await tools.runSearchKnowledge({
        query: "ToUnicode font extraction",
        limit: 3,
      }),
    );

    assert(search.returned > 0, "search should return results");
    assert(/ToUnicode|Unicode|font/i.test(search.results[0].excerpt), "search result should mention relevant extraction details");

    const filtered = JSON.parse(
      await tools.runSearchKnowledge({
        query: "tile cache performance",
        tags: ["rendering"],
        limit: 3,
      }),
    );
    assert(filtered.returned > 0, "tag-filtered search should return rendering result");
    assert(filtered.results[0].tags.includes("rendering"), "filtered result should include requested tag");

    const answer = await tools.runAskPdfExpert({
      question: "How should I handle fonts when extracting PDF text?",
      limit: 2,
    });
    assert(answer.includes("Source:") || answer.includes("来源："), "answer should include citations");
    assert(/ToUnicode|font|Unicode/i.test(answer), "answer should use retrieved context");

    await verifyMcpStarts(storePath);

    console.log("Smoke tests passed: ingest, local vector search, RAG answer, tag filtering, and MCP startup verified.");
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function verifyMcpStarts(storePath) {
  const child = spawn(process.execPath, ["dist/index.js"], {
    cwd: projectRoot,
    env: {
      ...process.env,
      PDF_KNOWLEDGE_STORE_PATH: storePath,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });

  const request = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: {
        name: "pdf-knowledge-mcp-smoke-test",
        version: "0.1.0",
      },
    },
  };

  child.stdin.write(`${JSON.stringify(request)}\n`);

  const response = await readOneJsonLine(child.stdout, 5000);
  assert(response.result?.serverInfo?.name === "pdf-knowledge-mcp", `unexpected initialize response: ${JSON.stringify(response)}`);

  child.kill();
  await once(child, "close");

  if (stderr.trim()) {
    console.error(stderr.trim());
  }
}

async function readOneJsonLine(stream, timeoutMs) {
  stream.setEncoding("utf8");
  let buffer = "";

  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("timed out waiting for MCP initialize response"));
    }, timeoutMs);

    function onData(chunk) {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline < 0) {
        return;
      }

      const line = buffer.slice(0, newline).trim();
      if (!line) {
        return;
      }

      cleanup();
      resolve(JSON.parse(line));
    }

    function onError(error) {
      cleanup();
      reject(error);
    }

    function cleanup() {
      clearTimeout(timer);
      stream.off("data", onData);
      stream.off("error", onError);
    }

    stream.on("data", onData);
    stream.on("error", onError);
  });
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

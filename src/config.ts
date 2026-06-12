import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_STORE_PATH = path.resolve(moduleDir, "..", "data", "pdf-knowledge-index.json");

export function getStorePath(): string {
  const configured = process.env.PDF_KNOWLEDGE_STORE_PATH?.trim();
  if (!configured) {
    return DEFAULT_STORE_PATH;
  }

  return path.resolve(configured);
}

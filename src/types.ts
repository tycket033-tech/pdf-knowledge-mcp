export interface KnowledgeDocument {
  id: string;
  title: string;
  source: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  contentHash: string;
  chunkIds: string[];
}

export interface KnowledgeChunk {
  id: string;
  documentId: string;
  chunkIndex: number;
  title: string;
  source: string;
  tags: string[];
  text: string;
  tokens: string[];
  termFrequency: Record<string, number>;
  norm: number;
  charStart: number;
  charEnd: number;
  createdAt: string;
}

export interface KnowledgeIndex {
  version: 1;
  createdAt: string;
  updatedAt: string;
  documents: KnowledgeDocument[];
  chunks: KnowledgeChunk[];
  documentFrequency: Record<string, number>;
  totalChunks: number;
}

export interface IngestDocumentInput {
  content?: string;
  filePath?: string;
  title?: string;
  source?: string;
  tags: string[];
  chunkSize: number;
  chunkOverlap: number;
  replaceExisting: boolean;
}

export interface SearchKnowledgeInput {
  query: string;
  limit: number;
  tags?: string[];
}

export interface AskPdfExpertInput {
  question: string;
  limit: number;
  tags?: string[];
  maxContextChars: number;
}

export interface SearchResult {
  chunk: KnowledgeChunk;
  score: number;
  matchedTerms: string[];
}

import type { Document } from "@langchain/core/documents";
import { embedDocuments } from "../retrieval/vectorStoreLoader/embeddings.js";

// Errors propagate on purpose: a failed embedding call must fail ingestion,
// never silently store vectors that carry no meaning.
export async function generateEmbeddings(chunks: Document[]): Promise<Document[]> {
  const vectors = await embedDocuments(chunks.map((chunk) => chunk.pageContent));
  return chunks.map((chunk, i) => ({
    ...chunk,
    metadata: { ...chunk.metadata, embedding: vectors[i] },
  }));
}

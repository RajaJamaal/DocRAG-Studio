import type { Document } from "@langchain/core/documents";
import { loadVectorStore } from "../retrieval/vectorStoreLoader/index.js";

export async function storeEmbeddings(chunks: Document[], tenantId: string) {
  const store = await loadVectorStore(tenantId);
  // Recorded on every chunk as well, so a misrouted chunk can be detected in an audit.
  await store.addDocuments(chunks.map((c) => ({ ...c, metadata: { ...c.metadata, tenantId } })));
}

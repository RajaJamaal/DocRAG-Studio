import type { VectorStoreLike } from "./types.js";
import { LocalVectorStore } from "./local.js";
import { PineconeVectorStore } from "./pinecone.js";
import { ChromaVectorStore } from "./chroma.js";
import { assertTenantId, tenantStoreFile } from "../../config/index.js";

export * from "./types.js";

// Every store is bound to exactly one tenant when it is created, so no query can reach another
// tenant's data. Local: one file per tenant. Pinecone: one namespace. Chroma: one collection.
export async function loadVectorStore(tenantId: string): Promise<VectorStoreLike> {
  assertTenantId(tenantId);
  const provider = process.env.VECTOR_STORE_PROVIDER || "local";

  switch (provider) {
    case "pinecone":
      return new PineconeVectorStore(`tenant-${tenantId}`);
    case "chroma":
      return new ChromaVectorStore(tenantId);
    case "local":
      return new LocalVectorStore(tenantStoreFile(tenantId));
    default:
      throw new Error(`Unknown VECTOR_STORE_PROVIDER "${provider}"`);
  }
}

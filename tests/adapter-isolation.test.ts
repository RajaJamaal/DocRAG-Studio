// Tenant isolation inside each real vector store. Opt-in, because it needs a live service:
//   ISOLATION_PROVIDER=chroma   CHROMA_API_URL=http://localhost:8000 npm test
//   ISOLATION_PROVIDER=pinecone npm test     (uses PINECONE_API_KEY; writes only to tenant-iso-* namespaces, then deletes them)
// Embeddings are the deterministic fake, so no OpenAI calls are made.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import { useTestEnv } from "./helpers.js";

const provider = process.env.ISOLATION_PROVIDER;
useTestEnv(provider ? { VECTOR_STORE_PROVIDER: provider } : {});
const { loadVectorStore } = await import("../packages/retrieval/vectorStoreLoader/index.js");
const { fakeEmbedding } = await import("../packages/retrieval/vectorStoreLoader/embeddings.js");

const run = crypto.randomBytes(3).toString("hex");
const tenantA = `iso-a-${run}`;
const tenantB = `iso-b-${run}`;
const doc = (text: string, source: string, hash: string) =>
  ({ pageContent: text, metadata: { source, hash, id: `${source}-${run}` } }) as any;

async function cleanup() {
  if (provider === "pinecone") {
    const { Pinecone } = await import("@pinecone-database/pinecone");
    const index = new Pinecone({ apiKey: process.env.PINECONE_API_KEY! }).index(process.env.PINECONE_INDEX || "docrag-studio-index");
    for (const t of [tenantA, tenantB]) await index.namespace(`tenant-${t}`).deleteAll().catch(() => undefined);
  }
  if (provider === "chroma") {
    const { ChromaClient } = await import("chromadb");
    const client = new ChromaClient({ path: process.env.CHROMA_API_URL } as any);
    const prefix = process.env.CHROMA_COLLECTION || process.env.CHROMA_COLLECTION_NAME || "docrag-studio-collection";
    for (const t of [tenantA, tenantB]) await client.deleteCollection({ name: `${prefix}-${t}` }).catch(() => undefined);
  }
}
after(cleanup);

// Pinecone is eventually consistent: wait until a write is searchable.
async function searchable(tenant: string, text: string) {
  const store = await loadVectorStore(tenant);
  for (let i = 0; i < 30; i++) {
    if ((await store.similaritySearch(text, 5)).some((d) => d.pageContent === text)) return;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`${tenant}: write never became searchable`);
}

test(`${provider ?? "no provider"}: each tenant sees only its own documents`, { skip: !provider && "set ISOLATION_PROVIDER to run" }, async () => {
  const A = "Alpha retention is 35 days in the alpha vault.";
  const B = "Beta retention is 90 days in the beta bunker.";
  // Tenant A's chunk carries its embedding in metadata, exactly as the ingestion pipeline sends it.
  const fromPipeline = doc(A, "a.txt", `hash-a-${run}`);
  fromPipeline.metadata.embedding = fakeEmbedding(A);
  await (await loadVectorStore(tenantA)).addDocuments([fromPipeline]);
  await (await loadVectorStore(tenantB)).addDocuments([doc(B, "b.txt", `hash-b-${run}`)]);
  await searchable(tenantA, A);
  await searchable(tenantB, B);

  for (const q of [A, B, "retention"]) {
    const fromA = await (await loadVectorStore(tenantA)).similaritySearch(q, 10);
    const fromB = await (await loadVectorStore(tenantB)).similaritySearch(q, 10);
    assert.ok(fromA.length > 0 && fromA.every((d) => d.pageContent === A), `tenant A saw ${JSON.stringify(fromA.map((d) => d.pageContent))}`);
    assert.ok(fromB.length > 0 && fromB.every((d) => d.pageContent === B), `tenant B saw ${JSON.stringify(fromB.map((d) => d.pageContent))}`);
  }

  // Duplicate checks are per tenant.
  assert.equal(await (await loadVectorStore(tenantA)).hasDocument("x", `hash-b-${run}`), false);
  assert.equal(await (await loadVectorStore(tenantB)).hasDocument("x", `hash-b-${run}`), true);
});

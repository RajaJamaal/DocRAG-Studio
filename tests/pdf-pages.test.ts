import { test } from "node:test";
import assert from "node:assert/strict";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { loadDocuments } = await import("../packages/ingestion/loaders.js");
const { splitDocuments } = await import("../packages/ingestion/splitters.js");
const pdf = "tests/fixtures/acme-security-policy.pdf";
const md = "tests/fixtures/acme-vendor-management.md";

test("a PDF loads as one document per page, each with its page number", async () => {
  const docs = await loadDocuments([pdf]);
  assert.deepEqual(docs.map((d) => d.metadata?.page), [1, 2, 3, 4, 5]);
  assert.match(docs[1].pageContent, /AES-256/);
  assert.equal(docs[1].id, "acme-security-policy.pdf#page-2");
});

test("chunks keep their page number", async () => {
  const chunks = await splitDocuments(await loadDocuments([pdf]));
  const aes = chunks.find((c) => c.pageContent.includes("AES-256"));
  assert.equal(aes?.metadata?.page, 2);
});

test("non-PDF documents have no page number", async () => {
  const [doc] = await loadDocuments([md]);
  assert.equal(doc.metadata?.page, undefined);
  assert.equal(doc.metadata?.source, "acme-vendor-management.md");
});

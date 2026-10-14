import { test } from "node:test";
import assert from "node:assert/strict";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { embedQuery, fakeEmbedding, EMBEDDING_DIMENSIONS } = await import(
  "../packages/retrieval/vectorStoreLoader/embeddings.js"
);

test("fake embeddings are deterministic and match the index dimension", () => {
  assert.deepEqual(fakeEmbedding("hello"), fakeEmbedding("hello"));
  assert.equal(fakeEmbedding("hello").length, EMBEDDING_DIMENSIONS);
});

test("OpenAI provider without a key fails loudly instead of faking vectors", async () => {
  process.env.EMBEDDINGS_PROVIDER = "openai";
  await assert.rejects(() => embedQuery("q"), /OPENAI_API_KEY is not set/);
  process.env.EMBEDDINGS_PROVIDER = "fake";
});

test("an unknown provider name is rejected", async () => {
  process.env.EMBEDDINGS_PROVIDER = "typo";
  await assert.rejects(() => embedQuery("q"), /Unknown EMBEDDINGS_PROVIDER/);
  process.env.EMBEDDINGS_PROVIDER = "fake";
});

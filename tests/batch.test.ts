import { test } from "node:test";
import assert from "node:assert/strict";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { runBatch, OUTPUT_HEADER } = await import("../packages/batch/runBatch.js");
const { parseCsv } = await import("../packages/batch/csv.js");

const retriever = {
  similaritySearch: async () => [{ pageContent: "Backups are kept for 35 days.", metadata: { source: "policy.pdf", page: 3 }, score: 0.8 }],
};
const scripted = {
  invoke: async (prompt: string) => {
    if (prompt.includes("BOOM")) throw new Error("rate limited");
    return { content: "Kept for 35 days [source:0]." };
  },
};

test("each question gets status, answer, page-level citation and snippet", async () => {
  const out = parseCsv(await runBatch("id,question\nQ1,How long are backups kept?\n", retriever, { model: scripted as any }));
  assert.deepEqual(out[0], OUTPUT_HEADER);
  assert.deepEqual(out[1].slice(0, 3), ["Q1", "How long are backups kept?", "answered"]);
  assert.equal(out[1][4], "policy.pdf p.3");
});

test("one failing question is recorded and the batch continues", async () => {
  const out = parseCsv(await runBatch("question\nBOOM?\nHow long are backups kept?\n", retriever, { model: scripted as any }));
  assert.deepEqual(out.slice(1).map((r) => r[2]), ["error", "answered"]);
  assert.deepEqual(out.slice(1).map((r) => r[0]), ["1", "2"]);
});

test("a CSV without a question column is rejected", async () => {
  await assert.rejects(() => runBatch("id,text\n1,x\n", retriever), /"question" column/);
});

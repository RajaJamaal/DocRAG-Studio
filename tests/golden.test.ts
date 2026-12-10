import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { evaluateGolden, percentile, wilsonLower } = await import("../packages/eval/golden.js");

const docs: Record<string, any[]> = {
  "mfa?": [{ pageContent: "MFA", metadata: { source: "p.pdf", page: 1 }, score: 0.9 }],
  "backups?": [{ pageContent: "35 days", metadata: { source: "p.pdf", page: 3 }, score: 0.7 }],
  "iso?": [{ pageContent: "MFA", metadata: { source: "p.pdf", page: 1 }, score: 0.3 }],
};
const retriever = { similaritySearch: async (q: string) => docs[q] };
const replies: Record<string, string> = {
  "mfa?": "Yes [source:0].",
  "backups?": "Kept 35 days.",
  "iso?": "I don't know, Please provide context!",
};
const model = {
  stream: async (p: string) =>
    (async function* () {
      yield { content: replies[p.trim().split("\n").at(-1)!] };
    })(),
};

test("metrics: hit rate, citation precision, uncited, refusals and a cutoff suggestion", async () => {
  const { summary } = await evaluateGolden(
    [
      { id: "a", question: "mfa?", answerable: true, gold: { source: "p.pdf", page: 1 } },
      { id: "b", question: "backups?", answerable: true, gold: { source: "p.pdf", page: 3 } },
      { id: "c", question: "iso?", answerable: false, gold: null },
    ],
    retriever,
    { model: model as any }
  );
  assert.equal(summary.retrievalHitAt1, 1);
  assert.equal(summary.citationPrecision, 1);
  assert.equal(summary.answeredWithCorrectCitation, 0.5);
  assert.equal(summary.uncited, 1);
  assert.equal(summary.correctRefusals, 1);
  assert.equal(summary.suggestedMinScore, 0.5);
});

test("the golden set file is well formed", () => {
  const golden = JSON.parse(fs.readFileSync("tests/golden/questions.json", "utf-8"));
  assert.equal(golden.questions.length, 25);
  for (const q of golden.questions) assert.equal(q.answerable, q.gold !== null);
  for (const f of golden.fixtures) assert.ok(fs.existsSync(`tests/fixtures/${f}`));
});

test("the confidence bound matches the published Wilson values", () => {
  assert.equal(wilsonLower(20, 20), 0.839);
  assert.equal(wilsonLower(200, 200), 0.981);
  assert.equal(wilsonLower(0, 0), null);
});

test("percentile uses the nearest rank", () => {
  assert.equal(percentile([1, 2, 3, 4], 50), 2);
  assert.equal(percentile([1, 2, 3, 4], 95), 4);
  assert.equal(percentile([], 50), null);
});

test("a failed API call becomes an error row and the run continues", async () => {
  const flaky = {
    similaritySearch: async (q: string) => {
      if (q === "boom?") throw new Error("rate limited");
      return docs[q];
    },
  };
  const { rows, summary } = await evaluateGolden(
    [
      { id: "x", question: "boom?", answerable: true, gold: { source: "p.pdf", page: 1 } },
      { id: "a", question: "mfa?", answerable: true, gold: { source: "p.pdf", page: 1 } },
    ],
    flaky,
    { model: model as any }
  );
  assert.deepEqual(rows.map((r) => r.status), ["error", "answered"]);
  assert.equal(summary.errors, 1);
  assert.equal(summary.answeredWithCorrectCitation, 0.5);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeListChatModel } from "@langchain/core/utils/testing";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { answerQuery, streamAnswerQuery, NO_CONTEXT_FALLBACK } = await import("../packages/retrieval/ragChain.js");

const contexts = [
  { pageContent: "Administrator accounts must use MFA.", metadata: { source: "policy.pdf", page: 1, embedding: [0.1] }, score: 0.9 },
  { pageContent: "Backups are kept for 35 days.", metadata: { source: "policy.pdf", page: 3 }, score: 0.4 },
];
const retriever = { similaritySearch: async (_q: string, k = 3) => contexts.slice(0, k) };
const model = (...responses: string[]) => new FakeListChatModel({ responses });

test("a valid citation becomes a source built from the retrieved chunk", async () => {
  const r = await answerQuery(retriever, "q", { model: model("MFA is required [source:0].") as any });
  assert.equal(r.status, "answered");
  assert.deepEqual(r.sources.map((s) => [s.ref, s.title, s.page]), [[0, "policy.pdf", 1]]);
  assert.equal("metadata" in r.sources[0], false, "metadata (with embeddings) must not leak to clients");
});

test("a citation to a passage that was not retrieved is dropped", async () => {
  const r = await answerQuery(retriever, "q", { model: model("MFA [source:0]. Made up [source:7].") as any });
  assert.deepEqual(r.sources.map((s) => s.ref), [0]);
  assert.equal(r.answer.includes("[source:7]"), false);
});

test("an answer with no valid citation is marked uncited, with no sources", async () => {
  const r = await answerQuery(retriever, "q", { model: model("Probably yes.") as any });
  assert.equal(r.status, "uncited");
  assert.deepEqual(r.sources, []);
});

test("the exact refusal returns no sources", async () => {
  const r = await answerQuery(retriever, "q", { model: model(NO_CONTEXT_FALLBACK) as any });
  assert.equal(r.status, "no_context");
  assert.deepEqual(r.sources, []);
});

test("an answer that merely starts with 'I don't know' is not treated as a refusal", async () => {
  const r = await answerQuery(retriever, "q", {
    model: model("I don't know the exact date, but backups are kept 35 days [source:1].") as any,
  });
  assert.equal(r.status, "answered");
});

test("below the relevance cutoff the model is never called", async () => {
  const explode = { invoke: async () => { throw new Error("model must not be called"); } };
  const r = await answerQuery(retriever, "q", { minScore: 0.95, model: explode as any });
  assert.equal(r.status, "no_context");
});

test("streaming yields tokens, then sources with a status", async () => {
  const events: any[] = [];
  for await (const e of streamAnswerQuery(retriever, "q", { model: model("Kept 35 days [source:1].") as any })) events.push(e);
  const last = events.at(-1) as any;
  assert.ok(events.filter((e) => e.type === "token").length > 1);
  assert.equal(last.type, "sources");
  assert.equal(last.status, "answered");
  assert.deepEqual(last.sources.map((s: any) => s.page), [3]);
});

test("reasoning effort is only sent when configured", async () => {
  const { modelSettings } = await import("../packages/retrieval/ragChain.js");
  assert.deepEqual(modelSettings({}).modelName, "gpt-5.4-nano");
  assert.deepEqual((modelSettings({}) as any).modelKwargs, { reasoning_effort: "none" });
  assert.equal("modelKwargs" in modelSettings({ OPENAI_MODEL: "gpt-4o-mini" }), false);
  assert.deepEqual((modelSettings({ OPENAI_REASONING_EFFORT: "minimal" }) as any).modelKwargs, { reasoning_effort: "minimal" });
  assert.equal(modelSettings({ OPENAI_TEMPERATURE: "0" }).temperature, 0);
});

test("refusals are recognised in the forms models actually write", async () => {
  const { isNoContextAnswer } = await import("../packages/retrieval/ragChain.js");
  for (const reply of [
    "I don't know, Please provide context!",
    "- I don't know, Please provide context!",
    "I don\u2019t know. Please provide context!",
    "- I don't know. Please provide context! [source:1]",
    "",
  ]) assert.equal(isNoContextAnswer(reply), true, reply);
  assert.equal(isNoContextAnswer("I don't know the date, but backups are kept 35 days [source:1]."), false);
});

test("a search that never returns times out", async () => {
  process.env.RAG_SEARCH_TIMEOUT_MS = "50";
  try {
    const hanging = { similaritySearch: () => new Promise<any[]>(() => {}) };
    await assert.rejects(() => answerQuery(hanging, "q", { model: model("x") as any }), /search timed out/i);
  } finally {
    delete process.env.RAG_SEARCH_TIMEOUT_MS;
  }
});

test("a model stream that stalls mid-answer times out and closes the request", async () => {
  process.env.RAG_MODEL_IDLE_TIMEOUT_MS = "50";
  let signal: AbortSignal | undefined;
  const stalling = {
    stream: async (_p: string, opts?: { signal?: AbortSignal }) => {
      signal = opts?.signal;
      return (async function* () {
        yield { content: "Backups are" };
        await new Promise(() => {}); // the connection stays open, nothing more arrives
      })();
    },
  };
  try {
    const events: any[] = [];
    await assert.rejects(async () => {
      for await (const e of streamAnswerQuery(retriever, "q", { model: stalling as any })) events.push(e);
    }, /model stopped responding/i);
    assert.equal(events.length, 1, "tokens before the stall were still delivered");
    assert.equal(signal?.aborted, true, "the stalled request is aborted, not left open");
  } finally {
    delete process.env.RAG_MODEL_IDLE_TIMEOUT_MS;
  }
});

test("a non-streaming answer that never arrives times out", async () => {
  process.env.RAG_MODEL_TIMEOUT_MS = "50";
  try {
    const silent = { invoke: () => new Promise(() => {}) };
    await assert.rejects(() => answerQuery(retriever, "q", { model: silent as any }), /model timed out/i);
  } finally {
    delete process.env.RAG_MODEL_TIMEOUT_MS;
  }
});

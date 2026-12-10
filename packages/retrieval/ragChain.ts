import { ChatOpenAI } from "@langchain/openai";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import path from "path";
import { openAIRetryOptions } from "./openaiErrors.js";
import { fakeChatModel } from "./fakeChatModel.js";
import type { RetrieverLike } from "./vectorStoreLoader/index.js";

// 8 beat 3 for every model tried on the WixQA tuning set. See docs/DECISIONS.md.
const DEFAULT_TOP_K = 8;

// The OpenAI SDK cancels its own timeout once response headers arrive, so a stream that
// stalls afterwards would hang forever. These deadlines are ours. Override them in milliseconds.
const deadline = (name: string, fallback: number) => Number(process.env[name]) || fallback;

function withDeadline<T>(work: Promise<T>, ms: number, message: string, onTimeout?: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout?.();
      reject(new Error(message));
    }, ms);
  });
  return Promise.race([work, expired]).finally(() => clearTimeout(timer));
}
export const NO_CONTEXT_FALLBACK = "I don't know, Please provide context!";

// Sources are built only from retrieved chunks, never from text the model wrote.
export type RAGSource = {
  ref: number;
  id: string;
  title: string;
  page?: number;
  snippet: string;
  score?: number;
};

// answered: at least one valid citation. no_context: refused, or nothing relevant retrieved.
// uncited: the model answered without citing any retrieved chunk, so it needs human review.
export type AnswerStatus = "answered" | "no_context" | "uncited";
export type RAGResult = { answer: string; sources: RAGSource[]; status: AnswerStatus };
export type RAGStreamEvent =
  | { type: "token"; token: string }
  | { type: "sources"; sources: RAGSource[]; status: AnswerStatus };

export type AnswerOptions = {
  topK?: number;
  // Contexts scoring below this are dropped. Unset until calibrated on the golden set.
  minScore?: number;
  // Injected in tests; defaults to OpenAI.
  model?: BaseChatModel;
};

export type RetrievedContext = {
  id?: string;
  pageContent: string;
  metadata?: Record<string, unknown>;
  score?: number;
};

function normalizeModelContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (typeof part === "object" && part && "text" in part) {
          const text = (part as { text?: unknown }).text;
          return typeof text === "string" ? text : "";
        }
        return "";
      })
      .join("");
  }
  return "";
}

function describe(ctx: RetrievedContext): string {
  const source = typeof ctx.metadata?.source === "string" ? path.basename(ctx.metadata.source) : "unknown";
  const page = typeof ctx.metadata?.page === "number" ? `, page ${ctx.metadata.page}` : "";
  return `${source}${page}`;
}

export function buildPrompt(query: string, contexts: RetrievedContext[]): string {
  const contextText = contexts
    .map((c, i) => `[source:${i}] (${describe(c)})\n${c.pageContent}`)
    .join("\n\n---\n\n");

  return `Answer the question using ONLY the numbered context passages below.
Rules:
- End every sentence that states a fact with the marker of the passage that supports it, for example [source:0]. Use several markers if several passages support it.
- Only use markers for passages listed below.
- If the passages do not contain the answer, reply with exactly: ${NO_CONTEXT_FALLBACK}
- Do not use outside knowledge.
- Use clean Markdown. Prefer short bullet points for multi-part answers.

Context:
${contextText}

Question:
${query}`;
}

export function extractCitationIndexes(answer: string): number[] {
  const seen = new Set<number>();
  for (const match of answer.matchAll(/\[source:(\d+)\]/gi)) {
    const idx = Number.parseInt(match[1], 10);
    if (!Number.isNaN(idx)) seen.add(idx);
  }
  return [...seen];
}

const lettersOnly = (text: string) => text.replace(/\[source:\d+\]/gi, "").toLowerCase().replace(/[^a-z]/g, "");

// The whole reply must be the refusal, ignoring bullets, punctuation, curly quotes and markers.
// "I don't know the date, but ... [source:1]" is a real answer, not a refusal.
export function isNoContextAnswer(answer: string): boolean {
  const letters = lettersOnly(answer);
  return letters === "" || letters === lettersOnly(NO_CONTEXT_FALLBACK);
}

function toSource(ctx: RetrievedContext, ref: number): RAGSource {
  const rawSource = typeof ctx.metadata?.source === "string" ? path.basename(ctx.metadata.source) : undefined;
  const title = typeof ctx.metadata?.title === "string" ? ctx.metadata.title : rawSource ?? `source:${ref}`;
  return {
    ref,
    id: rawSource ?? ctx.id ?? `${ref}`,
    title,
    ...(typeof ctx.metadata?.page === "number" ? { page: ctx.metadata.page } : {}),
    snippet: ctx.pageContent.slice(0, 500),
    ...(typeof ctx.score === "number" ? { score: ctx.score } : {}),
  };
}

// Citation markers that point at no retrieved passage are ignored, never trusted.
export function buildSources(contexts: RetrievedContext[], answer: string): RAGSource[] {
  if (isNoContextAnswer(answer)) {
    return [];
  }
  return extractCitationIndexes(answer)
    .filter((idx) => idx < contexts.length)
    .map((idx) => toSource(contexts[idx], idx));
}

function finalize(rawAnswer: string, contexts: RetrievedContext[]): RAGResult {
  const answer = rawAnswer.trim();
  if (isNoContextAnswer(answer)) return { answer: NO_CONTEXT_FALLBACK, sources: [], status: "no_context" };
  const sources = buildSources(contexts, answer);
  return { answer, sources, status: sources.length > 0 ? "answered" : "uncited" };
}

function minScoreFrom(opts?: AnswerOptions): number | undefined {
  if (opts?.minScore !== undefined) return opts.minScore;
  const env = process.env.MIN_RELEVANCE_SCORE;
  return env ? Number(env) : undefined;
}

export async function retrieveContexts(
  retriever: RetrieverLike,
  query: string,
  opts?: AnswerOptions
): Promise<RetrievedContext[]> {
  const topK = opts?.topK ?? (Number(process.env.RAG_TOP_K) || DEFAULT_TOP_K);
  const searchMs = deadline("RAG_SEARCH_TIMEOUT_MS", 10_000);
  const contexts = await withDeadline(retriever.similaritySearch(query, topK), searchMs, `Document search timed out after ${searchMs} ms`);
  const minScore = minScoreFrom(opts);
  // Contexts without a score (Chroma) are kept: there is nothing to compare.
  return contexts
    .filter((ctx) => minScore === undefined || ctx.score === undefined || ctx.score >= minScore)
    .map((ctx) => ({ id: ctx.id, pageContent: ctx.pageContent, metadata: ctx.metadata, score: ctx.score }));
}

// Reasoning models think before the first token, which dominates response time.
export function modelSettings(env: Record<string, string | undefined> = process.env) {
  // The default model answers with no reasoning step, which kept the first word under a second.
  // A model chosen in OPENAI_MODEL gets no effort setting unless one is given.
  const effort = env.OPENAI_REASONING_EFFORT || (env.OPENAI_MODEL ? undefined : "none");
  return {
    modelName: env.OPENAI_MODEL || "gpt-5.4-nano",
    temperature: env.OPENAI_TEMPERATURE ? Number(env.OPENAI_TEMPERATURE) : 1,
    ...(effort ? { modelKwargs: { reasoning_effort: effort } } : {}),
  };
}

function buildModel(streaming = false): BaseChatModel {
  if (process.env.CHAT_PROVIDER === "fake") return fakeChatModel() as unknown as BaseChatModel;
  return new ChatOpenAI({ ...modelSettings(), ...openAIRetryOptions(), streaming });
}

export async function answerQuery(
  retriever: RetrieverLike,
  query: string,
  opts?: AnswerOptions
): Promise<RAGResult> {
  const contexts = await retrieveContexts(retriever, query, opts);
  // Nothing relevant retrieved: refuse without calling the model.
  if (contexts.length === 0) return { answer: NO_CONTEXT_FALLBACK, sources: [], status: "no_context" };

  const model = opts?.model ?? buildModel(false);
  const controller = new AbortController();
  const modelMs = deadline("RAG_MODEL_TIMEOUT_MS", 60_000);
  const message = await withDeadline(
    model.invoke(buildPrompt(query, contexts), { signal: controller.signal }),
    modelMs,
    `The model timed out after ${modelMs} ms`,
    () => controller.abort()
  );
  const result = finalize(normalizeModelContent(message.content), contexts);
  // Drop markers that point at no retrieved passage so readers never see a dead citation.
  result.answer = result.answer.replace(/\[source:(\d+)\]/gi, (marker, n) =>
    Number(n) < contexts.length ? marker : ""
  );
  return result;
}

export async function* streamAnswerQuery(
  retriever: RetrieverLike,
  query: string,
  opts?: AnswerOptions
): AsyncGenerator<RAGStreamEvent> {
  const contexts = await retrieveContexts(retriever, query, opts);

  if (contexts.length === 0) {
    yield { type: "token", token: NO_CONTEXT_FALLBACK };
    yield { type: "sources", sources: [], status: "no_context" };
    return;
  }

  const model = opts?.model ?? buildModel(true);
  const controller = new AbortController();
  // Covers the wait for the first token too, which reasoning models can make long.
  const idleMs = deadline("RAG_MODEL_IDLE_TIMEOUT_MS", 30_000);
  const stalled = `The model stopped responding for ${idleMs} ms`;
  const abort = () => controller.abort();
  const stream = await withDeadline(
    model.stream(buildPrompt(query, contexts), { signal: controller.signal }),
    idleMs,
    stalled,
    abort
  );
  const chunks = stream[Symbol.asyncIterator]();

  let fullAnswer = "";
  try {
    while (true) {
      const next = await withDeadline(chunks.next(), idleMs, stalled, abort);
      if (next.done) break;
      const token = normalizeModelContent((next.value as any).content);
      if (!token) continue;
      fullAnswer += token;
      yield { type: "token", token };
    }
  } finally {
    if (controller.signal.aborted) void chunks.return?.();
  }

  const { sources, status } = finalize(fullAnswer, contexts);
  yield { type: "sources", sources, status };
}

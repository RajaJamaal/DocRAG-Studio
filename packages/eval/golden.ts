import path from "path";
import { streamAnswerQuery, type AnswerOptions, type AnswerStatus, type RAGSource } from "../retrieval/ragChain.js";
import type { RetrieverLike, DocumentLike } from "../retrieval/vectorStoreLoader/index.js";

export type GoldenQuestion = {
  id: string;
  question: string;
  answerable: boolean;
  // alsoSources: other documents that also contain the answer. Any one counts as a hit.
  gold: { source: string; page: number | null; alsoSources?: string[] } | null;
  reference?: string;
};

export type GoldenRow = {
  id: string;
  answerable: boolean;
  status: AnswerStatus | "error";
  answer: string;
  hitAt1: boolean;
  hitAt3: boolean;
  hitAt10: boolean;
  topScore?: number;
  citedCorrect: number;
  citedTotal: number;
  correct: boolean;
  // Search includes embedding the question. First token and total time the full streamed answer.
  searchMs: number;
  firstTokenMs: number;
  totalMs: number;
};

function matchesGold(source: string | undefined, page: unknown, gold: GoldenQuestion["gold"]): boolean {
  if (!gold || !source) return false;
  const name = path.basename(source);
  return (name === gold.source || !!gold.alsoSources?.includes(name)) && (gold.page === null || page === gold.page);
}

const rate = (num: number, den: number) => (den === 0 ? null : Number((num / den).toFixed(3)));

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

// Wilson score lower bound at 95% confidence: the rate you can claim from k successes in n tries.
export function wilsonLower(k: number, n: number): number | null {
  if (n === 0) return null;
  const z = 1.96;
  const phat = k / n;
  const denom = 1 + (z * z) / n;
  const centre = phat + (z * z) / (2 * n);
  const margin = z * Math.sqrt((phat * (1 - phat)) / n + (z * z) / (4 * n * n));
  return Number(((centre - margin) / denom).toFixed(3));
}

// Uses the streaming path, because that is what users receive.
async function timedAnswer(retriever: RetrieverLike, question: string, opts?: AnswerOptions) {
  const start = performance.now();
  let firstTokenMs: number | undefined;
  let sources: RAGSource[] = [];
  let answer = "";
  let status: AnswerStatus = "uncited";
  for await (const event of streamAnswerQuery(retriever, question, opts)) {
    if (event.type === "token") {
      firstTokenMs ??= performance.now() - start;
      answer += event.token;
    } else ({ sources, status } = event);
  }
  const totalMs = performance.now() - start;
  return { answer, sources, status, firstTokenMs: firstTokenMs ?? totalMs, totalMs };
}

export async function evaluateGolden(questions: GoldenQuestion[], retriever: RetrieverLike, opts?: AnswerOptions) {
  const rows: GoldenRow[] = [];
  for (const q of questions) {
    // Retrieval is measured without the cutoff, so raw scores can be used to calibrate it.
    // One failed API call is recorded as a wrong row. It must not abort a long paid run.
    let retrieved: DocumentLike[];
    let searchMs: number;
    let result: Awaited<ReturnType<typeof timedAnswer>>;
    try {
      const searchStart = performance.now();
      retrieved = await retriever.similaritySearch(q.question, 10);
      searchMs = performance.now() - searchStart;
      result = await timedAnswer(retriever, q.question, opts);
    } catch (err) {
      // No credits means every remaining question would fail too: stop the run.
      if ((err as Error).name === "InsufficientQuotaError") throw err;
      rows.push({
        id: q.id, answerable: q.answerable, status: "error", answer: (err as Error).message,
        hitAt1: false, hitAt3: false, hitAt10: false, citedCorrect: 0, citedTotal: 0, correct: false,
        searchMs: 0, firstTokenMs: 0, totalMs: 0,
      });
      continue;
    }
    const hit = (d: DocumentLike) => matchesGold(d.metadata?.source, d.metadata?.page, q.gold);
    const citedCorrect = result.sources.filter((s) => matchesGold(s.id, s.page, q.gold)).length;
    rows.push({
      id: q.id,
      answerable: q.answerable,
      status: result.status,
      answer: result.answer,
      hitAt1: retrieved.slice(0, 1).some(hit),
      hitAt3: retrieved.slice(0, 3).some(hit),
      hitAt10: retrieved.some(hit),
      topScore: retrieved[0]?.score,
      citedCorrect,
      citedTotal: result.sources.length,
      correct: q.answerable ? result.status === "answered" && citedCorrect > 0 : result.status === "no_context",
      searchMs,
      firstTokenMs: result.firstTokenMs,
      totalMs: result.totalMs,
    });
  }

  const timed = rows.filter((r) => r.status !== "error");
  const ans = rows.filter((r) => r.answerable);
  const unans = rows.filter((r) => !r.answerable);
  const scores = (rs: GoldenRow[]) => rs.map((r) => r.topScore).filter((s): s is number => typeof s === "number");
  const ansScores = scores(ans);
  const unansScores = scores(unans);
  const minAns = ansScores.length ? Math.min(...ansScores) : undefined;
  const maxUnans = unansScores.length ? Math.max(...unansScores) : undefined;

  const summary = {
    answerable: ans.length,
    unanswerable: unans.length,
    retrievalHitAt1: rate(ans.filter((r) => r.hitAt1).length, ans.length),
    retrievalHitAt3: rate(ans.filter((r) => r.hitAt3).length, ans.length),
    retrievalHitAt10: rate(ans.filter((r) => r.hitAt10).length, ans.length),
    citationPrecision: rate(
      ans.reduce((n, r) => n + r.citedCorrect, 0),
      ans.reduce((n, r) => n + r.citedTotal, 0)
    ),
    answeredWithCorrectCitation: rate(ans.filter((r) => r.correct).length, ans.length),
    answeredWithCorrectCitationLowerBound: wilsonLower(ans.filter((r) => r.correct).length, ans.length),
    falseRefusals: ans.filter((r) => r.status === "no_context").length,
    uncited: rows.filter((r) => r.status === "uncited").length,
    errors: rows.filter((r) => r.status === "error").length,
    correctRefusals: rate(unans.filter((r) => r.correct).length, unans.length),
    correctRefusalsLowerBound: wilsonLower(unans.filter((r) => r.correct).length, unans.length),
    lowestAnswerableTopScore: minAns,
    highestUnanswerableTopScore: maxUnans,
    searchMsP50: percentile(timed.map((r) => r.searchMs), 50),
    searchMsP95: percentile(timed.map((r) => r.searchMs), 95),
    firstTokenMsP50: percentile(timed.map((r) => r.firstTokenMs), 50),
    firstTokenMsP95: percentile(timed.map((r) => r.firstTokenMs), 95),
    totalMsP50: percentile(timed.map((r) => r.totalMs), 50),
    totalMsP95: percentile(timed.map((r) => r.totalMs), 95),
    // Only a suggestion: a cutoff helps only if the two score ranges do not overlap.
    suggestedMinScore:
      minAns !== undefined && maxUnans !== undefined && minAns > maxUnans
        ? Number(((minAns + maxUnans) / 2).toFixed(4))
        : null,
  };
  return { rows, summary };
}

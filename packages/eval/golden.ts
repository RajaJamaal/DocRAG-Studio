import path from "path";
import { answerQuery, type AnswerOptions, type AnswerStatus } from "../retrieval/ragChain.js";
import type { RetrieverLike, DocumentLike } from "../retrieval/vectorStoreLoader/index.js";

export type GoldenQuestion = {
  id: string;
  question: string;
  answerable: boolean;
  gold: { source: string; page: number | null } | null;
};

export type GoldenRow = {
  id: string;
  answerable: boolean;
  status: AnswerStatus;
  hitAt1: boolean;
  hitAt3: boolean;
  topScore?: number;
  citedCorrect: number;
  citedTotal: number;
  correct: boolean;
};

function matchesGold(source: string | undefined, page: unknown, gold: GoldenQuestion["gold"]): boolean {
  if (!gold || !source) return false;
  return path.basename(source) === gold.source && (gold.page === null || page === gold.page);
}

const rate = (num: number, den: number) => (den === 0 ? null : Number((num / den).toFixed(3)));

export async function evaluateGolden(questions: GoldenQuestion[], retriever: RetrieverLike, opts?: AnswerOptions) {
  const rows: GoldenRow[] = [];
  for (const q of questions) {
    // Retrieval is measured without the cutoff, so raw scores can be used to calibrate it.
    const retrieved: DocumentLike[] = await retriever.similaritySearch(q.question, 3);
    const hit = (d: DocumentLike) => matchesGold(d.metadata?.source, d.metadata?.page, q.gold);
    const result = await answerQuery(retriever, q.question, opts);
    const citedCorrect = result.sources.filter((s) => matchesGold(s.id, s.page, q.gold)).length;
    rows.push({
      id: q.id,
      answerable: q.answerable,
      status: result.status,
      hitAt1: retrieved.slice(0, 1).some(hit),
      hitAt3: retrieved.slice(0, 3).some(hit),
      topScore: retrieved[0]?.score,
      citedCorrect,
      citedTotal: result.sources.length,
      correct: q.answerable ? result.status === "answered" && citedCorrect > 0 : result.status === "no_context",
    });
  }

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
    citationPrecision: rate(
      ans.reduce((n, r) => n + r.citedCorrect, 0),
      ans.reduce((n, r) => n + r.citedTotal, 0)
    ),
    answeredWithCorrectCitation: rate(ans.filter((r) => r.correct).length, ans.length),
    falseRefusals: ans.filter((r) => r.status === "no_context").length,
    uncited: rows.filter((r) => r.status === "uncited").length,
    correctRefusals: rate(unans.filter((r) => r.correct).length, unans.length),
    lowestAnswerableTopScore: minAns,
    highestUnanswerableTopScore: maxUnans,
    // Only a suggestion: a cutoff helps only if the two score ranges do not overlap.
    suggestedMinScore:
      minAns !== undefined && maxUnans !== undefined && minAns > maxUnans
        ? Number(((minAns + maxUnans) / 2).toFixed(4))
        : null,
  };
  return { rows, summary };
}

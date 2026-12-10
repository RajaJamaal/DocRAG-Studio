import crypto from "crypto";
import fs from "fs";
import path from "path";
import { loadDocuments, type LoadedDocument } from "../ingestion/loaders.js";
import { splitDocuments } from "../ingestion/splitters.js";
import { generateEmbeddings } from "../ingestion/embeddings.js";
import { storeEmbeddings } from "../ingestion/store.js";
import { parseCsv } from "../batch/csv.js";
import { ALLOWED_UPLOAD_EXTENSIONS } from "../config/index.js";
import { evaluateGolden, wilsonLower, type GoldenQuestion } from "./golden.js";
import type { AnswerOptions } from "../retrieval/ragChain.js";
import type { RetrieverLike } from "../retrieval/vectorStoreLoader/index.js";

// Evaluations always run as this tenant, in a throwaway data folder.
export const EVAL_TENANT = "eval";

export type ScaleQuestion = GoldenQuestion & { type?: string };

// CSV columns: id, question, source, page, type. A blank source means the documents cannot answer it.
export function parseQuestions(text: string, format: "csv" | "json"): ScaleQuestion[] {
  if (format === "json") return JSON.parse(text).questions;
  const [header, ...rows] = parseCsv(text);
  const cols = (header ?? []).map((h) => h.trim().toLowerCase());
  const at = (row: string[], name: string) => (cols.includes(name) ? (row[cols.indexOf(name)] ?? "").trim() : "");
  if (!cols.includes("question") || !cols.includes("source")) {
    throw new Error('Questions CSV needs "question" and "source" columns');
  }
  return rows
    .filter((row) => at(row, "question"))
    .map((row, i) => {
      // Several documents can hold the answer: "a.pdf;b.pdf"
      const [source, ...alsoSources] = at(row, "source").split(";").map((s) => s.trim()).filter(Boolean);
      const page = at(row, "page");
      return {
        id: at(row, "id") || `q${i + 1}`,
        question: at(row, "question"),
        answerable: !!source,
        gold: source
          ? { source, page: page ? Number(page) : null, ...(alsoSources.length ? { alsoSources } : {}) }
          : null,
        ...(at(row, "type") ? { type: at(row, "type") } : {}),
      };
    });
}

export function listDocuments(dir: string): string[] {
  const files = (fs.readdirSync(dir, { recursive: true }) as string[])
    .map((f) => path.join(dir, f))
    .filter((f) => fs.statSync(f).isFile() && ALLOWED_UPLOAD_EXTENSIONS.includes(path.extname(f).toLowerCase()));
  const names = files.map((f) => path.basename(f));
  const repeated = names.filter((n, i) => names.indexOf(n) !== i);
  // Citations and gold answers identify a document by file name, so names must be unique.
  if (repeated.length > 0) throw new Error(`File names must be unique. Repeated: ${[...new Set(repeated)].join(", ")}`);
  return files;
}

function seededOrder(items: string[], seed: string): string[] {
  const key = (s: string) => crypto.createHash("sha256").update(seed + s).digest("hex");
  return [...items].sort((a, b) => key(a).localeCompare(key(b)));
}

// Stages are nested: each adds documents to the last, so nothing is embedded twice.
// Documents holding gold answers are always in the first stage, otherwise a smaller
// stage would fail a question just because its answer was left out.
export function planStages(files: string[], questions: ScaleQuestion[], fractions: number[], seed = "docrag") {
  const goldNames = new Set(questions.flatMap((q) => (q.gold ? [q.gold.source, ...(q.gold.alsoSources ?? [])] : [])));
  const known = new Set(files.map((f) => path.basename(f)));
  const missing = [...goldNames].filter((n) => !known.has(n));
  if (missing.length > 0) throw new Error(`Gold documents not found: ${missing.join(", ")}`);

  const gold = files.filter((f) => goldNames.has(path.basename(f)));
  const ordered = [...gold, ...seededOrder(files.filter((f) => !goldNames.has(path.basename(f))), seed)];
  const counts = [...new Set(fractions.map((f) => Math.max(gold.length, Math.ceil(f * files.length))))].sort((a, b) => a - b);
  return counts.map((count) => ({ fraction: Number((count / files.length).toFixed(3)), files: ordered.slice(0, count) }));
}

export type IngestStats = { added: number; duplicates: number; failed: Array<{ name: string; reason: string }>; chunks: number; seconds: number };

// Same pipeline as the graph, batched, and one bad file never stops the run.
export async function ingestFiles(files: string[], seenHashes: Set<string>, batchSize = 25): Promise<IngestStats> {
  const stats: IngestStats = { added: 0, duplicates: 0, failed: [], chunks: 0, seconds: 0 };
  const start = performance.now();
  for (let i = 0; i < files.length; i += batchSize) {
    const docs: LoadedDocument[] = [];
    for (const file of files.slice(i, i + batchSize)) {
      const name = path.basename(file);
      const hash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
      if (seenHashes.has(hash)) { stats.duplicates++; continue; } // the upload route would answer 409
      seenHashes.add(hash);
      try {
        docs.push(...(await loadDocuments([file], { fileHashes: { [file]: hash }, sourceNames: { [file]: name } })));
        stats.added++;
      } catch (err) {
        stats.failed.push({ name, reason: (err as Error).message });
      }
    }
    if (docs.length === 0) continue;
    const chunks = await splitDocuments(docs);
    await storeEmbeddings(await generateEmbeddings(chunks as any), EVAL_TENANT);
    stats.chunks += chunks.length;
  }
  stats.seconds = Number(((performance.now() - start) / 1000).toFixed(1));
  return stats;
}

const spread = (values: Array<number | null>) => {
  const known = values.filter((v): v is number => v !== null);
  return known.length ? { min: Math.min(...known), max: Math.max(...known) } : null;
};

export type Verdict = "correct" | "partial" | "wrong";

export async function judgeRows(rows: any[], questions: ScaleQuestion[], judge: NonNullable<Parameters<typeof runScaleEval>[0]["judge"]>) {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const counts: Record<Verdict, number> = { correct: 0, partial: 0, wrong: 0 };
  let ungraded = 0;
  for (const row of rows) {
    const question = byId.get(row.id)!;
    if (!question.reference || row.status === "no_context" || row.status === "error") continue;
    try {
      row.verdict = await judge(question, row.answer);
      counts[row.verdict as Verdict]++;
    } catch (err) {
      if ((err as Error).name === "InsufficientQuotaError") throw err;
      ungraded++;
    }
  }
  const graded = counts.correct + counts.partial + counts.wrong;
  return { graded, ungraded, ...counts, correctRate: graded ? Number((counts.correct / graded).toFixed(3)) : null, correctLowerBound: wilsonLower(counts.correct, graded) };
}

export async function runScaleEval(args: {
  files: string[];
  questions: ScaleQuestion[];
  fractions: number[];
  runs: number;
  retriever: () => Promise<RetrieverLike>;
  answerOptions?: AnswerOptions;
  onStage?: (report: any) => void;
  // Grades answers against reference answers in the final stage's last run.
  judge?: (question: ScaleQuestion, answer: string) => Promise<Verdict>;
}) {
  const reports: any[] = [];
  const seen = new Set<string>();
  const failed: IngestStats["failed"] = [];
  let ingested = 0;
  let chunks = 0;
  let duplicates = 0;

  const unusable = (name: string) => failed.some((f) => f.name === name);
  for (const stage of planStages(args.files, args.questions, args.fractions)) {
    const stats = await ingestFiles(stage.files.slice(ingested + duplicates + failed.length), seen);
    ingested += stats.added;
    duplicates += stats.duplicates;
    chunks += stats.chunks;
    failed.push(...stats.failed);

    // A gold document that failed to parse makes its questions meaningless, so stop and say so.
    const lostGold = args.questions.filter(
      (q) => q.gold && [q.gold.source, ...(q.gold.alsoSources ?? [])].every(unusable)
    );
    if (lostGold.length > 0) {
      throw new Error(`Gold documents failed to ingest: ${[...new Set(lostGold.map((q) => q.gold!.source))].join(", ")}. ${failed.map((f) => f.reason).join(" ")}`);
    }

    const retriever = await args.retriever();
    const runs: Array<Awaited<ReturnType<typeof evaluateGolden>>> = [];
    for (let run = 0; run < args.runs; run++) {
      runs.push(await evaluateGolden(args.questions, retriever, { topK: 3, ...args.answerOptions }));
    }

    const types = [...new Set(args.questions.map((q) => q.type).filter((t): t is string => !!t))];
    const byType = Object.fromEntries(
      types.map((type) => {
        const ids = new Set(args.questions.filter((q) => q.type === type).map((q) => q.id));
        const rows = runs.flatMap((r) => r.rows).filter((r) => ids.has(r.id));
        return [type, { questions: ids.size, correct: Number((rows.filter((r) => r.correct).length / rows.length).toFixed(3)) }];
      })
    );

    const report = {
      fraction: stage.fraction,
      documents: ingested,
      chunks,
      duplicatesSkipped: duplicates,
      failedDocuments: failed.length,
      ingestSeconds: stats.seconds,
      latest: runs.at(-1)!.summary,
      acrossRuns: {
        answeredWithCorrectCitation: spread(runs.map((r) => r.summary.answeredWithCorrectCitation)),
        correctRefusals: spread(runs.map((r) => r.summary.correctRefusals)),
      },
      byType,
      rows: runs.at(-1)!.rows,
    };
    reports.push(report);
    args.onStage?.(report);
  }
  const last = reports.at(-1);
  if (args.judge && last) last.judged = await judgeRows(last.rows, args.questions, args.judge);
  return { stages: reports, failedDocuments: failed };
}

// How does accuracy change as the corpus grows?
//   npm run eval:scale -- --docs ./my-docs --questions questions.csv                 (plan only, no cost)
//   npm run eval:scale -- --docs ./my-docs --questions questions.csv --run           (paid OpenAI calls)
// Options: --fractions 0.1,0.5,1  --runs 2  --out docs/eval/scale.json  --judge  --keep-store <empty folder>
// --judge grades final-stage answers against each question's "reference" answer, using another model.
// Always uses a throwaway local store, so it never touches your Pinecone index.
// Search is exact, so accuracy here is a best case for Pinecone, and timings do not transfer to it.
import fs from "fs";
import os from "os";
import path from "path";
import { parseArgs } from "util";

const { values } = parseArgs({
  options: {
    docs: { type: "string" },
    questions: { type: "string" },
    fractions: { type: "string", default: "0.1,0.5,1" },
    runs: { type: "string", default: "2" },
    out: { type: "string" },
    run: { type: "boolean", default: false },
    judge: { type: "boolean", default: false },
    "keep-store": { type: "string" },
  },
});
if (!values.docs || !values.questions) {
  console.error("Usage: npm run eval:scale -- --docs <folder> --questions <file.csv|file.json> [--fractions 0.1,0.5,1] [--runs 2] [--out file] [--run]");
  process.exit(1);
}

const docsDir = path.resolve(values.docs);
const questionsPath = path.resolve(values.questions);
const fractions = values.fractions!.split(",").map(Number);
const runs = Number(values.runs);
if (fractions.some((f) => !(f > 0 && f <= 1)) || !(runs >= 1)) {
  console.error("--fractions must be between 0 and 1, and --runs at least 1");
  process.exit(1);
}

const keepStore = values["keep-store"] ? path.resolve(values["keep-store"]) : undefined;
if (keepStore && fs.existsSync(path.join(keepStore, "vectorstore.json"))) {
  console.error(`${keepStore} already holds a store. Choose an empty folder.`);
  process.exit(1);
}
process.env.DATA_DIR = keepStore ?? fs.mkdtempSync(path.join(os.tmpdir(), "docrag-scale-"));
process.env.VECTOR_STORE_PROVIDER = "local";
process.env.EMBEDDINGS_PROVIDER = process.env.EMBEDDINGS_PROVIDER === "fake" ? "fake" : "openai";

const { listDocuments, parseQuestions, planStages, runScaleEval, EVAL_TENANT } = await import("../packages/eval/scale.js");
const { loadVectorStore } = await import("../packages/retrieval/vectorStoreLoader/index.js");
const { modelSettings } = await import("../packages/retrieval/ragChain.js");
const { openAIJudge } = await import("../packages/eval/judge.js");

const files = listDocuments(docsDir);
const format = questionsPath.endsWith(".json") ? "json" : "csv";
const questions = parseQuestions(fs.readFileSync(questionsPath, "utf-8"), format);
const stages = planStages(files, questions, fractions);
const answerable = questions.filter((q) => q.answerable).length;

console.log(`Documents: ${files.length}. Questions: ${questions.length} (${answerable} answerable, ${questions.length - answerable} unanswerable).`);
console.log(`Stages: ${stages.map((s) => `${s.files.length} docs`).join(", ")}. Runs per stage: ${runs}.`);
console.log(`Model calls: up to ${stages.length * runs * questions.length}. Every document is embedded once.`);

if (!values.run) {
  if (!keepStore) fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
  console.log("Plan only. Add --run to execute. This makes paid OpenAI calls.");
  process.exit(0);
}
if (process.env.EMBEDDINGS_PROVIDER === "openai" && !process.env.OPENAI_API_KEY) {
  console.error("OPENAI_API_KEY is not set.");
  process.exit(1);
}

// Pipeline logs would bury the results.
const print = console.log;
console.log = () => {};
const out = values.out ?? path.join("docs", "eval", `scale-${new Date().toISOString().slice(0, 10)}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
const { modelName, temperature, modelKwargs } = modelSettings() as any;
const save = (body: object) => fs.writeFileSync(out, JSON.stringify({ model: modelName, temperature, modelKwargs, ...body }, null, 2));
const finished: any[] = [];
const pct = (v: number | null) => (v === null ? "n/a" : `${Math.round(v * 100)}%`);
const result = await runScaleEval({
  files,
  questions,
  fractions,
  runs,
  retriever: () => loadVectorStore(EVAL_TENANT),
  ...(values.judge ? { judge: openAIJudge() } : {}),
  onStage: (r: any) => {
    // Saved after every stage, so an interrupted run keeps what it paid for.
    finished.push(r);
    save({ partial: true, stages: finished });
    print(
      `${r.documents} docs, ${r.chunks} chunks: top-3 ${pct(r.latest.retrievalHitAt3)}, top-10 ${pct(r.latest.retrievalHitAt10)}, ` +
        `correct citation ${pct(r.latest.answeredWithCorrectCitation)} (at least ${pct(r.latest.answeredWithCorrectCitationLowerBound)}), ` +
        `refusals ${pct(r.latest.correctRefusals)}, first token p95 ${Math.round(r.latest.firstTokenMsP95)} ms`
    );
  },
});
console.log = print;

if (result.failedDocuments.length > 0) {
  console.log(`${result.failedDocuments.length} documents failed to ingest:`);
  for (const f of result.failedDocuments) console.log(`  ${f.name}: ${f.reason}`);
}
save(result);
console.log(`Wrote ${out}`);
if (!keepStore) fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true });

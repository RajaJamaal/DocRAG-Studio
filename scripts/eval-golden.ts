// Usage: npm run eval:golden   (needs OPENAI_API_KEY; makes real, paid API calls)
// Ingests the synthetic fixtures into a throwaway local store, then scores the golden set.
import fs from "fs";
import os from "os";
import path from "path";

if (!process.env.OPENAI_API_KEY) {
  console.error("OPENAI_API_KEY is not set. The golden eval needs real embeddings and a real model.");
  process.exit(1);
}
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "docrag-eval-"));
process.env.VECTOR_STORE_PROVIDER = "local";
process.env.EMBEDDINGS_PROVIDER = "openai";

const { buildIngestionGraph } = await import("../packages/graph/ingestionGraph.js");
const { loadVectorStore } = await import("../packages/retrieval/vectorStoreLoader/index.js");
const { evaluateGolden } = await import("../packages/eval/golden.js");

const golden = JSON.parse(fs.readFileSync("tests/golden/questions.json", "utf-8"));
const files = golden.fixtures.map((f: string) => path.resolve("tests/fixtures", f));
await buildIngestionGraph().invoke({
  tenantId: "eval",
  filePaths: files,
  sourceNames: Object.fromEntries(files.map((f: string) => [f, path.basename(f)])),
});

const minScore = process.env.MIN_RELEVANCE_SCORE ? Number(process.env.MIN_RELEVANCE_SCORE) : undefined;
const { rows, summary } = await evaluateGolden(golden.questions, await loadVectorStore("eval"), { topK: 3, minScore });
console.table(rows);
console.log(summary);

const outFile = path.join("docs", "eval", `golden-${new Date().toISOString().slice(0, 10)}.json`);
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify({ model: process.env.OPENAI_MODEL || "gpt-5-nano", minScore, summary, rows }, null, 2));
console.log(`Wrote ${outFile}`);

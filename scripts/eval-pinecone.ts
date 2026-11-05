// End-to-end accuracy and speed on Pinecone, reusing vectors saved by eval-scale --keep-store.
// Writes only to a namespace named eval-*, so other data in the index is untouched.
//   PINECONE_NAMESPACE=eval-x npm run eval:pinecone -- --load <store>/vectorstore.json
//   PINECONE_NAMESPACE=eval-x npm run eval:pinecone -- --questions q.json --out result.json [--judge]
//   PINECONE_NAMESPACE=eval-x npm run eval:pinecone -- --clear
import fs from "fs";
import { parseArgs } from "util";
import { Pinecone } from "@pinecone-database/pinecone";

const { values } = parseArgs({
  options: {
    load: { type: "string" },
    questions: { type: "string" },
    out: { type: "string" },
    judge: { type: "boolean", default: false },
    split: { type: "string" },
    topk: { type: "string", default: "3" },
    clear: { type: "boolean", default: false },
  },
});

const namespace = process.env.PINECONE_NAMESPACE ?? "";
if (!namespace.startsWith("eval-")) {
  console.error('PINECONE_NAMESPACE must start with "eval-". This script never touches other data.');
  process.exit(1);
}
process.env.VECTOR_STORE_PROVIDER = "pinecone";
process.env.EMBEDDINGS_PROVIDER = "openai";

const indexName = process.env.PINECONE_INDEX || "docrag-studio-index";
const index = new Pinecone({ apiKey: process.env.PINECONE_API_KEY! }).index(indexName);
const recordCount = async () => (await index.describeIndexStats()).namespaces?.[namespace]?.recordCount ?? 0;

const { PineconeVectorStore } = await import("../packages/retrieval/vectorStoreLoader/pinecone.js");

if (values.load) {
  const existing = await recordCount();
  if (existing > 0) {
    console.error(`Namespace ${namespace} already holds ${existing} records. Use --clear first.`);
    process.exit(1);
  }
  const rows = JSON.parse(fs.readFileSync(values.load, "utf-8"));
  const docs = rows.map((r: any) => ({ pageContent: r.text, metadata: { ...r.metadata, embedding: r.embedding } }));
  const start = performance.now();
  await new PineconeVectorStore().addDocuments(docs);
  console.log(`Upserted ${docs.length} in ${Math.round((performance.now() - start) / 1000)} s. Waiting for them to become searchable.`);
  const waitStart = performance.now();
  while ((await recordCount()) < docs.length) {
    if (performance.now() - waitStart > 300_000) throw new Error("Records not visible after 5 minutes");
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  console.log(`Visible after ${Math.round((performance.now() - waitStart) / 1000)} s.`);
}

if (values.questions) {
  const { evaluateGolden } = await import("../packages/eval/golden.js");
  const { parseQuestions, judgeRows } = await import("../packages/eval/scale.js");
  const { openAIJudge } = await import("../packages/eval/judge.js");
  const { modelSettings } = await import("../packages/retrieval/ragChain.js");
  const format = values.questions.endsWith(".json") ? "json" : "csv";
  // dev: tune on these. test: score the final choice on these once, so tuning cannot flatter it.
  const parity = (id: string) => Number(id.replace(/\D/g, "")) % 2;
  const questions = parseQuestions(fs.readFileSync(values.questions, "utf-8"), format).filter(
    (q) => !values.split || parity(q.id) === (values.split === "dev" ? 0 : 1)
  );
  const records = await recordCount();
  const print = console.log;
  console.log = () => {};
  const { rows, summary } = await evaluateGolden(questions, new PineconeVectorStore(), { topK: Number(values.topk) });
  const judged = values.judge ? await judgeRows(rows, questions, openAIJudge()) : undefined;
  console.log = print;
  const { modelName, modelKwargs } = modelSettings() as any;
  const config = { model: modelName, modelKwargs, topK: Number(values.topk), prompt: process.env.RAG_PROMPT ?? "v1", split: values.split ?? "all", questions: questions.length, records };
  console.log(JSON.stringify({ ...config, summary, judged }));
  if (values.out) fs.writeFileSync(values.out, JSON.stringify({ ...config, summary, judged, rows }, null, 2));
}

if (values.clear) {
  await index.namespace(namespace).deleteAll();
  console.log(`Cleared ${namespace}. Other namespaces untouched.`);
}

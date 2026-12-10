import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { useTestEnv } from "./helpers.js";

const dataDir = useTestEnv();
const { parseQuestions, listDocuments, planStages, runScaleEval } = await import("../packages/eval/scale.js");
const { loadVectorStore } = await import("../packages/retrieval/vectorStoreLoader/index.js");

const docs = fs.mkdtempSync(path.join(os.tmpdir(), "docrag-scale-docs-"));
after(() => fs.rmSync(docs, { recursive: true, force: true }));
fs.writeFileSync(path.join(docs, "gold.txt"), "Backups are kept for 35 days.");
for (let i = 0; i < 9; i++) fs.writeFileSync(path.join(docs, `other${i}.txt`), `Unrelated distractor number ${i}.`);
fs.writeFileSync(path.join(docs, "copy.txt"), "Backups are kept for 35 days.");
fs.writeFileSync(path.join(docs, "empty.txt"), "   ");
const q = (id: string, source: string | null) => ({ id, question: `${id}?`, answerable: !!source, gold: source ? { source, page: null } : null });

test("questions CSV: a blank source means unanswerable, and page and type are optional", () => {
  const parsed = parseQuestions("id,question,source,page,type\na,One?,p.pdf,3,policy\nb,Two?,,,\n,Three?,m.md,,\n", "csv");
  assert.deepEqual(parsed[0], { id: "a", question: "One?", answerable: true, gold: { source: "p.pdf", page: 3 }, type: "policy" });
  assert.equal(parsed[1].answerable, false);
  assert.deepEqual(parsed[2].gold, { source: "m.md", page: null });
  assert.equal(parsed[2].id, "q3");
});

test("the template file parses", () => {
  assert.equal(parseQuestions(fs.readFileSync("tests/golden/questions-template.csv", "utf-8"), "csv").length, 2);
});

test("stages are nested, gold documents always come first, and the order is repeatable", () => {
  const files = listDocuments(docs);
  const stages = planStages(files, [q("a", "gold.txt")], [0.1, 0.5, 1]);
  assert.equal(path.basename(stages[0].files[0]), "gold.txt");
  assert.deepEqual(stages[1].files.slice(0, stages[0].files.length), stages[0].files);
  assert.equal(stages.at(-1)!.files.length, files.length);
  assert.deepEqual(planStages(files, [q("a", "gold.txt")], [0.5])[0].files, stages[1].files);
});

test("a gold document that is not in the folder stops the run before any cost", () => {
  assert.throws(() => planStages(listDocuments(docs), [q("a", "nope.pdf")], [1]), /not found: nope.pdf/);
});

test("repeated file names are rejected because citations identify documents by name", () => {
  const sub = path.join(docs, "sub");
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, "gold.txt"), "x");
  assert.throws(() => listDocuments(docs), /unique.*gold.txt/);
  fs.rmSync(sub, { recursive: true });
});

test("a full run grows the corpus, skips duplicates and survives a bad document", async () => {
  const model = {
    stream: async () =>
      (async function* () {
        yield { content: "Kept for 35 days [source:0]." };
      })(),
  };
  const seen: any[] = [];
  const files = listDocuments(docs);
  const { stages, failedDocuments } = await runScaleEval({
    files,
    questions: [{ ...q("a", "gold.txt"), type: "policy" }],
    fractions: [0.5, 1],
    runs: 2,
    retriever: () => loadVectorStore("eval"),
    answerOptions: { model: model as any },
    onStage: (r: any) => seen.push(r),
  });
  assert.equal(stages.length, 2);
  assert.equal(seen.length, 2);
  assert.ok(stages[1].documents > stages[0].documents);
  assert.equal(stages[1].documents + stages[1].duplicatesSkipped + stages[1].failedDocuments, files.length);
  assert.equal(stages[1].duplicatesSkipped, 1);
  assert.deepEqual(failedDocuments.map((f: any) => f.name), ["empty.txt"]);
  const vectors = JSON.parse(fs.readFileSync(path.join(dataDir, "tenants", "eval", "vectorstore.json"), "utf-8"));
  assert.equal(new Set(vectors.map((v: any) => v.metadata.source)).size, stages[1].documents, "each document stored once");
  assert.ok(stages[1].latest.firstTokenMsP95 >= 0);
  assert.deepEqual(stages[1].byType.policy.questions, 1);
});

test("several gold documents: all are kept and any one counts", () => {
  const [parsed] = parseQuestions("question,source\nOne?,gold.txt;other1.txt\n", "csv");
  assert.deepEqual(parsed.gold, { source: "gold.txt", page: null, alsoSources: ["other1.txt"] });
  const stage = planStages(listDocuments(docs), [parsed], [0.01])[0];
  assert.deepEqual(stage.files.map((f: string) => path.basename(f)).sort(), ["gold.txt", "other1.txt"]);
});

test("the judge grades final-stage answers, and skips refusals", async () => {
  const { parseVerdict, judgePrompt } = await import("../packages/eval/judge.js");
  assert.equal(parseVerdict(" Correct.\n"), "correct");
  assert.throws(() => parseVerdict("maybe"), /unexpected reply/);
  assert.match(judgePrompt({ id: "a", question: "Q?", answerable: true, gold: null, reference: "R" }, "A"), /<reference>R<\/reference>/);
});

import { answerQuery, type AnswerOptions } from "../retrieval/ragChain.js";
import type { RetrieverLike } from "../retrieval/vectorStoreLoader/index.js";
import { parseCsv, toCsv } from "./csv.js";

export const OUTPUT_HEADER = ["id", "question", "status", "answer", "citations", "snippets"];

// Input: CSV with a "question" column and an optional "id" column.
// Output: one row per question for human review. One failed question never stops the batch.
export async function runBatch(inputCsv: string, retriever: RetrieverLike, opts?: AnswerOptions): Promise<string> {
  const [header, ...rows] = parseCsv(inputCsv);
  if (!header) throw new Error("Input CSV is empty");
  const columns = header.map((h) => h.trim().toLowerCase());
  const questionCol = columns.indexOf("question");
  const idCol = columns.indexOf("id");
  if (questionCol === -1) throw new Error('Input CSV needs a "question" column');

  const out: string[][] = [OUTPUT_HEADER];
  let n = 0;
  for (const row of rows) {
    const question = (row[questionCol] ?? "").trim();
    if (!question) continue;
    n++;
    const id = idCol >= 0 && row[idCol]?.trim() ? row[idCol].trim() : String(n);
    // Sequential on purpose: predictable order and gentle on API rate limits.
    try {
      const result = await answerQuery(retriever, question, opts);
      out.push([
        id,
        question,
        result.status,
        result.answer,
        result.sources.map((s) => (s.page ? `${s.title} p.${s.page}` : s.title)).join("; "),
        result.sources.map((s) => s.snippet.replace(/\s+/g, " ").slice(0, 200)).join(" | "),
      ]);
    } catch (err) {
      out.push([id, question, "error", (err as Error).message, "", ""]);
    }
  }
  return toCsv(out);
}

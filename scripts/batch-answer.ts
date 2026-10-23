// Usage: npm run batch -- questions.csv answers.csv
import fs from "fs";
import { loadVectorStore } from "../packages/retrieval/vectorStoreLoader/index.js";
import { runBatch } from "../packages/batch/runBatch.js";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("Usage: npm run batch -- <questions.csv> <answers.csv>");
  process.exit(1);
}
const csv = await runBatch(fs.readFileSync(input, "utf-8"), await loadVectorStore());
fs.writeFileSync(output, csv);
console.log(`Wrote ${output}`);

// Measures what a user waits for, through the real HTTP streaming route, one request at a time.
// Usage: node --no-warnings --loader ts-node/esm scripts/bench-route.ts <baseUrl> <questions.json> <count>
import fs from "fs";

const [base, file, count] = process.argv.slice(2);
const questions = JSON.parse(fs.readFileSync(file, "utf-8")).questions.slice(0, Number(count));
const first: number[] = [];
const total: number[] = [];
let failed = 0;

for (const q of questions) {
  const start = performance.now();
  let firstToken: number | undefined;
  const res = await fetch(`${base}/api/routes/query-stream?q=${encodeURIComponent(q.question)}`);
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of res.body as any) {
    text += decoder.decode(chunk, { stream: true });
    if (firstToken === undefined && text.includes("event: token")) firstToken = performance.now() - start;
  }
  if (text.includes("event: error") || firstToken === undefined) failed++;
  else {
    first.push(firstToken);
    total.push(performance.now() - start);
  }
}

const at = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]);
};
const under = first.filter((ms) => ms < 1000).length;
console.log(JSON.stringify({ requests: questions.length, failed, firstTokenP50: at(first, 50), firstTokenP95: at(first, 95), totalP50: at(total, 50), totalP95: at(total, 95), firstTokenUnder1s: under }));

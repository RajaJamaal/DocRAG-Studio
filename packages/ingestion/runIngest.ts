// Usage: npm run ingest -- <tenant-id> <file> [more files...]
// Same pipeline and duplicate check as the upload route.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { buildIngestionGraph } from "../graph/ingestionGraph.js";
import { loadVectorStore } from "../retrieval/vectorStoreLoader/index.js";
import { assertTenantId } from "../config/index.js";

const [tenantId, ...files] = process.argv.slice(2);
if (!tenantId || files.length === 0) {
  console.error("Usage: npm run ingest -- <tenant-id> <file> [more files...]");
  process.exit(1);
}
assertTenantId(tenantId);

const store = await loadVectorStore(tenantId);
const graph = buildIngestionGraph();
let failed = 0;
for (const file of files) {
  const name = path.basename(file);
  const hash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  if (await store.hasDocument(name, hash)) {
    console.log(`skipped ${name}: already ingested for ${tenantId}`);
    continue;
  }
  try {
    const state = await graph.invoke({ tenantId, filePaths: [file], fileHashes: { [file]: hash }, sourceNames: { [file]: name } });
    console.log(`ingested ${name}: ${state.processedChunks ?? 0} chunks`);
  } catch (err) {
    failed++;
    console.error(`failed ${name}: ${(err as Error).message}`);
  }
}
process.exit(failed > 0 ? 1 : 0);

import fs from "fs";
import os from "os";
import path from "path";

// Call BEFORE importing app modules: packages/config reads env at import time.
export function useTestEnv(extra: Record<string, string> = {}): string {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "docrag-test-"));
  process.env.DATA_DIR = dataDir;
  process.env.EMBEDDINGS_PROVIDER = "fake";
  process.env.VECTOR_STORE_PROVIDER = "local";
  delete process.env.OPENAI_API_KEY;
  Object.assign(process.env, extra);
  return dataDir;
}

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import type { AddressInfo } from "net";
import { useTestEnv } from "./helpers.js";

const MAX = 200;
const dataDir = useTestEnv({ MAX_UPLOAD_BYTES: String(MAX) });
const uploadsDir = path.join(dataDir, "tenants", "acme", "uploads");
const { startServer } = await import("../apps/api/server.js");
const { createKey } = await import("../packages/auth/keys.js");
const { key } = await createKey("acme", "test");
const authHeader = { Authorization: `Bearer ${key}` };
const { sanitizeDisplayName } = await import("../apps/api/routes/upload.js");

const server = await startServer({ port: 0 });
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/routes/upload`;
after(() => server.close());

const upload = (name: string, body: string) =>
  fetch(url, { method: "POST", headers: { "X-File-Name": name, ...authHeader }, body });
const storedFiles = () => (fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir) : []);

test("a ../ file name cannot write outside the uploads folder", async () => {
  const res = await upload("../../escape.txt", "traversal attempt content");
  assert.equal(res.status, 200);
  assert.equal(fs.existsSync(path.join(dataDir, "..", "escape.txt")), false);
  assert.ok(storedFiles().every((f) => /^[0-9a-f-]{36}\.txt$/.test(f)));
});

test("citations keep the original file name, not the generated ID", () => {
  const vectors = JSON.parse(fs.readFileSync(path.join(dataDir, "tenants", "acme", "vectorstore.json"), "utf-8"));
  assert.ok(vectors.length > 0);
  assert.ok(vectors.every((v: any) => v.metadata.source === "escape.txt"));
});

test("the same content twice is rejected with 409", async () => {
  const res = await upload("renamed.txt", "traversal attempt content");
  assert.equal(res.status, 409);
});

test("an unsupported type is rejected with 415 before anything is written", async () => {
  const before = storedFiles().length;
  const res = await upload("payload.js", "console.log('x')");
  assert.equal(res.status, 415);
  assert.equal(storedFiles().length, before);
});

test("an oversized upload is rejected with 413 and leaves no file", async () => {
  const before = storedFiles().length;
  const res = await upload("big.txt", "x".repeat(MAX + 1));
  assert.equal(res.status, 413);
  assert.equal(storedFiles().length, before);
});

// TODO(user): implement the Phase 0 piece in apps/api/routes/upload.ts, then remove .skip.
test.skip("display names lose control characters", () => {
  assert.equal(sanitizeDisplayName("ev\u0000il\n.txt"), "evil.txt");
});

test.skip("display names are capped at 200 characters and keep the extension", () => {
  const name = sanitizeDisplayName(`${"a".repeat(300)}.pdf`);
  assert.equal(name.length, 200);
  assert.ok(name.endsWith(".pdf"));
});

test("an oversized chunked upload with no Content-Length is stopped while streaming", async () => {
  const http = await import("http");
  const before = storedFiles().length;
  const status = await new Promise<number>((resolve, rejectReq) => {
    const req = http.request(url, { method: "POST", headers: { "X-File-Name": "chunked.txt", ...authHeader } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", rejectReq);
    req.write("y".repeat(MAX)); // chunked: no Content-Length header is sent
    req.end("y".repeat(MAX));
  });
  assert.equal(status, 413);
  assert.equal(storedFiles().length, before);
});

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { useTestEnv } from "./helpers.js";

const dataDir = useTestEnv();
const file = path.join(dataDir, "vectorstore.json");
const { LocalVectorStore } = await import("../packages/retrieval/vectorStoreLoader/local.js");

const doc = (text: string, source = "a.txt") =>
  ({ pageContent: text, metadata: { source, hash: source, embedding: [0.1, 0.2, 0.3] } }) as any;
const onDisk = () => JSON.parse(fs.readFileSync(file, "utf-8"));

beforeEach(() => fs.rmSync(file, { force: true }));

test("a missing file is an empty store", async () => {
  assert.deepEqual(await new LocalVectorStore(file).similaritySearch("q"), []);
});

test("an unreadable file makes reads and writes fail, and is left untouched", async () => {
  const corrupt = '[{"id":"1","embedding":[0.1],"text":"precious"'; // truncated JSON
  fs.writeFileSync(file, corrupt);
  await assert.rejects(() => new LocalVectorStore(file).similaritySearch("q"), /unreadable/);
  await assert.rejects(() => new LocalVectorStore(file).addDocuments([doc("new")]), /unreadable/);
  await assert.rejects(() => new LocalVectorStore(file).hasDocument("a.txt", "h"), /unreadable/);
  assert.equal(fs.readFileSync(file, "utf-8"), corrupt);
});

test("a file that is valid JSON but not a list is also refused", async () => {
  fs.writeFileSync(file, '{"not":"a list"}');
  await assert.rejects(() => new LocalVectorStore(file).addDocuments([doc("new")]), /unreadable/);
  assert.equal(fs.readFileSync(file, "utf-8"), '{"not":"a list"}');
});

test("simultaneous writers from separate instances lose nothing", async () => {
  await Promise.all(
    Array.from({ length: 8 }, (_, i) => new LocalVectorStore(file).addDocuments([doc(`chunk ${i}`, `${i}.txt`)]))
  );
  assert.equal(onDisk().length, 8);
});

test("a write leaves no temp files and does not store the embedding twice", async () => {
  await new LocalVectorStore(file).addDocuments([doc("one")]);
  assert.deepEqual(fs.readdirSync(dataDir).filter((f) => f.includes(".tmp")), []);
  const [row] = onDisk();
  assert.deepEqual(row.embedding, [0.1, 0.2, 0.3]);
  assert.equal("embedding" in row.metadata, false);
});

test("hitting the size limit fails clearly and keeps the existing data", async () => {
  await new LocalVectorStore(file).addDocuments([doc("keep me")]);
  const before = fs.readFileSync(file, "utf-8");
  const real = JSON.stringify;
  JSON.stringify = () => { throw new RangeError("Invalid string length"); };
  try {
    await assert.rejects(() => new LocalVectorStore(file).addDocuments([doc("too much")]), /too large for the local store/);
  } finally {
    JSON.stringify = real;
  }
  assert.equal(fs.readFileSync(file, "utf-8"), before);
});

test("files written by older versions still load", async () => {
  const old = [{ id: "1", embedding: [1, 0, 0], text: "legacy", metadata: { source: "old.txt", hash: "h", embedding: [1, 0, 0] } }];
  fs.writeFileSync(file, JSON.stringify(old, null, 2));
  assert.equal(await new LocalVectorStore(file).hasDocument("x", "h"), true);
});

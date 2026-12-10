import { test } from "node:test";
import assert from "node:assert/strict";
import { createSseParser, readSse } from "../apps/web/app/sse.js";

test("events split across network chunks are reassembled", () => {
  const parse = createSseParser();
  assert.deepEqual(parse('event: token\ndata: {"token":"Hel'), []);
  assert.deepEqual(parse('lo"}\n\nevent: sources\r\ndata: {"sources":[]}\r\n\r\n'), [
    { event: "token", data: '{"token":"Hello"}' },
    { event: "sources", data: '{"sources":[]}' },
  ]);
});

test("multi-line data is joined and comments are ignored", () => {
  assert.deepEqual(createSseParser()(": keep-alive\nevent: x\ndata: a\ndata: b\n\n"), [{ event: "x", data: "a\nb" }]);
});

test("readSse yields events from a byte stream", async () => {
  const bytes = new TextEncoder().encode("event: token\ndata: 1\n\nevent: done\ndata: [DONE]\n\n");
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes.slice(0, 7));
      c.enqueue(bytes.slice(7));
      c.close();
    },
  });
  const events: string[] = [];
  for await (const e of readSse(body)) events.push(e.event);
  assert.deepEqual(events, ["token", "done"]);
});

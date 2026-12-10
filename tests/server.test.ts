import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "net";
import { useTestEnv } from "./helpers.js";

useTestEnv();
delete process.env.HOST;
delete process.env.CORS_ORIGINS;
const { startServer } = await import("../apps/api/server.js");

const server = await startServer({ port: 0 });
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => server.close());

test("listens on loopback only by default", () => {
  assert.equal((server.address() as AddressInfo).address, "127.0.0.1");
});

test("the local web app origin gets CORS headers", async () => {
  const res = await fetch(`${base}/health`, { headers: { Origin: "http://localhost:3000" } });
  assert.equal(res.headers.get("access-control-allow-origin"), "http://localhost:3000");
});

test("a foreign origin gets no CORS headers, including on preflight", async () => {
  const res = await fetch(`${base}/health`, { headers: { Origin: "https://evil.example" } });
  assert.equal(res.headers.get("access-control-allow-origin"), null);
  const pre = await fetch(`${base}/api/routes/upload`, {
    method: "OPTIONS",
    headers: { Origin: "https://evil.example", "Access-Control-Request-Headers": "x-file-name" },
  });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), null);
});

test("the web app's keyed POST passes the browser's CORS preflight", async () => {
  const pre = await fetch(`${base}/api/routes/query-stream`, {
    method: "OPTIONS",
    headers: { Origin: "http://localhost:3000", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" },
  });
  assert.equal(pre.headers.get("access-control-allow-origin"), "http://localhost:3000");
  assert.match(pre.headers.get("access-control-allow-methods") ?? "", /POST/);
  const allowed = (pre.headers.get("access-control-allow-headers") ?? "").toLowerCase();
  assert.ok(allowed.includes("authorization") && allowed.includes("content-type"));
});

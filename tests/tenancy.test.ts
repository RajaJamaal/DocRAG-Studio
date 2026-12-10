// Isolation tests through the real HTTP server, with two tenants on the local store.
// The fake chat model echoes the passage it was given, so any leak shows up in the answer.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import type { AddressInfo } from "net";
import { useTestEnv } from "./helpers.js";

const dataDir = useTestEnv({ CHAT_PROVIDER: "fake" });
const { createKey, revokeKey } = await import("../packages/auth/keys.js");
const { startServer } = await import("../apps/api/server.js");

const alpha = await createKey("alpha", "test");
const beta = await createKey("beta", "test");
const revoked = await createKey("alpha", "old");
await revokeKey(revoked.record.keyId);

const server = await startServer({ port: 0 });
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/routes`;
after(() => server.close());

const ALPHA_TEXT = "Alpha backups are retained for 35 days in the alpha vault.";
const BETA_TEXT = "Beta backups are retained for 90 days in the beta bunker.";
// Changes the first secret character to a different one. (The last character carries only 4 bits,
// so overwriting it with a fixed letter sometimes leaves the key unchanged.)
const tamper = (key: string) => {
  const i = key.lastIndexOf("_") + 1;
  return key.slice(0, i) + (key[i] === "A" ? "B" : "A") + key.slice(i + 1);
};
const auth = (key?: string, extra: Record<string, string> = {}) => ({ ...(key ? { Authorization: `Bearer ${key}` } : {}), ...extra });

const upload = (key: string | undefined, name: string, body: string, extra = {}) =>
  fetch(`${base}/upload`, { method: "POST", headers: { "X-File-Name": name, ...auth(key, extra) }, body });

async function ask(key: string | undefined, q: string, extra: Record<string, string> = {}) {
  const res = await fetch(`${base}/query-stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth(key, extra) },
    body: JSON.stringify({ q }),
  });
  const text = await res.text();
  const answer = [...text.matchAll(/event: token\ndata: (.*)\n/g)].map((m) => JSON.parse(m[1]).token).join("");
  const sources = [...text.matchAll(/event: sources\ndata: (.*)\n/g)].flatMap((m) => JSON.parse(m[1]).sources);
  return { status: res.status, answer, sources, raw: text };
}

test("both tenants can upload, and each gets its own folder", async () => {
  assert.equal((await upload(alpha.key, "alpha-policy.txt", ALPHA_TEXT)).status, 200);
  assert.equal((await upload(beta.key, "beta-policy.txt", BETA_TEXT)).status, 200);
  const tenants = path.join(dataDir, "tenants");
  assert.deepEqual(fs.readdirSync(tenants).sort(), ["alpha", "beta"]);
  assert.equal(fs.readFileSync(path.join(tenants, "alpha", "vectorstore.json"), "utf-8").includes("beta"), false);
});

test("requests without a valid key are rejected", async () => {
  for (const key of [undefined, "drs_000000000000_" + "x".repeat(43), revoked.key, tamper(alpha.key)]) {
    assert.equal((await ask(key, "backups?")).status, 401);
    assert.equal((await upload(key, "x.txt", "x")).status, 401);
  }
  const old = await fetch(`${base}/query?q=backups`);
  assert.equal(old.status, 401);
});

test("tenant A cannot retrieve, cite or stream tenant B's content, even when asking for it word for word", async () => {
  for (const q of ["How long are backups retained?", BETA_TEXT]) {
    const a = await ask(alpha.key, q);
    assert.equal(a.status, 200);
    assert.equal(a.raw.includes("bunker"), false, "beta text leaked into alpha's stream");
    assert.ok(a.sources.every((s: any) => s.title === "alpha-policy.txt"));
    const b = await ask(beta.key, q);
    assert.equal(b.raw.includes("alpha vault"), false, "alpha text leaked into beta's stream");
    assert.ok(b.sources.every((s: any) => s.title === "beta-policy.txt"));
  }
});

test("a tenant chosen by the client is ignored: the key decides", async () => {
  const a = await ask(alpha.key, "backups?", { "X-Tenant-Id": "beta" });
  assert.equal(a.raw.includes("bunker"), false);
  const viaQuery = await fetch(`${base}/query?q=backups&tenant=beta`, { headers: auth(alpha.key) });
  const body = await viaQuery.json();
  assert.equal(JSON.stringify(body).includes("bunker"), false);
});

test("duplicate detection is per tenant, so a 409 never reveals another tenant's file", async () => {
  assert.equal((await upload(alpha.key, "copy.txt", BETA_TEXT)).status, 200, "same content as beta's file must not 409 for alpha");
  assert.equal((await upload(beta.key, "again.txt", BETA_TEXT)).status, 409, "beta re-uploading its own content is a duplicate");
});

test("API keys are stored only as hashes", () => {
  const stored = fs.readFileSync(path.join(dataDir, "keys.json"), "utf-8");
  // drs_ + 12 hex + _ = 17 characters; the secret is everything after. It can itself contain "_".
  for (const key of [alpha.key, beta.key]) {
    assert.equal(key.slice(17).length, 43);
    assert.equal(stored.includes(key.slice(17)), false);
  }
});

test("tenant ids that could escape a folder or namespace are refused", async () => {
  for (const bad of ["../beta", "Alpha", "a b", "", "x".repeat(41)]) {
    await assert.rejects(() => createKey(bad, "t"), /Invalid tenant id/);
  }
});

test("whoami reports the key's tenant and nothing else", async () => {
  const res = await fetch(`${base}/whoami`, { headers: auth(alpha.key) });
  assert.deepEqual(await res.json(), { tenantId: "alpha" });
  assert.equal((await fetch(`${base}/whoami`)).status, 401);
});

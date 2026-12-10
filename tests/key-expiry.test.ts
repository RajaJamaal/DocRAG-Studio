import { test } from "node:test";
import assert from "node:assert/strict";
import { useTestEnv } from "./helpers.js";

useTestEnv();
const { createKey, authenticate } = await import("../packages/auth/keys.js");

// TODO(user): implement expiresInDays in packages/auth/keys.ts, then remove .skip.
test.skip("a key with an expiry in the future works", async () => {
  const { key, record } = await createKey("acme", "temp", { expiresInDays: 1 });
  assert.ok(record.expiresAt);
  assert.deepEqual(await authenticate(`Bearer ${key}`), { tenantId: "acme", keyId: record.keyId });
});

test.skip("an expired key is rejected", async () => {
  const { key } = await createKey("acme", "temp", { expiresInDays: -1 });
  assert.equal(await authenticate(`Bearer ${key}`), null);
});

test("keys without an expiry keep working", async () => {
  const { key } = await createKey("acme", "forever");
  assert.equal((await authenticate(`Bearer ${key}`))?.tenantId, "acme");
});

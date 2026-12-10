import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { KEYS_FILE, assertTenantId } from "../config/index.js";

// A key looks like drs_<keyId>_<secret>. The keyId finds the record; only a SHA-256 hash of
// the whole key is stored. The secret is 32 random bytes, so a slow password hash adds nothing.
export type KeyRecord = { keyId: string; tenantId: string; hash: string; label: string; createdAt: string; revokedAt?: string; expiresAt?: string };
export type Principal = { tenantId: string; keyId: string };

const KEY_FORMAT = /^drs_([a-f0-9]{12})_([A-Za-z0-9_-]{43})$/;
const sha256 = (text: string) => crypto.createHash("sha256").update(text).digest("hex");

async function readKeys(): Promise<KeyRecord[]> {
  try {
    return JSON.parse(await fs.readFile(KEYS_FILE, "utf-8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err; // an unreadable key file must not silently become "no keys"
  }
}

async function writeKeys(records: KeyRecord[]): Promise<void> {
  await fs.mkdir(path.dirname(KEYS_FILE), { recursive: true });
  const tmp = `${KEYS_FILE}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(records, null, 2), { mode: 0o600 });
  await fs.rename(tmp, KEYS_FILE);
}

// The full key is returned once, here. It cannot be recovered later.
// TODO(user, Phase 1B piece): support opts.expiresInDays. Store expiresAt on the record, and make
// authenticate() reject a key once that time has passed. Tests: tests/key-expiry.test.ts (skipped).
export async function createKey(tenantId: string, label: string, opts: { expiresInDays?: number } = {}): Promise<{ key: string; record: KeyRecord }> {
  assertTenantId(tenantId);
  const keyId = crypto.randomBytes(6).toString("hex");
  const key = `drs_${keyId}_${crypto.randomBytes(32).toString("base64url")}`;
  const record: KeyRecord = { keyId, tenantId, hash: sha256(key), label, createdAt: new Date().toISOString() };
  await writeKeys([...(await readKeys()), record]);
  return { key, record };
}

export async function listKeys(): Promise<Omit<KeyRecord, "hash">[]> {
  return (await readKeys()).map(({ hash, ...rest }) => rest);
}

export async function revokeKey(keyId: string): Promise<boolean> {
  const records = await readKeys();
  const record = records.find((r) => r.keyId === keyId && !r.revokedAt);
  if (!record) return false;
  record.revokedAt = new Date().toISOString();
  await writeKeys(records);
  return true;
}

// The tenant comes only from the key. Nothing the client sends can choose it.
export async function authenticate(authorization: string | undefined): Promise<Principal | null> {
  const key = authorization?.match(/^Bearer (\S+)$/)?.[1];
  const match = key?.match(KEY_FORMAT);
  if (!key || !match) return null;
  const record = (await readKeys()).find((r) => r.keyId === match[1]);
  if (!record || record.revokedAt) return null;
  const expected = Buffer.from(record.hash, "hex");
  const actual = Buffer.from(sha256(key), "hex");
  return crypto.timingSafeEqual(expected, actual) ? { tenantId: record.tenantId, keyId: record.keyId } : null;
}

// Usage:
//   npm run tenant -- create <tenant-id> [label]   prints the key once
//   npm run tenant -- list
//   npm run tenant -- revoke <key-id>
import { createKey, listKeys, revokeKey } from "../packages/auth/keys.js";

const [command, arg, label] = process.argv.slice(2);
if (command === "create" && arg) {
  const { key, record } = await createKey(arg, label ?? "");
  console.log(`Tenant ${record.tenantId}, key id ${record.keyId}. Save this key now; it is not stored and cannot be shown again:\n${key}`);
} else if (command === "list") {
  console.table(await listKeys());
} else if (command === "revoke" && arg) {
  console.log((await revokeKey(arg)) ? `Revoked ${arg}` : `No active key ${arg}`);
} else {
  console.error("Usage: npm run tenant -- create <tenant-id> [label] | list | revoke <key-id>");
  process.exit(1);
}

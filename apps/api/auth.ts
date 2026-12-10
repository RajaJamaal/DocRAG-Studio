import type { IncomingMessage, ServerResponse } from "http";
import { authenticate } from "../../packages/auth/keys.js";

// Returns the tenant for a valid key, or answers 401 and returns null.
// The tenant is never read from headers, query parameters or the body.
export async function requireTenant(req: IncomingMessage, res: ServerResponse): Promise<string | null> {
  const principal = await authenticate(req.headers.authorization);
  if (principal) return principal.tenantId;
  res.statusCode = 401;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("WWW-Authenticate", 'Bearer realm="docrag"');
  res.end(JSON.stringify({ error: "Missing or invalid API key" }));
  return null;
}

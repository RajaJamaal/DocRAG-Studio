import type { IncomingMessage, ServerResponse } from "http";
import { requireTenant } from "../auth.js";

// Lets a client confirm which tenant a key belongs to, for example before saving it.
export default async function handler(req: IncomingMessage, res: ServerResponse & { json?: (b: unknown) => void }) {
  const tenantId = await requireTenant(req, res);
  if (!tenantId) return;
  res.statusCode = 200;
  res.json?.({ tenantId });
}

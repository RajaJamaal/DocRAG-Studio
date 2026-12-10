import path from "path";

// DATA_DIR lets each test run, or each deployment, use its own folder.
export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), "data"));
export const KEYS_FILE = path.join(DATA_DIR, "keys.json");

export const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES) || 20 * 1024 * 1024;
export const ALLOWED_UPLOAD_EXTENSIONS = [".pdf", ".docx", ".txt", ".md"];

// Tenant ids become folder names, Pinecone namespaces and Chroma collection names,
// so only lowercase letters, digits and inner hyphens are allowed.
const TENANT_ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

export function assertTenantId(tenantId: string): string {
  if (!TENANT_ID.test(tenantId)) {
    throw new Error(`Invalid tenant id "${tenantId}". Use 1 to 40 lowercase letters, digits or inner hyphens.`);
  }
  return tenantId;
}

export function tenantDir(tenantId: string): string {
  return path.join(DATA_DIR, "tenants", assertTenantId(tenantId));
}

export const tenantStoreFile = (tenantId: string) => path.join(tenantDir(tenantId), "vectorstore.json");
export const tenantUploadsDir = (tenantId: string) => path.join(tenantDir(tenantId), "uploads");

export const CONFIG = {
  VECTOR_STORE_PROVIDER: process.env.VECTOR_STORE_PROVIDER || "local",
};

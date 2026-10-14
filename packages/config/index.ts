import path from "path";

// DATA_DIR lets each pilot client (and each test run) use its own folder.
export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), "data"));
export const VECTOR_STORE_DIR = path.join(DATA_DIR, "vectorstore");
export const VECTOR_STORE_FILE = path.join(DATA_DIR, "vectorstore.json");
export const SAMPLE_FILE = path.join(DATA_DIR, "sample.txt");
export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");

export const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES) || 20 * 1024 * 1024;
export const ALLOWED_UPLOAD_EXTENSIONS = [".pdf", ".docx", ".txt", ".md"];

export const CONFIG = {
    VECTOR_STORE_PROVIDER: process.env.VECTOR_STORE_PROVIDER || "local",
};

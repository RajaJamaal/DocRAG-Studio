import path from "path";
import fs from "fs/promises";
import crypto from "crypto";
import type { VectorStoreLike, DocumentLike } from "./types.js";
import type { Document } from "@langchain/core/documents";
import { VECTOR_STORE_FILE, VECTOR_STORE_DIR } from "../../config/index.js";
import { embedQuery } from "./embeddings.js";

type StoredVector = {
    id: string;
    embedding: number[];
    text: string;
    metadata?: Record<string, any>;
};

function cosineSimilarity(a: number[], b: number[]) {
    let dot = 0;
    let na = 0;
    let nb = 0;
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
        const av = Number.isFinite(a[i]) ? a[i] : 0;
        const bv = Number.isFinite(b[i]) ? b[i] : 0;
        dot += av * bv;
        na += av * av;
        nb += bv * bv;
    }
    if (na === 0 || nb === 0) return 0;
    return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function unreadable(file: string, err: unknown): Error {
    const reason = (err as Error).message;
    const hint = reason.includes("Invalid string length") ? " The file is too large for the local store; use Pinecone." : "";
    return new Error(
        `Local vector store ${file} is unreadable: ${reason}.${hint} Refusing to continue, because a write would erase it. Repair or move the file.`
    );
}

function parseRows(file: string, content: string): any[] {
    try {
        const parsed = JSON.parse(content);
        if (!Array.isArray(parsed)) throw new Error("expected a JSON list");
        return parsed;
    } catch (err) {
        throw unreadable(file, err);
    }
}

// Only "the file does not exist" means empty. Any other failure must stop the caller,
// because treating it as empty lets the next write replace the whole store.
async function readOrNull(file: string): Promise<string | null> {
    try {
        return await fs.readFile(file, "utf-8");
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw unreadable(file, err);
    }
}

async function readStore(): Promise<StoredVector[]> {
    const content = await readOrNull(VECTOR_STORE_FILE);
    const rows = content === null ? [] : (parseRows(VECTOR_STORE_FILE, content) as StoredVector[]);
    if (rows.length > 0) return rows;

    // Older layout: data/vectorstore/docs.json
    const legacyFile = path.join(VECTOR_STORE_DIR, "docs.json");
    const legacy = await readOrNull(legacyFile);
    if (!legacy) return [];
    return parseRows(legacyFile, legacy).map((r: any) => ({
        id: r.id ?? r.metadata?.id ?? crypto.randomUUID(),
        embedding: r.embedding ?? r.vector ?? [],
        text: r.pageContent ?? r.text ?? "",
        metadata: r.metadata ?? {},
    }));
}

// Write to a temp file, flush it, then rename. A crash leaves the old file or the new one, never half of one.
async function writeStore(vectors: StoredVector[]): Promise<void> {
    let json: string;
    try {
        json = JSON.stringify(vectors);
    } catch (err) {
        if (err instanceof RangeError) {
            throw new Error(`${vectors.length} chunks is too large for the local store; use Pinecone. Existing data is unchanged.`);
        }
        throw err;
    }
    await fs.mkdir(path.dirname(VECTOR_STORE_FILE), { recursive: true });
    const tmp = `${VECTOR_STORE_FILE}.${crypto.randomUUID()}.tmp`;
    try {
        const handle = await fs.open(tmp, "wx");
        try {
            await handle.writeFile(json);
            await handle.sync();
        } finally {
            await handle.close();
        }
        await fs.rename(tmp, VECTOR_STORE_FILE);
    } catch (err) {
        await fs.rm(tmp, { force: true });
        throw err;
    }
}

// Serialises writers in this process only. Two processes writing at once can still lose updates.
let writeQueue: Promise<unknown> = Promise.resolve();
function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = writeQueue.then(fn, fn);
    writeQueue = run.catch(() => undefined);
    return run;
}

export class LocalVectorStore implements VectorStoreLike {
    private vectors: StoredVector[] = [];
    private initialized = false;

    async init() {
        if (this.initialized) return;
        this.vectors = await readStore();
        this.initialized = true;
    }

    async similaritySearch(query: string, k = 3): Promise<DocumentLike[]> {
        await this.init();
        console.log('[LocalVectorStore] similaritySearch entry', { k });
        const qVec = await embedQuery(query);

        const scores = this.vectors.map((v) => ({
            score: cosineSimilarity(qVec, v.embedding),
            doc: { pageContent: v.text, metadata: v.metadata },
        }));

        scores.sort((a, b) => b.score - a.score);
        return scores.slice(0, k).map((s) => ({ ...s.doc, score: s.score }));
    }

    async addDocuments(documents: Document[]): Promise<void> {
        // Embed before taking the lock: it is slow and needs no shared state.
        const newVectors: StoredVector[] = await Promise.all(
            documents.map(async (doc) => {
                const { embedding, ...metadata } = doc.metadata ?? {};
                return {
                    id: crypto.randomUUID(),
                    embedding: (embedding as number[]) || (await embedQuery(doc.pageContent)),
                    text: doc.pageContent,
                    metadata,
                };
            })
        );

        await withWriteLock(async () => {
            // Re-read under the lock so another writer's chunks are not overwritten.
            const current = await readStore();
            current.push(...newVectors);
            await writeStore(current);
            this.vectors = current;
            this.initialized = true;
        });
    }

    async hasDocument(source: string, hash?: string): Promise<boolean> {
        await this.init();
        if (hash) {
            return this.vectors.some(v => v.metadata?.hash === hash);
        }
        return this.vectors.some(v => v.metadata?.source === source);
    }
}

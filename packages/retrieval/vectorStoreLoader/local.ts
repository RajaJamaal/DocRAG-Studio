import path from "path";
import fs from "fs/promises";
import crypto from "crypto";
import type { VectorStoreLike, DocumentLike } from "./types.js";
import type { Document } from "@langchain/core/documents";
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

async function readStore(file: string): Promise<StoredVector[]> {
    const content = await readOrNull(file);
    return content === null ? [] : (parseRows(file, content) as StoredVector[]);
}

// Write to a temp file, flush it, then rename. A crash leaves the old file or the new one, never half of one.
async function writeStore(file: string, vectors: StoredVector[]): Promise<void> {
    let json: string;
    try {
        json = JSON.stringify(vectors);
    } catch (err) {
        if (err instanceof RangeError) {
            throw new Error(`${vectors.length} chunks is too large for the local store; use Pinecone. Existing data is unchanged.`);
        }
        throw err;
    }
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
        const handle = await fs.open(tmp, "wx");
        try {
            await handle.writeFile(json);
            await handle.sync();
        } finally {
            await handle.close();
        }
        await fs.rename(tmp, file);
    } catch (err) {
        await fs.rm(tmp, { force: true });
        throw err;
    }
}

// Serialises writers to the same file in this process only. Two processes can still lose updates.
const writeQueues = new Map<string, Promise<unknown>>();
function withWriteLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
    const run = (writeQueues.get(file) ?? Promise.resolve()).then(fn, fn);
    writeQueues.set(file, run.catch(() => undefined));
    return run;
}

export class LocalVectorStore implements VectorStoreLike {
    private vectors: StoredVector[] = [];
    private initialized = false;

    // One file per tenant. The file path is the isolation boundary for this adapter.
    constructor(private readonly file: string) {}

    async init() {
        if (this.initialized) return;
        this.vectors = await readStore(this.file);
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

        await withWriteLock(this.file, async () => {
            // Re-read under the lock so another writer's chunks are not overwritten.
            const current = await readStore(this.file);
            current.push(...newVectors);
            await writeStore(this.file, current);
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

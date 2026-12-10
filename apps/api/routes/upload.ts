import fs from "fs";
import path from "path";
import crypto from "crypto";
import { tenantUploadsDir, MAX_UPLOAD_BYTES, ALLOWED_UPLOAD_EXTENSIONS } from "../../../packages/config/index.js";
import { requireTenant } from "../auth.js";
import { buildIngestionGraph } from "../../../packages/graph/ingestionGraph.js";
import { loadVectorStore } from "../../../packages/retrieval/vectorStoreLoader/index.js";

type NextApiRequest = import("http").IncomingMessage & {
    query?: Record<string, any> | string;
    body?: any;
};

type NextApiResponse<T = any> = import("http").ServerResponse & {
    json?: (body: T) => void;
};

// The client's file name is display metadata only. It never becomes part of a path.
// TODO(user, Phase 0 piece): also strip control characters and cap the length at
// 200 characters while keeping the extension. Tests: tests/upload.test.ts (skipped).
export function sanitizeDisplayName(raw: string): string {
    return path.basename(raw);
}

function reject(res: NextApiResponse, status: number, error: string) {
    res.statusCode = status;
    if (status === 413) res.setHeader("Connection", "close");
    res.json?.({ error });
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
    if (req.method !== "POST") return reject(res, 405, "Method not allowed");
    const tenantId = await requireTenant(req, res);
    if (!tenantId) return;

    const rawName = req.headers["x-file-name"];
    if (typeof rawName !== "string" || !rawName) return reject(res, 400, "Missing X-File-Name header");

    const displayName = sanitizeDisplayName(rawName);
    const ext = path.extname(displayName).toLowerCase();
    if (!ALLOWED_UPLOAD_EXTENSIONS.includes(ext)) {
        return reject(res, 415, `Unsupported file type. Allowed: ${ALLOWED_UPLOAD_EXTENSIONS.join(", ")}`);
    }
    if (Number(req.headers["content-length"] ?? 0) > MAX_UPLOAD_BYTES) {
        return reject(res, 413, `File exceeds ${MAX_UPLOAD_BYTES} bytes`);
    }

    const uploadsDir = tenantUploadsDir(tenantId);
    fs.mkdirSync(uploadsDir, { recursive: true });
    const storedName = `${crypto.randomUUID()}${ext}`;
    const filePath = path.join(uploadsDir, storedName);

    try {
        // "wx" fails instead of overwriting if the path somehow exists.
        const writeStream = fs.createWriteStream(filePath, { flags: "wx" });
        const hash = crypto.createHash("sha256");

        const outcome = await new Promise<"ok" | "too_large">((resolve, rejectStream) => {
            let bytes = 0;
            let tooLarge = false;
            req.on("data", (chunk: Buffer) => {
                if (tooLarge) return;
                bytes += chunk.length;
                if (bytes > MAX_UPLOAD_BYTES) {
                    tooLarge = true;
                    req.pause();
                    resolve("too_large");
                    return;
                }
                hash.update(chunk);
                writeStream.write(chunk);
            });
            req.on("end", () => resolve("ok"));
            req.on("error", rejectStream);
        });

        // Wait until the bytes are on disk before anything reads the file.
        await new Promise<void>((resolve, rejectWrite) => {
            writeStream.on("error", rejectWrite);
            writeStream.end(() => resolve());
        });

        if (outcome === "too_large") {
            fs.rmSync(filePath, { force: true });
            return reject(res, 413, `File exceeds ${MAX_UPLOAD_BYTES} bytes`);
        }

        const fileHash = hash.digest("hex");
        // The duplicate check only sees this tenant's store, so a 409 reveals nothing about others.
        const store = await loadVectorStore(tenantId);
        if (await store.hasDocument(displayName, fileHash)) {
            fs.rmSync(filePath, { force: true });
            return reject(res, 409, "Document already exists");
        }

        console.log(`[route:upload] tenant=${tenantId} ingesting ${storedName}`);
        const graph = buildIngestionGraph();
        const finalState = await graph.invoke({
            tenantId,
            filePaths: [filePath],
            fileHashes: { [filePath]: fileHash },
            sourceNames: { [filePath]: displayName },
        });

        res.statusCode = 200;
        res.json?.({ success: true, source: displayName, chunks: finalState?.processedChunks ?? 0 });
    } catch (err) {
        fs.rmSync(filePath, { force: true });
        console.error("[route:upload] Error:", (err as Error).message);
        return reject(res, 500, (err as Error).message);
    }
}

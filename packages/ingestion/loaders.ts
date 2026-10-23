import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import mammoth from "mammoth";

export type LoadedDocument = {
  id: string;
  pageContent: string;
  metadata?: Record<string, unknown>;
};

// Same text assembly as pdf-parse's default renderer, so page text matches what it produced
// before. pdf-parse awaits pages in order (1..n), so call order equals page order.
async function renderPage(pageData: any): Promise<string> {
  const textContent = await pageData.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
  let lastY: number | undefined;
  let text = "";
  for (const item of textContent.items) {
    text += lastY === item.transform[5] || !lastY ? item.str : "\n" + item.str;
    lastY = item.transform[5];
  }
  return text;
}

async function readPdfPages(filePath: string): Promise<string[]> {
  const pages: string[] = [];
  await pdfParse(await fs.readFile(filePath), {
    pagerender: async (pageData) => {
      const text = await renderPage(pageData);
      pages.push(text);
      return text;
    },
  });
  return pages;
}

export async function loadDocuments(
  filePaths: string[],
  opts?: { fileHashes?: Record<string, string>; sourceNames?: Record<string, string> }
): Promise<LoadedDocument[]> {
  const docs: LoadedDocument[] = [];

  for (const filePath of filePaths) {
    const ext = path.extname(filePath).toLowerCase();
    // Uploads are stored under generated IDs; citations show the original name.
    const basename = opts?.sourceNames?.[filePath] ?? path.basename(filePath);

    // One entry per page for PDFs, so every chunk can cite its page. Other types have no pages.
    let parts: Array<{ text: string; page?: number }>;
    if (ext === ".txt" || ext === ".md") {
      parts = [{ text: await fs.readFile(filePath, "utf-8") }];
    } else if (ext === ".pdf") {
      parts = (await readPdfPages(filePath)).map((text, i) => ({ text, page: i + 1 }));
    } else if (ext === ".docx") {
      const res = await mammoth.extractRawText({ buffer: await fs.readFile(filePath) });
      parts = [{ text: res.value }];
    } else {
      throw new Error(`Unsupported file type: ${ext}`);
    }

    const nonEmpty = parts.filter((part) => part.text.trim().length > 0);
    if (nonEmpty.length === 0) {
      throw new Error(`No extractable text in ${basename}. Scanned PDFs need OCR, which is not supported.`);
    }

    // Prefer canonical upload hash when available. Fall back to content hash.
    const hash =
      opts?.fileHashes?.[filePath] ??
      crypto.createHash("sha256").update(parts.map((part) => part.text).join("\n")).digest("hex");

    for (const part of nonEmpty) {
      docs.push({
        id: part.page ? `${basename}#page-${part.page}` : basename,
        pageContent: part.text,
        metadata: { source: basename, hash, ...(part.page ? { page: part.page } : {}) },
      });
    }
  }

  console.log(`Loaded ${docs.length} document part(s)`);
  return docs;
}

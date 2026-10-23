# Decisions

## P0 Safety and test harness (2026-10-14)

**Test runner: Node's built-in `node:test`.**
Why: no new dependency, and it runs under the existing ts-node ESM loader.
Rejected: Vitest 5.0.4. Its `engines` field is `^22.12.0 || ^24.0.0 || >=26.0.0` (npm registry, checked 2026-10-14), which excludes the local Node 23.3.0. Changing Node now was also rejected; P2 aligns Node with Lambda's runtimes.

**Embeddings fail loudly; fake vectors only by explicit choice.**
Why: the old fallback silently stored character-code vectors that carry no meaning, so retrieval broke without any error. Tests set `EMBEDDINGS_PROVIDER=fake`.
Rejected: mocking the OpenAI SDK in tests, which ties tests to SDK internals.

**API listens on 127.0.0.1; CORS allows only configured origins.**
Why: Node's `listen(port)` with no host binds every interface, exposing the API to the local network. A wildcard origin let any web page call it through the browser.
Rejected: keeping all interfaces and relying on a firewall, which depends on each machine. Note: CORS is a browser rule, not authentication. Auth arrives in P1B.

**Uploads stored under server-generated IDs.**
Why: the client's file name never touches a path, so `../` cannot escape. The name is kept only as display metadata for citations.
Rejected: sanitising the client name into a path. Blocklist sanitising tends to miss cases; generated names remove the class of bug.

**Size limit checked twice: declared length, then bytes counted while streaming.**
Why: chunked uploads send no Content-Length.
Rejected: trusting Content-Length alone.

**Entry point split into `apps/api/main.ts`.**
Why: tests import the server without starting tracing or reading `.env`.
Rejected: an "am I the main module" check inside server.ts, which is fragile under loaders.

## P1A Trustworthy answers (2026-10-23)

**PDFs load as one document per page.**
Why: every chunk then carries an exact page number, and chunks never straddle two pages.
Rejected: mapping character offsets in one long text back to pages. More code, and a chunk spanning two pages has no single honest page.

**Citations come only from retrieved chunks.**
Why: the old stream path trusted sources written by the model, so it could cite text that was never retrieved. Those sources also carried full metadata, including embedding vectors, to the browser.
Rejected: validating model-written snippets against chunks. Building sources from chunks makes invented snippets impossible instead of detectable.

**Answers with no valid citation are flagged "uncited", not backfilled.**
Why: the old code attached the top 3 chunks when the model cited nothing, which made unsupported answers look supported.
Rejected: silently replacing uncited answers with "I don't know". Tokens have already streamed, and a reviewer needs to see what the model said.

**Refusal detection is an exact match.**
Why: "I don't know the date, but backups are kept 35 days [source:1]" is an answer.
Rejected: the old `startsWith("i don't know")` check.

**Relevance cutoff left unset.**
Why: on the golden run (docs/eval/golden-2026-10-23.json) the lowest answerable top score (0.408) was below the highest unanswerable one (0.477). No single cutoff separates them; the model's refusal handled all 5 unanswerable questions.
Rejected: setting a cutoff anyway. It would have refused real questions. Revisit on real pilot documents.

**CSV handled in about 40 tested lines.**
Why: one fewer dependency to justify, and the batch format is simple.
Rejected: the csv-parse package. It covers more edge cases, so switch if real client files break the parser.

**Golden fixtures are synthetic and normalised by Ghostscript.**
Why: no licensed documents are needed. The hand-written PDF's cross-reference table was rejected by the pdf.js 1.10 bundled inside pdf-parse, so Ghostscript rewrites it.
Rejected: committing a third-party PDF. Licensing and provenance are unclear. Risk logged: pdf.js 1.10 is from 2018 and strict.

**Limits of the 2026-10-23 result.** 25 questions, 6 chunks, one run at temperature 1, documents and questions by the same author. Treat 100% as a smoke test, not an accuracy claim.

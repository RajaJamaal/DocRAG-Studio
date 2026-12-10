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

## P1A addendum: scale safety and measurement (2026-11-04)

**Local store refuses to run on an unreadable file.**
Why: it treated any read failure as empty, so the next write replaced everything. Reproduced with a 580 MB file: 25,000 chunks became 1. After the fix, the same file makes reads and writes fail and stays unchanged.
Rejected: keeping a backup copy on each write. It doubles disk use and still hides the failure.

**Atomic writes and an in-process write lock that re-reads before writing.**
Why: separate requests each held their own copy, and simultaneous writes lost data; a test reproduced this before the fix. Temp file plus rename means a crash cannot leave half a file.
Rejected: a lock file across processes. It adds stale-lock handling for a store meant for small data. Known limit: `npm run ingest` running beside the API can still lose updates.

**Local store stays simple; large data goes to a vector database.**
Why: it re-reads the whole file on every request, measured at about 2 s per query at 10,000 chunks before this change. Caching would help but is tuning, and it would not change the size ceiling.
Rejected: rewriting it with streaming and an index, which rebuilds a database.

**Size-based evaluation uses nested stages, with gold documents always in the first stage.**
Why: nesting embeds each document once, so cost does not multiply. Keeping gold documents in means a stage measures distraction from extra documents, not missing answers.
Rejected: independent random samples per stage. They cost more, and a question can fail only because its document was left out.

**It always uses a throwaway local store.**
Why: the Pinecone adapter has no namespace support yet, so a test would pollute the real index. Local search is exact, so accuracy is a best case for Pinecone, and timings do not transfer. Very large corpora hit the local size limit; Pinecone runs wait for P1B namespaces.
Rejected: writing test data to the live index and deleting it afterwards.

**Measured latency, 2026-11-04.** Three real questions on 6 chunks: search 215 to 279 ms, first token 3.3 to 9.3 s, using gpt-5-nano. Too few to generalise, but the model dominated, so measure before optimising search.

## Real-world evaluation on WixQA (2026-11-05 to 2026-12-10)

Summary numbers: `docs/eval/wixqa-2026-12.json`. Raw runs stay in the git-ignored `data/samples/wixqa/runs/`.

**Public corpus: WixQA.**
Why: MIT licence, real help articles, expert-written questions with known source articles and reference answers, and enough documents for a 1,000-document test.
Rejected: FinanceBench. Its repository states no licence, and 10-K filings are far larger to embed.

**Questions split into tuning and held-back halves.**
Why: seven setups were compared. Scoring the winner on the same questions would flatter it.
Rejected: tuning on all 200, which gives no honest final number.

**Expert answers graded by a second model, checked by hand.**
Why: a correct citation does not prove a correct answer. Of 8 "partial" verdicts read by hand, 7 were fair and 1 harsh, so the scores lean strict.
Rejected: citation checks alone, which rated far more answers as right than the grader did.

**Default: gpt-5.4-nano, no reasoning step, 8 chunks.**
Why: gpt-5-nano's default reasoning spent 1,088 of 1,109 output tokens thinking, so the first word took about 10 s. With no reasoning step, gpt-5.4-nano gave the first word in 899 ms typical and 1,134 ms at p95 through the real route, 35 of 40 under a second. Retrieving 8 chunks raised its fully correct answers on the tuning half from 19 to 32 of 80.
Rejected: gpt-5.4-mini. It scored 34 of 80 on the tuning half, within noise of nano, at about four times the price, with a typical first word just over a second. On the held-back half it got 27 fully correct, 40 partial, 2 wrong and 11 refusals out of 80.
Rejected: a prompt telling the model to answer partially rather than refuse. It cut false refusals from 23 to 5 but fully correct answers fell from 19 to 12.
Open: nano's held-back score and the old baseline were not run, because the OpenAI account ran out of credits.

**Deadlines on search and model streams.**
Why: the OpenAI SDK clears its own timeout when response headers arrive, so a stalled stream would hang a user forever.
Rejected: relying on the SDK's 10-minute timeout.

**Running out of OpenAI credits fails at once.**
Why: OpenAI now reports `credit_balance_exhausted`, which LangChain's no-retry check misses, so each call retried with growing waits and looked hung. Verified live: it now fails in about 200 ms with a clear message.
Rejected: lowering retries alone, which still hides the cause.

**Tried and dropped: one shared Pinecone client.**
Why: first word 907 ms against 899 ms per-request, within noise. Unproven changes are not kept.

**Web app checked by `next build`, not the root tsc.**
Why: Next.js 16's Turbopack cannot resolve `./x.js` to `x.ts`, while the root tsc requires `.js`. Each checker now owns its code.

## P1B Multi-tenancy (2026-12-10)

Checked this session: Pinecone's multitenancy guide recommends "one namespace per tenant" for physical isolation, with 100 namespaces on the Starter plan. Chroma's architecture page says tenants "provide complete isolation" and databases are namespaces. MDN and the MCP spec were checked in October.

**The tenant comes only from the API key.**
Why: a tenant id sent by the client can be changed by the client. Tests send `X-Tenant-Id` and `?tenant=` and show both are ignored.
Rejected: a tenant header checked against the key. It adds a second source of truth for no benefit.

**Keys look like `drs_<keyId>_<secret>` and only a SHA-256 hash is stored.**
Why: the keyId finds the record without scanning, and the 32-byte random secret cannot be brute-forced, so a fast hash is safe. Comparison is constant-time.
Rejected: bcrypt or Argon2. They protect low-entropy passwords and would add latency to every request for no gain here.

**Each store is bound to one tenant when created.**
Why: no query method takes a tenant, so no code path can forget the filter. Local: one file per tenant. Pinecone: `tenant-<id>` namespace. Chroma: one collection per tenant.
Rejected: one shared index with a tenant metadata filter. Pinecone says filtered searches still scan the whole namespace, and one missed filter leaks data.
Rejected for Chroma: a Chroma tenant per DocRAG tenant. The docs call it the isolation boundary, but creating tenants needs admin rights, which a Chroma Cloud key may not have (not checked). Our API holds the only Chroma credential and enforces access, so separate collections suffice.

**Duplicate checks run inside the tenant's store.**
Why: a 409 for content another tenant uploaded would reveal that the file exists elsewhere.

**Chat streams with fetch, not EventSource.**
Why: EventSource cannot set an Authorization header.
Rejected: the key in the query string, which ends up in logs and browser history. Rejected: a cookie, which needs CSRF protection and same-site setup.

**Demo keys live in sessionStorage.**
Why: they are gone when the tab closes. Any browser storage is readable by script on the page, so this suits a local demo only.
Rejected: localStorage, which keeps keys indefinitely.

**The fake in-memory checkpointer was removed, and LangGraph was not upgraded.**
Why: the checkpointer could not resume anything. Upgrading LangGraph from 0.0.1 needs a major @langchain/core upgrade across the codebase, which is its own piece of work.
Rejected: upgrading inside this phase.

**A fake chat model for tests, selected only by CHAT_PROVIDER=fake.**
Why: it answers with the first passage it receives, so a leaked document shows up in the streamed answer, with no OpenAI cost.

**Isolation was verified against real Chroma (1.0.0 in Docker) and Pinecone.**
Found on the way: the old Chroma adapter sent embeddings as metadata, which Chroma rejects, so every Chroma upload through the pipeline failed. Fixed and covered by the test.

**Known limits.** One process: two API processes writing the same local tenant file can lose updates. Keys have no expiry yet; that is the user's piece. Pinecone Starter allows 100 tenants per index.

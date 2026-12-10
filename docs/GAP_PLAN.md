# Gap Closure Plan

Approved 2026-10-11. Estimates are judgement and include time to understand every line.
Order: P0 → P1A → P1B → P3 (MCP) → P2 (AWS). MCP runs before AWS by decision.

## Open decisions
- P0 and P1A interviews and user pieces: skipped at the user's request to continue; still open.
- Weekly hours split (engineering/sales): PENDING. 18/12 if a job is the primary goal, 12/18 if service revenue is.
- Goal definition and deadline: PENDING.
- Scope: full plan accepted, about 7 to 10 working days for P0 to P3, AWS after.

## Status
| Phase | Status | Hours |
|---|---|---|
| P0 Safety and test harness | DONE 2026-10-14 (your piece and interview still pending) | 9.5 to 12.5 |
| P1A Trustworthy answers | DONE 2026-10-23 (your piece and interview pending) | 11 to 15 |
| P1A addendum: store safety, size-based eval | DONE 2026-11-04 |
| P1A addendum 2: real-world eval, speed, failure handling, UI trust | DONE 2026-12-10 (two held-back runs blocked on OpenAI credits) |
| P1B Multi-tenancy | DONE 2026-12-10 (your piece and interview pending; LangGraph upgrade deferred) | 20 to 29 |
| P3 MCP stdio server | NOT STARTED | 6 to 9 |
| P2 AWS | NOT STARTED | 24 to 36 |
| Per-phase wrap-ups | - | 2 to 3 each |

## P0 Safety and test harness
- Test harness: `node:test` (Vitest 5 does not support Node 23; see DECISIONS.md) with an explicitly selected deterministic fake embedder.
- API listens on 127.0.0.1; CORS allows only the local web app. Test: a foreign Origin gets no CORS header.
- Uploads saved under a generated ID, with size and type checks before writing. Tests: `../` names create nothing outside uploads; oversize gets 413.
- `DATA_DIR` setting so each pilot client gets its own folder.
- Missing embedding key fails loudly; no silent fake vectors. Stop logging question text.
- Fix `scripts/test-retriever.ts` import; declare react and react-dom in `apps/web`; raise zod minimum to the installed 3.25.76.
- Correct overstated claims in the agent context files.

## P1A Trustworthy answers (needed before any pilot output)
- Golden set of 20 to 30 questions with known source pages, built before any threshold tuning. Metrics: retrieval hit rate, citation precision, correct refusals.
- Citations: model cites chunk IDs; unknown IDs rejected; page numbers from the pdf-parse page hook; "I don't know" cutoff calibrated on the golden set.
- Batch tool: CSV of questions in; CSV of answer, source, page and snippet out.

## P1B Multi-tenancy (tests first)
- Leakage tests: tenant A cannot retrieve, cite, stream or get a 409 on tenant B's content; a client-sent tenant ID is ignored.
- API keys `drs_<id>_<secret>`, stored as SHA-256 hashes, constant-time comparison.
- Tenant ID through graph state, chunks, vectors, logs and checkpointer. Upgrade LangGraph from 0.0.1 and replace the fake checkpointer.
- Adapter isolation: Local folder, Pinecone namespace, Chroma collection per tenant (check Chroma docs). Duplicate check per tenant on upload and CLI.
- Replace EventSource with fetch-based streaming that sends `Authorization`. Key switcher for the two-tenant demo.
- Leakage tests run against Local and Chroma in Docker.

## P3 MCP stdio server
- MCP spec 2026-07-28, TypeScript SDK v2 (`@modelcontextprotocol/server`). Read the stdio page first.
- Tools: list documents, search documents, ask with citations. Tenant key from the environment via the P1B auth module.
- Test: an in-process client with key A never sees B's content.
- Stretch: remote Streamable HTTP with OAuth.

## P2 AWS (synthetic data only)
- First: check which Node versions Lambda's managed runtimes offer and align local Node.
- S3 raw files under `tenants/<id>/`. SQS with a dead-letter queue. Idempotent worker via deterministic vector IDs (tenant, hash, chunk).
- Bedrock as a second generation provider. Embeddings stay on one model per index. Stretch: Bedrock embeddings in a separate index.
- API on a Lambda function URL with response streaming; worker on Lambda from SQS. No VPC, so no NAT gateway. ECS Fargate rejected on cost.
- CDK in TypeScript, least-privilege IAM, budget alarm, one teardown that also removes `CDKToolkit`. us-east-1 to sit beside the Pinecone free tier.
- The user runs every deploy, bootstrap and destroy command.

## Out of scope for now
Separate React app (a usable frontend exists), usage metering, remote MCP transport, Bedrock embeddings.

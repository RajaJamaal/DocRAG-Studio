# DocRAG Studio Agent Context

## System Stack & Architecture
- **Monorepo Structure**:
  - `apps/web`: Next.js frontend (React 19, Next 16.0.1, SSE client)
  - `apps/api`: Custom Node.js http server (dynamic router mapping `/api/routes/<name>` -> `./routes/<name>.ts`)
  - `packages/ingestion`: Loaders, splitters, embeddings, hashing
  - `packages/graph`: LangGraph ingestion pipeline coordination
  - `packages/retrieval`: Vector store adapters (Local, Pinecone, Chroma)
  - `packages/config`: Config sharing
- **Environment**: Node.js ESM (type: "module"), TypeScript. Keep ES module imports correct (`.js` path references required in compiled ES modules).
- **Package Manager**: `npm`

## Core Command Reference
- **Run Backend API**: `npm run dev:api` (starts server on port 3001)
- **Run Frontend UI**: `cd apps/web && npm run dev` (starts next.js on port 3000)
- **Run Ingestion**: `npm run ingest -- <tenant-id> <files...>`
- **Manage Tenant Keys**: `npm run tenant -- create <tenant-id> [label] | list | revoke <key-id>`
- **Run Tests**: `npm test` (behaviour tests, Node's built-in runner)
- **Run Contract Checks**: `npm run test:contracts` (source-text checks only)

## Development Guidelines
- **Strict Grounding**: If the retrieved context is insufficient, the assistant MUST answer: `"I don't know, Please provide context!"` and display no source citations.
- **SHA-256 Hashing**: Ingestion calculates the SHA-256 content hash of files. Uploading the same content twice to the same tenant must fail with a 409 Conflict; `npm run ingest` skips duplicates the same way.
- **Modular Adapters**: Vector stores implement `VectorStoreLike` (Local, Pinecone, Chroma). Provider is dynamically selected via `.env` `VECTOR_STORE_PROVIDER`.
- **Multi-tenancy**: The tenant comes only from the API key (`apps/api/auth.ts`), never from client input. `loadVectorStore(tenantId)` binds each store to one tenant. Isolation tests: `tests/tenancy.test.ts`; real stores: `ISOLATION_PROVIDER=chroma|pinecone npm test`.
- **Citations**: Sources arrive in a `sources` SSE event after the answer finishes streaming. The UI then rewrites any `[source:n]` markers as `(source: [filename])`. Snippets show under a collapsible `<details>` element.
- **UI Styling**: Premium Glassmorphism dark theme using vanilla CSS (`page.css`).

## Definition of Done
- **Typescript Check**: `npx tsc --noEmit -p tsconfig.json` for API, packages, scripts and tests. The web app is checked by `cd apps/web && npx next build`, because Next.js resolves imports differently (no `.js` extensions there).
- **Tests**: `npm test` must pass. `npm run test:contracts` only checks source text; it does not exercise adapters.
- **CI**: `.github/workflows/ci.yml` runs the type check, tests, contract checks and web build on Node 22 for every push and pull request. Keep it green.
- **No Hallucinated Imports**: Always double-check imports have correct `.js` extensions for ESM runtime.

## Standing Rules (gap closure)
Plan and status: `docs/GAP_PLAN.md`. Decisions: `docs/DECISIONS.md`.
1. One phase at a time. Stop at the end of each phase and wait for approval.
2. Never run AWS deploy, bootstrap or destroy. Print each command with a cost estimate; the user runs it. This session has no AWS credentials.
3. Check current official docs for AWS, MCP and SDK facts, and say what was checked. If you cannot check, say so.
4. Write tests first for anything about tenant isolation.
5. Keep existing behaviour and the vector-store adapter switch working. The test suite must pass before a phase is done.
6. Small commits. No secrets in the repo. Store tenant API keys hashed.
7. Report failures and unfinished parts plainly. Call nothing working unless it was run.
8. Ask when something is ambiguous.
9. End of every phase: record what was built, why, and one rejected alternative per major decision in `docs/DECISIONS.md`; leave one marked piece for the user with skipped tests; ask five interview questions one at a time and correct the answers.

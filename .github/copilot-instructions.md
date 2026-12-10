# GitHub Copilot Instructions for DocRAG Studio

You are coding in the DocRAG-Studio repository, a modular Retrieval-Augmented Generation (RAG) web app with streaming answers and citations.

## Project Structure
- `apps/web`: Next.js web application (React, SSE client)
- `apps/api`: Custom Node.js http server (Dynamic routing)
- `packages/ingestion`: Loaders, splitters, embeddings, hashing
- `packages/graph`: LangGraph ingestion pipeline coordination
- `packages/retrieval`: Vector store adapters (Local, Pinecone, Chroma)
- `packages/config`: Config sharing
- `scripts`: Utility and verification scripts

## Stack Details
- Language: TypeScript
- Module System: Node.js ES Modules (ESM)
- Frontend: Next.js 16.0.1 (React 19, CSS modules / vanilla page.css)
- API: Vanilla Node.js `http` server. Dynamic route resolution from `/api/routes/<name>` to `./routes/<name>.ts`.
- Package Manager: `npm`

## Core Command Reference
- Run Ingestion: `npm run ingest`
- Run API Server: `npm run dev:api`
- Run Web Client: `cd apps/web && npm run dev`
- Run Tests: `npm test` (behaviour tests)
- Run Contract Checks: `npm run test:contracts` (source-text checks only)

## Development Guidelines
- **Imports**: TypeScript ES Modules require exact file extensions in compiled outputs. Ensure relative imports from TypeScript files use `.js` or `.ts` correctly.
- **Strict Grounding**: When context is insufficient, return `"I don't know, Please provide context!"` without displaying sources.
- **SHA-256 Content Hashing**: Ingestion checks for file uniqueness using SHA-256 hash. Duplicate content upload must fail with 409 Conflict (upload route only; `npm run ingest` does not check yet).
- **Vector Adapters**: Must implement `VectorStoreLike` interface (`packages/retrieval/vectorStoreLoader/types.ts`).
- **Verifications**: `npm test` must pass. Contract checks only inspect source text.

## Standing Rules
Gap-closure standing rules live in `CLAUDE.md` (section "Standing Rules"). Follow them.

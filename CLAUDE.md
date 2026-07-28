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
- **Run Ingestion**: `npm run ingest`
- **Run Contract Tests**: `npm run test:contracts`

## Development Guidelines
- **Strict Grounding**: If the retrieved context is insufficient, the assistant MUST answer: `"I don't know, Please provide context!"` and display no source citations.
- **SHA-256 Hashing**: Ingestion calculates the SHA-256 content hash of files. Uploading the same content twice must fail with a 409 Conflict.
- **Modular Adapters**: Vector stores implement `VectorStoreLike` (Local, Pinecone, Chroma). Provider is dynamically selected via `.env` `VECTOR_STORE_PROVIDER`.
- **Citations**: Source citations are formatted inline as `(source: [filename])`. Details of citation snippets are shown under a collapsible `<details>` element in the UI.
- **UI Styling**: Premium Glassmorphism dark theme using vanilla CSS (`page.css`).

## Definition of Done
- **Typescript Check**: Run typescript compiler check.
- **Contract Verification**: Run `npm run test:contracts` to ensure all vector store adapters pass.
- **No Hallucinated Imports**: Always double-check imports have correct `.js` extensions for ESM runtime.

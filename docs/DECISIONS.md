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

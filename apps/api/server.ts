import http from "http";
import url from "url";
import { fileURLToPath } from "url";
import fs from "fs";

// Browsers enforce CORS; it is not access control for other clients (auth arrives in P1B).
function allowedOrigins(): string[] {
  return (process.env.CORS_ORIGINS ?? "http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function applyCors(req: http.IncomingMessage, res: http.ServerResponse) {
  res.setHeader("Vary", "Origin");
  const origin = req.headers.origin;
  if (!origin || !allowedOrigins().includes(origin)) return;
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, traceparent, tracestate, X-File-Name"
  );
}

async function loadHandler(pathname: string) {
  // Map '/api/routes/<name>' -> './routes/<name>.ts' or .js
  const prefix = "/api/routes/";
  if (!pathname.startsWith(prefix)) throw new Error("Invalid route");
  let name = pathname.replace(new RegExp(`^${prefix}+`), "").replace(/\/+/g, "/");
  name = name.split("/").filter(Boolean).pop() || "";

  const tsUrl = new URL(`./routes/${name}.ts`, import.meta.url);
  const jsUrl = new URL(`./routes/${name}.js`, import.meta.url);
  let chosenUrl: URL | null = null;
  if (fs.existsSync(fileURLToPath(jsUrl))) chosenUrl = jsUrl;
  else if (fs.existsSync(fileURLToPath(tsUrl))) chosenUrl = tsUrl;
  else throw new Error(`Handler not found: ${tsUrl.href} or ${jsUrl.href}`);

  const mod = await import(chosenUrl.href);
  return mod.default;
}

export function createApp(): http.Server {
  return http.createServer(async (req, res) => {
    applyCors(req, res);

    // Preflight: answered for everyone, but only allowed origins get CORS headers.
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const pathname = url.parse(req.url || "", true).pathname || "";
    console.log("[server] incoming", req.method, pathname);

    try {
      if (pathname.startsWith("/api/routes/")) {
        const handler = await loadHandler(pathname);
        (res as any).json = (body: any) => {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(body));
        };
        await handler(req as any, res as any);
        return;
      }

      if (pathname === "/health") {
        res.statusCode = 200;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      res.statusCode = 404;
      res.end("Not found");
    } catch (err) {
      console.error("Server error:", err);
      if (!res.headersSent) res.setHeader("content-type", "application/json");
      res.statusCode = 500;
      res.end(JSON.stringify({ error: (err as Error).message }));
    }
  });
}

// Default host is loopback: Node's default (no host) listens on every interface.
export function startServer(opts: { port?: number; host?: string } = {}): Promise<http.Server> {
  const port = opts.port ?? (process.env.PORT ? Number(process.env.PORT) : 3001);
  const host = opts.host ?? process.env.HOST ?? "127.0.0.1";
  const server = createApp();
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      console.log(`API server listening on http://${host}:${port}`);
      resolve(server);
    });
  });
}

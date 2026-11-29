/** Minimal stand-in for Supabase's API gateway: forwards /auth/v1/* to the auth server with the prefix removed. Local development and tests only. */
import { createServer, request as httpRequest, type Server } from "node:http";

export async function startGateway(authPort: number, port = 0): Promise<{ port: number; url: string; stop(): Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const m = /^\/auth\/v1(\/.*)?$/.exec(req.url ?? "");
    if (!m) { res.writeHead(404, { "content-type": "application/json" }); return void res.end(JSON.stringify({ message: "no route" })); }
    const up = httpRequest({ host: "127.0.0.1", port: authPort, method: req.method, path: m[1] || "/", headers: { ...req.headers, host: `127.0.0.1:${authPort}` } }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res);
    });
    up.on("error", () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const actual = (server.address() as { port: number }).port;
  return { port: actual, url: `http://127.0.0.1:${actual}`, stop: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); }) };
}

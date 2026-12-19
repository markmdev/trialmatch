import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import { MemoryLedger, handleApi } from "../publisher/api.js";
import { MemoryBudget, handlePlannerApi } from "../planner/api.js";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".pdf": "application/pdf",
};

function readHeaders(folder) {
  const file = new URL("_headers", folder);
  if (!existsSync(file)) return [];
  const rules = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) rules.push({ pattern: line.trim(), headers: [] });
    else {
      const at = line.indexOf(":");
      rules.at(-1)?.headers.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
    }
  }
  return rules;
}

const matches = (pattern, path) => (pattern.endsWith("*") ? path.startsWith(pattern.slice(0, -1)) : pattern === path);

async function body(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export function serve(name, port, folder = new URL(`../dist/${name}/public/`, import.meta.url)) {
  const rules = readHeaders(folder);
  const ledger = new MemoryLedger();
  const records = async () => JSON.parse(readFileSync(new URL("offers/records.json", folder), "utf8"));
  const planner = { budget: new MemoryBudget(), judgeToken: "", version: { id: "local", tag: null }, receipts: async () => readFileSync(new URL("../receipts.json", folder), "utf8") };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, `http://127.0.0.1:${port}`);
    if (url.pathname.startsWith("/api/") && existsSync(new URL("../receipts.json", folder))) {
      const answer = await handlePlannerApi(new Request(url, { method: request.method, headers: request.headers }), planner);
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      response.end(Buffer.from(await answer.arrayBuffer()));
      return;
    }
    if (url.pathname.startsWith("/api/") && existsSync(new URL("offers/records.json", folder))) {
      const payload = ["GET", "HEAD"].includes(request.method) ? undefined : await body(request);
      const answer = await handleApi(new Request(url, { method: request.method, headers: request.headers, body: payload }), { ledger, records });
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      response.end(Buffer.from(await answer.arrayBuffer()));
      return;
    }
    let path = decodeURIComponent(url.pathname);
    if (path.endsWith("/")) path += "index.html";
    if (!extname(path) && existsSync(new URL(`.${path}.html`, folder))) path += ".html";
    const file = new URL(`.${path}`, folder);
    if (path.includes("..") || path === "/_headers" || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404, { "content-type": "text/plain" }).end("Not found");
      return;
    }
    const headers = { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": "no-store" };
    for (const rule of rules) if (matches(rule.pattern, path)) for (const [k, v] of rule.headers) headers[k.toLowerCase()] = v;
    response.writeHead(200, headers);
    response.end(request.method === "HEAD" ? undefined : readFileSync(file));
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(Object.assign(server, { ledger }))));
}

export async function serveAll(origins, names = Object.keys(origins), out = new URL("../dist/", import.meta.url)) {
  return Object.fromEntries(await Promise.all(names.map(async (name) => [name, await serve(name, Number(new URL(origins[name]).port), new URL(`${name}/public/`, out))])));
}

export const stopAll = (servers) => Promise.all(Object.values(servers).map((s) => new Promise((resolve) => { s.closeAllConnections(); s.close(resolve); })));

if (import.meta.url === `file://${process.argv[1]}`) {
  const origins = JSON.parse(readFileSync(process.argv[2] ?? "origins.local.json", "utf8"));
  const servers = await serveAll(origins);
  console.log(`serving ${Object.values(origins).join(", ")}`);
  const stop = () => stopAll(servers).then(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

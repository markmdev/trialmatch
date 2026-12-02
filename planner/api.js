export const JUDGE_MODEL = "google/gemini-3.1-flash-lite";
export const JUDGE_CAP = 500;
const OTARI = { default: "https://api.otari.ai/api/v1", eu: "https://eu.api.otari.ai/api/v1" };
const BODY_KEYS = new Set(["model", "messages", "stream", "reasoning_effort", "tools", "tool_choice"]);
const MAX_BODY = 256 * 1024;
const MAX_TOKENS = 4096;
const encoder = new TextEncoder();

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export class MemoryBudget {
  constructor(cap = JUDGE_CAP) {
    this.cap = cap;
    this.used = 0;
  }

  reserve() {
    if (this.used >= this.cap) return { ok: false, used: this.used, cap: this.cap };
    this.used += 1;
    return { ok: true, used: this.used, cap: this.cap };
  }

  status() {
    return { used: this.used, cap: this.cap };
  }
}

async function digest(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

async function sameSecret(given, expected) {
  if (!given || !expected) return false;
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

function presented(request) {
  const header = request.headers.get("x-judge-token");
  if (header) return header.trim();
  const auth = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "");
  return auth?.[1] ?? "";
}

function problemWith(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "Send one JSON chat completion request.";
  const extra = Object.keys(body).filter((k) => !BODY_KEYS.has(k));
  if (extra.length) return `Judge access relays only ${[...BODY_KEYS].join(", ")}; remove ${extra.join(", ")}.`;
  if (body.model !== JUDGE_MODEL) return `Judge access runs only ${JUDGE_MODEL}.`;
  if (!Array.isArray(body.messages) || !body.messages.length) return "messages must be a non-empty list.";
  return null;
}

async function relay(request, env) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return json(403, { error: "Judge access works only from TrialMatch's own page." });
  if (!(await sameSecret(presented(request), env.judgeToken))) return json(401, { error: "This judge link is not recognised." });
  const text = await request.text();
  if (encoder.encode(text).length > MAX_BODY) return json(413, { error: "Request too large for judge access." });
  let body;
  try {
    body = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return json(400, { error: "Body must be JSON." });
  }
  const problem = problemWith(body);
  if (problem) return json(400, { error: problem });
  const spent = await env.budget.reserve();
  if (!spent.ok) return json(429, { error: `Judge live access has reached its limit of ${spent.cap} model requests. The prepared receipt on the page still works.` });
  const router = env.otariKey.startsWith("otk_v1_eu_") ? OTARI.eu : OTARI.default;
  const upstream = await env.fetchImpl(`${router}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.otariKey}`, "content-type": "application/json" },
    body: JSON.stringify({ ...body, max_tokens: MAX_TOKENS }),
  });
  const headers = { "content-type": upstream.headers.get("content-type") ?? "application/json", "cache-control": "no-store" };
  for (const name of ["otari-request-id", "otari-model"]) if (upstream.headers.has(name)) headers[name] = upstream.headers.get(name);
  return new Response(upstream.body, { status: upstream.status, headers });
}

export async function handlePlannerApi(request, env) {
  const { pathname } = new URL(request.url);
  if (pathname === "/api/judge-otari/chat/completions" && request.method === "POST") return relay(request, env);
  if (pathname === "/api/judge-otari/status" && request.method === "GET") {
    if (!(await sameSecret(presented(request), env.judgeToken))) return json(401, { error: "This judge link is not recognised." });
    const { used, cap } = await env.budget.status();
    return json(200, { active: true, model: JUDGE_MODEL, used, remaining: Math.max(0, cap - used) });
  }
  if (pathname === "/api/version" && request.method === "GET") return json(200, env.version ?? { id: null });
  if (pathname === "/api/receipts" && request.method === "GET") {
    const receipts = await env.receipts?.();
    return receipts ? new Response(receipts, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }) : json(404, { error: "No receipts published yet." });
  }
  return json(404, { error: "Not found" });
}

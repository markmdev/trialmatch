export const JUDGE_MODEL = "google/gemini-3.1-flash-lite";
export const JUDGE_CAP = 500;
export const PUBLIC_CAP = 120;
export const PUBLIC_DAILY_CAP = 25;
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

export class PublicBudget {
  constructor(kv, now = () => new Date()) {
    this.kv = kv;
    this.now = now;
  }

  status() {
    const day = this.now().toISOString().slice(0, 10);
    const usage = this.kv.get("usage");
    const used = usage?.used ?? 0;
    const dailyUsed = usage?.day === day ? usage.dailyUsed : 0;
    const remaining = Math.min(PUBLIC_CAP - used, PUBLIC_DAILY_CAP - dailyUsed);
    return { day, used, cap: PUBLIC_CAP, dailyUsed, dailyCap: PUBLIC_DAILY_CAP, remaining };
  }

  reserve() {
    const { day, used, dailyUsed, remaining } = this.status();
    if (remaining <= 0) return { ok: false };
    this.kv.put("usage", { day, used: used + 1, dailyUsed: dailyUsed + 1 });
    return { ok: true };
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
  if (Object.keys(body).some((key) => !BODY_KEYS.has(key))) return `The relay accepts only ${[...BODY_KEYS].join(", ")}.`;
  if (body.model !== JUDGE_MODEL) return `The relay runs only ${JUDGE_MODEL}.`;
  if (!Array.isArray(body.messages) || !body.messages.length) return "messages must be a non-empty list.";
  return null;
}

function inactiveRelay(reason, statusOnly) {
  const quotaExhausted = reason === "quota_exhausted";
  const message = quotaExhausted
    ? "The free live check limit has been reached. Connect with Otari to continue."
    : "Live checks are unavailable. Connect with Otari to continue.";
  if (statusOnly) return json(200, { active: false, reason, relayUnavailable: !quotaExhausted, quotaExhausted, remaining: 0, message });
  return json(quotaExhausted ? 429 : 503, { error: reason, code: reason, [quotaExhausted ? "quotaExhausted" : "relayUnavailable"]: true, message });
}

async function relay(request, env, audience) {
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  for await (const chunk of request.body ?? []) {
    bytes += chunk.byteLength;
    if (bytes > MAX_BODY) return json(413, { error: "Request too large for live access." });
    text += decoder.decode(chunk, { stream: true });
  }
  let body;
  try {
    body = JSON.parse(text + decoder.decode());
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return json(400, { error: "Body must be JSON." });
  }
  const problem = problemWith(body);
  if (problem) return json(400, { error: problem });
  const isPublic = audience === "public";
  const budget = isPublic ? env.publicBudget : env.budget;
  const spent = await budget.reserve();
  if (!spent.ok) {
    if (isPublic) return inactiveRelay("quota_exhausted");
    return json(429, { error: `Judge live access has reached its limit of ${spent.cap} model requests. The prepared receipt on the page still works.` });
  }
  const router = env.otariKey.startsWith("otk_v1_eu_") ? OTARI.eu : OTARI.default;
  let upstream;
  try {
    upstream = await env.fetchImpl(`${router}/chat/completions`, {
      method: "POST",
      redirect: "manual",
      headers: { authorization: `Bearer ${env.otariKey}`, "content-type": "application/json" },
      body: JSON.stringify({ ...body, max_tokens: MAX_TOKENS }),
    });
    if (isPublic && !upstream.ok) {
      await upstream.body?.cancel();
      return inactiveRelay("relay_unavailable");
    }
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return inactiveRelay("relay_unavailable");
  }
  const headers = { "content-type": upstream.headers.get("content-type") ?? "application/json", "cache-control": "no-store" };
  for (const name of ["otari-request-id", "otari-model"]) if (upstream.headers.has(name)) headers[name] = upstream.headers.get(name);
  return new Response(upstream.body, { status: upstream.status, headers });
}

export async function handlePlannerApi(request, env) {
  const { pathname, origin: requestOrigin } = new URL(request.url);
  const origin = request.headers.get("origin");
  const publicStatus = pathname === "/api/public-otari/status" && request.method === "GET";
  if (publicStatus || (pathname === "/api/public-otari/chat/completions" && request.method === "POST")) {
    // WHY: Same-origin browser GETs omit Origin. Only a read-only status check may use Fetch Metadata instead.
    const site = request.headers.get("sec-fetch-site");
    const localRead = publicStatus && origin === null && site === "same-origin";
    if ((!localRead && origin !== requestOrigin) || (site && site !== "same-origin")) return json(403, { error: "Live checks work only on TrialMatch's own page." });
    if (!env.otariKey?.trim()) return inactiveRelay("relay_unavailable", publicStatus);
    if (!publicStatus) return relay(request, env, "public");
    const status = await env.publicBudget.status();
    return status.remaining > 0 ? json(200, { active: true, model: JUDGE_MODEL, ...status }) : inactiveRelay("quota_exhausted", true);
  }
  if (pathname === "/api/judge-otari/chat/completions" && request.method === "POST") {
    if (origin && origin !== requestOrigin) return json(403, { error: "Judge access works only from TrialMatch's own page." });
    if (!(await sameSecret(presented(request), env.judgeToken))) return json(401, { error: "This judge link is not recognised." });
    return relay(request, env, "judge");
  }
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

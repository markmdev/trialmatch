import { test } from "node:test";
import assert from "node:assert/strict";
import { JUDGE_MODEL, MemoryBudget, PublicBudget, handlePlannerApi } from "../planner/api.js";
import { clearJudge, judgeSession, takeJudgeToken } from "../site/judge.js";

const ORIGIN = "https://planner.test";
const TOKEN = "a".repeat(64);
const OTARI_KEY = "otk_test_relay_key_not_real";
const body = (extra = {}) => ({ model: JUDGE_MODEL, messages: [{ role: "user", content: "Public pre-screen request" }], stream: true, reasoning_effort: "none", ...extra });

const publicChat = "/api/public-otari/chat/completions";
const publicStatus = "/api/public-otari/status";

function harness({ cap, upstreamStatus = 200 } = {}) {
  const upstream = [];
  const budget = new MemoryBudget(cap);
  const fetchImpl = async (url, init) => {
    upstream.push({ url, init, body: JSON.parse(init.body) });
    if (upstreamStatus !== 200) return new Response("Provider account detail", { status: upstreamStatus });
    return new Response("data: [DONE]\n\n", { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  const storage = new Map();
  const kv = { get: (key) => storage.get(key), put: (key, value) => storage.set(key, structuredClone(value)) };
  let now = new Date("2027-01-01T23:59:59.999Z");
  const env = { judgeToken: TOKEN, otariKey: OTARI_KEY, budget, fetchImpl, publicBudget: new PublicBudget(kv, () => now) };
  const restart = (time) => {
    now = new Date(time);
    env.publicBudget = new PublicBudget(kv, () => now);
  };
  const call = (path, { method = "POST", token = path.startsWith("/api/public-otari/") ? null : TOKEN, header = "authorization", json = body(), origin = ORIGIN, site } = {}) => {
    const headers = { "content-type": "application/json" };
    if (origin) headers.origin = origin;
    if (site) headers["sec-fetch-site"] = site;
    if (token !== null) headers[header] = header === "authorization" ? `Bearer ${token}` : token;
    return handlePlannerApi(new Request(`${ORIGIN}${path}`, { method, headers, body: method === "POST" ? JSON.stringify(json) : undefined }), env);
  };
  return { upstream, budget, call, restart };
}

test("public status requires same-origin evidence and spending always requires the exact origin", async () => {
  const h = harness();
  for (const origin of ["https://elsewhere.test", "https://planner.test:8443", "http://planner.test", "null", null]) {
    assert.equal((await h.call(publicChat, { origin })).status, 403);
    assert.equal((await h.call(publicStatus, { method: "GET", origin })).status, 403);
  }
  assert.equal((await h.call(publicChat, { origin: null, site: "same-origin" })).status, 403);
  assert.equal((await h.call(publicStatus, { method: "GET", origin: "https://elsewhere.test", site: "same-origin" })).status, 403);
  for (const site of ["cross-site", "same-site", "none"]) {
    assert.equal((await h.call(publicStatus, { method: "GET", origin: null, site })).status, 403);
  }
  const answer = await h.call(publicStatus, { method: "GET", origin: null, site: "same-origin" });
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get("cache-control"), "no-store");
  assert.deepEqual(await answer.json(), { active: true, model: JUDGE_MODEL, day: "2027-01-01", used: 0, cap: 120, dailyUsed: 0, dailyCap: 25, remaining: 25 });
  assert.equal(h.upstream.length, 0);
  assert.equal(h.budget.used, 0);
});

test("an unconfigured public relay returns a structured refusal before reading or spending anything", async () => {
  for (const [path, method] of [[publicStatus, "GET"], [publicChat, "POST"]]) {
    const request = new Request(ORIGIN + path, { method, headers: { origin: ORIGIN } });
    const answer = await handlePlannerApi(request, {});
    assert.equal(answer.status, method === "GET" ? 200 : 503);
    const problem = await answer.json();
    assert.equal(method === "GET" ? problem.reason : problem.code, "relay_unavailable");
    assert.equal(problem.relayUnavailable, true);
    assert.match(problem.message, /Otari/);
  }
});

test("the public relay rejects extra fields, model changes and oversized UTF-8 bodies before charging", async () => {
  const h = harness();
  for (const json of [body({ model: "other" }), body({ max_tokens: 10 }), body({ messages: [] }), body({ report: "private" })]) {
    assert.equal((await h.call(publicChat, { json })).status, 400);
  }
  const large = body({ messages: [{ role: "user", content: "é".repeat(131072) }] });
  assert.equal((await h.call(publicChat, { json: large })).status, 413);
  assert.equal(h.upstream.length, 0);
  assert.equal((await (await h.call(publicStatus, { method: "GET" })).json()).used, 0);
  const answer = await h.call(publicChat, { token: TOKEN });
  assert.equal(answer.status, 200);
  assert.equal(await answer.text(), "data: [DONE]\n\n");
  assert.equal(h.upstream.length, 1);
  assert.deepEqual(h.upstream[0].body, { ...body(), max_tokens: 4096 });
  assert.equal(h.upstream[0].init.headers.authorization, `Bearer ${OTARI_KEY}`);
  assert.ok(!JSON.stringify(h.upstream).includes(TOKEN));
  assert.equal(h.budget.used, 0);
});

test("a failed provider call counts once and keeps upstream diagnostics out of the public response", async () => {
  const h = harness({ upstreamStatus: 401 });
  const answer = await h.call(publicChat);
  assert.equal(answer.status, 503);
  const problem = await answer.json();
  assert.equal(problem.code, "relay_unavailable");
  assert.doesNotMatch(JSON.stringify(problem), /Provider account detail/);
  assert.equal(h.upstream.length, 1);
  const status = await (await h.call(publicStatus, { method: "GET" })).json();
  assert.deepEqual([status.used, status.dailyUsed], [1, 1]);
  assert.equal(h.budget.used, 0);
});

test("upstream 503 and rejected fetch produce the same safe 503 even with allowance left", async () => {
  for (const fetchImpl of [
    async () => new Response("private upstream diagnostics", { status: 503 }),
    async () => { throw new TypeError("private upstream diagnostics"); },
  ]) {
    const storage = new Map();
    const publicBudget = new PublicBudget({ get: (k) => storage.get(k), put: (k, v) => storage.set(k, v) });
    const req = new Request(ORIGIN + publicChat, { method: "POST", headers: { origin: ORIGIN }, body: JSON.stringify(body()) });
    const answer = await handlePlannerApi(req, { publicBudget, otariKey: OTARI_KEY, fetchImpl });
    assert.equal(answer.status, 503);
    assert.equal(answer.headers.get("cache-control"), "no-store");
    const problem = await answer.json();
    assert.equal(problem.error, "relay_unavailable");
    assert.equal(problem.code, "relay_unavailable");
    assert.equal(problem.relayUnavailable, true);
    assert.match(problem.message, /unavailable/i);
    assert.doesNotMatch(JSON.stringify(problem), /private upstream diagnostics/);
    assert.equal(publicBudget.status().remaining, 24);
  }
});

test("public requests stop at 25 per UTC day and 120 total across restarts, leaving all 500 judge calls intact", async () => {
  const h = harness();
  const exhausted = async (answer, statusOnly = false) => {
    assert.equal(answer.status, statusOnly ? 200 : 429);
    const problem = await answer.json();
    assert.equal(statusOnly ? problem.reason : problem.code, "quota_exhausted");
    assert.equal(problem.quotaExhausted, true);
    assert.match(problem.message, /Otari/);
  };
  for (let day = 1; day <= 5; day++) {
    if (day > 1) h.restart(`2027-01-0${day}T00:00:00.000Z`);
    const status = await (await h.call(publicStatus, { method: "GET" })).json();
    const limit = day === 5 ? 20 : 25;
    assert.deepEqual([status.used, status.dailyUsed, status.remaining], [(day - 1) * 25, 0, limit]);
    const responses = await Promise.all(Array.from({ length: 28 }, () => h.call(publicChat)));
    assert.equal(responses.filter((r) => r.ok).length, limit);
    for (const response of responses.filter((r) => !r.ok)) await exhausted(response);
    await exhausted(await h.call(publicStatus, { method: "GET" }), true);
  }
  h.restart("2027-01-06T00:00:00Z");
  await exhausted(await h.call(publicChat, { token: TOKEN }));
  await exhausted(await h.call(publicStatus, { method: "GET" }), true);
  assert.equal(h.upstream.length, 120);
  const judge = await (await h.call("/api/judge-otari/status", { method: "GET" })).json();
  assert.deepEqual([judge.used, judge.remaining], [0, 500]);
  assert.equal((await h.call("/api/judge-otari/chat/completions")).status, 200);
  assert.equal(h.budget.used, 1);
});

test("an exhausted judge allowance does not consume the public allowance", async () => {
  const h = harness({ cap: 1 });
  assert.equal((await h.call("/api/judge-otari/chat/completions")).status, 200);
  assert.equal((await h.call("/api/judge-otari/chat/completions")).status, 429);
  assert.equal((await h.call(publicChat)).status, 200);
  const status = await (await h.call(publicStatus, { method: "GET" })).json();
  assert.deepEqual([status.used, status.dailyUsed, status.remaining], [1, 1, 24]);
  assert.equal(h.budget.used, 1);
});

test("a missing or wrong judge token is refused with 401 and nothing reaches Otari", async () => {
  const h = harness();
  for (const token of [null, "", "b".repeat(64), TOKEN.slice(1)]) {
    const answer = await h.call("/api/judge-otari/chat/completions", { token });
    assert.equal(answer.status, 401, String(token));
  }
  assert.equal((await h.call("/api/judge-otari/status", { method: "GET", token: "c".repeat(64) })).status, 401);
  assert.equal(h.upstream.length, 0);
  assert.equal(h.budget.used, 0);
});

test("the right token relays one chat completion to Otari with the site's key, never the judge token", async () => {
  const h = harness();
  for (const header of ["authorization", "x-judge-token"]) {
    const answer = await h.call("/api/judge-otari/chat/completions", { header });
    assert.equal(answer.status, 200, header);
    assert.equal(answer.headers.get("content-type"), "text/event-stream");
  }
  assert.equal(h.upstream.length, 2);
  const [first] = h.upstream;
  assert.equal(first.url, "https://api.otari.ai/api/v1/chat/completions");
  assert.equal(first.init.headers.authorization, `Bearer ${OTARI_KEY}`);
  assert.ok(!JSON.stringify(first).includes(TOKEN));
  assert.equal(first.body.model, JUDGE_MODEL);
  assert.ok(first.body.max_tokens > 0);
  const status = await (await h.call("/api/judge-otari/status", { method: "GET" })).json();
  assert.deepEqual(status, { active: true, model: JUDGE_MODEL, used: 2, remaining: 498 });
});

test("only the allowlisted model and request fields are relayed", async () => {
  const h = harness();
  for (const json of [body({ model: "z-ai/glm-5.3-flash" }), body({ model: "openai/gpt-5" }), body({ user: "x" }), body({ sly_data: { crcl: "54" } }), body({ messages: "text" }), { ...body(), model: undefined }]) {
    assert.equal((await h.call("/api/judge-otari/chat/completions", { json })).status, 400, JSON.stringify(json).slice(0, 80));
  }
  assert.equal(h.upstream.length, 0);
  assert.equal(h.budget.used, 0);
});

test("the relay stops at its hard cap and says so", async () => {
  const h = harness({ cap: 2 });
  assert.equal((await h.call("/api/judge-otari/chat/completions")).status, 200);
  assert.equal((await h.call("/api/judge-otari/chat/completions")).status, 200);
  const third = await h.call("/api/judge-otari/chat/completions");
  assert.equal(third.status, 429);
  assert.match((await third.json()).error, /limit/i);
  assert.equal(h.upstream.length, 2);
});

test("another site cannot drive the relay from a visitor's browser", async () => {
  const h = harness();
  assert.equal((await h.call("/api/judge-otari/chat/completions", { origin: "https://elsewhere.test" })).status, 403);
  assert.equal(h.upstream.length, 0);
});

test("a judge link token is lifted out of the address before anything else reads it", () => {
  const seen = takeJudgeToken(`${ORIGIN}/?judge=${TOKEN}&model=x#top`);
  assert.deepEqual(seen, { token: TOKEN, address: "/?model=x#top" });
  assert.deepEqual(takeJudgeToken(`${ORIGIN}/?judge=not-a-token`), { token: null, address: "/" });
  assert.deepEqual(takeJudgeToken(`${ORIGIN}/results`), { token: null, address: null });
});

class TabStorage {
  constructor() { this.items = new Map(); }
  getItem(key) { return this.items.has(key) ? this.items.get(key) : null; }
  setItem(key, value) { this.items.set(key, String(value)); }
  removeItem(key) { this.items.delete(key); }
}

test("judge access survives Screening → Results → Ask centers live in the same tab, and Clear judge access ends it", () => {
  const tab = new TabStorage();
  const landing = judgeSession(`${ORIGIN}/?judge=${TOKEN}`, tab);
  assert.deepEqual([landing.token, landing.address], [TOKEN, "/"]);
  const back = judgeSession(`${ORIGIN}/`, tab);
  assert.deepEqual([back.token, back.address], [TOKEN, null]);
  clearJudge(tab);
  assert.equal(judgeSession(`${ORIGIN}/`, tab).token, null);
});

test("a new tab without the judge link has no judge access, and a malformed stored value is ignored", () => {
  assert.equal(judgeSession(`${ORIGIN}/`, new TabStorage()).token, null);
  const tampered = new TabStorage();
  judgeSession(`${ORIGIN}/?judge=${TOKEN}`, tampered);
  for (const [key] of tampered.items) tampered.setItem(key, "not-a-token");
  assert.equal(judgeSession(`${ORIGIN}/`, tampered).token, null);
});

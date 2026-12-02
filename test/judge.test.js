import { test } from "node:test";
import assert from "node:assert/strict";
import { JUDGE_MODEL, MemoryBudget, handlePlannerApi } from "../planner/api.js";
import { clearJudge, judgeSession, takeJudgeToken } from "../site/judge.js";

const ORIGIN = "https://planner.test";
const TOKEN = "a".repeat(64);
const OTARI_KEY = "otk_test_relay_key_not_real";
const body = (extra = {}) => ({ model: JUDGE_MODEL, messages: [{ role: "user", content: "Public pre-screen request" }], stream: true, reasoning_effort: "none", ...extra });

function harness({ cap = 500 } = {}) {
  const upstream = [];
  const budget = new MemoryBudget(cap);
  const fetchImpl = async (url, init) => {
    upstream.push({ url, init, body: JSON.parse(init.body) });
    return new Response("data: [DONE]\n\n", { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  const env = { judgeToken: TOKEN, otariKey: OTARI_KEY, budget, fetchImpl };
  const call = (path, { method = "POST", token = TOKEN, header = "authorization", json = body(), origin = ORIGIN } = {}) => {
    const headers = { "content-type": "application/json" };
    if (origin) headers.origin = origin;
    if (token !== null) headers[header] = header === "authorization" ? `Bearer ${token}` : token;
    return handlePlannerApi(new Request(`${ORIGIN}${path}`, { method, headers, body: method === "POST" ? JSON.stringify(json) : undefined }), env);
  };
  return { upstream, budget, call };
}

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

import { test } from "node:test";
import assert from "node:assert/strict";
import { apiStudy, frozen, readJson } from "./support.js";
import { prepared } from "../scripts/bundles.js";
import { validateData } from "../runtime/actions.js";
import { Engine, selectPeerRouter, selectTopRouter } from "../runtime/engine.js";
import { JUDGE_MODEL, handlePlannerApi } from "../planner/api.js";
import { LlmClient } from "../runtime/llm.js";
import { dispatchToolCall } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { outcomeOf, partnerContact, plannerAnswer, plannerProblem, stepOf, wirePartnerConsent } from "../site/planner.js";
import { ProviderError } from "../runtime/provider-error.js";
import { PROVIDERS, describeSetup, setupForKey } from "../site/providers.js";
import { COMPILE_INPUT, COMPILE_OUTPUT, compilePublicCriteria } from "../site/rules.js";

const SITE = "https://planner.test";
const KEYS = {
  "otk_stand_in_0001": ["Otari", "https://api.otari.ai/api/v1", ""],
  "otk_v1_eu_stand_in_0002": ["Otari EU", "https://eu.api.otari.ai/api/v1", ""],
  "sk-proj-stand-in-0003": ["OpenAI", "https://api.openai.com/v1", "gpt-5.5"],
  "sk-stand-in-0004": ["OpenAI", "https://api.openai.com/v1", "gpt-5.5"],
  "sk-ant-stand-in-0005": ["Anthropic", "https://api.anthropic.com/v1", "claude-sonnet-4-6"],
  "sk-or-v1-stand-in-0006": ["OpenRouter", "https://openrouter.ai/api/v1", "google/gemma-4-31b-it:free"],
  "AIzaStandIn0007": ["Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", "models/gemini-3.8-flash"],
  "gsk_stand_in_0008": ["Groq", "https://api.groq.com/openai/v1", "openai/gpt-oss-120b"],
  "hf_stand_in_0009": ["Hugging Face", "https://router.huggingface.co/v1", "openai/gpt-oss-120b"],
};

test("a pasted key picks its provider's router and default model by its longest prefix", () => {
  for (const [key, [provider, router, model]] of Object.entries(KEYS)) {
    assert.deepEqual(setupForKey(` ${key} `, { siteOrigin: SITE }), { provider, setup: { key, router, model } }, key);
  }
  assert.equal(new Set(PROVIDERS.flatMap((p) => p.prefixes)).size, PROVIDERS.flatMap((p) => p.prefixes).length);
});

test("a model override keeps the provider's router, and a custom base URL takes any key", () => {
  assert.deepEqual(setupForKey("gsk_stand_in_0008", { model: " llama-x ", siteOrigin: SITE }).setup, { key: "gsk_stand_in_0008", router: "https://api.groq.com/openai/v1", model: "llama-x" });
  assert.deepEqual(setupForKey("anything-0010", { baseUrl: "https://llm.example/v1/", model: "own-model", siteOrigin: SITE }), { provider: "llm.example", setup: { key: "anything-0010", router: "https://llm.example/v1", model: "own-model" } });
  assert.equal(setupForKey("anything-0010", { baseUrl: "http://localhost:11434/v1", siteOrigin: SITE }).setup.router, "http://localhost:11434/v1");
  assert.deepEqual(describeSetup({ key: "anything-0010", router: "https://llm.example/v1", model: "" }, "site model"), { provider: "llm.example", host: "llm.example", model: "site model", keyEnd: "0010" });
});

test("a key is never pointed at TrialMatch's own server, an unknown provider, or a plain-http host", () => {
  for (const baseUrl of [`${SITE}/api/judge-otari`, `${SITE}/api/public-otari`, `${SITE}/v1`, "http://llm.example/v1", "llm.example/v1", "https://user:pw@llm.example/v1", "https://llm.example/v1?key=1"]) {
    const chosen = setupForKey("sk-stand-in-0004", { baseUrl, siteOrigin: SITE });
    assert.equal(chosen.setup, undefined, baseUrl);
    assert.ok(chosen.problem, baseUrl);
  }
  assert.match(setupForKey("unknown-prefix-0011", { siteOrigin: SITE }).problem, /Custom endpoint/);
  assert.match(setupForKey("  ", { siteOrigin: SITE }).problem, /Paste a key/);
});

test("each provider's key leaves the browser once, as a bearer header to that provider's chat endpoint only", async (t) => {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    sent.push({ url: String(url), init });
    return new Response('data: {"model":"m","choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
  });
  for (const key of Object.keys(KEYS)) {
    sent.length = 0;
    const { setup } = setupForKey(key, { siteOrigin: SITE });
    const llm = new LlmClient({ baseUrl: setup.router, apiKey: setup.key, trace: new TraceBus() });
    const answer = await llm.chat({ model: setup.model || "google/gemini-3.1-flash-lite", messages: [{ role: "user", content: "Public question" }] });
    assert.equal(answer.content, "ok", key);
    assert.equal(sent.length, 1, key);
    const [{ url, init }] = sent;
    assert.equal(url, `${setup.router}/chat/completions`, key);
    assert.notEqual(new URL(url).origin, SITE, key);
    assert.equal(init.headers.Authorization, `Bearer ${key}`, key);
    assert.ok(!url.includes(key) && !init.body.includes(key), key);
  }
});

test("a center using the caller's publisher-funded router streams through the public relay without a visitor credential", async (t) => {
  const base = `${SITE}/api/public-otari`;
  const manifest = { llm_router: { base_url: base, mock: false, publisher_funded: true } };
  const router = selectPeerRouter(selectTopRouter(manifest, "", ""));
  const messages = [{ role: "user", content: "Which cohorts are open?" }];
  const received = [];
  const env = {
    otariKey: crypto.randomUUID(),
    publicBudget: { reserve: () => ({ ok: true }) },
    fetchImpl: async (url, init) => {
      received.push({ url, request: JSON.parse(init.body) });
      return new Response('data: {"choices":[{"delta":{"content":"Open"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream", "otari-request-id": "receipt" } });
    },
  };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, `${base}/chat/completions`);
    const request = new Request(url, init);
    assert.equal(request.headers.has("authorization"), false);
    request.headers.set("origin", SITE);
    const response = await handlePlannerApi(request, env);
    assert.equal(response.headers.get("otari-request-id"), "receipt");
    return response;
  });
  const result = await new LlmClient({ ...router, apiKey: crypto.randomUUID() }).chat({ model: JUDGE_MODEL, messages });
  assert.equal(result.content, "Open");
  assert.deepEqual(received, [{ url: "https://api.otari.ai/api/v1/chat/completions", request: { model: JUDGE_MODEL, messages, stream: true, max_tokens: 4096 } }]);
});

function registry() {
  const asked = [];
  const offered = prepared(readJson("origins.example.json"));
  const fetchImpl = async (url) => {
    asked.push(String(url));
    if (String(url).endsWith("/prepared.json")) return Response.json(offered);
    const nct = String(url).split("/").pop();
    return nct === "NCT07087223" ? Response.json(apiStudy(frozen(nct))) : new Response("{}", { status: 404 });
  };
  return { asked, fetchImpl, offeredUrl: `${SITE}/prepared.json` };
}

test("compile_public_criteria reads a real NCT ID from the registry and returns checkable clauses that fit its output schema", async () => {
  const r = registry();
  const result = await compilePublicCriteria({ nct: "nct07087223" }, r);
  validateData(COMPILE_OUTPUT, result, "result");
  assert.equal(result.status, "compiled");
  assert.equal(result.nct, "NCT07087223");
  assert.ok(result.checkable > 0 && result.checkable <= result.clauses);
  assert.equal(result.rules.length, Math.min(result.checkable, 40));
  assert.match(result.message, new RegExp(`^${result.checkable} of ${result.clauses} clauses`));
  assert.deepEqual(r.asked, ["https://clinicaltrials.gov/api/v2/studies/NCT07087223"]);
});

test("a placeholder argument still runs the tool: it says nothing was compiled and lists the studies the centers offer", async () => {
  const r = registry();
  const args = { nct: "Stage 1 che" };
  validateData(COMPILE_INPUT, args);
  const result = await compilePublicCriteria(args, r);
  validateData(COMPILE_OUTPUT, result, "result");
  assert.equal(result.status, "unavailable");
  assert.match(result.message, /"Stage 1 che" is not a ClinicalTrials\.gov ID\. Nothing was read or compiled\./);
  assert.equal(result.studies.length, 9);
  assert.ok(result.studies.some((s) => s.nct === "NCT07087223" && s.title.length > 10));
  assert.deepEqual(r.asked, [`${SITE}/prepared.json`]);
});

test("an NCT ID the registry does not know comes back unavailable with the registry's answer", async () => {
  const result = await compilePublicCriteria({ nct: "NCT00000000" }, registry());
  validateData(COMPILE_OUTPUT, result, "result");
  assert.deepEqual([result.status, result.nct], ["unavailable", "NCT00000000"]);
  assert.match(result.message, /answered 404/);
});

function partnerCall(ask) {
  const engine = new Engine({ originUrl: SITE });
  wirePartnerConsent(engine, ask);
  const contacted = [];
  const ctx = {
    baseOrigin: SITE,
    displayOrigin: "planner.test",
    trace: new TraceBus(),
    composition: { remoteCalls: 0, peerCalls: new Map(), maxRemoteCalls: 4, maxCallsPerPeer: 1, deadline: Date.now() + 60_000 },
    requestConsent: (info) => engine.requestConsent(info),
    resolveRemote: async (url) => {
      contacted.push(url);
      throw new Error("stop after contact");
    },
  };
  const call = dispatchToolCall(ctx, { kind: "remote", url: "https://thoracic.test/thoracic_cohorts", label: "Thoracic Center A's cohort desk" }, { request: "Which cohorts are open?" }, null, []);
  return { call, contacted };
}

test("saying no to a center's consent sheet ends the call before anything reaches that origin", async (t) => {
  const fetched = t.mock.method(globalThis, "fetch", async () => { throw new Error("no request may leave"); });
  const asked = [];
  const { call, contacted } = partnerCall(async (info) => { asked.push(info); return false; });
  assert.match(await call, /^The user declined to contact thoracic\.test\./);
  assert.deepEqual(contacted, []);
  assert.equal(fetched.mock.callCount(), 0);
  assert.equal(asked.length, 1);
  const centers = [{ origin: "https://thoracic.test", records: { center: { name: "Thoracic Center A" } } }];
  assert.deepEqual(partnerContact(asked[0], centers), { name: "Thoracic Center A", label: "Thoracic Center A's cohort desk", origin: "https://thoracic.test", request: "Which cohorts are open?" });
  assert.equal(partnerContact(asked[0], []).origin, "thoracic.test");
});

test("allowing the sheet is the only way the center's origin is contacted", async () => {
  const { call, contacted } = partnerCall(async () => true);
  await assert.rejects(call, /stop after contact/);
  assert.deepEqual(contacted, ["https://thoracic.test/thoracic_cohorts"]);
});

test("the planner's trace lines name the caller, the tool and a truthful outcome", () => {
  const tool = (name, kind) => ({ id: "s1", source: { agent: "trial_planner" }, tool: { name, callId: "c1", kind } });
  assert.deepEqual(stepOf(tool("website_compile_public_criteria", "website")), { id: "c1", by: "trial_planner", name: "compile_public_criteria", kind: "site action" });
  assert.equal(stepOf(tool("thoracic_offers", "linked network")).kind, "center agent");
  const done = (kind, resultPreview) => ({ type: "tool.completed", resultPreview, ...tool("x", kind) });
  assert.equal(outcomeOf(done("website", '{"action":"a#b","requestId":"r:0","status":"succeeded","result":{"nct":"NCT07087223","status":"compiled","mess…')).text, "Read ClinicalTrials.gov and compiled the rules in this tab");
  assert.equal(outcomeOf(done("website", '{"action":"a#b","requestId":"r:0","status":"succeeded","result":{"nct":"Stage 1 che","status":"unavailable"')).text, "Ran in this tab; nothing compiled");
  assert.deepEqual(outcomeOf(done("website", '{"action":"a#b","requestId":"r:0","status":"unknown","error":"Action timed out')), { tone: "warn", text: "Outcome unknown" });
  assert.deepEqual(outcomeOf(done("linked network", "The user declined to contact thoracic.test. Proceed without it and note that to the user.")), { tone: "quiet", text: "You declined. Not contacted." });
  assert.equal(outcomeOf(done("agent", "7 of 32 clauses compile")).text, "Answered");
  assert.deepEqual(outcomeOf({ type: "tool.failed", error: "Invalid arguments.nct.", ...tool("x", "website") }), { tone: "warn", text: "Invalid arguments.nct." });
});

test("a center that fails during a planner turn is named in plain words, with no exception text", () => {
  const tool = (kind) => ({ id: "s1", source: { agent: "trial_planner" }, tool: { name: "biomarker_offers", callId: "c1", kind } });
  const shown = [
    outcomeOf({ type: "tool.failed", error: "Failed to fetch", ...tool("linked network") }, "Biomarker Center B"),
    outcomeOf({ type: "tool.failed", error: "manifest fetch 503 for https://biomarker.test/agent-manifest.json", ...tool("remote network") }, "Biomarker Center B"),
    outcomeOf({ type: "tool.completed", resultPreview: 'Error from biomarker.test: LLM HTTP 500: {"error":{"stack":"at x (y.js:1)"}}', ...tool("linked network") }, "Biomarker Center B"),
    outcomeOf({ type: "tool.completed", resultPreview: "Skipped Biomarker Center B's cohort desk: the composition deadline was reached. Continue with available results and do not retry it.", ...tool("linked network") }, "Biomarker Center B"),
  ];
  assert.deepEqual(shown.map((s) => s.text), [
    "Biomarker Center B could not be reached. Nothing else was sent to it.",
    "Biomarker Center B could not be reached. Nothing else was sent to it.",
    "Biomarker Center B's cohort desk started but did not finish its answer.",
    "Biomarker Center B was not asked: this question's limit on center calls was reached.",
  ]);
  for (const s of shown) assert.equal(s.tone, "warn");
});

test("a planner turn that fails shows a plain reason instead of the provider's raw answer", () => {
  assert.equal(plannerProblem(new Error('LLM HTTP 401: {"error":{"message":"Incorrect API key provided: sk-…","type":"invalid_request_error"}}')), "Your model provider answered HTTP 401. Check the key and the model, then ask again.");
  assert.equal(plannerProblem(new TypeError("Cannot read properties of undefined (reading 'tools')")), "The planner could not finish this answer. Ask again.");
  const friendly = ProviderError.friendly(new TypeError("Failed to fetch"), "https://api.otari.ai/api/v1", "https://planner.test/");
  assert.match(plannerProblem(friendly), /^Couldn’t connect to the AI router at api\.otari\.ai\./);
});

test("a planner answer that repeats a failed center call's raw error is replaced by the plain outcome", () => {
  const plain = "Thoracic Center A could not be reached. Nothing else was sent to it.";
  const failed = [{ raw: "manifest fetch 503 for https://thoracic.test/agent-manifest.json", plain }];
  const shown = `${plain} The planner has no answer from that center.`;
  assert.equal(plannerAnswer("Error from tool 'thoracic_offers': manifest fetch 503 for https://thoracic.test/agent-manifest.json", failed), shown);
  assert.equal(plannerAnswer("I could not reach it: https://thoracic.test/agent-manifest.json answered 503.", failed), shown);
  assert.equal(plannerAnswer("Thoracic Center A did not answer, so there are no cohorts to report.", failed), "Thoracic Center A did not answer, so there are no cohorts to report.");
  assert.equal(plannerAnswer("NCT07087223 requires creatinine clearance of at least 60 mL/min.", []), "NCT07087223 requires creatinine clearance of at least 60 mL/min.");
});

test("public status reports a missing relay or spent allowance as an inactive 200 without reserving a request", async () => {
  for (const [otariKey, remaining, reason] of [[undefined, 25, "relay_unavailable"], [" ", 25, "relay_unavailable"], [crypto.randomUUID(), 0, "quota_exhausted"], [crypto.randomUUID(), -1, "quota_exhausted"]]) {
    const req = new Request(SITE + "/api/public-otari/status", { headers: { "sec-fetch-site": "same-origin" } });
    const answer = await handlePlannerApi(req, { otariKey, publicBudget: { status: () => ({ remaining }) } });
    assert.equal(answer.status, 200);
    assert.equal(answer.headers.get("cache-control"), "no-store");
    const { message, ...state } = await answer.json();
    assert.deepEqual(state, { active: false, remaining: 0, reason, relayUnavailable: reason === "relay_unavailable", quotaExhausted: reason === "quota_exhausted" });
    assert.match(message, remaining > 0 ? /unavailable/ : /limit/);
  }
});

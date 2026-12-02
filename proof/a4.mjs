import { execFileSync } from "node:child_process";
import { origins, save } from "./lib.mjs";
import { ask, costOf, launch, livePage, settled } from "./live.mjs";
import { otariKey } from "./otari.mjs";

const o = origins("origins.live.json");
const key = otariKey();
const CENTERS = ["thoracic", "biomarker", "regional"];
const PRIVATE_TOKENS = ["TM-0412", "TM-0413", "E746_A750del", "2026-11-18", "Synthetic case", "Cockcroft"];
const sections = new Set(process.argv.slice(2).length ? process.argv.slice(2) : ["conformance", "timing", "glm", "full", "profiles"]);
const out = {};
const allCalls = [];
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

function privateLeaks(calls) {
  return calls.flatMap((c) => PRIVATE_TOKENS.filter((t) => c.body.includes(t)));
}

async function closeSession(s) {
  const calls = await settled(s.watch);
  const leaks = privateLeaks(s.watch.calls);
  const stored = await s.page.evaluate((k) => Object.values(localStorage).some((v) => v.includes(k)), key);
  const fromVault = await s.page.evaluate(() => window.__fromVault);
  await s.context.close();
  allCalls.push(...calls);
  return { calls, privateLeaks: leaks, keyLeaks: s.watch.leaks, keyInLocalStorage: stored, messagesFromVault: fromVault };
}

if (sections.has("conformance")) {
  const checker = process.env.CHECK_PARTNER;
  out.conformance = Object.entries({ trialmatch: "trialmatch_planner", thoracic: "thoracic_cohorts", biomarker: "biomarker_cohorts", regional: "regional_cohorts" }).map(([id, network]) => {
    const url = `${o[id]}/${network}`;
    let code = 0;
    let text;
    try {
      text = execFileSync(process.execPath, [checker, url], { encoding: "utf8" });
    } catch (error) {
      code = error.status;
      text = `${error.stdout}${error.stderr}`;
    }
    save(`a4/check-partner-${id}.txt`, text);
    return { id, url, exit: code, warnings: text.split("\n").filter((l) => l.startsWith("WARNING")) };
  });
}

const browser = await launch("chromium");
try {
  if (sections.has("cold")) {
    const runs = [];
    for (const center of CENTERS) {
      const s = await livePage(browser, o.trialmatch, key);
      const run = await ask(s.page, [center]);
      const closed = await closeSession(s);
      runs.push({ kind: "cold", center, status: run.centers[0].status, offers: run.centers[0].offers, refusals: run.centers[0].refusals, missing: run.centers[0].missing, paint_ms: run.centers[0].paintMs, model: closed.calls.map((c) => c?.response_model), cost: costOf(closed.calls.filter(Boolean)), reasoning_effort: closed.calls.map((c) => c?.reasoning_effort), privacy: closed });
    }
    out.timing = {
      runs: runs.map(({ privacy, ...r }) => r),
      answered: runs.filter((r) => r.status === "answered").length,
      privacy: { privateLeaks: runs.flatMap((r) => r.privacy.privateLeaks), keyLeaks: runs.flatMap((r) => r.privacy.keyLeaks), keyInLocalStorage: runs.some((r) => r.privacy.keyInLocalStorage), messagesFromVault: runs.reduce((n, r) => n + r.privacy.messagesFromVault, 0) },
    };
  }

  if (sections.has("timing")) {
    const runs = [];
    for (let i = 0; i < 5; i += 1) {
      const s = await livePage(browser, o.trialmatch, key);
      const run = await ask(s.page, [CENTERS[i % 3]]);
      const closed = await closeSession(s);
      runs.push({ kind: "cold", center: CENTERS[i % 3], ...run.centers[0], calls: closed.calls, privacy: { ...closed, calls: undefined } });
    }
    const warm = await livePage(browser, o.trialmatch, key);
    await ask(warm.page, ["thoracic", "biomarker", "regional"]);
    const warmupCalls = warm.watch.calls.length;
    for (let i = 0; i < 5; i += 1) {
      const run = await ask(warm.page, [CENTERS[(i + 1) % 3]]);
      runs.push({ kind: "warm", center: CENTERS[(i + 1) % 3], ...run.centers[0] });
    }
    const closed = await closeSession(warm);
    const warmCalls = closed.calls.slice(warmupCalls);
    runs.filter((r) => r.kind === "warm").forEach((r, i) => { r.calls = [warmCalls[i]]; });
    const paints = runs.map((r) => r.paintMs);
    out.timing = {
      runs: runs.map((r) => ({ kind: r.kind, center: r.center, status: r.status, offers: r.offers, refusals: r.refusals, missing: r.missing, paint_ms: r.paintMs, ask_ms: r.ms, model: r.calls.map((c) => c?.response_model), cost: costOf(r.calls.filter(Boolean)), reasoning_effort: r.calls.map((c) => c?.reasoning_effort) })),
      under_5s: paints.filter((p) => p < 5000).length,
      median_ms: median(paints),
      max_ms: Math.max(...paints),
      answered: runs.filter((r) => r.status === "answered").length,
      warmup_cost: costOf(closed.calls.slice(0, warmupCalls)),
      privacy: closed,
    };
    out.timing.privacy = { privateLeaks: closed.privateLeaks, keyLeaks: closed.keyLeaks, keyInLocalStorage: closed.keyInLocalStorage, messagesFromVault: closed.messagesFromVault };
  }

  if (sections.has("glm")) {
    const runs = [];
    for (let i = 0; i < 3; i += 1) {
      const s = await livePage(browser, o.trialmatch, key, { model: "z-ai/glm-5.3-flash" });
      const run = await ask(s.page, [CENTERS[i]]);
      const closed = await closeSession(s);
      runs.push({ center: CENTERS[i], status: run.centers[0].status, offers: run.centers[0].offers, refusals: run.centers[0].refusals, missing: run.centers[0].missing, paint_ms: run.centers[0].paintMs, wire: closed.calls.map((c) => ({ sent_model: c.model, reasoning_effort: c.reasoning_effort, response_model: c.response_model, otari_model: c.otari_model, cost: Number(c.usage?.cost_usd ?? 0) })) });
    }
    out.glm = { runs, pass: runs.filter((r) => r.status === "answered" && r.wire.every((w) => w.sent_model === "z-ai/glm-5.3-flash" && w.reasoning_effort === null && /glm/i.test(w.response_model ?? w.otari_model ?? ""))).length };
  }

  if (sections.has("full")) {
    const runs = [];
    for (let i = 0; i < 3; i += 1) {
      const s = await livePage(browser, o.trialmatch, key);
      const run = await ask(s.page, CENTERS);
      const closed = await closeSession(s);
      runs.push({ total_ms: run.totalMs, centers: run.centers.map((c) => ({ id: c.id, status: c.status, paint_ms: c.paintMs, offers: c.offers, refusals: c.refusals, missing: c.missing })), cost: costOf(closed.calls), calls: closed.calls.length, privacy: { privateLeaks: closed.privateLeaks, keyLeaks: closed.keyLeaks, keyInLocalStorage: closed.keyInLocalStorage, messagesFromVault: closed.messagesFromVault } });
    }
    out.full = { runs, pass: runs.filter((r) => r.total_ms <= 12_000 && r.centers.every((c) => c.status === "answered")).length, max_session_cost: Math.max(...runs.map((r) => r.cost)) };
  }

  if (sections.has("profiles")) {
    const s = await livePage(browser, o.trialmatch, key);
    await s.page.route(`${o.trialmatch}/proof/malformed_network.hocon`, (route) => route.fulfill({ contentType: "text/plain", body: '{ "tools": [ { "name": "front", "instructions": "Answer.", "tools": ["ghost"] } ] }' }));
    const internal = await s.page.evaluate(async (k) => {
      const { Engine } = await import("/runtime/engine.js");
      const { OtariConnect } = await import("/runtime/otari-connect.js");
      const engine = new Engine({ originUrl: location.origin, byokKey: k, routerOverride: OtariConnect.routerFor(k), sandboxWorkerUrl: "/runtime/sandbox-worker.js" });
      engine.onConsent = async () => "decline";
      await engine.loadTop();
      const text = await engine.run("Which eligibility clauses of NCT07087223 can TrialMatch check automatically?");
      const tools = engine.trace.events.filter((e) => e.phase === "start" && /tool|agent/.test(e.kind)).map((e) => `${e.kind}:${e.tool ?? e.agent ?? e.name ?? ""}`);
      const chain = [`${engine.top.base}::${engine.top.network.name}`];
      const thoracic = engine.top.manifest.allowed_peers[0];
      const stop = async (fn) => { try { await fn(); return null; } catch (error) { return error.message; } };
      const { consumeRemoteBudget } = await import("/runtime/runner.js");
      const plan = { remoteCalls: 0, peerCalls: new Map(), maxRemoteCalls: 1, maxCallsPerPeer: 1, deadline: Date.now() + 30_000 };
      return {
        text,
        tools,
        wrongNetwork: await stop(() => engine.resolveRemote(`${thoracic}/thoracic_cohorts_v2`, chain, undefined, engine.top.manifest)),
        notAllowed: await stop(() => engine.resolveRemote("https://example.org/any_network", chain, undefined, engine.top.manifest)),
        invalidNetwork: await stop(() => engine._compile(location.origin, engine.top.manifest, { name: "malformed_network", hocon: "/proof/malformed_network.hocon" })),
        cycle: await stop(() => engine.resolveRemote(`${thoracic}/thoracic_cohorts`, [...chain, `${thoracic}::thoracic_cohorts`], undefined, engine.top.manifest)),
        budget: [consumeRemoteBudget(plan, `${thoracic}::thoracic_cohorts`), consumeRemoteBudget(plan, `${thoracic}::thoracic_cohorts`)],
      };
    }, key);
    const privateFrame = await s.vault.evaluate(async () => {
      const attempt = async (fn) => { try { await fn(); return "allowed"; } catch (error) { return error.name; } };
      return {
        origin: self.origin,
        fetch: await attempt(() => fetch("https://clinicaltrials.gov/api/v2/version")),
        parentDocument: await attempt(async () => parent.document.title),
        storage: await attempt(async () => localStorage.length),
      };
    });
    const closed = await closeSession(s);
    const center = await browser.newContext();
    const foreign = await center.newPage();
    await foreign.goto(`${o.regional}/`);
    const inbound = await foreign.evaluate(async (bridge) => {
      const { ActionBridgeClient } = await import("/runtime/action-transport.js");
      const client = new ActionBridgeClient(bridge, "TrialMatch");
      await client.connect();
      const catalog = await client.request("catalog");
      const result = await client.request("execute", { name: "compile_public_criteria", args: { nct: "NCT07087223" }, requestId: "inbound-proof-1" });
      client.dispose();
      return { catalog: catalog.map((c) => `${c.name} (${c.effect}, ${c.availability})`), status: result.status, message: result.message, rules: result.rules.map((r) => r.clause), not_checked: result.not_checked.length };
    }, `${o.trialmatch}/bridge/action-bridge`);
    await center.close();
    const timingCalls = out.timing?.runs ?? [];
    out.profiles = {
      default_byok: { wire: timingCalls.slice(0, 3).map((r) => ({ model: r.model, reasoning_effort: r.reasoning_effort, cost: r.cost })), key_only_to_otari: closed.keyLeaks.length === 0 && !closed.keyInLocalStorage },
      internal_agent: { text: internal.text, tools: internal.tools, grounded: new RegExp(`\\b${inbound.rules.length}\\b`).test(internal.text) && new RegExp(`\\b${inbound.rules.length + inbound.not_checked}\\b`).test(internal.text) },
      exact_peer: { wrongNetwork: internal.wrongNetwork, notAllowed: internal.notAllowed },
      inbound_buyer: inbound,
      key_router_isolation: { keyLeaks: closed.keyLeaks, keyInLocalStorage: closed.keyInLocalStorage },
      private_context: { frame: privateFrame, messagesFromVault: closed.messagesFromVault, privateTokensSentToModel: closed.privateLeaks },
      visible_stops: { invalid_network: internal.invalidNetwork, cycle: internal.cycle, budget: internal.budget, denied_origin: internal.notAllowed },
      calls: closed.calls.map((c) => ({ model: c.response_model, tools: c.tools, cost: Number(c.usage?.cost_usd ?? 0) })),
    };
  }
} finally {
  await browser.close();
}

out.spend = { calls: allCalls.length, cost_usd: costOf(allCalls), request_ids: allCalls.map((c) => c.request_id).filter(Boolean) };
const name = `a4/a4-${[...sections].join("-")}.json`;
save(name, out);
console.log(JSON.stringify({
  conformance: out.conformance?.map((c) => [c.id, c.exit, c.warnings.length]),
  timing: out.timing && { under_5s: out.timing.under_5s, median_ms: out.timing.median_ms, max_ms: out.timing.max_ms, answered: out.timing.answered, paints: out.timing.runs.map((r) => r.paint_ms), privacy: out.timing.privacy },
  glm: out.glm && { pass: out.glm.pass, runs: out.glm.runs.map((r) => [r.status, r.paint_ms, JSON.stringify(r.wire)]) },
  full: out.full && { pass: out.full.pass, totals: out.full.runs.map((r) => r.total_ms), max_session_cost: out.full.max_session_cost },
  profiles: out.profiles && { grounded: out.profiles.internal_agent.grounded, tools: out.profiles.internal_agent.tools, exact: out.profiles.exact_peer, inbound: { ...out.profiles.inbound_buyer, rules: out.profiles.inbound_buyer.rules.length }, private: out.profiles.private_context, stops: out.profiles.visible_stops },
  spend: { calls: out.spend.calls, cost_usd: out.spend.cost_usd },
}, null, 1));

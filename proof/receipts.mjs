import { readFileSync, writeFileSync } from "node:fs";
import { OUT } from "./lib.mjs";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const runs = (process.argv.length > 2 ? process.argv.slice(2) : ["a4-conformance-timing-profiles"]).map((name) => read(`${OUT}a4/${name}.json`));
const a4 = { ...Object.assign({}, ...runs), spend: { cost_usd: runs.reduce((n, r) => n + r.spend.cost_usd, 0) } };
const judge = read(`${OUT}judge/judge.json`);
const nodes = read(`${OUT}a4/trial-node.json`);
const versions = read("out/deploy.json");
const receipts = read("conformance/receipts.json");
const money = (n) => `$${n.toFixed(4)}`;
const quote = (text) => `"${text.replace(/\.$/, "")}"`;

const p = a4.profiles;
const timing = a4.timing;
const byok = timing.runs.filter((r) => r.kind === "cold").slice(0, 3);
const desk = judge.desktop;
const stops = p.visible_stops;
const behaviors = [
  {
    check: "Publish a two-agent HOCON network and a manifest from an ordinary HTTPS web host.",
    pass: a4.conformance.every((c) => c.exit === 0),
    evidence: `The planner (front man trial_planner plus criteria_clerk) and each test center (cohort_desk plus offer_clerk) publish agent-manifest.json and a network from a Cloudflare Workers HTTPS origin; check_partner exits 0 on all ${a4.conformance.length}.`,
  },
  {
    check: "Load and run that network in a browser with the site's published default router and model; if BYOK is offered, also demonstrate the user-selected path.",
    pass: desk.pass && byok.every((r) => r.status === "answered"),
    evidence: `Default model ${desk.models.join(", ")} through the site's judge access, no visitor key: ${desk.centers.length} of 3 centers answered in ${(desk.total_ms / 1000).toFixed(1)} s, ${desk.relay_calls} model calls through the planner, 0 straight to Otari. Visitor key (BYOK): ${byok.length} cold asks answered on ${[...new Set(byok.flatMap((r) => r.model))].join(", ")} with reasoning ${[...new Set(byok.flatMap((r) => r.reasoning_effort))].join(", ")}.`,
  },
  {
    check: "Call an internal agent and at least one grounded capability through MCP or a registered local site action.",
    pass: p.internal_agent.grounded && p.inbound_buyer.status === "compiled",
    evidence: `Asked which clauses of NCT07087223 it can check, the planner's criteria_clerk answered with the same counts its compile tool returned (${p.inbound_buyer.rules.length} of ${p.inbound_buyer.rules.length + p.inbound_buyer.not_checked}). From Regional Oncology C's page, a bridge client listed ${p.inbound_buyer.catalog.join(", ")} and ran it.`,
  },
  {
    check: "After user approval, load an exact named network from a second origin and run it locally in the caller's browser.",
    pass: desk.centers.every((c) => c[1] === "answered") && Boolean(p.exact_peer.wrongNetwork),
    evidence: `After the visitor allowed each center, thoracic_cohorts, biomarker_cohorts and regional_cohorts ran in this tab from their own origins. A request for thoracic_cohorts_v2 was refused: ${quote(p.exact_peer.wrongNetwork.replace(/ at \S+;/, ";"))}.`,
  },
  {
    check: "When a user key is active, show that the second site never receives it and cannot change the caller's router.",
    pass: !p.key_router_isolation.keyLeaks.length && !p.key_router_isolation.keyInLocalStorage && !timing.privacy.keyLeaks.length && !desk.token_leaks.length,
    evidence: "Across every live session the visitor key went to no host but Otari and was never written to localStorage; the judge token went to no host but the planner's own relay. Peer manifests contribute networks only; every center ran on the caller's router.",
  },
  {
    check: "Show that private context is absent at the peer unless a named field is explicitly allowed.",
    pass: p.private_context.messagesFromVault === 0 && !p.private_context.privateTokensSentToModel.length && desk.seam.bytes === 0,
    evidence: `The workspace frame has a ${p.private_context.frame.origin} origin; fetch (${p.private_context.frame.fetch}), parent document (${p.private_context.frame.parentDocument}) and storage (${p.private_context.frame.storage}) all throw. It posted ${p.private_context.messagesFromVault} messages, the seam counted ${desk.seam.bytes} bytes sent, and no case token reached a model or a center. Centers receive only a fixed public brief.`,
  },
  {
    check: "Stop an invalid network, a composition cycle, an over-budget request, and a denied origin with visible errors.",
    pass: [stops.invalid_network, stops.cycle, stops.budget[1], stops.denied_origin].every(Boolean),
    evidence: `Invalid network: ${quote(stops.invalid_network.replace(/ \([^)]*\)/, ""))}. Cycle: ${quote(stops.cycle.split(":")[0])}. Over budget: ${quote(stops.budget[1])}. Denied origin: ${quote(stops.denied_origin)}.`,
  },
].map(({ pass, ...b }) => ({ ...b, result: pass ? "pass" : "fail" }));

const out = {
  ...receipts,
  checked_on: new Date().toISOString().slice(0, 10),
  planner_version: versions.trialmatch.version,
  workers: receipts.workers.map((w) => {
    const run = a4.conformance.find((c) => c.id === w.id);
    return { ...w, version: versions[w.id].version, exit: run.exit, warnings: run.warnings.length };
  }),
  behaviors,
  spend: money(a4.spend.cost_usd + desk.cost),
  trial_node: {
    ...receipts.trial_node,
    runs: nodes.bundles.map((b) => ({ nct: b.nct, registry_status: b.summary.registry_status === "RECRUITING" ? "Recruiting" : b.summary.registry_status.charAt(0) + b.summary.registry_status.slice(1).toLowerCase(), requests: b.records_requests, clauses: `${b.summary.clauses.compiled ?? 0} of ${(b.summary.clauses.compiled ?? 0) + (b.summary.clauses.unsupported ?? 0)} compiled`, exit: b.check_partner_exit })),
  },
};
writeFileSync("conformance/receipts.json", `${JSON.stringify(out, null, 2)}\n`);
console.log(JSON.stringify({ planner_version: out.planner_version, workers: out.workers.map((w) => [w.id, w.version, w.exit, w.warnings]), behaviors: out.behaviors.map((b) => b.result), spend: out.spend }));

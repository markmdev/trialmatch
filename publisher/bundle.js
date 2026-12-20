import { readFileSync, readdirSync, statSync } from "node:fs";
import { centerNetwork, PUBLIC_BRIEF } from "./network.js";
import { OFFER_CONTRACT, REQUEST_ACTION } from "./offer.js";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function tree(folder, prefix = "") {
  const out = new Map();
  const base = new URL(`${folder}/`, root);
  for (const name of readdirSync(base)) {
    const path = `${folder}/${name}`;
    if (statSync(new URL(path, root)).isDirectory()) for (const [inner, bytes] of tree(path, `${prefix}${name}/`)) out.set(inner, bytes);
    else out.set(`${prefix}${name}`, readFileSync(new URL(path, root)));
  }
  return out;
}

// WHY: one condition decides whether a study takes slot requests; the manifest, home page, records and CLI all read its result.
export const requestsEnabled = ({ status, flag, callers }) => callers.length > 0 && status === "RECRUITING" && flag !== "disabled";

export function centerRecords(spec, registry, { callers }) {
  return {
    contract: "trialmatch-records/v1",
    center: { id: spec.id, name: spec.name, label: spec.label, kind: spec.kind, disclosure: spec.disclosure, network: spec.network },
    records_version: spec.records_version,
    published: spec.published,
    valid_until: spec.valid_until,
    trials: spec.trials.map((t) => {
      const r = registry[t.nct];
      if (!r) throw new Error(`No registry record for ${t.nct}`);
      return {
        nct: t.nct,
        title: r.title,
        short: t.short ?? r.title,
        registry_status: r.status,
        registry_version: r.version_date,
        source: r.source,
        requests: requestsEnabled({ status: r.status, flag: t.requests, callers }) ? "enabled" : "disabled",
        cohorts: t.cohorts,
      };
    }),
    memo: spec.memo,
  };
}

export function centerManifest(records, { callers }) {
  const name = records.center.network;
  const requestable = records.trials.some((t) => t.requests === "enabled");
  return {
    brand: records.center.label,
    networks: [
      {
        name,
        front_man: "cohort_desk",
        hocon: `./${name}.network.json`,
        description: `${records.center.label}. Its cohort desk answers public pre-screen requests from the site's own records and memo, as ${OFFER_CONTRACT}. It never receives patient information. ${records.center.disclosure}`,
        tags: ["agentified-website", "borrowable", "clinical-trials", "test-publisher"],
        sample_queries: [PUBLIC_BRIEF],
      },
    ],
    llm_router: { base_url: "https://api.otari.ai/api/v1", mock: false, byok_router: "https://api.otari.ai/api/v1" },
    allowed_peers: [],
    peer_policy: { mode: "closed", deny_origins: [], note: "This center's agents call no other site." },
    offer_contract: { version: OFFER_CONTRACT, records: "./offers/records.json", proposal_agent: "offer_clerk", registry: "./registry/" },
    ...(requestable ? { actions: { version: 1, module: "./bridge/center-actions.js", bridge: "./bridge/action-bridge", agentTools: [] } } : {}),
    request_contract: requestable
      ? { action: REQUEST_ACTION, effect: "irreversible", fields: ["offer_id", "offer_version", "slot_id", "request_nonce"], callers, confirms_in: "owner window" }
      : { action: null, reason: "This center takes no slot requests for these studies." },
    agent_mcp: { protocol: "nsdeploy-agent-mcp/v1", network: name, front_man: "cohort_desk", available: false, reason: "This is a static bundle; a public MCP facade requires an application host." },
    theme: { primary: "#12343b" },
    linking: { protocol: "nsdeploy-link/v1", exports: [{ network: name, front_man: "cohort_desk", aliases: [name, "cohort_desk", "trial_center"], url: name }], imports: [], link_updates: { mode: "browser-local" } },
    deployment: { mode: "static", self_contained_runtime: true, browser_mock: false, direct_byok: true, direct_mcp_requires_cors: true, public_mcp_facade: false },
  };
}

function ownerPage(records, requestable) {
  const rows = records.trials.map((t) => `
      <section class="trial">
        <h2><a href="${escape(t.source)}">${escape(t.nct)}</a> · ${escape(t.short)}</h2>
        <p class="meta">ClinicalTrials.gov: ${escape(t.registry_status.toLowerCase())} · record ${escape(t.registry_version)} · requests ${escape(t.requests)}</p>
        <ul>${t.cohorts.map((c) => `<li><strong>${escape(c.label)}</strong> · ${escape(c.status)} · ${c.slots_open} slot${c.slots_open === 1 ? "" : "s"} · ${escape(c.stipend === "none" ? "no stipend" : c.stipend)}${c.first_visit !== "none" ? ` · first visit ${escape(c.first_visit)}` : ""}</li>`).join("")}</ul>
      </section>`).join("");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(records.center.label)}</title>
  <link rel="stylesheet" href="./tm/center.css">
</head>
<body>
  <main class="owner">
    <p class="badge">Test center</p>
    <h1>${escape(records.center.label)}</h1>
    <p>${escape(records.center.disclosure)}</p>
    <p class="meta">Records ${escape(records.records_version)} · published ${escape(records.published)} · valid until ${escape(records.valid_until)} · agent network <a href="./${escape(records.center.network)}.network.json">${escape(records.center.network)}</a></p>
    ${rows}
    <section class="memo"><h2>Site memo</h2><ol>${records.memo.map((m) => `<li><span class="memo-id">${escape(m.id)}</span> ${escape(m.text)}</li>`).join("")}</ol></section>
    ${requestable ? `<section class="lookup"><h2>Receipt lookup</h2><form id="lookup"><label for="nonce">Request code</label><input id="nonce" autocomplete="off" spellcheck="false"><button>Look up</button></form><pre id="lookup-result" aria-live="polite"></pre></section>
    <script type="module" src="./tm/owner.js"></script>` : ""}
  </main>
</body>
</html>
`;
}

const CORS = ["/agent-manifest.json", "/links.json", "/agent-mcp.json", "/.well-known/*", "/offers/*", "/registry/*"];

export function centerBundle(records, registry, { callers = [], workerName }) {
  const files = new Map();
  const manifest = centerManifest(records, { callers });
  const name = records.center.network;
  const requestable = Boolean(manifest.actions);
  const pub = (path, body) => files.set(`public/${path}`, body);
  pub("agent-manifest.json", json(manifest));
  pub(`${name}.network.json`, json(centerNetwork(records)));
  pub("links.json", json({ version: 1, networks: { [name]: {} } }));
  pub("agent-mcp.json", json(manifest.agent_mcp));
  pub(".well-known/nsdeploy.json", json(manifest.linking));
  pub(".well-known/nsdeploy-agent.json", json(manifest.agent_mcp));
  pub("offers/records.json", json(records));
  for (const t of records.trials) pub(`registry/${t.nct}.json`, json(registry[t.nct]));
  pub("index.html", ownerPage(records, requestable));
  pub("tm/offer.js", read("publisher/offer.js"));
  pub("tm/center.css", read("publisher/center.css"));
  pub("tm/owner.js", read("publisher/owner.js"));
  if (requestable) {
    for (const [path, bytes] of tree("runtime")) pub(`runtime/${path}`, bytes);
    pub("bridge/center-actions.js", read("publisher/center-actions.js"));
    pub("bridge/agent-manifest.json", json({ networks: [{ name }], actions: { version: 1, module: "./center-actions.js" } }));
    pub("bridge/action-bridge.html", `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <meta name="trialmatch-callers" content="${escape(JSON.stringify(callers))}">
  <title>${escape(records.center.label)} · request</title>
  <link rel="stylesheet" href="../tm/center.css">
  <script type="module" src="../runtime/action-bridge.js"></script>
</head>
<body></body>
</html>
`);
  }
  pub("_headers", [...CORS, `/${name}.network.json`].map((p) => `${p}\n  Access-Control-Allow-Origin: *\n`).join("") + "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n");
  files.set("worker.js", read("publisher/worker.js"));
  files.set("api.js", read("publisher/api.js"));
  files.set("offer.js", read("publisher/offer.js"));
  files.set("wrangler.jsonc", json({
    name: workerName,
    main: "./worker.js",
    compatibility_date: "2026-11-01",
    workers_dev: true,
    preview_urls: false,
    assets: { directory: "./public", binding: "ASSETS", html_handling: "auto-trailing-slash", run_worker_first: ["/api/*"] },
    durable_objects: { bindings: [{ name: "LEDGER", class_name: "Ledger" }] },
    migrations: [{ tag: "v1", new_sqlite_classes: ["Ledger"] }],
  }));
  return files;
}

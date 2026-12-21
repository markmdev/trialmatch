import { fullDate, fullDates } from "./dates.js";

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

const $ = (id) => document.getElementById(id);
const host = (origin) => new URL(origin).host;
const pass = (ok, text) => el("span", { className: `chip chip-${ok ? "clear" : "conflict"}` }, el("i", { className: "mk", ariaHidden: "true" }), text ?? (ok ? "Pass" : "Fail"));

async function probe(worker) {
  const started = performance.now();
  const read = async (path) => {
    const response = await fetch(`${worker.origin}/${path}`, { cache: "no-store", credentials: "omit" });
    return { status: response.status, body: response.ok ? await response.json() : null };
  };
  const [manifest, network] = await Promise.all([read("agent-manifest.json"), read(`${worker.network}.network.json`)]);
  return { worker, ms: Math.round(performance.now() - started), manifest, network };
}

function originRow({ worker, ms, manifest, network, error }) {
  if (error) return el("tr", {}, el("th", { scope: "row" }, worker.name), el("td", { className: "id" }, el("a", { href: worker.origin, textContent: host(worker.origin) })), el("td", { colSpan: 4 }, pass(false, error)));
  const m = manifest.body;
  const net = m?.networks?.find((n) => n.name === worker.network);
  const tools = network.body?.tools?.map((t) => t.name).join(", ") ?? "";
  const ok = manifest.status === 200 && network.status === 200 && Boolean(net);
  return el("tr", {},
    el("th", { scope: "row" }, worker.name, el("div", { className: "hint", textContent: m?.brand ?? "" })),
    el("td", { className: "id" }, el("a", { href: `${worker.origin}/agent-manifest.json`, textContent: host(worker.origin) })),
    el("td", {}, el("code", { textContent: worker.network }), el("div", { className: "hint", textContent: net ? `front man ${net.front_man}` : "network not published" })),
    el("td", { className: "why", textContent: tools }),
    el("td", { className: "why", textContent: m?.allowed_peers?.length ? `${m.allowed_peers.length} allowed peers, closed` : m?.actions ? "takes slot requests in its own window" : "read-only" }),
    el("td", {}, pass(ok, ok ? `200 · ${ms} ms` : `${manifest.status} / ${network.status}`)));
}

const shortId = (id) => (id ? id.slice(0, 8) : "unknown");

function figure(name, num, den, detail) {
  const node = document.querySelector(`[data-figure="${name}"]`);
  node.querySelector(".figure-value b").textContent = `${num}/${den}`;
  node.querySelector(".figure-raw").textContent = detail;
  if (num < den) node.dataset.state = "short";
}

async function readJson(path) {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json();
}

async function main() {
  const [data, live] = await Promise.all([readJson("./api/receipts"), readJson("./api/version")]);
  $("operators").textContent = fullDates(data.operators);
  figure("partner", data.workers.filter((w) => w.exit === 0).length, data.workers.length, `Recorded ${fullDate(data.checked_on)}`);
  figure("profile", data.behaviors.filter((p) => p.result === "pass").length, data.behaviors.length, `Recorded ${fullDate(data.checked_on)}`);
  const head = el("tr", {}, ...["Agent", "Origin", "Network", "Tools", "Peers and actions", "Read now"].map((t) => el("th", { textContent: t })));
  $("origins").replaceChildren(el("thead", {}, head), el("tbody", {}, data.workers.map((w) => el("tr", {}, el("th", { scope: "row", textContent: w.name }), el("td", { colSpan: 5, className: "hint", textContent: "Reading…" })))));
  const probes = await Promise.all(data.workers.map((w) => probe(w).catch((error) => ({ worker: w, error: error.message }))));
  $("origins").tBodies[0].replaceChildren(...probes.map(originRow));
  const reachable = probes.filter((p) => !p.error && p.manifest.status === 200 && p.network.status === 200).length;
  $("origins-meta").textContent = `Read from this browser · ${reachable} of ${probes.length} answered`;
  const same = live.id && live.id === data.planner_version;
  $("version-line").replaceChildren(`Planner version running now: `, el("code", { textContent: shortId(live.id) }), ` · receipts below exercised `, el("code", { textContent: shortId(data.planner_version) }), " ", pass(same, same ? "Same version" : "Different version"));
  figure("origins", reachable, probes.length, "Read just now");

  $("partner").replaceChildren(
    el("thead", {}, el("tr", {}, ...["Origin", "Network", "Version checked", "Exit", "Warnings"].map((t) => el("th", { textContent: t })))),
    el("tbody", {}, data.workers.map((w) => el("tr", {},
      el("th", { scope: "row" }, w.name, el("div", { className: "hint", textContent: host(w.origin) })),
      el("td", {}, el("code", { textContent: w.network })),
      el("td", {}, el("code", { textContent: w.version ?? "" })),
      el("td", {}, pass(w.exit === 0, `exit ${w.exit}`)),
      el("td", { className: "why", textContent: w.warnings ? `${w.warnings} · ${w.note ?? ""}` : "0" })))));
  $("partner-meta").textContent = `${data.workers.filter((w) => w.exit === 0).length} of ${data.workers.length} exit 0 · ${fullDate(data.checked_on)}`;
  $("partner-foot").textContent = `${data.checker.name} from ${data.checker.from}, pinned at ${data.checker.revision}, ${data.checker.caller}. It checks the published artifacts only; it calls no model.`;

  $("profile").replaceChildren(...data.behaviors.map((p) => el("li", {},
    el("div", { className: "check-head" }, el("strong", { textContent: p.check }), pass(p.result === "pass")),
    el("p", { textContent: fullDates(p.evidence) }))));
  $("profile-meta").textContent = `${data.behaviors.filter((p) => p.result === "pass").length} of ${data.behaviors.length} pass · ${fullDate(data.checked_on)}`;
  $("profile-foot").textContent = `Wording from the sponsor profile's MVP interoperability checks. One live run against planner version ${shortId(data.planner_version)}, with real model calls.`;

  $("node-cmd").textContent = data.trial_node.command;
  $("node-what").textContent = fullDates(data.trial_node.what);
  $("node-runs").replaceChildren(
    el("thead", {}, el("tr", {}, ...["Study", "Registry", "Slot requests", "Clauses compiled", "check_partner"].map((t) => el("th", { textContent: t })))),
    el("tbody", {}, data.trial_node.runs.map((r) => el("tr", {},
      el("td", { className: "id" }, el("a", { href: `https://clinicaltrials.gov/study/${r.nct}`, target: "_blank", rel: "noreferrer", textContent: r.nct })),
      el("td", { textContent: r.registry_status }),
      el("td", { textContent: r.requests === "enabled" ? "On" : "Off" }),
      el("td", { className: "why", textContent: r.clauses }),
      el("td", {}, pass(r.exit === 0, `exit ${r.exit}`))))));
  $("node-meta").textContent = fullDates(data.trial_node.hotplug ?? "");
  $("conformance").setAttribute("aria-busy", "false");
}

main().catch((error) => {
  $("operators").dataset.state = "failed";
  $("operators").textContent = `The page could not load its receipts: ${error.message}`;
  $("conformance").setAttribute("aria-busy", "false");
});

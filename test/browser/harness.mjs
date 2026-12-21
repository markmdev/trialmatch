import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { randomBytes, randomInt } from "node:crypto";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { confirmListed, playwright } from "../../proof/lib.mjs";
import { buildAll } from "../../scripts/build.mjs";
import { serveAll, stopAll } from "../../scripts/serve.mjs";
import { apiStudy, frozen } from "../support.js";

export { confirmListed, playwright };
export const TODAY = "2027-01-12T10:00:00Z";
export const ROUTER = "https://api.otari.ai/api/v1/chat/completions";
export const REGISTRY = "https://clinicaltrials.gov";
export const CENTERS = ["thoracic", "biomarker", "regional"];
export const VIEWS = { desktop: { width: 1440, height: 900 }, laptop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
export const KEY = "otk_stand_in_browser_test_not_a_real_key";
export const RAW_ERROR = /TypeError|SyntaxError|AbortError|TimeoutError|Failed to fetch|NetworkError|Unexpected token|is not valid JSON|\[object |undefined|\bat \w+ \(|ERR_[A-Z_]+/;
const YEARLESS = /\b\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b(?! \d{4})/g;

export const yearless = (text) => text.match(YEARLESS) ?? [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePorts(count) {
  const holders = await Promise.all(Array.from({ length: count }, () => new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => resolve(server));
  })));
  const ports = holders.map((s) => s.address().port);
  await Promise.all(holders.map((s) => new Promise((resolve) => s.close(resolve))));
  return ports;
}

export async function startSite() {
  const names = ["trialmatch", ...CENTERS];
  const ports = await freePorts(names.length);
  const origins = Object.fromEntries(names.map((name, i) => [name, `http://127.0.0.1:${ports[i]}`]));
  const dir = mkdtempSync(join(tmpdir(), "trialmatch-browser-"));
  const out = pathToFileURL(`${dir}/`);
  buildAll(origins, { out });
  const servers = await serveAll(origins, names, out);
  const received = [];
  for (const [name, server] of Object.entries(servers)) server.on("request", (request) => received.push({ server: name, method: request.method, url: request.url }));
  const records = Object.fromEntries(CENTERS.map((id) => [id, JSON.parse(readFileSync(new URL(`${id}/public/offers/records.json`, out), "utf8"))]));
  const browser = await playwright.chromium.launch({ headless: true });
  return {
    origins, records, servers, browser, received,
    centerOf: (url) => CENTERS.find((id) => new URL(url).origin === origins[id]) ?? null,
    async close() {
      await browser.close();
      await stopAll(servers);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const sse = (chunks) => `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`;
const usage = { prompt_tokens: 900, completion_tokens: 120, total_tokens: 1020 };
const say = (model, content) => [{ id: "stand-in", model, choices: [{ index: 0, delta: { content }, finish_reason: "stop" }], usage }];
const toolCalls = (model, wanted) => [
  { id: "stand-in", model, choices: [{ index: 0, delta: { tool_calls: wanted.map(([name, args], index) => ({ index, id: `call_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) }, finish_reason: null }] },
  { id: "stand-in", model, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage },
];
const call = (model, name, args) => toolCalls(model, [[name, args]]);
const textOf = (message) => (typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? ""));

export function proposalFromPacket(packet) {
  const version = /Records version (\S+), valid until/.exec(packet)[1];
  const memos = [...packet.matchAll(/^\[([A-Z]\d+)\] (.+)$/gm)].map((m) => ({ id: m[1], text: m[2] }));
  const offers = [];
  let nct = null;
  for (const line of packet.split("\n")) {
    const study = /^(NCT\d{8}): /.exec(line);
    if (study) nct = study[1];
    const cohort = /^- cohort_id (\S+) \(.*\): status (\w+); slots_open (\d+); stipend (.*); first_visit (\S+)$/.exec(line);
    if (!cohort) continue;
    const memo = memos.find((m) => m.text.includes(nct)) ?? memos[0];
    offers.push({ nct, cohort_id: cohort[1], status: cohort[2], slots_open: Number(cohort[3]), stipend: cohort[4], first_visit: cohort[5], evidence: [{ memo_id: memo.id, quote: memo.text }] });
  }
  return { contract: "trialmatch-offer/v1", records_version: version, offers };
}

// WHY: the stand-in model only repeats what the page hands it, so anything it says was given to it by the page.
export function echoModel({ proposal = (p) => p } = {}) {
  const calls = [];
  const handler = async (route) => {
    const request = route.request();
    const body = JSON.parse(request.postData());
    const all = body.messages.map(textOf).join("\n");
    const tools = (body.tools ?? []).map((t) => t.function.name);
    const result = body.messages.findLast((m) => m.role === "tool");
    const asked = textOf(body.messages.findLast((m) => m.role === "user") ?? { content: "" });
    const agent = /You are the cohort desk of/.test(all) ? "cohort_desk" : /You check one trialmatch-offer\/v1 proposal/.test(all) ? "offer_clerk" : /You receive a request naming one ClinicalTrials\.gov study/.test(all) ? "criteria_clerk" : "trial_planner";
    calls.push({ agent, tools, text: all, raw: request.postData(), headers: request.headers(), toolResult: result ? textOf(result) : null });
    let chunks;
    if (result) chunks = say(body.model, textOf(result));
    else if (agent === "cohort_desk") chunks = call(body.model, "offer_clerk", proposal(proposalFromPacket(all)));
    else if (agent === "offer_clerk") chunks = say(body.model, '{"verdict": "ok", "problems": []}');
    else if (agent === "criteria_clerk") chunks = call(body.model, tools.find((t) => t.endsWith("compile_public_criteria")), { nct: /NCT\d{8}/.exec(asked)?.[0] ?? asked.slice(0, 11) });
    else {
      const nct = /NCT\d{8}/.exec(asked);
      const named = CENTERS.filter((id) => new RegExp(id, "i").test(asked) && tools.includes(`${id}_offers`));
      chunks = nct ? call(body.model, "criteria_clerk", { request: asked }) : named.length ? toolCalls(body.model, named.map((id) => [`${id}_offers`, { request: asked }])) : say(body.model, "No tool was needed.");
    }
    await route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "access-control-allow-origin": "*" }, body: sse(chunks) });
  };
  return Object.assign(handler, { calls });
}

export const faults = {
  down: () => (route) => route.abort("connectionrefused"),
  late: (ms, path = "/agent-manifest.json") => async (route, url) => {
    if (url.pathname === path) await sleep(ms);
    await route.continue();
  },
  status: (status, body) => (route, url) => (url.pathname === "/agent-manifest.json" ? route.fulfill({ status, contentType: "text/plain", headers: { "access-control-allow-origin": "*" }, body }) : route.continue()),
  garbage: (body) => (route, url) => (url.pathname === "/agent-manifest.json" ? route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body }) : route.continue()),
  records: (change) => async (route, url) => {
    if (url.pathname !== "/offers/records.json") return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    change(json);
    return route.fulfill({ response, json });
  },
};

export function hold(session, center, path = "/offers/records.json") {
  let release;
  let reach;
  const gate = new Promise((resolve) => { release = resolve; });
  const arrived = new Promise((resolve) => { reach = resolve; });
  let used = false;
  session.fault[center] = async (route, url) => {
    if (used || url.pathname !== path) return route.continue();
    used = true;
    const response = await route.fetch();
    reach();
    await gate;
    return route.fulfill({ response });
  };
  return { arrived, release };
}

export async function openCenter(page, id) {
  const card = page.locator(`[data-center="${id}"]`);
  const head = card.locator(".slip-head");
  if (await head.getAttribute("aria-expanded") === "false") await head.click();
  await card.locator(".slip-body").waitFor();
  return card;
}

export async function openPlanner(page) {
  const summary = page.locator("details:not([open]):has(#planner-key) > summary");
  if (await summary.isVisible()) await summary.click();
}

export async function example(vault, id = "TM-0412") {
  await vault.locator(`[data-example="${id}"]`).click();
  await vault.waitForFunction((chosen) => window.vault.rendered.caseId === chosen, id);
  await vault.locator("#work").waitFor();
}

export async function showFacts(vault) {
  const more = vault.locator('#facts-more[aria-expanded="false"]');
  if (await more.isVisible()) await more.click();
}

export async function visit(site, { view = "desktop", at = TODAY, model = echoModel(), wait = 10, init } = {}) {
  const context = await site.browser.newContext({ viewport: VIEWS[view], isMobile: view === "phone", hasTouch: view === "phone" });
  const seen = [];
  const blocked = [];
  const errors = [];
  const fault = {};
  const failed = [];
  if (init) await context.addInitScript(init);
  context.on("response", (response) => {
    if (response.status() >= 400) failed.push({ url: response.url(), status: response.status() });
  });
  context.on("requestfailed", (request) => blocked.push({ url: request.url(), why: request.failure()?.errorText ?? "" }));
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol === "data:" || url.protocol === "blob:") return;
    const frame = request.isNavigationRequest() ? null : request.frame();
    seen.push({ method: request.method(), url: request.url(), origin: url.origin, center: site.centerOf(request.url()), body: request.postData() ?? "", headers: JSON.stringify(request.headers()), sealed: Boolean(frame && frame !== frame.page().mainFrame() && frame.parentFrame()) });
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === REGISTRY) {
      const nct = /\/api\/v2\/studies\/(NCT\d{8})$/.exec(url.pathname)?.[1];
      return nct ? route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, json: apiStudy(frozen(nct)) }) : route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "{}" });
    }
    if (request.url() === ROUTER) return model(route);
    const center = site.centerOf(request.url());
    if (center && fault[center]) return fault[center](route, url);
    if (center || url.origin === site.origins.trialmatch) return route.continue();
    return route.abort("blockedbyclient");
  });
  const page = await context.newPage();
  const expectedHttp = new Map();
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const url = message.location().url;
    const status = expectedHttp.get(url);
    if (status && message.text().startsWith(`Failed to load resource: the server responded with a status of ${status} (`) &&
        failed.some((r) => r.url === url && r.status === status)) return;
    errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  await page.clock.install({ time: new Date(at) });
  await page.goto(`${site.origins.trialmatch}/`);
  await page.waitForFunction((n) => window.trialmatch.seam.offers === n && window.trialmatch.log.registryReads.filter((r) => r.kind === "detail").length >= 9, wait);
  const vault = await (await page.waitForSelector("#vault")).contentFrame();
  await vault.waitForFunction((n) => Object.keys(window.vault.rendered?.verdicts ?? {}).length === n, wait);
  const to = (id) => seen.filter((r) => r.center === id);
  return {
    context, page, vault, seen, blocked, errors, failed, expectedHttp, fault, model,
    async fundLive() {
      await context.route(`${site.origins.trialmatch}/api/public-otari/status`, (route) => route.fulfill({ json: { active: true, remaining: 25 } }));
      await context.route(`${site.origins.trialmatch}/api/public-otari/chat/completions`, model);
    },
    to,
    partnerRequests: () => seen.filter((r) => r.center),
    shown: () => page.evaluate(() => document.body.innerText),
    overflow: () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    async pick(offerId) {
      const card = await openCenter(page, offerId.split(":")[0]);
      await card.locator(`[data-offer="${offerId}"] .offer-pick`).click();
    },
    async useKey() {
      await openPlanner(page);
      await page.locator('[data-agent-check="key"]').fill(KEY);
      await page.locator('[data-agent-check="key-save"]').click();
      await page.waitForSelector("#planner-setup:not([hidden])");
    },
    async askLive(ids = CENTERS) {
      const before = await page.evaluate(() => window.trialmatch.log.runs.length);
      await page.click("#live");
      await page.waitForSelector("#consent[open]");
      for (const id of CENTERS) await page.locator(`#consent-centers input[value="${id}"]`).setChecked(ids.includes(id));
      await page.click("#consent-allow");
      await page.waitForFunction((n) => window.trialmatch.log.runs.length > n, before, { timeout: 45_000 });
    },
    async askPlanner(text) {
      await openPlanner(page);
      await page.locator('[data-agent-check="input"]').fill(text);
      await page.locator('[data-agent-check="send"]').click();
    },
    plannerDone: (n) => page.waitForFunction((count) => window.trialmatch.log.planner.filter((p) => p.outcome !== "running").length >= count, n, { timeout: 45_000 }),
    card: async (id) => (await openCenter(page, id)).evaluate((node) => ({ state: node.dataset.state, said: node.querySelector(".slip-state").textContent, reason: node.querySelector(".slip-reason")?.textContent ?? null, offers: node.querySelectorAll(".offer").length, actions: [...node.querySelectorAll(".offer")].map((o) => o.dataset.action), retry: node.querySelector(".retry")?.textContent ?? null })),
  };
}

export async function syntheticPatient() {
  const token = randomBytes(5).toString("hex").toUpperCase();
  const dec = (low, span) => `${low + randomInt(span)}.${String(randomInt(1000, 9999))}`;
  const patient = {
    file: `synthetic-generated-${token}.pdf`,
    id: `SYNTHETIC-GENERATED-${token}`,
    age: String(randomInt(41, 78)),
    weight: dec(61, 30),
    creatinine: dec(1, 1),
    crcl: String(randomInt(41, 58)),
    anc: dec(2, 3),
    platelets: String(randomInt(151, 320)),
    hemoglobin: dec(10, 4),
  };
  const lines = [
    "SYNTHETIC TEST DOCUMENT - NOT A REAL PATIENT",
    "Generated Oncology Lab (synthetic)     Report date: 2027-01-08",
    `Patient: ${patient.id}`,
    `Age: ${patient.age}`,
    "Sex: female",
    `Weight: ${patient.weight} kg`,
    "Diagnosis: Stage IV non-small cell lung cancer, adenocarcinoma",
    "ECOG performance status: 1",
    `Serum creatinine: ${patient.creatinine} mg/dL (reference 0.7-1.2)`,
    `Creatinine clearance (Cockcroft-Gault): ${patient.crcl} mL/min (actual body weight)`,
    `Absolute neutrophil count: ${patient.anc} x10^9/L`,
    `Platelets: ${patient.platelets} x10^9/L`,
    `Hemoglobin: ${patient.hemoglobin} g/dL`,
    "Total bilirubin: 0.8 mg/dL (reference 0.2-1.2)",
    "Specimen: tissue (FFPE, right lower lobe)",
    "Genes tested: EGFR, KRAS, ALK, ROS1, MET, RET, BRAF, ERBB2",
    "EGFR: exon 19 deletion (E746_A750del)",
    "MET: amplification, copy number 2.8",
    "Treatment: osimertinib 2025-02-11 to 2026-12-19, ended for progression",
    "Treatment history complete: yes",
  ];
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  lines.forEach((text, i) => page.drawText(text, { x: 56, y: 740 - i * 26, size: 11, font }));
  const canaries = [token, patient.id, patient.file, patient.weight, patient.creatinine, patient.anc, patient.hemoglobin, "E746_A750del"];
  return { ...patient, text: lines.join("\n"), bytes: Buffer.from(await pdf.save()), canaries };
}

export async function importReport(session, patient) {
  const { vault } = session;
  await vault.evaluate(() => window.vault.libs);
  await vault.locator("#file").setInputFiles({ name: patient.file, mimeType: "application/pdf", buffer: patient.bytes });
  await vault.waitForSelector(".intake-list");
  await confirmListed(vault);
  await vault.click(".intake-actions .primary");
  await vault.waitForFunction(() => window.vault.rendered.caseId === "imported");
}

export async function dossierText(session) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const download = session.page.waitForEvent("download");
  await session.vault.click("#export");
  const bytes = readFileSync(await (await download).path());
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useWasm: false, verbosity: 0 });
  const doc = await task.promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i += 1) pages.push((await (await doc.getPage(i)).getTextContent()).items.map((item) => item.str).join(" "));
  await task.destroy();
  return pages.join("\n").replace(/\s+/g, " ");
}

export const leaks = (requests, canaries) => requests.filter((r) => canaries.some((c) => `${r.url}\n${r.headers}\n${r.body}`.includes(c)));

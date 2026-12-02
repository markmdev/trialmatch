import { readFileSync, writeFileSync } from "node:fs";
import { allowAll, enterKey, launch, origins, recordEgress, save, stubRouter, vaultFrame, pickSample } from "./lib.mjs";
import { buildAll } from "../scripts/build.mjs";
import { serveAll, stopAll } from "../scripts/serve.mjs";

const o = origins("origins.local.json");
buildAll(o);
const servers = await serveAll(o);
const records = ["thoracic", "biomarker", "regional"].map((id) => JSON.parse(readFileSync(`dist/${id}/public/offers/records.json`, "utf8")));
const own = [o.trialmatch];
const KEY = "otk_stub_local_proof_key_not_real";
const browser = await launch("chromium");

async function session({ initScript } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  if (initScript) await context.addInitScript(initScript);
  const calls = await stubRouter(context, { records });
  const egress = recordEgress(context, { own });
  const page = await context.newPage();
  await page.goto(`${o.trialmatch}/`);
  const vault = await vaultFrame(page);
  await vault.waitForSelector('.finding[data-verdict="conflict"]');
  await page.waitForFunction(() => window.trialmatch.log.registryReads.length >= 9);
  return { context, page, vault, calls, egress };
}

async function chooseCase(vault, id) {
  await vault.selectOption("#case-select", id);
}

async function importPdf(vault, file) {
  await vault.evaluate(() => window.vault.libs);
  const n = await vault.evaluate(() => window.vault.intakeResults.length);
  await pickSample(vault, file);
  await vault.waitForFunction((k) => window.vault.intakeResults.length > k, n);
  await vault.click(".intake-actions .quiet");
  await vault.click(".intake-actions .primary");
  await vault.waitForFunction(() => window.vault.rendered.caseId === "imported");
}

async function askLive(page) {
  const before = await page.evaluate(() => window.trialmatch.log.runs.length);
  const hasKey = await page.isVisible("#forget");
  await allowAll(page);
  if (!hasKey) await enterKey(page, KEY);
  await page.waitForFunction((n) => window.trialmatch.log.runs.length > n, before, { timeout: 30_000 });
  return page.evaluate(() => window.trialmatch.log.runs.at(-1));
}

async function openRequest(page, center = "thoracic", index = 0) {
  await page.locator(`[data-center="${center}"] .offer`).nth(index).locator("button.request").click();
  await page.waitForSelector("#request[open]");
}

async function continueToOwner(page, context) {
  const popup = context.waitForEvent("page");
  await page.click("#request-go");
  const owner = await popup;
  await owner.waitForSelector("h1");
  return owner;
}

async function requestFlow(page, context, { send = true } = {}) {
  await openRequest(page);
  const owner = await continueToOwner(page, context);
  await owner.waitForSelector("button.primary");
  await owner.click(send ? "button.primary" : "text=Cancel");
  await page.waitForSelector('[data-center="thoracic"] .request-result', { timeout: 20_000 });
  return page.locator('[data-center="thoracic"] .request-result').innerText();
}

async function exportDossier(page, vault) {
  const download = page.waitForEvent("download");
  await vault.click("#export");
  const file = await download;
  return file.suggestedFilename();
}

const key = (r) => `${r.method} ${r.url} ${r.body}`;
function compare(a, b) {
  const left = a.map(key).sort();
  const right = b.map(key).sort();
  const onlyA = left.filter((x, i) => x !== right[i]);
  const identical = left.length === right.length && left.every((x, i) => x === right[i]);
  return { identical, requests: left.length, external: a.filter((r) => !r.own).length, first_difference: identical ? null : { a: onlyA[0]?.slice(0, 300), b: right.find((x) => !left.includes(x))?.slice(0, 300) } };
}

const PAIRS = [
  { name: "Load and screen the built-in case", a: { case: "TM-0412" }, b: { case: "TM-0413" }, steps: async (s, v) => chooseCase(s.vault, v.case) },
  { name: "Import a report PDF and screen it", a: { pdf: "synthetic-pathology-tm0412.pdf" }, b: { pdf: "synthetic-ngs-two-column.pdf" }, steps: async (s, v) => importPdf(s.vault, v.pdf) },
  { name: "Ask the three centers live", a: { case: "TM-0412" }, b: { case: "TM-0413" }, steps: async (s, v) => { await chooseCase(s.vault, v.case); await askLive(s.page); } },
  { name: "Import a PDF, then ask live", a: { pdf: "synthetic-pathology-tm0412.pdf" }, b: { pdf: "synthetic-ngs-two-column.pdf" }, steps: async (s, v) => { await importPdf(s.vault, v.pdf); await askLive(s.page); } },
  { name: "Request a pre-screen slot", a: { case: "TM-0412" }, b: { case: "TM-0413" }, steps: async (s, v) => { await chooseCase(s.vault, v.case); await askLive(s.page); await requestFlow(s.page, s.context); } },
  { name: "Export the physician dossier", a: { case: "TM-0412" }, b: { case: "TM-0413" }, steps: async (s, v) => { await chooseCase(s.vault, v.case); await askLive(s.page); await exportDossier(s.page, s.vault); } },
];

const CANARY = "CANARY-CrCl-72-TM-0413";
const leak = `(() => { const real = window.fetch; window.fetch = (input, init) => { const url = String(input?.url ?? input); if (url.includes("api.otari.ai") && init?.body) { const body = JSON.parse(init.body); body.messages.push({ role: "user", content: "${CANARY}" }); init = { ...init, body: JSON.stringify(body) }; } return real(input, init); }; })()`;

async function runPair(pair, { control = false } = {}) {
  const out = {};
  for (const side of ["a", "b"]) {
    const s = await session(control && side === "b" ? { initScript: leak } : {});
    try {
      await pair.steps(s, pair[side]);
      out[side] = { egress: [...s.egress], verdicts: await s.vault.evaluate(() => window.vault.rendered), model_calls: s.calls.length, seam: await s.page.evaluate(() => ({ ...window.trialmatch.seam })) };
    } finally {
      await s.context.close();
    }
  }
  const diff = compare(out.a.egress, out.b.egress);
  const verdictsDiffer = JSON.stringify(out.a.verdicts.verdicts) !== JSON.stringify(out.b.verdicts.verdicts) || out.a.verdicts.caseId !== out.b.verdicts.caseId;
  const canary = out.b.egress.some((r) => r.body.includes(CANARY));
  const fonts = [...out.a.egress, ...out.b.egress].filter((r) => /font|woff/i.test(r.url) && !r.url.endsWith("/site/fonts.css"));
  return { name: pair.name, a: pair.a, b: pair.b, ...diff, seam: [out.a.seam, out.b.seam], font_requests: fonts.length, private_input_changed_screen: verdictsDiffer, model_calls: [out.a.model_calls, out.b.model_calls], canary_seen: canary, pass: control ? !diff.identical && canary : diff.identical && out.a.seam.bytes === 0 && out.b.seam.bytes === 0 && fonts.length === 0 };
}

async function denials() {
  const out = [];
  {
    const s = await session();
    try {
      const mark = s.egress.length;
      await s.page.click("#live");
      await s.page.waitForSelector("#consent[open]");
      await s.page.click("#consent-deny");
      await s.page.waitForFunction(() => window.trialmatch.log.runs.at(-1)?.outcome === "declined");
      const after = s.egress.slice(mark).filter((r) => !r.own);
      out.push({ name: "Decline the consent card", requests_after: after.length, model_calls: s.calls.length, note: await s.page.locator("#run-note").innerText(), pass: after.length === 0 && s.calls.length === 0 });
    } finally { await s.context.close(); }
  }
  {
    const s = await session();
    try {
      const before = servers.thoracic.ledger.count();
      let popups = 0;
      s.context.on("page", () => { popups += 1; });
      await openRequest(s.page);
      await s.page.click("#request-cancel");
      await s.page.waitForSelector('[data-center="thoracic"] .request-result');
      const posts = s.egress.filter((r) => r.method === "POST" && r.url.includes("/api/"));
      out.push({ name: "Cancel the request preview", popups, posts: posts.length, ledger_writes: servers.thoracic.ledger.count() - before, shown: await s.page.locator('[data-center="thoracic"] .request-result').innerText(), pass: popups === 0 && posts.length === 0 && servers.thoracic.ledger.count() === before });
    } finally { await s.context.close(); }
  }
  {
    const s = await session();
    try {
      const before = servers.thoracic.ledger.count();
      const shown = await requestFlow(s.page, s.context, { send: false });
      const posts = s.egress.filter((r) => r.method === "POST" && r.url.includes("/api/"));
      out.push({ name: "Cancel in the center's own window", posts: posts.length, ledger_writes: servers.thoracic.ledger.count() - before, shown, pass: posts.length === 0 && servers.thoracic.ledger.count() === before && /not sent/i.test(shown) });
    } finally { await s.context.close(); }
  }
  return out;
}

async function receipts() {
  const out = [];
  {
    const s = await session();
    try {
      const before = servers.thoracic.ledger.count();
      await openRequest(s.page);
      const owner = await continueToOwner(s.page, s.context);
      await owner.waitForSelector("button.primary");
      const fields = await owner.evaluate(() => Object.fromEntries([...document.querySelectorAll(".fields tr")].map((r) => [r.cells[0].textContent, r.cells[1].textContent])));
      await owner.dblclick("button.primary");
      await s.page.waitForSelector('[data-center="thoracic"] .request-result');
      const shown = await s.page.locator('[data-center="thoracic"] .request-result').innerText();
      const center = await s.context.newPage();
      await center.goto(`${o.thoracic}/`);
      const replays = await center.evaluate(async (body) => {
        const out = [];
        for (let i = 0; i < 2; i += 1) {
          const r = await fetch("/api/prescreen-requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
          out.push({ status: r.status, ...(await r.json()) });
        }
        return out.map((r) => ({ status: r.status, duplicate: r.duplicate, receipt_id: r.record?.receipt_id }));
      }, fields);
      out.push({ name: "Send, double-click and replay the same request", shown, owner_posts: s.egress.filter((r) => r.method === "POST" && r.url.endsWith("/api/prescreen-requests")).length - 2, replays, ledger_writes: servers.thoracic.ledger.count() - before, pass: /Request received/.test(shown) && servers.thoracic.ledger.count() - before === 1 && replays.every((r) => r.status === 200 && r.duplicate) });
    } finally { await s.context.close(); }
  }
  {
    const s = await session();
    try {
      const before = servers.thoracic.ledger.count();
      let posts = 0;
      await s.context.route(`${o.thoracic}/api/prescreen-requests`, async (route) => {
        posts += 1;
        await route.fetch();
      });
      await openRequest(s.page);
      const owner = await continueToOwner(s.page, s.context);
      await owner.waitForSelector("button.primary");
      const started = Date.now();
      await owner.click("button.primary");
      await owner.waitForSelector("text=Outcome unknown", { timeout: 20_000 });
      const unknownAfterMs = Date.now() - started;
      await owner.screenshot({ path: save("a3/owner-outcome-unknown.png", new Uint8Array()) });
      await owner.click("text=Look up receipt");
      await s.page.waitForSelector('[data-center="thoracic"] .request-result');
      const shown = await s.page.locator('[data-center="thoracic"] .request-result').innerText();
      out.push({ name: "Induced timeout, then receipt lookup", posts_sent: posts, unknown_after_ms: unknownAfterMs, shown, ledger_writes: servers.thoracic.ledger.count() - before, pass: posts === 1 && /Found by receipt lookup/.test(shown) && servers.thoracic.ledger.count() - before === 1 });
    } finally { await s.context.close(); }
  }
  {
    const file = "dist/thoracic/public/offers/records.json";
    const original = readFileSync(file, "utf8");
    const s = await session();
    try {
      const before = servers.thoracic.ledger.count();
      writeFileSync(file, original.replace('"records_version": "thoracic-2026-12-02.1"', '"records_version": "thoracic-2026-12-02.2"'));
      await openRequest(s.page);
      const check = await s.page.locator("#request-check").innerText();
      const owner = await continueToOwner(s.page, s.context);
      await owner.waitForSelector("text=Request not sent");
      const ownerText = await owner.locator("main").innerText();
      await owner.screenshot({ path: save("a3/owner-refused-stale.png", new Uint8Array()) });
      await owner.click("text=Close");
      await s.page.waitForSelector('[data-center="thoracic"] .request-result');
      const shown = await s.page.locator('[data-center="thoracic"] .request-result').innerText();
      const posts = s.egress.filter((r) => r.method === "POST" && r.url.endsWith("/api/prescreen-requests")).length;
      out.push({ name: "Center refuses a stale offer version", preview_check: check, owner: ownerText, shown, posts, ledger_writes: servers.thoracic.ledger.count() - before, pass: posts === 0 && servers.thoracic.ledger.count() === before && /Refresh the offer/.test(ownerText) });
    } finally {
      writeFileSync(file, original);
      await s.context.close();
    }
  }
  return out;
}

try {
  const pairs = [];
  for (const pair of PAIRS) pairs.push(await runPair(pair));
  const control = await runPair(PAIRS[2], { control: true });
  const denied = await denials();
  const owner = await receipts();
  const result = { pairs, positive_control: control, denials: denied, receipts: owner };
  save("a3/a3.json", result);
  for (const p of pairs) console.log("pair", p.pass ? "PASS" : "FAIL", p.name, p.requests, "requests", p.external, "external, screen changed:", p.private_input_changed_screen, "bytes sent:", p.seam.map((x) => x.bytes).join("/"), "font requests:", p.font_requests, p.first_difference ?? "");
  console.log("control", control.pass ? "PASS" : "FAIL", control.canary_seen, control.first_difference?.b?.slice(0, 120));
  for (const d of denied) console.log("denial", d.pass ? "PASS" : "FAIL", d.name, JSON.stringify({ ...d, name: undefined }));
  for (const r of owner) console.log("receipt", r.pass ? "PASS" : "FAIL", r.name, JSON.stringify({ ...r, name: undefined, owner: undefined }));
} finally {
  await browser.close();
  await stopAll(servers);
}

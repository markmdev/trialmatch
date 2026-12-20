import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { serve } from "../../scripts/serve.mjs";
import { buildNode } from "../../trial-node/cli.mjs";
import { frozen } from "../support.js";
import { CENTERS, KEY, dossierText, startSite, visit } from "./harness.mjs";

const NCT = "NCT06845319";
const A = "thoracic:NCT07087223:phase-ii";
let site;
let node;

async function startNode(caller) {
  const dir = mkdtempSync(join(tmpdir(), "trialmatch-node-"));
  const port = await new Promise((resolve) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => { const found = probe.address().port; probe.close(() => resolve(found)); });
  });
  const built = await buildNode(NCT, { caller, today: "2027-01-12", record: frozen(NCT) });
  for (const [path, body] of built.files) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  const server = await serve("node", port, pathToFileURL(`${dir}/public/`));
  const hits = [];
  server.on("request", (request) => hits.push(`${request.method} ${request.url}`));
  const origin = `http://127.0.0.1:${port}`;
  return { origin, host: `127.0.0.1:${port}`, link: `${origin}/${built.spec.network}`, id: `added-${built.spec.id}`, hits, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); rmSync(dir, { recursive: true, force: true }); }) };
}

before(async () => {
  site = await startSite();
  node = await startNode(site.origins.trialmatch);
});
after(async () => {
  await node.close();
  await site.close();
});

async function longReport() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = [
    ["SYNTHETIC TEST DOCUMENT - NOT A REAL PATIENT", "Generated Oncology Lab (synthetic)     Report date: 2027-01-08", "Age: 57", "Sex: female", "ECOG performance status: 1", "Platelets: 210 x10^9/L"],
    ["SYNTHETIC TEST DOCUMENT - NOT A REAL PATIENT", "Age: 62", "Treatment history complete: yes"],
    ...Array.from({ length: 10 }, (_, i) => ["SYNTHETIC TEST DOCUMENT - NOT A REAL PATIENT", `Filler page ${i + 3}`]),
    ["SYNTHETIC TEST DOCUMENT - NOT A REAL PATIENT", "Hemoglobin: 9.1 g/dL"],
  ];
  for (const lines of pages) {
    const page = pdf.addPage([612, 792]);
    lines.forEach((text, i) => page.drawText(text, { x: 56, y: 740 - i * 26, size: 11, font }));
  }
  return Buffer.from(await pdf.save());
}

const facts = (vault) => vault.locator("#facts .fact").evaluateAll((nodes) => Object.fromEntries(nodes.map((n) => [n.querySelector(".lab").textContent, n.querySelector("b").textContent])));

async function withNode(session) {
  await session.context.route(`${node.origin}/**`, (route) => route.continue());
  await session.page.locator("details.fold:not([open]):has(#center-url) > summary").click();
  await session.page.fill("#center-url", node.link);
  await session.page.click("#add-center button");
  await session.page.waitForSelector(`[data-center="${node.id}"]`);
}

for (const view of ["desktop", "phone"]) {
  test(`${view}: a 13-page report with two ages says what was not read, asks which age, and lets every choice be changed or unset`, async () => {
    const s = await visit(site, { view });
    const { vault } = s;
    await vault.evaluate(() => window.vault.libs);
    await vault.locator("#file").setInputFiles({ name: "synthetic-long-two-ages.pdf", mimeType: "application/pdf", buffer: await longReport() });
    await vault.waitForSelector(".intake-list");

    assert.match(await vault.locator(".intake-warn").innerText(), /Read the first 12 of 13 pages\. Page 13 was not parsed/);
    assert.equal(await vault.locator(".intake-list li:not(.ambiguous) .v", { hasText: /^Age / }).count(), 0);
    const choice = vault.locator(".intake-list li.ambiguous");
    assert.equal(await choice.count(), 1);
    assert.match(await choice.innerText(), /Age: 2 different values in this report[\s\S]*p1[\s\S]*p2/);
    assert.deepEqual(await choice.locator("button").allTextContents(), ["Age 57", "Age 62", "Leave unset"]);
    assert.equal(await choice.locator('button[aria-pressed="true"]').innerText(), "Leave unset");

    await vault.click(".intake-actions .quiet");
    assert.match(await vault.locator(".intake-actions .primary").innerText(), /Screen with 4 confirmed values/);
    await vault.click(".intake-actions .primary");
    await vault.waitForFunction(() => window.vault.rendered.caseId === "imported");
    assert.equal((await facts(vault)).Age, undefined);
    assert.equal((await facts(vault)).Hb, undefined);
    assert.match(await vault.locator("#case-summary").innerText(), /4 confirmed values · first 12 of 13 pages read/);

    await choice.locator("button", { hasText: "Age 57" }).click();
    assert.match(await vault.locator(".intake-stale").innerText(), /still uses the values confirmed earlier/);
    await vault.locator(".intake-actions .primary", { hasText: "Update screening with 5 confirmed values" }).click();
    await vault.waitForFunction(() => document.querySelector("#case-summary").textContent.includes("5 confirmed values"));
    assert.equal((await facts(vault)).Age, "57");
    assert.equal(await vault.locator(".intake-stale").count(), 0);

    await choice.locator("button", { hasText: "Age 62" }).click();
    assert.equal(await choice.locator('button[aria-pressed="true"]').innerText(), "Age 62");
    await vault.click(".intake-actions .primary");
    await vault.waitForFunction(() => document.querySelector("#facts").textContent.includes("62"));
    assert.equal((await facts(vault)).Age, "62");

    await choice.locator("button", { hasText: "Leave unset" }).click();
    const ecog = vault.locator(".intake-list li", { hasText: "ECOG 1" }).locator("button");
    assert.equal(await ecog.getAttribute("aria-pressed"), "true");
    await ecog.click();
    assert.equal(await ecog.getAttribute("aria-pressed"), "false");
    assert.equal(await ecog.innerText(), "Confirm");
    await vault.locator(".intake-actions .primary", { hasText: "Update screening with 3 confirmed values" }).click();
    await vault.waitForFunction(() => document.querySelector("#case-summary").textContent.includes("3 confirmed values"));
    const kept = await facts(vault);
    assert.equal(kept.Age, undefined);
    assert.equal(kept.ECOG, undefined);
    assert.ok(kept.Platelets);

    const dossier = await dossierText(s);
    assert.match(dossier, /Read the first 12 of 13 pages\. Page 13 was not parsed/);
    for (const count of await vault.locator("#counts li").allTextContents()) assert.ok(dossier.includes(count), `${count} not in the dossier`);
    assert.equal(await s.overflow(), 0);
    assert.deepEqual(s.errors, []);
    await s.context.close();
  });
}

test("a center the visitor adds is never called TrialMatch's, and a reload contacts it only when the visitor asks", async () => {
  const s = await visit(site);
  const { page } = s;
  await withNode(s);
  const card = page.locator(`[data-center="${node.id}"]`);
  assert.equal(await card.locator(".tag").innerText(), "ADDED BY YOU");
  assert.match(await card.innerText(), new RegExp(`${node.host.replace(".", "\\.")} describes itself as[\\s\\S]*TrialMatch does not run it`));
  assert.equal(await page.locator("#run-meta").innerText(), "3 TEST CENTERS · SIMULATED SLOTS · 1 ADDED BY YOU");
  assert.match(await page.locator(".operator").innerText(), new RegExp(`Added by you: ${node.host.replace(".", "\\.")}\\. Not run or verified by TrialMatch\\.`));
  for (const id of CENTERS) assert.equal(await page.locator(`[data-center="${id}"] .tag`).innerText(), "TEST CENTER");

  await s.useKey();
  const runs = await page.evaluate(() => window.trialmatch.log.runs.length);
  await page.click("#live");
  await page.waitForSelector("#consent[open]");
  for (const id of CENTERS) await page.locator(`#consent-centers input[value="${id}"]`).setChecked(false);
  await page.click("#consent-allow");
  await page.waitForFunction((n) => window.trialmatch.log.runs.length > n, runs, { timeout: 45_000 });
  await card.locator("button.request").click();
  await page.waitForSelector("#request[open]");
  const preview = await page.locator("#request").innerText();
  assert.match(preview, new RegExp(`Preview a slot request to ${node.host.replace(".", "\\.")}`));
  assert.match(preview, /TrialMatch does not operate it and has not verified who does/);
  assert.doesNotMatch(preview, /operated by TrialMatch|no hospital receives/i);
  await page.click("#request-cancel");

  const mark = node.hits.length;
  await page.reload();
  await page.waitForFunction(() => window.trialmatch.seam.offers === 10 && window.trialmatch.log.registryReads.filter((r) => r.kind === "detail").length >= 9);
  await page.waitForTimeout(800);
  assert.deepEqual(node.hits.slice(mark), []);
  const remembered = page.locator(`[data-center="remembered-${node.origin}"]`);
  assert.match(await remembered.innerText(), /Not contacted[\s\S]*has not been contacted since this page loaded/);
  assert.equal(await remembered.locator(".tag").innerText(), "ADDED BY YOU");

  await page.click("#live");
  await page.waitForSelector("#consent[open]");
  assert.deepEqual(await page.locator("#consent-centers input").evaluateAll((boxes) => boxes.map((b) => b.value)), CENTERS);
  await page.click("#consent-deny");
  assert.deepEqual(node.hits.slice(mark), []);

  await remembered.locator("button", { hasText: `Load ${node.host}` }).click();
  await page.waitForSelector(`[data-center="${node.id}"]`);
  assert.deepEqual(node.hits.slice(mark), ["GET /agent-manifest.json", "GET /offers/records.json"]);
  assert.equal(await remembered.count(), 0);

  await page.reload();
  await page.waitForFunction(() => window.trialmatch.seam.offers === 10);
  await page.locator(`[data-center="remembered-${node.origin}"] button`, { hasText: "Remove" }).click();
  assert.equal(await page.locator('[data-center^="remembered-"], [data-center^="added-"]').count(), 0);
  assert.equal(await page.locator("#added-note").isHidden(), true);
  await page.reload();
  await page.waitForFunction(() => window.trialmatch.seam.offers === 10);
  assert.equal(await page.locator('[data-center^="remembered-"]').count(), 0);
  assert.deepEqual(s.errors, []);
  await s.context.close();
});

for (const view of ["desktop", "phone"]) {
  test(`${view}: Ask centers live without a key points at the one key form, and saving a key there continues the ask`, async () => {
    const s = await visit(site, { view });
    const { page } = s;
    assert.equal(await page.locator('input[type="password"]').count(), 1);
    assert.equal(await page.locator("dialog#key, #forget, #sweep").count(), 0);
    await page.click("#live");
    await page.waitForFunction(() => document.activeElement?.dataset.agentCheck === "key");
    assert.equal(await page.locator("dialog[open]").count(), 0);
    assert.match(await page.locator("#planner-key-note").innerText(), /Add one here and the ask continues/);
    assert.match(await page.locator("#run-note").innerText(), /No center was asked/);
    assert.deepEqual(s.partnerRequests(), []);
    await page.waitForFunction(() => { const box = document.querySelector('[data-agent-check="key"]').getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; });

    await page.locator('[data-agent-check="key"]').fill(KEY);
    await page.locator('[data-agent-check="key-save"]').click();
    await page.waitForSelector("#consent[open]");
    await page.click("#consent-allow");
    await page.waitForFunction(() => window.trialmatch.log.runs.some((r) => r.outcome === "ran"), null, { timeout: 45_000 });
    assert.match(await page.locator("#live-banner").innerText(), /3 of 3 centers answered live/);
    assert.equal(await page.locator("#planner-forget").isVisible(), true);
    assert.equal(await page.locator("#bytes-sent").textContent(), "0");
    assert.deepEqual(s.errors, []);
    await s.context.close();
  });
}

test("the center's own confirmation window says the receipt is simulated and promises no follow-up", async () => {
  const s = await visit(site);
  const { page } = s;
  await s.pick(A);
  await page.locator(`[data-offer="${A}"] button.request`).click();
  await page.waitForSelector("#request[open]");
  const popup = s.context.waitForEvent("page");
  await page.click("#request-go");
  const owner = await popup;
  await owner.waitForSelector("button.primary");
  const asked = await owner.locator("body").innerText();
  assert.match(asked, /This is a test center, not a hospital\. No hospital is contacted and no clinical visit is booked\. Sending only records a simulated receipt/);
  await owner.evaluate(() => {
    const send = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (...args) { setTimeout(() => send.apply(this, args), 1500); };
  });
  await owner.click("button.primary");
  await owner.waitForFunction(() => document.querySelector("h1")?.textContent === "Simulated receipt recorded");
  const done = await owner.locator("body").innerText();
  assert.match(done, /recorded a simulated receipt and read it back from its ledger\. This is a test center, not a hospital\. No hospital is contacted and no clinical visit is booked\./);
  for (const text of [asked, done]) assert.doesNotMatch(text, /follow up|will contact|study team will|appointment/i);
  await page.waitForSelector('[data-center="thoracic"] .request-result');
  const shown = await page.locator('[data-center="thoracic"]').innerText();
  assert.match(shown, /Simulated receipt recorded · NCT07087223/);
  assert.match(shown, /TrialMatch operates this test center\. It only recorded the request in its ledger: nobody is contacted, no slot is held and no clinical visit is booked\./);
  assert.doesNotMatch(shown, /follow up|coordinator|in a real deployment/i);
  assert.equal(site.servers.thoracic.ledger.count() >= 1, true);
  await s.context.close();
});

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { OtariConnect } from "../../runtime/otari-connect.js";
import { serve } from "../../scripts/serve.mjs";
import { buildNode } from "../../trial-node/cli.mjs";
import { frozen } from "../support.js";
import { CENTERS, KEY, dossierText, startSite, visit } from "./harness.mjs";

const NCT = "NCT06845319";
const A = "thoracic:NCT07087223:phase-ii";
let site;
let node;
let twin;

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
  twin = await startNode(site.origins.trialmatch);
});
after(async () => {
  await twin.close();
  await node.close();
  await site.close();
});

async function reportPdf(pages) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = pdf.addPage([612, 792]);
    lines.forEach((text, i) => page.drawText(text, { x: 56, y: 740 - i * 26, size: 11, font }));
  }
  return Buffer.from(await pdf.save());
}

const longReport = () => reportPdf([
  ["SYNTHETIC TEST DOCUMENT - NOT A REAL PATIENT", "Generated Oncology Lab (synthetic)     Report date: 2027-01-08", "Age: 57", "Sex: female", "ECOG performance status: 1", "Platelets: 210 x10^9/L"],
  ["SYNTHETIC TEST DOCUMENT - NOT A REAL PATIENT", "Age: 62", "Treatment history complete: yes"],
  ...Array.from({ length: 10 }, (_, i) => ["SYNTHETIC TEST DOCUMENT - NOT A REAL PATIENT", `Filler page ${i + 3}`]),
  ["SYNTHETIC TEST DOCUMENT - NOT A REAL PATIENT", "Hemoglobin: 9.1 g/dL"],
]);

async function importPdf({ vault }, name, pages) {
  await vault.evaluate(() => window.vault.libs);
  const before = await vault.evaluate(() => window.vault.intakeResults.length);
  await vault.locator("#file").setInputFiles({ name, mimeType: "application/pdf", buffer: await reportPdf(pages) });
  await vault.waitForFunction((n) => window.vault.intakeResults.length > n, before);
}

const facts = (vault) => vault.locator("#facts .fact").evaluateAll((nodes) => Object.fromEntries(nodes.map((n) => [n.querySelector(".lab").textContent, n.querySelector("b").textContent])));

async function withNode(session) {
  for (const publisher of [node, twin]) await session.context.route(`${publisher.origin}/**`, (route) => route.continue());
  await session.page.locator("details.fold:not([open]):has(#center-url) > summary").click();
  await session.page.fill("#center-url", node.link);
  await session.page.click("#add-center button");
  await session.page.waitForSelector(`[data-center="${node.id}"]`);
}

const plain = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const posts = (publisher) => publisher.hits.filter((hit) => hit.startsWith("POST")).length;
const storedLinks = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem("trialmatch-added-centers") ?? "[]"));
const visitorCards = (page) => page.locator('[data-center^="added-"], [data-center^="remembered-"]').evaluateAll((cards) => cards.map((card) => card.querySelector(".slip-state").textContent));
const remembered = (page, publisher) => page.locator(`[data-center="remembered-${publisher.origin}"]`);
const loadButton = (page, publisher) => remembered(page, publisher).locator("button", { hasText: `Load ${publisher.host}` });
const loaded = (page) => page.waitForFunction(() => window.trialmatch.seam.offers === 10 && window.trialmatch.log.registryReads.filter((r) => r.kind === "detail").length >= 9);

async function reloaded(page) {
  await page.reload();
  await loaded(page);
}

async function askOnly(page, id) {
  const runs = await page.evaluate(() => window.trialmatch.log.runs.length);
  await page.click("#live");
  await page.waitForSelector("#consent[open]");
  for (const box of await page.locator("#consent-centers input").all()) await box.setChecked((await box.getAttribute("value")) === id);
  await page.click("#consent-allow");
  await page.waitForFunction((n) => window.trialmatch.log.runs.length > n, runs, { timeout: 45_000 });
}

async function held(context, publisher, path = "/offers/records.json") {
  let release;
  let reach;
  const gate = new Promise((resolve) => { release = resolve; });
  const arrived = new Promise((resolve) => { reach = resolve; });
  await context.route(`${publisher.origin}${path}`, async (route) => {
    const response = await route.fetch();
    reach();
    await gate;
    await route.fulfill({ response });
  }, { times: 1 });
  return { arrived, release };
}

async function otari(context, reply) {
  await context.route(`${OtariConnect.AUTHORIZE_URL}**`, async (route) => {
    const asked = new URL(route.request().url());
    const back = new URL(asked.searchParams.get("redirect_uri"));
    back.searchParams.set("state", asked.searchParams.get("state"));
    if (reply === "denied") back.searchParams.set("error", "access_denied");
    else {
      back.searchParams.set("iss", OtariConnect.ISSUER);
      back.searchParams.set("code", "simulated");
    }
    await route.fulfill({ status: 302, headers: { location: back.href } });
  });
  await context.route(OtariConnect.TOKEN_URL, (route) => (reply === "refused"
    ? route.fulfill({ status: 400, headers: { "access-control-allow-origin": "*" }, json: { error: "invalid_grant" } })
    : route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { access_token: KEY } })));
}

const setupView = (page) => page.evaluate(() => ({
  form: !document.querySelector("#planner-key-form").hidden,
  setup: !document.querySelector("#planner-setup").hidden,
  forget: document.querySelector("#planner-forget").getClientRects().length > 0,
  consent: document.querySelector("#consent").open,
  intent: Object.keys(sessionStorage).filter((key) => /ask/i.test(key)),
  address: location.search,
}));

async function throughOtari(page) {
  await Promise.all([page.waitForEvent("load"), page.click("#planner-connect")]);
  await loaded(page);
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

test("a second publisher with a center ID already in the list is refused, and the receipt keeps naming the host that received the request", async () => {
  const s = await visit(site);
  const { page, context } = s;
  await withNode(s);
  await s.useKey();
  await askOnly(page, node.id);
  const sent = posts(node);
  await page.locator(`[data-center="${node.id}"] button.request`).click();
  await page.waitForSelector("#request[open]");
  const popup = context.waitForEvent("page");
  await page.click("#request-go");
  const owner = await popup;
  await owner.waitForSelector("button.primary");
  await owner.click("button.primary");
  const receipt = page.locator(`[data-center="${node.id}"] .request-result`);
  await receipt.waitFor();
  const number = /Receipt (R-[0-9A-F]{8})/.exec(await receipt.innerText())[1];
  assert.match(await receipt.innerText(), /^Receipt recorded · NCT06845319/);
  assert.equal(await receipt.locator(".next-steps").innerText(), `TrialMatch does not operate ${node.host} and cannot say what it does with the request. The statement above is its own.`);
  assert.equal(posts(node), sent + 1);

  const before = { offers: await page.locator(".offer").count(), vault: await page.evaluate(() => window.trialmatch.seam.offers) };
  await page.fill("#center-url", twin.link);
  await page.click("#add-center button");
  await page.waitForFunction((host) => document.getElementById("add-note").textContent.includes(host), twin.host);
  assert.match(await page.locator("#add-note").innerText(), new RegExp(`${plain(twin.host)} publishes center ID “node-nct06845319”, which ${plain(node.host)} already uses in this list\\. It was not added`));
  assert.deepEqual(await storedLinks(page), [node.link]);
  assert.deepEqual(await visitorCards(page), ["Answered"]);
  assert.deepEqual({ offers: await page.locator(".offer").count(), vault: await page.evaluate(() => window.trialmatch.seam.offers) }, before);
  assert.doesNotMatch(await page.locator("#added-note").innerText(), new RegExp(plain(twin.host)));
  const kept = await receipt.innerText();
  assert.ok(kept.includes(number));
  assert.ok(kept.includes(`TrialMatch does not operate ${node.host}`));
  assert.ok(!kept.includes(twin.host));
  assert.deepEqual([posts(node), posts(twin)], [sent + 1, 0]);

  await page.evaluate((links) => sessionStorage.setItem("trialmatch-added-centers", JSON.stringify(links)), [node.link, twin.link]);
  await reloaded(page);
  await loadButton(page, node).click();
  await page.waitForSelector(`[data-center="${node.id}"]`);
  await loadButton(page, twin).click();
  await page.waitForFunction((host) => document.querySelector(`[data-center="remembered-${host}"] .slip-state`)?.textContent === "Not loaded", twin.origin);
  assert.match(await remembered(page, twin).locator(".slip-reason").innerText(), new RegExp(`${plain(node.host)} already uses in this list`));
  assert.deepEqual((await visitorCards(page)).sort(), ["Added · not asked", "Not loaded"]);
  assert.equal(await page.locator(`[data-center="${node.id}"] .slip-rec`).count(), 1);
  assert.match(await page.locator(`[data-center="${node.id}"] .slip-reason`).innerText(), new RegExp(`^${plain(node.host)} describes itself`));
  assert.deepEqual(s.errors, []);
  await context.close();
});

test("removing a center while its Load is in flight keeps it removed from the list and from tab storage", async () => {
  const s = await visit(site);
  const { page, context } = s;
  await withNode(s);
  await reloaded(page);
  const gate = await held(context, node);
  await loadButton(page, node).click();
  await gate.arrived;
  assert.equal(await remembered(page, node).locator(".slip-state").innerText(), "Loading…");
  await remembered(page, node).locator("button", { hasText: "Remove" }).click();
  assert.deepEqual([await visitorCards(page), await storedLinks(page)], [[], []]);
  gate.release();
  await page.waitForTimeout(600);
  assert.deepEqual([await visitorCards(page), await storedLinks(page)], [[], []]);
  assert.equal(await page.locator("#added-note").isHidden(), true);
  await reloaded(page);
  assert.deepEqual([await visitorCards(page), await storedLinks(page)], [[], []]);
  assert.deepEqual(s.errors, []);
  await context.close();
});

test("Load cannot be repeated while it runs, and a load that fails says so on the card and can be tried again", async () => {
  const s = await visit(site);
  const { page, context } = s;
  await withNode(s);
  await reloaded(page);

  await context.route(`${node.origin}/agent-manifest.json`, (route) => route.fulfill({ status: 503, headers: { "access-control-allow-origin": "*" }, body: "offline" }), { times: 1 });
  await loadButton(page, node).click();
  await page.waitForFunction((origin) => document.querySelector(`[data-center="remembered-${origin}"] .slip-state`)?.textContent === "Load failed", node.origin);
  const failed = await remembered(page, node).innerText();
  assert.match(failed, new RegExp(`${plain(node.host)} answered with HTTP 503\\.`));
  assert.doesNotMatch(failed, /Not contacted|has not been contacted/);
  assert.deepEqual(await storedLinks(page), [node.link]);

  const mark = node.hits.length;
  const gate = await held(context, node);
  await loadButton(page, node).click();
  await gate.arrived;
  assert.equal(await loadButton(page, node).isDisabled(), true);
  await loadButton(page, node).click({ force: true });
  await page.waitForTimeout(300);
  gate.release();
  await page.waitForSelector(`[data-center="${node.id}"]`);
  await page.waitForTimeout(600);
  assert.deepEqual(await visitorCards(page), ["Added · not asked"]);
  assert.deepEqual(await storedLinks(page), [node.link]);
  assert.deepEqual(node.hits.slice(mark), ["GET /agent-manifest.json", "GET /offers/records.json"]);
  assert.deepEqual(s.errors.filter((e) => !/status of 503/.test(e)), []);
  await context.close();
});

test("a center that was added earlier and not loaded is left out of the live count on the page and on the private receipt", async () => {
  const s = await visit(site);
  const { page } = s;
  await withNode(s);
  await reloaded(page);
  s.vault = await (await page.waitForSelector("#vault")).contentFrame();
  const { vault } = s;
  await s.useKey();

  await s.askLive(["biomarker"]);
  assert.match(await vault.locator("#receipt").innerText(), /^Live · 1 of 3 centers answered · \d{2}:\d{2}$/);
  assert.match(await page.locator("#live-banner").innerText(), /1 of 1 centers answered live/);
  assert.match(await page.locator("#run-note").innerText(), /^Each center you asked answered through its own agent\./);

  await s.askLive();
  assert.match(await vault.locator("#receipt").innerText(), /^Live · 3 of 3 centers answered · \d{2}:\d{2}$/);
  assert.match(await page.locator("#live-banner").innerText(), /3 of 3 centers answered live/);
  assert.match(await page.locator("#run-note").innerText(), /^Each center you asked answered through its own agent\./);
  assert.equal(await remembered(page, node).locator(".slip-state").innerText(), "Not contacted");
  assert.match(await dossierText(s), /Center records: Live · 3 of 3 centers answered/);
  await s.context.close();
});

test("returning from Connect with Otari shows the connected setup at once and reopens a fresh consent for the ask that was waiting", async () => {
  const s = await visit(site);
  const { page } = s;
  await otari(s.context, "approved");
  await page.click("#live");
  await page.waitForFunction(() => document.activeElement?.dataset.agentCheck === "key");
  await throughOtari(page);
  await page.waitForSelector("#consent[open]", { timeout: 5000 });
  assert.deepEqual(await setupView(page), { form: false, setup: true, forget: true, consent: true, intent: [], address: "" });
  assert.match(await page.locator("#planner-setup-text").innerText(), /key ••••/);
  assert.deepEqual(await page.locator("#consent-centers input").evaluateAll((boxes) => boxes.map((b) => [b.value, b.checked])), CENTERS.map((id) => [id, true]));
  assert.deepEqual(s.partnerRequests(), []);
  assert.equal(await page.evaluate(() => window.trialmatch.log.runs.filter((r) => r.outcome === "ran").length), 0);

  await page.click("#consent-allow");
  await page.waitForFunction(() => window.trialmatch.log.runs.some((r) => r.outcome === "ran"), null, { timeout: 45_000 });
  assert.match(await page.locator("#live-banner").innerText(), /3 of 3 centers answered live[\s\S]*Updated live Biomarker Center B/);
  assert.doesNotMatch(await page.locator("#live-banner").innerText(), /New cohort/);
  assert.equal(await page.locator(".offer").count(), 10);

  await reloaded(page);
  await page.waitForTimeout(2200);
  assert.deepEqual(await setupView(page), { form: false, setup: true, forget: true, consent: false, intent: [], address: "" });
  assert.deepEqual(s.errors, []);
  await s.context.close();
});

test("Connect with Otari with no ask waiting shows the connected setup and opens no consent", async () => {
  const s = await visit(site);
  const { page } = s;
  await otari(s.context, "approved");
  await throughOtari(page);
  await page.waitForFunction(() => document.querySelector("#run-note").innerText.includes("Connected to Otari"));
  await page.waitForTimeout(2200);
  assert.deepEqual(await setupView(page), { form: false, setup: true, forget: true, consent: false, intent: [], address: "" });
  await page.click("#planner-forget");
  assert.deepEqual(await setupView(page), { form: true, setup: false, forget: false, consent: false, intent: [], address: "" });
  assert.deepEqual(s.partnerRequests(), []);
  await s.context.close();
});

for (const [reply, said] of [["denied", /Otari sign-in was cancelled/], ["refused", /Otari sign-in failed/]]) {
  test(`an Otari sign-in that is ${reply} drops the waiting ask: no consent opens then, after a reload, or when a key is pasted later`, async () => {
    const s = await visit(site);
    const { page } = s;
    await otari(s.context, reply);
    await page.click("#live");
    await page.waitForFunction(() => document.activeElement?.dataset.agentCheck === "key");
    await throughOtari(page);
    await page.waitForFunction((pattern) => new RegExp(pattern).test(document.querySelector("#run-note").innerText), said.source);
    await page.waitForTimeout(2200);
    assert.deepEqual(await setupView(page), { form: true, setup: false, forget: false, consent: false, intent: [], address: "" });
    await reloaded(page);
    await page.waitForTimeout(400);
    assert.equal((await setupView(page)).consent, false);
    await s.useKey();
    await page.waitForTimeout(400);
    assert.equal((await setupView(page)).consent, false);
    assert.deepEqual(s.partnerRequests(), []);
    await s.context.close();
  });
}

test("two identical readings with different dates show their dates, and switching between them asks for an update and changes the dossier date", async () => {
  const s = await visit(site);
  const { vault } = s;
  await importPdf(s, "synthetic-two-dates.pdf", [["Report date: 2026-11-18", "Serum creatinine: 1.9 mg/dL"], ["Report date: 2027-01-08", "Serum creatinine: 1.9 mg/dL"]]);
  const choice = vault.locator(".intake-list li.ambiguous");
  assert.deepEqual(await choice.locator("button").allTextContents(), ["Serum creatinine 1.9 mg/dL (no reference range), 2026-11-18", "Serum creatinine 1.9 mg/dL (no reference range), 2027-01-08", "Leave unset"]);

  await choice.locator("button").nth(0).click();
  await vault.locator(".intake-actions .primary", { hasText: "Screen with 1 confirmed value" }).click();
  await vault.waitForFunction(() => window.vault.rendered.caseId === "imported");
  assert.match(await dossierText(s), /report values dated 2026-11-18/);

  await choice.locator("button").nth(1).click();
  assert.match(await vault.locator(".intake-stale").innerText(), /still uses the values confirmed earlier/);
  assert.match(await dossierText(s), /report values dated 2026-11-18/);
  assert.match(await vault.locator("#export-note").innerText(), /nothing uploaded · it uses the values confirmed earlier, not your latest choices$/);
  await vault.locator(".intake-actions .primary", { hasText: "Update screening with 1 confirmed value" }).click();
  await vault.waitForFunction(() => !document.querySelector(".intake-stale"));
  const dossier = await dossierText(s);
  assert.match(dossier, /report values dated 2027-01-08/);
  assert.doesNotMatch(dossier, /2026-11-18/);
  assert.match(await vault.locator("#export-note").innerText(), /nothing uploaded$/);

  await choice.locator("button").nth(0).click();
  assert.equal(await vault.locator(".intake-stale").count(), 1);
  await choice.locator("button").nth(1).click();
  assert.equal(await vault.locator(".intake-stale").count(), 0);
  assert.deepEqual(s.errors, []);
  await s.context.close();
});

test("undoing the last confirmed value can still be applied, so the screening and the dossier stop carrying it", async () => {
  const s = await visit(site);
  const { vault } = s;
  await importPdf(s, "synthetic-age-only.pdf", [["Age: 57"]]);
  await vault.click(".intake-actions .quiet");
  await vault.click(".intake-actions .primary");
  await vault.waitForFunction(() => window.vault.rendered.caseId === "imported");
  assert.equal((await facts(vault)).Age, "57");
  assert.match(await dossierText(s), /Age 57/);

  await vault.click(".intake-list .chip.done");
  assert.match(await vault.locator(".intake-stale").innerText(), /still uses the values confirmed earlier/);
  const update = vault.locator(".intake-actions .primary");
  assert.equal(await update.innerText(), "Update screening with 0 confirmed values");
  assert.equal(await update.isEnabled(), true);
  await update.click();
  await vault.waitForFunction(() => document.querySelector("#case-summary").textContent.includes("0 confirmed values"));
  assert.equal((await facts(vault)).Age, undefined);
  assert.equal(await vault.locator(".intake-stale").count(), 0);
  assert.doesNotMatch(await dossierText(s), /Age 57/);
  assert.equal(await update.isDisabled(), true);
  assert.deepEqual(s.errors, []);
  await s.context.close();
});

test("phone: three clearance readings that differ only by date wrap inside the workspace, with every date and the Age control in view", async () => {
  const s = await visit(site, { view: "phone" });
  const { vault } = s;
  await importPdf(s, "synthetic-triple.pdf", [6, 7, 8].map((day) => [`Report date: 2027-01-0${day}`, "Age: 57", "Creatinine clearance (Cockcroft-Gault): 54 mL/min (actual body weight)"]));
  await vault.locator(".intake-list").scrollIntoViewIfNeeded();
  const seen = await vault.evaluate(() => {
    const body = document.querySelector("#vault-body");
    const frame = body.getBoundingClientRect();
    return {
      scroll: body.scrollWidth,
      client: body.clientWidth,
      controls: [...document.querySelectorAll(".intake-list button")].map((button) => {
        const box = button.getBoundingClientRect();
        return { text: button.textContent, inside: box.left >= frame.left && box.right <= frame.right && box.right <= innerWidth, cut: button.scrollWidth > button.clientWidth };
      }),
    };
  });
  assert.ok(seen.scroll <= seen.client, `#vault-body scrolls sideways: ${seen.scroll} px in ${seen.client} px`);
  assert.deepEqual(seen.controls.map((c) => c.text), ["Confirm", ...[6, 7, 8].map((day) => `CrCl 54 mL/min (Cockcroft-Gault, actual body weight), 2027-01-0${day}`), "Leave unset"]);
  for (const control of seen.controls) assert.deepEqual([control.text, control.inside, control.cut], [control.text, true, false]);
  assert.equal(await s.overflow(), 0);
  assert.deepEqual(s.errors, []);
  await s.context.close();
});

test("the download confirmation repeats the summary's screened-of-total line, which the dossier cover also carries", async () => {
  const s = await visit(site);
  const { vault } = s;
  for (const [missing, expected] of [[[], "10 offers screened here"], [["NCT06109558"], "8 of 10 offers screened here"], ["all", "0 of 10 offers screened here"]]) {
    await vault.evaluate((drop) => {
      const { state } = window.vault;
      window.everyRuleset ??= new Map(state.rulesets);
      state.rulesets = new Map([...window.everyRuleset].filter(([nct]) => drop !== "all" && !drop.includes(nct)));
      document.querySelector("#case-select").dispatchEvent(new Event("change"));
    }, missing);
    const line = (await vault.locator("#counts li").allTextContents()).at(-1);
    assert.equal(line, expected);
    const dossier = await dossierText(s);
    assert.equal(await vault.locator("#export-note").innerText(), `Dossier saved to this device · ${line} · nothing uploaded`);
    assert.ok(dossier.slice(0, dossier.indexOf("Appendix:")).includes(line), `${line} is not on the dossier cover`);
  }
  await s.context.close();
});

test("a 13-page PDF with no text on the 12 pages read says so about those pages only", async () => {
  const s = await visit(site);
  const { vault } = s;
  await importPdf(s, "synthetic-blank-first-twelve.pdf", [...Array.from({ length: 12 }, () => []), ["Age: 57"]]);
  const shown = await vault.locator("#intake-result").innerText();
  assert.match(shown, /No text layer found in the first 12 pages/);
  assert.match(shown, /Read the first 12 of 13 pages\. Page 13 was not parsed/);
  assert.doesNotMatch(shown, /This PDF has no text layer/);
  await s.context.close();
});

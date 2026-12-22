import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { SAMPLES } from "../../vault/samples.js";
import { confirmListed, dossierText, echoModel, example, faults, hold, importReport, openCenter, showFacts, startSite, syntheticPatient, visit } from "./harness.mjs";

let site;
before(async () => { site = await startSite(); });
after(async () => { await site.close(); });

const A = "thoracic:NCT07087223:phase-ii";
const B = "biomarker:NCT07100080:cohort-b";
const C = "regional:NCT06106802:main";
const JUDGING_CLOCK = "2027-01-19T00:30:00Z";
const preview = (page, id) => page.locator(`[data-offer="${id}"] button.request`).click();
const previewOpen = (page) => page.locator("#request").evaluate((d) => d.open);
const ledger = (id) => site.servers[id].ledger.count();
const runs = (page) => page.evaluate(() => window.trialmatch.log.runs.length);
const untilRuns = (page, n) => page.waitForFunction((count) => window.trialmatch.log.runs.length >= count, n, { timeout: 45_000 });
const row = (page, id) => page.locator(`[data-offer="${id}"]`).evaluate((node) => ({ action: node.dataset.action, slots: node.querySelector(".sl").textContent, visit: node.querySelector(".visit").textContent }));

async function send(s) {
  const popup = s.context.waitForEvent("page");
  await s.page.click("#request-go");
  const owner = await popup;
  await owner.waitForSelector("button.primary");
  await owner.click("button.primary");
  return owner;
}

test("a preview check still in flight for one study never opens over the study the visitor moved to", async () => {
  const s = await visit(site);
  const { page } = s;
  const held = hold(s, "thoracic");
  await s.pick(A);
  await preview(page, A);
  await held.arrived;

  await s.pick(C);
  await preview(page, C);
  await page.waitForSelector("#request[open]", { timeout: 5000 });
  assert.match(await page.locator("#request").innerText(), /Regional Oncology C[\s\S]*NCT06106802/);

  held.release();
  await page.waitForTimeout(500);
  assert.match(await page.locator("#request").innerText(), /Regional Oncology C[\s\S]*NCT06106802/);
  assert.equal(await page.locator(`[data-offer="${C}"] .offer-pick`).getAttribute("aria-expanded"), "true");
  await page.click("#request-cancel");
  assert.equal(await page.locator(".offer-detail .nct").innerText(), "NCT06106802");
  assert.match(await page.locator(`[data-offer="${C}"] .request-result`).innerText(), /Cancelled before anything was sent/);
  await s.pick(A);
  assert.equal(await page.locator(`[data-offer="${A}"] .request-result`).count(), 0);
  assert.equal(await page.locator(`[data-offer="${A}"] button.request`).isEnabled(), true);
  assert.equal(s.seen.filter((r) => r.center && r.method === "POST").length, 0);
  assert.deepEqual(s.errors, []);
  await s.context.close();
});

test("a center that goes unavailable while a preview check is in flight: no preview opens and nothing can be sent", async () => {
  const s = await visit(site);
  const { page } = s;
  await s.useKey();
  const before = ledger("thoracic");
  const held = hold(s, "thoracic");
  await s.pick(A);
  await preview(page, A);
  await held.arrived;

  s.expectedHttp.set(`${site.origins.thoracic}/agent-manifest.json`, 503);
  s.fault.thoracic = faults.status(503, "down for maintenance");
  await s.askLive(["thoracic"]);
  assert.equal((await s.card("thoracic")).state, "unavailable");
  delete s.fault.thoracic;
  held.release();
  await page.waitForTimeout(700);

  assert.equal(await previewOpen(page), false);
  assert.deepEqual([(await s.card("thoracic")).state, (await s.card("thoracic")).offers], ["unavailable", 0]);
  assert.equal(await page.locator(".request-result").count(), 0);
  assert.equal(ledger("thoracic"), before);
  assert.deepEqual(s.errors, []);
  await s.context.close();
});

test("an older preview check never overwrites a newer live answer", async () => {
  const s = await visit(site);
  const { page } = s;
  await s.useKey();
  await example(s.vault);
  const held = hold(s, "biomarker");
  await s.pick(B);
  await preview(page, B);
  await held.arrived;

  await s.askLive(["biomarker"]);
  const live = await row(page, B);
  assert.deepEqual([(await s.card("biomarker")).said, live.action, live.slots], ["Answered", "requestable", "4 slots"]);

  held.release();
  await page.waitForTimeout(700);
  assert.deepEqual(await row(page, B), live);
  const card = await s.card("biomarker");
  assert.deepEqual([card.state, card.said], ["live", "Answered"]);
  assert.deepEqual(card.actions, ["requestable", "requestable", "requestable"]);
  assert.equal(await previewOpen(page), false);
  assert.match(await s.vault.locator("#receipt").innerText(), /Live · 1 of 3 centers answered/);
  await s.context.close();
});

test("the receipt for a request already sent stays on the page after its center becomes unavailable", async () => {
  const s = await visit(site);
  const { page } = s;
  await s.useKey();
  const before = ledger("thoracic");
  await s.pick(A);
  await preview(page, A);
  await page.waitForSelector("#request[open]");
  await send(s);
  await page.waitForSelector('[data-center="thoracic"] .request-result');
  const receipt = /Receipt (R-[0-9A-F]{8})/.exec(await page.locator('[data-center="thoracic"] .request-result').innerText())[1];
  assert.equal(ledger("thoracic"), before + 1);

  s.fault.thoracic = faults.status(503, "down for maintenance");
  await s.askLive(["thoracic"]);
  const card = await s.card("thoracic");
  assert.deepEqual([card.state, card.offers], ["unavailable", 0]);
  const shown = await page.locator('[data-center="thoracic"]').innerText();
  assert.match(shown, /Simulated receipt recorded[\s\S]*Vebreltinib \+ furmonertinib, Phase II expansion/);
  assert.match(shown, /No hospital was contacted, no visit is booked and no slot is held/);
  assert.doesNotMatch(shown, /follow up|will contact|coordinator/i);
  assert.ok(shown.includes(receipt), shown);
  const record = await page.evaluate(() => window.trialmatch.state.receipts[0]);
  assert.deepEqual([record.receipt_id, record.offer_id, record.offer_version, record.slot_id], [receipt, A, "thoracic-2027-01.1", "phase-ii@2027-01-21"]);
  const sent = s.to("thoracic").filter((r) => r.method === "POST");
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(sent[0].body), { offer_id: A, offer_version: record.offer_version, slot_id: record.slot_id, request_nonce: record.request_nonce });
  await s.context.close();
});

test("at the judging clock, a live Biomarker answer offers a first visit that is still ahead", async () => {
  const s = await visit(site, { at: JUDGING_CLOCK });
  const { page } = s;
  await s.useKey();
  await s.askLive(["biomarker"]);
  await openCenter(page, "biomarker");
  const day = (text) => Number(/First visit (\d{1,2}) Jan 2027/.exec(text)[1]);
  assert.ok(day((await row(page, B)).visit) >= 19, (await row(page, B)).visit);
  if ((await page.locator(`[data-offer="${B}"] .offer-pick`).getAttribute("aria-expanded")) !== "true") await s.pick(B);
  await preview(page, B);
  await page.waitForSelector("#request[open]");
  const dialog = await page.locator("#request").innerText();
  assert.ok(day(dialog) >= 19, dialog);
  await page.locator("#request .exact summary").click();
  assert.match(await page.locator("#request-raw").innerText(), /biomarker-2027-01\.3/);
  await page.click("#request-cancel");
  await s.context.close();
});

test("a first visit that has passed takes no request on the card, and the center's own window refuses it", async () => {
  const late = await visit(site, { at: "2027-01-23T09:00:00Z" });
  assert.deepEqual((await late.card("thoracic")).actions, ["visit-passed", "requestable", "visit-passed"]);
  await late.pick(A);
  assert.equal(await late.page.locator(".offer.selected button.request").count(), 0);
  assert.match(await late.page.locator(".offer-detail").innerText(), /first visit on 21 Jan 2027 has passed/i);
  await late.context.close();

  const s = await visit(site);
  const { page } = s;
  const before = ledger("thoracic");
  await s.pick(A);
  await preview(page, A);
  await page.waitForSelector("#request[open]");
  const held = hold(s, "thoracic");
  const popup = s.context.waitForEvent("page");
  await page.click("#request-go");
  const owner = await popup;
  await held.arrived;
  await page.clock.setSystemTime(new Date("2027-01-23T09:00:00Z"));
  await owner.clock.setSystemTime(new Date("2027-01-23T09:00:00Z"));
  held.release();
  await owner.waitForSelector("text=Request not sent", { timeout: 5000 });
  assert.match(await owner.locator("main").innerText(), /first visit[\s\S]*21 Jan 2027[\s\S]*passed[\s\S]*Nothing was recorded/i);
  assert.equal(await owner.locator("button.primary").count(), 0);
  assert.equal(ledger("thoracic"), before);
  await s.context.close();
});

const answerFirst = {
  allow: (page) => page.click("#partner-allow"),
  decline: (page) => page.click("#partner-deny"),
  escape: (page) => page.keyboard.press("Escape"),
};

for (const [how, label] of [["allow", "Allow A, Allow B"], ["decline", "Decline A, Allow B"], ["escape", "Escape on A, Allow B"]]) {
  const first = how === "allow";
  test(`two centers in one planner turn (${label}): each prompt waits for its own answer and only approved centers are contacted`, async () => {
    const s = await visit(site);
    const { page } = s;
    await s.useKey();
    await s.askPlanner("Compare the open cohorts at the thoracic and biomarker centers");
    await page.waitForSelector("#partner[open]");
    assert.match(await page.locator("#partner-title").textContent(), /Thoracic Center A/);
    assert.equal(s.partnerRequests().length, 0);
    await answerFirst[how](page);

    await page.waitForFunction(() => document.getElementById("partner").open && /Biomarker Center B/.test(document.getElementById("partner-title").textContent), null, { timeout: 8000 });
    await page.waitForTimeout(700);
    assert.equal(await page.locator("#partner").evaluate((d) => d.open), true);
    assert.equal(await page.evaluate(() => window.trialmatch.log.planner.at(-1).contacts.length), 1);
    assert.equal(s.to("biomarker").length, 0);
    await page.click("#partner-allow");
    await s.plannerDone(1);

    const contacts = await page.evaluate(() => window.trialmatch.log.planner.at(-1).contacts);
    assert.deepEqual(contacts, [{ origin: site.origins.thoracic, allowed: first }, { origin: site.origins.biomarker, allowed: true }]);
    assert.ok(s.to("biomarker").length > 0);
    assert.equal(s.to("thoracic").length > 0, first);
    assert.equal(s.to("regional").length, 0);
    assert.equal(s.seen.filter((r) => r.center && r.method === "POST").length, 0);
    await s.context.close();
  });
}

test("the private receipt follows the offers shown: a live center that then fails no longer counts as a live answer", async () => {
  const s = await visit(site);
  const { page } = s;
  await s.useKey();
  await example(s.vault);
  await openCenter(page, "biomarker");
  await s.askLive(["biomarker"]);
  assert.match(await s.vault.locator("#receipt").innerText(), /^Live · 1 of 3 centers answered · \d{2}:\d{2}$/);
  const liveDossier = await dossierText(s);
  assert.match(liveDossier, /Center availability Checked live on 12 Jan 2027 at \d{2}:\d{2}\. 1 of 3 centers answered/);
  assert.match(liveDossier, /NCT07100080/);

  await s.askLive(["biomarker"]);
  const repeated = await page.locator("#live-banner").innerText();
  assert.doesNotMatch(repeated, /No change from what the centers published/);
  assert.match(repeated, /No change since the last live answer/);
  assert.equal((await row(page, B)).slots, "4 slots");

  s.fault.biomarker = faults.status(503, "down for maintenance");
  await s.askLive(["biomarker"]);
  assert.match(await page.locator("#live-banner").innerText(), /0 of 1 centers answered live/);
  await s.vault.waitForFunction(() => !/Live/.test(document.getElementById("receipt").textContent), null, { timeout: 5000 });
  assert.equal(await s.vault.locator("#receipt").innerText(), "Published 2 Dec 2026 · no live answer");
  assert.equal(await s.vault.locator('#cohorts .row[data-offer^="biomarker:"]').count(), 0);
  assert.equal(await s.vault.locator("#cohorts .row").count(), 7);
  const dossier = await dossierText(s);
  assert.match(dossier, /As published by the centers on 2 Dec 2026\. A live check got no answer\./);
  assert.doesNotMatch(dossier, /Live · |centers answered|Biomarker Center B|NCT07100080|NCT03191149|NCT06248606/);
  assert.match(dossier, /NCT07087223/);
  await s.context.close();
});

test("Retry waits, visibly, while another center is still being asked, and works as soon as the ask ends", async () => {
  const s = await visit(site);
  const { page } = s;
  await s.useKey();
  await openCenter(page, "biomarker");
  s.fault.thoracic = faults.late(4000);
  s.fault.biomarker = faults.status(503, "down for maintenance");
  await page.click("#live");
  await page.waitForSelector("#consent[open]");
  await page.locator('#consent-centers input[value="regional"]').setChecked(false);
  await page.click("#consent-allow");

  const retry = page.locator('[data-center="biomarker"] .retry');
  await retry.waitFor();
  assert.equal(await runs(page), 0);
  assert.equal(await retry.isDisabled(), true);
  assert.equal(await retry.isVisible(), true);
  assert.match(await retry.innerText(), /Retry Biomarker Center B/);
  const requests = s.to("biomarker").length;

  delete s.fault.biomarker;
  await untilRuns(page, 1);
  assert.equal(await retry.isEnabled(), true);
  assert.equal(s.to("biomarker").length, requests);
  await retry.click();
  await untilRuns(page, 2);
  assert.deepEqual(await page.evaluate(() => window.trialmatch.log.runs[1].allowed), ["biomarker"]);
  assert.ok(s.to("biomarker").length > requests);
  assert.equal((await s.card("biomarker")).state, "live");
  assert.equal((await s.card("thoracic")).state, "live");
  await s.context.close();
});

test("a center agent that lists one cohort twice shows it once, with one preview, and says the repeat was dropped", async () => {
  const model = echoModel({ proposal: (p) => ({ ...p, offers: [...p.offers, p.offers[0]] }) });
  const s = await visit(site, { model });
  await example(s.vault);
  const { page } = s;
  await s.useKey();
  await s.askLive(["thoracic"]);
  const card = await s.card("thoracic");
  assert.equal(card.offers, 3);
  assert.equal(card.said, "Answered in part");
  assert.match(card.reason, /NCT07087223 phase-ii is listed more than once; the repeat was ignored/);
  if ((await page.locator(`[data-offer="${A}"] .offer-pick`).first().getAttribute("aria-expanded")) !== "true") await page.locator(`[data-offer="${A}"] .offer-pick`).first().click();
  assert.equal(await page.locator(".offer-detail").count(), 1);
  assert.equal(await page.locator(".offer.selected button.request").count(), 1);
  await s.vault.waitForFunction(() => document.querySelectorAll("#cohorts .row").length === 10, null, { timeout: 5000 });
  await s.context.close();
});

test("the planner shows a consented center's published cohorts beside the step, and a failed call in plain words", async () => {
  const s = await visit(site);
  const { page } = s;
  await s.useKey();
  await s.askPlanner("Which cohorts does the biomarker center publish for pre-screening?");
  await page.waitForSelector("#partner[open]");
  assert.equal(await page.locator("#planner-log .step-facts").count(), 0);
  await page.click("#partner-allow");
  await s.plannerDone(1);
  const facts = page.locator("#planner-log .turn").last().locator(".step-facts");
  await facts.waitFor({ timeout: 5000 });
  const published = await facts.innerText();
  assert.match(published, /Biomarker Center B[\s\S]*biomarker-2027-01\.3[\s\S]*valid until 31 Jan 2027/i);
  assert.match(published, /NCT07100080[\s\S]*Open[\s\S]*4 slots[\s\S]*first visit 22 Jan 2027/i);
  assert.match(published, /NCT03191149[\s\S]*1 slot[\s\S]*NCT06248606[\s\S]*2 slots/i);
  assert.deepEqual([...new Set(s.partnerRequests().map((r) => r.center))], ["biomarker"]);

  s.fault.thoracic = faults.status(503, "Unhandled TypeError: Cannot read properties of undefined\n    at handler (worker.js:42:7)");
  await s.askPlanner("Which cohorts does the thoracic center publish?");
  await page.waitForSelector("#partner[open]");
  await page.click("#partner-allow");
  await s.plannerDone(2);
  const failed = page.locator("#planner-log .turn").last();
  const said = await failed.innerText();
  assert.doesNotMatch(said, /manifest fetch|agent-manifest|https?:\/\/|Error from|TypeError|worker\.js/);
  assert.match(await failed.locator(".turn-a").innerText(), /Thoracic Center A could not be reached\. Nothing else was sent to it\. The planner has no answer from that center\./);
  assert.equal(await failed.locator(".step-facts").count(), 0);
  await s.context.close();
});

test("phone: intake is usable on arrival, and the sample opens the dated receipt and exact protocol clause", async () => {
  const s = await visit(site, { view: "phone" });
  const { vault } = s;
  const frame = await s.page.locator("#vault").boundingBox();
  for (const selector of ["#choose", "#dropzone [data-paste]", "[data-example='TM-0412']", "[data-example='TM-0413']"]) {
    const box = await vault.locator(selector).boundingBox();
    assert.ok(box.y >= frame.y && box.y + box.height <= Math.min(frame.y + frame.height, 844), selector);
  }
  await example(vault);
  assert.equal(await vault.locator("#receipt").innerText(), "Published 2 Dec 2026 · not checked live yet");
  await vault.locator(`#cohorts [data-offer="${A}"]`).click();
  const clause = vault.locator('.finding[data-verdict="borderline"] blockquote[data-protocol-quote]');
  assert.match(await clause.innerText(), /Creatinine clearance \(Ccr\) ≥60 mL\/min/);
  const box = await clause.boundingBox();
  assert.ok(box.y >= frame.y && box.y + box.height <= Math.min(frame.y + frame.height, 844), JSON.stringify(box));
  assert.equal(await s.overflow(), 0);
  await s.context.close();
});

const EGFR_NEGATIVE = /EGFR(?: was tested)?: no alteration reported/;
async function summaryOf(vault) {
  await showFacts(vault);
  const screen = await vault.evaluate(() => ({
    ...window.vault.rendered,
    discuss: Number(document.querySelector('[data-group="discuss"] b').textContent),
    facts: [...document.querySelectorAll("#facts .fact .lab")].map((n) => n.textContent),
  }));
  assert.equal(screen.lead, `${screen.discuss} cohorts to discuss with the oncologist`);
  return screen;
}

async function pathology(vault) {
  const name = "synthetic-pathology-tm0412.pdf";
  await vault.locator("#file").setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from(SAMPLES[name], "base64") });
  await vault.waitForSelector(".intake-list");
  await confirmListed(vault);
}

test("Pathology + labs with only the EGFR exon 19 deletion left unconfirmed: no documented EGFR negative on the page or in the physician dossier", async () => {
  const s = await visit(site);
  const { vault } = s;
  await pathology(vault);
  const egfr = vault.locator('.intake-list li[data-detected="EGFR"]');
  await egfr.locator(".chip").click();
  assert.equal(await egfr.locator(".chip").getAttribute("aria-pressed"), "false");
  await vault.locator(".intake-actions .primary", { hasText: "Screen with 16 confirmed values" }).click();
  await vault.waitForFunction(() => window.vault.rendered.caseId === "imported");

  const withheld = await summaryOf(vault);
  assert.ok(withheld.facts.includes("Panel") && !withheld.facts.includes("EGFR"), withheld.facts.join(" | "));
  const panelNote = vault.locator("#facts .k-panel em");
  assert.equal(await panelNote.innerText(), "EGFR result not confirmed");
  assert.equal(await panelNote.isVisible(), true);
  assert.deepEqual([withheld.verdicts[A], withheld.verdicts[B]], ["borderline", "unknown"]);
  assert.notEqual(withheld.lead, "No cohort to discuss yet");
  await vault.locator(`#cohorts .row[data-offer="${B}"]`).click();
  const finding = await vault.locator("#finding").innerText();
  assert.match(finding, /Needs oncologist check/);
  assert.match(finding, /The report's EGFR result is not confirmed/);
  assert.doesNotMatch(await vault.locator("body").innerText(), EGFR_NEGATIVE);

  const dossier = await dossierText(s);
  assert.doesNotMatch(dossier, EGFR_NEGATIVE);
  assert.match(dossier, /The report's EGFR result is not confirmed, so EGFR exon 19 deletion or EGFR L858R not found is not a negative result/);
  assert.match(dossier, /Panel EGFR, KRAS, ALK, ROS1, MET, RET, BRAF, ERBB2 · EGFR result not confirmed/);
  const cover = dossier.slice(0, dossier.indexOf("Appendix:"));
  const ruledOut = cover.includes("Ruled out by a documented conflict") ? cover.slice(cover.indexOf("Ruled out by a documented conflict")) : "";
  assert.doesNotMatch(ruledOut, /NCT07087223|NCT07100080/);
  assert.match(cover.slice(0, cover.length - ruledOut.length), /NCT07087223[\s\S]*NCT07100080|NCT07100080[\s\S]*NCT07087223/);

  await vault.click("#edit-values");
  await egfr.locator(".chip").click();
  await vault.locator(".intake-actions .primary", { hasText: "Update screening with 17 confirmed values" }).click();
  await vault.waitForFunction(() => document.querySelector("#work-count").textContent.includes("17 confirmed values"));
  const every = await summaryOf(vault);
  assert.ok(every.facts.includes("EGFR"));
  assert.equal(await panelNote.isVisible(), false);
  const confirmed = await dossierText(s);
  assert.match(confirmed, /Panel EGFR, KRAS, ALK, ROS1, MET, RET, BRAF, ERBB2(?! ·)/);
  assert.doesNotMatch(confirmed, /result not confirmed/);
  assert.deepEqual([every.verdicts[A], every.verdicts[B]], ["borderline", "unknown"]);
  assert.equal(every.lead, "2 cohorts to discuss with the oncologist");
  assert.deepEqual(s.errors, []);
  await s.context.close();
});

for (const view of ["desktop", "phone"]) {
  test(`${view}: declining a live check keeps the changed listing out of the next step and preserves the dossier warning`, async () => {
    const s = await visit(site, { view });
    const { page, vault } = s;
    await example(vault);
    const next = () => vault.evaluate(() => window.vault.rendered.next);
    assert.equal(await next(), B);
    assert.doesNotMatch(await dossierText(s), /[Ss]uperseded/);

    await s.pick(B);
    await preview(page, B);
    await page.waitForSelector("#consent[open]");
    await page.click("#consent-deny");
    await untilRuns(page, 1);
    assert.equal(await page.locator(".offer-detail .offer-why").innerText(), "This listing has changed. Check Biomarker Center B for current slots.");
    assert.equal(await page.locator('[data-center="biomarker"] .st-open').count(), 0);
    assert.doesNotMatch(await page.locator(".offer-detail").innerText(), /biomarker-2027|Request refused/);
    await vault.waitForFunction((b) => window.vault.rendered.next !== b, B);

    const told = TOLD_B;
    assert.equal(await next(), A);
    assert.equal(await vault.locator("#next").textContent(), "Next: Vebreltinib + furmonertinib at Thoracic Center A");
    assert.equal(await vault.locator("#sum-superseded").innerText(), "3 superseded cohorts: ask the center live before acting on them");
    assert.equal(await vault.locator("#next").evaluate((b) => b.getBoundingClientRect().right <= document.querySelector("#finding").getBoundingClientRect().right + 1), true);
    if (view === "phone") await vault.click("#back");
    const rows = await vault.locator("#cohorts .row").evaluateAll((trs) => trs.map((tr) => ({ offer: tr.dataset.offer, superseded: tr.querySelector(".superseded")?.textContent ?? null, cut: Boolean(tr.querySelector(".superseded")) && tr.querySelector(".superseded").scrollWidth > tr.querySelector(".row-in").clientWidth, label: tr.innerText })));
    assert.deepEqual(rows.filter((r) => r.superseded).map((r) => [r.offer.split(":")[0], r.superseded, r.cut]), Array(3).fill(["biomarker", "Superseded cohort", false]));
    assert.match(rows.find((r) => r.offer === B).label, /superseded/i);
    assert.ok(rows.findIndex((r) => r.offer === A) < rows.findIndex((r) => r.offer === B), "the superseded cohort is listed after the current one");
    await vault.locator(`#cohorts .row[data-offer="${B}"]`).click();
    await checkChangedListing(vault, told);
    assert.equal(await s.overflow(), 0);

    const dossier = await dossierText(s);
    const cover = dossier.slice(0, dossier.indexOf("Appendix:"));
    assert.ok(cover.includes(told), cover);
    assert.ok(dossier.slice(dossier.indexOf("Appendix:")).includes(told));
    assert.ok(cover.includes("3 superseded cohorts: ask the center live before acting on them"), cover);

    if (view === "desktop") {
      await s.useKey();
      await s.askLive(["biomarker"]);
      await vault.waitForFunction(() => !document.querySelector("#cohorts .superseded"));
      assert.equal(await next(), B);
      assert.doesNotMatch(await dossierText(s), /[Ss]uperseded/);
    }
    assert.equal(ledger("biomarker"), 0);
    assert.deepEqual(s.errors, []);
    await s.context.close();
  });
}

test("phone chart: every cohort has an unclipped reason and each group count fits next to its label", async () => {
  const s = await visit(site, { view: "phone" });
  await example(s.vault);
  const { groups, rows } = await s.vault.evaluate(() => ({
    groups: [...document.querySelectorAll(".group-head")].map((head) => {
      const label = document.createRange();
      label.selectNodeContents(head.firstChild);
      const count = head.querySelector("b");
      return { count: Number(count.textContent), gap: count.getBoundingClientRect().left - label.getBoundingClientRect().right };
    }),
    rows: [...document.querySelectorAll("#cohorts .why")].map((why) => ({ reason: why.textContent, cut: why.scrollWidth > why.clientWidth || why.scrollHeight > why.clientHeight })),
  }));
  assert.deepEqual(groups.map((g) => g.count), [2, 6, 2]);
  for (const g of groups) assert.ok(g.gap >= 6, JSON.stringify(g));
  assert.equal(rows.length, 10);
  assert.ok(rows.some((r) => r.reason === "CrCl 54 < 60"));
  for (const r of rows) assert.ok(r.reason && !r.cut, JSON.stringify(r));
  assert.equal(await s.overflow(), 0);
  await s.context.close();
});

const REPORT = ["SYNTHETIC TEST DOCUMENT - NOT A REAL PATIENT", "Report date: 2027-01-08", "Age: 62", "Diagnosis: Stage IV non-small cell lung cancer, adenocarcinoma", "ECOG performance status: 1", "Creatinine clearance (Cockcroft-Gault): 72 mL/min (actual body weight)", "Specimen: tissue", "Genes tested: EGFR, KRAS, ALK, ROS1, MET, RET, BRAF, ERBB2", "MET: amplification, copy number 2.8", "Treatment: osimertinib 2025-02-11 to 2026-12-19, ended for progression", "Treatment history complete: yes"];
const FINDING = "exon 19 deletion (E746_A750del)";
const EGFR_ROWS = {
  "colon in its own column": { cells: [["EGFR:", 56], [FINDING, 216]], lead: "2 cohorts to discuss with the oncologist" },
  "no delimiter": { cells: [[`EGFR ${FINDING}`, 56]], lead: "2 cohorts to discuss with the oncologist" },
  "on a page past the page limit": { cells: [[`EGFR: ${FINDING}`, 56]], page: 13, lead: "5 cohorts to discuss with the oncologist" },
};

async function reportWith({ cells, page = 1 }) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = Array.from({ length: page }, () => pdf.addPage([612, 792]));
  REPORT.forEach((text, i) => pages[0].drawText(text, { x: 56, y: 740 - i * 26, size: 11, font }));
  for (const [text, x] of cells) pages.at(-1).drawText(text, { x, y: 430, size: 11, font });
  return Buffer.from(await pdf.save());
}

for (const [shape, row] of Object.entries(EGFR_ROWS)) {
  test(`a generated report whose EGFR exon 19 deletion is written with ${shape}: confirming every listed value never documents an EGFR negative`, async () => {
    const s = await visit(site);
    const { vault } = s;
    await importReport(s, { file: "synthetic-generated-egfr.pdf", bytes: await reportWith(row) });
    const read = await summaryOf(vault);
    assert.equal(read.lead, row.lead);
    assert.notEqual(read.verdicts[A], "conflict");
    assert.notEqual(read.verdicts[B], "conflict");
    assert.equal(read.facts.includes("EGFR"), !row.page);
    assert.doesNotMatch(await vault.locator("body").innerText(), EGFR_NEGATIVE);
    const dossier = await dossierText(s);
    assert.doesNotMatch(dossier, EGFR_NEGATIVE);
    if (row.page) {
      await vault.click("#edit-values");
      assert.match(await vault.locator("#intake-result").innerText(), /Read the first 12 of 13 pages/);
      assert.doesNotMatch(dossier, /no alteration reported/);
      assert.match(dossier, /The report's EGFR result is not confirmed/);
    }
    assert.deepEqual(s.errors, []);
    await s.context.close();
  });
}

test("Pathology + labs with EGFR, specimen and serum creatinine unconfirmed: the tissue-only EGFR study shows the result as not confirmed, never no alteration reported", async () => {
  const s = await visit(site);
  const { vault } = s;
  await pathology(vault);
  for (const value of ["EGFR exon 19 deletion", "Specimen tissue", "Serum creatinine 1.9"]) await vault.locator(".intake-list li").filter({ has: vault.locator(".v", { hasText: value }) }).locator(".chip").click();
  await vault.locator(".intake-actions .primary", { hasText: "Screen with 14 confirmed values" }).click();
  await vault.waitForFunction(() => window.vault.rendered.caseId === "imported");
  const row = vault.locator('#cohorts .row[data-offer*=":NCT03191149:"]');
  await row.click();
  assert.equal(await vault.locator("#facts .k-panel em").innerText(), "EGFR result not confirmed");
  assert.equal(await row.getAttribute("data-verdict"), "unknown");
  assert.match(await row.innerText(), /EGFR result not confirmed/);
  assert.match(await vault.locator("#finding .pill").innerText(), /Needs oncologist check/);
  const finding = await vault.locator("#finding").innerText();
  assert.match(finding, /Report\s+not confirmed/i);
  assert.match(finding, /specimen type is not on file/);
  assert.doesNotMatch(await vault.locator("body").innerText(), EGFR_NEGATIVE);
  assert.doesNotMatch(await vault.locator("#finding").innerText(), /no alteration reported/);
  assert.doesNotMatch(await dossierText(s), EGFR_NEGATIVE);
  assert.deepEqual(s.errors, []);
  await s.context.close();
});

const TOLD_B = "Superseded: this cohort is version biomarker-2027-01.1 (3 slots, first visit 20 Jan 2027). Biomarker Center B now publishes biomarker-2027-01.3, which lists this cohort with 4 slots, first visit 22 Jan 2027. Ask the center live before acting on this cohort.";

async function checkChangedListing(vault, dossierWarning) {
  const warning = await vault.locator("#finding .v-superseded").innerText();
  assert.match(warning, /Biomarker Center B/);
  assert.match(warning, dossierWarning === TOLD_B ? /4 slots, first visit 22 Jan 2027/ : /no longer lists this cohort/);
  assert.doesNotMatch(warning, /biomarker-2027/);
}

async function warned(s, told) {
  const { vault } = s;
  await vault.waitForSelector("#sum-superseded");
  assert.equal(await vault.locator("#next").textContent(), "Next: Vebreltinib + furmonertinib at Thoracic Center A");
  assert.equal(await vault.locator("#sum-superseded").innerText(), "3 superseded cohorts: ask the center live before acting on them");
  assert.equal(await vault.locator("#cohorts .superseded").count(), 3);
  assert.deepEqual((await s.card("biomarker")).actions, ["superseded", "superseded", "superseded"]);
  await vault.locator(`#cohorts .row[data-offer="${B}"]`).click();
  await checkChangedListing(vault, told);
  const dossier = await dossierText(s);
  const cover = dossier.slice(0, dossier.indexOf("Appendix:"));
  assert.ok(cover.includes(told), cover);
  assert.ok(dossier.slice(dossier.indexOf("Appendix:")).includes(told));
  assert.ok(cover.includes("3 superseded cohorts: ask the center live before acting on them"), cover);
  assert.equal(ledger("biomarker"), 0);
  assert.deepEqual(s.errors, []);
}

test("a center that refuses in its own confirmation window because it published a newer version meanwhile: the workspace and a fresh dossier warn, as for a refusal before the preview", async () => {
  const s = await visit(site);
  const { page } = s;
  await example(s.vault);
  const earlier = (await (await fetch(`${site.origins.trialmatch}/prepared.json`)).json()).centers.find((c) => c.id === "biomarker").records;
  s.fault.biomarker = (route, url) => (url.pathname === "/offers/records.json" ? route.fulfill({ json: earlier, headers: { "access-control-allow-origin": "*" } }) : route.continue());
  await s.pick(B);
  await preview(page, B);
  await page.waitForSelector("#request[open]");
  assert.equal(await s.vault.evaluate(() => window.vault.rendered.next), B);
  delete s.fault.biomarker;
  const popup = s.context.waitForEvent("page");
  await page.click("#request-go");
  const owner = await popup;
  await owner.getByRole("button", { name: "Close", exact: true }).click();
  await page.waitForSelector(".offer-detail .request-result");
  assert.match(await page.locator(".offer-detail .request-result").innerText(), /Request refused[\s\S]*This listing has changed. Check Biomarker Center B for current slots/);
  await warned(s, TOLD_B);
  await s.context.close();
});

const DROPPED = {
  "no longer lists the cohort": { fault: () => faults.records((r) => { r.trials = r.trials.filter((t) => t.nct !== "NCT07100080"); }), refusal: /no longer publishes this cohort/, told: "Superseded: this cohort is version biomarker-2027-01.1 (3 slots, first visit 20 Jan 2027). Biomarker Center B now publishes biomarker-2027-01.3, which no longer lists this cohort. Ask the center live before acting on this cohort." },
  "has withdrawn its request action": { fault: () => async (route, url) => {
    if (url.pathname !== "/agent-manifest.json") return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    delete json.actions;
    json.request_contract = { action: null, reason: "No slot requests." };
    return route.fulfill({ response, json });
  }, refusal: /takes no slot requests here/, told: TOLD_B },
};

for (const [what, { fault, refusal, told }] of Object.entries(DROPPED)) {
  test(`a newer published version that ${what}: the refusal names its own reason, and the workspace and a fresh dossier still warn that the offer is superseded`, async () => {
    const s = await visit(site);
    await example(s.vault);
    s.fault.biomarker = fault();
    await s.pick(B);
    await preview(s.page, B);
    await s.page.waitForSelector(".offer-detail .request-result");
    assert.match(await s.page.locator(".offer-detail .request-result").innerText(), refusal);
    assert.equal(await previewOpen(s.page), false);
    await warned(s, told);
    await s.context.close();
  });
}

async function reviewPaste(vault, text) {
  await vault.click("#dropzone [data-paste]");
  await vault.fill("#paste-text", text);
  await vault.click("#paste-read");
  await vault.locator(".intake-list, #paste-empty:not([hidden])").first().waitFor();
  assert.ok(await vault.locator(".intake-list").isVisible(), "report should yield reviewable values");
  await confirmListed(vault);
}

async function screenPaste(s) {
  await s.vault.click(".intake-actions .primary");
  assert.deepEqual(s.errors, []);
  assert.ok(await s.vault.locator("#work").isVisible());
  assert.deepEqual(await s.page.evaluate(() => [window.trialmatch.seam.messages, window.trialmatch.seam.bytes]), [0, 0]);
}

test("a pasted replacement with a human date screens and exports only the new chart", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  await reviewPaste(s.vault, "Age: 57\nHemoglobin: 11.6 g/dL");
  await screenPaste(s);
  await s.vault.click("#replace");
  await reviewPaste(s.vault, "Age: 73\nReport date: Jan 8, 2027\nCreatinine clearance (Cockcroft-Gault): 72 mL/min (actual body weight)");
  await screenPaste(s);
  await showFacts(s.vault);
  assert.match(await s.vault.locator("#facts").innerText(), /Age\s+73/);
  const pdf = await dossierText(s);
  assert.match(pdf, /Age 73/);
  assert.match(pdf, /Report values dated 8 Jan 2027/);
  assert.doesNotMatch(pdf, /Age 57|Hb 11\.6/);
});

test("the pasted sex, weight and specimen all reach the downloaded confirmed facts", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  await reviewPaste(s.vault, "Sex: female\nWeight: 62 kg\nSpecimen: tissue");
  await screenPaste(s);
  const facts = (await dossierText(s)).split("Confirmed facts used")[1].split(/NCT\d{8}/)[0];
  for (const match of [/female/i, /62 kg/, /tissue/i]) assert.match(facts, match);
});

test("a shorthand paste and a generated pathology note keep every reading in the vault", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const patient = await syntheticPatient();
  assert.equal(await s.vault.evaluate(() => window.vault.libs), true);
  const mark = s.seen.length;
  const note = [
    "Final diagnosis: Lung, right lower lobe, core biopsy - adenocarcinoma, consistent with non-small cell lung carcinoma, stage IV.",
    "EGFR Exon 19 deletion (p.E746_A750del) - DETECTED",
    "Labs: Hb " + patient.hemoglobin + " g/dL, ANC " + patient.anc + ", Plt " + patient.platelets + "; Cr " + patient.creatinine + " mg/dL; CrCl " + patient.crcl + " mL/min",
    "ECOG PS 1", "Prior therapy: osimertinib.",
  ].join("\n");
  for (const [text, count, clearance] of [
    ["NSCLC, EGFR exon 19 deletion, CrCl 54 mL/min, prior osimertinib", 4, "54"],
    [note, 9, patient.crcl],
  ]) {
    await reviewPaste(s.vault, text);
    assert.equal(await s.vault.locator('.intake-list [aria-pressed="true"]').count(), count);
    await screenPaste(s);
    assert.equal(await s.vault.locator("#work-count").innerText(), count + " confirmed values");
    const pdf = await dossierText(s);
    assert.match(pdf, /Diagnosis NSCLC/);
    assert.match(pdf, /EGFR exon 19 deletion/);
    assert.ok(pdf.includes("CrCl " + clearance + " mL/min"));
    assert.match(pdf, /osimertinib/);
    if (text === note) for (const value of [patient.hemoglobin, patient.creatinine, patient.anc, patient.platelets]) assert.ok(pdf.includes(value), value);
    assert.deepEqual(s.seen.slice(mark), []);
    await s.vault.click("#replace");
  }
});

for (const [gene, expected] of [
  ["EGFR: exon 19 deletion (not detected)", /EGFR was tested: no alteration reported/],
  ["egfr exon 19 deletion", /EGFR exon 19 deletion documented/],
  ["EGFR: not detected\nEGFR: exon 19 deletion", /EGFR result is not confirmed/],
]) {
  test("pasted gene evidence in the dossier for " + gene.replace("\n", " and "), async (t) => {
    const s = await visit(site);
    t.after(() => s.context.close());
    await reviewPaste(s.vault, "Specimen: tissue\nGenes tested: EGFR, KRAS\n" + gene);
    if (gene.includes("\n")) {
      assert.equal(await s.vault.locator(".ambiguous").count(), 1);
      assert.equal(await s.vault.locator('.ambiguous [aria-pressed="true"]').innerText(), "Leave unset");
    }
    await screenPaste(s);
    await s.vault.locator('.row[data-offer="' + B + '"]').click();
    const section = (await dossierText(s)).split("NCT07100080 -")[1].split(/NCT\d{8} -/)[0];
    assert.match(section, expected);
  });
}

for (const mode of [503, 429, "network"]) {
  test("mid-check relay " + mode + " restores the affected offers and opens key consent", async (t) => {
    const s = await visit(site);
    t.after(() => s.context.close());
    const { page, vault } = s;
    await example(vault);
    const offers = () => vault.locator("#cohorts .row").evaluateAll((rows) => rows.map((r) => r.dataset.offer).sort());
    const before = await offers();
    assert.ok(before.includes(B));
    await s.fundLive();
    const url = site.origins.trialmatch + "/api/public-otari/chat/completions";
    if (mode !== "network") s.expectedHttp.set(url, mode);
    await s.context.route(url, (route) => mode === "network" ? route.abort("failed") : route.fulfill({ status: mode, json: { error: mode === 503 ? "relay_unavailable" : "quota_exhausted" } }));
    await s.askLive(["biomarker"]);
    await page.waitForFunction(() => document.querySelector("#consent[open]") || !window.trialmatch.state.liveBusy);
    assert.equal(await page.locator("#consent[open] #consent-connect").isVisible(), true);
    assert.deepEqual(await offers(), before);
    assert.deepEqual(await page.locator("#consent-centers input:checked").evaluateAll((nodes) => nodes.map((n) => n.value)), ["biomarker"]);
    assert.equal(s.seen.filter((r) => r.url === url).length, 1);
    assert.deepEqual(await page.evaluate(() => [window.trialmatch.seam.messages, window.trialmatch.seam.bytes]), [0, 0]);
    assert.deepEqual(s.errors.filter((msg) => mode !== "network" || !msg.endsWith("net::ERR_FAILED")), []);
  });
}

test("first request on the older Biomarker listing opens consent for just that center, then previews only current slots", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { page } = s;
  await s.fundLive();
  const card = await openCenter(page, "biomarker");
  const offer = card.locator(`[data-offer="${B}"]`);
  assert.equal(await offer.locator(".st-open").count(), 0);
  const before = await runs(page);
  await preview(page, B);
  await page.waitForSelector("#consent[open]");
  assert.deepEqual(await page.locator("#consent-centers input:checked").evaluateAll((boxes) => boxes.map((b) => b.value)), ["biomarker"]);
  assert.equal(await card.locator(".st-open, .sl, button.request, .request-result").count(), 0);
  assert.equal(await previewOpen(page), false);
  assert.equal(s.model.calls.length, 0);
  assert.equal(ledger("biomarker"), 0);
  await page.click("#consent-allow");
  await untilRuns(page, before + 1);
  assert.equal(await offer.locator(".st-open").count(), 1);
  assert.equal((await row(page, B)).slots, "4 slots");
  assert.equal(await offer.locator("button.request:focus").count(), 1);
  assert.doesNotMatch(await card.innerText(), /Request refused|biomarker-2027/);
  await preview(page, B);
  await page.waitForSelector("#request[open]");
  assert.match(await page.locator("#request").innerText(), /First visit 22 Jan 2027/);
  assert.doesNotMatch(await page.locator("#request").innerText(), /biomarker-2027/);
  await page.locator("#request .exact summary").click();
  assert.match(await page.locator("#request-raw").innerText(), /biomarker-2027-01\.3/);
  assert.equal(ledger("biomarker"), 0);
  await send(s);
  await offer.locator(".receipt-id").waitFor();
  assert.equal(ledger("biomarker"), 1);
  const sent = s.to("biomarker").filter((r) => r.method === "POST");
  assert.equal(sent.length, 1);
  const { offer_id, offer_version, slot_id } = JSON.parse(sent[0].body);
  assert.deepEqual([offer_id, offer_version, slot_id], [B, "biomarker-2027-01.3", "cohort-b@2027-01-22"]);
  assert.deepEqual(s.errors, []);
});

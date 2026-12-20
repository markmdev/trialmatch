import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { dossierText, echoModel, faults, hold, importReport, startSite, visit } from "./harness.mjs";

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
  assert.match(await page.locator("#request-dest").innerText(), /Regional Oncology C[\s\S]*NCT06106802/);

  held.release();
  await page.waitForTimeout(500);
  assert.match(await page.locator("#request-dest").innerText(), /Regional Oncology C[\s\S]*NCT06106802/);
  assert.equal(await page.locator(`[data-offer="${C}"] .offer-pick`).getAttribute("aria-expanded"), "true");
  await page.click("#request-cancel");
  assert.match(await page.locator(`[data-offer="${C}"] .request-result`).innerText(), /NCT06106802[\s\S]*Cancelled before anything was sent/);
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
  assert.deepEqual(s.errors.filter((e) => !/Failed to load resource: the server responded with a status of 503/.test(e)), []);
  await s.context.close();
});

test("an older preview check never overwrites a newer live answer", async () => {
  const s = await visit(site);
  const { page } = s;
  await s.useKey();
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
  assert.match(shown, /Simulated receipt recorded · NCT07087223 Phase II expansion/);
  assert.match(shown, /No hospital is contacted and no clinical visit is booked/);
  assert.doesNotMatch(shown, /follow up|will contact|coordinator/i);
  assert.ok(shown.includes(receipt), shown);
  assert.match(shown, /thoracic-2027-01\.1[\s\S]*phase-ii@2027-01-21/);
  await s.context.close();
});

test("at the judging clock, a live Biomarker answer offers a first visit that is still ahead", async () => {
  const s = await visit(site, { at: JUDGING_CLOCK });
  const { page } = s;
  await s.useKey();
  await s.askLive(["biomarker"]);
  const day = (text) => Number(/first visit (\d{1,2}) Jan 2027/.exec(text)[1]);
  assert.ok(day((await row(page, B)).visit) >= 19, (await row(page, B)).visit);
  if ((await page.locator(`[data-offer="${B}"] .offer-pick`).getAttribute("aria-expanded")) !== "true") await s.pick(B);
  await preview(page, B);
  await page.waitForSelector("#request[open]");
  const dialog = await page.locator("#request").innerText();
  assert.ok(day(dialog) >= 19, dialog);
  assert.match(dialog, /biomarker-2027-01\.3/);
  await page.click("#request-cancel");
  await s.context.close();
});

test("a first visit that has passed takes no request on the card, and the center's own window refuses it", async () => {
  const late = await visit(site, { at: "2027-01-23T09:00:00Z" });
  assert.deepEqual((await late.card("thoracic")).actions, ["visit-passed", "requestable", "visit-passed"]);
  await late.pick(A);
  assert.equal(await late.page.locator("button.request").count(), 0);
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
  assert.match(await owner.locator("main").innerText(), /first visit[\s\S]*2027-01-21[\s\S]*passed[\s\S]*Nothing was recorded/i);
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
  await s.askLive(["biomarker"]);
  assert.match(await s.vault.locator("#receipt").innerText(), /^Live · 1 of 3 centers answered · \d{2}:\d{2}$/);
  const liveDossier = await dossierText(s);
  assert.match(liveDossier, /Live · 1 of 3 centers answered/);
  assert.match(liveDossier, /NCT07100080/);

  await s.askLive(["biomarker"]);
  const repeated = await page.locator("#live-banner").innerText();
  assert.doesNotMatch(repeated, /No change from the prepared receipt/);
  assert.match(repeated, /No change since the last live answer/);
  assert.equal((await row(page, B)).slots, "4 slots");

  s.fault.biomarker = faults.status(503, "down for maintenance");
  await s.askLive(["biomarker"]);
  assert.match(await page.locator("#live-banner").innerText(), /0 of 1 centers answered live/);
  await s.vault.waitForFunction(() => !/Live/.test(document.getElementById("receipt").textContent), null, { timeout: 5000 });
  assert.equal(await s.vault.locator("#receipt").innerText(), "Prepared receipt · published 2 Dec 2026 · no live answer");
  assert.equal(await s.vault.locator('#ledger tbody tr[data-offer^="biomarker:"]').count(), 0);
  assert.equal(await s.vault.locator("#ledger tbody tr").count(), 7);
  const dossier = await dossierText(s);
  assert.match(dossier, /Prepared receipt · published 2 Dec 2026 · no live answer/);
  assert.doesNotMatch(dossier, /Live · |centers answered|Biomarker Center B|NCT07100080|NCT03191149|NCT06248606/);
  assert.match(dossier, /NCT07087223/);
  await s.context.close();
});

test("a refusal for an earlier version disappears once the center is refreshed, and the refreshed offer can be previewed", async () => {
  const s = await visit(site);
  const { page } = s;
  await s.useKey();
  await s.pick(B);
  await preview(page, B);
  await page.waitForSelector(".offer-detail .request-result");
  assert.match(await page.locator(".offer-detail .request-result").innerText(), /Request refused[\s\S]*version biomarker-2027-01\.1/);

  const before = await runs(page);
  await page.locator(".offer-detail .btn", { hasText: "Ask Biomarker Center B live" }).click();
  await page.waitForSelector("#consent[open]");
  await page.click("#consent-allow");
  await untilRuns(page, before + 1);
  if ((await page.locator(`[data-offer="${B}"] .offer-pick`).getAttribute("aria-expanded")) !== "true") await s.pick(B);
  assert.equal(await page.locator(`[data-offer="${B}"] button.request`).count(), 1);
  assert.equal(await page.locator(`[data-offer="${B}"] .request-result`).count(), 0);
  assert.doesNotMatch(await page.locator(`[data-offer="${B}"]`).innerText(), /Request refused|must be refreshed|Ask the center live to refresh/);
  await preview(page, B);
  await page.waitForSelector("#request[open]");
  assert.match(await page.locator("#request").innerText(), /biomarker-2027-01\.3/);
  await page.click("#request-cancel");
  await s.context.close();
});

test("Retry waits, visibly, while another center is still being asked, and works as soon as the ask ends", async () => {
  const s = await visit(site);
  const { page } = s;
  await s.useKey();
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
  assert.match(await page.locator('[data-center="biomarker"] .slip-retry').innerText(), /Retry is ready as soon as the current ask finishes/);

  delete s.fault.biomarker;
  await untilRuns(page, 1);
  assert.equal(await retry.isEnabled(), true);
  assert.match(await page.locator('[data-center="biomarker"] .slip-retry').innerText(), /Sends the same public request/);
  await retry.click();
  await untilRuns(page, 2);
  assert.equal((await s.card("biomarker")).state, "live");
  assert.equal((await s.card("thoracic")).state, "live");
  await s.context.close();
});

test("a center agent that lists one cohort twice shows it once, with one preview, and says the repeat was dropped", async () => {
  const model = echoModel({ proposal: (p) => ({ ...p, offers: [...p.offers, p.offers[0]] }) });
  const s = await visit(site, { model });
  const { page } = s;
  await s.useKey();
  await s.askLive(["thoracic"]);
  const card = await s.card("thoracic");
  assert.equal(card.offers, 3);
  assert.equal(card.said, "Answered in part");
  assert.match(card.reason, /NCT07087223 phase-ii is listed more than once; the repeat was ignored/);
  if ((await page.locator(`[data-offer="${A}"] .offer-pick`).first().getAttribute("aria-expanded")) !== "true") await page.locator(`[data-offer="${A}"] .offer-pick`).first().click();
  assert.equal(await page.locator(".offer-detail").count(), 1);
  assert.equal(await page.locator("button.request").count(), 1);
  await s.vault.waitForFunction(() => document.querySelectorAll("#ledger tbody tr").length === 10, null, { timeout: 5000 });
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

test("phone first screen: the prepared receipt keeps its year on one line and the source clause ends above the fold", async () => {
  const s = await visit(site, { view: "phone" });
  const receipt = s.vault.locator("#receipt");
  assert.equal(await receipt.innerText(), "Prepared receipt · published 2 Dec 2026 · no agent called");
  const lines = await receipt.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
  });
  assert.equal(lines, 1);
  const frame = await (await s.page.$("#vault")).boundingBox();
  const bottom = await s.vault.evaluate(() => document.querySelector('.finding[data-verdict="borderline"] blockquote[data-protocol-quote]').getBoundingClientRect().bottom);
  assert.ok(frame.y + bottom <= 844, `source clause ends at ${frame.y + bottom}`);
  assert.equal(await s.overflow(), 0);
  await s.context.close();
});

const EGFR_NEGATIVE = /EGFR(?: was tested)?: no alteration reported/;
const summaryOf = (vault) => vault.evaluate(() => ({ ...window.vault.rendered, lead: document.querySelector("#sum-lead").firstChild.textContent, counts: [...document.querySelectorAll("#counts li")].map((n) => n.textContent), facts: [...document.querySelectorAll("#facts .fact .lab")].map((n) => n.textContent) }));

test("Pathology + labs with only the EGFR exon 19 deletion left unconfirmed: no documented EGFR negative on the page or in the physician dossier", async () => {
  const s = await visit(site);
  const { vault } = s;
  await vault.evaluate(() => window.vault.libs);
  await vault.locator('[data-sample="synthetic-pathology-tm0412.pdf"]').click();
  await vault.waitForSelector(".intake-list");
  await vault.click(".intake-actions .quiet");
  const egfr = vault.locator(".intake-list li", { hasText: "EGFR exon 19 deletion" });
  await egfr.locator("button").click();
  assert.equal(await egfr.locator("button").getAttribute("aria-pressed"), "false");
  await vault.locator(".intake-actions .primary", { hasText: "Screen with 16 confirmed values" }).click();
  await vault.waitForFunction(() => window.vault.rendered.caseId === "imported");

  const withheld = await summaryOf(vault);
  assert.ok(withheld.facts.includes("Panel") && !withheld.facts.includes("EGFR"), withheld.facts.join(" | "));
  const panelNote = vault.locator("#facts .k-panel em");
  assert.equal(await panelNote.innerText(), "EGFR result not confirmed");
  assert.equal(await panelNote.isVisible(), true);
  assert.deepEqual([withheld.verdicts[A], withheld.verdicts[B]], ["borderline", "unknown"]);
  assert.notEqual(withheld.lead, "No cohort to discuss yet");
  await vault.locator(`#ledger tr[data-offer="${B}"]`).click();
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

  await egfr.locator("button").click();
  await vault.locator(".intake-actions .primary", { hasText: "Update screening with 17 confirmed values" }).click();
  await vault.waitForFunction(() => document.querySelector("#case-summary").textContent.includes("17 confirmed values"));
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
  test(`${view}: an offer the center refused as superseded stops being the workspace's next step and is marked in a fresh dossier`, async () => {
    const s = await visit(site, { view });
    const { page, vault } = s;
    const next = () => vault.locator("#next").textContent();
    assert.equal(await next(), "Next: NCT07100080 Cohort B at Biomarker Center B");
    assert.doesNotMatch(await dossierText(s), /[Ss]uperseded/);

    await s.pick(B);
    await preview(page, B);
    await page.waitForSelector(".offer-detail .request-result");
    assert.match(await page.locator(".offer-detail .request-result").innerText(), /This offer is version biomarker-2027-01\.1; Biomarker Center B now publishes biomarker-2027-01\.3/);
    await vault.waitForFunction((b) => window.vault.rendered.next !== b, B);

    const told = "Superseded: this offer is version biomarker-2027-01.1 (3 slots, first visit 2027-01-20). Biomarker Center B now publishes biomarker-2027-01.3, which lists this cohort with 4 slots, first visit 2027-01-22. Ask the center live before acting on this offer.";
    assert.equal(await next(), "Next: NCT07087223 Phase II expansion at Thoracic Center A");
    assert.equal(await vault.locator("#sum-superseded").innerText(), "3 superseded offers: ask the center live before acting on them");
    assert.equal(await vault.locator("#next").evaluate((b) => b.getBoundingClientRect().right <= document.querySelector("#summary").getBoundingClientRect().right + 1), true);
    const rows = await vault.locator("#ledger tbody tr").evaluateAll((trs) => trs.map((tr) => ({ offer: tr.dataset.offer, superseded: tr.querySelector(".superseded")?.textContent ?? null, cut: Boolean(tr.querySelector(".superseded")) && tr.querySelector(".superseded").scrollWidth > tr.querySelector("td.study").clientWidth, label: tr.getAttribute("aria-label") })));
    assert.deepEqual(rows.filter((r) => r.superseded).map((r) => [r.offer.split(":")[0], r.superseded, r.cut]), Array(3).fill(["biomarker", "Superseded offer", false]));
    assert.match(rows.find((r) => r.offer === B).label, /superseded/);
    assert.ok(rows.findIndex((r) => r.offer === A) < rows.findIndex((r) => r.offer === B), "the superseded cohort is listed after the current one");
    await vault.locator(`#ledger tr[data-offer="${B}"]`).click();
    assert.equal(await vault.locator("#finding .v-superseded").innerText(), told);
    assert.equal(await s.overflow(), 0);

    const dossier = await dossierText(s);
    const cover = dossier.slice(0, dossier.indexOf("Appendix:"));
    assert.ok(cover.includes(told), cover);
    assert.ok(dossier.slice(dossier.indexOf("Appendix:")).includes(told));
    assert.ok(cover.includes("3 superseded offers: ask the center live before acting on them"), cover);

    if (view === "desktop") {
      await s.useKey();
      await s.askLive(["biomarker"]);
      await vault.waitForFunction(() => !document.querySelector("#ledger .superseded"));
      assert.equal(await next(), "Next: NCT07100080 Cohort B at Biomarker Center B");
      assert.doesNotMatch(await dossierText(s), /[Ss]uperseded/);
    }
    assert.equal(ledger("biomarker"), 0);
    assert.deepEqual(s.errors, []);
    await s.context.close();
  });
}

test("phone ledger: every screening result label ends before its row's not-checked count and is never cut", async () => {
  const s = await visit(site, { view: "phone" });
  const rows = await s.vault.locator("#ledger tbody tr").evaluateAll((trs) => trs.map((tr) => {
    const cell = tr.querySelector("td.w-verdict");
    const words = document.createRange();
    words.selectNodeContents(tr.querySelector(".verdict"));
    const right = Math.max(...[...words.getClientRects()].map((r) => r.right));
    const count = tr.querySelector("td.w-u");
    const left = count.getBoundingClientRect().left + parseFloat(getComputedStyle(count).paddingLeft);
    return { label: tr.querySelector(".verdict").textContent, gap: Math.round(left - right), cut: cell.scrollWidth > cell.clientWidth };
  }));
  assert.ok(rows.some((r) => r.label === "Borderline lab — re-test could clear"));
  for (const r of rows) assert.ok(r.gap >= 6 && !r.cut, `${r.label}: ${r.gap} px before the count${r.cut ? ", cut" : ""}`);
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
  await vault.evaluate(() => window.vault.libs);
  await vault.locator('[data-sample="synthetic-pathology-tm0412.pdf"]').click();
  await vault.waitForSelector(".intake-list");
  await vault.click(".intake-actions .quiet");
  for (const value of ["EGFR exon 19 deletion", "Specimen tissue", "Serum creatinine 1.9"]) await vault.locator(".intake-list li", { hasText: value }).locator("button").click();
  await vault.locator(".intake-actions .primary", { hasText: "Screen with 14 confirmed values" }).click();
  await vault.waitForFunction(() => window.vault.rendered.caseId === "imported");
  const row = vault.locator("#ledger tbody tr", { hasText: "NCT03191149" });
  await row.click();
  assert.equal(await vault.locator("#facts .k-panel em").innerText(), "EGFR result not confirmed");
  assert.match(await row.innerText(), /Needs oncologist check[\s\S]*EGFR: not confirmed/);
  const finding = await vault.locator("#finding").innerText();
  assert.match(finding, /REPORT\s+not confirmed/);
  assert.match(finding, /specimen type is not on file/);
  assert.doesNotMatch(await vault.locator("body").innerText(), EGFR_NEGATIVE);
  assert.doesNotMatch(await vault.locator("#finding").innerText(), /no alteration reported/);
  assert.doesNotMatch(await dossierText(s), EGFR_NEGATIVE);
  assert.deepEqual(s.errors, []);
  await s.context.close();
});

const TOLD_B = "Superseded: this offer is version biomarker-2027-01.1 (3 slots, first visit 2027-01-20). Biomarker Center B now publishes biomarker-2027-01.3, which lists this cohort with 4 slots, first visit 2027-01-22. Ask the center live before acting on this offer.";

async function warned(s, told) {
  const { vault } = s;
  await vault.waitForSelector("#sum-superseded");
  assert.equal(await vault.locator("#next").textContent(), "Next: NCT07087223 Phase II expansion at Thoracic Center A");
  assert.equal(await vault.locator("#sum-superseded").innerText(), "3 superseded offers: ask the center live before acting on them");
  assert.equal(await vault.locator("#ledger .superseded").count(), 3);
  assert.deepEqual((await s.card("biomarker")).actions, ["superseded", "superseded", "superseded"]);
  await vault.locator(`#ledger tr[data-offer="${B}"]`).click();
  assert.equal(await vault.locator("#finding .v-superseded").innerText(), told);
  const dossier = await dossierText(s);
  const cover = dossier.slice(0, dossier.indexOf("Appendix:"));
  assert.ok(cover.includes(told), cover);
  assert.ok(dossier.slice(dossier.indexOf("Appendix:")).includes(told));
  assert.ok(cover.includes("3 superseded offers: ask the center live before acting on them"), cover);
  assert.equal(ledger("biomarker"), 0);
  assert.deepEqual(s.errors, []);
}

test("a center that refuses in its own confirmation window because it published a newer version meanwhile: the workspace and a fresh dossier warn, as for a refusal before the preview", async () => {
  const s = await visit(site);
  const { page } = s;
  const earlier = (await (await fetch(`${site.origins.trialmatch}/prepared.json`)).json()).centers.find((c) => c.id === "biomarker").records;
  s.fault.biomarker = (route, url) => (url.pathname === "/offers/records.json" ? route.fulfill({ json: earlier, headers: { "access-control-allow-origin": "*" } }) : route.continue());
  await s.pick(B);
  await preview(page, B);
  await page.waitForSelector("#request[open]");
  assert.equal(await s.vault.locator("#next").textContent(), "Next: NCT07100080 Cohort B at Biomarker Center B");
  delete s.fault.biomarker;
  const popup = s.context.waitForEvent("page");
  await page.click("#request-go");
  const owner = await popup;
  await owner.getByRole("button", { name: "Close", exact: true }).click();
  await page.waitForSelector(".offer-detail .request-result");
  assert.match(await page.locator(".offer-detail .request-result").innerText(), /Request refused[\s\S]*the site now publishes biomarker-2027-01\.3/);
  await warned(s, TOLD_B);
  await s.context.close();
});

const DROPPED = {
  "no longer lists the cohort": { fault: () => faults.records((r) => { r.trials = r.trials.filter((t) => t.nct !== "NCT07100080"); }), refusal: /no longer publishes this cohort/, told: "Superseded: this offer is version biomarker-2027-01.1 (3 slots, first visit 2027-01-20). Biomarker Center B now publishes biomarker-2027-01.3, which no longer lists this cohort. Ask the center live before acting on this offer." },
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

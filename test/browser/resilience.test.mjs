import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { RAW_ERROR, faults, startSite, visit, yearless } from "./harness.mjs";

let site;
before(async () => { site = await startSite(); });
after(async () => { await site.close(); });

const THORACIC = "thoracic:NCT07087223:phase-ii";
const THORACIC_2 = "thoracic:NCT06908304:randomized";
const BIOMARKER = "biomarker:NCT07100080:cohort-b";
const REGIONAL = "regional:NCT06106802:main";
const previews = (page) => page.locator("button.request").count();
const posts = (session) => session.seen.filter((r) => r.center && r.method === "POST");

for (const view of ["desktop", "phone"]) {
  test(`${view}: every date carries its year, and one request preview opens only for the selected offer`, async () => {
    const s = await visit(site, { view });
    const { page } = s;
    assert.equal(await previews(page), 0);
    assert.deepEqual(await page.locator("[data-agent-check]").evaluateAll((nodes) => nodes.map((n) => [n.dataset.agentCheck, n.checkVisibility()])), [["key", true], ["key-save", true], ["input", true], ["send", true]]);
    assert.match(await s.shown(), /One operator\. TrialMatch runs every Test center below\./);
    assert.equal(await page.locator(".slip-head .tag").evaluateAll((tags) => tags.filter((t) => t.textContent === "Test center").length), 3);
    assert.equal(await page.locator("#added-note").isHidden(), true);
    assert.equal(await page.locator("#bytes-sent").textContent(), "0");

    const visits = await page.locator(".offer .visit").allTextContents();
    assert.equal(visits.filter(Boolean).length, 8);
    for (const text of visits.filter(Boolean)) assert.match(text, /^first visit \d{1,2} [A-Z][a-z]+ 2027$/);
    assert.match(await s.vault.locator("#receipt").innerText(), /Prepared receipt · published 2 Dec 2026 · no agent called/);

    await page.locator(".fold summary", { hasText: "ClinicalTrials.gov registry" }).click();
    const updated = await page.locator("#registry tbody td:nth-child(3)").allTextContents();
    assert.equal(updated.length, 9);
    for (const text of updated) assert.match(text, /^\d{1,2} [A-Z][a-z]+ \d{4}$/);

    await s.pick(THORACIC);
    assert.equal(await previews(page), 1);
    assert.equal(await page.locator(`[data-offer="${THORACIC}"] .offer-pick`).getAttribute("aria-expanded"), "true");
    assert.match(await page.locator(".offer-detail").innerText(), /valid until 31 Jan 2027/);
    await s.pick(THORACIC_2);
    assert.equal(await previews(page), 1);
    assert.equal(await page.locator(".offer-detail").count(), 1);
    assert.equal(await page.locator(`[data-offer="${THORACIC}"] .offer-pick`).getAttribute("aria-expanded"), "false");

    await page.locator("button.request").click();
    await page.waitForSelector("#request[open]");
    const dialog = await page.locator("#request").innerText();
    assert.match(dialog, /first visit 26 Jan 2027/);
    assert.match(dialog, /valid until 31 Jan 2027/);
    assert.match(dialog, /test center operated by TrialMatch[\s\S]*No hospital receives this request and no clinical visit is booked/);
    assert.deepEqual(yearless(`${await s.shown()}\n${dialog}\n${await s.vault.locator("#receipt").innerText()}`), []);
    await page.click("#request-cancel");
    assert.match(await page.locator(".offer-detail .request-result").innerText(), /Cancelled before anything was sent/);

    await s.pick("regional:NCT06109558:cohort-a");
    assert.equal(await previews(page), 0);
    assert.match(await page.locator(".offer-detail").innerText(), /paused at this site, so it takes no slot request/);

    assert.equal(posts(s).length, 0);
    assert.equal(await s.overflow(), 0);
    assert.deepEqual(s.errors, []);
    await s.context.close();
  });
}

test("a late center is named, the healthy centers stay usable, and one click on Retry asks only that center", async () => {
  const s = await visit(site);
  const { page } = s;
  await s.useKey();
  s.fault.thoracic = faults.late(9500);
  await s.askLive();

  const thoracic = await s.card("thoracic");
  assert.equal(thoracic.state, "unavailable");
  assert.equal(thoracic.said, "Unavailable");
  assert.equal(thoracic.reason, "Thoracic Center A did not answer within 8 seconds. Its offers are withheld until it answers. The other centers are unaffected.");
  assert.equal(thoracic.offers, 0);
  assert.equal(thoracic.retry, "Retry Thoracic Center A");
  for (const id of ["biomarker", "regional"]) assert.equal((await s.card(id)).state, "live", id);
  assert.match(await page.locator("#live-banner").innerText(), /2 of 3 centers answered live[\s\S]*Thoracic Center A unavailable/);
  assert.doesNotMatch(await s.shown(), RAW_ERROR);

  assert.equal(await page.locator(`[data-offer="${BIOMARKER}"] .offer-pick`).getAttribute("aria-expanded"), "true");
  assert.match(await page.locator(".offer-detail .live-update").innerText(), /Updated live from center agent[\s\S]*3 → 4 slots · first visit 20 Jan 2027 → 22 Jan 2027[\s\S]*checked against biomarker-2027-01\.3/i);
  assert.equal(await previews(page), 1);
  await page.locator("button.request").click();
  await page.waitForSelector("#request[open]");
  await page.click("#request-cancel");

  delete s.fault.thoracic;
  const mark = s.seen.length;
  const runs = await page.evaluate(() => window.trialmatch.log.runs.length);
  await page.locator('[data-center="thoracic"] .retry').click();
  await page.waitForFunction((n) => window.trialmatch.log.runs.length > n, runs, { timeout: 45_000 });
  assert.equal(await page.locator("#consent").evaluate((d) => d.open), false);
  const recovered = await s.card("thoracic");
  assert.deepEqual([recovered.state, recovered.said, recovered.offers, recovered.retry], ["live", "Answered", 3, null]);
  const during = s.seen.slice(mark).filter((r) => r.center);
  assert.ok(during.length > 0);
  assert.deepEqual([...new Set(during.map((r) => r.center))], ["thoracic"]);
  assert.match(await page.locator("#live-banner").innerText(), /3 of 3 centers answered live/);
  assert.doesNotMatch(await page.locator("#live-banner").innerText(), /New cohort|Updated live Thoracic/);
  assert.equal(await page.locator('[data-center="thoracic"] .offer.updated').count(), 0);
  assert.deepEqual(yearless(await s.shown()), []);
  assert.equal(await page.locator("#bytes-sent").textContent(), "0");
  assert.equal(posts(s).length, 0);
  await s.context.close();
});

test("a center that is down, and one that answers with a stack trace, show plain reasons and leave the third usable", async () => {
  const s = await visit(site);
  const { page } = s;
  await s.useKey();
  s.fault.biomarker = faults.down();
  s.fault.regional = faults.status(503, "Unhandled TypeError: Cannot read properties of undefined (reading 'records')\n    at handler (worker.js:42:7)");
  await s.askLive();

  assert.equal((await s.card("biomarker")).reason, "Biomarker Center B could not be reached. Its offers are withheld until it answers. The other centers are unaffected.");
  assert.equal((await s.card("regional")).reason, "Regional Oncology C answered with HTTP 503. Its offers are withheld until it answers. The other centers are unaffected.");
  const thoracic = await s.card("thoracic");
  assert.deepEqual([thoracic.state, thoracic.offers], ["live", 3]);
  const shown = await s.shown();
  assert.doesNotMatch(shown, RAW_ERROR);
  assert.doesNotMatch(shown, /worker\.js|handler/);
  assert.equal(await page.locator(".retry").count(), 2);
  await s.pick(THORACIC);
  assert.equal(await previews(page), 1);

  s.fault.regional = faults.garbage("<html><body>Bad gateway</body></html>");
  const runs = await page.evaluate(() => window.trialmatch.log.runs.length);
  await page.locator('[data-center="regional"] .retry').click();
  await page.waitForFunction((n) => window.trialmatch.log.runs.length > n, runs, { timeout: 45_000 });
  assert.equal((await s.card("regional")).reason, "Regional Oncology C published a file TrialMatch could not read. Its offers are withheld until it answers. The other centers are unaffected.");
  assert.doesNotMatch(await s.shown(), RAW_ERROR);
  assert.equal(posts(s).length, 0);
  await s.context.close();
});

test("a center that now publishes a newer version: the earlier offer is refused before any preview and stops being requestable", async () => {
  const s = await visit(site);
  const { page } = s;
  s.fault.thoracic = faults.records((r) => { r.records_version = "thoracic-2027-01.2"; });

  await s.pick(THORACIC);
  await page.locator("button.request").click();
  await page.waitForSelector(".offer-detail .request-result");
  assert.match(await page.locator(".offer-detail .request-result").innerText(), /Request refused[\s\S]*This offer is version thoracic-2027-01\.1; Thoracic Center A now publishes thoracic-2027-01\.2\. Ask the center live to refresh; nothing was sent\./);
  assert.equal(await page.locator("#request").evaluate((d) => d.open), false);
  assert.equal(await previews(page), 0);
  assert.deepEqual((await s.card("thoracic")).actions, ["superseded", "superseded", "superseded"]);
  await s.pick(THORACIC_2);
  assert.equal(await previews(page), 0);
  assert.equal(await page.locator(".offer-detail .btn").textContent(), "Ask Thoracic Center A live");

  await s.pick(BIOMARKER);
  await page.locator("button.request").click();
  await page.waitForSelector(".offer-detail .request-result");
  assert.match(await page.locator(".offer-detail .request-result").innerText(), /version biomarker-2027-01\.1; Biomarker Center B now publishes biomarker-2027-01\.3/);
  assert.equal(await previews(page), 0);

  await s.pick(REGIONAL);
  assert.equal(await previews(page), 1);
  assert.equal((await s.card("regional")).actions.filter((a) => a === "requestable").length, 2);
  assert.equal(posts(s).length, 0);
  assert.doesNotMatch(await s.shown(), RAW_ERROR);
  assert.deepEqual(s.errors, []);
  await s.context.close();
});

test("a center whose live records have expired: the request is refused, the center turns historical, and no slot stays requestable", async () => {
  const s = await visit(site);
  const { page } = s;
  s.fault.regional = faults.records((r) => { r.valid_until = "2027-01-05"; });

  await s.pick(REGIONAL);
  await page.locator("button.request").click();
  await page.waitForSelector(".offer-detail .request-result");
  assert.match(await page.locator(".offer-detail .request-result").innerText(), /Request refused[\s\S]*Regional Oncology C's records expired on 5 Jan 2027\. This offer is historical; nothing was sent\./);
  assert.equal(await page.locator("#request").evaluate((d) => d.open), false);
  const regional = await s.card("regional");
  assert.equal(regional.said, "Historical");
  assert.deepEqual(regional.actions, ["expired", "expired", "expired", "expired"]);
  assert.equal(await previews(page), 0);
  await s.pick("regional:NCT04780568:main");
  assert.equal(await previews(page), 0);
  assert.match(await page.locator(".offer-detail").innerText(), /records expired on 5 Jan 2027\. Shown for reference; slot requests are off\./);
  await s.vault.waitForFunction(() => window.vault.rendered.verdicts && document.body.innerText.includes("Historical"));

  await s.pick(THORACIC);
  assert.equal(await previews(page), 1);
  assert.equal(posts(s).length, 0);
  assert.deepEqual(yearless(await s.shown()), []);
  await s.context.close();
});

test("after every center's records expire on the visitor's clock, no offer can be requested at all", async () => {
  const s = await visit(site, { at: "2027-02-01T09:00:00Z" });
  const { page } = s;
  for (const id of ["thoracic", "biomarker", "regional"]) {
    const card = await s.card(id);
    assert.equal(card.said, "Historical", id);
    assert.ok(card.actions.every((a) => a === "expired"), id);
  }
  for (const offer of [THORACIC, BIOMARKER, REGIONAL]) {
    await s.pick(offer);
    assert.equal(await previews(page), 0, offer);
  }
  assert.match(await page.locator(".offer-detail").innerText(), /expired on 31 Jan 2027/);
  assert.equal(s.partnerRequests().length, 0);
  await s.context.close();
});

test("a center that is late when a slot request is previewed: nothing opens, the offer says why, and Try again recovers", async () => {
  const s = await visit(site);
  const { page } = s;
  s.fault.thoracic = faults.late(9500);
  await s.pick(THORACIC);
  await page.locator("button.request").click();
  assert.equal(await page.locator("button.request").textContent(), "Checking the offer is current…");
  await page.waitForSelector(".offer-detail .request-result", { timeout: 20_000 });
  assert.match(await page.locator(".offer-detail .request-result").innerText(), /Offer not confirmed[\s\S]*Thoracic Center A did not answer within 8 seconds\. The offer could not be confirmed current, so no preview was opened and nothing was sent\./);
  assert.equal(await page.locator("#request").evaluate((d) => d.open), false);
  assert.equal(await page.locator("button.request").textContent(), "Try again");
  assert.doesNotMatch(await s.shown(), RAW_ERROR);

  delete s.fault.thoracic;
  await page.locator("button.request").click();
  await page.waitForSelector("#request[open]");
  assert.match(await page.locator("#request").innerText(), /Offer version thoracic-2027-01\.1 matches what Thoracic Center A publishes now/);
  await page.click("#request-cancel");
  assert.equal(posts(s).length, 0);
  await s.context.close();
});

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { CENTERS, RAW_ERROR, example, faults, openCenter, openPlanner, startSite, visit, yearless } from "./harness.mjs";

let site;
before(async () => { site = await startSite(); });
after(async () => { await site.close(); });

const THORACIC = "thoracic:NCT07087223:phase-ii";
const THORACIC_2 = "thoracic:NCT06908304:randomized";
const BIOMARKER = "biomarker:NCT07100080:cohort-b";
const REGIONAL = "regional:NCT06106802:main";
const preview = (page) => page.locator(".offer.selected button.request");
const previews = (page) => preview(page).count();
const posts = (session) => session.seen.filter((r) => r.center && r.method === "POST");

for (const view of ["desktop", "phone"]) {
  test(`${view}: every date carries its year, and one request preview opens only for the selected offer`, async () => {
    const s = await visit(site, { view });
    const { page } = s;
    assert.equal(await page.locator("button.request").count(), 0);
    assert.equal(await page.locator("[data-agent-check]:visible").count(), 0);
    await openPlanner(page);
    assert.deepEqual(await page.locator("[data-agent-check]").evaluateAll((nodes) => nodes.map((n) => [n.dataset.agentCheck, n.checkVisibility()])), [["key", true], ["key-save", true], ["input", true], ["send", true]]);
    const provenance = await s.context.newPage();
    await provenance.goto(new URL(await page.locator('a[href$="#provenance"]').getAttribute("href"), page.url()).href);
    const disclosure = await provenance.locator("#provenance").innerText();
    assert.match(disclosure, /One operator\. TrialMatch runs every Test center\./);
    assert.match(disclosure, /Simulated\. Open slots, first-visit dates, stipends and site memos/);
    await provenance.close();
    assert.deepEqual(await page.locator(".slip-head .slip-kind").allTextContents(), ["Test center", "Test center", "Test center"]);
    assert.equal(await page.locator(".slip-head[aria-expanded=false]").count(), 3);
    for (const id of CENTERS) await openCenter(page, id);
    const actions = await page.locator(".offer").evaluateAll((rows) => rows.map((row) => [row.dataset.action, row.querySelectorAll("button.request").length]));
    assert.equal(actions.length, 10);
    for (const [action, count] of actions) assert.equal(count, action === "requestable" ? 1 : 0);
    await example(s.vault);
    assert.equal(await page.locator("#added-note").isHidden(), true);
    assert.equal(await page.locator("#bytes-sent").textContent(), "0");

    const visits = await page.locator(".offer .visit").allTextContents();
    assert.equal(visits.filter(Boolean).length, 8);
    for (const text of visits.filter(Boolean)) assert.match(text, /^First visit \d{1,2} [A-Z][a-z]+ 2027$/);
    assert.match(await s.vault.locator("#receipt").innerText(), /^Published 2 Dec 2026 · not checked live yet$/);

    await page.locator(".fold summary", { hasText: "ClinicalTrials.gov registry" }).click();
    const updated = await page.locator("#registry tbody td:nth-child(3)").allTextContents();
    assert.equal(updated.length, 9);
    for (const text of updated) assert.match(text, /^\d{1,2} [A-Z][a-z]+ \d{4}$/);

    await s.pick(THORACIC);
    assert.equal(await previews(page), 1);
    assert.equal(await page.locator(`[data-offer="${THORACIC}"] .offer-pick`).getAttribute("aria-expanded"), "true");
    assert.match(await page.locator(".offer-detail").innerText(), /valid until 31 Jan 2027/i);
    await s.pick(THORACIC_2);
    assert.equal(await previews(page), 1);
    assert.equal(await page.locator(".offer-detail").count(), 1);
    assert.equal(await page.locator(".offer.selected").count(), 1);
    assert.equal(await page.locator(`[data-offer="${THORACIC}"] .offer-pick`).getAttribute("aria-expanded"), "false");

    await preview(page).click();
    await page.waitForSelector("#request[open]");
    const dialog = await page.locator("#request").innerText();
    assert.match(dialog, /First visit 26 Jan 2027/);
    await page.locator("#request .exact summary").click();
    const fields = await page.locator("#request-raw tr").evaluateAll((rows) => rows.map((row) => [...row.cells].map((cell) => cell.textContent)));
    assert.deepEqual(fields.map(([field]) => field), ["offer_id", "offer_version", "slot_id", "request_nonce"]);
    assert.deepEqual(fields.slice(0, 3).map(([, value]) => value), [THORACIC_2, "thoracic-2027-01.1", "randomized@2027-01-26"]);
    assert.match(fields[3][1], /^[0-9a-f-]{36}$/);
    assert.match(dialog, /valid until 31 Jan 2027/i);
    assert.match(dialog, /test center run by TrialMatch[\s\S]*No hospital receives this request and no clinical visit is booked/);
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
  assert.equal(thoracic.reason, "Thoracic Center A did not answer within 8 seconds. Its cohorts are withheld until it answers. The other centers are unaffected.");
  assert.equal(thoracic.offers, 0);
  assert.equal(thoracic.retry, "Retry Thoracic Center A");
  for (const id of ["biomarker", "regional"]) assert.equal((await s.card(id)).state, "live", id);
  assert.match(await page.locator("#live-banner").innerText(), /2 of 3 centers answered live[\s\S]*Thoracic Center A unavailable/);
  assert.doesNotMatch(await s.shown(), RAW_ERROR);

  await s.pick(BIOMARKER);
  assert.equal(await page.locator(`[data-offer="${BIOMARKER}"] .offer-pick`).getAttribute("aria-expanded"), "true");
  assert.match(await page.locator(".offer-detail .live-update").innerText(), /Updated live from center agent[\s\S]*3 → 4 slots, first visit 20 Jan 2027 → 22 Jan 2027[\s\S]*Quoted word for word from the center's memo/i);
  assert.equal(await previews(page), 1);
  await preview(page).click();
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

  assert.equal((await s.card("biomarker")).reason, "Biomarker Center B could not be reached. Its cohorts are withheld until it answers. The other centers are unaffected.");
  assert.equal((await s.card("regional")).reason, "Regional Oncology C answered with HTTP 503. Its cohorts are withheld until it answers. The other centers are unaffected.");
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
  assert.equal((await s.card("regional")).reason, "Regional Oncology C published a file TrialMatch could not read. Its cohorts are withheld until it answers. The other centers are unaffected.");
  assert.doesNotMatch(await s.shown(), RAW_ERROR);
  assert.equal(posts(s).length, 0);
  await s.context.close();
});

test("a center that now publishes a newer version: the earlier offer routes to live consent and stops being requestable", async () => {
  const s = await visit(site);
  const { page } = s;
  s.fault.thoracic = faults.records((r) => { r.records_version = "thoracic-2027-01.2"; });

  await s.pick(THORACIC);
  await preview(page).click();
  await page.waitForSelector("#consent[open]");
  await page.click("#consent-deny");
  await page.waitForFunction((n) => window.trialmatch.log.runs.length === n, 1);
  assert.equal(await page.locator(".offer-detail .offer-why").innerText(), "This listing has changed. Check Thoracic Center A for current slots.");
  assert.equal(await page.locator("#request").evaluate((d) => d.open), false);
  assert.equal(await previews(page), 0);
  assert.deepEqual((await s.card("thoracic")).actions, ["superseded", "superseded", "superseded"]);
  await s.pick(THORACIC_2);
  assert.equal(await previews(page), 0);
  assert.equal(await page.locator(".offer-detail .btn").textContent(), "Check Thoracic Center A live");

  await s.pick(BIOMARKER);
  await preview(page).click();
  await page.waitForSelector("#consent[open]");
  await page.click("#consent-deny");
  await page.waitForFunction((n) => window.trialmatch.log.runs.length === n, 2);
  assert.equal(await page.locator(".offer-detail .offer-why").innerText(), "This listing has changed. Check Biomarker Center B for current slots.");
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
  await example(s.vault);
  s.fault.regional = faults.records((r) => { r.valid_until = "2027-01-05"; });

  await s.pick(REGIONAL);
  await preview(page).click();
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
  await s.vault.waitForFunction(() => document.querySelectorAll('#cohorts [data-offer^="regional:"] .why').length === 4);
  assert.deepEqual(await s.vault.locator('#cohorts [data-offer^="regional:"] .why').allTextContents(), Array(4).fill("Records expired"));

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
  await preview(page).click();
  assert.equal(await preview(page).textContent(), "Checking…");
  await page.waitForSelector(".offer-detail .request-result", { timeout: 20_000 });
  assert.match(await page.locator(".offer-detail .request-result").innerText(), /Offer not confirmed[\s\S]*Thoracic Center A did not answer within 8 seconds\. The offer could not be confirmed current, so no preview was opened and nothing was sent\./);
  assert.equal(await page.locator("#request").evaluate((d) => d.open), false);
  assert.equal(await preview(page).textContent(), "Try again");
  assert.doesNotMatch(await s.shown(), RAW_ERROR);

  delete s.fault.thoracic;
  await preview(page).click();
  await page.waitForSelector("#request[open]");
  assert.match(await page.locator("#request-check").innerText(), /Thoracic Center A still publishes this offer/);
  await page.locator("#request .exact summary").click();
  assert.match(await page.locator("#request-raw").innerText(), /offer_version\s+thoracic-2027-01\.1/);
  await page.click("#request-cancel");
  assert.equal(posts(s).length, 0);
  await s.context.close();
});

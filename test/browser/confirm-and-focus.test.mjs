import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { VIEWS, dossierText, example, openCenter, showFacts, startSite, visit } from "./harness.mjs";

const A = "thoracic:NCT07087223:phase-ii";
const RENAL = "NCT07087223";
const ISO_DAY = /\b\d{4}-\d{2}-\d{2}\b/;
const IDENTIFIER = "SYNTHETIC-7741";
const NOTE = `Patient: ${IDENTIFIER}   DOB: 03/14/1961   MRN: 7741
Report date: 2027-01-08
Diagnosis: Lung adenocarcinoma
Age: 65
ECOG performance status: 1
Creatinine clearance (Cockcroft-Gault): 54 mL/min (actual body weight)
Serum creatinine: 1.1 mg/dL (reference 0.6-1.2)
ALK by immunohistochemistry: equivocal, repeat advised
Patient walks daily`;

let site;
before(async () => { site = await startSite(); });
after(async () => { await site.close(); });

async function paste(vault, text) {
  await vault.click("#dropzone [data-paste]");
  await vault.fill("#paste-text", text);
  await vault.click("#paste-read");
  await vault.waitForSelector(".intake-list");
}

const row = (vault, text) => vault.locator(".intake-list li", { hasText: text });
const listed = (vault) => vault.locator(".intake-list .v").allInnerTexts();
const primary = (vault) => vault.locator(".intake-actions .primary");
const focused = (frame) => frame.evaluate(() => document.activeElement.dataset.focusKey ?? document.activeElement.dataset.offer ?? (document.activeElement.id || document.activeElement.className || document.activeElement.localName));

async function enter(vault, value, key = "Enter") {
  await vault.fill("#entry-text", value);
  if (key === "Enter") await vault.press("#entry-text", "Enter");
  else await vault.click('[data-key="entry-save"]');
}

async function add(vault, kind, value, key) {
  await vault.click('[data-key="add"]');
  await vault.selectOption("#entry-kind", kind);
  await enter(vault, value, key);
}

for (const view of Object.keys(VIEWS)) {
  test(`${view}: a corrected and an added value reach the chart and the dossier as entered by hand, and nothing leaves the frame`, async (t) => {
    const s = await visit(site, { view });
    t.after(() => s.context.close());
    const { vault, page } = s;
    const min = view === "phone" ? 44 : 28;
    assert.equal(await vault.evaluate(() => window.vault.libs), true);
    await paste(vault, NOTE);
    const mark = s.seen.length;

    const crcl = row(vault, "Creatinine clearance (Cockcroft-Gault)");
    await crcl.locator('[data-key^="edit:"]').click();
    assert.equal(await focused(vault), "entry-text");
    assert.equal(await vault.inputValue("#entry-text"), "54 mL/min (Cockcroft-Gault, actual body weight)");
    assert.match(await vault.locator("#entry-hint").innerText(), /Creatinine clearance \(Cockcroft-Gault\): 54 mL\/min/);
    const fits = await vault.evaluate(() => {
      const bar = document.querySelector(".intake-actions").getBoundingClientRect();
      const entry = document.querySelector(".entry").getBoundingClientRect();
      return { clear: entry.bottom <= bar.top && entry.top >= 0, sizes: [...document.querySelectorAll(".entry :is(input, button)")].map((n) => n.getBoundingClientRect().height) };
    });
    assert.equal(fits.clear, true, "the open entry is hidden behind the action bar");
    for (const height of fits.sizes) assert.ok(height >= min, `${height}px`);
    await enter(vault, "57 mL/min (Cockcroft-Gault, actual body weight)");
    const corrected = row(vault, "CrCl 57");
    assert.match(await corrected.innerText(), /Entered by hand · replaces CrCl 54 mL\/min/);
    assert.equal(await corrected.locator(".chip").getAttribute("aria-pressed"), "true");
    assert.match(await focused(vault), /link/);

    await add(vault, "gene", "ALK maybe", "button");
    assert.match(await vault.locator(".entry-problem").innerText(), /could not read that/);
    assert.equal(await focused(vault), "entry-text");
    await enter(vault, "ALK not detected", "button");
    assert.match(await row(vault, "ALK not detected").innerText(), /Entered by hand/);

    await add(vault, "platelets", "212 K/uL");
    await row(vault, "Platelets 212").locator('[data-key^="edit:"]').click();
    await enter(vault, "198 K/uL");
    assert.deepEqual((await listed(vault)).filter((v) => /^Platelets/.test(v)), ["Platelets 198 ×10⁹/L"]);
    await add(vault, "bilirubin", "0.6 mg/dL");
    await row(vault, "Bilirubin 0.6").locator('[data-key^="remove:"]').click();
    assert.equal(await row(vault, "Bilirubin 0.6").count(), 0);

    await vault.click(".intake-actions .quiet");
    assert.equal((await listed(vault)).some((v) => /CrCl 54/.test(v)), false);
    await primary(vault).click();
    await vault.locator("#work").waitFor();
    await showFacts(vault);
    assert.equal(await vault.locator(".k-crcl b").innerText(), "57 mL/min");
    assert.match(await vault.locator(".k-crcl em").innerText(), /entered by hand/i);
    assert.equal(await vault.locator(".k-platelets em").innerText(), "Entered by hand");
    assert.equal(await vault.locator(".k-anc").count(), 0);
    assert.match(await vault.locator(`#cohorts .row[data-offer="${A}"]`).innerText(), /CrCl 57 < 60/);

    const pdf = await dossierText(s);
    assert.match(pdf, /CrCl 57 mL\/min [^•]*?· Entered by hand/);
    assert.match(pdf, /ALK not detected · Entered by hand/);
    assert.match(pdf, /Platelets 198 ×10[ ⁹9]*\/L · Entered by hand/);
    assert.doesNotMatch(pdf, /CrCl 54|Bilirubin 0\.6/);
    assert.doesNotMatch(pdf, new RegExp(IDENTIFIER));
    assert.match(await vault.locator("#export-note").innerText(), /10 cohorts screened here/);
    assert.deepEqual(s.seen.slice(mark), []);
    assert.equal(await page.locator("#bytes-sent").textContent(), "0");
    assert.equal(await s.overflow(), 0);
    assert.deepEqual([s.errors, s.blocked, s.failed], [[], [], []]);
  });
}

for (const view of Object.keys(VIEWS)) {
  test(view + ": only the selected gene enters screening after bulk confirmation", async (t) => {
    const s = await visit(site, { view });
    t.after(() => s.context.close());
    const { vault } = s;
    await vault.evaluate(() => window.vault.libs);
    const mark = s.seen.length;
    const lines = ["Specimen: tissue", "Genes tested: EGFR, KRAS, MET", "Prior sample only.", "Patient ID: OMIT-A", "",
      "EGFR exon 19 deletion detected", "MRN: OMIT-B", "Check specimen date.", "KRAS: not detected", "MET amplification detected, copy number 9", "ECOG 1"];
    await paste(vault, lines.join("\n"));
    const bulk = vault.locator(".intake-actions .quiet");
    const egfr = vault.locator('.intake-list li[data-detected="EGFR"]');
    const met = vault.locator('.intake-list li[data-detected="MET"]');
    assert.equal(await bulk.innerText(), "Confirm other values");
    assert.doesNotMatch(await vault.locator("#intake-result").innerText(), /OMIT-/);
    assert.equal(await vault.locator(".intake-list [data-detected]").count(), 2);
    for (const [finding, expected] of [[egfr, [6, 3, 8]], [met, [10, 9, 11]]]) {
      await finding.evaluate((node) => node.scrollIntoView({ block: "center" }));
      const quotes = finding.locator(".gene-quote > span");
      assert.deepEqual(await quotes.allInnerTexts(), expected.map((n) => "line " + n + " · “" + lines[n - 1] + "”"));
      for (const quote of await quotes.all()) assert.ok(await quote.isVisible());
    }
    await bulk.click();
    assert.ok(await bulk.isDisabled());
    assert.equal(await vault.locator('.intake-list .chip[aria-pressed="true"]').count(), 4);
    for (const card of [egfr, met]) assert.equal(await card.locator(".chip").getAttribute("aria-pressed"), "false");
    await primary(vault).click();
    await vault.locator("#work").waitFor();
    const facts = async () => (await dossierText(s)).split("Confirmed facts used")[1].split(/NCT\d{8} -/)[0];
    const bulkFacts = await facts();
    assert.match(bulkFacts, /KRAS not detected/);
    assert.match(bulkFacts, /EGFR, MET results not confirmed/);
    assert.doesNotMatch(bulkFacts, /EGFR exon 19|MET amplification|OMIT-/);
    await vault.click("#edit-values");
    await egfr.locator(".chip").click();
    assert.equal(await met.locator(".chip").getAttribute("aria-pressed"), "false");
    await primary(vault).click();
    await vault.locator("#work").waitFor();
    const single = await facts();
    assert.match(single, /EGFR exon 19 deletion/);
    assert.doesNotMatch(single, /MET amplification|OMIT-|Prior sample only/);
    assert.deepEqual(s.seen.slice(mark), []);
    assert.deepEqual(s.errors, []);
    assert.equal(await s.overflow(), 0);
  });
}

test("a contradictory note stays in the gene card even when a date separates it from the finding", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  await paste(vault, "Age 65\nEGFR L858R detected\nReport date: 2027-01-08\nNone of the above detected.");
  const row = vault.locator('[data-detected="EGFR"]');
  assert.equal(await row.count(), 1);
  assert.match(await row.innerText(), /EGFR L858R detected[\s\S]+Report date[\s\S]+None of the above detected/);
  await vault.click(".intake-actions .quiet");
  assert.equal(await row.locator(".chip").getAttribute("aria-pressed"), "false");
  await primary(vault).click();
  await vault.locator("#work").waitFor();
  assert.doesNotMatch((await dossierText(s)).split("Confirmed facts used")[1].split(/NCT\d{8} -/)[0], /L858R/);
  assert.deepEqual(s.errors, []);
});

test("a gene-only report and a correction both require an individual decision", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  await paste(vault, "EGFR L858R, KRAS G12C");
  assert.ok(await vault.locator(".intake-actions .quiet").isHidden());
  assert.ok(await primary(vault).isDisabled());
  await vault.locator(".intake-list .chip").first().click();
  await vault.locator('[data-detected="KRAS"] .link').click();
  assert.match(await vault.locator("#entry-hint").innerText(), /EGFR L858R, KRAS G12C/);
  await vault.fill("#entry-text", "KRAS G12D");
  await primary(vault).click();
  assert.ok(await vault.locator(".entry-problem").isVisible());
  assert.ok(await vault.locator("#work").isHidden());
  await vault.click('[data-key="entry-cancel"]');
  await primary(vault).click();
  await vault.locator("#work").waitFor();
  assert.match(await vault.locator("#facts").innerText(), /L858R/);
  assert.doesNotMatch(await vault.locator("#facts").innerText(), /G12[CD]/);
  assert.deepEqual(s.errors, []);
});

test("a value typed but not saved is not left out of the screening, and one that conflicts changes nothing", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  await paste(vault, "Age: 65\nECOG performance status: 1");
  await vault.click(".intake-actions .quiet");
  await vault.click('[data-key="add"]');
  await vault.fill("#entry-text", "71");
  await primary(vault).click();
  assert.match(await vault.locator(".entry-problem").innerText(), /Age 65 or Age 71.*conflict/);
  assert.equal(await vault.locator("#work").isHidden(), true);
  assert.equal(await vault.evaluate(() => window.vault.state.imported), null);
  await vault.press("#entry-text", "Escape");
  assert.equal(await vault.locator(".entry").count(), 0);
  assert.deepEqual(await listed(vault), ["Age 65", "ECOG 1"]);

  await row(vault, "ECOG 1").locator('[data-key^="edit:"]').click();
  await vault.press("#entry-text", "Enter");
  assert.doesNotMatch(await row(vault, "ECOG 1").innerText(), /Entered by hand/);

  await row(vault, "ECOG 1").locator('[data-key^="edit:"]').click();
  await vault.fill("#entry-text", "2");
  await primary(vault).click();
  await vault.locator("#work").waitFor();
  assert.equal(await vault.locator(".k-ecog b").innerText(), "2");
  assert.deepEqual(s.errors, []);
});

test("a report with two values for one field takes a third by hand instead", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  await paste(vault, "Age: 65\nAge: 66");
  const choice = vault.locator(".ambiguous");
  await choice.locator(".link").click();
  await enter(vault, "64");
  assert.equal(await choice.locator('[aria-pressed="true"]').innerText(), "Age 64 · Entered by hand");
  await primary(vault).click();
  await vault.locator("#work").waitFor();
  await showFacts(vault);
  assert.equal(await vault.locator(".k-age b").innerText(), "64");
  assert.deepEqual(s.errors, []);
});

test("missed clinical lines open the unread list, a clean report keeps it shut, and a skipped identifier is counted without being shown", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  await paste(vault, NOTE);
  const unread = vault.locator("details.unread");
  assert.equal(await unread.evaluate((node) => node.open), true);
  assert.match(await unread.locator("summary").innerText(), /^2 lines not read as values · 1 looks like a clinical value$/);
  assert.match(await unread.locator("li").first().innerText(), /^ALK by immunohistochemistry/);
  assert.match(await vault.locator("#missed-note").innerText(), /^1 line looks like a clinical value/);
  assert.equal(await vault.locator("#identifier-note").innerText(), "1 patient-identifier line was skipped and never read.");
  assert.ok(!(await vault.locator("#intake-result").innerText()).includes(IDENTIFIER));
  await unread.locator("summary").click();
  await row(vault, "ECOG 1").locator(".chip").click();
  assert.equal(await unread.evaluate((node) => node.open), false);

  await vault.click("#review-back");
  await vault.fill("#paste-text", "Patient: SYNTHETIC-ONE\nName: SYNTHETIC-TWO\nAge: 65\nPatient walks daily");
  await vault.click("#paste-read");
  await row(vault, "Age 65").waitFor();
  assert.equal(await unread.evaluate((node) => node.open), false);
  assert.equal(await unread.locator("summary").innerText(), "1 line not read as a value");
  assert.equal(await vault.locator("#missed-note").count(), 0);
  assert.equal(await vault.locator("#identifier-note").innerText(), "2 patient-identifier lines were skipped and never read.");
  assert.deepEqual(s.errors, []);
});

for (const view of ["desktop", "phone"]) {
  test(`${view}: focus returns to the live check when its dialog closes, however it closes`, async (t) => {
    const s = await visit(site, { view });
    t.after(() => s.context.close());
    const { page } = s;
    await s.fundLive();
    const declined = (n) => page.waitForFunction((count) => window.trialmatch.log.runs.length === count && !window.trialmatch.state.liveBusy, n);
    for (const [n, close] of [[1, () => page.keyboard.press("Escape")], [2, () => page.click("#consent-deny")]]) {
      await page.click("#live");
      await page.waitForSelector("#consent[open]");
      await close();
      await declined(n);
      assert.equal(await focused(page), "live");
    }
    await s.askLive();
    await page.waitForFunction(() => !window.trialmatch.state.liveBusy);
    assert.equal(await focused(page), "live");
    assert.equal(await page.locator("#live").innerText(), "Check again");

    const rail = await page.locator(".wire").innerText();
    assert.match(rail, /3 of 3 centers answered live/);
    assert.doesNotMatch(rail, /\d s\b|memo quotes|\w+-\d{4}-\d{2}\.\d|own agent/);
    await openCenter(page, "thoracic");
    assert.match(await page.locator('[data-center="thoracic"] .slip-rec').innerText(), /^Checked live at \d{2}:\d{2}\. Published \d{1,2} [A-Z][a-z]{2} 2026\.$/);
    assert.deepEqual(s.errors, []);
  });
}

test("phone: opening a cohort moves focus to its heading, and Back returns it to the same row", async (t) => {
  const s = await visit(site, { view: "phone" });
  t.after(() => s.context.close());
  const { vault } = s;
  await example(vault);
  for (const at of [2, 4]) {
    const cohort = vault.locator("#cohorts .row").nth(at);
    const id = await cohort.getAttribute("data-offer");
    await cohort.tap();
    assert.equal(await vault.locator("#work").getAttribute("data-pane"), "detail");
    assert.equal(await focused(vault), "d-title");
    await vault.locator("#back").tap();
    assert.equal(await focused(vault), id);
    assert.equal(await cohort.isVisible(), true);
  }
  assert.deepEqual(s.errors, []);
});

test("a slot request warns that this page cannot see the screening, leaves one receipt paragraph, and cannot be repeated", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { page } = s;
  await s.pick(A);
  const offer = page.locator(`.offer[data-offer="${A}"]`);
  await offer.locator("button.request").click();
  await page.waitForSelector("#request[open]");
  assert.match(await page.locator("#request-screening").innerText(), /cannot see your private screening results.*not ruled out/);
  await page.keyboard.press("Escape");
  await offer.locator(".request-result").waitFor();
  assert.equal(await focused(page), `request:${A}`);

  await offer.locator("button.request").click();
  await page.waitForSelector("#request[open]");
  const popup = page.waitForEvent("popup");
  await page.click("#request-go");
  const center = await popup;
  await center.waitForURL(site.origins.thoracic + "/bridge/action-bridge");
  await center.locator("button.primary").click();
  await offer.locator(".request-result.tone-ok").waitFor();
  assert.equal(await offer.locator(".request-result").count(), 1);
  assert.equal(await offer.locator(".request-result p").count(), 1);
  assert.equal(await offer.locator("button.request").count(), 0);
  await s.pick("thoracic:NCT06908304:randomized");
  assert.equal(await offer.locator("button.request").count(), 0);
  assert.equal(await offer.locator(".row-note").innerText(), "Simulated receipt recorded");
  assert.equal(s.to("thoracic").filter((r) => new URL(r.url).pathname === "/bridge/action-bridge").length, 1);
  assert.deepEqual(s.errors, []);
});

for (const view of ["desktop", "phone"]) {
  test(`${view}: Screen 1 has one primary button and one disclaimer, and opening the benchmark keeps a screened report`, async (t) => {
    const s = await visit(site, { view });
    t.after(() => s.context.close());
    const { page, vault, context } = s;
    const accent = await vault.locator("#choose").evaluate((node) => getComputedStyle(node).backgroundColor);
    const filled = (frame) => frame.locator("button:visible").evaluateAll((nodes, color) => nodes.filter((n) => getComputedStyle(n).backgroundColor === color).map((n) => n.id), accent);
    assert.deepEqual([...await filled(page), ...await filled(vault)], ["choose"]);
    const words = `${await s.shown()}\n${await vault.evaluate(() => document.body.innerText)}`;
    assert.equal(words.match(/oncology team confirms eligibility/g).length, 1);
    assert.equal(words.match(/synthetic/gi).length, 1);

    await paste(vault, "Age: 65\nECOG performance status: 1");
    await vault.click(".intake-actions .quiet");
    await primary(vault).click();
    await vault.locator("#work").waitFor();
    for (const [name, path] of [["Benchmark", "results"], ["Conformance", "conformance"]]) {
      const opened = context.waitForEvent("page");
      await page.locator(".tabs a", { hasText: name }).click();
      const tab = await opened;
      await tab.locator('main[aria-busy="false"]').waitFor();
      assert.equal(new URL(tab.url()).pathname, `/${path}`);
      assert.equal(await tab.evaluate(() => window.opener), null);
      await tab.locator("details").evaluateAll((nodes) => { for (const node of nodes) node.open = true; });
      const shown = await tab.evaluate(() => document.body.innerText);
      // WHY: the raw model's recorded reasons and the random seed are quoted evidence and stay as recorded.
      const quotes = await tab.locator("#pairs td:last-child").allInnerTexts();
      assert.doesNotMatch(quotes.reduce((text, quote) => text.replace(quote, ""), shown).replace(/seed “[^”]+”/, ""), ISO_DAY);
      assert.match(shown, path === "results" ? /recorded receipts from \d{1,2} [A-Z][a-z]{2} 2026/ : /Recorded \d{1,2} [A-Z][a-z]{2} 2026/);
      if (path === "results") {
        const box = await tab.locator("#only-diff").boundingBox();
        assert.ok(Math.min(box.width, box.height) >= (view === "phone" ? 44 : 28), JSON.stringify(box));
        assert.equal(await tab.locator("h1").innerText(), "Benchmark results");
      }
      assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      await tab.close();
    }
    assert.equal(await vault.locator("#work-count").innerText(), "2 confirmed values");
    assert.equal(await vault.evaluate(() => window.vault.state.imported.facts.age.value), "65");
    assert.deepEqual(s.errors, []);
  });
}

for (const view of ["desktop", "phone"]) {
  test(view + ": clinical review offers a prefilled correction and requires a separate gene confirmation", async (t) => {
    const s = await visit(site, { view });
    t.after(() => s.context.close());
    const { vault } = s;
    await vault.evaluate(() => window.vault.libs);
    const mark = s.seen.length;
    const notes = ["PD-L1: 60%", "Brain metastases: untreated, symptomatic", "Interstitial lung disease: yes", "CrCl: 54", "EGFR: see addendum"];
    await paste(vault, ["Stage: IV", "KRAS G12C mutation detected", "ALK: positive", "Hgb 8.1", ...notes].join("\n"));
    assert.deepEqual(await listed(vault), ["KRAS G12C", "ALK positive", "Hemoglobin 8.1 (unit not stated)"]);
    const list = vault.locator(".unread[open] ul").first();
    assert.deepEqual(await list.locator("li > span").allTextContents(), ["Stage: IV", ...notes]);
    assert.equal(await list.getByRole("button").count(), 2);
    const addLine = (text) => list.locator("li", { hasText: text }).getByRole("button").click();
    await addLine("EGFR:");
    assert.equal(await vault.inputValue("#entry-kind"), "gene");
    assert.equal(await vault.inputValue("#entry-text"), "EGFR: see addendum");
    await vault.press("#entry-text", "Escape");
    await addLine("CrCl:");
    assert.equal(await vault.inputValue("#entry-kind"), "crcl");
    assert.equal(await vault.inputValue("#entry-text"), "54");
    await vault.click('[data-key="entry-save"]');
    assert.ok(await vault.locator(".entry-problem").isVisible());
    await enter(vault, "54 mL/min");
    await vault.click(".intake-actions .quiet");
    assert.equal(await vault.locator('[data-detected] .chip[aria-pressed=true]').count(), 0);
    await vault.locator('[data-detected="KRAS"] .chip').click();
    await primary(vault).click();
    await vault.locator("#work").waitFor();
    const facts = (await dossierText(s)).split("Confirmed facts used")[1].split(/NCT\d{8} -/)[0];
    assert.match(facts, /CrCl 54 mL\/min .*Entered by hand/);
    assert.match(facts, /KRAS G12C/);
    assert.doesNotMatch(facts, /ALK positive|PD-L1|brain metastases|interstitial lung disease/i);
    assert.deepEqual(s.seen.slice(mark), []);
    assert.deepEqual(s.errors, []);
  });
}

test("plain text files point to paste, and an out-of-scope diagnosis keeps editing available", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  await vault.locator("#file").setInputFiles({ name: "test.txt", mimeType: "text/plain", buffer: Buffer.from("Age 41") });
  await vault.locator(".intake-stop").waitFor();
  assert.match(await vault.locator(".intake-stop").innerText(), /paste plain text/i);
  await paste(vault, "Diagnosis: breast cancer\nAge: 54");
  await vault.click(".intake-actions .quiet");
  await primary(vault).click();
  await vault.locator("#work").waitFor();
  assert.match(await vault.locator("#work").innerText(), /covers lung cancer only/);
  assert.equal(await vault.locator("#cohorts .row").count(), 0);
  await vault.click("#edit-values");
  await vault.locator(".intake-list li").first().locator(".chip").click();
  await primary(vault).click();
  await vault.locator("#cohorts .row").first().waitFor();
  assert.deepEqual(s.errors, []);
});

test("unsupported clinical lines stay visible without Add, while CrCl offers its own correction", async (t) => {
  const s = await visit(site, { view: "phone" });
  t.after(() => s.context.close());
  const { vault } = s;
  const notes = ["Stage: IV", "PD-L1: 60%", "Brain metastases: untreated, symptomatic",
    "Interstitial lung disease: yes", "WBC", "Brain mets", "CNS metastases", "pneumonitis"];
  await paste(vault, [...notes, "CrCl: 54"].join("\n"));
  const list = vault.locator(".unread[open] ul").first();
  for (const note of notes) {
    const line = list.locator("li", { hasText: note });
    assert.ok(await line.isVisible(), note);
    assert.equal(await line.getByRole("button").count(), 0, note);
  }
  assert.equal(await list.getByRole("button").count(), 1);
  await list.locator("li", { hasText: "CrCl: 54" }).getByRole("button").click();
  assert.equal(await vault.inputValue("#entry-kind"), "crcl");
  assert.equal(await vault.inputValue("#entry-text"), "54");
  assert.deepEqual(s.errors, []);
});

test("leaving a pasted review and cancelling the paste clears the old report from the upload screen", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  await paste(vault, "Stage: IV\nEGFR: exon 19 deletion");
  assert.equal(await vault.locator('[data-detected="EGFR"]').count(), 1);
  await vault.click("#review-back");
  await vault.click("#paste-cancel");
  await vault.locator("#dropzone").waitFor();
  assert.equal(await vault.locator("#intake-result").innerText(), "");
});

test("Add cannot promote a gene from a family history section by accepting a detached line", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  await paste(vault, "Family history:\nStage IV\nKRAS G12C mutation detected\nECOG 1");
  await vault.locator(".unread li", { hasText: "KRAS" }).getByRole("button").click();
  assert.equal(await vault.inputValue("#entry-kind"), "gene");
  assert.match(await vault.inputValue("#entry-text"), /KRAS/);
  await vault.click('[data-key="entry-save"]');
  assert.equal(await vault.locator(".added").count(), 0);
  assert.ok(await vault.locator(".entry-problem").isVisible());
  await enter(vault, "KRAS not detected");
  assert.equal(await vault.locator(".added .v").innerText(), "KRAS not detected");
});

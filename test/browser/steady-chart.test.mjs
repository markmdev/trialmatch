import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { CENTERS, KEY, VIEWS, confirmListed, dossierText, example, showFacts, startSite, visit } from "./harness.mjs";

let site;
before(async () => { site = await startSite(); });
after(async () => { await site.close(); });

const WIDE = ["desktop", "laptop"];
const EXON_20 = ["NCT06864624", "NCT03191149"];
const LIVER = "Report date: 2027-01-06\n65 y/o female with stage IV lung adenocarcinoma\nECOG PS 1\nSpecimen: core biopsy, liver\nMET amplification, copy number 9\n";

const clean = (s) => assert.deepEqual([s.errors, s.blocked, s.failed], [[], [], []]);
const settled = (vault) => vault.waitForFunction(() => !document.getAnimations().some((a) => a.playState === "running"));
const verdict = (vault, nct) => vault.locator(`#cohorts .row[data-offer*="${nct}"]`).getAttribute("data-verdict");

async function review(vault, text) {
  await vault.click("#dropzone [data-paste]");
  await vault.fill("#paste-text", text);
  await vault.click("#paste-read");
  await vault.waitForSelector(".intake-list");
}

async function screen(vault) {
  await confirmListed(vault);
  await vault.click(".intake-actions .primary");
  await vault.locator("#work").waitFor();
}

async function addGene(vault, value) {
  await vault.click('[data-key="add"]');
  await vault.selectOption("#entry-kind", "gene");
  await vault.fill("#entry-text", value);
  await vault.press("#entry-text", "Enter");
  assert.equal(await vault.locator(".entry-problem").count(), 0, value);
}

const tops = (vault) => vault.evaluate(() => ({
  list: document.getElementById("cohorts").getBoundingClientRect().top,
  rows: [...document.querySelectorAll("#cohorts .row")].map((row) => [row.dataset.offer, row.getBoundingClientRect().top]),
}));

// WHY: Playwright scrolls a target into view before it clicks, which would hide a list that moves by itself, so the pointer goes to a visible point of the row.
async function pointAt(s, index) {
  const frame = await s.page.locator("#vault").boundingBox();
  const at = await s.vault.evaluate((i) => {
    const list = document.getElementById("cohorts").getBoundingClientRect();
    const row = document.querySelectorAll("#cohorts .row")[i];
    const box = row.getBoundingClientRect();
    const x = box.left + box.width / 2;
    for (let y = Math.max(box.top, list.top) + 2; y < Math.min(box.bottom, list.bottom); y += 2) if (row.contains(document.elementFromPoint(x, y))) return { x, y };
    return null;
  }, index);
  return at && { x: frame.x + 1 + at.x, y: frame.y + 1 + at.y };
}

for (const view of WIDE) {
  test(`${view}: clicking any cohort, whole or half hidden, moves neither the list nor a single row`, async (t) => {
    const s = await visit(site, { view });
    t.after(() => s.context.close());
    const { page, vault } = s;
    await example(vault);
    await settled(vault);
    const list = vault.locator("#cohorts");
    const room = await list.evaluate((node) => node.scrollHeight - node.clientHeight);
    const count = await list.locator(".row").count();
    for (const all of [false, true]) {
      if (all) await showFacts(vault);
      const clicked = new Set();
      for (const scroll of [...new Set([0, Math.round(room / 2), room, 30])]) {
        for (let i = 0; i < count; i += 1) {
          await list.evaluate((node, top) => { node.scrollTop = top; }, scroll);
          const point = await pointAt(s, i);
          if (!point) continue;
          const still = await tops(vault);
          await page.mouse.click(point.x, point.y);
          assert.equal(await list.locator(".row").nth(i).getAttribute("aria-current"), "true");
          assert.deepEqual(await tops(vault), still, `row ${i} at scroll ${scroll}`);
          clicked.add(i);
        }
      }
      assert.equal(clicked.size, count);
    }
    clean(s);
  });

  test(`${view}: no list heading reaches the footer line at any scroll position`, async (t) => {
    const s = await visit(site, { view });
    t.after(() => s.context.close());
    const { vault } = s;
    await example(vault);
    await settled(vault);
    for (const all of [false, true]) {
      if (all) await showFacts(vault);
      const sweep = await vault.evaluate(async () => {
        const list = document.getElementById("cohorts");
        const receipt = document.getElementById("receipt");
        const covered = [];
        let steps = 0;
        for (let top = 0; top <= list.scrollHeight - list.clientHeight; top += 1) {
          list.scrollTop = top;
          steps += 1;
          const foot = receipt.getBoundingClientRect();
          const port = list.getBoundingClientRect();
          for (const head of list.querySelectorAll(".group-head")) {
            const box = head.getBoundingClientRect();
            const shown = [Math.max(box.top, port.top), Math.min(box.bottom, port.bottom)];
            if (shown[1] > shown[0] && shown[1] > foot.top + 0.01 && shown[0] < foot.bottom) covered.push(`${head.textContent} at ${top}`);
          }
          for (let x = foot.left + 4; x < foot.right; x += 40) for (const y of [foot.top + 1, (foot.top + foot.bottom) / 2, foot.bottom - 2]) {
            if (document.elementFromPoint(x, y) !== receipt) covered.push(`${Math.round(x)},${Math.round(y)} at ${top}`);
          }
        }
        return { steps, covered };
      });
      assert.ok(sweep.steps > 1, "the list must scroll for this check to mean anything");
      assert.deepEqual(sweep.covered, []);
      await vault.locator("#cohorts").evaluate((node) => { node.scrollTop = 0; });
      await vault.locator("#cohorts .row").first().focus();
      for (const key of ["End", "Home"]) {
        await vault.locator("#cohorts .row:focus").press(key);
        const [box, port] = await Promise.all([vault.locator("#cohorts .row:focus").boundingBox(), vault.locator("#cohorts").boundingBox()]);
        assert.ok(box.y >= port.y && box.y + box.height <= port.y + port.height + 0.5, `${key} leaves its row half hidden`);
      }
    }
    clean(s);
  });
}

async function turns(summary) {
  const read = () => summary.evaluate(async (node) => {
    const mark = node.querySelector(".chev");
    while (mark.getAnimations().length) await Promise.allSettled(mark.getAnimations().map((a) => a.finished));
    const { a, b } = new DOMMatrix(getComputedStyle(mark).transform);
    const center = (n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; };
    const box = mark.getBoundingClientRect();
    return { open: node.parentElement.open, angle: Math.round(Math.atan2(b, a) * 180 / Math.PI), off: Math.abs(center(mark) - center(node.firstElementChild)), width: box.width, right: box.right, inside: box.right <= node.getBoundingClientRect().right, top: node.getBoundingClientRect().top };
  });
  const shut = await read();
  await summary.click();
  const open = await read();
  assert.deepEqual([shut.open, shut.angle, open.open, open.angle], [false, 0, true, 90]);
  for (const state of [shut, open]) assert.ok(state.off <= 1 && state.width >= 12 && state.inside, JSON.stringify(state));
  return shut;
}

for (const view of Object.keys(VIEWS)) {
  test(`${view}: every row that opens carries a chevron that turns, level with its label`, async (t) => {
    const s = await visit(site, { view });
    t.after(() => s.context.close());
    const { page } = s;
    const summary = (label) => page.locator("summary", { hasText: label });
    const starts = await page.locator(".w-head h2, .slip-name, .wire .fold:first-of-type summary > span").evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().left));
    assert.equal(starts.length, CENTERS.length + 2);
    assert.equal(Math.max(...starts) - Math.min(...starts), 0);
    assert.deepEqual(await page.locator("summary").evaluateAll((nodes) => nodes.filter((n) => !n.querySelector(":scope > .chev")).map((n) => n.textContent)), []);
    const centers = await page.locator(".slip-head .chev").evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().right));
    for (const label of ["Add a center", "ClinicalTrials.gov registry", "Agent network"]) {
      const { right } = await turns(summary(label));
      for (const other of centers) assert.ok(Math.abs(other - right) <= 0.5, `${label}: ${right} beside ${other}`);
    }
    await turns(summary("Custom endpoint"));
    assert.equal(await s.overflow(), 0);

    await page.click("#live");
    await page.waitForSelector("#consent-connect");
    await turns(summary("Use a model key instead"));
    await page.fill("#consent-own-key", KEY);
    await page.click("#consent-own-key-save");
    await page.waitForSelector("#consent[open] #consent-allow");
    await turns(summary("Exact request sent"));
    await page.click("#consent-deny");
    await page.waitForFunction(() => !window.trialmatch.state.liveBusy);
    assert.equal(await page.locator("#run-note").innerText(), "No center was asked.");

    await s.pick("thoracic:NCT07087223:phase-ii");
    await page.locator(".offer.selected button.request").click();
    await page.waitForSelector("#request[open]");
    await turns(summary("Exact fields sent"));
    const go = await page.locator("#request-go").boundingBox();
    assert.ok(go.y + go.height <= page.viewportSize().height);
    assert.equal(await s.overflow(), 0);
    clean(s);
  });

  test(`${view}: Screen 1 names lung cancer before anything is added, and every listed study is a lung cancer study`, async (t) => {
    const s = await visit(site, { view });
    t.after(() => s.context.close());
    assert.match(await s.vault.locator("#start-title").innerText(), /lung cancer/i);
    assert.match(await s.vault.locator(".lede").innerText(), /non-small cell lung cancer/i);
    for (const text of ["#start-title", ".lede"]) {
      const box = await s.vault.locator(text).boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= s.page.viewportSize().height);
    }
    const studies = CENTERS.flatMap((id) => site.records[id].trials);
    assert.equal(studies.length, 9);
    for (const study of studies) assert.match(`${study.title} ${study.short}`, /lung|NSCLC/i, study.nct);
    clean(s);
  });

  test(`${view}: a chart being replaced comes back whole until another report has screened`, async (t) => {
    const s = await visit(site, { view });
    t.after(() => s.context.close());
    const { page, vault } = s;
    await vault.evaluate(() => window.vault.libs);
    const mark = s.seen.length;
    assert.equal(await vault.locator("#resume").isHidden(), true);
    await review(vault, "Age: 65\nECOG performance status: 1\nCreatinine clearance (Cockcroft-Gault): 54 mL/min");
    await vault.locator(".intake-list li", { hasText: "CrCl 54" }).locator('[data-key^="edit:"]').click();
    await vault.fill("#entry-text", "61 mL/min (Cockcroft-Gault)");
    await vault.press("#entry-text", "Enter");
    await addGene(vault, "KRAS G12C not detected");
    await screen(vault);
    const chart = () => vault.evaluate(() => [document.getElementById("work-title").textContent, document.getElementById("work-count").textContent, document.getElementById("facts").innerText, window.vault.rendered.verdicts, window.vault.state.selected]);
    const kept = await chart();
    assert.match(kept[2], /61 mL\/min/);
    assert.match(kept[2], /entered by hand/i);
    const back = async (why) => {
      await vault.click("#resume");
      await vault.locator("#work").waitFor();
      assert.deepEqual(await chart(), kept, why);
      assert.equal(await vault.evaluate(() => document.activeElement.id), "work-title");
    };

    await vault.click("#replace");
    const height = (await vault.locator("#resume").boundingBox()).height;
    assert.ok(height >= (view === "phone" ? 44 : 28), `${height}px`);
    await back("straight back");

    await vault.click("#replace");
    await vault.click("#dropzone [data-paste]");
    assert.equal(await vault.inputValue("#paste-text"), "");
    await vault.click("#paste-cancel");
    await back("cancelled paste");

    await vault.click("#replace");
    await vault.locator("#file").setInputFiles({ name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf") });
    await vault.locator(".intake-stop").waitFor();
    await back("unreadable file");

    await vault.click("#replace");
    await review(vault, "Age: 71");
    await vault.click("#review-back");
    await back("reviewed but never screened");

    await vault.click("#edit-values");
    assert.match(await vault.locator(".intake-list").innerText(), /CrCl 61 mL\/min[^]*Entered by hand · replaces CrCl 54/);
    assert.match(await vault.locator(".intake-list .added").innerText(), /KRAS G12C not detected[^]*Entered by hand/);
    await vault.click("#review-back");

    await vault.click("#replace");
    await review(vault, "Age: 71");
    await screen(vault);
    assert.match(await vault.locator("#facts").innerText(), /71/);
    assert.equal(await vault.evaluate(() => JSON.stringify(window.vault.state.imported).includes("61")), false);
    await vault.click("#edit-values");
    await vault.click("#review-back");
    assert.equal(await vault.locator("#resume").isHidden(), true);
    assert.deepEqual(s.seen.slice(mark), []);
    assert.equal(await page.locator("#bytes-sent").textContent(), "0");
    assert.equal(await s.overflow(), 0);
    clean(s);
  });
}

test("a file dropped on an open chart that cannot be read leaves the chart restorable", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  await vault.evaluate(() => window.vault.libs);
  await review(vault, "Age: 65\nECOG performance status: 1");
  await screen(vault);
  const transfer = await vault.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(["not a pdf"], "broken.pdf", { type: "application/pdf" }));
    return data;
  });
  await vault.locator("#work").dispatchEvent("drop", { dataTransfer: transfer });
  await vault.locator(".intake-stop").waitFor();
  await vault.click("#resume");
  assert.equal(await vault.locator("#work-count").innerText(), "2 confirmed values");
  assert.match(await vault.locator("#facts").innerText(), /65/);
});

test("center pages: each cohort column starts at one place on every study", async (t) => {
  const context = await site.browser.newContext({ viewport: VIEWS.desktop });
  t.after(() => context.close());
  const page = await context.newPage();
  for (const id of CENTERS) for (const { width, height } of Object.values(VIEWS)) {
    await page.setViewportSize({ width, height });
    await page.goto(site.origins[id]);
    const seen = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, rows: [...document.querySelectorAll(".cohorts tr")].map((tr) => [...tr.cells].map((cell) => Math.round(cell.getBoundingClientRect().left))) }));
    assert.equal(seen.over, 0);
    assert.ok(seen.rows.length >= 3);
    if (width > 620) for (const row of seen.rows) assert.deepEqual(row, seen.rows[0], `${id} at ${width}`);
  }
});

for (const [line, negatives] of [
  ["Pertinent negatives: EGFR L858R, KRAS G12C, BRAF V600E", 3],
  ["BRAF V600E, KRAS G12C, MET amplification: negative", 3],
  ["EGFR L858R, EGFR T790M: not detected", null],
  ["Tested for EGFR L858R, KRAS G12C, BRAF V600E", 0],
]) {
  test(`no listed gene is offered as detected: ${line}`, async (t) => {
    const s = await visit(site);
    t.after(() => s.context.close());
    const { vault } = s;
    await review(vault, `Age: 65\n${line}`);
    const calls = (await vault.locator(".intake-list .v").allInnerTexts()).filter((v) => /EGFR|KRAS|BRAF|MET/.test(v));
    assert.deepEqual(calls.filter((v) => !/not detected/.test(v)), []);
    if (negatives !== null) assert.equal(calls.length, negatives);
    await screen(vault);
    assert.deepEqual(await vault.evaluate(() => window.vault.state.imported.genomics?.detected ?? []), []);
    clean(s);
  });
}

test("confirming a value leaves the earlier checkmarks visible and still", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  await review(vault, "Age 65\nECOG 1\nSpecimen: tissue");
  const chips = vault.locator(".intake-list .chip");
  await chips.nth(0).click();
  await chips.nth(1).click();
  await settled(vault);
  const unchanged = await chips.nth(2).evaluate((button) => {
    button.click();
    return [...document.querySelectorAll(".intake-list .chip.done")].slice(0, 2).map((chip) => {
      const path = chip.querySelector("path");
      return path.checkVisibility() && !chip.getAnimations({ subtree: true }).length && parseFloat(getComputedStyle(path).strokeDashoffset) === 0;
    });
  });
  assert.deepEqual(unchanged, [true, true]);
  assert.equal(await vault.locator(".chip.done").count(), 3);
  clean(s);
});

test("an unread negative list stays out of confirmed values, trial matches and the physician PDF", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  const line = "Patient is negative for EGFR L858R, KRAS G12C, BRAF V600E";
  await review(vault, "Specimen: tissue\nTreatment history complete: yes\n" + line);
  assert.deepEqual(await vault.locator(".intake-list [data-clinical-value]").allTextContents(), ["Specimen tissue", "Treatment history complete: yes"]);
  assert.equal(await vault.locator(".unread[open] li > span").innerText(), line);
  await screen(vault);
  await showFacts(vault);
  assert.doesNotMatch(await vault.locator("#facts").innerText(), /L858R|G12C|V600E/);
  for (const id of ["NCT06248606", ...EXON_20]) assert.equal(await verdict(vault, id), "unknown");
  await vault.click('#cohorts .row[data-offer*="NCT06248606"]');
  assert.match(await vault.locator("#finding").innerText(), /KRAS result is not confirmed/);
  const pdf = await dossierText(s);
  const facts = pdf.split("Confirmed facts used")[1].split(/NCT\d{8} -/)[0];
  assert.match(facts, /Specimen tissue/);
  assert.doesNotMatch(facts, /L858R|G12C|V600E/);
  assert.match(pdf, /KRAS result is not confirmed/);
  assert.doesNotMatch(pdf, /(?:L858R|G12C|V600E) documented/);
  clean(s);
});

test("a blank line and a subheading cannot separate a pasted list from its context", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  const genes = ["EGFR L858R", "KRAS G12C", "BRAF V600E"];
  await review(vault, "Age 65\nNegative Biomarkers\n\nHotspot results:\n" + genes.join("\n\n"));
  assert.deepEqual(await vault.locator(".intake-list [data-clinical-value]").allTextContents(), ["Age 65"]);
  assert.deepEqual((await vault.locator(".unread[open] li > span").allTextContents()).slice(0, 3), genes);
  await screen(vault);
  for (const id of ["NCT06248606", ...EXON_20]) assert.equal(await verdict(vault, id), "unknown");
  assert.doesNotMatch((await dossierText(s)).split("Confirmed facts used")[1].split(/NCT\d{8} -/)[0], /L858R|G12C|V600E/);
  clean(s);
});

test("a missing gene stays distinct from a negative test in the list, explanation and PDF", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  await review(vault, "NSCLC\nEGFR exon 19 deletion\nSpecimen: tissue\nMET amplification, copy number 9");
  await screen(vault);
  const row = vault.locator('.row[data-offer*="NCT06248606"]');
  assert.equal(await row.locator(".why").innerText(), "KRAS not in report");
  await row.click();
  assert.equal(await vault.locator("#finding .pair .num").first().innerText(), "Not in this report");
  await vault.click(".checks summary");
  const pdf = await dossierText(s);
  assert.match(pdf, /KRAS not in report/);
  assert.doesNotMatch(await vault.locator("#finding").innerText() + pdf, /KRAS[^.]{0,32}not (?:tested|on the (?:tested )?panel)/i);
  assert.match(await vault.locator('.row[data-offer*="NCT07100080"] .why').innerText(), /progress\w*.*EGFR-TKI|EGFR-TKI.*progress/i);
  clean(s);
});

test("KRAS G12C not detected rules its trial out and is never called untested", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  await review(vault, `${LIVER}KRAS G12C: not detected`);
  await screen(vault);
  assert.equal(await verdict(vault, "NCT06248606"), "conflict");
  await vault.click('#cohorts .row[data-offer*="NCT06248606"]');
  await vault.click(".checks summary");
  await showFacts(vault);
  assert.match(await vault.locator("#finding").innerText(), /G12C not detected/);
  assert.doesNotMatch(await vault.locator("#finding").innerText(), /not tested/i);
  assert.doesNotMatch(await vault.locator("#work").innerText(), /KRAS[^\n]*not (tested|on the panel)/i);
  assert.doesNotMatch(await dossierText(s), /KRAS[^.]{0,40}not tested/i);
  clean(s);
});

test("EGFR results entered by hand settle an EGFR line that could not be read", async (t) => {
  const s = await visit(site);
  t.after(() => s.context.close());
  const { vault } = s;
  await review(vault, `${LIVER}EGFR: see addendum`);
  await screen(vault);
  assert.match(await vault.locator("#facts").innerText(), /EGFR result not confirmed/);
  await vault.click("#edit-values");
  await addGene(vault, "EGFR p.E746_A750del (exon 19)");
  await addGene(vault, "EGFR T790M not detected");
  await vault.click(".intake-actions .primary");
  await vault.locator("#work").waitFor();
  await showFacts(vault);
  assert.doesNotMatch(await vault.locator("#facts").innerText(), /result not confirmed/);
  for (const nct of EXON_20) assert.equal(await verdict(vault, nct), "conflict", nct);
  clean(s);
});

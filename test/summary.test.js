import { test } from "node:test";
import assert from "node:assert/strict";
import * as pdfLib from "pdf-lib";
import { CASES } from "../vault/cases.js";
import { dossierView } from "../vault/dossier-text.js";
import { buildDossier } from "../vault/dossier.js";
import { screenOffers, summarize } from "../vault/screening.js";
import { demoOffers } from "./support.js";

const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const MISSING = "NCT07100080";
const ids = (entries) => entries.map((r) => r.offer.offer_id).sort();

function screened(profile, { without = [] } = {}) {
  const { offers, rulesets } = demoOffers();
  for (const nct of without) rulesets.delete(nct);
  return screenOffers(offers, rulesets, profile);
}

async function coverText(view) {
  const task = pdfjs.getDocument({ data: await buildDossier(view, pdfLib), isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise;
  const { items } = await (await doc.getPage(1)).getTextContent();
  await task.destroy();
  return items.map((i) => i.str).join(" ").replace(/\s+/g, " ");
}

test("every offer falls in exactly one summary group, and screened plus not screened is every offer", () => {
  for (const profile of Object.values(CASES)) {
    for (const without of [[], [MISSING], ["NCT06109558"], demoOffers().offers.map((o) => o.nct)]) {
      const runs = screened(profile, { without });
      const s = summarize(runs);
      const { discuss, conflict, notOpen, pending } = s.groups;
      assert.deepEqual(ids([...discuss, ...conflict, ...notOpen, ...pending]), ids(runs));
      assert.equal(s.screened, discuss.length + conflict.length + notOpen.length);
      assert.equal(s.screened + pending.length, s.total);
      assert.equal(s.screened, runs.filter((r) => r.run).length);
      assert.ok(pending.every((r) => r.run === null));
    }
  }
});

test("a study whose rules are missing is never counted as screened", () => {
  const s = summarize(screened(CASES["TM-0412"], { without: [MISSING] }));
  assert.deepEqual(s.groups.pending.map((r) => r.offer.nct), [MISSING]);
  assert.equal(s.total, 10);
  assert.equal(s.screened, 9);
  assert.ok(s.counts.includes("9 of 10 offers screened here"), s.counts.join(" | "));
  assert.ok(s.counts.includes("1 not screened, rules missing"), s.counts.join(" | "));
  assert.equal(s.lead, "1 cohort to discuss with the oncologist");
});

test("with no rules at all, nothing is reported as screened", () => {
  const all = demoOffers().offers.map((o) => o.nct);
  const s = summarize(screened(CASES["TM-0412"], { without: all }));
  assert.equal(s.screened, 0);
  assert.equal(s.groups.pending.length, 10);
  assert.ok(s.counts.includes("0 of 10 offers screened here"), s.counts.join(" | "));
});

test("a conflict at a cohort that is closed at the site is counted once, as not open", () => {
  const runs = screened(CASES["TM-0412"]);
  const closedConflict = runs.filter((r) => r.offer.cohort.status !== "open" && r.run.verdict === "conflict");
  assert.ok(closedConflict.length >= 1, "the published records hold a closed cohort with a conflict");
  const s = summarize(runs);
  for (const r of closedConflict) {
    assert.ok(s.groups.notOpen.includes(r));
    assert.ok(!s.groups.conflict.includes(r));
  }
  assert.equal(s.conflicts, s.groups.conflict.length);
  assert.equal(s.groups.discuss.length + s.conflicts + s.notOpen, s.total);
  assert.deepEqual(s.counts, ["6 documented conflicts", "2 not open at the site", "10 offers screened here"]);
});

test("the Screening summary and the exported dossier agree on every group and every count, with a missing-rules study and a closed conflict on file", async () => {
  for (const profile of Object.values(CASES)) {
    const runs = screened(profile, { without: [MISSING] });
    const s = summarize(runs);
    const view = dossierView({ profile, runs, generatedAt: "2026-12-02T10:00:00Z", receipt: "Prepared receipt" });
    const where = (r) => `${r.offer.nct} ${r.offer.short.split(" · ")[0]} · ${r.offer.center.name} · ${r.offer.cohort.label}`;
    assert.equal(view.cover.headline, s.breakdown ? `${s.lead} (${s.breakdown})` : s.lead);
    assert.deepEqual(view.cover.counts, s.counts);
    assert.deepEqual(view.cover.discuss.map((e) => e.where), s.groups.discuss.map(where));
    assert.deepEqual(view.cover.ruledOut.map((e) => e.where), s.groups.conflict.map(where));
    assert.deepEqual(view.cover.notOpen.map((e) => e.where), s.groups.notOpen.map(where));
    assert.deepEqual(view.cover.notScreened.map((e) => e.where), s.groups.pending.map(where));
    assert.equal(view.screenings.length, s.screened);
    assert.ok(!view.screenings.some((x) => x.nct === MISSING));

    const cover = await coverText(view);
    for (const count of s.counts) assert.ok(cover.includes(count), `${count} missing from: ${cover}`);
    assert.match(cover, new RegExp(`Not screened[^.]*rules[\\s\\S]*${MISSING}`));
  }
});

test("the dossier carries the summary's own screened-of-total line, whatever rules are missing", () => {
  const all = demoOffers().offers.map((o) => o.nct);
  for (const [without, expected] of [[[], "10 offers screened here"], [[MISSING], "9 of 10 offers screened here"], [["NCT06109558"], "8 of 10 offers screened here"], [all, "0 of 10 offers screened here"]]) {
    const runs = screened(CASES["TM-0412"], { without });
    const view = dossierView({ profile: CASES["TM-0412"], runs, generatedAt: "2026-12-20T13:00:00Z" });
    assert.equal(view.cover.screened, expected);
    assert.equal(view.cover.screened, summarize(runs).screenedText);
    assert.ok(view.cover.counts.includes(view.cover.screened));
  }
});

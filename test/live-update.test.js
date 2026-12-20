import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson } from "./support.js";
import { centerFiles, prepared } from "../scripts/bundles.js";
import { readProposal } from "../publisher/offer.js";
import { liveChanges, offersFrom } from "../site/offers.js";

const ORIGINS = readJson("origins.example.json");
const PREPARED = prepared(ORIGINS);
const NOW = new Date("2026-12-02T09:00:00Z");
const snapshot = (id) => PREPARED.centers.find((c) => c.id === id).records;
const published = (id) => centerFiles(id, ORIGINS).records;

function faithfulProposal(records) {
  return {
    contract: "trialmatch-offer/v1",
    records_version: records.records_version,
    offers: records.trials.flatMap((t) => t.cohorts.map((c) => {
      const memo = records.memo.find((m) => m.text.includes(t.nct));
      return { nct: t.nct, cohort_id: c.cohort_id, status: c.status, slots_open: c.slots_open, stipend: c.stipend, first_visit: c.first_visit, evidence: [{ memo_id: memo.id, quote: memo.text }] };
    })),
  };
}

test("the prepared receipt is an earlier snapshot for exactly one center, so asking live shows something new", () => {
  const changed = ["thoracic", "biomarker", "regional"].filter((id) => snapshot(id).records_version !== published(id).records_version);
  assert.deepEqual(changed, ["biomarker"]);
  assert.ok(published("biomarker").records_version > snapshot("biomarker").records_version);
});

test("asking Biomarker Center B live returns its newer cohort B offer, backed by a memo quote the planner checks word for word", () => {
  const live = readProposal(faithfulProposal(published("biomarker")), published("biomarker"), { now: NOW });
  assert.equal(live.ok, true, live.refusals.join("; "));
  const changes = liveChanges(offersFrom(snapshot("biomarker"), NOW), live.offers);
  assert.equal(changes.length, 1);
  const [update] = changes;
  assert.equal(update.offer_id, "biomarker:NCT07100080:cohort-b");
  assert.deepEqual(update.changes, [{ field: "slots_open", from: 3, to: 4 }, { field: "first_visit", from: "2027-01-20", to: "2027-01-22" }]);
  assert.ok(published("biomarker").memo.some((m) => m.id === update.quote.memo_id && m.text.includes(update.quote.quote)));
  assert.match(update.quote.quote, /22 January 2027/);
});

test("a center agent that repeats the prepared snapshot instead of the newer record is refused", () => {
  const stale = faithfulProposal(snapshot("biomarker"));
  stale.records_version = published("biomarker").records_version;
  const read = readProposal(stale, published("biomarker"), { now: NOW });
  assert.equal(read.offers.some((o) => o.offer_id === "biomarker:NCT07100080:cohort-b"), false);
  assert.match(read.refusals.join(" "), /cohort-b: slots_open 3 ≠ records 4/);
});

test("a live answer that matches the prepared receipt reports no change, and a cohort that disappears is reported as removed", () => {
  const before = offersFrom(snapshot("thoracic"), NOW);
  assert.deepEqual(liveChanges(before, before), []);
  const removed = liveChanges(before, before.slice(1));
  assert.deepEqual(removed.map((c) => [c.offer_id, c.removed]), [[before[0].offer_id, true]]);
});

test("what a newer published version says about an earlier offer's cohort is read from that version, cohort by cohort", async () => {
  const { supersededBy } = await import("../site/offers.js");
  const live = published("biomarker");
  const [b, ...rest] = offersFrom(snapshot("biomarker"), NOW);
  assert.deepEqual(supersededBy(b, live), { offered: "biomarker-2027-01.1", published: "biomarker-2027-01.3", cohort: { status: "open", slots_open: 4, first_visit: "2027-01-22" } });
  for (const offer of rest) assert.deepEqual(supersededBy(offer, live).cohort, { status: offer.cohort.status, slots_open: offer.cohort.slots_open, first_visit: offer.cohort.first_visit });
  const dropped = { ...live, trials: live.trials.filter((t) => t.nct !== b.trial.nct) };
  assert.deepEqual(supersededBy(b, dropped), { offered: "biomarker-2027-01.1", published: "biomarker-2027-01.3", cohort: null });
});

test("an earlier version is known to be superseded from the version the center returns, whatever reason it gave for refusing", async () => {
  const { staleness } = await import("../site/offers.js");
  const shown = { records: snapshot("biomarker") };
  const live = published("biomarker");
  assert.equal(staleness(shown, snapshot("biomarker"), NOW), null);
  assert.equal(staleness(shown, live, NOW), "superseded");
  assert.equal(staleness(shown, { ...live, trials: live.trials.filter((t) => t.nct !== "NCT07100080") }, NOW), "superseded");
  assert.equal(staleness(shown, { ...live, trials: live.trials.map((t) => ({ ...t, requests: "disabled" })) }, NOW), "superseded");
  assert.equal(staleness(shown, { ...live, valid_until: "2026-11-30" }, NOW), "expired");
  assert.equal(staleness(shown, { ...snapshot("biomarker"), valid_until: "2026-11-30" }, NOW), "expired");
});

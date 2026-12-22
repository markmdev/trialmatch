import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson } from "./support.js";
import { prepared } from "../scripts/bundles.js";
import { readProposal } from "../publisher/offer.js";
import { MemoryLedger, handleApi } from "../publisher/api.js";
import { offersFrom, requestProblem } from "../site/offers.js";

const CENTERS = ["thoracic", "biomarker", "regional"];
const ORIGIN = "https://center.test";
const JUDGING = [
  ["2026-12-02T09:00:00Z", "today"],
  ["2027-01-11T23:59:00Z", "submission close"],
  ["2027-01-18T12:00:00Z", "judging"],
  ["2027-01-19T00:59:00Z", "judging end, 02:00 Madrid"],
];
const AFTER = "2027-02-01T00:00:01Z";

const PREPARED = prepared(readJson("origins.example.json"));
const records = (id) => PREPARED.centers.find((c) => c.id === id).records;

function proposalFor(recs) {
  return {
    contract: "trialmatch-offer/v1",
    records_version: recs.records_version,
    offers: recs.trials.flatMap((t) => t.cohorts.map((c) => {
      const memo = recs.memo.find((m) => m.text.includes(t.nct));
      return { nct: t.nct, cohort_id: c.cohort_id, status: c.status, slots_open: c.slots_open, stipend: c.stipend, first_visit: c.first_visit, evidence: [{ memo_id: memo.id, quote: memo.text }] };
    })),
  };
}

function slotRequest(recs) {
  const trial = recs.trials.find((t) => t.cohorts.some((c) => c.status === "open"));
  const cohort = trial.cohorts.find((c) => c.status === "open");
  const body = { offer_id: `${recs.center.id}:${trial.nct}:${cohort.cohort_id}`, offer_version: recs.records_version, slot_id: `${cohort.cohort_id}@${cohort.first_visit}`, request_nonce: crypto.randomUUID() };
  return new Request(`${ORIGIN}/api/prescreen-requests`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) });
}

test("every test center's records stay valid through the end of judging, and every first visit is still ahead then", () => {
  for (const id of CENTERS) {
    const recs = records(id);
    assert.ok(recs.valid_until >= "2027-01-31", id);
    for (const c of recs.trials.flatMap((t) => t.cohorts).filter((c) => c.status === "open")) assert.ok(c.first_visit > "2027-01-19", `${id} ${c.cohort_id} ${c.first_visit}`);
  }
});

for (const [at, label] of JUDGING) {
  test(`${label} (${at}): each center accepts every published offer and records a slot request`, async () => {
    const now = new Date(at);
    for (const id of CENTERS) {
      const recs = records(id);
      const read = readProposal(proposalFor(recs), recs, { now });
      assert.equal(read.offers.length, recs.trials.flatMap((t) => t.cohorts).length, `${id}: ${read.refusals.join("; ")}`);
      const ledger = new MemoryLedger();
      const answer = await handleApi(slotRequest(recs), { ledger, records: async () => recs, now: () => now });
      assert.equal(answer.status, 201, `${id}: ${JSON.stringify(await answer.clone().json())}`);
      assert.equal(await ledger.count(), 1);
    }
  });

  test(`${label} (${at}): the prepared screen keeps open cohorts requestable`, () => {
    const now = new Date(at);
    for (const id of CENTERS) {
      const offers = offersFrom(records(id), now);
      assert.ok(offers.every((o) => !o.historical), id);
      const open = offers.filter((o) => o.cohort.status === "open");
      assert.ok(open.length && open.every((o) => o.requestable), id);
      assert.equal(requestProblem(open[0], records(id), now), null);
    }
  });
}

test("after the records expire, offers are refused, slot requests are refused with no ledger write, and the prepared screen is historical", async () => {
  const now = new Date(AFTER);
  for (const id of CENTERS) {
    const recs = records(id);
    const read = readProposal(proposalFor(recs), recs, { now });
    assert.equal(read.offers.length, 0, id);
    assert.match(read.refusals[0], /expired/);
    const ledger = new MemoryLedger();
    const answer = await handleApi(slotRequest(recs), { ledger, records: async () => recs, now: () => now });
    assert.equal(answer.status, 422);
    assert.equal(await ledger.count(), 0);
    const offers = offersFrom(recs, now);
    assert.ok(offers.every((o) => o.historical && !o.requestable), id);
    assert.match(requestProblem(offers[0], recs, now), /expired/);
  }
});

test("a center that republishes a newer version makes an older prepared offer refusable before any window opens", () => {
  const recs = records("thoracic");
  const [offer] = offersFrom(recs, new Date(JUDGING[0][0]));
  assert.match(requestProblem(offer, { ...recs, records_version: `${recs.records_version}-next` }, new Date(JUDGING[0][0])), /This listing has changed.*current slots/);
});

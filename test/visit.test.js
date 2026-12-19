import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson } from "./support.js";
import { centerFiles, prepared } from "../scripts/bundles.js";
import { readProposal, requestBlock, visitPassed } from "../publisher/offer.js";
import { MemoryLedger, handleApi } from "../publisher/api.js";
import { offerAction, offersFrom, slotRequestPlan } from "../site/offers.js";

const ORIGINS = readJson("origins.example.json");
const CENTERS = ["thoracic", "biomarker", "regional"];
const JUDGING_CLOCK = new Date("2027-01-19T00:30:00Z");
const SOURCES = {
  published: (id) => centerFiles(id, ORIGINS).records,
  prepared: (id) => prepared(ORIGINS).centers.find((c) => c.id === id).records,
};
const BRIDGE = "/bridge/action-bridge";
const liveCopy = (id, records) => ({ origin: ORIGINS[id], records, manifest: { actions: { version: 1, bridge: BRIDGE } } });
const requestFor = (offer) => ({ offer_id: offer.offer_id, offer_version: offer.offer_version, slot_id: offer.slot_id, request_nonce: crypto.randomUUID() });

async function write(id, records, offer, now) {
  const ledger = new MemoryLedger();
  const request = new Request(`${ORIGINS[id]}/api/prescreen-requests`, { method: "POST", headers: { origin: ORIGINS[id], "content-type": "application/json" }, body: JSON.stringify(requestFor(offer)) });
  const answer = await handleApi(request, { ledger, records: async () => records, now: () => now });
  return { status: answer.status, body: await answer.json(), rows: await ledger.count() };
}

function proposalFor(records) {
  return {
    contract: "trialmatch-offer/v1",
    records_version: records.records_version,
    offers: records.trials.flatMap((t) => t.cohorts.map((c) => {
      const memo = records.memo.find((m) => m.text.includes(t.nct));
      return { nct: t.nct, cohort_id: c.cohort_id, status: c.status, slots_open: c.slots_open, stipend: c.stipend, first_visit: c.first_visit, evidence: [{ memo_id: memo.id, quote: memo.text }] };
    })),
  };
}

for (const [source, recordsOf] of Object.entries(SOURCES)) {
  test(`${source} records at the judging clock: every open cohort's first visit is still ahead, and the card, the preview check and the center's ledger agree on each offer`, async () => {
    for (const id of CENTERS) {
      const records = recordsOf(id);
      for (const offer of offersFrom(records, JUDGING_CLOCK)) {
        const open = offer.cohort.status === "open";
        const label = `${source} ${offer.offer_id} first visit ${offer.cohort.first_visit}`;
        if (open) assert.ok(offer.cohort.first_visit >= "2027-01-19", label);
        const card = offerAction(offer, { records, now: JUDGING_CLOCK });
        const plan = slotRequestPlan(offer, { origin: ORIGINS[id] }, liveCopy(id, records), JUDGING_CLOCK);
        const wrote = await write(id, records, offer, JUDGING_CLOCK);
        assert.equal(card.can, open, label);
        assert.equal(Boolean(plan.bridgeUrl), open, label);
        assert.equal(wrote.status, open ? 201 : 422, `${label}: ${JSON.stringify(wrote.body)}`);
        assert.equal(wrote.rows, open ? 1 : 0, label);
      }
    }
  });
}

test("a first visit that has passed is refused by one rule: on the card, before the preview, in the checked answer and by the center's ledger", async () => {
  const records = SOURCES.published("thoracic");
  const after = new Date("2027-01-23T09:00:00Z");
  const offers = offersFrom(records, after);
  const passed = offers.find((o) => o.cohort.first_visit === "2027-01-21");
  const ahead = offers.find((o) => o.cohort.first_visit === "2027-01-26");

  assert.equal(visitPassed(passed.cohort, after), true);
  assert.equal(visitPassed(ahead.cohort, after), false);
  assert.equal(requestBlock(records, requestFor(passed), after).kind, "visit-passed");
  assert.equal(requestBlock(records, requestFor(ahead), after), null);

  const card = offerAction(passed, { records, now: after });
  assert.deepEqual([card.can, card.kind], [false, "visit-passed"]);
  assert.match(card.why, /first visit on 21 Jan 2027 has passed/i);
  assert.equal(passed.requestable, false);
  assert.equal(offerAction(ahead, { records, now: after }).can, true);

  const plan = slotRequestPlan(passed, { origin: ORIGINS.thoracic }, liveCopy("thoracic", records), after);
  assert.equal(plan.kind, "visit-passed");
  assert.equal(plan.bridgeUrl, undefined);
  assert.match(plan.problem, /21 Jan 2027 has passed[\s\S]*nothing was sent/i);

  const answered = readProposal(proposalFor(records), records, { now: after });
  assert.equal(answered.offers.find((o) => o.offer_id === passed.offer_id).requestable, false);
  assert.equal(answered.offers.find((o) => o.offer_id === ahead.offer_id).requestable, true);

  const refused = await write("thoracic", records, passed, after);
  assert.equal(refused.status, 422);
  assert.match(refused.body.error, /first visit[\s\S]*2027-01-21[\s\S]*passed/i);
  assert.equal(refused.rows, 0);
  assert.equal((await write("thoracic", records, ahead, after)).status, 201);
});

test("a first visit later today can still be requested", async () => {
  const records = SOURCES.published("thoracic");
  const sameDay = new Date("2027-01-21T23:00:00Z");
  const offer = offersFrom(records, sameDay).find((o) => o.cohort.first_visit === "2027-01-21");
  assert.equal(offerAction(offer, { records, now: sameDay }).can, true);
  assert.equal((await write("thoracic", records, offer, sameDay)).status, 201);
});

test("a proposal that lists one cohort twice keeps a single offer and says the repeat was dropped", () => {
  const records = SOURCES.published("thoracic");
  const proposal = proposalFor(records);
  proposal.offers.push(proposal.offers[0]);
  const read = readProposal(proposal, records, { now: JUDGING_CLOCK });
  assert.equal(read.offers.length, 3);
  assert.equal(new Set(read.offers.map((o) => o.offer_id)).size, 3);
  assert.equal(read.ok, false);
  assert.deepEqual(read.missing, []);
  assert.match(read.refusals.join(" · "), /NCT07087223 phase-ii is listed more than once; the repeat was ignored/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { liveTally, receiptLabel, resultApplies, unchangedText } from "../site/offers.js";

const AT = Date.parse("2027-01-12T10:00:00Z");
const center = (id, source, shown, status = shown ? (source === "live" ? "live" : "prepared") : "unavailable") => ({ id, source, shown, status, at: AT });
const PUBLISHED = "2026-12-02";
const NONE = new Set();

test("the private receipt is labelled from the offers actually shown", () => {
  assert.equal(receiptLabel([center("a", "prepared", true), center("b", "prepared", true), center("c", "prepared", true)], NONE, PUBLISHED), "Prepared receipt · published 2 Dec 2026 · no agent called");
  assert.match(receiptLabel([center("a", "prepared", true), center("b", "live", true), center("c", "prepared", true)], new Set(["b"]), PUBLISHED), /^Live · 1 of 3 centers answered · \d{2}:\d{2}$/);
  assert.match(receiptLabel([center("a", "live", true), center("b", "live", false), center("c", "prepared", true)], new Set(["a", "b"]), PUBLISHED), /^Live · 1 of 3 centers answered · 1 unavailable · \d{2}:\d{2}$/);
});

test("a center whose live answer is gone no longer counts as live on the private receipt", () => {
  const label = receiptLabel([center("a", "prepared", true), center("b", "live", false), center("c", "prepared", true)], new Set(["b"]), PUBLISHED);
  assert.doesNotMatch(label, /Live/);
  assert.equal(label, "Prepared receipt · published 2 Dec 2026 · no live answer");
});

test("a center that was never asked and shows no offers is not counted on the private receipt or in the live summary", () => {
  const asked = new Set(["a", "b", "c"]);
  const remembered = { id: "remembered-https://node.example", source: "added", shown: false, status: "remembered", records: null };
  const addedNotAsked = { id: "added-node", source: "added", shown: false, status: "added", records: {} };
  const centers = [center("a", "live", true), center("b", "live", true), center("c", "live", true), remembered, addedNotAsked];
  assert.match(receiptLabel(centers, asked, PUBLISHED), /^Live · 3 of 3 centers answered · \d{2}:\d{2}$/);
  const tally = liveTally(centers, asked);
  assert.deepEqual([tally.asked.length, tally.answered.length, tally.down.length], [3, 3, 0]);
  const partial = liveTally([center("a", "live", true), center("b", "live", false), remembered], new Set(["a", "b"]));
  assert.deepEqual([partial.asked.length, partial.answered.length, partial.down.length], [2, 1, 1]);
});

test("the no-change line names what the answer was compared with", () => {
  assert.equal(unchangedText([{ comparedWith: "prepared" }, { comparedWith: "prepared" }]), "No change from the prepared receipt");
  assert.equal(unchangedText([{ comparedWith: "live" }]), "No change since the last live answer");
  assert.equal(unchangedText([{ comparedWith: "live" }, { comparedWith: "prepared" }]), "No change since each center's last answer");
});

test("a refusal belongs to the offer version and slot it was checked for", () => {
  const refusal = { status: "refused", about: { offer_id: "biomarker:NCT07100080:cohort-b", offer_version: "biomarker-2027-01.1", slot_id: "cohort-b@2027-01-20" } };
  assert.equal(resultApplies(refusal, { offer_id: "biomarker:NCT07100080:cohort-b", offer_version: "biomarker-2027-01.1", slot_id: "cohort-b@2027-01-20" }), true);
  assert.equal(resultApplies(refusal, { offer_id: "biomarker:NCT07100080:cohort-b", offer_version: "biomarker-2027-01.3", slot_id: "cohort-b@2027-01-22" }), false);
  assert.equal(resultApplies(refusal, { offer_id: "biomarker:NCT07100080:cohort-b", offer_version: "biomarker-2027-01.1", slot_id: "cohort-b@2027-01-22" }), false);
});

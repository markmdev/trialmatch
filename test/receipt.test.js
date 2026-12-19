import { test } from "node:test";
import assert from "node:assert/strict";
import { receiptLabel, resultApplies, unchangedText } from "../site/offers.js";

const AT = Date.parse("2027-01-12T10:00:00Z");
const center = (source, shown, status = shown ? (source === "live" ? "live" : "prepared") : "unavailable") => ({ source, shown, status, at: AT });
const PUBLISHED = "2026-12-02";

test("the private receipt is labelled from the offers actually shown", () => {
  assert.equal(receiptLabel([center("prepared", true), center("prepared", true), center("prepared", true)], PUBLISHED), "Prepared receipt · published 2 Dec 2026 · no agent called");
  assert.match(receiptLabel([center("prepared", true), center("live", true), center("prepared", true)], PUBLISHED), /^Live · 1 of 3 centers answered · \d{2}:\d{2}$/);
  assert.match(receiptLabel([center("live", true), center("live", false), center("prepared", true)], PUBLISHED), /^Live · 1 of 3 centers answered · 1 unavailable · \d{2}:\d{2}$/);
});

test("a center whose live answer is gone no longer counts as live on the private receipt", () => {
  const label = receiptLabel([center("prepared", true), center("live", false), center("prepared", true)], PUBLISHED);
  assert.doesNotMatch(label, /Live/);
  assert.equal(label, "Prepared receipt · published 2 Dec 2026 · no live answer");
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

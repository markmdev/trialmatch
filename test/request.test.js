import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson } from "./support.js";
import { prepared } from "../scripts/bundles.js";
import { offersFrom, slotRequestPlan } from "../site/offers.js";

const NOW = new Date("2027-01-12T10:00:00Z");
const center = { origin: "https://thoracic.test", link: "https://thoracic.test/thoracic_cohorts" };
const records = prepared(readJson("origins.example.json")).centers.find((c) => c.id === "thoracic").records;
const offer = offersFrom(records, NOW)[0];
const live = (bridge) => ({ origin: center.origin, records, manifest: { actions: { version: 1, bridge } } });

test("a center's own bridge page is the only window a slot request may open", () => {
  assert.deepEqual(slotRequestPlan(offer, center, live("/bridge/action-bridge"), NOW), { bridgeUrl: "https://thoracic.test/bridge/action-bridge" });
});

test("a manifest that points its bridge at another origin is refused before any preview or window", () => {
  for (const bridge of ["https://elsewhere.test/bridge/action-bridge", "//elsewhere.test/bridge", "javascript:alert(1)", "https://user:pw@thoracic.test/bridge"]) {
    const plan = slotRequestPlan(offer, center, live(bridge), NOW);
    assert.equal(plan.bridgeUrl, undefined, bridge);
    assert.match(plan.problem, /thoracic\.test/, bridge);
  }
});

test("a center without a request bridge, or with expired records, is refused before any preview", () => {
  assert.match(slotRequestPlan(offer, center, { origin: center.origin, records, manifest: {} }, NOW).problem, /no slot requests/);
  assert.match(slotRequestPlan(offer, center, live("/bridge/action-bridge"), new Date("2027-02-01T00:00:00Z")).problem, /expired/);
});

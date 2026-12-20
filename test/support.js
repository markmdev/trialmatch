import { readFileSync } from "node:fs";
import { prepared } from "../scripts/bundles.js";
import { offerId } from "../publisher/offer.js";

export const readJson = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
export const frozen = (nct) => readJson(`data/frozen/${nct}.json`);

export const apiStudy = (record) => ({
  protocolSection: {
    identificationModule: { nctId: record.nct, briefTitle: record.title },
    statusModule: { overallStatus: record.status, lastUpdatePostDateStruct: { date: record.version_date } },
    designModule: { studyType: record.study_type, phases: record.phases },
    conditionsModule: { conditions: record.conditions },
    eligibilityModule: { eligibilityCriteria: record.eligibility, minimumAge: record.minimum_age, sex: record.sex },
  },
});

export function merge(base, patch) {
  if (patch === null) return undefined;
  if (Array.isArray(patch) || typeof patch !== "object") return patch;
  const out = { ...(base ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    const merged = merge(base?.[key], value);
    if (merged === undefined) delete out[key];
    else out[key] = merged;
  }
  return out;
}

export const allConfirmed = (candidates) => new Map(candidates.map((c) => [c.id, c]));

export function demoOffers() {
  const data = prepared(readJson("origins.example.json"));
  const rulesets = new Map(data.rulesets.map((r) => [r.nct, r]));
  let n = 0;
  const offers = data.centers.flatMap((c) => c.records.trials.flatMap((trial) => trial.cohorts.map((cohort) => ({
    n: ++n, offer_id: offerId(c.records.center.id, trial.nct, cohort.cohort_id), center: { id: c.records.center.id, name: c.records.center.name },
    nct: trial.nct, short: trial.short, cohort, registry_version: trial.registry_version,
  }))));
  return { offers, rulesets };
}

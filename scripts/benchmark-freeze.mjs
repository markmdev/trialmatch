import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { profileFor } from "../benchmark/profiles.js";
import { MODEL, systemPrompt } from "../benchmark/protocol.js";

const SEED = "trialmatch-results-profiles-2026-12-02";
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

const holdout = JSON.parse(read("data/holdout-50.json"));
const profiles = [];
for (const trial of holdout.records) for (let i = 0; i < 3; i++) profiles.push(await profileFor(trial, i, SEED));

const body = { seed: SEED, generator: "benchmark/profiles.js", holdout_manifest_sha256: holdout.manifest_sha256, profiles };
writeFileSync(new URL("../data/benchmark/profiles.json", import.meta.url), `${JSON.stringify(body, null, 1)}\n`);

const lock = {
  registered_at: new Date().toISOString(),
  holdout_manifest_sha256: holdout.manifest_sha256,
  profiles_sha256: sha256(read("data/benchmark/profiles.json")),
  stress_sha256: sha256(read("data/benchmark/stress.json")),
  system_prompt_sha256: sha256(systemPrompt()),
  model: MODEL,
  budget_usd: 0.3,
  arms: {
    raw: "The pinned model reads the public eligibility text and the synthetic profile and answers in the three-verdict vocabulary. Unparseable answers count as 'Needs oncologist check' and are reported separately.",
    hybrid: "criteria-kit compiles the public text once per trial (commit 5573241 rules) and screens each profile locally. Main pairs use screen(); stress pairs use screenSpan() on the quoted criterion.",
  },
  oracle: "Two independent reviewers label every pair from the full clauses, blind to both arms, using benchmark/protocol.js. Disagreements are adjudicated by reading the clauses; anything still open is labelled 'Needs oncologist check' and listed.",
  metrics: {
    false_clear_rate: "arm says clear on an oracle conflict / oracle conflicts",
    false_conflict_rate: "arm says conflict on an oracle clear / oracle clears",
    clear_precision: "oracle clear among arm clears",
    coverage: "arm non-abstentions / all pairs",
    unknown_rate: "arm abstentions / all pairs",
    clear_yield: "arm clears on oracle clears / oracle clears",
    caught_baseline_false_clears: "pairs where the raw arm said clear on an oracle conflict, split into hybrid blocked (conflict), abstained (unknown) and still false cleared (clear)",
    false_clears_on_oracle_unknown: "reported separately",
    intervals: "95% percentile intervals from 2,000 trial-cluster bootstrap resamples, seeded",
  },
};
writeFileSync(new URL("../data/benchmark/lock.json", import.meta.url), `${JSON.stringify(lock, null, 1)}\n`);
console.log(JSON.stringify({ profiles: profiles.length, profiles_sha256: lock.profiles_sha256, stress_sha256: lock.stress_sha256, prompt: lock.system_prompt_sha256 }, null, 1));

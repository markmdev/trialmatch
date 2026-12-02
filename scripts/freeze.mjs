import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { publicRecord } from "../site/registry.js";

const ids = process.argv.slice(2);
if (!ids.length) throw new Error("Usage: node scripts/freeze.mjs NCT01234567 [...]");
const fetchedAt = new Date().toISOString();
for (const id of ids) {
  const response = await fetch(`https://clinicaltrials.gov/api/v2/studies/${id}`, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`${id}: ClinicalTrials.gov answered ${response.status}`);
  const record = publicRecord(await response.json());
  const frozen = { ...record, fetched_at: fetchedAt, eligibility_sha256: createHash("sha256").update(record.eligibility).digest("hex") };
  writeFileSync(new URL(`../data/frozen/${id}.json`, import.meta.url), `${JSON.stringify(frozen, null, 1)}\n`);
  console.log(`${id}: ${record.status} · ${record.eligibility.length} chars · updated ${record.last_update}`);
}

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { publicRecord } from "../site/registry.js";

const SEED = "trialmatch-a2-holdout-2026-12-02";
const POOL_PER_QUERY = 300;
const STRATA = [
  { id: "lung", query: "lung cancer", take: 10, match: /\blung\b|nsclc|\bsclc\b/i },
  { id: "breast", query: "breast cancer", take: 10, match: /\bbreast\b/i },
  { id: "colorectal", query: "colorectal cancer", take: 10, match: /colorectal|\bcolon\b|\brectal\b|\brectum\b/i },
  { id: "melanoma", query: "melanoma", take: 10, match: /melanoma/i },
  { id: "prostate", query: "prostate cancer", take: 5, match: /prostat/i },
  { id: "ovarian", query: "ovarian cancer", take: 5, match: /\bovar(?:y|ian)\b/i },
];
const ADVANCED = "AREA[StudyType]INTERVENTIONAL AND AREA[DesignPrimaryPurpose]TREATMENT";
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

const excludeFile = process.argv[2];
const seen = new Set(readFileSync(excludeFile, "utf8").match(/NCT\d{8}/g));

async function pool(stratum) {
  const studies = [];
  let pageToken = "";
  while (studies.length < POOL_PER_QUERY) {
    const params = new URLSearchParams({ "query.cond": stratum.query, "filter.overallStatus": "RECRUITING", "filter.advanced": ADVANCED, sort: "LastUpdatePostDate:desc", pageSize: "100" });
    if (pageToken) params.set("pageToken", pageToken);
    const response = await fetch(`https://clinicaltrials.gov/api/v2/studies?${params}`, { headers: { accept: "application/json" } });
    if (!response.ok) throw new Error(`${stratum.id}: ClinicalTrials.gov answered ${response.status}`);
    const data = await response.json();
    studies.push(...data.studies);
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return studies.slice(0, POOL_PER_QUERY);
}

const strataMatched = (conditions) => STRATA.filter((s) => conditions.some((c) => s.match.test(c))).map((s) => s.id);
const fetchedAt = new Date().toISOString();
const picked = new Set();
const records = [];
const frame = [];
for (const stratum of STRATA) {
  const studies = await pool(stratum);
  const eligible = studies.map(publicRecord).filter((r) => {
    const matched = strataMatched(r.conditions);
    return r.status === "RECRUITING" && r.study_type === "INTERVENTIONAL" && r.eligibility.trim().length > 0
      && matched.length === 1 && matched[0] === stratum.id && !seen.has(r.nct) && !picked.has(r.nct);
  });
  const ordered = eligible.map((r) => ({ r, key: sha256(`${SEED}:${r.nct}`) })).sort((a, b) => a.key.localeCompare(b.key)).map((x) => x.r);
  const draw = ordered.slice(0, stratum.take);
  if (draw.length < stratum.take) throw new Error(`${stratum.id}: only ${draw.length} eligible records`);
  for (const r of draw) {
    picked.add(r.nct);
    records.push({ stratum: stratum.id, ...r, fetched_at: fetchedAt, eligibility_sha256: sha256(r.eligibility) });
  }
  frame.push({ stratum: stratum.id, query: stratum.query, pool: studies.length, eligible: eligible.length, drawn: draw.map((r) => r.nct) });
}

const manifest = records.map((r) => `${r.nct}:${r.eligibility_sha256}`).join("\n");
const holdout = {
  purpose: "Blind A2 holdout and /results benchmark set. Frozen before any Day-2 compiler change. Not used to write compiler rules.",
  frozen_at: fetchedAt,
  seed: SEED,
  frame: {
    source: "ClinicalTrials.gov API v2 /studies",
    filter: { overallStatus: "RECRUITING", advanced: ADVANCED, sort: "LastUpdatePostDate:desc", pool_per_query: POOL_PER_QUERY },
    stratum_rule: "A record joins a stratum only if its own conditions list matches that stratum and no other of the six patterns.",
    draw_rule: "Order eligible pool records by sha256(seed:NCT) ascending and take the first N per stratum (10 each; prostate and ovarian 5 each).",
    excluded: `Every NCT ID in the Day-1 repository, its proof output and the Day-1 review and report evidence (${seen.size} IDs).`,
    strata: frame,
  },
  manifest_sha256: sha256(manifest),
  records,
};
writeFileSync(new URL("../data/holdout-50.json", import.meta.url), `${JSON.stringify(holdout, null, 1)}\n`);
writeFileSync(new URL("../data/holdout-50.sha256", import.meta.url), `${holdout.manifest_sha256}  manifest (NCT:eligibility_sha256 per line, in file order)\n`);
console.log(JSON.stringify({ frozen_at: fetchedAt, records: records.length, manifest_sha256: holdout.manifest_sha256, strata: frame.map((f) => `${f.stratum}: pool ${f.pool}, eligible ${f.eligible}, drew ${f.drawn.length}`) }, null, 1));

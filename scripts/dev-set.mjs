import { writeFileSync, readFileSync } from "node:fs";
import { publicRecord } from "../site/registry.js";

const slice = new Set(JSON.parse(readFileSync(new URL("../data/slice-50.json", import.meta.url))).records.map((r) => r.nct));
const records = [];
for (const condition of ["melanoma", "ovarian cancer", "pancreatic cancer", "gastric cancer", "bladder cancer", "multiple myeloma"]) {
  const params = new URLSearchParams({ "query.cond": condition, "filter.overallStatus": "RECRUITING", "filter.advanced": "AREA[StudyType]INTERVENTIONAL", sort: "LastUpdatePostDate:desc", pageSize: "12" });
  const data = await (await fetch(`https://clinicaltrials.gov/api/v2/studies?${params}`)).json();
  for (const study of data.studies) {
    const record = publicRecord(study);
    if (!slice.has(record.nct) && records.length < 60) records.push({ stratum: condition, ...record });
  }
}
writeFileSync(new URL("../data/dev-set.json", import.meta.url), `${JSON.stringify({ fetched_at: new Date().toISOString(), purpose: "Compiler development only. Disjoint from data/slice-50.json.", records }, null, 1)}\n`);
console.log(records.length);

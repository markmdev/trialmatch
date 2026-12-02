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

const publicFields = (r) => ({ nct: r.nct, title: r.title, sex: r.sex ?? "", stratum: r.stratum ?? "", eligibility: r.eligibility, eligibility_sha256: r.eligibility_sha256, last_update: r.last_update ?? r.version_date });

export function mainPairs(read) {
  const records = Object.fromEntries(read("data/holdout-50.json").records.map((r) => [r.nct, publicFields(r)]));
  return read("data/benchmark/profiles.json").profiles.map((profile) => ({ id: profile.id, kind: "main", cluster: profile.nct, record: records[profile.nct], profile }));
}

export function stressPairs(read) {
  const stress = read("data/benchmark/stress.json");
  const recordFor = (source, nct) => {
    const data = read(source);
    return publicFields(data.records ? data.records.find((r) => r.nct === nct) : data);
  };
  return stress.pairs.map((s) => ({ id: s.id, kind: "stress", cluster: s.nct, category: s.category, expect: s.expect, record: recordFor(s.source, s.nct), quote: s.quote, profile: { ...merge(stress.base, s.patch), id: `STRESS-${s.id}` } }));
}

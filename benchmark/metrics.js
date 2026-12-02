import { seeded } from "./profiles.js";

export const STATES = ["conflict", "unknown", "clear"];

export function confusion(rows, arm) {
  const matrix = Object.fromEntries(STATES.map((o) => [o, Object.fromEntries(STATES.map((a) => [a, 0]))]));
  for (const row of rows) matrix[row.oracle][row[arm]]++;
  return matrix;
}

const ratio = (num, den) => ({ num, den, value: den ? num / den : null });

export const percent = (r) => (r.value === null ? "N/A" : `${Number((r.value * 100).toFixed(1))}%`);
export const share = (r) => `${r.num}/${r.den} (${percent(r)})`;
export const fraction = (r) => `${r.num}/${r.den}`;

export const figures = (r) => ({
  conflicts_right: fraction(r.conflict_precision),
  false_clears: fraction(r.false_clear),
  to_review: percent(r.unknown_rate),
  conflicts_found: share(r.conflict_recall),
  clear_calls: r.clear_precision.den,
});

export function scoreRows(data, hybridRuns) {
  const hybrid = new Map(hybridRuns.map((h) => [h.pair, h]));
  const raw = new Map(data.raw.receipts.map((r) => [r.pair, r]));
  return data.pairs.map((p) => ({
    pair: p.id, kind: p.kind, cluster: p.cluster, category: p.category, quote: p.quote,
    oracle: data.oracle.labels[p.id].label,
    raw: raw.get(p.id)?.verdict ?? "unknown", raw_reason: raw.get(p.id)?.reason ?? "No recorded answer",
    hybrid: hybrid.get(p.id).verdict, hybrid_why: hybrid.get(p.id).why,
  }));
}

export function rates(rows, arm) {
  const count = (test) => rows.filter(test).length;
  const armClears = count((r) => r[arm] === "clear");
  return {
    false_clear: ratio(count((r) => r[arm] === "clear" && r.oracle === "conflict"), count((r) => r.oracle === "conflict")),
    false_conflict: ratio(count((r) => r[arm] === "conflict" && r.oracle === "clear"), count((r) => r.oracle === "clear")),
    clear_precision: ratio(count((r) => r[arm] === "clear" && r.oracle === "clear"), armClears),
    conflict_precision: ratio(count((r) => r[arm] === "conflict" && r.oracle === "conflict"), count((r) => r[arm] === "conflict")),
    coverage: ratio(count((r) => r[arm] !== "unknown"), rows.length),
    unknown_rate: ratio(count((r) => r[arm] === "unknown"), rows.length),
    clear_yield: ratio(count((r) => r[arm] === "clear" && r.oracle === "clear"), count((r) => r.oracle === "clear")),
    conflict_recall: ratio(count((r) => r[arm] === "conflict" && r.oracle === "conflict"), count((r) => r.oracle === "conflict")),
    false_clears_on_oracle_unknown: ratio(count((r) => r[arm] === "clear" && r.oracle === "unknown"), count((r) => r.oracle === "unknown")),
  };
}

export function caught(rows) {
  const misses = rows.filter((r) => r.raw === "clear" && r.oracle === "conflict");
  return {
    denominator: misses.length,
    blocked: misses.filter((r) => r.hybrid === "conflict").length,
    abstained: misses.filter((r) => r.hybrid === "unknown").length,
    still_false_cleared: misses.filter((r) => r.hybrid === "clear").length,
    pairs: misses.map((r) => r.pair),
  };
}

export async function clusterIntervals(rows, arms, { resamples = 2000, seed = "trialmatch-results-bootstrap" } = {}) {
  const rand = await seeded(seed);
  const clusters = [...new Set(rows.map((r) => r.cluster))];
  const byCluster = new Map(clusters.map((c) => [c, rows.filter((r) => r.cluster === c)]));
  const samples = Object.fromEntries(arms.map((arm) => [arm, {}]));
  for (let i = 0; i < resamples; i++) {
    const drawn = Array.from({ length: clusters.length }, () => byCluster.get(clusters[Math.floor(rand() * clusters.length)])).flat();
    for (const arm of arms) {
      for (const [name, r] of Object.entries(rates(drawn, arm))) {
        if (r.value === null) continue;
        (samples[arm][name] ??= []).push(r.value);
      }
    }
  }
  const out = {};
  for (const arm of arms) {
    out[arm] = {};
    for (const [name, values] of Object.entries(samples[arm])) {
      values.sort((a, b) => a - b);
      out[arm][name] = { low: values[Math.floor(0.025 * (values.length - 1))], high: values[Math.ceil(0.975 * (values.length - 1))], resamples: values.length };
    }
  }
  return { clusters: clusters.length, resamples, seed, intervals: out };
}

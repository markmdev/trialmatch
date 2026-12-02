import { mainPairs, stressPairs } from "./pairs.js";

export function resultsData(read) {
  const pairs = [...mainPairs(read), ...stressPairs(read)];
  const records = Object.fromEntries(pairs.map((p) => [p.cluster, p.record]));
  const oracle = read("data/benchmark/oracle.json");
  const raw = read("data/benchmark/raw-receipts.json");
  const audit = read("data/holdout-50-audit.json");
  const holdout = read("data/holdout-50.json");
  const profiles = read("data/benchmark/profiles.json");
  return {
    contract: "trialmatch-results/v1",
    pairs: pairs.map(({ record, expect, ...pair }) => pair),
    records,
    oracle: { method: oracle.method, agreement: oracle.agreement, labels: Object.fromEntries(Object.entries(oracle.labels).map(([id, l]) => [id, { label: l.label, source: l.source }])) },
    raw: {
      recorded_on: raw.recorded_on,
      model: raw.model,
      settled_usd: raw.settled_usd,
      unparsed: raw.receipts.filter((r) => !r.parsed).length,
      receipts: raw.receipts.map((r) => ({ pair: r.pair, verdict: r.verdict, reason: r.reason, deciding: r.deciding, request_id: r.request_id, model: r.model_returned, cost_usd: r.cost_usd })),
    },
    lock: read("data/benchmark/lock.json"),
    holdout: { frozen_at: holdout.frozen_at, manifest_sha256: holdout.manifest_sha256 },
    profiles_seed: profiles.seed,
    compiler: { ...audit.summary, blind_run_at: audit.blind_run_at, compiler_commit: audit.compiler_commit, auditor: audit.auditor },
  };
}

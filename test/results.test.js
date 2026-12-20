import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resultsData } from "../benchmark/bundle.js";
import { runHybrid } from "../benchmark/hybrid.js";
import { caught, figures, rates, scoreRows, share } from "../benchmark/metrics.js";
import { plannerBundle } from "../scripts/bundles.js";
import { readJson } from "./support.js";

const BANNED = /\bbooked\b|ELIGIBLE|VERIFIED MATCH|HIPAA compliant|Not a Medical Device|appointment confirmed/i;
const OVERCLAIM = /\bnever\b|every conflict|always right|guarantee/i;

const recompute = () => {
  const data = resultsData(readJson);
  const rows = scoreRows(data, runHybrid(data.pairs.map((p) => ({ ...p, record: data.records[p.cluster] }))));
  return { main: rows.filter((r) => r.kind === "main"), stress: rows.filter((r) => r.kind === "stress") };
};

test("frozen benchmark: the hybrid's headline figures recompute to the published numbers", () => {
  const { main } = recompute();
  const hybrid = rates(main, "hybrid");
  assert.equal(main.length, 150);
  assert.equal(share(hybrid.false_clear), "0/98 (0%)");
  assert.equal(share(hybrid.conflict_precision), "33/33 (100%)");
  assert.equal(share(hybrid.conflict_recall), "33/98 (33.7%)");
  assert.equal(share(hybrid.unknown_rate), "117/150 (78%)");
  assert.deepEqual(hybrid.clear_precision, { num: 0, den: 0, value: null });
  assert.equal(share(hybrid.clear_precision), "0/0 (N/A)");
});

test("frozen benchmark: the page's lead figures and their cost come from the recomputed rule-compiler rates", () => {
  const { main } = recompute();
  assert.deepEqual(figures(rates(main, "hybrid")), {
    conflicts_right: "33/33",
    false_clears: "0/98",
    to_review: "78%",
    conflicts_found: "33/98 (33.7%)",
    clear_calls: 0,
  });
});

test("frozen benchmark: the raw model's figures and its seven false clears, all caught by abstaining", () => {
  const { main } = recompute();
  const raw = rates(main, "raw");
  assert.equal(share(raw.false_clear), "7/98 (7.1%)");
  assert.equal(share(raw.conflict_precision), "82/94 (87.2%)");
  assert.equal(share(raw.conflict_recall), "82/98 (83.7%)");
  assert.equal(share(raw.unknown_rate), "23/150 (15.3%)");
  const c = caught(main);
  assert.deepEqual([c.denominator, c.abstained, c.blocked, c.still_false_cleared], [7, 7, 0, 0]);
});

test("frozen benchmark: the stress set is a separate 15-pair clause-level set", () => {
  const { stress } = recompute();
  const right = (arm) => stress.filter((r) => r[arm] === r.oracle).length;
  assert.deepEqual([stress.length, right("hybrid"), right("raw")], [15, 13, 11]);
});

test("results page copy makes no absolute claim and no banned clinical wording", () => {
  for (const file of ["site/results.html", "site/results.js"]) {
    const copy = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(copy, OVERCLAIM, file);
    assert.doesNotMatch(copy, BANNED, file);
  }
});

test("shared style.css scopes planner sample chips so status chips on /results and /conformance stay intact", () => {
  const css = readFileSync(new URL("../site/style.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /(^|[\n{,]\s*)\.chip(?=[\s:.,{])/);
  assert.match(css, /\.planner-row \.chip\s*\{/);
});

test("the public bundle ships only the benchmark modules the results page loads, and every first-party module it ships resolves its imports", () => {
  const files = plannerBundle(readJson("origins.example.json"));
  const shipped = [...files.keys()].filter((path) => path.startsWith("public/benchmark/")).sort();
  assert.deepEqual(shipped, ["hybrid.js", "metrics.js", "protocol.js", "seeded.js"].map((name) => `public/benchmark/${name}`));
  const own = [...files].filter(([path]) => /^public\/(site|benchmark|vault|criteria-kit|bridge|publisher)\/.+\.js$/.test(path));
  assert.ok(own.length > 30);
  for (const [path, body] of own) {
    for (const [, spec] of String(body).matchAll(/(?:from|import\()\s*"(\.{1,2}\/[^"]+)"/g)) {
      const target = new URL(spec, `file:///${path}`).pathname.slice(1);
      assert.ok(files.has(target), `${path} imports ${spec}, which the bundle does not ship`);
    }
  }
});

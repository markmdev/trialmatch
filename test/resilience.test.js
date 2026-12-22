import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson } from "./support.js";
import { centerFiles, prepared } from "../scripts/bundles.js";
import { CenterFailure, asFailure, askCenter, failureText, openCenter } from "../site/centers.js";
import { fullDate } from "../site/dates.js";
import { offerAction, offersFrom, slotRequestPlan } from "../site/offers.js";

const ORIGINS = readJson("origins.example.json");
const NOW = new Date("2027-01-12T10:00:00Z");
const ORIGIN = ORIGINS.thoracic;
const LINK = `${ORIGIN}/thoracic_cohorts`;
const built = centerFiles("thoracic", ORIGINS);
const MANIFEST = JSON.parse(built.files.get("public/agent-manifest.json"));
const RECORDS = built.records;
const RAW = /TypeError|SyntaxError|AbortError|TimeoutError|Failed to fetch|Unexpected token|is not valid JSON|undefined|\bat \w+ \(/;

function center(answers) {
  const asked = [];
  const fetchImpl = async (url, init) => {
    asked.push(String(url));
    const answer = answers[new URL(url).pathname];
    return typeof answer === "function" ? answer(init) : Response.json(answer);
  };
  return { asked, fetchImpl };
}
const healthy = () => ({ "/agent-manifest.json": MANIFEST, "/offers/records.json": RECORDS });
const never = (init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));

async function failureOf(answers, options = {}) {
  const error = await openCenter(LINK, { ...center({ ...healthy(), ...answers }), ...options }).then(() => null, (e) => e);
  assert.ok(error instanceof CenterFailure, `expected a center failure, got ${error}`);
  return error;
}

test("every date a visitor reads carries its four-digit year", () => {
  assert.equal(fullDate("2027-01-21"), "21 Jan 2027");
  assert.equal(fullDate("2026-12-02"), "2 Dec 2026");
  assert.equal(fullDate("2025-07-25"), "25 Jul 2025");
  for (const day of ["2027-01-15", "2026-09-10", "2024-05-30", "2027-12-31"]) assert.match(fullDate(day), /^\d{1,2} [A-Z][a-z]+ \d{4}$/, day);
  assert.equal(fullDate(""), "");
  assert.equal(fullDate(undefined), "");
  assert.equal(fullDate("2025-07"), "2025-07");
});

test("a healthy center opens with its manifest and records", async () => {
  const c = center(healthy());
  const opened = await openCenter(LINK, c);
  assert.equal(opened.records.records_version, RECORDS.records_version);
  assert.deepEqual(c.asked, [`${ORIGIN}/agent-manifest.json`, `${ORIGIN}/offers/records.json`]);
});

test("each way a center can fail is named in plain words, never with the browser's exception text", async () => {
  const cases = [
    [{ "/agent-manifest.json": () => { throw new TypeError("Failed to fetch"); } }, "unreachable", "Thoracic Center A could not be reached."],
    [{ "/agent-manifest.json": () => new Response("upstream stack trace at handler (worker.js:42)", { status: 503 }) }, "http", "Thoracic Center A answered with HTTP 503."],
    [{ "/agent-manifest.json": () => new Response("<html>maintenance</html>") }, "unreadable", "Thoracic Center A published a file TrialMatch could not read."],
    [{ "/agent-manifest.json": () => Response.json(null) }, "unreadable", "Thoracic Center A published a file TrialMatch could not read."],
    [{ "/agent-manifest.json": { ...MANIFEST, networks: [] } }, "no-network", "Thoracic Center A publishes no agent network named thoracic_cohorts."],
    [{ "/agent-manifest.json": { ...MANIFEST, offer_contract: { version: "other/v9", records: "./offers/records.json" } } }, "no-contract", "Thoracic Center A doesn't publish a trialmatch-offer/v1 offer contract."],
    [{ "/agent-manifest.json": { ...MANIFEST, offer_contract: { ...MANIFEST.offer_contract, records: "https://elsewhere.test/records.json" } } }, "no-contract", "Thoracic Center A doesn't publish a trialmatch-offer/v1 offer contract."],
    [{ "/offers/records.json": () => new Response("gone", { status: 404 }) }, "http", "Thoracic Center A answered with HTTP 404."],
    [{ "/offers/records.json": { records_version: 7 } }, "unreadable", "Thoracic Center A published a file TrialMatch could not read."],
    [{ "/offers/records.json": { ...RECORDS, trials: "none" } }, "unreadable", "Thoracic Center A published a file TrialMatch could not read."],
  ];
  for (const [answers, kind, said] of cases) {
    const failure = await failureOf(answers);
    assert.equal(failure.kind, kind, said);
    assert.equal(failureText(failure, "Thoracic Center A"), said);
    assert.doesNotMatch(failureText(failure, "Thoracic Center A"), RAW);
  }
});

test("a center that is late is cut off at the deadline and named as late", async () => {
  const started = Date.now();
  const failure = await failureOf({ "/agent-manifest.json": never }, { deadlineMs: 120 });
  assert.equal(failure.kind, "late");
  assert.ok(Date.now() - started < 2000);
  assert.equal(failureText(failure, "Thoracic Center A"), "Thoracic Center A did not answer within 0.1 seconds.");
  const slowBody = await failureOf({ "/offers/records.json": (init) => new Response(new ReadableStream({ start(controller) { init.signal.addEventListener("abort", () => controller.error(init.signal.reason)); } })) }, { deadlineMs: 120 });
  assert.equal(slowBody.kind, "late");
});

test("an address that is not a web address is refused before any request", async () => {
  for (const link of ["not a url", "javascript:alert(1)", "ftp://center.test/x"]) {
    const c = center(healthy());
    const error = await openCenter(link, c).then(() => null, (e) => e);
    assert.equal(error.kind, "bad-link", link);
    assert.deepEqual(c.asked, []);
  }
  assert.equal(failureText(asFailure(new RangeError("boom")), "This center"), "This center is unavailable right now.");
});

function engineFor({ resolveRemote }) {
  return { top: { base: ORIGINS.trialmatch, network: { name: "trialmatch_planner" }, manifest: {} }, resolveRemote };
}
const opened = () => openCenter(LINK, center(healthy()));

test("asking a center whose files never arrive ends at the file deadline and names it late", async () => {
  const pending = openCenter(LINK, { ...center({ "/agent-manifest.json": never }), deadlineMs: 80 });
  const result = await askCenter({ engine: engineFor({ resolveRemote: () => new Promise(() => {}) }), id: "thoracic", link: LINK, opened: pending, deadlineMs: 5000, now: () => NOW });
  assert.equal(result.status, "unavailable");
  assert.equal(result.failure.kind, "late");
  assert.equal(failureText(result.failure, "Thoracic Center A"), "Thoracic Center A did not answer within 0.1 seconds.");
});

test("a center whose agent hangs, throws or answers with an error is unavailable with a plain reason", async () => {
  const hang = await askCenter({ engine: engineFor({ resolveRemote: async () => ({ invoke: () => new Promise(() => {}) }) }), id: "thoracic", link: LINK, opened: opened(), deadlineMs: 120, now: () => NOW });
  assert.deepEqual([hang.status, hang.failure.kind], ["unavailable", "late"]);
  assert.equal(failureText(hang.failure, "Thoracic Center A"), "Thoracic Center A did not answer within 0.1 seconds.");

  const broken = await askCenter({ engine: engineFor({ resolveRemote: async () => { throw new TypeError("Cannot read properties of undefined (reading 'networks')"); } }), id: "thoracic", link: LINK, opened: opened(), now: () => NOW });
  assert.deepEqual([broken.status, broken.failure.kind], ["unavailable", "network"]);

  const errored = await askCenter({ engine: engineFor({ resolveRemote: async () => ({ invoke: async () => "Error from thoracic.test: LLM HTTP 500: {\"error\":\"stack\"}" }) }), id: "thoracic", link: LINK, opened: opened(), now: () => NOW });
  assert.deepEqual([errored.status, errored.failure.kind], ["unavailable", "agent"]);

  const silent = await askCenter({ engine: engineFor({ resolveRemote: async () => ({ invoke: async () => ({ text: "Hello." }) }) }), id: "thoracic", link: LINK, opened: opened(), now: () => NOW });
  assert.deepEqual([silent.status, silent.failure.kind], ["unavailable", "no-proposal"]);

  for (const r of [hang, broken, errored, silent]) assert.doesNotMatch(failureText(r.failure, "Thoracic Center A"), RAW);
});

function proposalFor(records, version = records.records_version) {
  return {
    contract: "trialmatch-offer/v1",
    records_version: version,
    offers: records.trials.flatMap((t) => t.cohorts.map((c) => {
      const memo = records.memo.find((m) => m.text.includes(t.nct));
      return { nct: t.nct, cohort_id: c.cohort_id, status: c.status, slots_open: c.slots_open, stipend: c.stipend, first_visit: c.first_visit, evidence: [{ memo_id: memo.id, quote: memo.text }] };
    })),
  };
}

function answering(proposal) {
  return engineFor({
    resolveRemote: async () => ({
      invoke: async (_request, { composition }) => composition.onAgentCall({ origin: ORIGIN, agent: MANIFEST.offer_contract.proposal_agent, args: proposal }).answer,
    }),
  });
}

test("a center agent that cites a version its site no longer publishes is refused with no offer", async () => {
  const good = await askCenter({ engine: answering(proposalFor(RECORDS)), id: "thoracic", link: LINK, opened: opened(), now: () => NOW });
  assert.equal(good.status, "answered");
  assert.equal(good.read.offers.length, RECORDS.trials.flatMap((t) => t.cohorts).length);
  const stale = await askCenter({ engine: answering(proposalFor(RECORDS, "thoracic-2026-12.9")), id: "thoracic", link: LINK, opened: opened(), now: () => NOW });
  assert.equal(stale.status, "refused");
  assert.equal(stale.read.offers.length, 0);
  assert.match(stale.read.refusals[0], /cites records thoracic-2026-12\.9/);
  const expired = await askCenter({ engine: answering(proposalFor(RECORDS)), id: "thoracic", link: LINK, opened: opened(), now: () => new Date("2027-02-01T00:00:01Z") });
  assert.equal(expired.status, "refused");
  assert.match(expired.read.refusals[0], /expired/);
});

const snapshot = prepared(ORIGINS).centers.find((c) => c.id === "thoracic").records;
const offers = offersFrom(snapshot, NOW);
const open = offers.find((o) => o.cohort.status === "open");

test("an open, current offer is the only kind that can be requested", () => {
  assert.deepEqual(offerAction(open, { records: snapshot, now: NOW }), { can: true, kind: "requestable", why: null });
  const regional = prepared(ORIGINS).centers.find((c) => c.id === "regional").records;
  for (const offer of offersFrom(regional, NOW).filter((o) => o.cohort.status !== "open")) {
    const action = offerAction(offer, { records: regional, now: NOW });
    assert.deepEqual([action.can, action.kind], [false, offer.cohort.status]);
  }
  assert.equal(offerAction({ ...open, cohort: { ...open.cohort, slots_open: 0 } }, { records: snapshot, now: NOW }).kind, "full");
  assert.equal(offerAction({ ...open, trial: { ...open.trial, requests: "disabled" } }, { records: snapshot, now: NOW }).kind, "no-requests");
  assert.equal(offerAction(open, { records: snapshot, registryStatus: "ACTIVE_NOT_RECRUITING", now: NOW }).kind, "registry");
  assert.equal(offerAction(open, { records: snapshot, registryStatus: "RECRUITING", now: NOW }).can, true);
});

test("an offer stops being requestable the day its records expire, even if the page loaded it earlier", () => {
  const lastDay = new Date(`${snapshot.valid_until}T23:59:59Z`);
  const nextDay = new Date(lastDay.getTime() + 2000);
  const lastVisit = { ...open, cohort: { ...open.cohort, first_visit: snapshot.valid_until } };
  assert.equal(offerAction(lastVisit, { records: snapshot, now: lastDay }).can, true);
  const after = offerAction(lastVisit, { records: snapshot, now: nextDay });
  assert.deepEqual([after.can, after.kind], [false, "expired"]);
  assert.match(after.why, new RegExp(`expired on ${fullDate(snapshot.valid_until)}`));
  assert.match(after.why, /\d{4}/);
});

test("once a center is known to publish a newer version, its earlier offers cannot be requested", () => {
  const action = offerAction(open, { records: snapshot, superseded: "thoracic-2027-01.2", now: NOW });
  assert.deepEqual([action.can, action.kind], [false, "superseded"]);
  assert.equal(action.why, "This listing has changed. Check Thoracic Center A for current slots.");
});

test("a slot request is refused before any preview when the center's live records are newer or expired, and says which", () => {
  const live = (records) => ({ origin: ORIGIN, records, manifest: { actions: { version: 1, bridge: "/bridge/action-bridge" } } });
  const here = { origin: ORIGIN, link: LINK };
  assert.deepEqual(Object.keys(slotRequestPlan(open, here, live(snapshot), NOW)), ["bridgeUrl"]);
  const newer = slotRequestPlan(open, here, live({ ...snapshot, records_version: "thoracic-2027-01.2" }), NOW);
  assert.equal(newer.kind, "superseded");
  assert.equal(newer.bridgeUrl, undefined);
  const expired = slotRequestPlan(open, here, live({ ...snapshot, valid_until: "2027-01-05" }), NOW);
  assert.equal(expired.kind, "expired");
  assert.match(expired.problem, /expired on 5 Jan 2027/);
  assert.equal(expired.bridgeUrl, undefined);
  assert.equal(slotRequestPlan(open, here, { origin: ORIGIN, records: snapshot, manifest: {} }, NOW).kind, "no-requests");
});

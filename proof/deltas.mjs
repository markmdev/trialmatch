import { readFileSync } from "node:fs";
import { allowAll, enterKey, launch, origins, save, stubRouter, vaultFrame } from "./lib.mjs";
import { buildAll, write } from "../scripts/build.mjs";
import { centerFiles } from "../scripts/bundles.js";
import { serveAll, stopAll } from "../scripts/serve.mjs";

const o = origins("origins.local.json");
const CENTERS = ["thoracic", "biomarker", "regional"];
const cohortOf = (spec, nct, id) => spec.trials.find((t) => t.nct === nct).cohorts.find((c) => c.cohort_id === id);
const memo = (spec, id, text) => { spec.memo.find((m) => m.id === id).text = text; };
const bump = (spec) => { spec.records_version = `${spec.records_version}-delta`; };

const DELTAS = {
  thoracic: {
    offer: "thoracic:NCT06908304:randomized",
    expect: { before: { status: "Open", slots: "1 slot", visit: "first visit 26 Jan 2027" }, after: { status: "Paused at this site", slots: "", visit: "" } },
    patch: (s) => {
      Object.assign(cohortOf(s, "NCT06908304", "randomized"), { status: "paused", slots_open: 0, first_visit: "none" });
      memo(s, "A2", "NCT06908304 randomized cohort is paused at this site this week; no new pre-screens.");
      bump(s);
      return s;
    },
  },
  biomarker: {
    offer: "biomarker:NCT07100080:cohort-b",
    expect: { before: { status: "Open", slots: "4 slots", visit: "first visit 22 Jan 2027" }, after: { status: "Open", slots: "1 slot", visit: "first visit 27 Jan 2027" } },
    patch: (s) => {
      Object.assign(cohortOf(s, "NCT07100080", "cohort-b"), { slots_open: 1, first_visit: "2027-01-27" });
      memo(s, "B1", "NCT07100080 Cohort B (after third-generation TKI) has 1 pre-screen slot left, first visits from 27 January 2027. Travel stipend up to $400 per screening visit.");
      bump(s);
      return s;
    },
  },
  regional: {
    offer: "regional:NCT06109558:cohort-a",
    expect: { before: { status: "Paused at this site", slots: "", visit: "" }, after: { status: "Open", slots: "1 slot", visit: "first visit 26 Jan 2027" } },
    patch: (s) => {
      Object.assign(cohortOf(s, "NCT06109558", "cohort-a"), { status: "open", slots_open: 1, first_visit: "2027-01-26" });
      memo(s, "C1", "NCT06109558 Cohort A reopened at this site after drug resupply: 1 pre-screen slot, first visit 26 January 2027. Cohort B is closed here.");
      bump(s);
      return s;
    },
  },
};

const served = () => CENTERS.map((id) => JSON.parse(readFileSync(`dist/${id}/public/offers/records.json`, "utf8")));

async function snapshot(browser, label) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await stubRouter(context, { records: served() });
  const page = await context.newPage();
  await page.goto(`${o.trialmatch}/`);
  const vault = await vaultFrame(page);
  await vault.waitForSelector('.finding[data-verdict="borderline"]');
  await allowAll(page);
  await enterKey(page, "otk_stub_local_proof_key_not_real");
  await page.waitForFunction(() => window.trialmatch.log.runs.length === 1, null, { timeout: 30_000 });
  const expected = await page.evaluate(() => [...window.trialmatch.state.centers.values()].reduce((n, c) => n + (c.shown ? c.offers.length : 0), 0));
  await vault.waitForFunction((n) => document.querySelectorAll("#ledger tbody tr").length === n, expected);
  const dispatch = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".slip li.offer")].map((li) => [li.dataset.offer, {
    status: li.querySelector(".st").textContent.trim(),
    slots: li.querySelector(".sl").textContent.trim(),
    visit: li.querySelector(".visit").textContent.trim(),
  }])));
  const ledger = await vault.evaluate(() => Object.fromEntries([...document.querySelectorAll("#ledger tbody tr")].map((tr) => [tr.dataset.offer, { verdict: tr.querySelector(".verdict").textContent, site: tr.querySelector(".site")?.textContent ?? "Open" }])));
  const centers = await page.evaluate(() => [...document.querySelectorAll(".slip")].map((c) => ({ id: c.dataset.center, state: c.querySelector(".slip-state").textContent })));
  const summary = await vault.evaluate(() => document.getElementById("summary").innerText.split("\n")[0]);
  await page.screenshot({ path: save(`deltas/${label}.png`, new Uint8Array()) });
  await context.close();
  return { label, dispatch, ledger, centers, summary };
}

buildAll(o);
const servers = await serveAll(o);
const browser = await launch("chromium");
const out = {};
try {
  out.before = await snapshot(browser, "before");
  for (const id of CENTERS) write(id, centerFiles(id, o, { patch: DELTAS[id].patch }).files);
  out.after = await snapshot(browser, "after");
  write("thoracic", centerFiles("thoracic", o, { network: false }).files);
  out.removed = await snapshot(browser, "removed");
} finally {
  for (const id of CENTERS) write(id, centerFiles(id, o).files);
  await browser.close();
  await stopAll(servers);
}
const same = (seen, want) => Boolean(seen) && Object.entries(want).every(([k, v]) => seen[k] === v);
out.deltas = CENTERS.map((id) => {
  const { offer, expect } = DELTAS[id];
  const before = out.before.dispatch[offer];
  const after = out.after.dispatch[offer];
  const vaultBefore = out.before.ledger[offer];
  const vaultAfter = out.after.ledger[offer];
  const vaultFollows = expect.after.status === "Open" ? vaultAfter?.site === "Open" : vaultAfter?.site === expect.after.status;
  return { center: id, offer, before, after, vault_before: vaultBefore, vault_after: vaultAfter, pass: same(before, expect.before) && same(after, expect.after) && vaultFollows };
});
const thoracicLeft = Object.keys(out.removed.ledger).filter((k) => k.startsWith("thoracic:")).length + Object.keys(out.removed.dispatch).filter((k) => k.startsWith("thoracic:")).length;
const thoracicState = out.removed.centers.find((c) => c.id === "thoracic").state;
out.removal = { thoracic_state: thoracicState, thoracic_offers_left: thoracicLeft, others_answered: out.removed.centers.filter((c) => c.id !== "thoracic").map((c) => c.state), pass: thoracicLeft === 0 && /Unavailable/.test(thoracicState) && out.removed.centers.filter((c) => c.id !== "thoracic").every((c) => c.state === "Answered") };
save("deltas/deltas.json", out);
for (const d of out.deltas) console.log(d.pass ? "PASS" : "FAIL", d.center, JSON.stringify(d.before), "→", JSON.stringify(d.after), "· vault", JSON.stringify(d.vault_before), "→", JSON.stringify(d.vault_after));
console.log(out.removal.pass ? "PASS" : "FAIL", "removal", JSON.stringify(out.removal));

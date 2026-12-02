import { execFileSync } from "node:child_process";
import { origins, save } from "./lib.mjs";
import { ask, costOf, launch, livePage, settled } from "./live.mjs";
import { otariKey } from "./otari.mjs";
import { write } from "../scripts/build.mjs";
import { centerFiles } from "../scripts/bundles.js";
import { wranglerDeploy } from "../scripts/deploy.mjs";

const o = origins("origins.live.json");
const key = otariKey();
const CENTERS = ["thoracic", "biomarker", "regional"];

const cohortOf = (spec, nct, id) => spec.trials.find((t) => t.nct === nct).cohorts.find((c) => c.cohort_id === id);
const memo = (spec, id, text) => { spec.memo.find((m) => m.id === id).text = text; };
const bump = (spec) => { spec.records_version = spec.records_version.replace(/\.1$/, ".2"); };

const DELTAS = {
  thoracic: {
    offer: "thoracic:NCT06908304:randomized",
    change: "Randomized cohort paused at the site",
    patch: (s) => {
      Object.assign(cohortOf(s, "NCT06908304", "randomized"), { status: "paused", slots_open: 0, first_visit: "none" });
      memo(s, "A2", "NCT06908304 randomized cohort is paused at this site this week; no new pre-screens.");
      bump(s);
      return s;
    },
  },
  biomarker: {
    offer: "biomarker:NCT07100080:cohort-b",
    change: "Cohort B down to 1 slot, first visit moved to 11 December",
    patch: (s) => {
      Object.assign(cohortOf(s, "NCT07100080", "cohort-b"), { slots_open: 1, first_visit: "2026-12-11" });
      memo(s, "B1", "NCT07100080 Cohort B (after third-generation TKI) has 1 pre-screen slot left, first visits from 11 December. Travel stipend up to $400 per screening visit.");
      bump(s);
      return s;
    },
  },
  regional: {
    offer: "regional:NCT06109558:cohort-a",
    change: "Cohort A (MET amplification) reopened with 1 slot",
    patch: (s) => {
      Object.assign(cohortOf(s, "NCT06109558", "cohort-a"), { status: "open", slots_open: 1, first_visit: "2026-12-10" });
      memo(s, "C1", "NCT06109558 Cohort A reopened at this site after drug resupply: 1 pre-screen slot, first visit 10 December. Cohort B is closed here.");
      bump(s);
      return s;
    },
  },
};

function deploy(id, options = {}) {
  write(id, centerFiles(id, o, options).files);
  return { id, ...wranglerDeploy(id), variant: options.network === false ? "removed" : options.patch ? "delta" : "original" };
}

async function registryOnly() {
  const out = {};
  for (const nct of ["NCT06908304", "NCT07100080", "NCT06109558"]) {
    const study = await (await fetch(`https://clinicaltrials.gov/api/v2/studies/${nct}?fields=NCTId,OverallStatus,LastUpdatePostDate`)).json();
    out[nct] = { status: study.protocolSection.statusModule.overallStatus, updated: study.protocolSection.statusModule.lastUpdatePostDateStruct?.date };
  }
  return out;
}

async function snapshot(browser, label) {
  const s = await livePage(browser, o.trialmatch, key);
  const run = await ask(s.page, CENTERS);
  await s.vault.waitForFunction((n) => document.querySelectorAll("#ledger tbody tr").length === n, run.centers.reduce((n, c) => n + c.offers, 0));
  const vault = await s.vault.evaluate(() => ({
    verdicts: window.vault.rendered.verdicts,
    summary: document.getElementById("summary").innerText,
    cards: Object.fromEntries([...document.querySelectorAll("#ledger tbody tr")].map((c) => [c.dataset.offer, { ops: c.querySelector(".study").textContent, verdict: c.querySelector(".verdict").textContent }])),
  }));
  const centers = await s.page.evaluate(() => [...document.querySelectorAll(".slip")].map((c) => ({ id: c.dataset.center, state: c.querySelector(".slip-state").textContent, reason: c.querySelector(".slip-reason")?.textContent ?? null })));
  await s.page.screenshot({ path: save(`a4/deltas-${label}.png`, new Uint8Array()) });
  const calls = await settled(s.watch);
  await s.context.close();
  return { label, run: run.centers.map((c) => ({ id: c.id, status: c.status, offers: c.offers, paint_ms: c.paintMs, reason: c.reason })), vault, centers, cost: costOf(calls), calls: calls.map((c) => ({ request_id: c.request_id, cost: Number(c.usage?.cost_usd ?? 0), model: c.response_model ?? c.otari_model })) };
}

const deploys = [];
const browser = await launch("chromium");
const out = {};
try {
  out.registry_before = await registryOnly();
  out.before = await snapshot(browser, "before");
  for (const id of CENTERS) deploys.push(deploy(id, { patch: DELTAS[id].patch }));
  out.after = await snapshot(browser, "after");
  out.registry_after = await registryOnly();
  deploys.push(deploy("thoracic", { network: false }));
  out.removed = await snapshot(browser, "removed");
} finally {
  for (const id of CENTERS) deploys.push(deploy(id));
  await browser.close();
}
out.deploys = deploys;
out.deltas = CENTERS.map((id) => {
  const offer = DELTAS[id].offer;
  const before = out.before.vault.cards[offer];
  const after = out.after.vault.cards[offer];
  const nct = offer.split(":")[1];
  const registrySaw = out.registry_before[nct].status !== out.registry_after[nct].status;
  return { center: id, offer, change: DELTAS[id].change, before: before?.ops, after: after?.ops, shown_in_vault: Boolean(before && after && before.ops !== after.ops), registry_only: `${out.registry_before[nct].status} → ${out.registry_after[nct].status}`, registry_reproduces: registrySaw };
});
const thoracicOffers = Object.keys(out.removed.vault.cards).filter((k) => k.startsWith("thoracic:"));
out.removal = { thoracic: out.removed.centers.find((c) => c.id === "thoracic"), offers_left_in_vault: thoracicOffers.length, pass: thoracicOffers.length === 0 && /Unavailable/.test(out.removed.centers.find((c) => c.id === "thoracic").state) };
out.restored = CENTERS.map((id) => {
  const network = { thoracic: "thoracic_cohorts", biomarker: "biomarker_cohorts", regional: "regional_cohorts" }[id];
  let exit = 0;
  try {
    execFileSync(process.execPath, [process.env.CHECK_PARTNER, `${o[id]}/${network}`], { encoding: "utf8" });
  } catch (error) {
    exit = error.status;
  }
  return { id, check_partner_exit: exit };
});
out.spend = { cost_usd: out.before.cost + out.after.cost + out.removed.cost, request_ids: [out.before, out.after, out.removed].flatMap((s) => s.calls.map((c) => c.request_id)).filter(Boolean) };
save("a4/deltas.json", out);
console.log(JSON.stringify({ deltas: out.deltas, removal: out.removal, restored: out.restored, deploys: out.deploys, spend: out.spend.cost_usd }, null, 1));

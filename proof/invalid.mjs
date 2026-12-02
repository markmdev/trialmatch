import { readFileSync } from "node:fs";
import { allowAll, enterKey, launch, origins, save, stubRouter, vaultFrame } from "./lib.mjs";
import { buildAll } from "../scripts/build.mjs";
import { serveAll, stopAll } from "../scripts/serve.mjs";

const o = origins("origins.local.json");
buildAll(o);
const servers = await serveAll(o);
const records = ["thoracic", "biomarker", "regional"].map((id) => JSON.parse(readFileSync(`dist/${id}/public/offers/records.json`, "utf8")));
const browser = await launch("chromium");
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await stubRouter(context, {
    records,
    mutate: (proposal) => {
      if (proposal.records_version.startsWith("thoracic")) proposal.offers.forEach((offer) => { offer.slots_open += 5; });
      if (proposal.records_version.startsWith("biomarker")) proposal.records_version = "biomarker-2026-11-01.1";
      if (proposal.records_version.startsWith("regional")) proposal.offers[0].evidence = [{ memo_id: "C2", quote: "Cohort A is open with 4 slots." }];
      return proposal;
    },
  });
  const page = await context.newPage();
  await page.goto(`${o.trialmatch}/`);
  await (await vaultFrame(page)).waitForSelector('.finding[data-verdict="borderline"]');
  await allowAll(page);
  await enterKey(page, "otk_stub_local_proof_key_not_real");
  await page.waitForFunction(() => window.trialmatch.log.runs.length === 1);
  const centers = await page.evaluate(() => [...document.querySelectorAll(".slip")].map((c) => ({ id: c.dataset.center, state: c.querySelector(".slip-state").textContent, reason: c.querySelector(".slip-reason")?.textContent ?? null, offers_shown: c.querySelectorAll(".offer").length })));
  const vaultOffers = await (await vaultFrame(page)).evaluate(() => Object.keys(window.vault.rendered.verdicts));
  await page.screenshot({ path: save("a4/invalid-proposals.png", new Uint8Array()) });
  const result = { centers, vault_offers: vaultOffers, pass: centers.find((c) => c.id === "thoracic").offers_shown === 0 && centers.find((c) => c.id === "biomarker").offers_shown === 0 && !vaultOffers.some((id) => id === "regional:NCT06109558:cohort-a") };
  save("a4/invalid.json", result);
  console.log(JSON.stringify(result, null, 1));
} finally {
  await browser.close();
  await stopAll(servers);
}

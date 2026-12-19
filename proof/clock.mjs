import { launch, origins, save, vaultFrame } from "./lib.mjs";

const o = origins(process.argv[2] ?? "origins.live.json");
const DATES = [["2026-12-02T09:00:00Z", "today"], ["2027-01-11T22:00:00Z", "submission close"], ["2027-01-19T00:30:00Z", "judging end"], ["2027-02-01T09:00:00Z", "after expiry"]];
const browser = await launch("chromium");
const out = [];
try {
  for (const [at, label] of DATES) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.clock.install({ time: new Date(at) });
    await page.goto(`${o.trialmatch}/`);
    const vault = await vaultFrame(page);
    await page.waitForFunction(() => window.trialmatch.seam.offers === 10);
    await vault.waitForFunction(() => Object.keys(window.vault.rendered?.verdicts ?? {}).length === 10);
    const view = await page.evaluate(() => ({
      states: [...document.querySelectorAll(".slip .slip-state")].map((e) => e.textContent),
      requestable: [...document.querySelectorAll(".slip li.offer")].map((li) => li.dataset.action === "requestable"),
      visits: [...document.querySelectorAll(".slip li.offer")].map((li) => li.textContent.match(/first visit (\d+ [A-Z][a-z]{2} \d{4})/)?.[1]).filter(Boolean),
    }));
    const vaultText = await vault.evaluate(() => ({ lead: document.getElementById("summary").innerText.split("\n")[0], historical: document.body.innerText.includes("Historical") }));
    await page.screenshot({ path: save(`clock/${label.replaceAll(" ", "-")}.png`, new Uint8Array()) });
    const expired = at > "2027-02-01";
    const row = { at, label, ...view, enabled: view.requestable.filter(Boolean).length, ...vaultText };
    row.pass = expired
      ? view.states.every((s) => s === "Historical") && row.enabled === 0 && view.requestable.length === 10 && vaultText.historical
      : view.states.every((s) => s === "Prepared") && row.enabled === 8 && view.requestable.length === 10 && !vaultText.historical;
    out.push(row);
    console.log(row.pass ? "PASS" : "FAIL", label, at, "states", [...new Set(view.states)].join("/"), "offers requestable", `${row.enabled}/${view.requestable.length}`, "visits", view.visits.slice(0, 3).join(", "), "·", vaultText.lead);
    await context.close();
  }
} finally {
  await browser.close();
}
save("clock/clock.json", out);

import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync, readdirSync } from "node:fs";
import { origins, previewRequest, save, unfold } from "./lib.mjs";
import { ask, costOf, launch, livePage, settled } from "./live.mjs";
import { otariKey } from "./otari.mjs";
import { buildAll } from "../scripts/build.mjs";
import { serve, serveAll, stopAll } from "../scripts/serve.mjs";

const o = origins("origins.local.json");
const NODES = [
  { nct: "NCT07885319", port: 8094 },
  { nct: "NCT06406465", port: 8095 },
  { nct: "NCT05068102", port: 8096 },
];
const root = new URL("../", import.meta.url);
const outDir = (nct) => new URL(`out/nodes/${nct}/`, root);

const known = new Set([
  ...readdirSync(new URL("data/frozen/", root)).map((f) => f.replace(".json", "")),
  ...JSON.parse(readFileSync(new URL("data/slice-50.json", root), "utf8")).records.map((r) => r.nct),
  ...JSON.parse(readFileSync(new URL("data/dev-set.json", root), "utf8")).records.map((r) => r.nct),
]);

const today = new Date().toISOString().slice(0, 10);
const bundles = NODES.map(({ nct, port }) => {
  const printed = execFileSync(process.execPath, [new URL("trial-node/cli.mjs", root).pathname, nct, "--out", outDir(nct).pathname, "--caller", o.trialmatch, "--today", today, "--force"], { encoding: "utf8" });
  const summary = JSON.parse(printed);
  const manifest = JSON.parse(readFileSync(new URL("public/agent-manifest.json", outDir(nct)), "utf8"));
  const records = JSON.parse(readFileSync(new URL("public/offers/records.json", outDir(nct)), "utf8"));
  return { nct, port, fresh: !known.has(nct), summary, has_actions: Boolean(manifest.actions), request_contract: manifest.request_contract.action, cohort: records.trials[0].cohorts[0], records_requests: records.trials[0].requests };
});

buildAll(o);
const servers = await serveAll(o);
const nodeServers = await Promise.all(NODES.map(({ nct, port }) => serve(nct, port, new URL("public/", outDir(nct)))));
const browser = await launch("chromium");
const key = otariKey();
let hotplug;
try {
  for (const b of bundles) {
    const url = `http://127.0.0.1:${b.port}/${b.summary.network}`;
    let exit = 0;
    let text;
    try {
      text = (await promisify(execFile)(process.execPath, [process.env.CHECK_PARTNER, url, "--origin", o.trialmatch], { encoding: "utf8" })).stdout;
    } catch (error) {
      if (typeof error.code !== "number") throw error;
      exit = error.code;
      text = `${error.stdout}${error.stderr}`;
    }
    save(`a4/trial-node-check-${b.nct}.txt`, text);
    Object.assign(b, { url, check_partner_exit: exit, warnings: text.split("\n").filter((l) => l.startsWith("WARNING")) });
  }
  const target = bundles[0];
  const s = await livePage(browser, o.trialmatch, key);
  await unfold(s.page, "#center-url");
  await s.page.fill("#center-url", target.url);
  await s.page.click("#add-center button");
  await s.page.waitForSelector(`[data-center="added-node-${target.nct.toLowerCase()}"]`);
  const added = await s.page.locator("#add-note").innerText();
  const run = await ask(s.page, [`added-node-${target.nct.toLowerCase()}`]);
  const offer = `node-${target.nct.toLowerCase()}:${target.nct}:main`;
  await s.vault.waitForSelector(`#ledger tr[data-offer="${offer}"]:not(.verdict-pending)`, { timeout: 30_000 });
  const card = await s.vault.evaluate((id) => {
    const c = document.querySelector(`#ledger tr[data-offer="${id}"]`);
    return { verdict: c.querySelector(".verdict").textContent, ops: c.querySelector(".study").textContent, finding: `${c.querySelector(".w-r").textContent} · ${c.querySelector(".w-p").textContent}` };
  }, offer);
  await previewRequest(s.page, `added-node-${target.nct.toLowerCase()}`);
  await s.page.waitForSelector("#request[open]");
  const popup = s.context.waitForEvent("page");
  await s.page.click("#request-go");
  const owner = await popup;
  await owner.waitForSelector("button.primary");
  await owner.click("button.primary");
  await s.page.waitForSelector(`[data-center="added-node-${target.nct.toLowerCase()}"] .request-result`);
  const receipt = await s.page.locator(`[data-center="added-node-${target.nct.toLowerCase()}"] .request-result`).innerText();
  await s.page.screenshot({ path: save("a4/trial-node-hotplug.png", new Uint8Array()) });
  const calls = await settled(s.watch);
  await s.context.close();
  hotplug = { center: target.url, added, run: run.centers, card, receipt, ledger: nodeServers[0].ledger.count(), cost: costOf(calls), request_ids: calls.map((c) => c.request_id).filter(Boolean), models: calls.map((c) => c.response_model ?? c.otari_model) };
} finally {
  await browser.close();
  await stopAll(servers);
  await stopAll(Object.fromEntries(nodeServers.map((s, i) => [i, s])));
}
const planner = execFileSync("git", ["status", "--porcelain", "site", "vault", "criteria-kit", "publisher", "runtime"], { cwd: root.pathname, encoding: "utf8" });
const result = { bundles, hotplug, planner_untouched: planner.trim() === "" };
save("a4/trial-node.json", result);
console.log(JSON.stringify({ bundles: bundles.map((b) => [b.nct, b.fresh, b.summary.registry_status, b.records_requests, b.has_actions, b.check_partner_exit, b.warnings.length, JSON.stringify(b.summary.clauses)]), hotplug: { ...hotplug, request_ids: hotplug.request_ids.length }, planner_untouched: result.planner_untouched }, null, 1));

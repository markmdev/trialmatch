import { launch, vaultFrame } from "./lib.mjs";
import { watchOtari } from "./otari.mjs";

export async function livePage(browser, origin, key, { model = "", viewport = { width: 1440, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  await context.addInitScript(() => {
    window.__fromVault = 0;
    window.addEventListener("message", (event) => {
      if (event.source && event.source === document.getElementById("vault")?.contentWindow) window.__fromVault += 1;
    });
  });
  const watch = watchOtari(context, key);
  const page = await context.newPage();
  await page.goto(`${origin}/${model ? `?model=${encodeURIComponent(model)}` : ""}`);
  const vault = await vaultFrame(page);
  await vault.waitForSelector('button[data-example="TM-0412"]');
  await vault.click('button[data-example="TM-0412"]');
  await vault.waitForSelector('[data-verdict="borderline"]');
  await page.evaluate(async (k) => (await import("/site/key.js")).keepKey(k), key);
  return { context, page, vault, watch };
}

export async function ask(page, ids) {
  const before = await page.evaluate(() => window.trialmatch.log.runs.length);
  await page.click("#live");
  await page.waitForSelector("#consent[open]");
  for (const input of await page.$$("#consent-centers input")) {
    const id = await input.getAttribute("value");
    if (ids.includes(id)) await input.check();
    else await input.uncheck();
  }
  await page.click("#consent-allow");
  await page.waitForFunction((n) => window.trialmatch.log.runs.length > n, before, { timeout: 60_000 });
  return page.evaluate(() => window.trialmatch.log.runs.at(-1));
}

export async function settled(watch) {
  await Promise.all(watch.calls.map((c) => c.done));
  return watch.calls.map(({ body, done, ...c }) => c);
}

export const costOf = (calls) => calls.reduce((sum, c) => sum + Number(c.usage?.cost_usd ?? c.usage?.estimated_cost ?? 0), 0);

export { launch };

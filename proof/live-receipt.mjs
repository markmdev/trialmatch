import { NOT_SENT } from "../site/request.js";
import { launch, origins, previewRequest, save, vaultFrame } from "./lib.mjs";

const o = origins("origins.live.json");
const browser = await launch("chromium");
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const count = async () => (await (await fetch(`${o.thoracic}/api/ledger-count`)).json()).count;
  const before = await count();
  await page.goto(`${o.trialmatch}/`);
  await (await vaultFrame(page)).waitForSelector('.finding[data-verdict="borderline"]');
  await previewRequest(page, "thoracic");
  await page.waitForSelector("#request[open]");
  const preview = await page.locator("#request").innerText();
  const popup = context.waitForEvent("page");
  await page.click("#request-go");
  const owner = await popup;
  await owner.waitForSelector("button.primary");
  const fields = await owner.evaluate(() => Object.fromEntries([...document.querySelectorAll(".fields tr")].map((r) => [r.cells[0].textContent, r.cells[1].textContent])));
  await owner.screenshot({ path: save("a3/live-owner-confirm.png", new Uint8Array()) });
  await owner.dblclick("button.primary");
  await page.waitForSelector('[data-center="thoracic"] .request-result', { timeout: 30_000 });
  const shown = await page.locator('[data-center="thoracic"] .request-result').innerText();
  await page.screenshot({ path: save("a3/live-request-received.png", new Uint8Array()) });
  const center = await context.newPage();
  await center.goto(`${o.thoracic}/`);
  const replay = await center.evaluate(async (body) => {
    const r = await fetch("/api/prescreen-requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, duplicate: (await r.json()).duplicate };
  }, fields);
  const foreign = await fetch(`${o.thoracic}/api/prescreen-requests`, { method: "POST", headers: { "content-type": "application/json", origin: o.trialmatch }, body: JSON.stringify(fields) });
  const after = await count();
  const said = preview.toLowerCase();
  const notSent = said.includes("not sent") && NOT_SENT.every((excluded) => said.includes(excluded.toLowerCase()));
  const result = { ledger_before: before, ledger_after: after, writes: after - before, fields_sent: Object.keys(fields), preview_has_not_sent: notSent, shown, replay, cross_origin_post_status: foreign.status, pass: notSent && after - before === 1 && /Simulated receipt recorded/.test(shown) && replay.duplicate === true && foreign.status === 403 };
  save("a3/live-receipt.json", result);
  console.log(JSON.stringify(result, null, 1));
} finally {
  await browser.close();
}

import { execFileSync } from "node:child_process";
import { launch, origins, save, vaultFrame } from "./lib.mjs";
import { ask } from "./live.mjs";

const o = origins(process.argv[2] ?? "origins.live.json");
const token = execFileSync("security", ["find-generic-password", "-s", "trialmatch-judge-token", "-a", "mark", "-w"], { encoding: "utf8" }).trim();
const RELAY = `${o.trialmatch}/api/judge-otari/chat/completions`;

async function plainCalls() {
  const call = (headers) => fetch(RELAY, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ model: "google/gemini-3.1-flash-lite", messages: [{ role: "user", content: "ping" }] }) }).then((r) => r.status);
  return { missing_token: await call({}), wrong_token: await call({ "x-judge-token": "0".repeat(64) }), status_without_token: (await fetch(`${o.trialmatch}/api/judge-otari/status`)).status };
}

const browser = await launch("chromium");
const out = { refused: await plainCalls() };
try {
  for (const [name, viewport] of Object.entries({ desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } })) {
    if (name === "phone" && process.argv[3] !== "both") continue;
    const context = await browser.newContext({ viewport });
    const calls = [];
    const leaks = [];
    context.on("request", (request) => {
      const url = request.url();
      const carries = [url, request.postData() ?? "", ...Object.values(request.headers())].some((v) => v.includes(token));
      const delivery = request.isNavigationRequest() && url.startsWith(`${o.trialmatch}/?judge=`);
      if (carries && !delivery && !url.startsWith(`${o.trialmatch}/api/judge-otari/`)) leaks.push(new URL(url).origin);
      if (url.startsWith("https://api.otari.ai/")) calls.push({ direct: true, url });
      if (url === RELAY) {
        const call = { model: JSON.parse(request.postData()).model };
        calls.push(call);
        call.done = request.response().then(async (response) => {
          call.status = response.status();
          call.request_id = response.headers()["otari-request-id"] ?? null;
          let text = "";
          try {
            text = await response.text();
          } catch (error) {
            if (!/No data found|not available/i.test(error.message)) throw error;
          }
          for (const line of text.split("\n")) if (line.startsWith("data: {")) { const chunk = JSON.parse(line.slice(6)); if (chunk.usage) call.usage = chunk.usage; }
        });
      }
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.goto(`${o.trialmatch}/results`);
    await page.evaluate((t) => { const a = Object.assign(document.createElement("a"), { id: "judge-link", href: `/?judge=${t}`, textContent: "judge" }); document.body.append(a); }, token);
    await page.click("#judge-link");
    await page.waitForSelector("#vault");
    const vault = await vaultFrame(page);
    await vault.waitForSelector('.finding[data-verdict="borderline"]');
    await page.waitForSelector('#judge[data-state="active"]');
    const address = await page.evaluate(() => location.href);
    const exposure = (t) => ({ durable_or_dom: [JSON.stringify(localStorage), document.documentElement.outerHTML].some((v) => v.includes(t)), tab_session: JSON.stringify(sessionStorage).includes(t), address: location.href.includes(t) });
    const stored = await page.evaluate(exposure, token);
    await page.waitForFunction(() => window.trialmatch.seam.offers === 10);
    await page.evaluate(() => { const sheet = document.getElementById("key"); window.keyOpened = false; new MutationObserver(() => { if (sheet.open) window.keyOpened = true; }).observe(sheet, { attributes: true }); });
    const run = await ask(page, ["thoracic", "biomarker", "regional"]);
    await Promise.all(calls.filter((c) => c.done).map((c) => c.done));
    await page.screenshot({ path: save(`judge/${name}-judge-live.png`, new Uint8Array()) });
    const seam = await page.evaluate(() => ({ ...window.trialmatch.seam }));
    const keyPrompt = await page.evaluate(() => window.keyOpened);
    const summary = await vault.locator("#summary").innerText();
    const judgeText = await page.locator("#judge-text").innerText();
    const banner = await page.locator("#live-banner").innerText();
    const updated = await page.evaluate(() => [...document.querySelectorAll(".offer.updated")].map((li) => ({ offer: li.dataset.offer, change: li.querySelector(".live-update .change")?.textContent, quote: li.querySelector(".live-update q")?.textContent, check: li.querySelector(".quote-check")?.textContent })));
    await page.click('.tabs a[href="./results"]');
    await page.waitForURL(/\/results$/);
    await page.click('.top-actions a.btn');
    await page.waitForSelector('#judge[data-state="active"]');
    const roundTrip = { judge_note: await page.locator("#judge-text").innerText(), ...(await page.evaluate(exposure, token)) };
    await page.click("#judge-clear");
    const cleared = await page.evaluate((t) => ({ note_hidden: document.getElementById("judge").hidden, tab_session: JSON.stringify(sessionStorage).includes(t) }), token);
    const row = {
      viewport: name, address_has_token: address.includes(token), judge_note: judgeText, key_prompt: keyPrompt, token_exposure: stored, token_leaks: leaks, banner, live_updates: updated, round_trip: roundTrip, cleared,
      centers: run.centers.map((c) => [c.id, c.status, c.paintMs, c.offers]), total_ms: run.totalMs, seam, summary: summary.split("\n")[0],
      relay_calls: calls.filter((c) => !c.direct).length, direct_otari_calls: calls.filter((c) => c.direct).length, statuses: calls.map((c) => c.status), models: [...new Set(calls.map((c) => c.model))],
      cost: calls.reduce((n, c) => n + Number(c.usage?.cost_usd ?? 0), 0), request_ids: calls.map((c) => c.request_id).filter(Boolean), errors,
    };
    row.pass = !row.address_has_token && !keyPrompt && !stored.durable_or_dom && stored.tab_session && !leaks.length && updated.length === 1 && /Updated live/.test(banner) && roundTrip.judge_note === "Judge live access active" && !roundTrip.durable_or_dom && !roundTrip.address && cleared.note_hidden && !cleared.tab_session && run.centers.length === 3 && run.centers.every((c) => c.status === "answered") && seam.bytes === 0 && row.direct_otari_calls === 0 && row.relay_calls > 0 && row.statuses.every((s) => s === 200) && !errors.length;
    out[name] = row;
    console.log(row.pass ? "PASS" : "FAIL", name, JSON.stringify({ ...row, request_ids: row.request_ids.length }));
    await context.close();
  }
} finally {
  await browser.close();
}
console.log("refused", JSON.stringify(out.refused));
save("judge/judge.json", out);

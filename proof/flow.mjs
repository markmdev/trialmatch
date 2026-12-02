import { readFileSync } from "node:fs";
import { origins, save, pickSample } from "./lib.mjs";
import { ask, costOf, launch, livePage, settled } from "./live.mjs";
import { otariKey } from "./otari.mjs";

const o = origins("origins.live.json");
const key = otariKey();
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };

const browser = await launch("chromium");
const out = {};
try {
  for (const [name, viewport] of Object.entries(VIEWPORTS)) {
    const s = await livePage(browser, o.trialmatch, key, { viewport });
    const settledMotion = () => document.getAnimations().every((a) => a.animationName !== "enter" || a.playState === "finished");
    const shot = async (step) => {
      await s.page.waitForFunction(settledMotion);
      await s.vault.waitForFunction(settledMotion);
      await s.page.screenshot({ path: save(`b/flow-${name}-${step}.png`, new Uint8Array()) });
    };
    await s.vault.evaluate(() => window.vault.libs);
    await pickSample(s.vault, "synthetic-pathology-tm0412.pdf");
    await s.vault.waitForSelector(".intake-list");
    await s.vault.evaluate(() => window.scrollTo(0, document.getElementById("intake-result").offsetTop - 60));
    await shot("1-pdf-read");
    await s.vault.click(".intake-actions .quiet");
    await s.vault.click(".intake-actions .primary");
    await s.vault.waitForFunction(() => window.vault.rendered.caseId === "imported" && document.querySelector('.finding[data-verdict="borderline"]'));
    await shot("2-conflict");
    const run = await ask(s.page, ["thoracic", "biomarker", "regional"]);
    await s.vault.waitForFunction(() => /^Live/.test(document.getElementById("receipt").textContent));
    await shot("3-live-cohorts");
    const download = s.page.waitForEvent("download");
    await s.vault.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await s.vault.click("#export");
    const file = await download;
    const path = save(`b/flow-${name}-dossier.pdf`, new Uint8Array());
    await file.saveAs(path);
    await shot("4-dossier");
    const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(path)), isEvalSupported: false, useWasm: false }).promise;
    const first = (await (await doc.getPage(1)).getTextContent()).items.map((i) => i.str).join(" ");
    const texts = await s.page.evaluate(() => document.body.innerText);
    const vaultText = await s.vault.evaluate(() => document.body.innerText);
    const calls = await settled(s.watch);
    out[name] = {
      run: run.centers.map((c) => ({ id: c.id, status: c.status, paint_ms: c.paintMs, offers: c.offers })),
      total_ms: run.totalMs,
      receipt: await s.vault.locator("#receipt").innerText(),
      summary: await s.vault.locator("#summary").innerText(),
      dossier: { pages: doc.numPages, first_page: first.slice(0, 600) },
      booked_words: (texts + vaultText).match(/\bbooked\b|appointment confirmed/gi) ?? [],
      cost: costOf(calls),
      request_ids: calls.map((c) => c.request_id).filter(Boolean),
      private_tokens_to_model: s.watch.calls.filter((c) => /E746_A750del|TM-0412|synthetic-pathology/.test(c.body)).length,
    };
    await s.context.close();
  }
} finally {
  await browser.close();
}
save("b/flow.json", out);
console.log(JSON.stringify(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { ...v, dossier: { pages: v.dossier.pages, first: v.dossier.first_page.slice(0, 200) }, request_ids: v.request_ids.length }])), null, 1));

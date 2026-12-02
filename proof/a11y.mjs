import { launch, origins, save, vaultFrame } from "./lib.mjs";

const o = origins(process.argv[2] ?? "origins.local.json");
const out = {};

async function phoneOrder(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${o.trialmatch}/`);
  const vault = await vaultFrame(page);
  await page.waitForFunction(() => window.trialmatch.seam.offers === 10);
  await vault.waitForFunction(() => document.querySelectorAll("#ledger tbody tr").length === 10);
  const view = await vault.evaluate(() => {
    const focusable = [...document.querySelectorAll("button, select, input, [tabindex='0'], summary, a[href]")]
      .filter((e) => !e.disabled && e.offsetParent !== null && !e.closest("[hidden]"))
      .map((e) => ({ name: e.id || e.className || e.tagName, top: Math.round(e.getBoundingClientRect().top + scrollY + (document.getElementById("vault-body")?.scrollTop ?? 0)) }));
    const inversions = focusable.slice(1).filter((e, i) => e.top + 4 < focusable[i].top).map((e, i) => `${focusable[i].name}@${focusable[i].top} → ${e.name}@${e.top}`);
    const rows = [...document.querySelectorAll("#ledger tbody tr")];
    return { focusable: focusable.length, inversions, unnamedRows: rows.filter((r) => !(r.getAttribute("aria-label") ?? "").trim()).length };
  });
  await context.close();
  return { ...view, errors };
}

async function webkitCsp(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${o.trialmatch}/`);
  const vault = await vaultFrame(page);
  await vault.waitForSelector('.finding[data-verdict="conflict"]');
  await page.waitForFunction(() => window.trialmatch.seam.offers === 10);
  await vault.evaluate(() => window.vault.libs);
  await vault.click('[data-sample="synthetic-pathology-tm0412.pdf"]');
  await vault.waitForSelector(".intake-list");
  await vault.click(".intake-actions .quiet");
  await vault.click(".intake-actions .primary");
  await vault.waitForFunction(() => window.vault.rendered.caseId === "imported");
  const download = page.waitForEvent("download");
  await vault.click("#export");
  const file = await download;
  await context.close();
  return { errors, dossier: file.suggestedFilename() };
}

const chromium = await launch("chromium");
try {
  out.phone = await phoneOrder(chromium);
} finally {
  await chromium.close();
}
const webkit = await launch("webkit");
try {
  out.webkit = await webkitCsp(webkit);
} finally {
  await webkit.close();
}
out.pass = { order: out.phone.inversions.length === 0, names: out.phone.unnamedRows === 0, csp: out.webkit.errors.length === 0 };
save("a11y/a11y.json", out);
console.log(JSON.stringify(out, null, 1));

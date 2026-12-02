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
  const seam = await page.evaluate(() => {
    const box = (e) => e.getBoundingClientRect();
    const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;
    const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const frame = box(document.querySelector(".seam"));
    const head = box(document.querySelector(".wire .w-head"));
    const chips = [...document.querySelectorAll(".seam .meter, .seam .valve")].map((e) => ({ name: e.className.split(" ").slice(0, 2).join("."), rect: box(e) }));
    return { spilled: chips.filter((c) => !inside(c.rect, frame)).map((c) => c.name), over_dispatch_header: chips.filter((c) => overlaps(c.rect, head)).map((c) => c.name) };
  });
  await context.close();
  return { ...view, seam, errors };
}

async function webkitCsp(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${o.trialmatch}/`);
  const vault = await vaultFrame(page);
  await vault.waitForSelector('.finding[data-verdict="borderline"]');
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

async function phoneScroll(browser) {
  const rows = [];
  for (const width of [360, 390, 430]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
    const page = await context.newPage();
    await page.goto(`${o.trialmatch}/`);
    const vault = await vaultFrame(page);
    await page.waitForFunction(() => window.trialmatch.seam.offers === 10);
    await vault.waitForFunction(() => Object.keys(window.vault.rendered?.verdicts ?? {}).length === 10);
    for (const id of ["TM-0412", "TM-0413"]) {
      await vault.selectOption("#case-select", id);
      await vault.waitForFunction((c) => window.vault.rendered.caseId === c, id);
      for (const tr of await vault.locator("#ledger tbody tr").all()) {
        await tr.click();
        rows.push({ width, case: id, offer: await tr.getAttribute("data-offer"), ...(await vault.evaluate(() => { const b = document.getElementById("vault-body"); return { content: b.scrollHeight, box: b.clientHeight }; })) });
      }
    }
    await context.close();
  }
  return { tallest: Math.max(...rows.map((r) => r.content)), box: rows[0].box, inner_scroll: rows.filter((r) => r.content > r.box).map((r) => `${r.width} ${r.case} ${r.offer} ${r.content}>${r.box}`) };
}

async function importGuard(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const dialogs = [];
  page.on("dialog", async (d) => { dialogs.push(d.type()); await d.dismiss(); });
  await page.goto(`${o.trialmatch}/`);
  const vault = await vaultFrame(page);
  await page.waitForFunction(() => window.trialmatch.seam.offers === 10);
  await vault.evaluate(() => window.vault.libs);
  await vault.click('[data-sample="synthetic-pathology-tm0412.pdf"]');
  await vault.waitForSelector(".intake-list");
  await vault.click(".intake-actions .quiet");
  await vault.click(".intake-actions .primary");
  await vault.waitForFunction(() => window.vault.rendered.caseId === "imported");
  const note = await vault.locator("#keep-note").isVisible();
  await page.click('.tabs a[href="./results"]');
  await page.waitForFunction(() => document.readyState === "complete");
  const stayed = new URL(page.url()).pathname === "/" && (await vault.evaluate(() => window.vault.rendered.caseId)) === "imported";
  await context.close();
  return { note_visible: note, dialogs, stayed_with_import: stayed };
}

const chromium = await launch("chromium");
try {
  out.phone = await phoneOrder(chromium);
  out.phone_scroll = await phoneScroll(chromium);
  out.import_guard = await importGuard(chromium);
} finally {
  await chromium.close();
}
const webkit = await launch("webkit");
try {
  out.webkit = await webkitCsp(webkit);
} finally {
  await webkit.close();
}
out.pass = { inner_scroll: out.phone_scroll.inner_scroll.length === 0, import_guard: out.import_guard.note_visible && out.import_guard.dialogs.includes("beforeunload") && out.import_guard.stayed_with_import, order: out.phone.inversions.length === 0, names: out.phone.unnamedRows === 0, seam: !out.phone.seam.spilled.length && !out.phone.seam.over_dispatch_header.length, csp: out.webkit.errors.length === 0 };
save("a11y/a11y.json", out);
console.log(JSON.stringify(out, null, 1));

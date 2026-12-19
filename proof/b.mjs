import { launch, origins, save, vaultFrame } from "./lib.mjs";

const o = origins(process.argv[2] ?? "origins.live.json");
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 3 } };
const SHOTS = [0, 3000, 6000, 9000];
const FORBIDDEN = /\bbooked\b|ELIGIBLE|VERIFIED MATCH|HIPAA compliant|Not a Medical Device|appointment confirmed/i;

async function heroVisible(page, vault, viewport) {
  const frameBox = await (await page.$("#vault")).boundingBox();
  return vault.evaluate(({ top, height }) => {
    const quote = document.querySelector('.finding[data-verdict="borderline"] blockquote[data-protocol-quote]');
    const verdict = document.querySelector('.finding[data-verdict="borderline"] .verdict');
    if (!quote || !verdict) return null;
    const card = quote.closest(".finding");
    if (getComputedStyle(card).opacity < 0.95) return null;
    const r = quote.getBoundingClientRect();
    return { quoteBottom: top + r.bottom, quoteText: quote.textContent, verdict: verdict.textContent, inFold: top + r.bottom <= height && r.bottom <= innerHeight };
  }, { top: frameBox.y, height: viewport.height });
}

async function load(browser, name, viewport, run) {
  const { isMobile, hasTouch, deviceScaleFactor, ...size } = viewport;
  const context = await browser.newContext({ viewport: size, isMobile, hasTouch, deviceScaleFactor });
  const requests = [];
  context.on("request", (r) => requests.push({ url: r.url(), at: Date.now() }));
  const page = await context.newPage();
  const started = Date.now();
  const shots = [];
  try {
    await page.goto(`${o.trialmatch}/`, { waitUntil: "commit" });
    const vault = await vaultFrame(page);
    let hero = null;
    let heroMs = null;
    const shotTimes = run === 1 ? [...SHOTS] : [];
    while (Date.now() - started < 9500) {
      const elapsed = Date.now() - started;
      if (shotTimes.length && elapsed >= shotTimes[0]) {
        const at = shotTimes.shift();
        shots.push({ at, path: save(`b/${name}-${at / 1000}s.png`, new Uint8Array()), elapsed });
        await page.screenshot({ path: shots.at(-1).path });
      }
      if (!hero) {
        const seen = await heroVisible(page, vault, viewport).catch((error) => {
          if (/context was destroyed|detached/i.test(error.message)) return null;
          throw error;
        });
        if (seen?.inFold) { hero = seen; heroMs = Date.now() - started; }
      }
      if (hero && !shotTimes.length) break;
      await page.waitForTimeout(50);
    }
    const page_ = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, mode: document.getElementById("mode-text").textContent, live: (() => { const r = document.getElementById("live").getBoundingClientRect(); return r.width > 0 && r.bottom <= innerHeight; })(), text: document.body.innerText, seam: { ...window.trialmatch.seam } }));
    const inner = await vault.evaluate(() => {
      const copy = document.body.cloneNode(true);
      for (const quoted of copy.querySelectorAll("[data-protocol-quote]")) quoted.remove();
      return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, text: copy.textContent };
    });
    const model = requests.filter((r) => r.url.startsWith("https://api.otari.ai"));
    const centers = requests.filter((r) => [o.thoracic, o.biomarker, o.regional].some((c) => r.url.startsWith(c)));
    const result = {
      viewport: name, run, hero_ms: heroMs, hero,
      model_requests: model.length, center_requests: centers.length,
      overflow_px: Math.max(page_.overflow, inner.overflow),
      prepared_label: page_.mode, live_button_in_view: page_.live, seam: page_.seam,
      forbidden: [...new Set([...(page_.text.match(new RegExp(FORBIDDEN, "gi")) ?? []), ...(inner.text.match(new RegExp(FORBIDDEN, "gi")) ?? [])])],
      shots,
    };
    result.pass = heroMs !== null && heroMs <= 3000 && result.model_requests === 0 && result.overflow_px <= 0 && /Prepared receipt/.test(result.prepared_label) && result.live_button_in_view && !result.forbidden.length && result.seam.bytes === 0;
    return result;
  } finally {
    await context.close();
  }
}

const browser = await launch("chromium");
const results = [];
try {
  for (const [name, viewport] of Object.entries(VIEWPORTS)) for (const run of [1, 2, 3]) results.push(await load(browser, name, viewport, run));
} finally {
  await browser.close();
}
save("b/b.json", results);
for (const r of results) console.log(r.viewport, r.run, "hero", r.hero_ms, "ms", r.hero?.inFold, "model", r.model_requests, "centers", r.center_requests, "overflow", r.overflow_px, r.prepared_label, "live", r.live_button_in_view, "forbidden", r.forbidden, "seam", JSON.stringify(r.seam), r.pass ? "PASS" : "FAIL");
if (results.some((r) => !r.pass)) process.exitCode = 1;

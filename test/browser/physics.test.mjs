import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { CENTERS, VIEWS, confirmListed, dossierText, example, leaks, openCenter, showFacts, startSite, syntheticPatient, visit } from "./harness.mjs";

let site;
before(async () => { site = await startSite(); });
after(async () => { await site.close(); });

function observe() {
  if (window === top) {
    window.vaultMessages = 0;
    addEventListener("message", (event) => {
      if (event.source === document.getElementById("vault")?.contentWindow) window.vaultMessages++;
    });
    return;
  }
  let loaded;
  addEventListener("load", () => { loaded = performance.now(); });
  addEventListener("message", (event) => {
    if (event.data?.type === "trialmatch-public/v1" && event.data.offers.length === 10) {
      window.offersAfterLoad ??= performance.now() - loaded;
    }
  });
  const create = URL.createObjectURL;
  URL.createObjectURL = (blob) => {
    const url = create.call(URL, blob);
    (window.blobTypes ??= {})[url] = blob.type;
    return url;
  };
}

async function geometry({ min, focus }) {
  await document.fonts.ready;
  const root = document.documentElement;
  const issues = [];
  if (root.scrollWidth > root.clientWidth || root.scrollWidth > innerWidth) {
    issues.push(`document ${root.scrollWidth} wide in ${root.clientWidth}`);
  }
  if (window !== top && document.scrollingElement.scrollTop !== 0) issues.push("vault document scrolled");
  const scope = document.querySelector("dialog:modal") ?? document;
  const selector = 'button, a[href], summary, input, select, textarea, [role="tab"], [role="button"]';
  const visible = (el) => el.checkVisibility({ visibilityProperty: true });
  const name = (el) => el.id || el.dataset.offer || el.getAttribute("href") || el.className || el.localName;
  const controls = [...scope.querySelectorAll(selector)].filter(visible);
  // WHY: a checkbox's label is part of the clickable target. The input itself can be smaller.
  const targetOf = (el) => el.type === "checkbox" && el.labels.length ? el.labels[0] : el;
  if (!controls.length) issues.push("no controls");
  const saved = new Map();
  for (const el of scope.querySelectorAll("[data-clinical-value]")) {
    if (visible(el) && el.scrollWidth > el.clientWidth) issues.push(`clipped value: ${el.textContent}`);
  }
  for (const el of controls) {
    if (focus && el !== document.activeElement) continue;
    const target = targetOf(el);
    const parents = [];
    for (let node = target.parentElement; node; node = node.parentElement) {
      if (getComputedStyle(node).overflow !== "visible") parents.push(node);
      if (!saved.has(node)) saved.set(node, [node.scrollLeft, node.scrollTop]);
      if (node === scope) break;
    }
    // WHY: a row below the fold is reachable. A row still obscured after scrolling is not.
    if (!focus) target.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    const r = target.getBoundingClientRect();
    const label = name(el);
    if (target.matches("button, summary, a") && target.scrollWidth > target.clientWidth) {
      issues.push(`${label}: content exceeds target by ${target.scrollWidth - target.clientWidth}px`);
    }
    if (Math.min(r.width, r.height) < min) issues.push(`${label}: ${r.width} x ${r.height}`);
    if (r.left < -0.5 || r.right > innerWidth + 0.5 || r.top < -0.5 || r.bottom > innerHeight + 0.5) {
      issues.push(`${label}: outside viewport ${JSON.stringify(r)}`);
    }
    for (const parent of parents) {
      const area = parent.getBoundingClientRect();
      const left = area.left + parent.clientLeft;
      const top = area.top + parent.clientTop;
      if (r.left < left - 1 || r.right > left + parent.clientWidth + 1 ||
          r.top < top - 1 || r.bottom > top + parent.clientHeight + 1) issues.push(`${label}: clipped by ${name(parent)}`);
    }
    for (const other of controls) {
      if (other === el) continue;
      const second = targetOf(other);
      const b = second.getBoundingClientRect();
      const left = Math.max(r.left, b.left);
      const right = Math.min(r.right, b.right);
      const top = Math.max(r.top, b.top);
      const bottom = Math.min(r.bottom, b.bottom);
      if (right <= left || bottom <= top) continue;
      const stack = document.elementsFromPoint((left + right) / 2, (top + bottom) / 2);
      if (stack.includes(target) && stack.includes(second)) issues.push(`${label}: overlaps ${name(other)}`);
    }
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    for (const [px, py] of [[x, y], [x, r.top + 2], [x, r.bottom - 2], [r.left + 2, y], [r.right - 2, y]]) {
      const hit = document.elementFromPoint(px, py);
      if (!target.contains(hit)) {
        issues.push(`${label}: covered by ${hit && name(hit)} at ${Math.round(px)},${Math.round(py)}`);
        break;
      }
    }
  }
  for (const [node, [x, y]] of saved) {
    node.scrollLeft = x;
    node.scrollTop = y;
  }
  if (focus && !controls.some((el) => el.matches(":focus-visible"))) issues.push("no visible keyboard focus");
  return issues;
}

async function measure(s, label, { focus = false, vault = true } = {}) {
  const { page } = s;
  const min = page.viewportSize().width === VIEWS.phone.width ? 44 : 28;
  const issues = [];
  for (const frame of vault ? [page, s.vault] : [page]) {
    if (frame === s.vault) await page.locator("#vault").scrollIntoViewIfNeeded();
    await frame.waitForFunction(() => !document.getAnimations().some((a) => a.playState === "running"), null, { timeout: 5000 });
    const failures = await frame.evaluate(geometry, { min, focus });
    for (const problem of failures) issues.push(`${label} ${frame === page ? "page" : "vault"}: ${problem}`);
  }
  assert.deepEqual(issues, []);
  assert.deepEqual(s.errors, []);
  assert.deepEqual(s.blocked, []);
  assert.deepEqual(s.failed, []);
}

async function isolated(s, mark, patient) {
  const { page } = s;
  assert.deepEqual(s.seen.slice(mark), []);
  assert.deepEqual(leaks(s.seen, patient.canaries), []);
  assert.equal(await page.locator("#bytes-sent").textContent(), "0");
  assert.deepEqual(await page.evaluate(() => {
    const { bytes, messages } = window.trialmatch.seam;
    return [bytes, messages, window.vaultMessages];
  }), [0, 0, 0]);
  const outer = await page.evaluate(() => document.documentElement.outerHTML +
    JSON.stringify([window.trialmatch.log, sessionStorage, localStorage, document.cookie]));
  for (const token of patient.canaries) assert.ok(!outer.includes(token), "report data reached the outer page");
}

async function drop(vault, patient) {
  const transfer = await vault.evaluateHandle(({ file, bytes }) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(bytes)], file, { type: "application/pdf" }));
    return data;
  }, { file: patient.file, bytes: [...patient.bytes] });
  const zone = vault.locator("#dropzone");
  await zone.dispatchEvent("dragover", { dataTransfer: transfer });
  await zone.dispatchEvent("drop", { dataTransfer: transfer });
  await transfer.dispose();
}

async function screen(s, patient, source) {
  const { vault } = s;
  await vault.waitForSelector(".intake-list");
  assert.equal(await vault.locator(".intake-actions .primary").isDisabled(), true);
  assert.equal(await vault.locator('.intake-list [aria-pressed="true"]').count(), 0);
  await measure(s, source + " review");
  for (const control of ['.intake-list [data-key^="edit:"]', '[data-key="add"]']) {
    await vault.locator(control).first().click();
    await measure(s, source + " entry");
    await vault.click('[data-key="entry-cancel"]');
  }
  await confirmListed(vault);
  const count = await vault.locator(".intake-list .chip").count();
  assert.ok(count > 0);
  assert.equal(await vault.locator('.intake-list [aria-pressed="true"]').count(), count);
  await vault.click(".intake-actions .primary");
  await vault.locator("#work").waitFor();
  assert.equal(await vault.locator("#work-count").innerText(), `${count} confirmed values`);
  assert.equal(await vault.locator("#cohorts .row").count(), 10);
  assert.ok(await vault.locator(".work-head").evaluate((h) => h.getBoundingClientRect().top >= 0));
  await showFacts(vault);
  assert.equal(await vault.locator(".k-crcl b").innerText(), `${patient.crcl} mL/min`);
  for (const key of ["anc", "hemoglobin", "creatinine"]) {
    assert.ok((await vault.locator(`.k-${key} b`).innerText()).includes(String(Number(patient[key]))));
  }
  await measure(s, source + " chart");
}

for (const [view, { width, height }] of Object.entries(VIEWS)) {
  test(`${width}×${height}: intake, both examples, PDF drop, paste and local export`, async (t) => {
    const s = await visit(site, { view, init: observe });
    t.after(() => s.context.close());
    const { page, vault } = s;
    const patient = await syntheticPatient();
    assert.equal(await vault.evaluate(() => window.vault.libs), true);
    const elapsed = await vault.evaluate(() => window.offersAfterLoad);
    assert.ok(elapsed >= 0 && elapsed <= 500, `all offers received after ${elapsed} ms`);
    assert.deepEqual(await vault.evaluate(() => {
      const { state, rendered } = window.vault;
      return [rendered.view, rendered.caseId, state.imported, state.confirmed.size, [...new Set(Object.values(rendered.verdicts))]];
    }), ["drop", null, null, 0, ["pending"]]);
    assert.equal(await vault.locator("#work").isHidden(), true);
    assert.equal(await vault.locator("#cohorts .row").count(), 0);
    assert.equal(await vault.locator("#choose").isVisible(), true);
    await measure(s, "intake");
    await page.locator("#live").focus();
    await page.keyboard.press("Tab");
    await vault.locator("#choose:focus-visible").waitFor();
    await page.keyboard.press("Tab");
    await vault.locator("#dropzone [data-paste]:focus-visible").waitFor();
    assert.deepEqual(await vault.evaluate(geometry, { min: view === "phone" ? 44 : 28, focus: true }), []);
    await page.keyboard.press("Enter");
    await vault.locator("#paste-text:focus").waitFor();
    await measure(s, "paste input");
    await page.keyboard.press("Tab");
    await vault.locator("#paste-cancel:focus-visible").waitFor();
    await page.keyboard.press("Space");
    await vault.locator("#dropzone [data-paste]:focus-visible").waitFor();
    const mark = s.seen.length;
    for (const id of ["TM-0412", "TM-0413"]) {
      await example(vault, id);
      assert.ok(await vault.locator(".work-head").evaluate((h) => h.getBoundingClientRect().top >= 0));
      assert.equal(await vault.locator("#cohorts .row").count(), 10);
      await measure(s, id);
      const list = vault.locator("#cohorts");
      const before = await list.boundingBox();
      const other = list.locator('.row[aria-current="false"]').first();
      const target = await other.getAttribute("data-offer");
      await other.click();
      await vault.locator(`#finding[data-offer="${target}"]`).waitFor();
      await measure(s, id + " detail");
      if (view === "phone") await vault.click("#back");
      assert.equal((await list.boundingBox()).width, before.width);
      await vault.click("#replace");
      await isolated(s, mark, patient);
    }
    await drop(vault, patient);
    await screen(s, patient, "PDF");
    await isolated(s, mark, patient);
    await vault.click("#replace");
    await vault.click("#dropzone [data-paste]");
    await vault.fill("#paste-text", "No readable measurements");
    await vault.click("#paste-read");
    await vault.locator("#paste-empty").waitFor();
    await measure(s, "empty paste");
    const pasted = await syntheticPatient();
    await vault.fill("#paste-text", pasted.text);
    await vault.click("#paste-read");
    await screen(s, pasted, "pasted");
    await vault.locator('#cohorts [data-offer="thoracic:NCT07087223:phase-ii"]').click();
    await vault.locator('#finding[data-offer="thoracic:NCT07087223:phase-ii"]').waitFor();
    await vault.click(".checks summary");
    await measure(s, "checks");
    await isolated(s, mark, pasted);
    const download = page.waitForEvent("download");
    const text = await dossierText(s);
    assert.equal(await vault.evaluate((url) => window.blobTypes[url], (await download).url()), "application/pdf");
    assert.ok(text.includes("Imported report. Values were read from pasted report text in this browser and confirmed by the person who exported this dossier."));
    assert.ok(text.includes(`CrCl ${pasted.crcl} mL/min`));
    assert.doesNotMatch(text, /Source file name/);
    await isolated(s, mark, pasted);
    await isolated(s, mark, patient);
    await measure(s, "exported");
    await vault.click("#replace");
    await example(vault);
    await isolated(s, mark, pasted);
  });

  test(`${width}×${height}: centers, consent, live answer, request preview and public pages`, async (t) => {
    const s = await visit(site, { view });
    t.after(() => s.context.close());
    const { page, vault } = s;
    await s.fundLive();
    await example(vault);
    const heads = page.locator("#centers .slip-head");
    assert.deepEqual(await heads.evaluateAll((nodes) => nodes.map((el) => el.ariaExpanded)), ["false", "false", "false"]);
    await heads.first().click();
    await heads.first().press("Space");
    assert.equal(await heads.first().getAttribute("aria-expanded"), "false");
    for (const id of CENTERS) await openCenter(page, id);
    await measure(s, "centers");
    for (const selector of ["#add-center", "#registry", "#planner"]) {
      const summary = page.locator(`details:has(${selector}) > summary`);
      await summary.click();
      await page.locator(selector).waitFor();
      await measure(s, selector);
      await summary.click();
    }
    const target = "regional:NCT06106802:main";
    await s.pick(target);
    await vault.locator(`#finding[data-offer="${target}"]`).waitFor();
    assert.equal(await vault.locator('#cohorts .row[aria-current="true"]').getAttribute("data-offer"), target);
    await measure(s, "selected");
    await page.locator(".offer.selected button.request").click();
    await page.waitForSelector("#request[open]");
    await measure(s, "preview", { vault: false });
    await page.keyboard.press("Escape");
    await page.waitForSelector("#request", { state: "hidden" });
    await page.click("#privacy");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#privacy-pop").isVisible(), false);
    await page.keyboard.press("Space");
    assert.equal(await page.locator("#privacy-pop").isVisible(), true);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    assert.equal(await page.locator("#live:focus-visible").count(), 1);
    await measure(s, "keyboard", { vault: false, focus: true });
    await page.keyboard.press("Enter");
    await page.waitForSelector("#consent[open]");
    await measure(s, "consent", { vault: false });
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => window.trialmatch.log.runs[0]?.outcome === "declined");
    assert.equal(s.partnerRequests().filter((r) => r.method === "POST").length, 0);
    await s.askLive();
    assert.equal(await page.locator('[data-state="live"].slip').count(), 3);
    await measure(s, "live");
    await page.goto(site.origins.trialmatch + "/results");
    await page.locator('#results[aria-busy="false"] #compare tbody').waitFor();
    await measure(s, "results", { vault: false });
    await page.locator("#every-pair summary").click();
    await page.locator("#only-diff").uncheck();
    assert.equal(await page.locator("#pairs tbody tr").count(), 150);
    await measure(s, "all pairs", { vault: false });
    await page.goto(site.origins.trialmatch + "/conformance");
    await page.locator('#conformance[aria-busy="false"] #origins tbody').waitFor();
    assert.match(await page.locator("#origins-meta").innerText(), /4 of 4 answered/);
    await measure(s, "conformance", { vault: false });
    await page.goto(site.origins.thoracic);
    await page.locator("#lookup").waitFor();
    await measure(s, "center home", { vault: false });
  });
}

test("390 px benchmark header text stays inside its own column, including wrapped fragments", async (t) => {
  const s = await visit(site, { view: "phone" });
  t.after(() => s.context.close());
  const { page } = s;
  await page.goto(site.origins.trialmatch + "/results");
  await page.locator('#results[aria-busy="false"] #compare tbody').waitFor();
  for (const id of ["matrices", "stress-pairs", "every-pair"]) await page.locator("#" + id + " summary").click();
  const metrics = await page.evaluate(async () => {
    await document.fonts.ready;
    const overlaps = [];
    let compared = 0;
    for (const cell of document.querySelectorAll("th")) {
      const col = cell.getBoundingClientRect();
      const text = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      while (text.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(text.currentNode);
        for (const rect of range.getClientRects()) {
          if (cell.closest("#compare thead")) compared++;
          const pixels = Math.max(col.left - rect.left, rect.right - col.right);
          if (pixels > 0) overlaps.push({ header: cell.textContent, pixels });
        }
      }
    }
    return { width: innerWidth, compared, overlaps };
  });
  assert.equal(metrics.width, 390);
  assert.ok(metrics.compared >= 3);
  assert.deepEqual(metrics.overlaps, []);
  assert.deepEqual(s.errors, []);
});

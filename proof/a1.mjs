import { launch, origins, save, unfold, vaultFrame, pickSample } from "./lib.mjs";

const o = origins(process.argv[2] ?? "origins.live.json");
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");

const PDF_CASES = [
  { file: "synthetic-pathology-tm0412.pdf", expect: (r) => r.status === "text" && r.candidates >= 10 },
  { file: "synthetic-ngs-two-column.pdf", expect: (r) => r.status === "text" && r.candidates >= 4 && r.ambiguities >= 1 },
  { file: "synthetic-scan-image-only.pdf", expect: (r) => r.status === "no-text" && r.candidates === 0 },
  { file: "synthetic-protected.pdf", expect: (r) => r.status === "protected" && r.candidates === 0 },
];

async function pdfText(bytes) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useWasm: false }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i += 1) pages.push((await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(" "));
  return { pages: doc.numPages, text: pages.join("\n") };
}

async function dossier(page, vault, caseId, expect) {
  await vault.selectOption("#case-select", caseId);
  const download = page.waitForEvent("download");
  await vault.click("#export");
  const file = await download;
  const path = save(`a1/dossier-${caseId}.pdf`, new Uint8Array());
  await file.saveAs(path);
  const { readFileSync } = await import("node:fs");
  const { pages, text } = await pdfText(readFileSync(path));
  const flat = text.replace(/\s+/g, " ");
  const checks = {
    has_label: flat.includes(expect.label),
    has_quote: expect.quote ? flat.includes(expect.quote) : true,
    has_unchecked_section: /not checked/i.test(flat),
    has_required_copy: flat.includes("Your oncology team confirms eligibility"),
    forbidden_words: ["ELIGIBLE", "VERIFIED MATCH", "HIPAA compliant", "Not a Medical Device"].filter((w) => flat.includes(w)),
  };
  const meta = await vault.evaluate(() => window.vault.lastDossier.screenings);
  return { caseId, file: path, pages, checks, screenings: meta, ok: checks.has_label && checks.has_quote && checks.has_unchecked_section && checks.has_required_copy && !checks.forbidden_words.length };
}

async function run(kind) {
  const browser = await launch(kind);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const failures = [];
  const console = [];
  page.on("requestfailed", (r) => failures.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) console.push(m.text()); });
  try {
    await page.goto(`${o.trialmatch}/`);
    const vault = await vaultFrame(page);
    await vault.waitForSelector('.finding[data-verdict="borderline"]');
    await page.waitForFunction(() => window.trialmatch.log.registryReads.filter((r) => r.kind === "detail").length >= 9, null, { timeout: 30_000 });
    await unfold(page, "#sweep");
    await page.click("#sweep");
    await page.waitForFunction(() => window.trialmatch.log.sweep, null, { timeout: 60_000 });
    const log = await page.evaluate(() => window.trialmatch.log);
    const searches = log.registryReads.filter((r) => r.kind === "search");
    const firstPages = searches.filter((r) => r.page === 1 && r.ok);
    const tokenPages = searches.filter((r) => r.page === 2 && r.ok && r.token && r.rows >= 10);
    const details = log.registryReads.filter((r) => r.kind === "detail" && r.ok && ["NCT07087223", "NCT07100080"].includes(r.nct));
    const cors = [...failures, ...console.filter((t) => /CORS|Access-Control/i.test(t))];
    const registry = { first_pages: firstPages.length, token_pages: tokenPages.length, details: details.length, reads_ok: firstPages.length + tokenPages.length + details.length, unique_studies: log.sweep.unique, cors_failures: cors.length, rows: log.sweep.rows, ms: searches.map((r) => r.ms) };
    registry.pass = registry.reads_ok === 12 && registry.unique_studies >= 50 && registry.cors_failures === 0;

    await vault.evaluate(() => window.vault.libs);
    const after = [];
    context.on("request", (r) => after.push(r.url()));
    const pdf = [];
    for (const c of PDF_CASES) {
      const before = await vault.evaluate(() => window.vault.intakeResults.length);
      await pickSample(vault, c.file);
      await vault.waitForFunction((n) => window.vault.intakeResults.length > n, before);
      const result = await vault.evaluate(() => window.vault.intakeResults.at(-1));
      pdf.push({ ...result, pass: c.expect(result) });
    }
    const requestsAfterSelection = after.length;
    await pickSample(vault, "synthetic-pathology-tm0412.pdf");
    await vault.click(".intake-actions .quiet");
    await vault.click(".intake-actions .primary");
    await vault.waitForSelector('.finding[data-verdict="borderline"]');
    await page.screenshot({ path: save(`a1/${kind}-imported.png`, new Uint8Array()) });
    const importedVerdicts = await vault.evaluate(() => window.vault.rendered);
    const dossiers = [
      await dossier(page, vault, "TM-0412", { label: "Documented criterion conflict", quote: "Creatinine clearance (Ccr)" }),
      await dossier(page, vault, "imported", { label: "Documented criterion conflict", quote: "Creatinine clearance (Ccr)" }),
    ];
    const requestsAfterAll = after.filter((u) => !u.startsWith("blob:")).length;
    return { browser: kind, registry, pdf: { cases: pdf, passed: pdf.filter((p) => p.pass).length, requests_after_selection: requestsAfterSelection, requests_after_import_and_dossiers: requestsAfterAll }, imported: importedVerdicts, dossiers, cors_or_failures: cors };
  } finally {
    await browser.close();
  }
}

const results = [];
for (const kind of ["chromium", "webkit"]) results.push(await run(kind));
save("a1/a1.json", results);
for (const r of results) {
  console.log(r.browser, "registry", r.registry.reads_ok, "/12 unique", r.registry.unique_studies, "cors", r.registry.cors_failures, "| pdf", r.pdf.passed, "/4 requests after", r.pdf.requests_after_selection, r.pdf.requests_after_import_and_dossiers, "| dossiers", r.dossiers.filter((d) => d.ok).length, "/2");
}

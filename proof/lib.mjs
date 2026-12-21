import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
export const origins = (file) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
export const OTARI = "https://api.otari.ai/api/v1/chat/completions";
export const OUT = process.env.PROOF_OUT ?? new URL("../out/proof/", import.meta.url).pathname;

export function save(name, value) {
  const path = `${OUT}/${name}`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === "string" || value instanceof Uint8Array ? value : `${JSON.stringify(value, null, 2)}\n`);
  return path;
}

export async function launch(kind = "chromium") {
  return playwright[kind].launch({ headless: true });
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
export const maskRandom = (s) => String(s ?? "").replace(UUID, "<uuid>").replace(/"request_nonce":"[^"]+"/g, '"request_nonce":"<nonce>"');

export function recordEgress(context, { own }) {
  const seen = [];
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol === "data:" || url.protocol === "blob:") return;
    seen.push({ method: request.method(), url: maskRandom(request.url()), origin: url.origin, own: own.includes(url.origin), body: maskRandom(request.postData() ?? ""), frame: request.isNavigationRequest() ? "navigation" : new URL(request.frame().url()).origin });
  });
  return seen;
}

function sse(chunks) {
  return chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
}

export function proposalFor(records) {
  return {
    contract: "trialmatch-offer/v1",
    records_version: records.records_version,
    offers: records.trials.flatMap((t) => t.cohorts.map((c) => {
      const memo = records.memo.find((m) => m.text.includes(t.nct)) ?? records.memo[0];
      return { nct: t.nct, cohort_id: c.cohort_id, status: c.status, slots_open: c.slots_open, stipend: c.stipend, first_visit: c.first_visit, evidence: [{ memo_id: memo.id, quote: memo.text }] };
    })),
  };
}

export async function stubRouter(context, { records, mutate = (body) => body, calls = [] }) {
  await context.route(OTARI, async (route) => {
    const request = route.request();
    const body = JSON.parse(request.postData());
    calls.push({ model: body.model, reasoning_effort: body.reasoning_effort ?? null, tools: (body.tools ?? []).map((t) => t.function.name), chars: request.postData().length });
    const text = JSON.stringify(body.messages);
    const match = records.find((r) => text.includes(r.records_version));
    const tool = (body.tools ?? []).find((t) => t.function.name === "offer_clerk");
    const usage = { prompt_tokens: 1200, completion_tokens: 200, total_tokens: 1400 };
    const chunks = match && tool
      ? [{ id: "stub-1", model: body.model, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "offer_clerk", arguments: JSON.stringify(mutate(proposalFor(match))) } }] }, finish_reason: null }] },
        { id: "stub-1", model: body.model, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage }]
      : [{ id: "stub-2", model: body.model, choices: [{ index: 0, delta: { content: "No proposal." }, finish_reason: "stop" }], usage }];
    await route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "access-control-allow-origin": "*" }, body: sse(chunks) });
  });
  return calls;
}

export async function vaultFrame(page) {
  const handle = await page.waitForSelector("#vault");
  return handle.contentFrame();
}

export async function previewRequest(page, center, index = 0) {
  const offer = page.locator(`[data-center="${center}"] li.offer`).nth(index);
  const pick = offer.locator(".offer-pick");
  if ((await pick.getAttribute("aria-expanded")) !== "true") await pick.click();
  await offer.locator("button.request").click();
}

export async function unfold(page, inside) {
  await page.locator(`details.fold:not([open]):has(${inside}) > summary`).click();
}

export async function confirmListed(vault) {
  const bulk = vault.locator(".intake-actions .quiet");
  if (await bulk.isEnabled()) await bulk.click();
  const genes = vault.locator(".intake-list li[data-detected] .chip");
  for (const button of await genes.all()) {
    if (await button.getAttribute("aria-pressed") === "false") await button.click();
  }
}

export async function pickSample(vault, file) {
  const button = vault.locator(`[data-sample="${file}"]`);
  if (!(await button.isVisible())) await vault.click("#more-samples");
  await button.click();
}

export async function allowAll(page) {
  await page.click("#live");
  await page.waitForSelector("#consent[open]");
  await page.click("#consent-allow");
}

export async function enterKey(page, key) {
  await page.locator('[data-agent-check="key"]').fill(key);
  await page.locator('[data-agent-check="key-save"]').click();
  await page.waitForSelector("#planner-setup:not([hidden])");
}

export function readKeychainKey(execFileSync) {
  return execFileSync("security", ["find-generic-password", "-s", "otari-hackathon", "-a", process.env.OTARI_ACCOUNT, "-w"], { encoding: "utf8" }).trim();
}

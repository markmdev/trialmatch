import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { MODEL, VERDICTS, systemPrompt, userPrompt } from "../benchmark/protocol.js";
import { mainPairs, stressPairs } from "../benchmark/pairs.js";

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
const OUT = new URL("../data/benchmark/raw-receipts.json", import.meta.url);
const CAP_USD = 0.28;
const PRICE = { input: Number(process.env.PRICE_IN_PER_M ?? 0.5) / 1e6, output: Number(process.env.PRICE_OUT_PER_M ?? 3) / 1e6 };

const key = execFileSync("security", ["find-generic-password", "-s", "otari-hackathon", "-a", process.env.OTARI_ACCOUNT, "-w"], { encoding: "utf8" }).trim();
const lock = read("data/benchmark/lock.json");
if (createHash("sha256").update(systemPrompt()).digest("hex") !== lock.system_prompt_sha256) throw new Error("System prompt differs from the registered one");

const pairs = [...mainPairs(read), ...stressPairs(read)];
const limit = Number(process.argv[2] ?? pairs.length);
const done = existsSync(OUT) ? read("data/benchmark/raw-receipts.json") : { model: MODEL, system_prompt_sha256: lock.system_prompt_sha256, receipts: [] };
const seen = new Set(done.receipts.map((r) => r.pair));

function json(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function parse(text) {
  const body = text.replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  const answer = json(body.slice(body.indexOf("{"), body.lastIndexOf("}") + 1));
  if (!answer) return null;
  const verdict = Object.entries(VERDICTS).find(([, label]) => label.toLowerCase() === String(answer.verdict).trim().toLowerCase())?.[0];
  return verdict ? { verdict, deciding: answer.deciding_criteria ?? [], reason: answer.reason ?? "" } : null;
}

const spent = () => done.receipts.reduce((n, r) => n + (r.cost_usd ?? r.bound_usd), 0);
let calls = 0;
for (const pair of pairs) {
  if (seen.has(pair.id) || calls >= limit) continue;
  const messages = [{ role: "system", content: systemPrompt() }, { role: "user", content: userPrompt(pair) }];
  const chars = messages.reduce((n, m) => n + m.content.length, 0);
  const bound = (chars / 2.5) * PRICE.input + MODEL.max_tokens * PRICE.output;
  if (spent() + bound > CAP_USD) {
    console.log(`Stopped before ${pair.id}: spent bound ${spent().toFixed(4)} + next ${bound.toFixed(4)} would pass ${CAP_USD}`);
    break;
  }
  const started = Date.now();
  const response = await fetch(MODEL.route, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL.model, reasoning_effort: MODEL.reasoning_effort, temperature: MODEL.temperature, max_tokens: MODEL.max_tokens, stream: false, messages }),
  });
  const requestId = response.headers.get("otari-request-id");
  const data = json(await response.text()) ?? {};
  const text = data.choices?.[0]?.message?.content ?? "";
  const parsed = response.ok ? parse(text) : null;
  done.receipts.push({
    pair: pair.id,
    kind: pair.kind,
    status: response.status,
    request_id: requestId,
    model_returned: data.model ?? response.headers.get("otari-model"),
    ms: Date.now() - started,
    usage: data.usage ?? null,
    bound_usd: Number(bound.toFixed(6)),
    ...(data.usage?.cost_usd !== undefined ? { cost_usd: Number(data.usage.cost_usd) } : {}),
    verdict: parsed?.verdict ?? "unknown",
    parsed: Boolean(parsed),
    deciding: parsed?.deciding ?? [],
    reason: parsed?.reason ?? "",
    raw: text.slice(0, 2000),
  });
  calls++;
  writeFileSync(OUT, `${JSON.stringify(done, null, 1)}\n`);
}

for (const r of done.receipts) {
  if (r.cost_usd === undefined && r.usage?.cost_usd !== undefined) r.cost_usd = Number(r.usage.cost_usd);
  if (r.settled || !r.request_id) continue;
  const response = await fetch(`https://api.otari.ai/api/v1/usage/requests/${encodeURIComponent(r.request_id)}`, { headers: { authorization: `Bearer ${key}` } });
  if (!response.ok) continue;
  const usage = await response.json();
  if (typeof usage.cost === "number") r.cost_usd = usage.cost;
  r.settled = { status: usage.status ?? null, tokens: usage.tokens ?? usage.total_tokens ?? null };
}
done.settled_usd = Number(done.receipts.reduce((n, r) => n + (r.cost_usd ?? 0), 0).toFixed(6));
done.unsettled = done.receipts.filter((r) => r.cost_usd === undefined).length;
done.recorded_on ??= new Date().toISOString().slice(0, 10);
writeFileSync(OUT, `${JSON.stringify(done, null, 1)}\n`);
console.log(JSON.stringify({ receipts: done.receipts.length, calls_this_run: calls, settled_usd: done.settled_usd, unsettled: done.unsettled, unparsed: done.receipts.filter((r) => !r.parsed).length, statuses: [...new Set(done.receipts.map((r) => r.status))], models: [...new Set(done.receipts.map((r) => r.model_returned))] }));

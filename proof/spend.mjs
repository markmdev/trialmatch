import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { OUT, save } from "./lib.mjs";
import { otariKey, settle } from "./otari.mjs";

const ids = new Set(process.argv.slice(2));
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (name.endsWith(".json")) collect(JSON.parse(readFileSync(path, "utf8")));
  }
}
function collect(value) {
  if (Array.isArray(value)) value.forEach(collect);
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (k === "request_id" && typeof v === "string") ids.add(v);
      else if (k === "request_ids" && Array.isArray(v)) v.forEach((id) => ids.add(id));
      else collect(v);
    }
  }
}
walk(OUT);
const settled = await settle([...ids], otariKey());
const rows = Object.entries(settled).map(([id, s]) => ({ id, status: s.status ?? `missing ${s.missing}`, cost: Number(s.cost_usd ?? 0), tokens: s.total_tokens ?? null }));
const total = rows.reduce((n, r) => n + r.cost, 0);
save("spend.json", { settled_requests: rows.length, unsettled: rows.filter((r) => r.status !== "success").length, total_usd: total, max_request_usd: Math.max(...rows.map((r) => r.cost)), rows });
console.log(JSON.stringify({ settled_requests: rows.length, unsettled: rows.filter((r) => r.status !== "success").length, total_usd: total, max_request_usd: Math.max(...rows.map((r) => r.cost)) }));

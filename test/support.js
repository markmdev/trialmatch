import { readFileSync } from "node:fs";

export const readJson = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
export const frozen = (nct) => readJson(`data/frozen/${nct}.json`);

export function merge(base, patch) {
  if (patch === null) return undefined;
  if (Array.isArray(patch) || typeof patch !== "object") return patch;
  const out = { ...(base ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    const merged = merge(base?.[key], value);
    if (merged === undefined) delete out[key];
    else out[key] = merged;
  }
  return out;
}

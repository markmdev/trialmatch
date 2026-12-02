import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { CENTER_IDS, centerFiles, plannerBundle } from "./bundles.js";

export function write(name, files) {
  const base = new URL(`../dist/${name}/`, import.meta.url);
  rmSync(base, { recursive: true, force: true });
  for (const [path, body] of files) {
    const target = new URL(path, base);
    mkdirSync(dirname(target.pathname), { recursive: true });
    writeFileSync(target, body);
  }
  return files.size;
}

export function buildAll(origins, options = {}) {
  const out = { trialmatch: write("trialmatch", plannerBundle(origins, options)) };
  for (const id of CENTER_IDS) out[id] = write(id, centerFiles(id, origins).files);
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const origins = JSON.parse(readFileSync(process.argv[2] ?? "origins.local.json", "utf8"));
  for (const [name, count] of Object.entries(buildAll(origins))) console.log(`dist/${name}: ${count} files`);
}

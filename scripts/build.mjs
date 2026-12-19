import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { CENTER_IDS, centerFiles, plannerBundle } from "./bundles.js";

const DIST = new URL("../dist/", import.meta.url);

export function write(name, files, out = DIST) {
  const base = new URL(`${name}/`, out);
  rmSync(base, { recursive: true, force: true });
  for (const [path, body] of files) {
    const target = new URL(path, base);
    mkdirSync(dirname(target.pathname), { recursive: true });
    writeFileSync(target, body);
  }
  return files.size;
}

export function buildAll(origins, { out = DIST, ...options } = {}) {
  const counts = { trialmatch: write("trialmatch", plannerBundle(origins, options), out) };
  for (const id of CENTER_IDS) counts[id] = write(id, centerFiles(id, origins).files, out);
  return counts;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const origins = JSON.parse(readFileSync(process.argv[2] ?? "origins.local.json", "utf8"));
  for (const [name, count] of Object.entries(buildAll(origins))) console.log(`dist/${name}: ${count} files`);
}

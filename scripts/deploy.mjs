import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { buildAll } from "./build.mjs";

export function wranglerDeploy(folder) {
  const output = execFileSync("npx", ["--yes", "wrangler@4", "deploy", "--config", `dist/${folder}/wrangler.jsonc`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return {
    folder,
    url: /https:\/\/\S+\.workers\.dev/.exec(output)?.[0] ?? null,
    version: /Current Version ID: (\S+)/.exec(output)?.[1] ?? null,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const origins = JSON.parse(readFileSync(process.argv[2] ?? "origins.live.json", "utf8"));
  buildAll(origins);
  const names = process.argv.slice(3).length ? process.argv.slice(3) : ["thoracic", "biomarker", "regional", "trialmatch"];
  for (const name of names) console.log(JSON.stringify(wranglerDeploy(name)));
}

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
  const deploy = JSON.parse(readFileSync("deploy.live.json", "utf8"));
  buildAll(origins, { receiptsKv: deploy.receipts_kv });
  const names = process.argv.slice(3).length ? process.argv.slice(3) : ["thoracic", "biomarker", "regional", "trialmatch"];
  const versions = existsSync("out/deploy.json") ? JSON.parse(readFileSync("out/deploy.json", "utf8")) : {};
  for (const name of names) {
    const deployed = wranglerDeploy(name);
    versions[name] = { version: deployed.version, at: new Date().toISOString() };
    console.log(JSON.stringify({ folder: name, version: deployed.version }));
  }
  mkdirSync("out", { recursive: true });
  writeFileSync("out/deploy.json", `${JSON.stringify(versions, null, 2)}\n`);
}

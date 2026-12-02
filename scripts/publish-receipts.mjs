import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { receiptsFor } from "./bundles.js";

const origins = JSON.parse(readFileSync(process.argv[2] ?? "origins.live.json", "utf8"));
const { receipts_kv: namespace } = JSON.parse(readFileSync("deploy.live.json", "utf8"));
const folder = mkdtempSync(join(tmpdir(), "trialmatch-receipts-"));
try {
  const file = join(folder, "receipts.json");
  writeFileSync(file, receiptsFor(origins));
  execFileSync("npx", ["--yes", "wrangler@4", "kv", "key", "put", "receipts.json", "--path", file, "--namespace-id", namespace, "--remote"], { stdio: ["ignore", "ignore", "inherit"] });
  console.log(JSON.stringify({ published: "receipts.json", bytes: readFileSync(file).length }));
} finally {
  rmSync(folder, { recursive: true, force: true });
}

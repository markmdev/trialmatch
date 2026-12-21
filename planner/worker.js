import { DurableObject } from "cloudflare:workers";
import { JUDGE_CAP, PublicBudget, handlePlannerApi } from "./api.js";

export class JudgeBudget extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    if (ctx.id.name === "public") {
      this.publicBudget = new PublicBudget(ctx.storage.kv);
      return;
    }
    if (ctx.id.name !== "judge") throw new Error("Unknown relay budget");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS budget (id INTEGER PRIMARY KEY CHECK (id = 1), used INTEGER NOT NULL) STRICT");
    ctx.storage.sql.exec("INSERT OR IGNORE INTO budget (id, used) VALUES (1, 0)");
  }

  reserve() {
    if (this.publicBudget) return this.publicBudget.reserve();
    const row = this.ctx.storage.sql.exec("UPDATE budget SET used = used + 1 WHERE id = 1 AND used < ? RETURNING used", JUDGE_CAP).toArray()[0];
    return row ? { ok: true, used: row.used, cap: JUDGE_CAP } : { ok: false, used: JUDGE_CAP, cap: JUDGE_CAP };
  }

  status() {
    if (this.publicBudget) return this.publicBudget.status();
    return { used: this.ctx.storage.sql.exec("SELECT used FROM budget WHERE id = 1").one().used, cap: JUDGE_CAP };
  }
}

export default {
  async fetch(request, env) {
    if (!new URL(request.url).pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    return handlePlannerApi(request, {
      judgeToken: env.JUDGE_TOKEN,
      otariKey: env.JUDGE_OTARI_KEY,
      get budget() { return env.JUDGE_BUDGET.get(env.JUDGE_BUDGET.idFromName("judge")); },
      get publicBudget() { return env.JUDGE_BUDGET.get(env.JUDGE_BUDGET.idFromName("public")); },
      fetchImpl: (url, init) => fetch(url, init),
      version: { id: env.CF_VERSION_METADATA.id, tag: env.CF_VERSION_METADATA.tag || null },
      receipts: () => env.RECEIPTS.get("receipts.json"),
    });
  },
};

import { DurableObject } from "cloudflare:workers";
import { handleApi, newRecord, sameRequest } from "./api.js";

export class Ledger extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS prescreen_requests (request_nonce TEXT PRIMARY KEY NOT NULL, receipt_id TEXT NOT NULL, received_at TEXT NOT NULL, offer_id TEXT NOT NULL, offer_version TEXT NOT NULL, slot_id TEXT NOT NULL) STRICT");
  }

  find(nonce) {
    return this.ctx.storage.sql.exec("SELECT request_nonce, receipt_id, received_at, offer_id, offer_version, slot_id FROM prescreen_requests WHERE request_nonce = ?", nonce).toArray()[0] ?? null;
  }

  record(request) {
    const existing = this.find(request.request_nonce);
    if (existing) return { status: sameRequest(existing, request) ? "duplicate" : "conflict", record: existing };
    const record = newRecord(request);
    this.ctx.storage.sql.exec("INSERT INTO prescreen_requests (request_nonce, receipt_id, received_at, offer_id, offer_version, slot_id) VALUES (?, ?, ?, ?, ?, ?)", record.request_nonce, record.receipt_id, record.received_at, record.offer_id, record.offer_version, record.slot_id);
    return { status: "created", record };
  }

  count() {
    return this.ctx.storage.sql.exec("SELECT COUNT(*) AS n FROM prescreen_requests").one().n;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    const ledger = env.LEDGER.get(env.LEDGER.idFromName("ledger"));
    const records = async () => (await env.ASSETS.fetch(new URL("/offers/records.json", url))).json();
    return handleApi(request, { ledger, records });
  },
};

import { recordsExpired } from "./offer.js";

export const FIELDS = ["offer_id", "offer_version", "slot_id", "request_nonce"];
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export function newRecord(request) {
  return { ...request, receipt_id: `R-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, received_at: new Date().toISOString() };
}

export function sameRequest(a, b) {
  return FIELDS.every((k) => a[k] === b[k]);
}

function validRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "Body must be a JSON object";
  const keys = Object.keys(body);
  if (keys.length !== FIELDS.length || !FIELDS.every((k) => keys.includes(k))) return `Send exactly ${FIELDS.join(", ")}`;
  if (FIELDS.some((k) => typeof body[k] !== "string" || !body[k] || body[k].length > 120)) return "Every field must be short text";
  if (!/^[0-9a-f-]{32,64}$/i.test(body.request_nonce)) return "request_nonce must be a random code";
  return null;
}

function checkOffer(records, body, now) {
  const [center, nct, cohortId] = body.offer_id.split(":");
  const trial = records.trials.find((t) => t.nct === nct);
  const cohort = trial?.cohorts.find((c) => c.cohort_id === cohortId);
  if (center !== records.center.id || !cohort) return "No such offer at this site";
  if (body.offer_version !== records.records_version) return `Offer version ${body.offer_version} is out of date; the site publishes ${records.records_version}`;
  if (recordsExpired(records, now)) return `This site's offers expired on ${records.valid_until}`;
  if (trial.requests === "disabled") return "This study does not take requests here";
  if (cohort.status !== "open" || cohort.slots_open < 1) return `${cohort.label} is ${cohort.status} at this site`;
  if (body.slot_id !== `${cohort.cohort_id}@${cohort.first_visit}`) return "That slot is no longer published";
  return null;
}

export async function handleApi(request, { ledger, records, now = () => new Date() }) {
  const url = new URL(request.url);
  if (url.pathname === "/api/prescreen-requests" && request.method === "POST") {
    if (request.headers.get("origin") !== url.origin) return json(403, { error: "Requests are accepted only from this site's own confirmation window" });
    let body;
    try {
      body = await request.json();
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return json(400, { error: "Body must be JSON" });
    }
    const invalid = validRequest(body) ?? checkOffer(await records(), body, now());
    if (invalid) return json(422, { error: invalid });
    const { status, record } = await ledger.record(body);
    if (status === "conflict") return json(409, { error: "This request code was already used for a different request" });
    return json(status === "created" ? 201 : 200, { record, duplicate: status === "duplicate" });
  }
  const lookup = /^\/api\/prescreen-requests\/([0-9a-f-]{32,64})$/i.exec(url.pathname);
  if (lookup && request.method === "GET") {
    const record = await ledger.find(lookup[1]);
    return record ? json(200, { record }) : json(404, { error: "No request with this code" });
  }
  if (url.pathname === "/api/ledger-count" && request.method === "GET") return json(200, { count: await ledger.count() });
  return json(404, { error: "Not found" });
}

export class MemoryLedger {
  constructor() {
    this.rows = new Map();
  }

  find(nonce) {
    return this.rows.get(nonce) ?? null;
  }

  record(request) {
    const existing = this.find(request.request_nonce);
    if (existing) return { status: sameRequest(existing, request) ? "duplicate" : "conflict", record: existing };
    const record = newRecord(request);
    this.rows.set(record.request_nonce, record);
    return { status: "created", record };
  }

  count() {
    return this.rows.size;
  }
}

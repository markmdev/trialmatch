import { RECEIPT_SCHEMA, REQUEST_ACTION, REQUEST_SCHEMA, findCohort, requestBlock } from "../tm/offer.js";

const CALLERS = JSON.parse(document.querySelector("meta[name=trialmatch-callers]")?.content ?? "[]");
const FIELDS = ["offer_id", "offer_version", "slot_id", "request_nonce"];
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

async function records() {
  const response = await fetch("../offers/records.json", { cache: "no-store" });
  if (!response.ok) throw new Error(`Records answered ${response.status}`);
  return response.json();
}

async function readBack(nonce) {
  const response = await fetch(`../api/prescreen-requests/${encodeURIComponent(nonce)}`, { cache: "no-store" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Receipt lookup answered ${response.status}`);
  return (await response.json()).record;
}

function receipt(record, message) {
  return { status: "received", message, receipt_id: record.receipt_id, received_at: record.received_at, offer_id: record.offer_id, offer_version: record.offer_version, slot_id: record.slot_id, request_nonce: record.request_nonce, read_back: true };
}

function screen(recs, title, ...body) {
  document.body.replaceChildren(el("main", { className: "window" },
    el("header", { className: "who" }, el("span", { className: "center", textContent: recs.center.name }), el("span", { className: "badge", textContent: "Test center" })),
    el("h1", { textContent: title, tabIndex: -1 }),
    ...body));
  document.querySelector("h1").focus();
}

const SIMULATED = "This is a test center, not a hospital. No hospital is contacted and no clinical visit is booked.";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso) => { const [y, m, d] = iso.slice(0, 10).split("-").map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const time = (iso) => `${day(iso)}, ${iso.slice(11, 16)} UTC`;
const notice = (text) => el("p", { className: "notice", textContent: text });
const quiet = (text) => el("p", { className: "quiet", textContent: text });
const actions = (...buttons) => el("div", { className: "actions" }, ...buttons);

function summary(found, ...more) {
  const row = (term, ...value) => [el("dt", { textContent: term }), el("dd", {}, ...value)];
  return el("dl", { className: "summary" },
    ...row("Trial", el("span", { className: "nct", textContent: found.trial.nct }), el("span", { textContent: found.trial.short })),
    ...row("Cohort", found.cohort.label),
    ...row("First visit", day(found.cohort.first_visit)),
    ...more.flatMap(([term, value]) => row(term, value)));
}

function sentFields(args, label) {
  return el("details", { className: "sent" },
    el("summary", { textContent: label }),
    el("table", { className: "fields" }, ...FIELDS.map((k) => el("tr", {}, el("th", { textContent: k }), el("td", { textContent: args[k] })))));
}

const recorded = (record) => [["Receipt", record.receipt_id], ["Received", time(record.received_at)]];

const NOT_SENT = {
  unknown: () => "This site publishes no such cohort.",
  expired: ({ recs }) => `This site's offers expired on ${day(recs.valid_until)}.`,
  superseded: ({ recs, args }) => `This offer is version ${args.offer_version}; the site now publishes ${recs.records_version}. Refresh the offer first.`,
  "no-requests": () => "This study does not take requests here.",
  "not-open": ({ cohort }) => `${cohort.label} is ${cohort.status} at this site.`,
  "slot-changed": () => "That slot is no longer published.",
  "visit-passed": ({ cohort }) => `The first visit on ${day(cohort.first_visit)} has passed. This slot can no longer be requested.`,
};

function confirmAndSend(args, callerOrigin) {
  return new Promise((resolve, reject) => {
    records().then((recs) => {
      const block = requestBlock(recs, args);
      const problem = block ? NOT_SENT[block.kind]({ recs, args, cohort: block.cohort }) : null;
      const found = findCohort(recs, args.offer_id);
      const who = new URL(callerOrigin).host;
      if (problem) {
        screen(recs, "Request not sent", el("p", { textContent: problem }), quiet("Nothing was recorded."),
          actions(el("button", { textContent: "Close", onclick: () => resolve({ status: "refused", message: problem }) })));
        return;
      }
      const send = el("button", { className: "primary", textContent: "Send request" });
      const cancel = el("button", { textContent: "Cancel" });
      screen(recs, "Pre-screen slot request",
        quiet(`Asked by ${who}`),
        summary(found),
        notice(`${SIMULATED} Sending only records a simulated receipt in this test center's ledger.`),
        el("p", { textContent: "This site receives the offer, its version, the slot and a single-use request code. No name, contact details, medical information or screening result is sent." }),
        sentFields(args, "Exactly what is sent"),
        actions(cancel, send));
      cancel.onclick = () => {
        screen(recs, "Request cancelled", el("p", { textContent: "Nothing was sent or recorded." }));
        reject(new Error("User declined; action not started."));
      };
      send.onclick = async () => {
        send.disabled = true;
        cancel.disabled = true;
        let response;
        try {
          response = await fetch("../api/prescreen-requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(FIELDS.map((k) => [k, args[k]]))), signal: AbortSignal.timeout(10_000) });
        } catch (error) {
          const lookup = el("button", { className: "primary", textContent: "Look up receipt" });
          const close = el("button", { textContent: "Close" });
          screen(recs, "Outcome unknown", el("p", { textContent: `The request may or may not have reached ${recs.center.name} (${error.name === "TimeoutError" ? "no answer in 10 s" : "connection lost"}). It was not sent again.` }), summary(found), sentFields(args, "Exactly what was sent"), actions(close, lookup));
          close.onclick = () => resolve({ status: "unknown", message: "Outcome unknown. The request was not sent again. Look up the receipt before trying again." });
          lookup.onclick = async () => {
            const record = await readBack(args.request_nonce);
            if (record) {
              screen(recs, "Simulated receipt recorded", notice(`Found on ${recs.center.name}'s ledger. ${SIMULATED}`), summary(found, ...recorded(record)), sentFields(record, "Exactly what was recorded"));
              resolve(receipt(record, `Simulated receipt found on ${recs.center.name}'s ledger after the connection dropped; the request was not sent again. ${SIMULATED}`));
            } else {
              screen(recs, "No request on file", el("p", { textContent: "Nothing with this request code reached the site. It was not sent again." }));
              resolve({ status: "unknown", message: "No receipt found and nothing was sent again." });
            }
          };
          return;
        }
        if (!response.ok) {
          const why = (await response.json()).error ?? `HTTP ${response.status}`;
          screen(recs, "Request not recorded", el("p", { textContent: why }));
          resolve({ status: "refused", message: why });
          return;
        }
        const record = await readBack(args.request_nonce);
        if (!record || FIELDS.some((k) => record[k] !== args[k])) {
          screen(recs, "Outcome unknown", el("p", { textContent: "The site answered, but its ledger did not read back the same request." }));
          resolve({ status: "unknown", message: "The ledger did not read back the same request." });
          return;
        }
        screen(recs, "Simulated receipt recorded", notice(`${recs.center.name} recorded a simulated receipt and read it back from its ledger. ${SIMULATED}`), summary(found, ...recorded(record)), sentFields(record, "Exactly what was recorded"));
        resolve(receipt(record, `${recs.center.name} recorded a simulated receipt and read it back from its ledger. ${SIMULATED}`));
      };
    }, reject);
  });
}

export function registerActions(actions) {
  actions.register({
    name: REQUEST_ACTION,
    description: "Records one simulated pre-screen slot request at this test center: offer ID and version, slot ID and a single-use request code. Nothing about the patient. No hospital is contacted and no clinical visit is booked. The center confirms in its own window, checks the offer version and expiry, and records each request code once.",
    inputSchema: REQUEST_SCHEMA,
    outputSchema: RECEIPT_SCHEMA,
    effect: "irreversible",
    availability: "top-level",
    callerOrigins: CALLERS,
    confirmsInWindow: true,
    execute: (args, { callerOrigin }) => confirmAndSend(args, callerOrigin),
  });
}

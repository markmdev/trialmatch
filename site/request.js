import { ActionRegistry } from "../runtime/actions.js";
import { ActionBridgeClient, setActionWindowPrompt } from "../runtime/action-transport.js";
import { randomUuid } from "../runtime/web-crypto.js";
import { REQUEST_ACTION } from "../publisher/offer.js";
import { fullDate } from "./dates.js";

export const FIELDS = ["offer_id", "offer_version", "slot_id", "request_nonce"];
export const NOT_SENT = ["The report and every value read from it", "Your screening result for this trial", "Your name, contact details or model key"];

export function requestSummary(offer, center) {
  return [
    { label: "Trial", value: offer.trial.short, nct: offer.trial.nct },
    { label: "Center", value: center.records.center.name },
    { label: "Cohort", value: offer.cohort.label },
    { label: "Visit window", value: `First visit ${fullDate(offer.cohort.first_visit)}` },
  ];
}

export function requestArgs(offer) {
  return { offer_id: offer.offer_id, offer_version: offer.offer_version, slot_id: offer.slot_id, request_nonce: randomUuid() };
}

export async function requestSlot({ center, args, preview }) {
  if (center.manifest.actions.version !== 1) throw new Error("Unsupported action protocol.");
  const bridge = new ActionBridgeClient(center.bridgeUrl, center.manifest.brand);
  setActionWindowPrompt(preview);
  try {
    await bridge.connect(true);
    const catalog = await bridge.request("catalog");
    if (!Array.isArray(catalog) || catalog.length > 100) throw new Error("Invalid remote action catalog.");
    const matches = catalog.filter((a) => a.name === REQUEST_ACTION);
    if (matches.length !== 1) throw new Error("The center did not publish a unique slot request action.");
    const actions = new ActionRegistry();
    const ref = actions.register({ base: center.origin, network: center.network }, matches[0],
      (values, { requestId }) => bridge.request("execute", { name: REQUEST_ACTION, args: values, requestId }));
    const plan = actions.prepare({ kind: "action", action: ref, arguments: args });
    const [receipt] = await actions.execute(plan, async () => true, randomUuid());
    if (receipt.status === "succeeded") return receipt.result;
    if (/action not started/i.test(receipt.error ?? "")) return { status: "declined", message: "Cancelled in the center's window. Nothing was sent." };
    return { status: "unknown", message: receipt.error };
  } finally {
    setActionWindowPrompt(null);
    bridge.dispose();
  }
}

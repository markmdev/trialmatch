import { ActionRegistry } from "../runtime/actions.js";
import { registerRemoteActions, setActionWindowPrompt } from "../runtime/action-transport.js";
import { randomUuid } from "../runtime/web-crypto.js";
import { REQUEST_ACTION } from "../publisher/offer.js";

export const FIELDS = ["offer_id", "offer_version", "slot_id", "request_nonce"];
export const NOT_SENT = ["Your report and every value read from it", "Screening results and conflicts", "Age, labs, genomics and treatment history", "Your name, contact details and Otari key"];

const actions = new ActionRegistry();

async function actionFor(center) {
  const scope = { base: center.origin, network: center.network };
  await registerRemoteActions(actions, scope, center.manifest);
  const found = actions.catalog(scope).find((a) => a.name === REQUEST_ACTION);
  if (!found) throw new Error(`${center.records.center.name} shares no ${REQUEST_ACTION} action with this site.`);
  return found.ref;
}

export function requestArgs(offer) {
  return { offer_id: offer.offer_id, offer_version: offer.offer_version, slot_id: offer.slot_id, request_nonce: randomUuid() };
}

export async function requestSlot({ center, args, preview }) {
  const ref = await actionFor(center);
  const plan = actions.prepare({ kind: "action", action: ref, arguments: args });
  setActionWindowPrompt(({ url, signal }) => preview({ url, signal }));
  try {
    const [receipt] = await actions.execute(plan, async () => true, randomUuid());
    if (receipt.status === "succeeded") return receipt.result;
    if (/action not started/i.test(receipt.error ?? "")) return { status: "declined", message: "Cancelled in the center's window. Nothing was sent." };
    return { status: "unknown", message: receipt.error };
  } finally {
    setActionWindowPrompt(null);
  }
}

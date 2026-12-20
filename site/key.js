import { OtariConnect } from "../runtime/otari-connect.js";
import { deleteByokProfile, loadByokStore, loadTabByokSetup, saveTabByokSetup } from "../runtime/byok.js";
import { setupForKey } from "./providers.js";

export function tabKey() {
  return loadTabByokSetup(null);
}

function dropSavedProfiles() {
  for (const profile of loadByokStore().profiles) deleteByokProfile(profile.id);
}

export function keepKey(key, options) {
  const chosen = setupForKey(key, options);
  if (chosen.problem) return chosen;
  saveTabByokSetup(chosen.setup);
  return { provider: chosen.provider, setup: tabKey() };
}

export function forgetKey() {
  saveTabByokSetup(null);
  dropSavedProfiles();
}

const ASK_AFTER_CONNECT = "trialmatch-ask-after-connect";

export function startConnect(report, waitingAsk) {
  if (waitingAsk) sessionStorage.setItem(ASK_AFTER_CONNECT, JSON.stringify(waitingAsk));
  else sessionStorage.removeItem(ASK_AFTER_CONNECT);
  return OtariConnect.connect(report);
}

export async function finishConnect() {
  const waiting = sessionStorage.getItem(ASK_AFTER_CONNECT);
  sessionStorage.removeItem(ASK_AFTER_CONNECT);
  const connected = await OtariConnect.finish();
  if (!connected) return null;
  dropSavedProfiles();
  if (connected.status !== "connected") return connected;
  return { status: "connected", message: "Connected to Otari. Your key is kept in this tab only, and closing the tab forgets it.", waitingAsk: waiting ? JSON.parse(waiting) : null };
}

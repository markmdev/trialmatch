import { OtariConnect } from "../runtime/otari-connect.js";
import { deleteByokProfile, loadByokStore, loadTabByokSetup, saveTabByokSetup } from "../runtime/byok.js";

export function tabKey() {
  return loadTabByokSetup(null);
}

function dropSavedProfiles() {
  for (const profile of loadByokStore().profiles) deleteByokProfile(profile.id);
}

export function keepKey(key) {
  saveTabByokSetup({ key, router: OtariConnect.routerFor(key), model: "" });
  return tabKey();
}

export function forgetKey() {
  saveTabByokSetup(null);
  dropSavedProfiles();
}

export async function finishConnect() {
  const connected = await OtariConnect.finish();
  if (!connected) return null;
  dropSavedProfiles();
  if (connected.status !== "connected") return connected;
  return { status: "connected", message: "Connected to Otari. Your key is kept in this tab only, and closing the tab forgets it." };
}

export function wirePartnerConsent(engine, ask) {
  engine.onConsent = async (info) => ((await ask(info)) ? "allow" : "decline");
}

export function partnerContact(info, centers) {
  const center = centers.find((c) => new URL(c.origin).host === info.peerOrigin);
  return {
    name: center?.records?.center.name ?? info.peerLabel,
    label: info.peerLabel,
    origin: center?.origin ?? info.peerOrigin,
    request: info.requestText,
  };
}

const KINDS = { agent: "agent", website: "site action", "remote network": "center agent", "linked network": "center agent" };

export function stepOf(event) {
  return { id: event.tool.callId ?? event.id, by: event.source?.agent ?? "", name: event.tool.name.replace(/^website_/, ""), kind: KINDS[event.tool.kind] ?? event.tool.kind };
}

export function outcomeOf(event) {
  if (event.type === "tool.failed") return { tone: "warn", text: event.error };
  const said = event.resultPreview;
  if (/^The user (declined|did not link)/.test(said)) return { tone: "quiet", text: "You declined. Not contacted." };
  if (/^(Skipped|Error from)/.test(said)) return { tone: "warn", text: said };
  if (event.tool.kind === "website") {
    const [receipt, result] = [...said.matchAll(/"status":"([a-z_]+)"/g)].map((m) => m[1]);
    if (receipt !== "succeeded") return { tone: "warn", text: `Outcome ${receipt ?? "unknown"}` };
    return { tone: "ok", text: result === "compiled" ? "Read ClinicalTrials.gov and compiled the rules in this tab" : result === "unavailable" ? "Ran in this tab; nothing compiled" : "Ran in this tab" };
  }
  return { tone: "ok", text: "Answered" };
}

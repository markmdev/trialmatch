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

const CENTER_KINDS = new Set(["remote network", "linked network"]);

export function outcomeOf(event, who = "This center") {
  const center = CENTER_KINDS.has(event.tool.kind);
  if (event.type === "tool.failed") return { tone: "warn", text: center ? `${who} could not be reached. Nothing else was sent to it.` : event.error };
  const said = event.resultPreview;
  if (/^The user (declined|did not link)/.test(said)) return { tone: "quiet", text: "You declined. Not contacted." };
  if (/^Error from/.test(said)) return { tone: "warn", text: `${who}'s cohort desk started but did not finish its answer.` };
  if (/^Skipped/.test(said)) return { tone: "warn", text: `${who} was not asked: this question's limit on center calls was reached.` };
  if (event.tool.kind === "website") {
    const [receipt, result] = [...said.matchAll(/"status":"([a-z_]+)"/g)].map((m) => m[1]);
    if (receipt !== "succeeded") return { tone: "warn", text: `Outcome ${receipt ?? "unknown"}` };
    return { tone: "ok", text: result === "compiled" ? "Read ClinicalTrials.gov and compiled the rules in this tab" : result === "unavailable" ? "Ran in this tab; nothing compiled" : "Ran in this tab" };
  }
  return { tone: "ok", text: "Answered" };
}

export function plannerProblem(error) {
  if (error?.code === "LLM_NETWORK_ERROR") return error.message;
  const http = /^LLM HTTP (\d{3})/.exec(error?.message ?? "");
  if (http) return `Your model provider answered HTTP ${http[1]}. Check the key and the model, then ask again.`;
  return "The planner could not finish this answer. Ask again.";
}

export function plannerAnswer(text, failed) {
  const raw = failed.flatMap((f) => [f.raw, ...(f.raw.match(/https?:\/\/\S+/g) ?? [])]).filter((part) => part.length > 7);
  if (!raw.some((part) => text.includes(part))) return text;
  return `${[...new Set(failed.map((f) => f.plain))].join(" ")} The planner has no answer from that center.`;
}

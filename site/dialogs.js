import { PUBLIC_BRIEF, host } from "./centers.js";
import { keepKey, startConnect } from "./key.js";
import { trialName } from "./offers.js";
import { FIELDS, NOT_SENT, requestSummary } from "./request.js";

const $ = (id) => document.getElementById(id);
const SVG = "http://www.w3.org/2000/svg";

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export function chevron() {
  const svg = document.createElementNS(SVG, "svg");
  for (const [k, v] of Object.entries({ class: "chev i", viewBox: "0 0 16 16", "aria-hidden": "true" })) svg.setAttribute(k, v);
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", "M6 3.5 10.5 8 6 12.5");
  svg.append(path);
  return svg;
}

const RESULT = {
  received: { tone: "ok", headline: "Receipt recorded" },
  unknown: { tone: "warn", headline: "Outcome unknown" },
  declined: { tone: "quiet", headline: "Request not sent" },
  unconfirmed: { tone: "warn", headline: "Offer not confirmed" },
  refused: { tone: "quiet", headline: "Request refused" },
};
export const OWN_RECEIPT = "Simulated receipt recorded";

export function resultBlock(result, named = false) {
  const { about } = result;
  const { tone, headline } = RESULT[result.status];
  const { own } = about;
  const number = el("span", { className: "receipt-id", textContent: `Receipt ${result.receipt_id}.` });
  const said = {
    received: () => (own
      ? [`${about.center_name} recorded this test request. No hospital was contacted, no visit is booked and no slot is held. `, number]
      : [`${host(about.origin)} answered: “${result.message}” `, number, " TrialMatch does not run this center and cannot say what it does with the request."]),
    unknown: () => [`${result.message} It was not sent again. Look up the receipt in the center's window or on its site before trying again.`],
  }[result.status]?.() ?? [result.message];
  return el("div", { className: `request-result tone-${tone}`, role: "status" },
    el("strong", { textContent: result.status === "received" && own ? OWN_RECEIPT : headline }),
    named ? el("p", { textContent: `${about.name}, ${about.label}` }) : null,
    el("p", {}, ...said));
}

// WHY: a dialog's close event arrives after close() returns; answering only on that event keeps it from reaching the next prompt.
export function answerOf(dialog, unanswered, wire) {
  return new Promise((resolve) => {
    let chosen = unanswered;
    wire((value) => {
      if (!dialog.open) return;
      chosen = value;
      dialog.close();
    });
    dialog.addEventListener("close", () => resolve(chosen), { once: true });
  });
}

const CONSENT_SAID = {
  funded: "Each center's own agent is asked which cohorts are open right now. TrialMatch covers this check, so no key is needed.",
  judge: "Each center's own agent is asked which cohorts are open right now, on TrialMatch's judge access.",
  own: "Each center's own agent is asked which cohorts are open right now, on your own model key.",
};
const namesOf = (centers, nameOf) => new Intl.ListFormat("en-GB", { type: "conjunction" }).format(centers.map(nameOf));
const CONNECT_SAID = {
  exhausted: () => "Today's free live checks are used up. Connect with Otari to run this check on your own account. No center has been asked.",
  unavailable: () => "Free live checks are unavailable right now. Connect with Otari to run this check on your own account. No center has been asked.",
  "ran-out": (centers, nameOf) => `Free live checks ran out before ${namesOf(centers, nameOf)} answered. Connect with Otari to ask again. The answers already in are kept.`,
  stalled: (centers, nameOf) => `Free live checks could not finish for ${namesOf(centers, nameOf)}. Connect with Otari to ask again on your own account. The answers already in are kept.`,
};

export function showConsentDialog(centers, setup, reason, { nameOf, ours, judgeToken, onOwnKey }) {
  const dialog = $("consent");
  const box = $("consent-centers");
  let using = setup;
  const show = () => {
    $("consent-ask").hidden = !using;
    $("consent-connect").hidden = Boolean(using);
    $("consent-allow").hidden = !using;
    if (using) $("consent-key").textContent = CONSENT_SAID[using.funded ? "funded" : judgeToken ? "judge" : "own"];
    else $("consent-why").textContent = CONNECT_SAID[reason](centers, nameOf);
    (using ? $("consent-allow") : $("consent-otari")).focus();
  };
  $("consent-brief").textContent = PUBLIC_BRIEF.replace(/\s*Answer with a \S+ proposal\.$/, "");
  $("consent-exact").textContent = PUBLIC_BRIEF;
  $("consent-exact").closest("details").open = false;
  $("consent-connect-note").textContent = "";
  $("consent-own-key").value = "";
  box.replaceChildren(el("legend", { className: "lab", textContent: "Centers" }), ...centers.map((c) => el("label", { className: "pick" },
    el("input", { type: "checkbox", checked: true, value: c.id }),
    el("strong", { textContent: nameOf(c) }),
    el("span", { className: "host", textContent: ours(c) ? "Test center" : host(c.origin) }))));
  dialog.showModal();
  show();
  const useKey = () => {
    const kept = keepKey($("consent-own-key").value, { siteOrigin: location.origin });
    $("consent-connect-note").textContent = kept.problem ?? "";
    if (kept.problem) return;
    $("consent-own-key").value = "";
    onOwnKey();
    using = kept.setup;
    show();
  };
  $("consent-otari").onclick = () => startConnect((said) => { $("consent-connect-note").textContent = said; }, { ids: centers.map((c) => c.id) });
  $("consent-own-key-save").onclick = useKey;
  $("consent-own-key").onkeydown = (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    useKey();
  };
  return answerOf(dialog, { chosen: [] }, (answer) => {
    $("consent-deny").onclick = () => answer({ chosen: [] });
    $("consent-form").onsubmit = (event) => {
      event.preventDefault();
      if (using) answer({ setup: using, chosen: [...box.querySelectorAll("input:checked")].map((i) => i.value) });
    };
  });
}

export function showRequestPreview(center, offer, args, check, current, { ours }) {
  const dialog = $("request");
  const name = center.records.center.name;
  const row = (label, ...value) => el("tr", {}, el("th", { scope: "row", textContent: label }), el("td", {}, ...value));
  $("request-dest").textContent = ours(center) ? `To ${name}, for ${trialName(offer)}.` : `To ${name} at ${host(center.origin)}, for ${trialName(offer)}.`;
  $("request-demo").textContent = ours(center)
    ? `Test request. ${name} is a test center run by TrialMatch. No hospital receives this request and no clinical visit is booked.`
    : `You added ${host(center.origin)}. TrialMatch does not run it and has not verified who does. It describes itself as “${center.records.center.label}”.`;
  $("request-fields").replaceChildren(...requestSummary(offer, center).map((r) => row(r.label, r.value, r.nct ? el("span", { className: "nct", textContent: r.nct }) : null)));
  $("request-raw").replaceChildren(...FIELDS.map((k) => row(k, args[k])));
  $("request-raw").closest("details").open = false;
  $("request-not-sent").replaceChildren(...NOT_SENT.map((t) => el("li", { textContent: t })));
  $("request-check").textContent = check;
  $("request-go").textContent = `Continue to ${name}`;
  dialog.showModal();
  return answerOf(dialog, { go: false }, (answer) => {
    $("request-cancel").onclick = () => answer({ go: false });
    $("request-go").onclick = () => {
      if (!current()) {
        answer({ go: false, changed: true });
        return;
      }
      const popup = window.open(center.bridgeUrl, "_blank", "popup,width=560,height=760");
      answer(popup ? { go: true, popup } : { go: false, blocked: true });
    };
  });
}

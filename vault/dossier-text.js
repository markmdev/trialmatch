import { ALTERATION_LABELS } from "../criteria-kit/variants.js";
import { SECTION, leadOf, present, retestNote, summarize, supersededNote, unitText } from "./screening.js";

const METHOD = { "cockcroft-gault": "Cockcroft-Gault", "measured-24h": "24-hour urine", "ckd-epi-2021": "CKD-EPI 2021" };

export function factView(profile, { imported = false } = {}) {
  const f = profile.facts ?? {};
  const src = profile.source ?? "imported report";
  const out = [];
  const push = (key, label, value, unit, detail) => out.push({ key, label, value, unit, detail, source: f[key]?.source ?? src, display: `${label} ${value}${unit ? ` ${unit}` : ""}${detail ? ` · ${detail}` : ""}` });
  for (const d of profile.genomics?.detected ?? []) push(d.gene.toLowerCase(), d.gene, ALTERATION_LABELS[d.alteration] ?? d.alteration, "", d.copy_number ? `CN ${d.copy_number}` : d.detail);
  if (f.crcl) push("crcl", "CrCl", f.crcl.value, "mL/min", METHOD[f.crcl.method] ?? f.crcl.method);
  if (f.egfr_rate) push("egfr_rate", "eGFR", f.egfr_rate.value, "mL/min/1.73 m²", METHOD[f.egfr_rate.method] ?? f.egfr_rate.method);
  if (f.creatinine) push("creatinine", "Creatinine", f.creatinine.value, "mg/dL", f.creatinine.uln ? `ULN ${f.creatinine.uln}` : null);
  const latest = [...(profile.therapies?.items ?? [])].sort((a, b) => String(b.start).localeCompare(String(a.start)))[0];
  if (latest) push("therapy", "Last line", latest.agent, "", `${latest.outcome ?? ""} ${latest.end ?? ""}`.trim());
  if (f.age) push("age", "Age", f.age.value, "", null);
  if (f.ecog) push("ecog", "ECOG", f.ecog.value, "", null);
  if (f.anc) push("anc", "ANC", f.anc.value, unitText(f.anc.unit), null);
  if (f.platelets) push("platelets", "Platelets", f.platelets.value, unitText(f.platelets.unit), null);
  if (f.hemoglobin) push("hemoglobin", "Hb", f.hemoglobin.value, "g/dL", null);
  if (f.bilirubin && imported) push("bilirubin", "Bilirubin", f.bilirubin.value, "mg/dL", f.bilirubin.uln ? `ULN ${f.bilirubin.uln}` : null);
  if (profile.therapies) push("history", "History complete", profile.therapies.history_complete ? "yes" : "not confirmed", "", null);
  const unconfirmed = profile.genomics?.unconfirmed_genes ?? [];
  if (profile.genomics?.tested_genes?.length) push("panel", "Panel", profile.genomics.tested_genes.join(", "), "", unconfirmed.length ? `${unconfirmed.join(", ")} result${unconfirmed.length === 1 ? "" : "s"} not confirmed` : null);
  return out;
}


const EXPORT_ASK = "Ask the lab or records team for a text-based PDF export (most lab portals and EHRs can save one) and drop that here.";

export function intakeStop(kind, reason, pages) {
  if (kind !== "no-text") return `${reason} Nothing was filled in. ${EXPORT_ASK}`;
  const scope = pages && pages.total > pages.read ? `No text layer found in the first ${pages.read} pages (scans or photos)` : "This PDF has no text layer (a scan or photo)";
  return `${scope}, so nothing was filled in. ${EXPORT_ASK}`;
}

export function pagesNote({ read, total }) {
  if (total <= read) return null;
  const rest = total - read === 1 ? `Page ${total} was` : `Pages ${read + 1}-${total} were`;
  return `Read the first ${read} of ${total} pages. ${rest} not parsed, so nothing on ${total - read === 1 ? "it" : "them"} is used.`;
}

const synthetic = (profile) => profile.id !== "imported" || profile.fixture === true;

export const caseTag = (profile) => (synthetic(profile) ? "Synthetic · not a patient" : "Imported · stays in this browser");

export function dossierIntro(profile, generatedAt) {
  const made = `Generated ${generatedAt} in the browser; nothing was uploaded.`;
  if (profile.id !== "imported") return [`${profile.label} - SYNTHETIC, not a patient. ${made}`];
  return [
    profile.fixture ? `Imported synthetic sample - SYNTHETIC, not a patient. ${made}` : `Imported report. Values were read from a PDF in this browser and confirmed by the person who exported this dossier. ${made}`,
    `Source file name, as chosen on that device: ${profile.source}. Rename the file before sharing if its name identifies a person.`,
    profile.pages && pagesNote(profile.pages),
  ].filter(Boolean);
}

export function dossierFacts(profile) {
  const imported = profile.id === "imported";
  const facts = factView(profile, { imported: true });
  const lines = profile.tumor ? [`Diagnosis ${profile.tumor.label}`] : [];
  for (const fact of facts) lines.push(imported || !fact.source ? fact.display : `${fact.display}  (source: ${fact.source})`);
  return lines;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const STATUS = { open: "open", paused: "paused at this site", closed: "closed at this site", expired: "site records expired" };

const reportDate = (profile) => Object.values(profile.facts ?? {}).map((f) => f?.date).filter(Boolean).sort().at(-1);

function discussReason(run) {
  if (run.verdict === "borderline") return retestNote(run);
  if (run.unknowns.length) return `${plural(run.unknowns.length, "check")} for the oncologist. First: ${run.unknowns[0].why}`;
  return `No conflict in ${plural(run.clears.length, "check")} run; ${plural(run.unchecked.length, "clause")} not checked.`;
}

function hardest(run) {
  const { ledger } = present(leadOf(run));
  const more = run.conflicts.length - 1;
  return `${ledger.report} (protocol: ${ledger.protocol})${more ? `, +${more} more ${more === 1 ? "conflict" : "conflicts"}` : ""}`;
}

const where = ({ offer }) => `${offer.nct} ${offer.short.split(" · ")[0]} · ${offer.center.name} · ${offer.cohort.label}`;

export function dossierView({ profile, runs, generatedAt, receipt }) {
  const s = summarize(runs);
  const dated = reportDate(profile);
  const cover = {
    banner: "Simulated center availability. Not a real referral or appointment.",
    dates: [`Screened ${generatedAt.slice(0, 10)}`, profile.as_of && `case as of ${profile.as_of}`, dated && `report values dated ${dated}`].filter(Boolean).join(" · "),
    records: receipt ? `Center records: ${receipt}` : null,
    headline: s.breakdown ? `${s.lead} (${s.breakdown})` : s.lead,
    counts: s.counts,
    superseded: s.superseded,
    screened: s.screenedText,
    discuss: s.groups.discuss.map((r) => ({ where: where(r), verdict: r.run.verdict, label: r.run.label, reason: discussReason(r.run), superseded: supersededNote(r.offer) })),
    ruledOut: s.groups.conflict.map((r) => ({ where: where(r), reason: hardest(r.run), superseded: supersededNote(r.offer) })),
    notOpen: s.groups.notOpen.map((r) => ({ where: where(r), verdict: r.run.verdict, label: `${STATUS[r.offer.cohort.status]} · ${r.run.label}`, reason: r.run.conflicts.length ? hardest(r.run) : discussReason(r.run), superseded: supersededNote(r.offer) })),
    notScreened: s.groups.pending.map((r) => ({ where: where(r), reason: `${STATUS[r.offer.cohort.status]} · no compiled rules for this study were on file at export` })),
  };
  const screenings = s.ordered.filter((r) => r.run).map(({ offer, run }) => ({
    nct: offer.nct, title: offer.short, center: offer.center.name, cohort: offer.cohort.label, status: offer.cohort.status, slots: offer.cohort.slots_open, version: run.version_date, superseded: supersededNote(offer),
    verdict: run.verdict, label: run.label, conflicts: run.conflicts, clears: run.clears, unknowns: run.unknowns,
    unchecked: run.unchecked.map((u) => ({ ...u, section: SECTION[u.section] ?? SECTION.unknown })),
  }));
  return { label: profile.label, intro: dossierIntro(profile, generatedAt), facts: dossierFacts(profile), cover, screenings, generatedAt };
}

import { ALTERATION_LABELS } from "../criteria-kit/variants.js";
import { MANUAL } from "./intake.js";
import { humanDates, humanDay, METHOD, SECTION, leadOf, present, retestNote, rowReason, summarize, supersededNote, unitText } from "./screening.js";

const FACT_LABEL = { wbc: "WBC", ast: "AST", alt: "ALT" };
const titled = (key) => FACT_LABEL[key] ?? key.charAt(0).toUpperCase() + key.slice(1).replaceAll("_", " ");

// WHY: `all` lists every confirmed fact, so a value the navigator confirmed is never missing from the export.
export function factView(profile, { all = false } = {}) {
  const f = profile.facts ?? {};
  const src = profile.source ?? "imported report";
  const out = [];
  const push = (key, label, value, unit, detail, source = f[key]?.source ?? src) => out.push({ key, label, value, unit, detail, source, display: `${label} ${value}${unit ? ` ${unit}` : ""}${detail ? ` · ${detail}` : ""}` });
  for (const d of profile.genomics?.detected ?? []) push(d.gene.toLowerCase(), d.gene, ALTERATION_LABELS[d.alteration] ?? d.alteration, "", d.copy_number ? `CN ${d.copy_number}` : d.detail, d.source);
  for (const d of profile.genomics?.positive ?? []) push(d.gene.toLowerCase(), d.gene, "positive", "", null, d.source);
  for (const n of profile.genomics?.negative ?? []) push(n.gene.toLowerCase(), n.gene, [ALTERATION_LABELS[n.alteration], "not detected"].filter(Boolean).join(" "), "", null, n.source);
  if (f.crcl) push("crcl", "CrCl", f.crcl.value, "mL/min", METHOD[f.crcl.method] ?? f.crcl.method);
  if (f.egfr_rate) push("egfr_rate", "eGFR", f.egfr_rate.value, "mL/min/1.73 m²", METHOD[f.egfr_rate.method] ?? f.egfr_rate.method);
  if (f.creatinine) push("creatinine", "Creatinine", f.creatinine.value, "mg/dL", f.creatinine.uln ? `ULN ${f.creatinine.uln}` : null);
  const treatments = [...(profile.therapies?.items ?? [])].sort((a, b) => String(b.start).localeCompare(String(a.start)));
  for (const t of all ? treatments : treatments.slice(0, 1)) {
    const dates = [t.start, t.end].filter(Boolean).map(humanDay).join(" → ");
    push("therapy", t === treatments[0] && t.start ? "Last line" : "Prior", t.agent, "", [t.outcome, dates || humanDay(t.progression_date)].filter(Boolean).join(", "), t.source);
  }
  if (f.age) push("age", "Age", f.age.value, "", null);
  if (f.ecog) push("ecog", "ECOG", f.ecog.value, "", null);
  if (f.anc) push("anc", "ANC", f.anc.value, unitText(f.anc.unit), null);
  if (f.platelets) push("platelets", "Platelets", f.platelets.value, unitText(f.platelets.unit), null);
  if (f.hemoglobin) push("hemoglobin", "Hb", f.hemoglobin.value, unitText(f.hemoglobin.unit) || "(unit not stated)", null);
  if (all) {
    if (f.bilirubin) push("bilirubin", "Bilirubin", f.bilirubin.value, "mg/dL", f.bilirubin.uln ? `ULN ${f.bilirubin.uln}` : null);
    if (f.sex) push("sex", "Sex", f.sex.value, "", null);
    if (f.weight) push("weight", "Weight", f.weight.value, f.weight.unit ?? "kg", null);
    if (f.specimen) push("specimen", "Specimen", f.specimen.value, "", null);
    const listed = new Set(out.map((fact) => fact.key));
    for (const [key, fact] of Object.entries(f)) if (fact?.value !== undefined && !listed.has(key)) push(key, titled(key), fact.value, unitText(fact.unit), null);
  }
  if (profile.therapies) push("history", "History complete", profile.therapies.history_complete ? "yes" : "not confirmed", "", null);
  const positive = (profile.genomics?.positive ?? []).map((p) => p.gene);
  const unconfirmed = (profile.genomics?.unconfirmed_genes ?? []).filter((g) => !positive.includes(g));
  const notes = [
    unconfirmed.length && `${unconfirmed.join(", ")} result${unconfirmed.length === 1 ? "" : "s"} not confirmed`,
    positive.length && `${positive.join(", ")} alteration not specified`,
  ];
  if (profile.genomics?.tested_genes?.length) push("panel", "Panel", profile.genomics.tested_genes.join(", "), "", notes.filter(Boolean).join(" · ") || null);
  return out;
}


const EXPORT_ASK = "Ask the lab or records team for a text-based PDF export (most lab portals and EHRs can save one) and drop that here.";

export function intakeStop(kind, reason, pages) {
  if (kind === "unreadable") return `${reason} Nothing was filled in.`;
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

export { humanDates, humanDay } from "./screening.js";

export function preparedAt(generatedAt) {
  const at = new Date(generatedAt);
  const two = (n) => String(n).padStart(2, "0");
  return `${humanDay(at.toISOString().slice(0, 10))}, ${two(at.getUTCHours())}:${two(at.getUTCMinutes())} UTC`;
}

export const identifierNote = (n) => `${plural(n, "patient-identifier line")} ${n === 1 ? "was" : "were"} skipped and never read.`;

export function dossierIntro(profile) {
  if (profile.id !== "imported") return [`${profile.label} - SYNTHETIC, not a patient.`];
  const { unreadCount, omittedIdentifiers } = profile;
  const intro = profile.fixture ? "Imported synthetic sample - SYNTHETIC, not a patient."
    : `Imported report. Values were read from ${profile.pasted ? "pasted report text" : "a PDF"} in this browser and confirmed by the person who exported this dossier.`;
  return [
    intro,
    !profile.pasted && profile.source && "The source file name appears with the confirmed facts. Rename the file before sharing if its name identifies a person.",
    profile.pages && pagesNote(profile.pages),
    unreadCount && `${plural(unreadCount, "line")} in the report text ${unreadCount === 1 ? "was" : "were"} not read as values and not used in this screening.`,
    omittedIdentifiers && identifierNote(omittedIdentifiers),
  ].filter(Boolean);
}

export function dossierFacts(profile) {
  const lines = profile.source && !profile.pasted ? [`Source: ${profile.source}`] : [];
  const add = (value, source) => lines.push(humanDates(value) + (source === MANUAL ? ` · ${MANUAL}` : ""));
  if (profile.tumor) add(`Diagnosis ${profile.tumor.label}`, profile.tumor.source);
  for (const fact of factView(profile, { all: true })) add(fact.display, fact.source);
  return lines;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const STATUS = { open: "open", paused: "paused at this site", closed: "closed at this site", expired: "site records expired" };

const reportDate = (profile) => Object.values(profile.facts ?? {}).map((f) => f?.date).filter(Boolean).sort().at(-1);

function discussReason(run) {
  if (run.verdict === "borderline") return retestNote(run);
  return rowReason(run);
}

function hardest(run) {
  const { ledger } = present(leadOf(run));
  const more = run.conflicts.length - 1;
  return { report: ledger.report, protocol: ledger.protocol, more: more ? `+${more} more ${more === 1 ? "conflict" : "conflicts"}` : null };
}

const conflictText = (h) => `${h.report} (protocol: ${h.protocol})${h.more ? `, ${h.more}` : ""}`;
const trial = (offer) => offer.short.split(" · ")[0];
const where = ({ offer }) => `${offer.nct} ${trial(offer)} · ${offer.center.name} · ${offer.cohort.label}`;
const placed = (r) => ({ where: where(r), nct: r.offer.nct, trial: trial(r.offer), center: r.offer.center.name, cohort: r.offer.cohort.label, superseded: supersededNote(r.offer, { versions: true }) });

export function dossierView({ profile, runs, generatedAt, receipt, includeUnchecked = false }) {
  const s = summarize(runs);
  const dated = reportDate(profile);
  const screened = generatedAt.slice(0, 10);
  const cover = {
    banner: "Simulated center availability. Not a real referral or appointment.",
    dates: [["Screened", `${humanDay(screened)}${profile.as_of && profile.as_of !== screened ? ` (case as of ${humanDay(profile.as_of)})` : ""}`], dated && ["Report values dated", humanDay(dated)]].filter(Boolean),
    records: receipt ?? null,
    headline: s.breakdown ? `${s.lead} (${s.breakdown})` : s.lead,
    counts: s.counts,
    superseded: s.superseded,
    screened: s.screenedText,
    discuss: s.groups.discuss.map((r) => ({ ...placed(r), verdict: r.run.verdict, label: r.run.label, reason: discussReason(r.run) })),
    ruledOut: s.groups.conflict.map((r) => {
      const conflict = hardest(r.run);
      return { ...placed(r), conflict, reason: conflictText(conflict) };
    }),
    notOpen: s.groups.notOpen.map((r) => ({ ...placed(r), verdict: r.run.verdict, status: STATUS[r.offer.cohort.status], label: `${STATUS[r.offer.cohort.status]} · ${r.run.label}`, reason: r.run.conflicts.length ? conflictText(hardest(r.run)) : rowReason(r.run) })),
    notScreened: s.groups.pending.map((r) => ({ ...placed(r), superseded: null, status: STATUS[r.offer.cohort.status], reason: `${STATUS[r.offer.cohort.status]} · no compiled rules for this study were on file at export` })),
  };
  const screenings = s.ordered.filter((r) => r.run).map(({ offer, run }) => ({
    nct: offer.nct, title: offer.short, center: offer.center.name, cohort: offer.cohort.label, status: offer.cohort.status, slots: offer.cohort.slots_open, version: humanDay(run.version_date), superseded: supersededNote(offer, { versions: true }),
    verdict: run.verdict, label: run.label, conflicts: run.conflicts, clears: run.clears, unknowns: run.unknowns,
    unchecked: run.unchecked.map((u) => ({ ...u, section: SECTION[u.section] ?? SECTION.unknown })),
  }));
  return { includeUnchecked, label: profile.label, intro: dossierIntro(profile), facts: dossierFacts(profile), cover, screenings, generatedAt, prepared: preparedAt(generatedAt) };
}

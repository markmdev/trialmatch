import { ALTERATION_LABELS } from "../criteria-kit/variants.js";
import { unitText } from "./screening.js";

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
  if (profile.genomics?.tested_genes?.length) push("panel", "Panel", profile.genomics.tested_genes.join(", "), "", null);
  return out;
}


const EXPORT_ASK = "Ask the lab or records team for a text-based PDF export (most lab portals and EHRs can save one) and drop that here.";

export const intakeStop = (kind, reason) => kind === "no-text"
  ? `This PDF has no text layer (a scan or photo), so nothing was filled in. ${EXPORT_ASK}`
  : `${reason} Nothing was filled in. ${EXPORT_ASK}`;

const synthetic = (profile) => profile.id !== "imported" || profile.fixture === true;

export const caseTag = (profile) => (synthetic(profile) ? "Synthetic · not a patient" : "Imported · stays in this browser");

export function dossierIntro(profile, generatedAt) {
  const made = `Generated ${generatedAt} in the browser; nothing was uploaded.`;
  if (profile.id !== "imported") return [`${profile.label} - SYNTHETIC, not a patient. ${made}`];
  return [
    profile.fixture ? `Imported synthetic sample - SYNTHETIC, not a patient. ${made}` : `Imported report. Values were read from a PDF in this browser and confirmed by the person who exported this dossier. ${made}`,
    `Source file name, as chosen on that device: ${profile.source}. Rename the file before sharing if its name identifies a person.`,
  ];
}

export function dossierFacts(profile) {
  const imported = profile.id === "imported";
  const facts = factView(profile, { imported: true });
  const lines = profile.tumor ? [`Diagnosis ${profile.tumor.label}`] : [];
  for (const fact of facts) lines.push(imported || !fact.source ? fact.display : `${fact.display}  (source: ${fact.source})`);
  return lines;
}

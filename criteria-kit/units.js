import { scale } from "./decimal.js";

export const ANALYTES = {
  crcl: { label: "Creatinine clearance", units: ["mL/min"], plausible: ["10", "150"] },
  egfr_rate: { label: "eGFR", units: ["mL/min/1.73m2"], plausible: ["10", "150"] },
  creatinine: { label: "Serum creatinine", units: ["mg/dL", "xULN"], plausible: { "mg/dL": ["0.5", "5"], xULN: ["0.5", "5"] } },
  anc: { label: "Absolute neutrophil count", units: ["10^9/L"], plausible: ["0.5", "5"] },
  platelets: { label: "Platelets", units: ["10^9/L"], plausible: ["25", "200"] },
  wbc: { label: "White blood cells", units: ["10^9/L"], plausible: ["1", "10"] },
  hemoglobin: { label: "Hemoglobin", units: ["g/dL"], plausible: ["6", "14"] },
  bilirubin: { label: "Total bilirubin", units: ["xULN", "mg/dL"], plausible: { xULN: ["1", "5"], "mg/dL": ["0.5", "5"] } },
  ast: { label: "AST", units: ["xULN"], plausible: ["1", "10"] },
  alt: { label: "ALT", units: ["xULN"], plausible: ["1", "10"] },
  ecog: { label: "ECOG performance status", units: [""], plausible: ["0", "4"] },
  age: { label: "Age", units: ["years"], plausible: ["0", "120"] },
};

const COUNT = { "10^9/L": 0, "/mcL": -3, "/mm3": -3 };

export function canonical(analyte, value, unit) {
  if (["anc", "platelets", "wbc"].includes(analyte) && unit in COUNT) return { value: scale(value, COUNT[unit]), unit: "10^9/L" };
  if (analyte === "hemoglobin" && unit === "g/L") return { value: scale(value, -1), unit: "g/dL" };
  return { value, unit };
}

export function plausibleRange(analyte, unit) {
  const spec = ANALYTES[analyte];
  if (!spec) return null;
  return Array.isArray(spec.plausible) ? spec.plausible : spec.plausible[unit] ?? null;
}

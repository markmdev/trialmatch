const common = {
  as_of: "2026-12-02",
  tumor: { site: "lung", histology: "nsclc", label: "NSCLC" },
  genomics: {
    tested_genes: ["EGFR", "KRAS", "ALK", "ROS1", "MET", "RET", "BRAF", "ERBB2"],
    detected: [
      { gene: "EGFR", alteration: "exon19del", detail: "E746_A750del" },
      { gene: "MET", alteration: "amplification", copy_number: "2.8" },
    ],
  },
  therapies: {
    history_complete: true,
    items: [{ agent: "osimertinib", class: "EGFR-TKI", generation: 3, setting: "metastatic", start: "2024-03-02", end: "2026-11-18", outcome: "progression", investigational: false, systemic: true }],
  },
};

const labs = (over) => ({
  age: { value: "62", unit: "years" },
  sex: { value: "male" },
  weight: { value: "95", unit: "kg", date: "2026-11-24" },
  ecog: { value: "1", date: "2026-11-24" },
  creatinine: { value: "1.9", unit: "mg/dL", uln: "1.2", date: "2026-11-24" },
  crcl: { value: "54", unit: "mL/min", method: "cockcroft-gault", weight_basis: "actual", date: "2026-11-24" },
  anc: { value: "3.1", unit: "10^9/L", date: "2026-11-24" },
  platelets: { value: "182", unit: "10^9/L", date: "2026-11-24" },
  hemoglobin: { value: "11.8", unit: "g/dL", date: "2026-11-24" },
  bilirubin: { value: "0.8", unit: "mg/dL", uln: "1.2", date: "2026-11-24" },
  specimen: { value: "tissue" },
  ...over,
});

export const CASES = {
  "TM-0412": {
    id: "TM-0412",
    label: "Synthetic case TM-0412",
    summary: "Stage IV NSCLC adenocarcinoma · progressed on osimertinib",
    source: "synthetic-pathology-tm0412.pdf",
    ...common,
    facts: labs({}),
  },
  "TM-0413": {
    id: "TM-0413",
    label: "Synthetic case TM-0413",
    summary: "Stage IV NSCLC adenocarcinoma · progressed on osimertinib",
    source: "built-in synthetic sample",
    ...common,
    facts: labs({
      age: { value: "58", unit: "years" },
      weight: { value: "70", unit: "kg", date: "2026-11-24" },
      creatinine: { value: "1.1", unit: "mg/dL", uln: "1.2", date: "2026-11-24" },
      crcl: { value: "72", unit: "mL/min", method: "cockcroft-gault", weight_basis: "actual", date: "2026-11-24" },
    }),
  },
};

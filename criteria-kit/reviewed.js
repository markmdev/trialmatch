const crcl = (op, value, methods, extra = {}) => ({ type: "lab", analyte: "crcl", op, value, unit: "mL/min", ...(methods ? { methods } : {}), ...extra });
const variant = (gene, any_of, extra = {}) => ({ type: "variant", gene, any_of, ...extra });
const BUILDER = "Mapped by hand from the exact clause by the TrialMatch builder; needs a second clinical reviewer before real use.";

export const REVIEWED = {
  NCT07087223: [
    { clause: "4. Documented EGFR sensitive mutations (exon 19 deletion or exon 21 L858R mutation).", note: BUILDER, rule: variant("EGFR", ["exon19del", "L858R"]) },
  ],
  NCT06109558: [
    {
      clause: "Cohort A：MET amplification,(by FISH, NGS or IHC) Cohort B：RET fusion.",
      note: BUILDER,
      rule: { type: "cohorts", branches: { "Cohort A": variant("MET", ["amplification"]), "Cohort B": variant("RET", ["fusion"]) } },
    },
  ],
  NCT06864624: [
    { clause: "4. EGFR exon 20 insertion mutation confirmed by an approved local laboratory.", note: BUILDER, rule: { type: "all", children: [variant("EGFR", ["exon20ins"]), { type: "requirement", text: "confirmed by an approved local laboratory" }] } },
    { clause: "* Creatinine ≤ 1.5 × ULN, and creatinine clearance calculated the Cockcroft-Gault method ≥ 60 mL/min", note: BUILDER, rule: { type: "all", children: [{ type: "lab", analyte: "creatinine", op: "<=", value: "1.5", unit: "xULN" }, crcl(">=", "60", ["cockcroft-gault"])] } },
  ],
  NCT03191149: [
    { clause: "* An EGFR exon 20 insertion mutation must be detected in the tumor tissue. Patients may be enrolled in the study based on an exon 20 insertion EGFR mutation detected by any Clinical Laboratory Improvement Act (CLIA)-certified tissue assay", note: BUILDER, rule: variant("EGFR", ["exon20ins"], { specimen: "tissue" }) },
  ],
  NCT06248606: [
    { clause: "5. Known to have a KRAS G12C mutation. KRAS G12C mutation can be determined based on local tissue and/or ctDNA testing.", note: BUILDER, rule: variant("KRAS", ["G12C"]) },
  ],
  NCT06106802: [
    { clause: "1. Previously treatment with any kind of EGFR TKI other than lazertinib", note: BUILDER, rule: { type: "prior_therapy", class: "EGFR-TKI", except_agents: ["lazertinib"] } },
  ],
  NCT07100080: [
    { clause: "* Documented evidence of EGFR mutation (exon 19 deletion, L858R mutation).", note: BUILDER, rule: variant("EGFR", ["exon19del", "L858R"]) },
    { clause: "* Progressive disease on a 3rd-generation (such as osimertinib, furmonertinib, lazertinib,...) EGFR-TKI-based mono- or combination therapy regimen as the most recent line of therapy in an adjuvant, locally advanced, or metastatic treatment setting.", note: BUILDER, rule: { type: "most_recent_progression", class: "EGFR-TKI", generation: 3 } },
  ],
  NCT06845319: [
    {
      clause: "a. Serum creatinine ≤1.5 mg/dL or creatinine clearance ≥50 mL/min. Note: Patients with creatinine clearance 30-50 mL/min may be enrolled at the discretion of the Principal Investigator, given that paclitaxel is primarily hepatically metabolized and carboplatin dosing can be adjusted to renal function.",
      note: BUILDER,
      rule: {
        type: "any",
        children: [
          { type: "lab", analyte: "creatinine", op: "<=", value: "1.5", unit: "mg/dL" },
          crcl(">=", "50"),
          { type: "discretion", text: "creatinine clearance 30-50 mL/min may be enrolled at the discretion of the Principal Investigator", condition: { type: "all", children: [crcl(">=", "30"), crcl("<=", "50")] } },
        ],
      },
    },
  ],
  NCT06908304: [
    { clause: "○ Creatinine clearance (CrCl) ≥ 60 mL/min calculated by the Cockcroft-Gault formula using actual body weight (see Table 18) or 24-hour urine collection.", note: BUILDER, rule: crcl(">=", "60", ["cockcroft-gault", "measured-24h"], { weight: "actual", within_days: 14 }) },
    {
      clause: "5. Prior treatment with a targeted therapy for an epidermal growth factor receptor (EGFR) mutation.",
      note: BUILDER,
      rule: { type: "any", children: [{ type: "prior_therapy", class: "EGFR-TKI" }, { type: "requirement", text: "another targeted therapy for an EGFR mutation, such as an EGFR antibody" }] },
    },
  ],
  NCT07793253: [
    { clause: "* Any systemic anti-cancer therapy for advanced BTC within 3 weeks of enrollment or 5 half-lives of the drug, whichever is shorter.", note: BUILDER, rule: { type: "washout", class: "systemic-anticancer", days: 21, anchor: "enrollment", window: "shorter_of_half_lives" } },
  ],
};

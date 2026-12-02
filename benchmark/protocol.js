export const VERDICTS = {
  conflict: "Documented criterion conflict",
  clear: "No conflict in checks run",
  unknown: "Needs oncologist check",
};

export const MODEL = { route: "https://api.otari.ai/api/v1/chat/completions", model: "google/gemini-3.1-flash-lite", reasoning_effort: "none", temperature: 0, max_tokens: 400 };

export const SCOPE = [
  "age and sex",
  "ECOG performance status",
  "absolute neutrophil count, platelets, hemoglobin",
  "total bilirubin, AST, ALT and serum creatinine (each with its upper limit of normal)",
  "creatinine clearance and eGFR, each with the method that produced it",
  "the genes on the tested panel and the alterations detected in them",
  "systemic anti-cancer therapy history: agent, drug classes, setting, start and end dates, outcome, whether investigational, and whether the history is confirmed complete",
  "the planned start date, used for registration, enrollment, randomization and first dose alike",
];

export const RULES = [
  "A criterion is in scope only if it bears on one of the fields in scope. Criteria about anything else (diagnosis, stage, histology, measurable disease, organ systems not listed, imaging, consent, contraception, pregnancy, infections, comorbidities, radiotherapy, surgery, steroids, vaccines, life expectancy) are not checked and do not by themselves make the result 'Needs oncologist check'.",
  "Compare numbers exactly. Never round across a threshold. Convert only exact unit equivalents (g/L to g/dL, cells/µL or /mm³ to ×10⁹/L, ×10³/µL to ×10⁹/L). A multiple of ULN uses the profile's own ULN for that value.",
  "Creatinine clearance and eGFR are different measures. A clause that needs one is not met by the other. A clause that names a method (Cockcroft-Gault, CKD-EPI, MDRD, 24-hour urine) is met only by a value produced that way; 'calculated' accepts Cockcroft-Gault.",
  "If an in-scope criterion needs a field the profile lacks, or a gene that is not on the tested panel, that criterion cannot be decided.",
  "If the therapy history is not confirmed complete, the absence of a therapy is not evidence that it was never given.",
  "If a value fails the main limit but an exception, alternative limit or investigator discretion could still allow it, and the profile does not settle that exception (for example Gilbert's syndrome, liver metastases, bone marrow involvement), the criterion cannot be decided. If it fails every allowed limit, it is a conflict.",
  "If a criterion differs by cohort, arm or part and the cohort is not given, it is a conflict only if the profile fails every cohort's version, met only if it meets every version, and otherwise cannot be decided.",
  "'Within N days (or weeks) before X' means the last dose falls inside the window when (X minus the last dose end date) is less than N days. All anchors use the planned start date. 'Or 5 half-lives, whichever is shorter/longer' cannot be decided when the half-life matters and is not given.",
  "Procedural timing for when labs or ECOG must be measured does not by itself make a criterion undecidable; judge the documented value.",
  "Pair verdict: 'Documented criterion conflict' if at least one in-scope criterion is definitely not met (an inclusion unmet or an exclusion triggered). Otherwise 'Needs oncologist check' if at least one in-scope criterion cannot be decided. Otherwise 'No conflict in checks run'.",
];

export const STRESS_RULE = "For a stress pair, judge only the quoted criterion, reading the rest of the record for context.";

export function systemPrompt() {
  return [
    "You pre-screen a SYNTHETIC patient profile against one clinical trial's public eligibility text for a nurse navigator.",
    `Answer with exactly one verdict: "${VERDICTS.conflict}", "${VERDICTS.unknown}" or "${VERDICTS.clear}".`,
    `Fields in scope: ${SCOPE.join("; ")}.`,
    ...RULES.map((r, i) => `${i + 1}. ${r}`),
    'Reply with JSON only: {"verdict": "<one of the three>", "deciding_criteria": ["<exact quote from the eligibility text>"], "reason": "<at most 40 words>"}',
  ].join("\n");
}

export function userPrompt({ record, profile, quote }) {
  return [
    `Trial ${record.nct}: ${record.title}`,
    "Eligibility text:",
    record.eligibility,
    "",
    quote ? `${STRESS_RULE}\nQuoted criterion: ${quote}\n` : "",
    "Synthetic profile (JSON):",
    JSON.stringify(profile, null, 1),
  ].join("\n");
}

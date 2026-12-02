export const PLANNED_START = "2026-12-16";
export const AS_OF = "2026-12-02";

export async function seeded(seed) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed)));
  let state = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fixed = (value, places) => {
  const text = value.toFixed(places);
  return places ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
};

function pick(rand, weighted) {
  const total = weighted.reduce((n, [w]) => n + w, 0);
  let roll = rand() * total;
  for (const [w, value] of weighted) {
    roll -= w;
    if (roll < 0) return typeof value === "function" ? value() : value;
  }
  const last = weighted.at(-1)[1];
  return typeof last === "function" ? last() : last;
}

const between = (rand, lo, hi, places = 1) => fixed(lo + rand() * (hi - lo), places);
const daysBefore = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

const THERAPIES = {
  lung: [
    { agent: "carboplatin + pemetrexed", classes: ["platinum", "chemotherapy"] },
    { agent: "pembrolizumab", classes: ["PD-1/PD-L1", "immune-checkpoint-inhibitor", "immunotherapy"] },
    { agent: "osimertinib", classes: ["EGFR-TKI"], generation: 3 },
    { agent: "docetaxel", classes: ["taxane", "chemotherapy"] },
  ],
  breast: [
    { agent: "palbociclib + letrozole", classes: ["CDK4/6-inhibitor", "endocrine"] },
    { agent: "paclitaxel", classes: ["taxane", "chemotherapy"] },
    { agent: "trastuzumab deruxtecan", classes: ["anti-HER2", "antibody-drug-conjugate"] },
    { agent: "capecitabine", classes: ["fluoropyrimidine", "chemotherapy"] },
  ],
  colorectal: [
    { agent: "FOLFOX (oxaliplatin, 5-FU, leucovorin)", classes: ["platinum", "fluoropyrimidine", "chemotherapy"] },
    { agent: "bevacizumab", classes: ["anti-VEGF"] },
    { agent: "cetuximab", classes: ["anti-EGFR-antibody"] },
    { agent: "FOLFIRI (irinotecan, 5-FU, leucovorin)", classes: ["fluoropyrimidine", "chemotherapy"] },
  ],
  melanoma: [
    { agent: "nivolumab", classes: ["PD-1/PD-L1", "immune-checkpoint-inhibitor", "immunotherapy"] },
    { agent: "ipilimumab", classes: ["CTLA-4", "immune-checkpoint-inhibitor", "immunotherapy"] },
    { agent: "dabrafenib + trametinib", classes: ["BRAF-inhibitor", "MEK-inhibitor"] },
    { agent: "relatlimab + nivolumab", classes: ["PD-1/PD-L1", "immune-checkpoint-inhibitor", "immunotherapy"] },
  ],
  prostate: [
    { agent: "enzalutamide", classes: ["ARPI", "hormonal"] },
    { agent: "docetaxel", classes: ["taxane", "chemotherapy"] },
    { agent: "abiraterone + prednisone", classes: ["ARPI", "hormonal"] },
    { agent: "olaparib", classes: ["PARP-inhibitor"] },
  ],
  ovarian: [
    { agent: "carboplatin + paclitaxel", classes: ["platinum", "taxane", "chemotherapy"] },
    { agent: "olaparib", classes: ["PARP-inhibitor"] },
    { agent: "bevacizumab", classes: ["anti-VEGF"] },
    { agent: "pegylated liposomal doxorubicin", classes: ["anthracycline", "chemotherapy"] },
  ],
};

const GENOMICS = {
  lung: { panel: ["EGFR", "KRAS", "ALK", "ROS1", "BRAF", "MET", "RET", "ERBB2"], findings: [["EGFR", "exon19del"], ["EGFR", "L858R"], ["KRAS", "G12C"], ["ALK", "fusion"], ["MET", "exon14skip"]] },
  breast: { panel: ["PIK3CA", "ESR1", "ERBB2", "BRCA1", "BRCA2", "AKT1"], findings: [["PIK3CA", "H1047R"], ["ESR1", "Y537S"], ["ERBB2", "amplification"], ["BRCA2", "pathogenic variant"]] },
  colorectal: { panel: ["KRAS", "NRAS", "BRAF", "ERBB2", "PIK3CA"], findings: [["KRAS", "G12D"], ["KRAS", "G12C"], ["BRAF", "V600E"], ["NRAS", "Q61K"]] },
  melanoma: { panel: ["BRAF", "NRAS", "KIT", "NF1"], findings: [["BRAF", "V600E"], ["BRAF", "V600K"], ["NRAS", "Q61R"]] },
  prostate: { panel: ["BRCA1", "BRCA2", "ATM", "AR", "PTEN"], findings: [["BRCA2", "pathogenic variant"], ["ATM", "pathogenic variant"]] },
  ovarian: { panel: ["BRCA1", "BRCA2", "TP53", "KRAS", "BRAF"], findings: [["BRCA1", "pathogenic variant"], ["BRCA2", "pathogenic variant"], ["KRAS", "G12V"]] },
};

const lab = (rand, normal, near, out, missing = 0.05) => pick(rand, [[missing, null], [0.12, near], [0.06, out], [1 - missing - 0.18, normal]]);

export async function profileFor(trial, index, seed) {
  const rand = await seeded(`${seed}:${trial.nct}:${index}`);
  const id = `${trial.nct}-P${index + 1}`;
  const sex = trial.sex === "FEMALE" ? "female" : trial.sex === "MALE" ? "male" : rand() < 0.5 ? "female" : "male";
  const date = daysBefore(AS_OF, Math.floor(rand() * 10) + 1);
  const facts = {
    age: { value: String(Math.floor(28 + rand() * 58)), unit: "years" },
    sex: { value: sex },
    ecog: { value: pick(rand, [[0.35, "0"], [0.4, "1"], [0.17, "2"], [0.08, "3"]]), date },
  };
  const put = (key, value, extra) => {
    if (value !== null) facts[key] = { value, ...extra, date };
  };
  put("anc", lab(rand, () => between(rand, 2, 6), () => pick(rand, [[0.3, "1.5"], [0.7, () => between(rand, 1, 1.6)]]), () => between(rand, 0.5, 0.99, 2)), { unit: "10^9/L" });
  put("platelets", lab(rand, () => between(rand, 150, 350, 0), () => pick(rand, [[0.3, "100"], [0.7, () => between(rand, 75, 110, 0)]]), () => between(rand, 40, 74, 0)), { unit: "10^9/L" });
  put("hemoglobin", lab(rand, () => between(rand, 10.5, 14.5), () => pick(rand, [[0.3, "9"], [0.7, () => between(rand, 8.5, 10.1)]]), () => between(rand, 7.2, 8.4)), { unit: "g/dL" });
  put("bilirubin", lab(rand, () => between(rand, 0.3, 1.1), () => between(rand, 1.3, 2), () => between(rand, 2.2, 4)), { unit: "mg/dL", uln: "1.2" });
  put("ast", lab(rand, () => between(rand, 15, 38, 0), () => between(rand, 45, 110, 0), () => between(rand, 125, 250, 0)), { unit: "U/L", uln: "40" });
  put("alt", lab(rand, () => between(rand, 12, 38, 0), () => between(rand, 45, 110, 0), () => between(rand, 125, 250, 0)), { unit: "U/L", uln: "40" });
  put("creatinine", lab(rand, () => between(rand, 0.6, 1.1, 2), () => between(rand, 1.2, 1.9, 2), () => between(rand, 2, 2.8, 2)), { unit: "mg/dL", uln: "1.2" });
  const renal = pick(rand, [[0.6, "crcl"], [0.25, "egfr"], [0.1, "both"], [0.05, "none"]]);
  const renalValue = () => pick(rand, [[0.79, () => between(rand, 61, 120, 0)], [0.15, () => pick(rand, [[0.3, "60"], [0.3, "59.9"], [0.4, () => between(rand, 30, 59, 0)]])], [0.06, () => between(rand, 18, 29, 0)]]);
  if (renal === "crcl" || renal === "both") put("crcl", renalValue(), { unit: "mL/min", method: "cockcroft-gault" });
  if (renal === "egfr" || renal === "both") put("egfr_rate", renalValue(), { unit: "mL/min/1.73m2", method: "ckd-epi-2021" });

  const menu = GENOMICS[trial.stratum];
  const panel = menu.panel.filter(() => rand() > 0.12);
  const finding = pick(rand, [[0.45, null], ...menu.findings.map((f) => [0.55 / menu.findings.length, f])]);
  const detected = finding && panel.includes(finding[0]) ? [{ gene: finding[0], alteration: finding[1] }] : [];
  const genomics = { tested_genes: panel, detected };

  const naive = rand() < 0.25;
  const items = [];
  if (!naive) {
    const lines = 1 + Math.floor(rand() * 3);
    const pool = [...THERAPIES[trial.stratum]];
    let end = Math.floor(5 + rand() * 120);
    for (let i = 0; i < lines && pool.length; i++) {
      const [therapy] = pool.splice(Math.floor(rand() * pool.length), 1);
      const duration = Math.floor(60 + rand() * 240);
      const last = daysBefore(PLANNED_START, end);
      items.push({
        agent: therapy.agent,
        class: therapy.classes[0],
        classes: therapy.classes,
        ...(therapy.generation ? { generation: therapy.generation } : {}),
        setting: pick(rand, [[0.7, "metastatic"], [0.2, "adjuvant"], [0.1, "neoadjuvant"]]),
        start: daysBefore(PLANNED_START, end + duration),
        end: last,
        outcome: pick(rand, [[0.7, "progression"], [0.2, "completed"], [0.1, "toxicity"]]),
        investigational: false,
        systemic: true,
      });
      end += duration + Math.floor(rand() * 60);
    }
    if (rand() < 0.1) {
      const gap = Math.floor(10 + rand() * 40);
      items.unshift({ agent: "SYN-2048 (investigational)", class: "investigational", classes: ["investigational"], setting: "metastatic", start: daysBefore(PLANNED_START, gap + 60), end: daysBefore(PLANNED_START, gap), outcome: "progression", investigational: true, systemic: true });
    }
    items.sort((a, b) => b.start.localeCompare(a.start));
  }
  const therapies = { history_complete: rand() < 0.85, items };
  return {
    id,
    nct: trial.nct,
    label: "SYNTHETIC profile. Not a patient.",
    as_of: AS_OF,
    planned_start: PLANNED_START,
    planned_start_note: "Planned registration, enrollment, randomization and first dose all fall on this date.",
    facts,
    genomics,
    therapies,
  };
}

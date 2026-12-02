const ALTERATIONS = [
  [/^(?:exon ?19 ?(?:deletions?|del)|ex ?19 ?del|19 ?del|del ?19|exon19del)$/i, "exon19del"],
  [/^(?:exon ?20 ?(?:insertions?|ins)|ex ?20 ?ins|20 ?ins(?:ertions?)?|exon20ins)$/i, "exon20ins"],
  [/^(?:exon 21 )?L858R(?: point)?(?: mutations?| substitutions?)?$/i, "L858R"],
  [/^T790M$/i, "T790M"],
  [/^C797S$/i, "C797S"],
  [/^G12C$/i, "G12C"],
  [/^G12D$/i, "G12D"],
  [/^G12V$/i, "G12V"],
  [/^V600E$/i, "V600E"],
  [/^V600K$/i, "V600K"],
  [/^V600(?: ?mutations?| ?mutant)?$/i, "V600"],
  [/^exon ?14 ?skipping(?: mutations?| alterations?)?$/i, "exon14skip"],
  [/^amplification$/i, "amplification"],
  [/^(?:fusions?|rearrangements?|gene fusions?|gene rearrangements?|translocations?)$/i, "fusion"],
];

export const FAMILIES = {
  V600: (detected) => /^V600/.test(detected),
  mutation: (detected) => !["amplification", "fusion"].includes(detected),
};

export const matchesAlteration = (wanted, detected) => wanted === detected || (FAMILIES[wanted]?.(detected) ?? false);

export const GENES = ["EGFR", "KRAS", "NRAS", "BRAF", "MET", "ALK", "ROS1", "RET", "ERBB2", "NTRK", "BRCA1", "BRCA2", "PIK3CA", "ESR1"];

export function alteration(text) {
  const clean = String(text).trim().replace(/\s+/g, " ");
  for (const [pattern, id] of ALTERATIONS) if (pattern.test(clean)) return id;
  return null;
}

export const ALTERATION_LABELS = {
  exon19del: "exon 19 deletion",
  exon20ins: "exon 20 insertion",
  L858R: "L858R",
  T790M: "T790M",
  C797S: "C797S",
  G12C: "G12C",
  G12D: "G12D",
  G12V: "G12V",
  V600E: "V600E",
  V600K: "V600K",
  V600: "V600 mutation",
  exon14skip: "exon 14 skipping",
  mutation: "mutation",
  amplification: "amplification",
  fusion: "fusion",
};

export const EXONS = { exon19del: 19, exon20ins: 20, L858R: 21, T790M: 20, C797S: 20 };

export const describe = (gene, id) => `${gene} ${ALTERATION_LABELS[id] ?? id}`;

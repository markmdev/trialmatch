import { compileRecord } from "../criteria-kit/index.js";
import { sha256Hex } from "../runtime/web-crypto.js";
import { detailUrl, publicRecord, readJson } from "./registry.js";

export async function rulesetFromStudy(study) {
  const record = publicRecord(study);
  return compileRecord({ ...record, eligibility_sha256: await sha256Hex(record.eligibility) });
}

export async function readStudy(nct, { fetchImpl = fetch, signal } = {}) {
  const { data, ms } = await readJson(fetchImpl, detailUrl(nct), { signal });
  return { study: data, record: publicRecord(data), ms };
}

const NCT = /^NCT\d{8}$/;
const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export const COMPILE_OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["nct", "status", "message"],
  properties: {
    nct: { type: "string", maxLength: 11 },
    status: { type: "string", enum: ["compiled", "unavailable"] },
    message: { type: "string", maxLength: 600 },
    version_date: { type: "string", maxLength: 10 },
    registry_status: { type: "string", maxLength: 40 },
    source: { type: "string", maxLength: 120 },
    clauses: { type: "integer", minimum: 0, maximum: 400 },
    checkable: { type: "integer", minimum: 0, maximum: 400 },
    rules: {
      type: "array",
      maxItems: 40,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["section", "clause", "support"],
        properties: {
          section: { type: "string", enum: ["inclusion", "exclusion", "unknown"] },
          clause: { type: "string", maxLength: 400 },
          support: { type: "string", enum: ["compiled", "reviewed"] },
        },
      },
    },
    not_checked: { type: "array", maxItems: 60, items: { type: "string", maxLength: 300 } },
    studies: {
      type: "array",
      maxItems: 20,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["nct", "title"],
        properties: { nct: { type: "string", maxLength: 11 }, title: { type: "string", maxLength: 200 } },
      },
    },
  },
};

export const COMPILE_INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["nct"],
  properties: { nct: { type: "string", minLength: 11, maxLength: 11, description: "A ClinicalTrials.gov ID such as NCT07087223. Nothing about a patient." } },
};

export const COMPILE_DESCRIPTION = "Reads one study's public eligibility criteria from ClinicalTrials.gov and compiles them into TrialMatch's typed rules. Takes only an NCT ID, never patient information. Returns the clauses TrialMatch can check automatically and the ones an oncologist must read.";

const OFFERED = new URL("../prepared.json", import.meta.url);

export async function offeredStudies({ fetchImpl = fetch, url = OFFERED } = {}) {
  const response = await fetchImpl(url, { credentials: "omit", cache: "no-store" });
  if (!response.ok) throw new Error(`The list of offered studies answered ${response.status}`);
  const prepared = await response.json();
  const titles = new Map(prepared.centers.flatMap((c) => c.records.trials.map((t) => [t.nct, t.title])));
  return [...titles].slice(0, 20).map(([nct, title]) => ({ nct, title: short(title, 200) }));
}

async function notAnId(given, options) {
  const said = `"${short(given, 40)}" is not a ClinicalTrials.gov ID. Nothing was read or compiled.`;
  let studies;
  try {
    studies = await offeredStudies(options);
  } catch (error) {
    return { nct: given.slice(0, 11), status: "unavailable", message: `${said} Send an ID such as NCT07087223. ${short(error.message, 200)}` };
  }
  return { nct: given.slice(0, 11), status: "unavailable", message: `${said} Send an ID such as ${studies[0]?.nct ?? "NCT07087223"}. The linked centers offer the ${studies.length} studies listed here; any other recruiting study's ID works too.`, studies };
}

export async function compilePublicCriteria({ nct }, { fetchImpl = fetch, offeredUrl = OFFERED } = {}) {
  const id = String(nct).trim().toUpperCase();
  if (!NCT.test(id)) return notAnId(String(nct).trim(), { fetchImpl, url: offeredUrl });
  let read;
  try {
    read = await readStudy(id, { fetchImpl });
  } catch (error) {
    return { nct: id, status: "unavailable", message: short(error.message, 600) };
  }
  const ruleset = await rulesetFromStudy(read.study);
  const body = ruleset.criteria.filter((c) => c.support !== "heading");
  const rules = body.filter((c) => c.support === "compiled" || c.support === "reviewed");
  const unchecked = body.filter((c) => c.support === "unsupported");
  return {
    nct: id,
    status: "compiled",
    message: `${rules.length} of ${body.length} clauses compile to checkable rules; ${unchecked.length} need an oncologist to read them. Public record ${ruleset.version_date}.`,
    version_date: ruleset.version_date,
    registry_status: read.record.status,
    source: ruleset.source,
    clauses: body.length,
    checkable: rules.length,
    rules: rules.slice(0, 40).map((c) => ({ section: c.section, clause: short(c.text.trim(), 400), support: c.support })),
    not_checked: unchecked.slice(0, 60).map((c) => short(c.text.trim(), 300)),
  };
}

export function compileAction({ availability, callerOrigins = [] }) {
  return {
    name: "compile_public_criteria",
    description: COMPILE_DESCRIPTION,
    inputSchema: COMPILE_INPUT,
    outputSchema: COMPILE_OUTPUT,
    effect: "read",
    availability,
    callerOrigins,
    execute: (args) => compilePublicCriteria(args),
  };
}

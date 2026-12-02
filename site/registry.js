export const REGISTRY = "https://clinicaltrials.gov/api/v2";

export const STRATA = [
  { id: "lung", label: "Lung", condition: "non-small cell lung cancer" },
  { id: "breast", label: "Breast", condition: "breast cancer" },
  { id: "colorectal", label: "Colorectal", condition: "colorectal cancer" },
  { id: "lymphoma", label: "Lymphoma", condition: "lymphoma" },
  { id: "prostate", label: "Prostate", condition: "prostate cancer" },
];

const SEARCH_FIELDS = [
  "NCTId", "BriefTitle", "OverallStatus", "StudyType", "Phase", "Condition",
  "LastUpdatePostDate", "LocationStatus", "LeadSponsorName",
].join(",");

export function searchUrl(stratum, { pageToken = "", pageSize = 10 } = {}) {
  const params = new URLSearchParams({
    "query.cond": stratum.condition,
    "filter.overallStatus": "RECRUITING",
    "filter.advanced": "AREA[StudyType]INTERVENTIONAL",
    sort: "LastUpdatePostDate:desc",
    pageSize: String(pageSize),
    countTotal: "true",
    fields: SEARCH_FIELDS,
  });
  if (pageToken) params.set("pageToken", pageToken);
  return `${REGISTRY}/studies?${params}`;
}

export const detailUrl = (nct) => `${REGISTRY}/studies/${nct}`;

export function summaryRow(study) {
  const p = study.protocolSection;
  const sites = p.contactsLocationsModule?.locations ?? [];
  return {
    nct: p.identificationModule.nctId,
    title: p.identificationModule.briefTitle,
    status: p.statusModule?.overallStatus ?? "UNKNOWN",
    study_type: p.designModule?.studyType ?? "UNKNOWN",
    phases: p.designModule?.phases ?? [],
    conditions: p.conditionsModule?.conditions ?? [],
    sponsor: p.sponsorCollaboratorsModule?.leadSponsor?.name ?? "",
    last_update: p.statusModule?.lastUpdatePostDateStruct?.date ?? "",
    sites: sites.length,
    sites_recruiting: sites.filter((s) => s.status === "RECRUITING").length,
  };
}

export function publicRecord(study) {
  const p = study.protocolSection;
  return {
    ...summaryRow(study),
    arms: (p.armsInterventionsModule?.armGroups ?? []).map((a) => ({ label: a.label, description: a.description ?? "" })),
    eligibility: p.eligibilityModule?.eligibilityCriteria ?? "",
    minimum_age: p.eligibilityModule?.minimumAge ?? "",
    sex: p.eligibilityModule?.sex ?? "",
    version_date: p.statusModule?.lastUpdatePostDateStruct?.date ?? "",
    source: `https://clinicaltrials.gov/study/${p.identificationModule.nctId}`,
  };
}

export async function readJson(fetchImpl, url, { signal } = {}) {
  const started = performance.now();
  const response = await fetchImpl(url, { credentials: "omit", cache: "no-store", signal });
  if (!response.ok) throw new Error(`ClinicalTrials.gov answered ${response.status} for ${new URL(url).pathname}`);
  return { data: await response.json(), ms: Math.round(performance.now() - started), status: response.status };
}

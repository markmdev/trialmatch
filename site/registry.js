export const REGISTRY = "https://clinicaltrials.gov/api/v2";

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

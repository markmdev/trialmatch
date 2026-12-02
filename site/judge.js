const TOKEN = /^[0-9a-f]{64}$/;

export function takeJudgeToken(href) {
  const url = new URL(href);
  if (!url.searchParams.has("judge")) return { token: null, address: null };
  const given = url.searchParams.get("judge");
  url.searchParams.delete("judge");
  return { token: TOKEN.test(given) ? given : null, address: `${url.pathname}${url.search}${url.hash}` };
}

const KEPT = "trialmatch-judge-access";

export function judgeSession(href, tab) {
  const lifted = takeJudgeToken(href);
  if (lifted.token) tab.setItem(KEPT, lifted.token);
  const kept = tab.getItem(KEPT);
  return { token: lifted.token ?? (TOKEN.test(kept ?? "") ? kept : null), address: lifted.address };
}

export const clearJudge = (tab) => tab.removeItem(KEPT);

export const judgeRouter = (origin) => `${origin}/api/judge-otari`;

export async function judgeStatus(token, fetchImpl = fetch) {
  const response = await fetchImpl("/api/judge-otari/status", { headers: { "x-judge-token": token }, cache: "no-store" });
  return response.ok ? response.json() : { active: false, status: response.status };
}

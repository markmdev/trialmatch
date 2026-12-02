const TOKEN = /^[0-9a-f]{64}$/;

export function takeJudgeToken(href) {
  const url = new URL(href);
  if (!url.searchParams.has("judge")) return { token: null, address: null };
  const given = url.searchParams.get("judge");
  url.searchParams.delete("judge");
  return { token: TOKEN.test(given) ? given : null, address: `${url.pathname}${url.search}${url.hash}` };
}

export const judgeRouter = (origin) => `${origin}/api/judge-otari`;

export async function judgeStatus(token, fetchImpl = fetch) {
  const response = await fetchImpl("/api/judge-otari/status", { headers: { "x-judge-token": token }, cache: "no-store" });
  return response.ok ? response.json() : { active: false, status: response.status };
}

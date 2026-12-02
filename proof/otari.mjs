import { execFileSync } from "node:child_process";

export function otariKey() {
  return execFileSync("security", ["find-generic-password", "-s", "otari-hackathon", "-a", process.env.OTARI_ACCOUNT, "-w"], { encoding: "utf8" }).trim();
}

export function watchOtari(context, key) {
  const calls = [];
  const leaks = [];
  context.on("request", (request) => {
    const url = request.url();
    const headers = request.headers();
    const auth = headers.authorization ?? "";
    const body = request.postData() ?? "";
    const toOtari = url.startsWith("https://api.otari.ai/");
    if (!toOtari && (auth.includes(key) || url.includes(key) || body.includes(key))) leaks.push({ url: new URL(url).origin, where: auth.includes(key) ? "header" : url.includes(key) ? "url" : "body" });
    if (toOtari && url.endsWith("/chat/completions")) {
      const parsed = JSON.parse(body);
      const call = { at: Date.now(), model: parsed.model, reasoning_effort: parsed.reasoning_effort ?? null, tools: (parsed.tools ?? []).map((t) => t.function.name), body };
      calls.push(call);
      call.done = request.response().then(async (response) => {
        call.status = response.status();
        call.request_id = response.headers()["otari-request-id"] ?? null;
        call.otari_model = response.headers()["otari-model"] ?? null;
        call.header_names = Object.keys(response.headers());
        let text = "";
        try {
          text = await response.text();
        } catch (error) {
          if (!/No data found|not available/i.test(error.message)) throw error;
          call.body_unavailable = true;
        }
        for (const line of text.split("\n")) {
          if (!line.startsWith("data: {")) continue;
          const chunk = JSON.parse(line.slice(6));
          call.completion_id ??= chunk.id ?? null;
          call.response_model ??= chunk.model ?? null;
          if (chunk.usage) call.usage = chunk.usage;
        }
      });
    }
  });
  return { calls, leaks };
}

export async function settle(ids, key) {
  const out = {};
  for (const id of ids) {
    const response = await fetch(`https://api.otari.ai/api/v1/usage/requests/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${key}` } });
    out[id] = response.ok ? await response.json() : { missing: response.status };
  }
  return out;
}

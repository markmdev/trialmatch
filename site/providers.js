import { OpenRouterConnect } from "../runtime/openrouter-connect.js";
import { OtariConnect } from "../runtime/otari-connect.js";

export const PROVIDERS = [
  { name: "Otari", prefixes: [OtariConnect.KEY_PREFIX], router: OtariConnect.ROUTER, model: "" },
  { name: "Otari EU", prefixes: [OtariConnect.EU_KEY_PREFIX], router: OtariConnect.EU_ROUTER, model: "" },
  { name: "OpenAI", prefixes: ["sk-"], router: "https://api.openai.com/v1", model: "gpt-5.5" },
  { name: "Anthropic", prefixes: ["sk-ant-"], router: "https://api.anthropic.com/v1", model: "claude-sonnet-4-6" },
  { name: "OpenRouter", prefixes: [OpenRouterConnect.KEY_PREFIX], router: OpenRouterConnect.ROUTER, model: OpenRouterConnect.MODEL },
  { name: "Google Gemini", prefixes: ["AIza", "AQ."], router: "https://generativelanguage.googleapis.com/v1beta/openai", model: "models/gemini-3.8-flash" },
  { name: "Groq", prefixes: ["gsk_"], router: "https://api.groq.com/openai/v1", model: "openai/gpt-oss-120b" },
  { name: "Hugging Face", prefixes: ["hf_"], router: "https://router.huggingface.co/v1", model: "openai/gpt-oss-120b" },
];

export function providerForKey(key) {
  let found = null;
  let length = 0;
  for (const provider of PROVIDERS) {
    for (const prefix of provider.prefixes) {
      if (key.startsWith(prefix) && prefix.length > length) {
        found = provider;
        length = prefix.length;
      }
    }
  }
  return found;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

function customRouter(baseUrl, siteOrigin) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return { problem: "The base URL must be a full address such as https://llm.example/v1." };
  }
  if (url.username || url.password || url.search || url.hash) return { problem: "The base URL can't carry a sign-in, a query or a fragment." };
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname))) return { problem: "The base URL must use https, or http on this computer." };
  if (url.origin === siteOrigin) return { problem: "That address is TrialMatch's own server. Your key goes only to your model provider." };
  return { router: url.href.replace(/\/$/, "") };
}

export function setupForKey(rawKey, { baseUrl = "", model = "", siteOrigin = "" } = {}) {
  const key = rawKey.trim();
  if (!key) return { problem: "Paste a key first." };
  const chosenModel = model.trim();
  if (baseUrl.trim()) {
    const custom = customRouter(baseUrl.trim(), siteOrigin);
    if (custom.problem) return custom;
    return { provider: new URL(custom.router).host, setup: { key, router: custom.router, model: chosenModel } };
  }
  const provider = providerForKey(key);
  if (!provider) return { problem: "This key's provider isn't recognised. Open Custom endpoint and give your provider's OpenAI-compatible base URL." };
  return { provider: provider.name, setup: { key, router: provider.router, model: chosenModel || provider.model } };
}

export function describeSetup(setup, networkModel) {
  const known = PROVIDERS.find((p) => p.router === setup.router);
  return {
    provider: known?.name ?? new URL(setup.router).host,
    host: new URL(setup.router).host,
    model: setup.model || networkModel,
    keyEnd: setup.key.slice(-4),
  };
}

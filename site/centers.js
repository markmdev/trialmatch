import { ChatMessageType } from "../runtime/kernel.js";
import { consumeRemoteBudget } from "../runtime/runner.js";
import { OFFER_CONTRACT, readProposal } from "../publisher/offer.js";

export const PUBLIC_BRIEF = `Public pre-screen request from TrialMatch. List every cohort your site publishes, with its status, open slots, stipend and first visit date exactly as your records state, and quote the memo line you relied on for each. Answer with a ${OFFER_CONTRACT} proposal.`;

export const host = (origin) => new URL(origin).host;

export function splitLink(link) {
  const url = new URL(link);
  return { origin: url.origin, network: url.pathname.split("/").filter(Boolean).pop(), link: url.href };
}

async function json(fetchImpl, url, signal) {
  const response = await fetchImpl(url, { cache: "no-store", credentials: "omit", signal });
  if (!response.ok) throw new Error(`${host(url)} answered ${response.status} for ${new URL(url).pathname}`);
  return response.json();
}

export async function openCenter(link, { fetchImpl = fetch, signal } = {}) {
  const { origin, network } = splitLink(link);
  const manifest = await json(fetchImpl, `${origin}/agent-manifest.json`, signal);
  const entry = manifest.networks?.find((n) => n.name === network);
  if (!entry) throw new Error(`${host(origin)} publishes no network named ${network}.`);
  const contract = manifest.offer_contract;
  if (contract?.version !== OFFER_CONTRACT) throw new Error(`${host(origin)} doesn't publish a ${OFFER_CONTRACT} offer contract.`);
  const records = await json(fetchImpl, new URL(contract.records, `${origin}/`).href, signal);
  return { origin, network, link: `${origin}/${network}`, manifest, records, proposalAgent: contract.proposal_agent, request: manifest.request_contract };
}

export function composition({ signal, onAgentCall }) {
  return { remoteCalls: 0, peerCalls: new Map(), maxRemoteCalls: 1, maxCallsPerPeer: 1, agentCalls: 0, maxAgentCalls: 6, deadline: Date.now() + 30_000, signal, onAgentCall };
}

export async function askCenter({ engine, id, link, opened, signal, now = () => new Date() }) {
  const started = performance.now();
  const { origin } = splitLink(link);
  const done = (result) => ({ ...result, center: id, origin, ms: Math.round(performance.now() - started) });
  const chain = [`${engine.top.base}::${engine.top.network.name}`];
  let session;
  let center;
  try {
    [session, center] = await Promise.all([engine.resolveRemote(link, chain, undefined, engine.top.manifest), opened]);
  } catch (error) {
    return done({ status: "unavailable", reason: error.message });
  }
  const stop = new AbortController();
  const relay = () => stop.abort(signal.reason);
  signal?.addEventListener("abort", relay, { once: true });
  let proposal = null;
  const plan = composition({
    signal: stop.signal,
    onAgentCall: ({ origin, agent, args }) => {
      if (origin !== center.origin || agent !== center.proposalAgent) return {};
      proposal = args;
      stop.abort(new Error("proposal received"));
      return { answer: "Received. TrialMatch checks this proposal against your published records itself." };
    },
  });
  const overBudget = consumeRemoteBudget(plan, `${center.origin}::${center.network}`);
  if (overBudget) return done({ status: "unavailable", reason: overBudget });
  const request = { user_message: { type: ChatMessageType.HUMAN, text: PUBLIC_BRIEF }, sly_data: {}, chat_filter: { chat_filter_type: "MINIMAL" } };
  let answer;
  try {
    answer = await session.invoke(request, { chain, composition: plan });
  } catch (error) {
    if (!proposal) return done({ status: "unavailable", reason: error.message });
  } finally {
    signal?.removeEventListener("abort", relay);
  }
  if (!proposal) {
    const said = typeof answer === "string" ? answer : answer?.text;
    return done({ status: "unavailable", reason: said?.startsWith("Error from") ? said : `${host(center.origin)}'s cohort desk didn't send a proposal.` });
  }
  const read = readProposal(proposal, center.records, { now: now() });
  return done({ status: read.offers.length ? "answered" : "refused", proposal, read });
}

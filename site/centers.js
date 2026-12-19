import { ChatMessageType } from "../runtime/kernel.js";
import { consumeRemoteBudget } from "../runtime/runner.js";
import { OFFER_CONTRACT, readProposal } from "../publisher/offer.js";

export const PUBLIC_BRIEF = `Public pre-screen request from TrialMatch. List every cohort your site publishes, with its status, open slots, stipend and first visit date exactly as your records state, and quote the memo line you relied on for each. Answer with a ${OFFER_CONTRACT} proposal.`;
export const OPEN_DEADLINE_MS = 8_000;
export const ASK_DEADLINE_MS = 30_000;

export const host = (origin) => new URL(origin).host;

export class CenterFailure extends Error {
  constructor(kind, facts = {}) {
    super(`center ${kind}`);
    this.name = "CenterFailure";
    this.kind = kind;
    this.facts = facts;
  }
}

const SAID = {
  "bad-link": () => "That isn't a center's web address.",
  unreachable: (name) => `${name} could not be reached.`,
  late: (name, facts) => `${name} did not answer within ${facts.seconds} seconds.`,
  http: (name, facts) => `${name} answered with HTTP ${facts.status}.`,
  unreadable: (name) => `${name} published a file TrialMatch could not read.`,
  "no-network": (name, facts) => `${name} publishes no agent network named ${facts.network}.`,
  "no-contract": (name) => `${name} doesn't publish a ${OFFER_CONTRACT} offer contract.`,
  network: (name) => `${name}'s agent network could not be loaded.`,
  agent: (name) => `${name}'s cohort desk started but did not finish its answer.`,
  "no-proposal": (name) => `${name}'s cohort desk answered without a proposal.`,
  budget: (name) => `${name} was not asked: this run's limit on center calls was reached.`,
  unknown: (name) => `${name} is unavailable right now.`,
};

export const asFailure = (error) => (error instanceof CenterFailure ? error : new CenterFailure("unknown", { detail: String(error?.message ?? error) }));
export const failureText = (failure, name) => (SAID[failure?.kind] ?? SAID.unknown)(name, failure?.facts ?? {});

export function splitLink(link) {
  let url;
  try {
    url = new URL(link);
  } catch {
    throw new CenterFailure("bad-link");
  }
  if (!/^https?:$/.test(url.protocol)) throw new CenterFailure("bad-link");
  return { origin: url.origin, network: url.pathname.split("/").filter(Boolean).pop(), link: url.href };
}

const seconds = (ms) => Math.round(ms / 100) / 10;

function within(ms, signal) {
  const limit = AbortSignal.timeout(ms);
  return { limit, signal: signal ? AbortSignal.any([signal, limit]) : limit };
}

async function json(fetchImpl, url, { signal, limit, deadlineMs }) {
  const path = new URL(url).pathname;
  const failed = (error) => (limit.aborted ? new CenterFailure("late", { seconds: seconds(deadlineMs), path }) : new CenterFailure("unreachable", { path, detail: String(error?.message ?? error) }));
  let response;
  try {
    response = await fetchImpl(url, { cache: "no-store", credentials: "omit", signal });
  } catch (error) {
    throw failed(error);
  }
  if (!response.ok) throw new CenterFailure("http", { status: response.status, path });
  try {
    return await response.json();
  } catch (error) {
    throw limit.aborted ? failed(error) : new CenterFailure("unreadable", { path });
  }
}

const isRecords = (r) => typeof r?.records_version === "string" && typeof r.valid_until === "string" && typeof r.center?.id === "string" && typeof r.center?.name === "string" && Array.isArray(r.trials) && r.trials.every((t) => typeof t?.nct === "string" && Array.isArray(t.cohorts)) && Array.isArray(r.memo);

export async function openCenter(link, { fetchImpl = fetch, signal, deadlineMs = OPEN_DEADLINE_MS } = {}) {
  const { origin, network } = splitLink(link);
  const timed = { ...within(deadlineMs, signal), deadlineMs };
  const manifest = await json(fetchImpl, `${origin}/agent-manifest.json`, timed);
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new CenterFailure("unreadable", { path: "/agent-manifest.json" });
  const entry = Array.isArray(manifest.networks) ? manifest.networks.find((n) => n?.name === network) : null;
  if (!entry) throw new CenterFailure("no-network", { network });
  const contract = manifest.offer_contract;
  if (contract?.version !== OFFER_CONTRACT || typeof contract.records !== "string") throw new CenterFailure("no-contract");
  const recordsUrl = new URL(contract.records, `${origin}/`);
  if (recordsUrl.origin !== origin) throw new CenterFailure("no-contract");
  const records = await json(fetchImpl, recordsUrl.href, timed);
  if (!isRecords(records)) throw new CenterFailure("unreadable", { path: recordsUrl.pathname });
  return { origin, network, link: `${origin}/${network}`, manifest, records, proposalAgent: contract.proposal_agent, request: manifest.request_contract };
}

export function composition({ signal, onAgentCall, deadlineMs = ASK_DEADLINE_MS }) {
  return { remoteCalls: 0, peerCalls: new Map(), maxRemoteCalls: 1, maxCallsPerPeer: 1, agentCalls: 0, maxAgentCalls: 6, deadline: Date.now() + deadlineMs, signal, onAgentCall };
}

// WHY: the runtime caches a center's compiled network for the tab; a new ask must read what the center publishes now.
export function forgetCenter(engine, link) {
  const { origin, network } = splitLink(link);
  engine.registry.cache.delete(engine.registry.cacheKey(origin, network));
}

const STOPPED = Symbol("stopped");

export async function askCenter({ engine, id, link, opened, signal, now = () => new Date(), deadlineMs = ASK_DEADLINE_MS }) {
  const started = performance.now();
  const { origin } = splitLink(link);
  const done = (result) => ({ ...result, center: id, origin, ms: Math.round(performance.now() - started) });
  const unavailable = (failure) => done({ status: "unavailable", failure: asFailure(failure) });
  const chain = [`${engine.top.base}::${engine.top.network.name}`];
  const stop = new AbortController();
  const late = new CenterFailure("late", { seconds: seconds(deadlineMs) });
  const timer = setTimeout(() => stop.abort(late), deadlineMs);
  const relay = () => stop.abort(signal.reason);
  signal?.addEventListener("abort", relay, { once: true });
  const stopped = new Promise((resolve) => stop.signal.addEventListener("abort", () => resolve(STOPPED), { once: true }));
  const unlessStopped = async (work) => {
    const first = await Promise.race([work, stopped]);
    if (first === STOPPED) throw stop.signal.reason;
    return first;
  };
  try {
    const resolving = engine.resolveRemote(link, chain, undefined, engine.top.manifest).then((session) => ({ session }), (error) => ({ error }));
    const published = await unlessStopped(opened);
    const { session, error: unresolved } = await unlessStopped(resolving);
    if (!session) return unavailable(new CenterFailure("network", { detail: String(unresolved?.message ?? unresolved) }));
    let proposal = null;
    const plan = composition({
      signal: stop.signal,
      deadlineMs,
      onAgentCall: ({ origin: from, agent, args }) => {
        if (from !== published.origin || agent !== published.proposalAgent) return {};
        proposal = args;
        stop.abort(new Error("proposal received"));
        return { answer: "Received. TrialMatch checks this proposal against your published records itself." };
      },
    });
    if (consumeRemoteBudget(plan, `${published.origin}::${published.network}`)) return unavailable(new CenterFailure("budget"));
    const request = { user_message: { type: ChatMessageType.HUMAN, text: PUBLIC_BRIEF }, sly_data: {}, chat_filter: { chat_filter_type: "MINIMAL" } };
    let answer;
    try {
      answer = await unlessStopped(session.invoke(request, { chain, composition: plan }));
    } catch (error) {
      if (!proposal) return unavailable(error === late ? late : new CenterFailure("agent", { detail: String(error?.message ?? error) }));
    }
    if (!proposal) {
      if (stop.signal.reason === late) return unavailable(late);
      const said = typeof answer === "string" ? answer : answer?.text;
      return unavailable(said?.startsWith("Error from") ? new CenterFailure("agent", { detail: said }) : new CenterFailure("no-proposal"));
    }
    const read = readProposal(proposal, published.records, { now: now() });
    return done({ status: read.offers.length ? "answered" : "refused", proposal, read });
  } catch (error) {
    return unavailable(error);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", relay);
  }
}

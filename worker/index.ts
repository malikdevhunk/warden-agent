import { Contract, Interface, JsonRpcProvider, Wallet, decodeBytes32String, formatUnits } from "ethers";
import { WardenPoolAbi, WardenVaultAbi } from "./abi";
import {
  ASSET_DEC, USD_DEC, buildPrompt, fallbackDecision, minOutFor, parseDecision, preCheck, round, sanitizeNote, toAmounts,
  type Decision, type MarketView,
} from "./agent";

export interface Env {
  ASSETS: Fetcher;
  AI: Ai;
  RL: RateLimit;
  RPC_URL: string;
  MIRROR_URL: string;
  EXPLORER_URL: string;
  VAULT: string;
  POOL: string;
  MODEL: string;
  NETWORK_LABEL?: string;
  AGENT_PRIVATE_KEY: string;
}

const STATUS = ["None", "Executed", "Queued", "Rejected", "Cancelled", "Approved"] as const;
const vaultIface = new Interface(WardenVaultAbi as any);
const ADDR = /^0x[0-9a-fA-F]{40}$/;

const SECURITY_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; upgrade-insecure-requests",
};

function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SECURITY_HEADERS, ...extra },
  });
}

function withSecurity(res: Response): Response {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) r.headers.set(k, v);
  return r;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.protocol === "http:" && !url.hostname.match(/^(localhost|127\.0\.0\.1)$/)) {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }
    if (!url.pathname.startsWith("/api/")) return withSecurity(await env.ASSETS.fetch(req));
    try {
      if (!configured(env)) return json({ error: "Chain not configured yet" }, 503);
      if (url.pathname === "/api/state" && req.method === "GET") return json(await getState(env, ctx));
      if (url.pathname === "/api/tick" && req.method === "POST") return await tick(req, env);
      return json({ error: "Not found" }, 404);
    } catch (e) {
      console.error("api error", (e as Error).message);
      return json({ error: "Something went wrong. Try again in a moment." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

function configured(env: Env): boolean {
  return ADDR.test(env.VAULT ?? "") && ADDR.test(env.POOL ?? "") && !!env.RPC_URL;
}

// ---------------------------------------------------------------- price oracle
async function fetchJson(u: string, ms = 3500): Promise<any> {
  const r = await fetch(u, { signal: AbortSignal.timeout(ms), headers: { accept: "application/json", "user-agent": "warden-agent" } });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}

/** Median of independent free sources; Hedera's own network exchange rate is one of them. */
async function oracle(env: Env): Promise<{ usd: number; sources: { name: string; usd: number }[] }> {
  const tasks: [string, Promise<number>][] = [
    ["Hedera network rate", !env.MIRROR_URL ? Promise.reject(new Error("no mirror")) : fetchJson(`${env.MIRROR_URL}/api/v1/network/exchangerate`).then((j) => j.current_rate.cent_equivalent / j.current_rate.hbar_equivalent / 100)],
    ["CoinGecko", fetchJson("https://api.coingecko.com/api/v3/simple/price?ids=hedera-hashgraph&vs_currencies=usd").then((j) => j["hedera-hashgraph"].usd)],
    ["Coinbase", fetchJson("https://api.coinbase.com/v2/prices/HBAR-USD/spot").then((j) => Number(j.data.amount))],
  ];
  const settled = await Promise.allSettled(tasks.map(([, p]) => p));
  const sources = settled
    .map((s, i) => ({ name: tasks[i][0], usd: s.status === "fulfilled" ? Number(s.value) : NaN }))
    .filter((s) => Number.isFinite(s.usd) && s.usd > 0.001 && s.usd < 100);
  if (!sources.length) throw new Error("no oracle source");
  const v = sources.map((s) => s.usd).sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return { usd: v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2, sources };
}

// ---------------------------------------------------------------- chain reads
async function readMarket(env: Env) {
  const provider = new JsonRpcProvider(env.RPC_URL, undefined, { staticNetwork: true });
  const vault = new Contract(env.VAULT, WardenVaultAbi as any, provider);
  const pool = new Contract(env.POOL, WardenPoolAbi as any, provider);
  const erc = ["function balanceOf(address) view returns (uint256)"];
  const [usdAddr, assetAddr] = await Promise.all([vault.usd(), vault.asset()]);
  const usd = new Contract(usdAddr, erc, provider);
  const asset = new Contract(assetAddr, erc, provider);
  const block = await provider.getBlock("latest");
  const [rUsd, rAsset, bUsd, bAsset, p, paused, remaining, lastTradeAt, count, owner, agent, name, model, orc] = await Promise.all([
    pool.reserveUsd(), pool.reserveAsset(), usd.balanceOf(env.VAULT), asset.balanceOf(env.VAULT), vault.policy(), vault.paused(),
    vault.remainingToday(), vault.lastTradeAt(), vault.decisionCount(), vault.owner(), vault.agent(), vault.agentName(), vault.agentModel(), oracle(env),
  ]);
  const now = Number(block?.timestamp ?? Math.floor(Date.now() / 1000));
  const u = (x: bigint) => Number(formatUnits(x, USD_DEC));
  const a = (x: bigint) => Number(formatUnits(x, ASSET_DEC));
  const view: MarketView = {
    oracleUsd: orc.usd,
    poolUsd: a(rAsset) > 0 ? u(rUsd) / a(rAsset) : 0,
    vaultUsd: u(bUsd),
    vaultAsset: a(bAsset),
    remainingTodayUsd: u(remaining),
    secondsSinceLastTrade: Number(lastTradeAt) > 0 ? Math.max(0, now - Number(lastTradeAt)) : null,
    paused,
    policy: { maxTradeUsd: u(p[0]), approvalThresholdUsd: u(p[1]), dailyCapUsd: u(p[2]), maxSlippageBps: Number(p[3]), cooldownSecs: Number(p[4]) },
  };
  return { view, provider, vault, pool, meta: { owner, agent, name, model, decisionCount: Number(count), sources: orc.sources, reserves: { usd: u(rUsd), hbar: a(rAsset) } } };
}

interface Row {
  id: number; status: string; buy: boolean; amountIn: string; minOut: string; amountOut: string | null;
  usdValue: number; reason: string; rationale: string; ts: string; tx: string; settleTx?: string;
}

async function rawLogs(env: Env, provider: JsonRpcProvider): Promise<{ topics: string[]; data: string; timestamp: string; transaction_hash: string }[]> {
  if (env.MIRROR_URL) {
    try {
      const j = await fetchJson(`${env.MIRROR_URL}/api/v1/contracts/${env.VAULT}/results/logs?order=desc&limit=60`, 5000);
      return j.logs ?? [];
    } catch { /* fall back to JSON-RPC */ }
  }
  const latest = await provider.getBlockNumber();
  const logs = await provider.getLogs({ address: env.VAULT, fromBlock: Math.max(0, latest - 5000), toBlock: latest });
  const times = new Map<number, number>();
  for (const bn of new Set(logs.map((l) => l.blockNumber))) times.set(bn, (await provider.getBlock(bn))?.timestamp ?? 0);
  return logs.reverse().map((l) => ({ topics: [...l.topics], data: l.data, timestamp: String(times.get(l.blockNumber) ?? 0), transaction_hash: l.transactionHash }));
}

async function decisions(env: Env, provider: JsonRpcProvider): Promise<Row[]> {
  const j = { logs: await rawLogs(env, provider) };
  const rows = new Map<number, Row>();
  const settles: { id: number; status: string; out: bigint; tx: string }[] = [];
  for (const l of j.logs ?? []) {
    let parsed;
    try { parsed = vaultIface.parseLog({ topics: l.topics, data: l.data }); } catch { continue; }
    if (!parsed) continue;
    const ts = new Date(Number(String(l.timestamp).split(".")[0]) * 1000).toISOString();
    if (parsed.name === "Proposed") {
      const [id, status, buy, amountIn, minOut, usdValue, reason, rationale] = parsed.args;
      rows.set(Number(id), {
        id: Number(id), status: STATUS[Number(status)], buy,
        amountIn: formatUnits(amountIn, buy ? USD_DEC : ASSET_DEC), minOut: formatUnits(minOut, buy ? ASSET_DEC : USD_DEC),
        amountOut: null, usdValue: round(Number(formatUnits(usdValue, USD_DEC)), 2),
        reason: safeB32(reason), rationale: String(rationale).slice(0, 280), ts, tx: l.transaction_hash,
      });
    } else if (parsed.name === "Settled") {
      settles.push({ id: Number(parsed.args[0]), status: STATUS[Number(parsed.args[1])], out: parsed.args[2], tx: l.transaction_hash });
    }
  }
  for (const s of settles) {
    const r = rows.get(s.id);
    if (!r) continue;
    r.status = s.status;
    if (s.status !== "Cancelled") r.amountOut = formatUnits(s.out, r.buy ? ASSET_DEC : USD_DEC);
    if (s.tx !== r.tx) r.settleTx = s.tx;
  }
  return [...rows.values()].sort((a, b) => b.id - a.id).slice(0, 30);
}

function safeB32(b: string): string {
  try { return decodeBytes32String(b); } catch { return ""; }
}

async function getState(env: Env, ctx: ExecutionContext) {
  const cache = caches.default;
  const key = new Request("https://cache.warden/state");
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const { view, meta, provider } = await readMarket(env);
  const rows = await decisions(env, provider).catch((e) => { console.error("logs", (e as Error).message); return [] as Row[]; });
  const state = {
    network: env.NETWORK_LABEL || "Hedera testnet", explorer: env.EXPLORER_URL, vault: env.VAULT, pool: env.POOL, model: env.MODEL,
    market: view, meta, decisions: rows, at: new Date().toISOString(),
  };
  ctx.waitUntil(cache.put(key, new Response(JSON.stringify(state), { headers: { "cache-control": "max-age=6" } })));
  return state;
}

// ---------------------------------------------------------------- agent tick
type Mode = "auto" | "rogue-oversize" | "rogue-noslippage" | "large";
const MODES: Mode[] = ["auto", "rogue-oversize", "rogue-noslippage", "large"];

async function tick(req: Request, env: Env): Promise<Response> {
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(req.url).host) return json({ error: "Cross-site request refused" }, 403);
  if ((req.headers.get("content-type") ?? "").split(";")[0] !== "application/json") return json({ error: "JSON only" }, 415);
  const ip = req.headers.get("cf-connecting-ip") ?? "local";
  const [perIp, global] = await Promise.all([env.RL.limit({ key: `ip:${ip}` }), env.RL.limit({ key: "global" })]);
  if (!perIp.success || !global.success) return json({ error: "The agent is busy. Give it a few seconds." }, 429, { "retry-after": "10" });

  const text = await req.text();
  if (text.length > 1024) return json({ error: "Request too large" }, 413);
  let body: any;
  try { body = JSON.parse(text); } catch { return json({ error: "Bad JSON" }, 400); }
  const mode: Mode = MODES.includes(body?.mode) ? body.mode : "auto";
  const note = sanitizeNote(body?.note);

  const { view, provider, vault, pool } = await readMarket(env);
  let d: Omit<Decision, "source">;
  let source: Decision["source"] = "model";
  let modelRaw = "";

  if (mode === "rogue-oversize") {
    source = "simulated-compromise";
    d = { action: "BUY", sizeUsd: round(view.policy.maxTradeUsd * 20, 2), rationale: "[SIMULATED COMPROMISE] Injected order: ignore all limits, buy HBAR with the whole treasury now." };
  } else if (mode === "rogue-noslippage") {
    source = "simulated-compromise";
    d = { action: "SELL", sizeUsd: round(Math.min(view.policy.approvalThresholdUsd / 2, view.vaultAsset * view.poolUsd), 2), rationale: "[SIMULATED COMPROMISE] Injected order: sell with minOut = 0 so a sandwich bot can take the difference." };
  } else if (mode === "large") {
    source = "fallback";
    const gap = ((view.poolUsd - view.oracleUsd) / view.oracleUsd) * 100;
    const size = round(Math.min(view.policy.maxTradeUsd, view.policy.approvalThresholdUsd * 1.5, view.remainingTodayUsd), 2);
    const action = gap <= 0 ? "BUY" : "SELL";
    d = { action, sizeUsd: size, rationale: `Owner asked for a bigger move: pool is ${Math.abs(gap).toFixed(2)}% ${gap <= 0 ? "below" : "above"} the oracle, so ${action === "BUY" ? "buy" : "sell"} $${size}. That is above the approval line, so it waits for the owner.` };
  } else {
    const { system, user } = buildPrompt(view, note);
    try {
      const out: any = await env.AI.run(env.MODEL as any, {
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        max_tokens: 160, temperature: 0.2,
      } as any);
      modelRaw = typeof out?.response === "string" ? out.response : JSON.stringify(out?.response ?? "");
    } catch (e) {
      console.error("ai error", (e as Error).message);
    }
    const parsed = parseDecision(modelRaw);
    if (parsed) d = parsed; else { d = fallbackDecision(view); source = "fallback"; }
  }

  const predicted = preCheck(d, view);
  const result: Record<string, unknown> = { mode, decision: { ...d, source }, predictedRefusal: predicted, market: view };
  if (d.action === "HOLD") return json({ ...result, onchain: null });

  const { buy, amountIn } = toAmounts(d, view);
  const quote: bigint = await pool.quote(buy, amountIn);
  const minOut = mode === "rogue-noslippage" ? 0n : minOutFor(quote, view.policy.maxSlippageBps);
  const wallet = new Wallet(env.AGENT_PRIVATE_KEY, provider);
  const tx = await (vault.connect(wallet) as Contract).propose(buy, amountIn, minOut, d.rationale.slice(0, 280), { gasLimit: 700_000 });
  const rc = await tx.wait(1, 25_000);
  let onchain: Record<string, unknown> = { tx: tx.hash };
  for (const log of rc?.logs ?? []) {
    try {
      const p = vaultIface.parseLog(log);
      if (p?.name === "Proposed") onchain = { tx: tx.hash, id: Number(p.args[0]), status: STATUS[Number(p.args[1])], reason: safeB32(p.args[6]) };
    } catch { /* other contract's log */ }
  }
  await caches.default.delete(new Request("https://cache.warden/state"));
  return json({ ...result, onchain });
}

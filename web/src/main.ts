// Warden UI. All dynamic text goes through textContent (never innerHTML) — no XSS surface.
type Row = { id: number; status: string; buy: boolean; amountIn: string; minOut: string; amountOut: string | null; usdValue: number; reason: string; rationale: string; ts: string; tx: string; settleTx?: string };
type State = {
  network: string; explorer: string; vault: string; pool: string; model: string; at: string;
  market: { oracleUsd: number; poolUsd: number; vaultUsd: number; vaultAsset: number; remainingTodayUsd: number; paused: boolean; secondsSinceLastTrade: number | null;
    policy: { maxTradeUsd: number; approvalThresholdUsd: number; dailyCapUsd: number; maxSlippageBps: number; cooldownSecs: number } };
  meta: { owner: string; agent: string; name: string; model: string; decisionCount: number; sources: { name: string; usd: number }[] };
  decisions: Row[];
};

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const usd = (n: number, d = 2) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const short = (a: string) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "—");
let state: State | null = null;
let busy = false;

function h(tag: string, attrs: Record<string, string> = {}, ...kids: (Node | string | null)[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const k of kids) if (k !== null) el.append(k);
  return el;
}
function toast(msg: string) {
  const t = $("toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout((t as any)._t); (t as any)._t = setTimeout(() => t.classList.remove("show"), 3800);
}
const statusClass = (s: string) => (s === "Executed" || s === "Approved" ? "ok" : s === "Queued" ? "wait" : s === "Rejected" ? "bad" : "off");
const statusLabel = (s: string) => (s === "Rejected" ? "Refused" : s === "Approved" ? "Approved & executed" : s);
const REASONS: Record<string, string> = {
  OVER_MAX_TRADE: "over the per-trade limit", SLIPPAGE_TOO_LOOSE: "slippage guard too loose", DAILY_CAP: "daily budget used up",
  COOLDOWN: "cooling down between trades", PAUSED: "kill switch is on", INSUFFICIENT_FUNDS: "not enough funds", ZERO_AMOUNT: "zero amount",
  PRICE_MOVED: "price moved", NEEDS_OWNER_APPROVAL: "waiting for the owner",
};

async function load() {
  try {
    const r = await fetch("/api/state", { headers: { accept: "application/json" } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
    state = await r.json();
    render();
  } catch (e) {
    $("decisions").replaceChildren(h("li", { class: "empty" }, "Can't reach the chain right now: " + (e as Error).message));
  }
}

function link(kind: "transaction" | "contract" | "account", id: string) {
  return `${state!.explorer}/${kind}/${id}`;
}

function render() {
  const s = state!; const m = s.market;
  $("net").textContent = s.network;
  $("agentName").textContent = s.meta.name;
  $("agentModel").textContent = s.meta.model;
  const aa = $<HTMLAnchorElement>("agentAddr"); aa.textContent = short(s.meta.agent); aa.href = link("account", s.meta.agent);
  const va = $<HTMLAnchorElement>("vaultAddr"); va.textContent = short(s.vault); va.href = link("contract", s.vault);
  $("pausedChip").replaceChildren(h("span", { class: "chip " + (m.paused ? "bad" : "ok") }, m.paused ? "Paused by owner" : "Active"));

  const value = m.vaultUsd + m.vaultAsset * m.oracleUsd;
  $("kValue").textContent = usd(value);
  $("kValueSub").textContent = `${usd(m.vaultUsd)} tUSD · ${Math.round(m.vaultAsset).toLocaleString("en-US")} tHBAR`;
  $("kOracle").textContent = "$" + m.oracleUsd.toFixed(5);
  $("kSources").textContent = s.meta.sources.length + " sources · median";
  const gap = ((m.poolUsd - m.oracleUsd) / m.oracleUsd) * 100;
  const g = $("kGap"); g.textContent = (gap > 0 ? "+" : "") + gap.toFixed(2) + "%"; g.className = Math.abs(gap) < 0.6 ? "" : gap < 0 ? "down" : "up";
  $("kPool").textContent = "pool $" + m.poolUsd.toFixed(5) + (Math.abs(gap) < 0.6 ? " · no edge" : gap < 0 ? " · pool cheap" : " · pool rich");
  $("kLeft").textContent = usd(m.remainingTodayUsd, 0);
  $("kLeftSub").textContent = "of " + usd(m.policy.dailyCapUsd, 0) + " daily cap";
  $("kLeftBar").style.width = Math.max(0, Math.min(100, (m.remainingTodayUsd / (m.policy.dailyCapUsd || 1)) * 100)) + "%";

  const p = m.policy;
  $("rules").replaceChildren(
    ...([
      ["Max per trade", usd(p.maxTradeUsd, 0) + " — above this: refused"],
      ["Human approval above", usd(p.approvalThresholdUsd, 0) + " — queued for the owner"],
      ["Daily budget", usd(p.dailyCapUsd, 0)],
      ["Max slippage", (p.maxSlippageBps / 100).toFixed(2) + "% vs live pool quote"],
      ["Cooldown", p.cooldownSecs + "s between trades"],
      ["Kill switch", m.paused ? "ON" : "off"],
    ] as const).map(([k, v]) => h("li", {}, h("span", { class: "muted" }, k), h("b", {}, v))),
  );

  const list = s.decisions;
  if (!list.length) { $("decisions").replaceChildren(h("li", { class: "empty" }, "No decisions yet. Run the agent to write the first one on-chain.")); return; }
  $("decisions").replaceChildren(...list.map(rowEl));
}

function rowEl(r: Row): HTMLElement {
  const cls = statusClass(r.status);
  const what = r.buy ? `Buy HBAR with ${usd(Number(r.amountIn))}` : `Sell ${Number(r.amountIn).toLocaleString("en-US", { maximumFractionDigits: 0 })} HBAR (~${usd(r.usdValue)})`;
  const meta = h("div", { class: "meta" },
    h("span", {}, "#" + r.id),
    h("span", {}, new Date(r.ts).toLocaleString(undefined, { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" })),
    r.amountOut ? h("span", {}, "got " + (r.buy ? Number(r.amountOut).toFixed(2) + " HBAR" : usd(Number(r.amountOut)))) : null,
    r.reason ? h("span", { class: "reason" }, r.reason + (REASONS[r.reason] ? " · " + REASONS[r.reason] : "")) : null,
    h("a", { href: link("transaction", r.tx), target: "_blank", rel: "noopener" }, "HashScan ↗"),
  );
  const li = h("li", { class: cls },
    h("div", { class: "row1" }, h("span", { class: "what" }, what), h("span", { class: "chip " + cls }, statusLabel(r.status))),
    h("p", { class: "why" }, "“" + r.rationale + "”"),
    meta,
  );
  if (r.status === "Queued") {
    const b = h("button", { class: "btn ghost small", type: "button" }, "Approve with owner wallet");
    b.addEventListener("click", () => ownerApprove(r.id));
    li.append(h("div", { style: "margin-top:10px" }, b));
  }
  return li;
}

async function ownerApprove(id: number) {
  const eth = (window as any).ethereum;
  if (!eth) { toast("Open in a wallet browser (Hedera testnet, owner account) or run: npm run owner -- approve " + id); return; }
  try {
    const [from] = await eth.request({ method: "eth_requestAccounts" });
    if (from.toLowerCase() !== state!.meta.owner.toLowerCase()) { toast("That wallet isn't the vault owner."); return; }
    try { await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x128" }] }); } catch { /* user may add the chain */ }
    const data = "0xb759f954" + id.toString(16).padStart(64, "0");
    await eth.request({ method: "eth_sendTransaction", params: [{ from, to: state!.vault, data }] });
    toast("Approval sent. It settles in a few seconds.");
    setTimeout(load, 5000);
  } catch (e) { toast((e as Error).message || "Wallet refused."); }
}

const STEPS = ["Reading live prices and vault", "Model is deciding", "Vault checks the guardrails on-chain", "Recorded on Hedera"];
async function run(mode: string, btn: HTMLButtonElement) {
  if (busy) return;
  busy = true;
  document.querySelectorAll<HTMLButtonElement>("button[data-mode]").forEach((b) => (b.disabled = true));
  const res = $("result");
  const steps = h("ol", { class: "steps" }, ...STEPS.map((t) => h("li", {}, mode.startsWith("rogue") && t.startsWith("Model") ? "Model skipped (simulated compromised key)" : t)));
  res.replaceChildren(h("div", { class: "head" }, mode === "auto" ? "Agent tick running…" : "Sending the order…"), steps);
  const lis = [...steps.children] as HTMLElement[];
  let i = 0; lis[0].classList.add("run");
  const timer = setInterval(() => { if (i < 2) { lis[i].classList.replace("run", "on"); lis[++i].classList.add("run"); } }, 1400);
  try {
    const note = ($("note") as HTMLInputElement).value.slice(0, 200);
    const r = await fetch("/api/tick", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode, note }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "Request failed");
    clearInterval(timer);
    lis.forEach((l) => { l.classList.remove("run"); l.classList.add("on"); });
    const d = j.decision;
    const head = h("div", { class: "head" });
    if (!j.onchain) {
      head.append(h("span", { class: "chip off" }, "HOLD"), "No trade — nothing sent on-chain");
      lis[2].textContent = "No trade to check"; lis[3].textContent = "Nothing to record";
    } else {
      const st = j.onchain.status as string;
      head.append(h("span", { class: "chip " + statusClass(st) }, statusLabel(st)),
        st === "Rejected" ? `The vault refused it: ${REASONS[j.onchain.reason] ?? j.onchain.reason}` : st === "Queued" ? "Held for the owner's approval" : "Trade executed on-chain");
    }
    const why = h("p", { class: "why", style: "margin:8px 0 0" }, `${d.action}${d.sizeUsd ? " " + usd(d.sizeUsd) : ""} · ${d.source === "model" ? "model" : d.source === "fallback" ? "rule-based" : "simulated attacker"}: “${d.rationale}”`);
    const extra = j.onchain ? h("p", { class: "small", style: "margin:6px 0 0" }, h("a", { href: link("transaction", j.onchain.tx), target: "_blank", rel: "noopener" }, "View transaction on HashScan ↗")) : null;
    res.replaceChildren(head, why, steps, ...(extra ? [extra] : []));
    load();
  } catch (e) {
    clearInterval(timer);
    res.replaceChildren(h("div", { class: "head" }, h("span", { class: "chip bad" }, "Error"), (e as Error).message));
  } finally {
    busy = false;
    document.querySelectorAll<HTMLButtonElement>("button[data-mode]").forEach((b) => (b.disabled = false));
    btn.blur();
  }
}

document.querySelectorAll<HTMLButtonElement>("button[data-mode]").forEach((b) => b.addEventListener("click", () => run(b.dataset.mode!, b)));
for (const id of ["kValue", "kOracle", "kGap", "kLeft"]) $(id).innerHTML = '<span class="skel">000</span>';
load();
setInterval(() => { if (!document.hidden && !busy) load(); }, 10000);

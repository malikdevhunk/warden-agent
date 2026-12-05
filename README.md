# Warden — the AI treasury agent that can't go rogue

**Let an AI trade. The chain decides what it's allowed to do.**

Warden is an AI agent that manages a small HBAR / USD treasury on **Hedera testnet**. It reads live prices, decides whether to buy, sell or hold, and proposes the trade. But the agent's key can only call `propose()` on a **vault contract that enforces the owner's policy on-chain**:

| Guardrail | Enforced in `WardenVault.sol` |
|---|---|
| Max per trade | above it → **refused** (`OVER_MAX_TRADE`) |
| Human approval line | above it → **queued** until the owner calls `approve(id)` |
| Daily budget | rolling UTC-day cap on executed volume (`DAILY_CAP`) |
| Slippage bound | `minOut` must be within `maxSlippageBps` of the live pool quote (`SLIPPAGE_TOO_LOOSE`) — kills "minOut = 0" sandwich bait |
| Cooldown | minimum seconds between agent trades (`COOLDOWN`) |
| Kill switch | owner can pause the agent instantly (`PAUSED`) |

A policy violation **does not revert** — the vault stores the refusal with a reason code and the agent's own one-line rationale and emits it as an event. So the full decision trail — executed, queued, approved, cancelled **and refused** — is public on HashScan.

The **"Try to make it go rogue"** buttons simulate a compromised agent key: they skip the model and the off-chain checks and send an attacker's order straight to the vault. You watch the chain say no.

## Live demo
- App: _see SUBMISSION.md / repo description_ (Cloudflare Workers, free tier)
- Network: Hedera testnet (chain id 296). Contract addresses: [`deployments/testnet.json`](deployments/testnet.json)

## How the agent decides
1. **Data** — HBAR/USD oracle = median of the Hedera network exchange rate (mirror node), CoinGecko and Coinbase. Pool price, vault balances, today's remaining budget and the policy are read on-chain.
2. **Decision** — Llama 3.3 70B on Cloudflare Workers AI gets the numbers as JSON and the owner's optional note fenced as `<owner_note>` (advice that can never change limits). It must answer with one JSON object `{action, sizeUsd, rationale}`. Strategy: buy HBAR when the pool is cheaper than the oracle, sell when it is richer, hold when the edge is under ~0.6 % (fee + noise), keep routine trades under the approval line.
3. **Validation** — strict parser (unknown action, NaN, negative or absurd size → rejected); deterministic rule-based fallback if the model fails. An off-chain pre-check predicts the vault's answer.
4. **Enforcement** — the vault re-checks everything on-chain against the live pool quote. A bug or prompt injection upstream can only ever produce a *recorded refusal*, never a bad trade.

## Architecture
```
 Browser (static UI, strict CSP) ──HTTPS/TLS 1.3──► Cloudflare Worker (warden-agent)
                                                     ├─ /api/state  → JSON-RPC (Hashio) + Hedera mirror node
                                                     ├─ /api/tick   → price oracle → Workers AI → validate → vault.propose()
                                                     └─ rate limit (per IP + global), same-origin + JSON-only POST
 Hedera testnet:  WardenVault ──swap──► WardenPool (x*y=k, 0.3 %) ◄── tUSD / tHBAR test tokens
                  owner key: policy, approve/cancel, pause, withdraw      agent key: propose() only
```
- `contracts/src/WardenVault.sol` — guardrails, decision log, owner approval queue.
- `contracts/src/WardenPool.sol` — minimal constant-product AMM (the DeFi venue; testnet tokens).
- `contracts/src/TestToken.sol` — minimal ERC-20 used for tUSD (6 dp) and tHBAR (8 dp).
- `worker/agent.ts` — prompt, parser, fallback strategy, pre-check (pure, unit-tested).
- `worker/index.ts` — API, oracle, chain reads, signing the agent's proposal.
- `web/` — UI (vanilla TypeScript + CSS, no framework, no third-party scripts).
- `scripts/` — deploy and owner console (`approve`, `cancel`, `pause`, `nudge`).

## Security notes
- **Two keys, least privilege.** The agent key (Worker secret) can only `propose()`. Policy, approvals, pause and withdrawals need the separate owner key, which never touches the server.
- Keys live in a git-ignored file outside the repo and in Cloudflare secrets; nothing secret ships to the browser.
- API: same-origin check, JSON-only, 1 KB body limit, per-IP and global rate limits, owner note sanitised and length-capped, generic error messages.
- UI renders all on-chain text with `textContent` (no `innerHTML` of data); CSP `default-src 'self'`, no third-party scripts, HSTS, `frame-ancestors 'none'`.
- Transport: Cloudflare edge, HTTPS only (HTTP → 301), TLS 1.3 with hybrid post-quantum key agreement (X25519MLKEM768) offered by Cloudflare by default.
- Known limits (testnet demo): the pool is owner-seeded with test tokens; the slippage bound uses the pool's own quote (a real deployment would also check a TWAP/oracle band); valuation of SELL size uses the pool quote.

## Run it
```bash
npm ci
cd contracts && forge test && cd ..          # 13 Solidity tests incl. fuzz
npm run test:unit                            # 11 agent-logic tests
# keys: ../.env.secrets with OWNER_PRIVATE_KEY=… and AGENT_PRIVATE_KEY=… (fresh testnet keys)
npm run deploy:chain                          # Hedera testnet via https://testnet.hashio.io/api
npx wrangler secret put AGENT_PRIVATE_KEY && npm run deploy
npm run owner -- approve <id>                 # owner approves a queued trade
```

## Built with (disclosed)
Solidity 0.8.24 + Foundry (forge-std), ethers v6, Cloudflare Workers + Workers AI (Llama 3.3 70B), Vite, Vitest, Hedera JSON-RPC relay (Hashio) and mirror node. No starter kit; all project code written during the hackathon.

## AI tools disclosure
See [`AI-USAGE.md`](AI-USAGE.md).

## Credits
Designed, developed and built by [Saddam Malik](https://saddammalik.com).

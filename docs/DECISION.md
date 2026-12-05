# DECISION — ETHGlobal Agentic Markets (Sat 5 Dec 2026, ~9:50 PM IST)

**Deadline:** Sun 6 Dec 2026, 10:30 PM IST (12:00 PM EST). Hacking started Thu 3 Dec 10:30 PM IST; all code below is written after that (first commit Sat 5 Dec).

## What changed since the 30 Nov plan
The live prizes page (fetched today) no longer lists the Hedera "AI & Agentic Payments / x402 + Blocky402" track that the old "Meter" idea targeted. Hedera's $15,000 is now: Built on Hedera (Continuity only, $1k), **Most Profitable Agent ($7k, 4k/2k/1k)**, **Smartest DeFi Agent ($7k, 4k/2k/1k)**. Meter no longer fits a track, so it is dropped.

## Tracks checked
| Track | Fit | Why |
|---|---|---|
| **Hedera — Smartest DeFi Agent ($7k)** | **CHOSEN** | Needs: AI agent that decides and executes ≥1 DeFi action on Hedera testnet; public repo + README (setup, architecture, how the agent decides); demo ≤5 min. Extra points we hit: live data (oracle price), **guardrails (spending limits + human approval for large moves)**, **decision audit trail** on-chain, ERC-8004-style identity (stretch). All free on testnet. |
| Hedera — Most Profitable Agent | No | Revenue must come from real third-party counterparties; can't be honest in 24 h. |
| ENS — AI agents with ENSv2 ($5k) | No | Names must be registered on Sepolia/Mainnet; Sepolia ETH faucets need mainnet balance or a browser; cosmetic risk. |
| Uniswap ($3k) | No | Would need a second chain (Sepolia) + gas; splits scope. |
| Tachi / Bloxchain ($1.75k each) | No | Other chains/SDKs, faucets need a browser, off-scope. |

## Product: **Warden** — the AI treasury agent that can't go rogue
Problem: people won't hand money to an AI trading agent because nothing stops it from doing something stupid (prompt injection, hallucinated size, bad slippage). Off-chain "guardrails" can be bypassed.
Solution: an LLM agent manages a small treasury on Hedera testnet, but every action goes through a **vault contract that enforces the owner's policy on-chain**: max per trade, daily cap, max slippage, allow-listed pool, kill switch, and **"big moves wait for the human"** (queued until the owner approves). Rejected proposals are **recorded on-chain too**, with the agent's rationale, so every decision — allowed, queued or refused — is auditable on HashScan.
- Agent brain: Cloudflare Workers AI (free tier, Llama) reads live HBAR/USD (public price API) + pool price + vault balances, proposes BUY / SELL / HOLD with size and a one-line rationale. Strict schema validation; deterministic fallback if the model fails.
- DeFi action: swap on a minimal constant-product pool (our own, testnet tokens) — "build your own protocol" is allowed by the track.
- "Try to make it go rogue" button: sends an oversized / injected instruction; the UI shows the on-chain refusal.

## Judges / what they reward
- ETHGlobal finalist criteria (published): Technicality, Originality, Practicality (works today), Usability (UI/UX/DX), WOW. Async round first; partner prizes carry most of the money.
- Hedera reviewers (Hedera DevRel; names not published on the prize page) value: real testnet txs on HashScan, clear README, agent *decision-making* (not just rules), and their listed extra points (guardrails, audit trail, live data).
- Past ETHGlobal agent showcases are full of "AI trading assistant" chat apps; the gap is **provable safety**. Warden's WOW moment = watching the chain say "no" to the AI.

## Constraints kept
Testnet only, fresh wallets in a gitignored file outside the repo, free tiers only (Workers + Workers AI free), no R2, no submission/post without Saddam's OK. AI-tool use is disclosed in the repo (ETHGlobal rule), not in commits.

## Blocker
Hedera testnet HBAR comes from the web faucet (reCAPTCHA, needs a browser): paste the owner address at https://portal.hedera.com/faucet. Everything else is built and tested locally until then.

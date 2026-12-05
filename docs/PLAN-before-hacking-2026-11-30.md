# SPEC (plan only) — ETHGlobal Agentic Markets 2026

**Updated:** Mon 30 Nov 2026, ~4:40 PM IST. All times IST.
**Status:** Plan only. **No ETHGlobal project, no repo, no code, no UI or design files exist.** Classic "From Scratch" forbids any project-specific code, designs or assets before hacking starts. Safe first-commit time: **Thu 3 Dec 2026, 10:30 PM IST**. This text file is a disclosed planning artifact. It goes into the repo after the start, as the rules require for spec-driven work.
Previous idea (Mandate Vault on Sepolia + Uniswap + HCS) is kept in `SPEC-v1-mandate-vault-20261130.md`. It is replaced because it would **not** qualify for the Hedera track as published (see below).

## Status (verified from the dashboard screenshot, 30 Nov)
Fully confirmed. RSVP + 0.005 ETH stake done. Hacker Pack claimed. **Building from Scratch** selected. Discord connected. No project created.

## What is published (live fetch, Mon 30 Nov 2026 ~4:30 PM IST)
Source: https://ethglobal.com/events/agenticmarkets/prizes and /info/details (main event page returned HTTP 500 this pass).
- **Judging (Finalist):** Technicality, Originality, Practicality (complete and usable today), Usability (UI/UX/DX), WOW factor. Async round first; usually only the top ~20% go to live judging (4 min demo + 3 min Q&A). Most prize money usually goes to projects that do NOT reach live judging, so partner prizes matter.
- **Finalist (solo):** 250 USDC + Finalist Pack ($10k AWS credits, hoodie).
- **Hedera $15,000** (several tracks count as **one** partner prize):
  - **AI & Agentic Payments, $6,000, split evenly between all qualifying projects.** Must: (1) host a live **x402-gated service on Hedera testnet or mainnet, settled through the Blocky402 facilitator**; (2) build an agent/platform that consumes it and completes **at least one real paid request end to end**; (3) public GitHub repo with README (setup, architecture, payment flow); (4) demo video ≤ 5 min showing the paid request. Extra points: pay-per-call metering (not flat), A2A/ACP negotiation, on-chain agent identity (**ERC-8004 or HCS-14**), discovery directory, HTS tokens/custom fees, **payment audit trail on HCS**, scheduled/streamed payments.
  - Open Source Harness $2,000 (contribution to hedera-harness). Tokenization of Anything $6,000 (Asset Tokenization Studio). A fourth track is Continuity-only (not for us).
- **Uniswap Foundation $5,000, ENS $5,000, Tachi $1,750:** "Prize details coming soon". **Unverified** — re-check on Thu 3 Dec before choosing.
- **Submission:** title, description, repo, **2–4 min video** (≥720p, no speed-up, no music-with-text instead of talking, no phone recording, no AI voice). Up to 3 partner prizes; each needs a short "how we used it" + feedback.
- **Rules:** From Scratch; version control throughout (large single commits can disqualify); AI use allowed but must be attributed per file; spec files/prompts must be in the repo; disclose libraries/starter kits.

## Recommendation
- **Primary:** Building from Scratch → Finalist eligibility (judged on the 5 criteria above).
- **Partner prize 1 (sure fit): Hedera — AI & Agentic Payments.** Requirements are concrete and published, an x402 + Hedera agent payment is squarely "agentic markets", and the extra-points list rewards things we can add cheaply (HCS audit log, per-call metering, ERC-8004/HCS-14 identity). Honest note: the $6,000 is split among *all* qualifying projects, so payout depends on how many qualify; the value is near-certain qualification, not a big single cheque.
- **Partner prize 2 (conditional): ENS** — give the agent and the service ENS names so the agent finds the service by name. Pick it only if the ENS track, once published, rewards agent identity/discovery. If ENS asks for something else, pick **Uniswap** only if its track can be met with a small, real swap step; otherwise submit with Hedera alone. Do not stretch scope to grab a third prize.
- **Not chosen:** Tachi (BTC, off-skill, details unknown); Hedera Tokenization/ATS (a different product); Uniswap-first (unpublished, and swap execution adds scope that does not help the Hedera track).

## The product (one core feature)
**Working name:** "Meter" (name final at start).
**One core feature:** an AI agent buys market data **per call** from an x402-gated API on Hedera testnet, paying through Blocky402, and **stays inside a budget mandate** you set (max per call, max per hour). Every paid call and every refused call is written to an HCS topic that anyone can read.

**10-second pitch:** "Meter lets an AI agent pay for market data by the call on Hedera: no API key, no subscription. It spends only inside the budget you set, and every payment is on a public log."

**Demo flow (what the video shows in the first 20 seconds):** set budget → ask the agent a market question → agent hits the API, gets HTTP 402, pays a few cents on Hedera testnet, gets the data, answers → the payment appears on HashScan and in the HCS log → agent tries to exceed budget → refused, refusal logged.

**Scope (testnet only, no mainnet tx, no real funds):**
1. Service: small HTTP API with one or two endpoints (e.g. price/OHLC snapshot from a free public source), x402 middleware, settled via Blocky402 on Hedera testnet. Priced per call (or per row = "metering").
2. Agent: Node/TS. Reads the budget, plans calls, pays via x402 client, refuses over-budget calls, writes `{call, price, txId, result|refused, reason}` to an HCS topic.
3. Web UI: one page — budget box, question box, live call/payment feed with HashScan + HCS links. Clean and finished, nothing extra.
4. README: setup, architecture diagram (made after start), payment flow, libraries used, AI attribution per file, link to this spec.
5. Tests for the budget rule and the 402 → pay → retry path. Backup: recorded run of a working paid request in case testnet is slow on judging day.
**Stretch only if core is done by Sat 5 Dec evening:** HCS-14 or ERC-8004 identity for the agent; ENS names (if ENS track chosen).

## What MUST wait until Thu 3 Dec 2026, 10:30 PM IST
Creating the ETHGlobal project, the GitHub repo and first commit, any code (service, agent, UI, contracts), any UI mockups, logo, diagrams or other project-specific assets, the HCS topic and service deployment for this project.
**Allowed before:** reading the official docs and public examples (Hedera docs, x402 spec, Blocky402 docs, hedera-dev x402 PoC) without copying them into a project; this text plan; checking the partner pages again.

## Timeline (IST)
- Thu 3 Dec 10:30 PM — create repo + project, commit spec, scaffold from public starter (disclosed).
- Fri 4 Dec — service live on testnet behind x402/Blocky402; first real paid request end to end. (Feedback session Fri 4 Dec ~10:30 PM IST, third-party info — attend/ask mentors on Discord whether our flow qualifies.)
- Sat 5 Dec — agent budget rule + HCS log + UI; tests; README. Stretch only if green.
- Sun 6 Dec by ~2 PM — freeze; show Malik sir the UI; he records the 2–4 min video in his own voice (≤ 5 min also fits Hedera) by ~6 PM; form filled; his OK; submit before **10:30 PM IST**.

## Malik sir must
- Record the video himself (no AI voice), ≥720p, 2–4 min, Sun 6 Dec by ~6 PM IST.
- Approve the UI and the final form before submit. No paid mainnet tx.

# AI usage disclosure (ETHGlobal rules)

- **Inside the product:** the agent's trading decisions are made by Llama 3.3 70B on Cloudflare Workers AI (`worker/index.ts`, prompt in `worker/agent.ts`).
- **While building:** an AI coding assistant was used to help draft code, tests and docs across the repo — `contracts/src/*.sol`, `contracts/test/*.sol`, `worker/*.ts`, `web/*`, `scripts/*`, `test/*`, `README.md`. All of it was reviewed, run and tested before committing.
- **Spec / planning artifacts:** `docs/PLAN-before-hacking-2026-11-30.md` (text-only plan written before hacking started, no code) and `docs/DECISION.md` (track and product decision written at build time).

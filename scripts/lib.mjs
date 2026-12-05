// Shared helpers for the owner-side scripts. Keys are read from a file OUTSIDE the repo
// (default ../.env.secrets) and are never printed.
import { readFileSync, existsSync } from "node:fs";
import { JsonRpcProvider, Wallet } from "ethers";

export const RPC_URL = process.env.RPC_URL || "https://testnet.hashio.io/api";
export const DEPLOY_FILE = process.env.DEPLOY_FILE || "deployments/testnet.json";

export function secrets() {
  const file = process.env.WARDEN_SECRETS || "../.env.secrets";
  if (!existsSync(file)) throw new Error(`Secrets file not found: ${file}`);
  const out = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.+)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

export function wallets() {
  const s = secrets();
  const provider = new JsonRpcProvider(RPC_URL);
  return { provider, owner: new Wallet(s.OWNER_PRIVATE_KEY, provider), agent: new Wallet(s.AGENT_PRIVATE_KEY, provider) };
}

export function artifacts() {
  return JSON.parse(readFileSync(new URL("./artifacts.json", import.meta.url), "utf8"));
}

export async function oracleUsd() {
  const tries = [
    async () => (await (await fetch("https://api.coinbase.com/v2/prices/HBAR-USD/spot")).json()).data.amount,
    async () => (await (await fetch("https://api.coingecko.com/api/v3/simple/price?ids=hedera-hashgraph&vs_currencies=usd")).json())["hedera-hashgraph"].usd,
  ];
  for (const t of tries) { try { const v = Number(await t()); if (v > 0) return v; } catch {} }
  throw new Error("no price");
}

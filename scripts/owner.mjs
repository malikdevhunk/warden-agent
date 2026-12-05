// Owner console: approve | cancel <id>, pause | unpause, nudge <pct> (move the pool price for demos), status.
import { readFileSync } from "node:fs";
import { Contract, formatUnits, parseUnits } from "ethers";
import { artifacts, wallets, DEPLOY_FILE } from "./lib.mjs";

const [cmd, arg] = process.argv.slice(2);
const d = JSON.parse(readFileSync(DEPLOY_FILE, "utf8"));
const art = artifacts();
const { owner } = wallets();
const vault = new Contract(d.vault, art.WardenVault.abi, owner);
const pool = new Contract(d.pool, art.WardenPool.abi, owner);
const show = (tx) => console.log(`tx ${tx.hash}`);

if (cmd === "approve" || cmd === "cancel") {
  const id = Number(arg);
  if (!Number.isInteger(id) || id < 0) throw new Error("usage: owner approve <id>");
  const tx = await vault[cmd](id, { gasLimit: 700_000 }); await tx.wait(); show(tx);
} else if (cmd === "pause" || cmd === "unpause") {
  const tx = await vault.setPaused(cmd === "pause"); await tx.wait(); show(tx);
} else if (cmd === "nudge") {
  // Positive pct pushes the pool price UP (buy HBAR from the pool); negative pushes it DOWN.
  const pct = Number(arg);
  if (!Number.isFinite(pct) || Math.abs(pct) > 10) throw new Error("usage: owner nudge <-10..10>");
  const rUsd = await pool.reserveUsd(); const rAsset = await pool.reserveAsset();
  const f = Math.sqrt(1 + pct / 100) - 1; // x*y=k: price ~ (x/y); move x by ~f
  const tx = pct > 0
    ? await pool.swap(true, (rUsd * BigInt(Math.round(Math.abs(f) * 1e6))) / 1_000_000n, 1, owner.address, { gasLimit: 400_000 })
    : await pool.swap(false, (rAsset * BigInt(Math.round(Math.abs(f) * 1e6))) / 1_000_000n, 1, owner.address, { gasLimit: 400_000 });
  await tx.wait(); show(tx);
} else {
  const rUsd = await pool.reserveUsd(); const rAsset = await pool.reserveAsset();
  console.log(`pool price ${(Number(formatUnits(rUsd, 6)) / Number(formatUnits(rAsset, 8))).toFixed(6)} decisions ${await vault.decisionCount()} paused ${await vault.paused()}`);
}

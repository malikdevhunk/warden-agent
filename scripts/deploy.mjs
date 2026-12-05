// Deploy Warden to Hedera testnet (or any EVM RPC via RPC_URL): tokens, pool, vault, seed balances.
import { writeFileSync, mkdirSync } from "node:fs";
import { ContractFactory, Contract, formatEther, parseEther, parseUnits } from "ethers";
import { artifacts, wallets, oracleUsd, DEPLOY_FILE, RPC_URL } from "./lib.mjs";

const { provider, owner, agent } = wallets();
const art = artifacts();
const net = await provider.getNetwork();
console.log(`network chainId=${net.chainId} rpc=${RPC_URL}`);
console.log(`owner ${owner.address} balance ${formatEther(await provider.getBalance(owner.address))}`);

// Give the agent gas money (testnet HBAR) if it has little.
if ((await provider.getBalance(agent.address)) < parseEther("1")) {
  const tx = await owner.sendTransaction({ to: agent.address, value: parseEther(process.env.AGENT_GAS || "2") });
  await tx.wait();
  console.log(`funded agent ${agent.address}: ${tx.hash}`);
}

async function deploy(name, ...args) {
  const f = new ContractFactory(art[name].abi, art[name].bytecode, owner);
  const c = await f.deploy(...args);
  await c.waitForDeployment();
  const addr = await c.getAddress();
  console.log(`${name} ${addr}`);
  return new Contract(addr, art[name].abi, owner);
}

const price = await oracleUsd();
// RESUME=usd,asset,pool (addresses) skips contracts that are already deployed (testnet fees are real HBAR, faucet gives ~10).
const R = (process.env.RESUME || "").split(",").filter(Boolean);
const at = (n, a) => new Contract(a, art[n].abi, owner);
const usd = R[0] ? at("TestToken", R[0]) : await deploy("TestToken", "Warden Test USD", "tUSD", 6);
const hbar = R[1] ? at("TestToken", R[1]) : await deploy("TestToken", "Warden Test HBAR", "tHBAR", 8);
const pool = R[2] ? at("WardenPool", R[2]) : await deploy("WardenPool", await usd.getAddress(), await hbar.getAddress());
const policy = [parseUnits("250", 6), parseUnits("100", 6), parseUnits("1000", 6), 100, 30];
const vault = await deploy("WardenVault", agent.address, await pool.getAddress(), await usd.getAddress(), await hbar.getAddress(), policy, "warden-agent-01", "llama-3.3-70b (Workers AI)");

// Pool seeded 2.5% below the oracle so the agent has a real edge to find on its first tick.
const poolUsd = 50_000;
const poolPrice = price * 0.975;
const poolHbar = Math.round(poolUsd / poolPrice);
const vaultUsd = 2_500;
const vaultHbar = Math.round(2_500 / price);
const w = async (p) => (await p).wait();
await w(usd.mint(owner.address, parseUnits(String(poolUsd + 20_000), 6)));
await w(hbar.mint(owner.address, parseUnits(String(poolHbar + Math.round(20_000 / price)), 8)));
await w(usd.approve(await pool.getAddress(), 2n ** 256n - 1n));
await w(hbar.approve(await pool.getAddress(), 2n ** 256n - 1n));
await w(pool.addLiquidity(parseUnits(String(poolUsd), 6), parseUnits(String(poolHbar), 8)));
await w(usd.mint(await vault.getAddress(), parseUnits(String(vaultUsd), 6)));
await w(hbar.mint(await vault.getAddress(), parseUnits(String(vaultHbar), 8)));

const out = {
  chainId: Number(net.chainId), at: new Date().toISOString(), oracleAtDeploy: price,
  owner: owner.address, agent: agent.address,
  usd: await usd.getAddress(), asset: await hbar.getAddress(), pool: await pool.getAddress(), vault: await vault.getAddress(),
};
mkdirSync("deployments", { recursive: true });
writeFileSync(DEPLOY_FILE, JSON.stringify(out, null, 2) + "\n");
console.log(`wrote ${DEPLOY_FILE}`);

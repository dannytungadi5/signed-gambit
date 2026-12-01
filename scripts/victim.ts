/**
 * victim.ts - create the throwaway "victim" account used by the Q-Day simulation.
 * It has a registered ML-DSA-87 key, so the chain refuses anything it signs
 * with the classical key alone. Its mnemonic is public on purpose: it is a
 * testnet account holding almost nothing, so anyone can try to forge with it.
 */
import { writeFileSync } from "node:fs";
import { StargateClient } from "@cosmjs/stargate";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { EthNativeSigner, buildRegisterPqcKeyMsg, deriveUnifiedAccount, signProofOfPossession } from "@qorechain/sdk";

const REST = "https://api-testnet.qore.host";
const RPC = "https://rpc-testnet.qore.host";
const CHAIN = "qorechain-diana";

async function seq(addr: string) {
  const r = await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${addr}`);
  if (!r.ok) throw new Error(`acct ${addr}: ${r.status}`);
  const b = (await r.json()) as any;
  const a = b.account?.base_account ?? b.account ?? {};
  return { accountNumber: BigInt(a.account_number ?? "0"), sequence: BigInt(a.sequence ?? "0") };
}

async function send(acc: any, mode: "hybrid" | "classical", messages: any[], fee = { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" }) {
  const { accountNumber, sequence } = await seq(acc.cosmos);
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: REST });
  const t = await StargateClient.connect(RPC);
  try {
    return (await signer.signAndBroadcast(t, { chainId: CHAIN, accountNumber, sequence, fee, messages })).transactionHash;
  } finally {
    t.disconnect();
  }
}

const funder = await deriveUnifiedAccount(process.env.QORE_MNEMONIC!.trim(), 0);
const mnemonic = generateMnemonic(wordlist, 256);
const victim = await deriveUnifiedAccount(mnemonic, 0);
console.log("victim:", victim.cosmos, victim.evm);

console.log("fund:", await send(funder, "hybrid", [{
  typeUrl: "/cosmos.bank.v1beta1.MsgSend",
  value: { fromAddress: funder.cosmos, toAddress: victim.cosmos, amount: [{ denom: "uqor", amount: "1000000" }] },
}], { amount: [{ denom: "uqor", amount: "60000" }], gas: "400000" }));

await new Promise((r) => setTimeout(r, 7000));
const pop = signProofOfPossession({ chainId: CHAIN, account: victim.cosmos, keypair: victim.pqc });
const msg = buildRegisterPqcKeyMsg(victim.cosmos, { pqcKeypair: victim.pqc, proofOfPossession: pop });
console.log("register:", await send(victim, "classical", [msg]));

writeFileSync("games/victim.json", JSON.stringify({ address: victim.cosmos, evm: victim.evm, mnemonic, note: "public throwaway testnet key for the Q-Day simulation" }, null, 2));
console.log("saved games/victim.json");

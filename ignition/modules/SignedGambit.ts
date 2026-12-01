import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

/** Deploys SignedGambit. The deployer needs a registered ML-DSA-87 key and a live EVM window (pnpm window open). */
export default buildModule("SignedGambitModule", (m) => {
  const gambit = m.contract("SignedGambit");
  return { gambit };
});

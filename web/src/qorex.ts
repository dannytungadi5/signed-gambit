import { discoverQorexEip1193, getQorexNative } from "@qorechain/qorex-types";
import type { Hex } from "viem";

// Read-only QoreX connection: account discovery only. Nothing here signs or sends.
export const qorex: { evm: Hex | null; native: string | null } = { evm: null, native: null };

export async function connectQorex(): Promise<string> {
  const detail: any = await discoverQorexEip1193({ timeoutMs: 800 });
  const native: any = getQorexNative();
  if (!detail && !native) throw new Error("QoreX wallet not detected in this browser. Install QoreX and reload, or keep playing as a guest.");
  if (detail) {
    const provider = detail.provider ?? detail;
    const accts: string[] = await provider.request({ method: "eth_requestAccounts" });
    qorex.evm = (accts[0] as Hex) ?? null;
  }
  if (native) {
    try {
      await native.enable("qorechain-diana");
      const key = await native.getKey("qorechain-diana");
      qorex.native = key?.bech32Address ?? key?.address ?? null;
    } catch { /* native lane optional */ }
  }
  if (!qorex.evm && !qorex.native) throw new Error("QoreX returned no account.");
  return qorex.native ?? qorex.evm!;
}

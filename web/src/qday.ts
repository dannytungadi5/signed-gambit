import { CHAIN_ID, explorerTx, REST, RPC, short } from "./core";

type Victim = { address: string; mnemonic: string };

export async function qdayView(root: HTMLElement) {
  root.innerHTML = `<div class="card"><h2>Q-Day simulation</h2>
    <p>Imagine a quantum computer has just recovered the <b>classical (secp256k1) private key</b> of a player. On most chains that is game over: the attacker signs anything as the player, including a forged result.</p>
    <p>Below is a real account on QoreChain testnet with a registered ML-DSA-87 key. Its classical key is <b>public on purpose</b> (see <a href="./games/victim.json" target="_blank">victim.json</a>), so you are in the attacker's seat. Forge a move signed with the classical key alone and broadcast it to the live chain.</p>
    <p class="mono">victim: <span id="vaddr">loading…</span></p>
    <div style="display:flex;gap:10px;flex-wrap:wrap">
      <button id="forge" class="danger">Forge a move (classical key only)</button>
      <button id="legit" class="sec">Sign properly (hybrid)</button>
    </div>
    <p class="mut" style="margin-bottom:0">Each press is a real broadcast to testnet from your browser. The forged memo claims a fake sealed head.</p></div>
    <div id="log" style="margin-top:14px"></div>`;
  const log = root.querySelector<HTMLElement>("#log")!;
  const forge = root.querySelector<HTMLButtonElement>("#forge")!;
  const legit = root.querySelector<HTMLButtonElement>("#legit")!;
  const victim: Victim = await (await fetch(new URL("./games/victim.json", location.href))).json();
  root.querySelector("#vaddr")!.textContent = victim.address;

  let sdk: typeof import("@qorechain/sdk"), stargate: typeof import("@cosmjs/stargate"), acc: any;
  async function init() {
    if (acc) return;
    [sdk, stargate] = await Promise.all([import("@qorechain/sdk"), import("@cosmjs/stargate")]);
    acc = await sdk.deriveUnifiedAccount(victim.mnemonic, 0);
  }
  const card = (html: string) => log.insertAdjacentHTML("afterbegin", `<div class="card" style="margin-bottom:12px">${html}</div>`);

  async function attempt(mode: "classical" | "hybrid") {
    forge.disabled = legit.disabled = true;
    try {
      await init();
      const fakeHead = "0x" + "ab".repeat(32);
      const memo = mode === "classical" ? `FORGED SG1:0xdeadbeef:${fakeHead}` : `legit SG1 test ${Date.now()}`;
      const a = await (await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${acc.cosmos}`)).json();
      const b = a.account?.base_account ?? a.account;
      const signer = new sdk.EthNativeSigner(acc, { signMode: mode, rest: REST });
      const t = await stargate.StargateClient.connect(RPC);
      let res: any, err: any;
      try {
        res = await signer.signAndBroadcast(t, {
          chainId: CHAIN_ID, accountNumber: BigInt(b.account_number), sequence: BigInt(b.sequence),
          fee: { amount: [{ denom: "uqor", amount: "60000" }], gas: "400000" }, memo,
          messages: [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: acc.cosmos, toAddress: acc.cosmos, amount: [{ denom: "uqor", amount: "1" }] } }],
        });
      } catch (e) { err = e; } finally { t.disconnect(); }
      if (mode === "classical") {
        const msg = String(err?.message ?? (res && res.code ? res.rawLog ?? JSON.stringify(res) : "accepted?!"));
        const rejected = !!err || (res && res.code);
        card(`<h3 class="${rejected ? "ok" : "bad"}">${rejected ? "✔ Rejected by the chain" : "✘ Accepted (unexpected)"}</h3>
          <p>Forged transaction, signed with the stolen classical key only.</p><pre>${msg.replace(/</g, "&lt;")}</pre>
          <p class="mut">No quantum computer can fix this: the chain also demands the ML-DSA-87 signature, which the attacker does not have.</p>`);
      } else {
        const h = res?.transactionHash;
        card(err || !h ? `<h3 class="bad">✘ ${String(err?.message ?? "failed")}</h3>` : `<h3 class="ok">✔ Accepted</h3><p>Same account, hybrid-signed: <a target="_blank" href="${explorerTx(h)}">${short(h, 8)}</a> code ${res.code} <span class="mut">(explorer: pick Testnet in its toggle)</span></p>`);
      }
    } catch (e: any) {
      card(`<h3 class="bad">Error</h3><pre>${String(e?.message ?? e).replace(/</g, "&lt;")}</pre>`);
    } finally { forge.disabled = legit.disabled = false; }
  }
  forge.onclick = () => attempt("classical");
  legit.onclick = () => attempt("hybrid");
}

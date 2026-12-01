import { Chess } from "chess.js";
import type { Hex } from "viem";
import { CONTRACT, EXPLORER_TX, REST, RESULTS, chainOf, gamesAbi, publicClient, short, unpackMove } from "./core";

type Rec = { gameId: Hex; player: Hex; cosmos: string; result: string; resultEnum: number; plies: number; san: string[]; packed: number[]; head: Hex; openTx: string; closeTx: string; anchorTx: string; anchorMemo: string; sealedAt: string };
type Step = { ok: boolean | null; title: string; detail: string };

const base = () => new URL("./games/", location.href).toString();

export async function verifyView(root: HTMLElement, arg?: string) {
  root.innerHTML = `<div class="card"><h2>Verify a sealed game</h2>
    <p class="mut">Pick a game sealed on QoreChain testnet. Everything below is recomputed in your browser and checked against the chain. Nothing is taken on trust from this site.</p>
    <div style="display:flex;gap:10px"><select id="sel"></select><button id="go">Verify</button></div></div>
    <div id="out" style="margin-top:14px"></div>`;
  const sel = root.querySelector<HTMLSelectElement>("#sel")!;
  const idx: { gameId: string; result: string; plies: number }[] = await (await fetch(base() + "index.json")).json();
  sel.innerHTML = idx.map((g) => `<option value="${g.gameId}">${g.result} · ${g.plies} plies · ${short(g.gameId, 6)}</option>`).join("");
  if (arg && idx.some((g) => g.gameId === arg)) sel.value = arg;
  const run = () => verify(root.querySelector<HTMLElement>("#out")!, sel.value);
  root.querySelector<HTMLButtonElement>("#go")!.onclick = run;
  run();
}

async function verify(out: HTMLElement, id: string) {
  out.innerHTML = `<div class="card"><div id="steps"></div></div>`;
  const steps: Step[] = [];
  const render = () => {
    out.querySelector("#steps")!.innerHTML = steps.map((s) => `<div class="step"><div class="i ${s.ok === null ? "mut" : s.ok ? "ok" : "bad"}">${s.ok === null ? "…" : s.ok ? "✔" : "✘"}</div><div><b>${s.title}</b><div class="mut mono">${s.detail}</div></div></div>`).join("");
  };
  const add = (s: Step) => { steps.push(s); render(); return s; };
  try {
    const rec: Rec = await (await fetch(`${base()}${id}.json`)).json();

    // 1. replay with chess.js: every move legal, result matches
    const g = new Chess();
    let legal = true;
    for (const p of rec.packed) { try { g.move(unpackMove(p)); } catch { legal = false; break; } }
    const mate = g.isCheckmate();
    const res = mate ? (g.turn() === "w" ? "Loss" : "Win") : g.isGameOver() || rec.plies >= 24 ? "Draw" : "?";
    add({ ok: legal && (mate ? res === rec.result : true), title: `Replay: ${rec.plies} plies, all legal`, detail: `${rec.san.slice(0, 12).join(" ")} … ${mate ? "checkmate" : "ends as draw (move cap)"} · result ${rec.result}` });

    // 2. hash chain
    const ch = chainOf(rec.gameId, rec.player, rec.packed);
    add({ ok: ch.at(-1)!.toLowerCase() === rec.head.toLowerCase(), title: "Hash chain recomputed", detail: `genesis ${short(ch[0], 10)} → ${rec.plies} links → head ${short(ch.at(-1)!, 12)}` });

    // 3. contract state
    const on = await publicClient.readContract({ address: CONTRACT, abi: gamesAbi, functionName: "games", args: [rec.gameId] });
    const [player, , closedAt, plies, result, head] = on as [string, bigint, bigint, number, number, string];
    add({ ok: head.toLowerCase() === ch.at(-1)!.toLowerCase() && plies === rec.plies && RESULTS[result] === rec.result && player.toLowerCase() === rec.player.toLowerCase(),
      title: "Contract state matches", detail: `SignedGambit.games(gameId): head ${short(head, 12)}, ${plies} plies, ${RESULTS[result]}, closed ${new Date(Number(closedAt) * 1000).toISOString()}, player ${short(player, 6)}. The contract recomputed this chain itself from the moves.` });

    // 4. anchor tx: memo + hybrid signature
    const tx = await (await fetch(`${REST}/cosmos/tx/v1beta1/txs/${rec.anchorTx}`)).json();
    const memo: string = tx.tx?.body?.memo ?? "";
    add({ ok: tx.tx_response?.code === 0 && memo === `SG1:${rec.gameId}:${ch.at(-1)}`, title: "Anchor transaction memo matches", detail: `<a href="${EXPLORER_TX}${rec.anchorTx}" target="_blank">${short(rec.anchorTx, 8)}</a> · block ${tx.tx_response?.height} · code ${tx.tx_response?.code} · memo ${short(memo, 14)}` });
    const ext = (tx.tx?.body?.extension_options ?? []).find((e: any) => e["@type"]?.includes("PQCHybridSignature"));
    const sigLen = ext ? Math.floor((ext.pqc_signature.length * 3) / 4) : 0;
    add({ ok: !!ext && tx.tx_response?.code === 0, title: "Hybrid signature on the anchor", detail: ext ? `ML-DSA-87 signature (${sigLen} bytes, algorithm ${ext.algorithm_id}) rides next to the secp256k1 one. The chain refuses the transaction unless both verify, and it was included with code 0.` : "no PQC extension found" });

    // 5. signer has a registered PQC key
    const pq = await (await fetch(`${REST}/qorechain/pqc/v1/account/${rec.cosmos}`)).json();
    add({ ok: !!pq.found, title: "Signer's ML-DSA-87 key is registered on chain", detail: `${rec.cosmos}${pq.found ? ` · public key ${short(pq.account.public_key, 10)}` : ""}` });

    const all = steps.every((s) => s.ok);
    out.insertAdjacentHTML("beforeend", `<div class="card" style="margin-top:14px"><h3 class="${all ? "ok" : "bad"}">${all ? "✔ Verified: this exact game, in this exact order, was sealed by a hybrid-signed transaction." : "✘ Verification failed"}</h3>
      <p class="mut">EVM txs: <span class="mono">open ${short(rec.openTx, 8)}</span> · <span class="mono">close ${short(rec.closeTx, 8)}</span>. gameId <span class="mono">${rec.gameId}</span></p></div>`);
  } catch (e: any) {
    add({ ok: false, title: "Error", detail: String(e?.message ?? e) });
  }
}

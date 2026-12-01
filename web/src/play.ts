import { Chess, type Square } from "chess.js";
import { keccak256, toBytes, type Hex } from "viem";
import { connectQorex, qorex } from "./qorex";
import { PIECES, botMove, chainOf, packMove, short, CONTRACT } from "./core";

const PREVIEW_PLAYER = "0x0000000000000000000000000000000000000000" as Hex;

function toast(msg: string) {
  let t = document.getElementById("sg-toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "sg-toast";
    t.style.cssText = "position:fixed;bottom:22px;left:50%;transform:translateX(-50%);background:#D63A14;color:#fff;padding:8px 16px;border-radius:10px;font-weight:600;opacity:0;transition:opacity .2s;z-index:50;pointer-events:none";
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.style.opacity = "1";
  clearTimeout((t as any)._h);
  (t as any)._h = setTimeout(() => (t!.style.opacity = "0"), 2200);
}

window.addEventListener("hashchange", () => { const t = document.getElementById("sg-toast"); if (t) { clearTimeout((t as any)._h); t.remove(); } });

export function playView(root: HTMLElement) {
  const chess = new Chess();
  let sel: Square | null = null;
  let last: [string, string] | null = null;
  const packed: number[] = [];
  let gameId = keccak256(toBytes(`preview:${Date.now()}:${Math.random()}`)) as Hex;
  let busy = false;
  const player = () => (qorex.evm ?? PREVIEW_PLAYER) as Hex;

  root.innerHTML = `
  <div class="row">
    <div>
      <div class="card"><div id="board" class="board"></div><p id="status" class="mut" style="margin:10px 0 0"></p>
        <p style="margin:8px 0 0"><button id="new" class="sec">New game</button></p></div>
    </div>
    <div style="flex:1;min-width:280px">
      <div class="card" style="margin-bottom:14px"><h3>QoreX wallet</h3>
        <p class="mut" style="margin-top:0">Connect QoreX to play as your own account. Read-only: the site only reads your address and never asks QoreX to sign.</p>
        <p style="margin:0"><button id="qx" class="sec">Connect QoreX</button></p><p id="qxs" class="mono" style="margin:10px 0 0"></p></div>
      <div class="card"><h3>Hash chain, move by move</h3>
        <p class="mut" style="margin-top:0">Every ply extends <code>keccak256(prev ‖ move ‖ ply)</code>. Seal the final head on QoreChain and any edit to any move changes it.</p>
        <div id="chain" class="chain"></div></div>
      <div class="card" style="margin-top:14px"><h3>Seal it on QoreChain</h3>
        <div id="seal" class="mut">Finish the game to get its record.</div></div>
    </div>
  </div>`;
  const $ = (id: string) => root.querySelector<HTMLElement>("#" + id)!;

  function draw() {
    const b = $("board");
    b.innerHTML = "";
    const targets = sel ? chess.moves({ square: sel, verbose: true }).map((m) => m.to) : [];
    for (let r = 7; r >= 0; r--) for (let f = 0; f < 8; f++) {
      const name = (String.fromCharCode(97 + f) + (r + 1)) as Square;
      const p = chess.get(name);
      const d = document.createElement("div");
      d.className = `sq ${(f + r) % 2 === 0 ? "d" : "l"}${sel === name ? " sel" : ""}${last && (last[0] === name || last[1] === name) ? " last" : ""}${targets.includes(name) ? " hint" : ""}`;
      if (p) d.innerHTML = `<span class="${p.color}">${PIECES[p.color + p.type]}</span>`;
      d.onclick = () => click(name);
      if (p && p.color === "w" && !busy && !chess.isGameOver()) {
        d.draggable = true;
        d.ondragstart = (e) => { sel = name; e.dataTransfer?.setData("text/plain", name); if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"; };
      }
      d.ondragover = (e) => { if (sel) e.preventDefault(); };
      d.ondrop = (e) => { e.preventDefault(); const from = e.dataTransfer?.getData("text/plain") as Square; if (from) { sel = from; click(name); } };
      b.appendChild(d);
    }
    const ch = chainOf(gameId, player(), packed);
    $("chain").innerHTML = `<div class="mut">genesis ${short(ch[0], 10)}</div>` + chess.history().map((s, i) => `<div>${i + 1}. ${s} → ${short(ch[i + 1], 10)}</div>`).join("");
    $("chain").scrollTop = 1e6;
    const st = $("status");
    if (chess.isCheckmate()) st.textContent = chess.turn() === "w" ? "Checkmate. The bot wins." : "Checkmate. You win.";
    else if (chess.isGameOver()) st.textContent = "Draw.";
    else st.textContent = busy ? "Bot is thinking…" : chess.inCheck() ? "Check! Your move (white)." : "Your move (white).";
    if (chess.isGameOver()) showSeal();
  }

  function play(m: { from: string; to: string; promotion?: string }) {
    const mv = chess.move(m);
    packed.push(packMove(mv));
    last = [mv.from, mv.to];
  }
  function click(name: Square) {
    if (busy || chess.isGameOver() || chess.turn() !== "w") return;
    const p = chess.get(name);
    if (sel && sel !== name) {
      const legal = chess.moves({ square: sel, verbose: true }).find((m) => m.to === name);
      if (legal) {
        play({ from: sel, to: name, promotion: legal.promotion ? "q" : undefined });
        sel = null;
        busy = !chess.isGameOver();
        draw();
        if (busy) setTimeout(() => { play(botMove(chess, 2)); busy = false; draw(); }, 250);
        return;
      }
      if (!p || p.color !== "w") {
        toast("Illegal move");
        return;
      }
    }
    sel = p && p.color === "w" ? name : null;
    draw();
  }

  function showSeal() {
    const result = chess.isCheckmate() ? (chess.turn() === "w" ? "Loss" : "Win") : "Draw";
    const head = chainOf(gameId, player(), packed).at(-1)!;
    $("seal").innerHTML = `
      <p>Result: <b>${result}</b> in ${packed.length} plies. Preview head <code>${short(head, 12)}</code>.</p>
      <p>Sealing sends <code>openGame</code> + <code>closeGame</code> to <code>${short(CONTRACT, 6)}</code> from your account, then a <b>hybrid-signed</b> (secp256k1 + ML-DSA-87) anchor transaction with memo <code>SG1:&lt;gameId&gt;:&lt;head&gt;</code>. Signing needs your key, so the repo's <code>pnpm seal</code> does it from your machine. Meanwhile, see three games already sealed and anchored on testnet:</p>
      <p><a href="#/verify">Open the Verify page</a></p>`;
  }

  $("qx").onclick = async () => {
    const s = $("qxs"); s.textContent = "connecting…";
    try { const a = await connectQorex(); s.textContent = `connected: ${a}`; s.className = "mono ok"; $("qx").textContent = "Connected"; draw(); }
    catch (e: any) { s.textContent = String(e?.message ?? e); s.className = "mono bad"; }
  };
  if (qorex.evm || qorex.native) { $("qxs").textContent = `connected: ${qorex.native ?? qorex.evm}`; $("qxs").className = "mono ok"; $("qx").textContent = "Connected"; }
  $("new").onclick = () => { playView(root); };
  draw();
}

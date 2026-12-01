import { Chess } from "chess.js";
import QRCode from "qrcode";
import { bytesToHex, hexToBytes, type Hex } from "viem";
import { CONTRACT, PIECES, REST, RESULTS, chainOf, explorerTx, gameClosedEvent, gamesAbi, publicClient, short, unpackMove } from "./core";

export type Rec = {
  gameId: Hex; player: Hex; cosmos?: string; result: string; resultEnum: number; plies: number;
  san: string[]; packed: number[]; head: Hex; openTx?: string; closeTx?: string;
  anchorTx?: string; sealedAt?: string; closedAt?: number; source: "static" | "chain";
};
type Step = { ok: boolean | null; title: string; detail: string };

const base = () => new URL("./games/", location.href).toString();
const hall = new Map<string, Rec>();

function bech32qor(evm: string): string {
  const C = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  const poly = (vs: number[]) => { let c = 1; for (const v of vs) { const t = c >> 25; c = ((c & 0x1ffffff) << 5) ^ v; [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((g, i) => { if ((t >> i) & 1) c ^= g; }); } return c; };
  const hrp = "qor";
  const he = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
  const w: number[] = []; let acc = 0, bits = 0;
  for (const b of hexToBytes(evm as Hex)) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; w.push((acc >> bits) & 31); } }
  if (bits) w.push((acc << (5 - bits)) & 31);
  const pm = poly(he.concat(w, [0, 0, 0, 0, 0, 0])) ^ 1;
  return hrp + "1" + w.concat(Array.from({ length: 6 }, (_, i) => (pm >> (5 * (5 - i))) & 31)).map((x) => C[x]).join("");
}

function replay(packed: number[]): { chess: Chess; san: string[]; badPly: number | null } {
  const c = new Chess();
  const san: string[] = [];
  for (let i = 0; i < packed.length; i++) {
    try { san.push(c.move(unpackMove(packed[i])).san); }
    catch { return { chess: c, san, badPly: i + 1 }; }
  }
  return { chess: c, san, badPly: null };
}

const DEPLOY_BLOCK = 0xa95515n;
async function loadHall(): Promise<void> {
  // eth_getLogs ranges are capped at 10k blocks: walk from the deploy block.
  const latest = await publicClient.getBlockNumber();
  const logs = [];
  for (let from = DEPLOY_BLOCK; from <= latest; from += 10000n) {
    const to = from + 9999n > latest ? latest : from + 9999n;
    logs.push(...await publicClient.getLogs({ address: CONTRACT, event: gameClosedEvent, fromBlock: from, toBlock: to }));
  }
  for (const l of logs) {
    const a = l.args as any;
    const id = a.gameId as string;
    if (hall.has(id)) continue;
    const packed = (a.moves as bigint[]).map(Number);
    const g = replay(packed);
    const [player, , closedAt] = await publicClient.readContract({ address: CONTRACT, abi: gamesAbi, functionName: "games", args: [id as Hex] }) as [string, bigint, bigint, number, number, string];
    hall.set(id, {
      gameId: id as Hex, player: a.player, cosmos: bech32qor(a.player), result: RESULTS[a.result], resultEnum: a.result,
      plies: a.plies, san: g.san, packed, head: a.head, closedAt: Number(closedAt), source: "chain",
    });
  }
}

async function loadRecord(id: string): Promise<Rec> {
  try {
    const r: any = await (await fetch(`${base()}${id}.json`)).json();
    return { ...r, source: "static" };
  } catch {
    const h = hall.get(id);
    if (!h) throw new Error("game not found on this contract");
    return h;
  }
}

// ---------- verification steps ----------

async function buildSteps(rec: Rec, packed: number[], headNote?: string): Promise<Step[]> {
  const steps: Step[] = [];
  const rp = replay(packed);
  const over = rp.chess.isGameOver();
  const resOK = rp.badPly === null && (over ? (rp.chess.isCheckmate() ? (rp.chess.turn() === "w" ? "Loss" : "Win") : "Draw") === rec.result : rec.result === "Draw");
  steps.push({ ok: rp.badPly === null && resOK, title: `Replay: ${packed.length} plies${rp.badPly ? "" : ", all legal"}`, detail: rp.badPly ? `illegal move at ply ${rp.badPly} (${rp.san.join(" ")} ✘)` : `${rp.san.slice(0, 12).join(" ")} … ${rp.chess.isCheckmate() ? "checkmate" : over ? "draw" : "ends (move cap)"} · result ${rec.result}` });
  const ch = chainOf(rec.gameId, rec.player, packed);
  const head = ch.at(-1)!;
  steps.push({ ok: head.toLowerCase() === rec.head.toLowerCase(), title: "Hash chain recomputed", detail: `genesis ${short(ch[0], 10)} → ${packed.length} links → head ${short(head, 12)}${head.toLowerCase() === rec.head.toLowerCase() ? "" : ` ✘ sealed head is ${short(rec.head, 12)}${headNote ?? ""}`}` });
  try {
    const on = await publicClient.readContract({ address: CONTRACT, abi: gamesAbi, functionName: "games", args: [rec.gameId] }) as [string, bigint, bigint, number, number, string];
    steps.push({ ok: on[5].toLowerCase() === head.toLowerCase() && on[3] === packed.length && RESULTS[on[4]] === rec.result, title: "Contract state matches", detail: on[5].toLowerCase() === head.toLowerCase() ? `SignedGambit.games(gameId): head ${short(on[5], 12)}, ${on[3]} plies, ${RESULTS[on[4]]}, player ${short(on[0], 6)}` : `on-chain head ${short(on[5], 12)} ≠ this chain's ${short(head, 12)} ✘` });
  } catch (e: any) { steps.push({ ok: false, title: "Contract read failed", detail: String(e?.shortMessage ?? e?.message ?? e) }); }
  if (rec.anchorTx) {
    try {
      const tx = await (await fetch(`${REST}/cosmos/tx/v1beta1/txs/${rec.anchorTx}`)).json();
      const memo: string = tx.tx?.body?.memo ?? "";
      steps.push({ ok: tx.tx_response?.code === 0 && memo === `SG1:${rec.gameId}:${head}`, title: "Anchor transaction memo matches", detail: `<a href="${explorerTx(rec.anchorTx)}" target="_blank">${short(rec.anchorTx, 8)}</a> · block ${tx.tx_response?.height} (${String(tx.tx_response?.timestamp ?? "").slice(0, 19).replace("T", " ")} UTC) · code ${tx.tx_response?.code} · memo ${short(memo, 14)}${memo === `SG1:${rec.gameId}:${head}` ? "" : " ✘ memo carries a different head"}` });
      const ext = (tx.tx?.body?.extension_options ?? []).find((e: any) => e["@type"]?.includes("PQCHybridSignature"));
      steps.push({ ok: !!ext && tx.tx_response?.code === 0, title: "Hybrid signature on the anchor", detail: ext ? `ML-DSA-87 signature (${Math.floor((ext.pqc_signature.length * 3) / 4)} bytes, algorithm ${ext.algorithm_id}) rides next to the secp256k1 one. The chain refuses the transaction unless both verify, and it was included with code 0.` : "no PQC extension found ✘" });
    } catch (e: any) { steps.push({ ok: false, title: "Anchor fetch failed", detail: String(e?.message ?? e) }); }
  } else {
    steps.push({ ok: null, title: "Anchor transaction", detail: "not linked from this view (game read from contract events); the contract state above is the on-chain source of truth here" });
  }
  if (rec.cosmos) {
    try {
      const pq = await (await fetch(`${REST}/qorechain/pqc/v1/account/${rec.cosmos}`)).json();
      steps.push({ ok: !!pq.found, title: "Signer's ML-DSA-87 key is registered on chain", detail: `${rec.cosmos}${pq.found ? ` · public key ${short(pq.account.public_key, 10)}` : " · none ✘"}` });
    } catch { steps.push({ ok: null, title: "PQC key status unknown", detail: "endpoint unreachable" }); }
  }
  return steps;
}

// ---------- proof card ----------

async function proofCard(rec: Rec): Promise<void> {
  const W = 1200, H = 630;
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const x = cv.getContext("2d")!;
  x.fillStyle = "#0D2F26"; x.fillRect(0, 0, W, H);
  x.strokeStyle = "#1c4a3c"; x.lineWidth = 2; x.strokeRect(8, 8, W - 16, H - 16);
  x.fillStyle = "#E8F1EA"; x.font = "700 40px system-ui, sans-serif";
  x.fillText("♞ Signed Gambit", 40, 70);
  x.font = "500 20px system-ui"; x.fillStyle = "#FF6B2C";
  x.fillText("Sealed game · verified on QoreChain testnet", 40, 100);
  // board
  const g = replay(rec.packed).chess;
  const B = 360, S = B / 8, bx = 40, by = 130;
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    x.fillStyle = (f + r) % 2 === 0 ? "#3C8A70" : "#DCEBE0";
    x.fillRect(bx + f * S, by + r * S, S, S);
    const sq = String.fromCharCode(97 + f) + (8 - r);
    const p = g.get(sq as any);
    if (p) {
      x.font = `${S - 8}px serif`;
      x.textAlign = "center"; x.textBaseline = "middle";
      const glyph = PIECES[p.color + p.type];
      x.strokeStyle = "#000"; x.lineWidth = 3;
      x.strokeText(glyph, bx + f * S + S / 2, by + r * S + S / 2 + 2);
      x.fillStyle = p.color === "w" ? "#fff" : "#111";
      x.fillText(glyph, bx + f * S + S / 2, by + r * S + S / 2 + 2);
    }
  }
  x.textAlign = "left"; x.textBaseline = "alphabetic";
  // right column
  const rx = 440;
  x.fillStyle = rec.result === "Win" ? "#6FE3A5" : rec.result === "Loss" ? "#FF6B2C" : "#E8F1EA";
  x.font = "700 54px system-ui"; x.fillText(rec.result, rx, 190);
  x.fillStyle = "#E8F1EA"; x.font = "500 22px system-ui";
  const when = rec.sealedAt ? new Date(rec.sealedAt) : new Date((rec.closedAt ?? 0) * 1000);
  x.fillText(`${rec.plies} plies · sealed ${when.toISOString().replace("T", " ").slice(0, 16)} UTC`, rx, 225);
  x.font = "16px ui-monospace, monospace"; x.fillStyle = "#8FB0A2";
  x.fillText(`head     ${short(rec.head, 10)}`, rx, 280);
  x.fillText(`gameId   ${short(rec.gameId, 10)}`, rx, 305);
  x.fillText(`contract ${short(CONTRACT, 8)}`, rx, 330);
  x.fillText(`player   ${short(rec.player, 8)}`, rx, 355);
  // QR
  const url = `${location.origin}${location.pathname}#/verify/${rec.gameId}`;
  const qc = document.createElement("canvas");
  await QRCode.toCanvas(qc, url, { width: 190, margin: 1, color: { dark: "#06150F", light: "#E8F1EA" } });
  x.drawImage(qc, 960, 150);
  x.font = "14px system-ui"; x.fillStyle = "#8FB0A2"; x.fillText("scan to verify", 995, 365);
  x.font = "500 20px system-ui"; x.fillStyle = "#8FB0A2";
  x.fillText("Hybrid-signed on QoreChain testnet · ML-DSA-87 (FIPS 204)", 40, 580);
  x.fillStyle = "#FF6B2C"; x.font = "15px ui-monospace, monospace"; x.fillText(`${location.host}${location.pathname}#/verify/${short(rec.gameId, 8)}`, 40, 608);
  cv.toBlob((b) => {
    if (!b) return;
    const url2 = URL.createObjectURL(b);
    const a = document.createElement("a");
    a.href = url2;
    a.download = `signed-gambit-${rec.gameId.slice(0, 10)}.png`;
    a.click();
    const pv = document.getElementById("cardpreview");
    if (pv) pv.innerHTML = `<p class="mut">Proof card (also downloaded as PNG):</p><img src="${url2}" style="max-width:100%;border:1px solid var(--line);border-radius:10px" alt="proof card">`;
  }, "image/png");
}

// ---------- view ----------

export async function verifyView(root: HTMLElement, arg?: string) {
  root.innerHTML = `<div class="card"><h2>Verify a sealed game</h2>
    <p class="mut">Pick a game sealed on QoreChain testnet. Everything below is recomputed in your browser and checked against the chain. Nothing is taken on trust from this site.</p>
    <div style="display:flex;gap:10px"><select id="sel"></select><button id="go">Verify</button></div></div>
    <div class="card" style="margin-top:14px"><h3>Hall of Sealed Games</h3><div id="hall" class="mut">reading contract events…</div></div>
    <div id="out" style="margin-top:14px"></div>`;
  const sel = root.querySelector<HTMLSelectElement>("#sel")!;
  const out = root.querySelector<HTMLElement>("#out")!;
  const hallBox = root.querySelector<HTMLElement>("#hall")!;
  const idx: { gameId: string; result: string; plies: number }[] = await (await fetch(base() + "index.json")).json();
  try { await loadHall(); } catch (e: any) { hallBox.textContent = `event read failed: ${e?.shortMessage ?? e?.message ?? e}`; }
  const opts = new Map<string, string>();
  idx.forEach((g) => opts.set(g.gameId, `${g.result} · ${g.plies} plies · ${short(g.gameId, 6)}`));
  hall.forEach((h, id) => { if (!opts.has(id)) opts.set(id, `${h.result} · ${h.plies} plies · ${short(id, 6)} (from chain)`); });
  sel.innerHTML = [...opts].map(([id, label]) => `<option value="${id}">${label}</option>`).join("");
  if (arg && opts.has(arg)) sel.value = arg;
  if (hall.size) {
    const total = await publicClient.readContract({ address: CONTRACT, abi: gamesAbi, functionName: "totalClosed" }).catch(() => null);
    hallBox.innerHTML = `<p class="mut" style="margin-top:0">${total ?? hall.size} game(s) closed on <code>${short(CONTRACT, 6)}</code>, read live from contract events:</p>` +
      [...hall.values()].sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0)).map((h) => `<div class="step"><div style="flex:1"><span class="pill">${h.result}</span> ${h.plies} plies · ${new Date((h.closedAt ?? 0) * 1000).toISOString().slice(0, 19).replace("T", " ") + " UTC"} · <span class="mono">${short(h.gameId, 6)}</span></div><button class="sec" data-v="${h.gameId}">Verify</button></div>`).join("");
    hallBox.querySelectorAll("button[data-v]").forEach((b) => (b as HTMLButtonElement).onclick = () => { sel.value = (b as HTMLElement).dataset.v!; run(); });
  } else if (!hallBox.textContent!.includes("failed")) hallBox.textContent = "no closed games on the contract yet";
  const run = () => runVerify(out, sel.value);
  root.querySelector<HTMLButtonElement>("#go")!.onclick = run;
  sel.onchange = run;
  if (sel.value) run();
}

async function runVerify(out: HTMLElement, id: string) {
  out.innerHTML = `<div class="card mut">verifying…</div>`;
  let rec: Rec;
  try { rec = await loadRecord(id); } catch (e: any) { out.innerHTML = `<div class="card bad">${e?.message ?? e}</div>`; return; }
  let tamper: { packed: number[]; note: string } | null = null;
  const render = async () => {
    const packed = tamper ? tamper.packed : rec.packed;
    const steps = await buildSteps(rec, packed, tamper ? " (tampered)" : undefined);
    const all = steps.every((s) => s.ok !== false);
    out.innerHTML = `
    ${tamper ? `<div class="card" style="border-color:var(--bad)"><h3 class="bad">Tampered view — local simulation, nothing was sent to any chain</h3><p class="mut">${tamper.note}</p></div>` : ""}
    <div class="card"><div id="steps">${steps.map((s) => `<div class="step"><div class="i ${s.ok === null ? "mut" : s.ok ? "ok" : "bad"}">${s.ok === null ? "–" : s.ok ? "✔" : "✘"}</div><div><b>${s.title}</b><div class="mut det">${s.detail}</div></div></div>`).join("")}</div></div>
    <div class="card" style="margin-top:14px"><h3 class="${all ? "ok" : "bad"}">${all ? (tamper ? "…wait, it still verifies? (bug — report it)" : "✔ Verified: this exact game, in this exact order, was sealed by a hybrid-signed transaction.") : tamper ? "✘ The edit broke the proof — exactly as designed" : "✘ Verification failed"}</h3>
      <p class="mut det">gameId ${rec.gameId}</p>
      <p>${tamper ? `<button id="reset">Reset to the sealed game</button>` : `<button id="tamper" class="danger">Tamper with this game</button>`} <button id="card" class="sec"${tamper ? " disabled title=\"Not available for a tampered view\"" : ""}>Download proof card</button></p></div>
    <div id="tamperui"></div><div id="cardpreview" style="margin-top:14px"></div>`;
    out.querySelector<HTMLButtonElement>("#card")!.onclick = () => proofCard(rec);
    const reset = out.querySelector<HTMLButtonElement>("#reset");
    if (reset) reset.onclick = () => { tamper = null; render(); };
    const tb = out.querySelector<HTMLButtonElement>("#tamper");
    if (tb) tb.onclick = () => tamperUI();
  };

  const tamperUI = () => {
    const box = out.querySelector<HTMLElement>("#tamperui")!;
    box.innerHTML = `<div class="card" style="margin-top:14px"><h3>Tamper Test</h3>
      <p class="mut">Local simulation — try breaking the proof yourself. Pick a ply, swap it for another legal move, or delete it. Nothing is sent anywhere.</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap"><select id="ply" style="max-width:220px"></select><select id="alt" style="max-width:260px"></select><button id="apply" class="danger">Apply tamper</button></div></div>`;
    const ply = box.querySelector<HTMLSelectElement>("#ply")!;
    const alt = box.querySelector<HTMLSelectElement>("#alt")!;
    ply.innerHTML = rec.packed.map((_, i) => `<option value="${i}">ply ${i + 1}: ${rec.san[i] ?? "?"}</option>`).join("");
    const fillAlts = () => {
      const i = +ply.value;
      const g = replay(rec.packed.slice(0, i)).chess;
      const orig = JSON.stringify(unpackMove(rec.packed[i]));
      const alts = g.moves({ verbose: true }).filter((m) => JSON.stringify({ from: m.from, to: m.to, promotion: m.promotion }) !== orig);
      for (let k = alts.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [alts[k], alts[j]] = [alts[j], alts[k]]; }
      alt.innerHTML = alts.slice(0, 3).map((m, j) => `<option value="${j}">${m.san}</option>`).join("") + `<option value="del">delete this move</option>`;
      (alt as any)._alts = alts;
    };
    ply.onchange = fillAlts; fillAlts();
    box.querySelector<HTMLButtonElement>("#apply")!.onclick = () => {
      const i = +ply.value;
      const edited = [...rec.packed];
      let note: string;
      if (alt.value === "del") { edited.splice(i, 1); note = `deleted ply ${i + 1} (${rec.san[i]})`; }
      else {
        const m = (alt as any)._alts[+alt.value];
        const sq = (s: string) => s.charCodeAt(0) - 97 + 8 * (s.charCodeAt(1) - 49);
        const PR: Record<string, number> = { n: 1, b: 2, r: 3, q: 4 };
        edited[i] = sq(m.from) | (sq(m.to) << 6) | ((PR[m.promotion ?? ""] ?? 0) << 12);
        note = `ply ${i + 1}: ${rec.san[i]} → ${m.san}`;
      }
      const orig = chainOf(rec.gameId, rec.player, rec.packed);
      const edit = chainOf(rec.gameId, rec.player, edited);
      let div = edit.findIndex((h, k) => h.toLowerCase() !== orig[k]?.toLowerCase());
      const divTxt = div === -1 ? "chain is a strict prefix of the original — head differs by length alone" : `chain diverges from ply ${div}`;
      tamper = { packed: edited, note: `${note}. ${divTxt}. Original head ${short(orig.at(-1)!, 12)} vs tampered head ${short(edit.at(-1)!, 12)}.` };
      render();
    };
  };
  await render();
}

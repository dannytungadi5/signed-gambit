import { Chess } from "chess.js";
import type { Hex } from "viem";
import { CONTRACT, PIECES, chainOf, short, unpackMove, packMove, publicClient, gamesAbi } from "./core";

const base = () => new URL("./games/", location.href).toString();
const WIN = "0x02a6cada48e4132efa013a68b2445f133dc6713aaba11727f4004485d55616cb";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const I = {
  pawn: `<svg class="ico" viewBox="0 0 54 54"><circle cx="27" cy="14" r="6"/><path d="M21 22h12M23 22c0 6-4 8-4 14h16c0-6-4-8-4-14M15 44h24M17 36l-2 8M37 36l2 8" /></svg>`,
  chain: `<svg class="ico" viewBox="0 0 54 54"><rect x="6" y="19" width="22" height="16" rx="8"/><rect x="26" y="19" width="22" height="16" rx="8" class="acc"/><path d="M20 27h14"/></svg>`,
  stamp: `<svg class="ico" viewBox="0 0 54 54"><path d="M22 8h10v12l6 6v6H16v-6l6-6z"/><path d="M12 40h30M16 46h22" class="acc"/></svg>`,
  key: `<svg class="ico" viewBox="0 0 54 54"><circle cx="17" cy="27" r="9"/><path d="M26 27h20M38 27v7M45 27v5"/><path d="M30 14l-5 8M24 36l6 6" class="acc"/></svg>`,
  shield: `<svg class="ico" viewBox="0 0 54 54"><path d="M27 7l16 6v12c0 11-7 18-16 22C18 43 11 36 11 25V13z"/><path d="M19 27l6 6 11-12" class="ok"/></svg>`,
  lens: `<svg class="ico" viewBox="0 0 54 54"><circle cx="23" cy="23" r="13"/><path d="M33 33l12 12" class="acc"/><path d="M17 20h12M17 26h8"/></svg>`,
};

function boardHTML(chess: Chess, last?: [string, string]): string {
  let h = "";
  for (let r = 7; r >= 0; r--) for (let f = 0; f < 8; f++) {
    const name = String.fromCharCode(97 + f) + (r + 1);
    const p = chess.get(name as never);
    const hl = last && (last[0] === name || last[1] === name) ? " last" : "";
    h += `<div class="sq ${(f + r) % 2 === 0 ? "d" : "l"}${hl}">${p ? `<span class="${p.color}">${PIECES[p.color + p.type]}</span>` : ""}</div>`;
  }
  return h;
}

async function loadWin(): Promise<{ gameId: Hex; player: Hex; packed: number[]; san: string[]; plies: number; result: string }> {
  return await (await fetch(`${base()}${WIN}.json`)).json();
}

export async function landingView(root: HTMLElement) {
  root.innerHTML = `
  <section class="hero">
    <div>
      <div class="eyebrow">Build Before Q-Day · Quantum Pass</div>
      <h1>Sign it. Seal it. <em>Try to steal it.</em></h1>
      <p class="lead">Every chess game is hash-chained move by move and sealed on QoreChain testnet by a <b>hybrid-signed</b> transaction (secp256k1 + ML-DSA-87). Other entries prove a signature. This one lets you try to break it, live.</p>
      <div class="cta"><a class="btn" href="#/play">Play the bot</a><a class="btn danger" href="#/verify">Try to break a game</a><a class="btn sec" href="#/qday">Q-Day sim</a></div>
    </div>
    <div class="hboard"><div id="hb" class="board"></div>
      <div class="scoresheet" id="ss"><div class="mut" style="margin-bottom:6px">sealed game · replayed from the contract</div><div id="lines"></div><div class="stamp" id="st1">SEALED</div><div class="stamp v" id="st2" style="right:122px">VERIFIED</div></div></div>
  </section>
  <div class="ticker"><div id="tk"></div></div>

  <section class="sec-l" id="watch" style="padding-top:56px">
    <div class="eyebrow">80-second demo</div><h2 style="margin-top:14px">Watch it seal, verify, break and refuse.</h2>
    <div style="position:relative;aspect-ratio:16/9;max-width:960px;border-radius:28px;overflow:hidden;background:#020d0a;margin-top:22px"><iframe src="https://www.youtube-nocookie.com/embed/ppp2peFRvFk" title="Signed Gambit demo" loading="lazy" style="position:absolute;inset:0;width:100%;height:100%;border:0" allow="accelerometer; encrypted-media; picture-in-picture" allowfullscreen></iframe></div>
    <p class="mut" style="margin-top:12px"><a href="https://youtu.be/ppp2peFRvFk" target="_blank" rel="noopener">Open on YouTube</a> (English voiceover and subtitles).</p>
  </section>

  <section class="sec-l" id="how">
    <div class="eyebrow">How it works</div><h2 style="margin-top:14px;max-width:760px">A scoresheet nobody can lose, and nobody can rewrite.</h2>
    <div class="rail">
      <div class="rs reveal"><span class="num">01</span>${I.pawn}<h3>Play</h3><p>You play white against a small minimax bot. chess.js checks every move, and each ply extends a chain: <code>keccak256(prev ‖ move ‖ ply)</code>.</p></div>
      <div class="rs reveal"><span class="num">02</span>${I.stamp}<h3>Seal</h3><p>The contract recomputes the chain on chain. A hybrid-signed anchor transaction carries <code>SG1:&lt;gameId&gt;:&lt;head&gt;</code> in its memo.</p></div>
      <div class="rs reveal"><span class="num">03</span>${I.shield}<h3>Verify</h3><p>Anyone replays the game in the browser and checks the chain, the contract, the memo and the ML-DSA-87 signature. Nothing is taken on trust.</p></div>
    </div>
  </section>

  <section class="band lil" id="tamper"><div class="sec-l">
    <div class="twocol">
      <div><div class="eyebrow">Tamper Test</div><h2 style="margin-top:14px">Change one move. Everything after it breaks.</h2>
        <p>The first 8 plies of a game really sealed on testnet. Tap a ply and its move is swapped for another legal one. Every hash after it is recomputed in your browser with the same keccak chain the contract uses.</p>
        <p style="font-size:14px">Local simulation, nothing is sent. The full version, with contract and anchor checks, is on the Verify page.</p>
        <p><a class="btn" href="#/verify/${WIN}" style="background:var(--ink);color:var(--fg)">Open the full Tamper Test</a></p></div>
      <div><div class="tchain" id="tc"></div><p id="tmsg" class="mono" style="margin-top:14px;color:#241a4d">tap a ply</p><button class="sec" id="treset" style="margin-top:4px;background:rgba(6,21,15,.12);color:var(--ink)">Reset</button></div>
    </div>
  </div></section>

  <section class="sec-l" id="qday">
    <div class="twocol">
      <div><div class="eyebrow">Q-Day simulation</div><h2 style="margin-top:14px">A quantum computer steals the classical key. Now what?</h2>
        <p>On most chains that is the end: the attacker signs any move as you. On QoreChain, an account with a registered ML-DSA-87 key must attach the hybrid signature. Classical alone is refused.</p>
        <p>The Q-Day page gives you a real testnet account whose classical key is public on purpose. Forge a move from your browser and broadcast it to the live chain.</p>
        <p class="cta" style="margin-top:8px"><a class="btn" href="#/qday">Run it live</a> <button class="sec" id="replay">Replay the captured rejection</button></p></div>
      <div><svg class="lock ico" id="lock" viewBox="0 0 54 54"><rect x="12" y="24" width="30" height="22" rx="8"/><path d="M18 24v-6a9 9 0 0118 0v6"/><path d="M27 33v5" class="acc"/></svg>
        <div class="qerr" id="qerr"><span class="k">$ broadcast classical-only tx</span><br><span style="color:#6f8f82">press replay to show the real chain response</span></div></div>
    </div>
  </section>

  <section class="band dark" id="hall"><div class="sec-l">
    <div class="eyebrow">Hall of Sealed Games</div><h2 style="margin-top:14px">Read live from the contract.</h2>
    <p style="max-width:720px;color:#b9d0c5">Contract <code>${CONTRACT}</code> on qorechain-diana (EVM 9800). Every closed game, its result and ply count, one tap from a full verification. Each can be saved as a proof card with a QR to its Verify page.</p>
    <div class="grid3" id="hg"></div>
    <p style="margin-top:22px"><a class="btn sec" href="#/verify">Open the Hall</a></p>
  </div></section>

  <section class="band hot" id="honest" style="margin-top:0"><div class="sec-l">
    <div class="eyebrow">Honest scope</div><h2 style="margin-top:14px">What is, and is not, post-quantum here.</h2>
    <ul class="honest" style="margin:0;padding-left:20px;max-width:820px;font-size:17px">
      <li>EVM transactions are classically signed and admitted by a window opened with a hybrid-signed message. Per-move hybrid signing does not exist on the EVM lane. The hybrid signature protects the <b>anchor</b>, not every move.</li>
      <li>Sealing runs from the repo CLI (<code>pnpm seal</code>), not the browser. The Play page shows a preview chain.</li>
      <li>The bot is a depth-2 material-only minimax. The 24-ply Draw example is a bot game cut at a move cap.</li>
      <li>Testnet only. The Q-Day account holds almost nothing and its key is public.</li>
    </ul>
    <div class="cta"><a class="btn" href="#/play">Play</a><a class="btn" href="#/verify" style="background:var(--lil);color:var(--ink)">Verify</a><a class="btn sec" href="https://github.com/dannytungadi5/signed-gambit" target="_blank">Source (MIT)</a></div>
  </div></section>
  <section class="closer"><h2>Every move signed.<br><em>Every forgery declined.</em></h2><div class="cta" style="justify-content:center"><a class="btn" href="#/verify">Try to break a game</a></div></section>`;

  // reveal / icon draw on scroll
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: 0.25 });
  root.querySelectorAll(".reveal,.ico").forEach((el) => io.observe(el));

  const rec = await loadWin().catch(() => null);
  if (!rec) return;
  const N = 8;
  const ch = chainOf(rec.gameId, rec.player, rec.packed);

  const tk=root.querySelector<HTMLElement>("#tk")!; const tkh=ch.slice(0,20).map((h)=>`<span>${short(h,12)}</span>`).join(""); tk.innerHTML=tkh+tkh;
  // hero loop
  const hb = root.querySelector<HTMLElement>("#hb")!, lines = root.querySelector<HTMLElement>("#lines")!;
  const st1 = root.querySelector<HTMLElement>("#st1")!, st2 = root.querySelector<HTMLElement>("#st2")!;
  (async () => {
    while (root.isConnected && location.hash.replace("#", "") in { "": 1, "/": 1 }) {
      const g = new Chess(); hb.innerHTML = boardHTML(g); lines.innerHTML = "";
      st1.className = "stamp"; st2.className = "stamp v"; void st1.offsetWidth;
      for (let i = 0; i < N; i++) {
        await wait(750);
        if (!root.isConnected) return;
        const m = g.move(unpackMove(rec.packed[i]));
        hb.innerHTML = boardHTML(g, [m.from, m.to]);
        lines.insertAdjacentHTML("beforeend", `<div class="ln"><b>${i + 1}. ${m.san}</b><span>${short(ch[i + 1], 9)}</span></div>`);
      }
      await wait(500); st1.classList.add("hit"); hb.parentElement!.classList.add("shake");
      await wait(1000); hb.parentElement!.classList.remove("shake"); st2.classList.add("hit");
      await wait(3600);
    }
  })();

  // tamper demo
  const tc = root.querySelector<HTMLElement>("#tc")!, tmsg = root.querySelector<HTMLElement>("#tmsg")!;
  const paint = (edited?: number[], k?: number) => {
    const e = edited ? chainOf(rec.gameId, rec.player, edited) : ch;
    tc.innerHTML = Array.from({ length: N }, (_, i) => {
      const broken = edited && k !== undefined && i >= k;
      const san = edited && i === k ? `<s>${rec.san[i]}</s>` : rec.san[i];
      return `<div class="tl${broken ? " broken" : ""}${k === i ? " sel" : ""}" data-i="${i}" style="--d:${broken ? ((i - (k as number)) * 0.12).toFixed(2) : 0}s"><b>${i + 1}. ${san}</b><span>ply ${i + 1}</span><span class="h">${short(e[i + 1], 12)}</span></div>`;
    }).join("");
    tc.querySelectorAll<HTMLElement>(".tl").forEach((el) => (el.onclick = () => tamper(+el.dataset.i!)));
  };
  const tamper = (k: number) => {
    const g = new Chess();
    for (let i = 0; i < k; i++) g.move(unpackMove(rec.packed[i]));
    const orig = JSON.stringify(unpackMove(rec.packed[k]));
    const alt = g.moves({ verbose: true }).find((m) => JSON.stringify({ from: m.from, to: m.to, promotion: m.promotion }) !== orig)!;
    const edited = rec.packed.slice(0, N); edited[k] = packMove(alt);
    paint(edited, k);
    tmsg.innerHTML = `ply ${k + 1}: ${rec.san[k]} → ${alt.san}. <span class="bad">Head after ply ${N} no longer matches the sealed chain; the contract and the anchor memo would reject it.</span>`;
  };
  root.querySelector<HTMLElement>("#treset")!.onclick = () => { paint(); tmsg.textContent = "reset: all hashes match the sealed chain"; };
  paint();

  // q-day replay
  const lock = root.querySelector<HTMLElement>("#lock")!, qerr = root.querySelector<HTMLElement>("#qerr")!;
  root.querySelector<HTMLElement>("#replay")!.onclick = async () => {
    qerr.innerHTML = `<span class="k">$ broadcast classical-only tx (public test key)</span><br>`;
    lock.classList.remove("shake"); void lock.getBoundingClientRect(); lock.classList.add("shake");
    await wait(700);
    qerr.insertAdjacentHTML("beforeend", `<br>✘ Broadcasting transaction failed with code 20 (codespace: pqc).<br>account qor1sshnuerkacyj33m47n3786gannt4m20w42wx2z has a registered PQC key and must include the hybrid signature extension: <span class="k">hybrid PQC signature required</span><br><br><span style="color:#a99f8c">captured from a live broadcast to testnet. Use "Run it live" to do it yourself.</span>`);
  };

  // hall cards
  const idx: { gameId: string; result: string; plies: number; closedAt?: number }[] = await (await fetch(base() + "index.json")).json().catch(() => []);
  await Promise.all(idx.map(async (g) => {
    try { const r = await publicClient.readContract({ address: CONTRACT, abi: gamesAbi, functionName: "games", args: [g.gameId as Hex] }) as any[]; g.closedAt = Number(r[2]); } catch { /* time stays blank */ }
  }));
  idx.sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0));
  const utc = (t?: number) => (t ? new Date(t * 1000).toISOString().slice(0, 19).replace("T", " ") + " UTC" : "");
  root.querySelector<HTMLElement>("#hg")!.innerHTML = idx.map((g) => `<a class="hcard" href="#/verify/${g.gameId}"><span class="pill">${g.result}</span><h3>${g.plies} plies</h3><div class="mono mut">${short(g.gameId, 8)}</div><div class="mut" style="font:12px 'DM Mono',monospace;margin-top:6px">sealed ${utc(g.closedAt)}</div><p style="margin:12px 0 0;font-weight:700;color:var(--acc)">Verify →</p></a>`).join("");
}

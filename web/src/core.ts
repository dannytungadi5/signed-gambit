import { Chess, type Move } from "chess.js";
import { createPublicClient, encodePacked, http, keccak256, parseAbi, defineChain, type Hex } from "viem";

export const CONTRACT = "0x37BB3DC090643884A5807202c1Ba008917DF5Dd8" as const;
export const REST = "https://api-testnet.qore.host";
export const RPC = "https://rpc-testnet.qore.host";
export const EVM = "https://evm-testnet.qore.host";
export const CHAIN_ID = "qorechain-diana";
export const explorerTx = (h: string) => `https://explore.qore.network/tx/${h}?network=testnet`;

const chain = defineChain({ id: 9800, name: "QoreChain Testnet", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: [EVM] } } });
export const publicClient = createPublicClient({ chain, transport: http() });
export const gamesAbi = parseAbi([
  "function games(bytes32) view returns (address player, uint64 openedAt, uint64 closedAt, uint16 plies, uint8 result, bytes32 head)",
  "function totalGames() view returns (uint256)",
  "function totalClosed() view returns (uint256)",
]);
export const gameClosedEvent = parseAbi(["event GameClosed(bytes32 indexed gameId, address indexed player, uint8 result, uint16 plies, bytes32 head, uint16[] moves)"])[0];

export const RESULTS = ["None", "Win", "Loss", "Draw"] as const;
const PROMO: Record<string, number> = { n: 1, b: 2, r: 3, q: 4 };
const PROMO_REV = ["", "n", "b", "r", "q"];
export const sqIndex = (s: string) => s.charCodeAt(0) - 97 + 8 * (s.charCodeAt(1) - 49);
export const sqName = (i: number) => String.fromCharCode(97 + (i % 8)) + String.fromCharCode(49 + Math.floor(i / 8));
export const packMove = (m: Pick<Move, "from" | "to" | "promotion">) => sqIndex(m.from) | (sqIndex(m.to) << 6) | ((PROMO[m.promotion ?? ""] ?? 0) << 12);
export const unpackMove = (p: number) => ({ from: sqName(p & 63), to: sqName((p >> 6) & 63), promotion: PROMO_REV[(p >> 12) & 7] || undefined });

export const genesis = (gameId: Hex, player: Hex): Hex => keccak256(encodePacked(["string", "bytes32", "address"], ["SignedGambit/v1", gameId, player]));
export const link = (prev: Hex, move: number, ply: number): Hex => keccak256(encodePacked(["bytes32", "uint16", "uint16"], [prev, move, ply]));
export function chainOf(gameId: Hex, player: Hex, moves: number[]): Hex[] {
  const out: Hex[] = [genesis(gameId, player)];
  moves.forEach((m, i) => out.push(link(out[i], m, i + 1)));
  return out;
}

// ---- bot (small alpha-beta minimax, material only) ----
const VALUE: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const evaluate = (c: Chess) => c.board().flat().reduce((s, q) => (q ? s + (q.color === "w" ? 1 : -1) * VALUE[q.type] : s), 0);
function search(c: Chess, d: number, a: number, b: number): number {
  if (c.isCheckmate()) return c.turn() === "w" ? -1e5 - d : 1e5 + d;
  if (c.isDraw()) return 0;
  if (d === 0) return evaluate(c);
  const max = c.turn() === "w";
  let best = max ? -Infinity : Infinity;
  for (const m of c.moves({ verbose: true })) {
    c.move(m);
    const s = search(c, d - 1, a, b);
    c.undo();
    if (max) { best = Math.max(best, s); a = Math.max(a, best); } else { best = Math.min(best, s); b = Math.min(b, best); }
    if (b <= a) break;
  }
  return best;
}
export function botMove(c: Chess, depth = 2): Move {
  const max = c.turn() === "w";
  const ms = c.moves({ verbose: true }).sort(() => Math.random() - 0.5);
  let best = ms[0], bs = max ? -Infinity : Infinity;
  for (const m of ms) {
    c.move(m);
    const s = search(c, depth - 1, -Infinity, Infinity);
    c.undo();
    if (max ? s > bs : s < bs) { bs = s; best = m; }
  }
  return best;
}

export const short = (h: string, n = 8) => (h.length > 2 * n + 2 ? `${h.slice(0, n + 2)}…${h.slice(-n)}` : h);
export const PIECES: Record<string, string> = { wk: "♚", wq: "♛", wr: "♜", wb: "♝", wn: "♞", wp: "♟", bk: "♚", bq: "♛", br: "♜", bb: "♝", bn: "♞", bp: "♟" };

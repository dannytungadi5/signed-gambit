/**
 * seal.ts - play a game of chess against the built-in bot and seal it on chain:
 *
 *   1. openGame(gameId, opponent)  on the EVM (a classical transaction admitted
 *      by the account's live EVM authorisation window),
 *   2. closeGame(gameId, result, moves) on the EVM; the contract recomputes the
 *      hash chain from the packed moves, so the stored head always matches the
 *      move list,
 *   3. a hybrid-signed (secp256k1 + ML-DSA-87) native MsgSend whose memo anchors
 *      the result: "SG1:<gameId>:<head>". This is the post-quantum anchor: the
 *      memo sits inside a transaction a classical-only signature cannot send.
 *
 * Usage: pnpm seal [win|loss|draw|any]
 * Writes games/<gameId>.json with everything the demo UI (play/verify) needs.
 *
 * Move packing (shared with the contract and the UI):
 *   square index = file + 8 * rank   (a1 = 0, h8 = 63)
 *   packed move  = from | to << 6 | promo << 12   (promo: 0 none, 1 n, 2 b, 3 r, 4 q)
 *   genesis      = keccak256(abi.encodePacked("SignedGambit/v1", gameId, player))
 *   link         = keccak256(abi.encodePacked(prev, move, ply))   (ply starts at 1)
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chess, type Move } from "chess.js";
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner, deriveUnifiedAccount } from "@qorechain/sdk";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodePacked,
  http,
  keccak256,
  toBytes,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

const CONTRACT = "0x37BB3DC090643884A5807202c1Ba008917DF5Dd8" as const;
const ARTIFACT = "artifacts/contracts/SignedGambit.sol/SignedGambit.json";

const qorechainTestnet = defineChain({
  id: 9800,
  name: "QoreChain Testnet",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: ["https://evm-testnet.qore.host"] } },
});

const REST = "https://api-testnet.qore.host";
const RPC = "https://rpc-testnet.qore.host";
const NATIVE_CHAIN_ID = "qorechain-diana";

// ---------- move packing ----------

function squareIndex(sq: string): number {
  return sq.charCodeAt(0) - 97 + 8 * (sq.charCodeAt(1) - 49);
}

const PROMO: Record<string, number> = { n: 1, b: 2, r: 3, q: 4 };

function packMove(m: Move): number {
  return squareIndex(m.from) | (squareIndex(m.to) << 6) | ((PROMO[m.promotion ?? ""] ?? 0) << 12);
}

function recomputeHead(gameId: Hex, player: Hex, moves: number[]): Hex {
  let h = keccak256(encodePacked(["string", "bytes32", "address"], ["SignedGambit/v1", gameId, player]));
  moves.forEach((mv, i) => {
    h = keccak256(encodePacked(["bytes32", "uint16", "uint16"], [h, mv, i + 1]));
  });
  return h;
}

// ---------- a small minimax bot ----------

const VALUE: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

function evaluate(chess: Chess): number {
  // Positive favours White.
  let score = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq) continue;
      const v = VALUE[sq.type] ?? 0;
      score += sq.color === "w" ? v : -v;
    }
  }
  return score;
}

function bestMove(chess: Chess, depth: number): Move {
  const maximizing = chess.turn() === "w";
  const moves = chess.moves({ verbose: true });
  // Shuffle so equal games diverge.
  for (let i = moves.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [moves[i], moves[j]] = [moves[j], moves[i]];
  }
  let best: Move | null = null;
  let bestScore = maximizing ? -Infinity : Infinity;
  let alpha = -Infinity;
  let beta = Infinity;
  for (const mv of moves) {
    chess.move(mv);
    const score = search(chess, depth - 1, alpha, beta);
    chess.undo();
    if (maximizing ? score > bestScore : score < bestScore) {
      bestScore = score;
      best = mv;
    }
    if (maximizing) alpha = Math.max(alpha, score);
    else beta = Math.min(beta, score);
  }
  return best ?? moves[0];
}

function search(chess: Chess, depth: number, alpha: number, beta: number): number {
  if (chess.isCheckmate()) return chess.turn() === "w" ? -100000 : 100000;
  if (chess.isDraw() || chess.isStalemate()) return 0;
  if (depth === 0) return evaluate(chess);
  const maximizing = chess.turn() === "w";
  let best = maximizing ? -Infinity : Infinity;
  for (const mv of chess.moves({ verbose: true })) {
    chess.move(mv);
    const score = search(chess, depth - 1, alpha, beta);
    chess.undo();
    if (maximizing) {
      best = Math.max(best, score);
      alpha = Math.max(alpha, best);
    } else {
      best = Math.min(best, score);
      beta = Math.min(beta, best);
    }
    if (beta <= alpha) break;
  }
  return best;
}

// ---------- play a scripted game ----------

type Hint = "win" | "loss" | "draw" | "any";
const RESULT_ENUM = { Win: 1, Loss: 2, Draw: 3 } as const;

function playGame(hint: Hint): { chess: Chess; moves: Move[]; result: keyof typeof RESULT_ENUM } {
  const chess = new Chess();
  const moves: Move[] = [];
  const whiteDepth = hint === "loss" ? 1 : 2;
  const blackDepth = hint === "win" ? 1 : 2;
  const plyCap = hint === "draw" ? 24 : 160;
  while (!chess.isGameOver() && moves.length < plyCap) {
    const depth = chess.turn() === "w" ? whiteDepth : blackDepth;
    moves.push(chess.move(bestMove(chess, depth)));
  }
  let result: keyof typeof RESULT_ENUM;
  if (chess.isCheckmate()) result = chess.turn() === "w" ? "Loss" : "Win"; // from the human (White) POV
  else result = "Draw";
  return { chess, moves, result };
}

// ---------- chain helpers ----------

async function accountSequence(address: string): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const res = await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${address}`);
  if (!res.ok) throw new Error(`account query failed: HTTP ${res.status}`);
  const body = (await res.json()) as { account?: Record<string, unknown> };
  const acc = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;
  return { accountNumber: BigInt(acc.account_number ?? "0"), sequence: BigInt(acc.sequence ?? "0") };
}

// ---------- main ----------

async function main(): Promise<void> {
  const hint = ((process.argv[2] ?? "any") as Hint) || "any";
  if (!["win", "loss", "draw", "any"].includes(hint)) throw new Error("usage: pnpm seal [win|loss|draw|any]");

  const privateKey = process.env.PRIVATE_KEY?.trim();
  if (!privateKey || !/^0x[0-9a-fA-F]{64}$/.test(privateKey)) throw new Error("Set PRIVATE_KEY in .env");
  const mnemonic = process.env.QORE_MNEMONIC?.trim();
  if (!mnemonic) throw new Error("Set QORE_MNEMONIC in .env");

  const evmAccount = privateKeyToAccount(privateKey as Hex);
  const native = await deriveUnifiedAccount(mnemonic, 0);
  console.log(`player:   ${evmAccount.address} (${native.cosmos})`);

  // 1. play the game locally
  const { chess, moves, result } = playGame(hint);
  const san = chess.history();
  const packed = moves.map(packMove);
  const gameId = keccak256(toBytes(`signed-gambit:${Date.now()}:${Math.random()}`));
  const head = recomputeHead(gameId, evmAccount.address, packed);
  console.log(`game:     ${san.length} plies, result ${result} (${san.join(" ")})`);
  console.log(`gameId:   ${gameId}`);
  console.log(`head:     ${head}`);

  // 2. EVM: openGame + closeGame
  const abi = (JSON.parse(readFileSync(ARTIFACT, "utf8")) as { abi: unknown[] }).abi;
  const publicClient = createPublicClient({ chain: qorechainTestnet, transport: http() });
  const wallet = createWalletClient({ chain: qorechainTestnet, transport: http(), account: evmAccount });

  const opponent = "Q-Bot (minimax)";
  const openHash = await wallet.writeContract({
    address: CONTRACT,
    abi,
    functionName: "openGame",
    args: [gameId, opponent],
  });
  console.log(`openGame: ${openHash}`);
  await publicClient.waitForTransactionReceipt({ hash: openHash });

  const closeHash = await wallet.writeContract({
    address: CONTRACT,
    abi,
    functionName: "closeGame",
    args: [gameId, RESULT_ENUM[result], packed],
  });
  console.log(`closeGame: ${closeHash}`);
  await publicClient.waitForTransactionReceipt({ hash: closeHash });

  // sanity: the stored head must match our recomputation
  const stored = (await publicClient.readContract({
    address: CONTRACT,
    abi,
    functionName: "games",
    args: [gameId],
  })) as [Hex, bigint, bigint, number, number, Hex];
  if (stored[5].toLowerCase() !== head.toLowerCase()) {
    throw new Error(`on-chain head ${stored[5]} != recomputed ${head}`);
  }
  console.log("on-chain head matches the recomputed chain");

  // 3. native anchor: hybrid-signed MsgSend to self, memo SG1:<gameId>:<head>
  const memo = `SG1:${gameId}:${head}`;
  const { accountNumber, sequence } = await accountSequence(native.cosmos);
  const signer = new EthNativeSigner(native, { signMode: "hybrid", rest: REST });
  const transport = await StargateClient.connect(RPC);
  try {
    const res = await signer.signAndBroadcast(transport, {
      chainId: NATIVE_CHAIN_ID,
      accountNumber,
      sequence,
      fee: { amount: [{ denom: "uqor", amount: "60000" }], gas: "400000" },
      memo,
      messages: [
        {
          typeUrl: "/cosmos.bank.v1beta1.MsgSend",
          value: {
            fromAddress: native.cosmos,
            toAddress: native.cosmos,
            amount: [{ denom: "uqor", amount: "1" }],
          },
        },
      ],
    });
    console.log(`anchor:   ${res.transactionHash}  memo "${memo}"`);
    writeRecord(gameId, {
      gameId,
      player: evmAccount.address,
      cosmos: native.cosmos,
      opponent,
      result,
      resultEnum: RESULT_ENUM[result],
      plies: packed.length,
      san,
      packed,
      head,
      contract: CONTRACT,
      evmChainId: 9800,
      openTx: openHash,
      closeTx: closeHash,
      anchorTx: res.transactionHash,
      anchorMemo: memo,
      sealedAt: new Date().toISOString(),
    });
  } finally {
    transport.disconnect();
  }
}

function writeRecord(gameId: string, record: Record<string, unknown>): void {
  const dir = join(process.cwd(), "games");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${gameId}.json`), JSON.stringify(record, null, 2));
  console.log(`record:   games/${gameId}.json`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});

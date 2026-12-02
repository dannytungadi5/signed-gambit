# Signed Gambit

[![Built on QoreChain](https://build.qorechain.io/badge/signed-gambit.svg)](https://build.qorechain.io/p/signed-gambit)

Chess games you can still verify after Q-Day. Built for QoreChain **Build Before Q-Day** (Quantum Pass · AI-Native).

**Demo video:** https://youtu.be/ppp2peFRvFk · **Live demo:** https://dannytungadi5.github.io/signed-gambit/ · **Contract:** `0x37BB3DC090643884A5807202c1Ba008917DF5Dd8` on QoreChain testnet.

A game is played against a bot. When it ends, its full move list is sealed on QoreChain testnet:

1. `openGame` and `closeGame` go to the **SignedGambit** contract. The contract recomputes a keccak hash chain over the moves on chain, so the stored head always matches the move list.
2. A **hybrid-signed** (secp256k1 + ML-DSA-87) native transaction anchors the final head in its memo: `SG1:<gameId>:<head>`.

A Verify page replays the game, recomputes the chain in your browser, and checks it against the contract and the anchor transaction. A Q-Day simulation lets you play the attacker: forge a move with only the classical key and watch the chain reject it.

## Honest scope

Per-move signing is not available on the EVM lane (EVM transactions are classical-signed and admitted by a window opened with a hybrid-signed message). So the design is: **hash chain of moves + hybrid-signed anchor**. The hybrid signature protects the anchor. It does not sign each move.

## Live on testnet (qorechain-diana, EVM id 9800)

- Contract: `0x37BB3DC090643884A5807202c1Ba008917DF5Dd8`
- Explorer: https://explore.qore.network (switch to Testnet)
- Sealed examples are in `games/*.json` (move list, head, open/close/anchor tx hashes).

## Run it

```sh
pnpm install
cp .env.example .env     # testnet-only key, never commit it
pnpm test                # contract tests on a local simulated chain
pnpm window open         # hybrid-signed: open an EVM window
pnpm deploy:testnet      # Hardhat Ignition
pnpm seal [win|loss|draw|any]   # play a bot game and seal it (open, close, hybrid anchor)
pnpm web:dev             # play / verify / Q-Day UI
pnpm web:build
```

`scripts/victim.ts` creates the throwaway account used by the Q-Day simulation. Its key is public on purpose.

## Contract

Moves are packed as `from | to << 6 | promo << 12` (a1 = 0 ... h8 = 63; promo 1 n, 2 b, 3 r, 4 q).
`genesis = keccak256("SignedGambit/v1", gameId, player)`, `link = keccak256(prev, move, ply)`.

## QoreX

The Play page has a read-only "Connect QoreX" button (`@qorechain/qorex-types`: EIP-6963 discovery, `eth_requestAccounts`, native `enable`/`getKey`). It reads your address and uses it as the player in the preview hash chain. It never asks the wallet to sign; sealing still runs from the CLI.

## Kits used

- **create-qorechain-dapp** (Hardhat template, `workshop-1/01-qday-counter` of [build-before-qday](https://github.com/qorechain/build-before-qday), Apache-2.0): project scaffold, `scripts/window.ts`, Hardhat config.
- **@qorechain/sdk**: hybrid native signing (`EthNativeSigner`), PQC key registration and status.
- **@qorechain/qorex-types**: read-only QoreX wallet detection and connect on the Play page (see below).
- The registered QoreX testnet account and its ML-DSA-87 key sign the anchors (through `@qorechain/sdk`, not through the QoreSign library).

## License

MIT. See `LICENSE`. Template parts keep their original Apache-2.0 terms.

## AI usage

See [AI_USAGE.md](AI_USAGE.md).

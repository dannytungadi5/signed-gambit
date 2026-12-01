# AI usage

Signed Gambit was built with heavy AI help. This file says what the AI did, what the human did, and what was checked on a real chain rather than taken on trust.

## Workflow

- **Human (Alex Rudiat, @dannytungadi5)**: chose to enter Build Before Q-Day in the Quantum Pass category, rejected an earlier, too-similar idea in favour of a bolder one (a chess game whose record can be attacked live), set the constraints (free to run, no KYC, honest claims, English-only material), reviewed every design round, rejected looks that resembled his earlier sites, and decided what to ship. He approves the final submission and uploads the demo video himself.
- **AI coding agent**: wrote the Solidity contract and its tests, the TypeScript sealing CLI, the Vite + TypeScript web app, the Verify, Tamper Test, proof card, Hall of Sealed Games and Q-Day pages, the README and this file. It deployed the contract to QoreChain testnet, sealed the three example games, created the public repo and the project record.
- **AI reviewer (a second assistant, "Muse")**: audited the product and the page copy, and suggested the tagline "Sign it. Seal it. Try to steal it." The human forwarded its findings; they were applied as fixes.
- **Design process**: the AI collected Dribbble references, proposed three visual directions, and rebuilt the site after the human said the first version looked like his earlier work. The current forest, tangerine and lilac look is the second full redesign.

## What the AI generated

Almost all code and text in this repo: `contracts/`, `scripts/`, `test/`, `web/`, `README.md`, the Q-Day demo account setup, and the hybrid-signing and anchoring flow (using `@qorechain/sdk`). The Hardhat scaffold and the EVM window helper come from `create-qorechain-dapp` (Hardhat template) and are credited in the README.

## What was verified rather than assumed

- The contract is deployed on qorechain-diana (EVM 9800): `0x37BB3DC090643884A5807202c1Ba008917DF5Dd8`.
- Three games were sealed on testnet; each has open, close and anchor transaction hashes in `games/*.json`. The Verify page recomputes each hash chain in the browser and compares it with the contract and the anchor memo.
- The Q-Day page broadcasts a classical-only forged transaction to the live chain and shows the real rejection (code 20, codespace `pqc`, "hybrid PQC signature required").
- The explorer behaviour (testnet is selected with `?network=testnet`) was tested in a fresh browser session.

## Mistakes the AI made and that were caught

- A brief the human forwarded contained a wrong contract address; the real deployed address was used instead.
- Event-log queries are capped at 10,000 blocks, which broke the first Hall of Sealed Games; it now reads in chunks from the deploy block.
- Per-move hybrid signing is not possible on the EVM lane. The AI first described the design more strongly than the chain allows; the README and the site now state the limit (hash chain of moves, hybrid-signed anchor).

## Limits

- The bot is a small depth-2, material-only minimax. One example game is a bot game cut at a 24-ply cap.
- Sealing runs from the repo CLI, not from the browser.
- No secrets are in this repo. The Q-Day demo account is throwaway and its key is public on purpose.

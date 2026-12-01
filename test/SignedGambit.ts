import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { network } from "hardhat";

describe("SignedGambit", async () => {
  const { viem } = await network.create();
  const [player, other] = await viem.getWalletClients();
  const id = ("0x" + "11".repeat(32)) as `0x${string}`;

  it("seals a game and recomputes the head on chain", async () => {
    const c = await viem.deployContract("SignedGambit");
    await c.write.openGame([id, "Gambit bot (depth 3)"], { account: player.account });
    const moves = [796, 2090, 1000]; // arbitrary packed moves
    await c.write.closeGame([id, 1, moves], { account: player.account });
    const g = (await c.read.games([id])) as unknown as [string, bigint, bigint, number, number, string];
    const head = (await c.read.headOf([id, player.account.address, moves])) as unknown as string;
    assert.equal(g[5], head);
    assert.equal(g[3], 3);
    assert.equal(g[4], 1);
  });

  it("refuses a second open, a stranger closing, and an empty game", async () => {
    const c = await viem.deployContract("SignedGambit");
    await c.write.openGame([id, "x"], { account: player.account });
    await assert.rejects(c.write.openGame([id, "x"], { account: player.account }));
    await assert.rejects(c.write.closeGame([id, 1, [1]], { account: other.account }));
    await assert.rejects(c.write.closeGame([id, 1, []], { account: player.account }));
  });
});

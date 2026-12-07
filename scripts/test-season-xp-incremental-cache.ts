import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempDir = mkdtempSync(join(tmpdir(), "lore-season-xp-cache-"));
process.env.LORE_DB_PATH = join(tempDir, "season-xp.sqlite");

const USER_A = "0x1111111111111111111111111111111111111111";
const USER_B = "0x2222222222222222222222222222222222222222";
const TX_1 = `0x${"1".repeat(64)}`;
const TX_2 = `0x${"2".repeat(64)}`;
const TX_3 = `0x${"3".repeat(64)}`;
const TX_4 = `0x${"4".repeat(64)}`;

async function main() {
  const storage = await import("../server/storage");
  const { closeDatabaseGracefully } = await import("../server/db");
  const {
    computeSeasonXpBoard,
    scoreSeasonXpFromEpochSummaries,
    summarizeSeasonXpEpoch,
  } = await import("../app/lib/seasonXp");
  const {
    getSharedSeasonXpBoard,
    invalidateSharedSeasonXpBoardCache,
  } = await import("../app/api/_lib/seasonXpBoardCache");

  try {
    storage.upsertEpochMap({
      "1": { winningTile: 3, totalPool: "100", rewardPool: "94", isDailyJackpot: false, isWeeklyJackpot: false },
      "2": { winningTile: 7, totalPool: "250", rewardPool: "235", isDailyJackpot: false, isWeeklyJackpot: false },
      "3": { winningTile: 0, totalPool: "50", rewardPool: "0", isDailyJackpot: false, isWeeklyJackpot: false },
    });
    storage.upsertBets([
      {
        epoch: "1",
        user: USER_A,
        tileIds: [3],
        amounts: ["100"],
        totalAmount: "100",
        totalAmountNum: 100,
        txHash: TX_1,
        blockNumber: "10",
        logIndex: "0",
      },
      {
        epoch: "2",
        user: USER_A,
        tileIds: [7, 8],
        amounts: ["10", "140"],
        totalAmount: "150",
        totalAmountNum: 150,
        txHash: TX_2,
        blockNumber: "20",
        logIndex: "0",
      },
      {
        epoch: "2",
        user: USER_B,
        tileIds: [9],
        amounts: ["100"],
        totalAmount: "100",
        totalAmountNum: 100,
        txHash: TX_3,
        blockNumber: "21",
        logIndex: "0",
      },
      {
        epoch: "3",
        user: USER_B,
        tileIds: [1],
        amounts: ["50"],
        totalAmount: "50",
        totalAmountNum: 50,
        txHash: TX_4,
        blockNumber: "30",
        logIndex: "0",
      },
    ]);

    const epochs = storage.getEpochMap();
    const bets = storage.getAllBetRows();
    const miningHourEpochSet = new Set(["2"]);

    const directBoard = computeSeasonXpBoard({
      epochs,
      bets,
      targetAddress: USER_A,
      miningHourEpochSet,
    });
    const epochSummaries = Object.keys(epochs).map((k) =>
      summarizeSeasonXpEpoch(k, epochs[k], bets.filter((b) => b.epoch === k)),
    );
    const incrementalBoard = scoreSeasonXpFromEpochSummaries({
      epochs,
      epochSummaries,
      targetAddress: USER_A,
      miningHourEpochSet,
    });
    assert.deepEqual(incrementalBoard, directBoard, "incremental epoch scoring must match computeSeasonXpBoard");

    invalidateSharedSeasonXpBoardCache();
    const board1 = await getSharedSeasonXpBoard("rev-1", 10_000, { forceFresh: true });
    assert.equal(board1.activeMiners, 2);
    assert.ok(board1.totalXp > 0);

    // Add a bet on unresolved epoch 3 and verify new revision updates without breaking resolved epochs 1 & 2
    storage.upsertBets([
      {
        epoch: "3",
        user: USER_A,
        tileIds: [2],
        amounts: ["120"],
        totalAmount: "120",
        totalAmountNum: 120,
        txHash: `0x${"5".repeat(64)}`,
        blockNumber: "31",
        logIndex: "0",
      },
    ]);
    const board2 = await getSharedSeasonXpBoard("rev-2", 50_000, { forceFresh: true });
    const expected2 = computeSeasonXpBoard({
      epochs: storage.getEpochMap(),
      bets: storage.getAllBetRows(),
      targetAddress: null,
      miningHourEpochSet: new Set(),
    });
    assert.equal(board2.totalXp, expected2.totalXp);
    assert.deepEqual(board2.leaderboard, expected2.leaderboard);

    // Now invalidate and recompute from scratch — must match board2
    invalidateSharedSeasonXpBoardCache();
    const board3 = await getSharedSeasonXpBoard("rev-3", 90_000, { forceFresh: true });
    assert.equal(board3.totalXp, board2.totalXp);
    assert.deepEqual(board3.leaderboard, board2.leaderboard);

    console.log(JSON.stringify({ status: "pass", totalXp: board3.totalXp, miners: board3.activeMiners }));
  } finally {
    closeDatabaseGracefully();
    rmSync(tempDir, { recursive: true, force: true });
  }
}

void main();

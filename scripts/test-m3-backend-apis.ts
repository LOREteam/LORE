import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseUnits } from "viem";

const tempRoot = mkdtempSync(path.join(tmpdir(), "lore-m3-backend-test-"));
const tempDbPath = path.join(tempRoot, "m3-test.sqlite");
process.env.LORE_DB_PATH = tempDbPath;
process.env.NEXT_PUBLIC_LINEA_NETWORK = "sepolia";
process.env.NEXT_PUBLIC_CONTRACT_ADDRESS = "0x7ac83443b19c1673358ee994ad3e945757c43647";
process.env.ALLOW_WEAK_RATE_LIMIT_IDENTITY = "1";
process.env.BOOTSTRAP_RESOLVE_SECRET = "test-bootstrap-secret-0123456789abcdef0123456789";

async function main() {
  const { db } = await import("../server/db");
  const storage = await import("../server/storage");
  const dataBridge = await import("../app/api/_lib/dataBridge");
  const rewardSummary = await import("../app/api/_lib/rewardSummary");
  const liveStateShared = await import("../app/api/live-state/shared");
  const liveStateRoute = await import("../app/api/live-state/route");
  const recentWinsData = await import("../app/api/recent-wins/data");
  const recentWinsRoute = await import("../app/api/recent-wins/route");
  const bootstrapShared = await import("../app/api/bootstrap-resolve/shared");

  const origMulticall = dataBridge.publicClient.multicall;
  const origReadContract = dataBridge.publicClient.readContract;
  const origGetBlockNumber = dataBridge.publicClient.getBlockNumber;

  try {
    const userA = "0x00000000000000000000000000000000000000a1";
    const userB = "0x00000000000000000000000000000000000000b2";
    const txA = "0x" + "11".repeat(32);
    const txB = "0x" + "22".repeat(32);
    const txClaimA = "0x" + "33".repeat(32);

    // 1. Task #1: Historical reward summary preserved from SQLite even when on-chain getUserBets returns all zeros
    storage.upsertEpochMap({
      "1": {
        winningTile: 5,
        totalPool: "100",
        rewardPool: "94",
        nearMissPool: "0.95",
        nearMissTotalStake: "20",
        isDailyJackpot: false,
        isWeeklyJackpot: false,
        resolvedBlock: "1001",
      },
    });
    storage.upsertBets([
      {
        epoch: "1",
        user: userA,
        tileIds: [5, 10],
        amounts: ["10", "20"],
        totalAmount: "30",
        totalAmountNum: 30,
        txHash: txA,
        blockNumber: "1000",
        logIndex: "0",
      },
    ]);

    let getUserBetsCalled = 0;
    (dataBridge.publicClient as unknown as { multicall: unknown }).multicall = async ({
      contracts,
    }: {
      contracts: Array<{ functionName: string }>;
    }) => {
      return contracts.map((c) => {
        if (c.functionName === "getUserBets") {
          getUserBetsCalled += 1;
          return { status: "success", result: Array.from({ length: 25 }, () => 0n) };
        }
        if (c.functionName === "tilePools") {
          return { status: "success", result: parseUnits("10", 18) };
        }
        return { status: "failure", result: undefined };
      });
    };

    const summary = await rewardSummary.loadRewardMapsForUserEpochs(userA, [1]);
    assert.equal(getUserBetsCalled, 0, "Indexed SQLite epoch must not call getUserBets");
    assert.ok(summary.rewards["1"], "Historical reward must remain visible after newer bet");
    assert.equal(summary.rewards["1"]?.reward, "94.95", "Win (94) + Near-Miss (0.95) must both be computed");

    // 2. Task #8: bootstrap-resolve SoloStandingEpochCannotResolve mapping
    assert.equal(
      bootstrapShared.getResolveNoopReason("Execution reverted: SoloStandingEpochCannotResolve()"),
      "solo_standing_paused",
    );

    // 3. Task #9b & #12: buildStoredLiveStateBootstrap wei units & standing-order tileUserCounts
    storage.setMetaNumber("currentEpoch", 2);
    storage.upsertEpochMap({
      "2": {
        winningTile: 0,
        totalPool: "12.5",
        rewardPool: "11.75",
        isDailyJackpot: false,
        isWeeklyJackpot: false,
      },
    });
    storage.applyStandingOrderStorageUpdates({
      placements: [
        {
          id: `${txB}_0`,
          user: userB,
          startEpoch: "2",
          endEpoch: "5",
          tileMask: 0b101,
          tileIds: [1, 3],
          amounts: ["2", "2"],
          costPerEpoch: "4",
          costPerEpochNum: 4,
          totalCost: "16",
          txHash: txB,
          blockNumber: "1010",
          logIndex: "0",
        },
      ],
    });
    const bootstrap = liveStateShared.buildStoredLiveStateBootstrap();
    assert.ok(bootstrap && bootstrap.currentEpochData, "bootstrap payload must exist");
    assert.equal(bootstrap.currentEpochData[0], parseUnits("12.5", 18).toString());
    assert.equal(bootstrap.currentEpochData[1], parseUnits("11.75", 18).toString());
    assert.equal(bootstrap.tileUserCounts?.[0], 1, "Standing order must populate tile 1 user count");
    assert.equal(bootstrap.tileUserCounts?.[2], 1, "Standing order must populate tile 3 user count");

    // 4. Task #9b: recent-wins includes Near-Miss and txHash enrichment
    storage.upsertRewardClaims([
      {
        id: `${txClaimA}_0`,
        epoch: "1",
        user: userA,
        reward: "94.95",
        rewardNum: 94.95,
        winAmount: "94",
        nearMissAmount: "0.95",
        txHash: txClaimA,
        blockNumber: "1002",
      },
    ]);
    const recentWinsResult = await recentWinsData.buildRecentWinsPayload({ allowSlowRecovery: false });
    assert.ok(recentWinsResult.payload.wins.length >= 1);
    const ep1Win = recentWinsResult.payload.wins.find((w) => w.epoch === "1" && w.user === userA);
    assert.ok(ep1Win, "Epoch 1 win must appear in recent-wins");
    assert.equal(ep1Win.txHash, txClaimA, "txHash must be preserved on recent-wins row");

    // 5. Task #12: /api/live-state and /api/recent-wins return 503 + no-store when RPC fails without cache
    // Clear live-state bootstrap & snapshot by setting currentEpoch = 0
    storage.setMetaNumber("currentEpoch", 0);
    (dataBridge.publicClient as unknown as { readContract: unknown }).readContract = async () => {
      throw new Error("RPC_DOWN");
    };
    (dataBridge.publicClient as unknown as { getBlockNumber: unknown }).getBlockNumber = async () => {
      throw new Error("RPC_DOWN");
    };
    const live503 = await liveStateRoute.GET(new Request("http://127.0.0.1:3000/api/live-state"));
    assert.equal(live503.status, 503, "/api/live-state must return 503 on RPC outage without cache");
    assert.match(live503.headers.get("cache-control") ?? "", /no-store/i);

    // Reset recent-wins DB rows so no stale cache/resolved wins exist and RPC fails
    db.exec("DELETE FROM scoped_epochs; DELETE FROM scoped_reward_claims; DELETE FROM meta;");
    const wins503 = await recentWinsRoute.GET(new Request("http://127.0.0.1:3000/api/recent-wins"));
    assert.equal(wins503.status, 503, "/api/recent-wins must return 503 on RPC outage without cache");
    assert.match(wins503.headers.get("cache-control") ?? "", /no-store/i);

    // 6. Task #23c: getJackpotSyncSummary detects missing jackpot row for flagged epoch
    storage.upsertEpochMap({
      "10": {
        winningTile: 3,
        totalPool: "50",
        rewardPool: "47",
        isDailyJackpot: true,
        isWeeklyJackpot: false,
        resolvedBlock: "2000",
      },
    });
    const jpSummary = storage.getJackpotSyncSummary();
    assert.equal(jpSummary.latestDailyEpochWithFlag, 10);
    assert.equal(jpSummary.hasLatestDailyInDb, false, "Missing daily jackpot row must be detected");

    console.log("test-m3-backend-apis: ALL PASSED");
  } finally {
    (dataBridge.publicClient as unknown as { multicall: unknown }).multicall = origMulticall;
    (dataBridge.publicClient as unknown as { readContract: unknown }).readContract = origReadContract;
    (dataBridge.publicClient as unknown as { getBlockNumber: unknown }).getBlockNumber = origGetBlockNumber;
    (db as unknown as { close(): void }).close();
    rmSync(tempRoot, { recursive: true, force: true });
    if (!process.exitCode) {
      process.exit(0);
    }
  }
}

void main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

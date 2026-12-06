import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { concatHex, keccak256 } from "viem";

function verifySortedMerkleProof(leaf: `0x${string}`, proof: readonly `0x${string}`[], expectedRoot: `0x${string}`) {
  let computed = leaf;
  for (const sibling of proof) {
    computed =
      BigInt(computed) <= BigInt(sibling)
        ? keccak256(concatHex([computed, sibling]))
        : keccak256(concatHex([sibling, computed]));
  }
  return computed.toLowerCase() === expectedRoot.toLowerCase();
}

async function main() {
  const tempRoot = mkdtempSync(path.join(tmpdir(), "lore-season-xp-prune-"));
  const tempDbPath = path.join(tempRoot, "season-test.sqlite");
  const adminWallet = "0x000000000000000000000000000000000000a001";

  process.env.LORE_DB_PATH = tempDbPath;
  process.env.NEXT_PUBLIC_LINEA_NETWORK = "sepolia";
  process.env.NEXT_PUBLIC_CONTRACT_ADDRESS = "0x5447fbc8db5f9a0ad749acb1562b7458769b40c6";
  process.env.NEXT_PUBLIC_ADMIN_WALLET_ADDRESS = adminWallet;
  process.env.ADMIN_AUTH_SECRET = "season-xp-prune-test-secret-0123456789abcdef";

  const { db } = await import("../server/db");
  const storage = await import("../server/storage");
  const seasonXp = await import("../app/lib/seasonXp");
  const miningHour = await import("../app/lib/miningHour");
  const { issueAdminSession } = await import("../app/api/_lib/adminSession");
  const seasonRoute = await import("../app/api/season-xp/route");

  try {
    // 1. Unit assertions for per-(user, epoch) recalculation, Mining Hour, and clean rareHits >= 5x
    const minerA = "0x00000000000000000000000000000000000000a1";
    const minerB = "0x00000000000000000000000000000000000000b2";
    const minerMicro = "0x00000000000000000000000000000000000000c3";

    const unitBoard = seasonXp.computeSeasonXpBoard({
      epochs: {
        // Epoch 1: MinerA wins 100% of winning tile 5 with 2 separate bets totaling 400 LINEA on a 4000 LINEA pool -> 10x (>= 5x)
        "1": { winningTile: 5, totalPool: "4000", rewardPool: "3760", isDailyJackpot: false, isWeeklyJackpot: false },
        // Epoch 2: Micro-bet of 0.2 LINEA wins solo on tile 3 out of 2.0 LINEA pool (rewardPool 1.88 -> 9.4x >= 5x)
        "2": { winningTile: 3, totalPool: "2.0", rewardPool: "1.88", isDailyJackpot: false, isWeeklyJackpot: false },
        // Epoch 3: MinerA and MinerB split tile 2 evenly (50 + 50 out of 200 total pool -> rewardPool 188 -> 94 payout on 50 stake = 1.88x < 5x)
        "3": { winningTile: 2, totalPool: "200", rewardPool: "188", isDailyJackpot: false, isWeeklyJackpot: false },
      },
      bets: [
        // MinerA splits Epoch 1 into 3 transactions (2 on winning tile, 1 on another tile) -> must count ONCE per (user, epoch)
        { epoch: "1", user: minerA, tileIds: [5], amounts: ["150"], totalAmount: "150", totalAmountNum: 150, txHash: "0x11", blockNumber: "10" },
        { epoch: "1", user: minerA, tileIds: [5], amounts: ["150"], totalAmount: "150", totalAmountNum: 150, txHash: "0x12", blockNumber: "11" },
        { epoch: "1", user: minerA, tileIds: [4], amounts: ["100"], totalAmount: "100", totalAmountNum: 100, txHash: "0x13", blockNumber: "12" },
        { epoch: "1", user: minerB, tileIds: [9], amounts: ["3600"], totalAmount: "3600", totalAmountNum: 3600, txHash: "0x14", blockNumber: "13" },
        // Epoch 2: Micro-bet wins 9.4x
        { epoch: "2", user: minerMicro, tileIds: [3], amounts: ["0.2"], totalAmount: "0.2", totalAmountNum: 0.2, txHash: "0x21", blockNumber: "20" },
        { epoch: "2", user: minerB, tileIds: [7], amounts: ["1.8"], totalAmount: "1.8", totalAmountNum: 1.8, txHash: "0x22", blockNumber: "21" },
        // Epoch 3: Shared win (1.88x < 5x)
        { epoch: "3", user: minerA, tileIds: [2], amounts: ["50"], totalAmount: "50", totalAmountNum: 50, txHash: "0x31", blockNumber: "30" },
        { epoch: "3", user: minerB, tileIds: [2], amounts: ["50"], totalAmount: "50", totalAmountNum: 50, txHash: "0x32", blockNumber: "31" },
        { epoch: "3", user: minerMicro, tileIds: [8], amounts: ["100"], totalAmount: "100", totalAmountNum: 100, txHash: "0x33", blockNumber: "32" },
      ],
      targetAddress: minerA,
      miningHourEpochSet: new Set(["1"]),
    });

    const aSummary = unitBoard.allMiners.find((m) => m.address.toLowerCase() === minerA.toLowerCase())!;
    const microSummary = unitBoard.allMiners.find((m) => m.address.toLowerCase() === minerMicro.toLowerCase())!;
    assert.ok(aSummary && microSummary);
    assert.equal(aSummary.roundsPlayed, 2, "MinerA played 2 distinct epochs even with 3 bets in epoch 1");
    assert.equal(aSummary.wins, 2, "Multiple winning bets in epoch 1 must count as 1 epoch win");
    assert.equal(aSummary.rareHits, 1, "Epoch 1 (9.4x total) is rare hit; Epoch 3 split win (1.88x) is NOT rare hit");
    // Epoch 1 for MinerA: 10 base + 4 stake (floor(400 / 100)) + 50 Mining Hour + 30 win + 150 rareHit = 244
    // Epoch 3 for MinerA: 10 base + 0 stake (floor(50 / 100)) + 30 win = 40
    // Total raw XP = 284, streakDays = 1 (rounds=2, maxStreak=2<3) -> 284 * 1.0 = 284
    assert.equal(aSummary.xp, 284, "XP must recalculate once per (user, epoch) with Mining Hour and 100 LINEA/XP stake rule");
    assert.equal(microSummary.rareHits, 1, "Micro-bet >= 5x multiplier must trigger clean rareHits even under 1 LINEA");

    // 2. Seed SQLite with 550 epochs and 30 miners (testing no top-25 cap & no .slice(-500))
    const epochRows: Record<string, import("../server/storage").EpochStorageRow> = {};
    const betRows: import("../server/storage").BetStorageRow[] = [];
    const miners = Array.from({ length: 30 }, (_, i) => {
      const hex = (i + 1).toString(16).padStart(40, "0");
      return `0x${hex}`;
    });

    for (let ep = 1; ep <= 550; ep += 1) {
      const block = String(1000 + ep);
      epochRows[String(ep)] = {
        winningTile: 1,
        totalPool: "10",
        rewardPool: "9.4",
        fee: "0.1",
        jackpotBonus: "0",
        isDailyJackpot: false,
        isWeeklyJackpot: false,
        resolvedBlock: block,
      };
      // Miner 0 plays epochs 1..10 (earlier than last 500!), while Miners 1..29 play later epochs
      const player = ep <= 10 ? miners[0]! : miners[((ep - 1) % 29) + 1]!;
      const stake = player === miners[0] ? "200" : String(10 + ((ep - 1) % 29));
      betRows.push({
        epoch: String(ep),
        user: player,
        tileIds: [1],
        amounts: [stake],
        totalAmount: stake,
        totalAmountNum: Number(stake),
        txHash: `0x${ep.toString(16).padStart(64, "0")}`,
        blockNumber: block,
        logIndex: "0",
      });
    }

    storage.upsertEpochMap(epochRows);
    storage.upsertBets(betRows);
    storage.upsertJackpots([
      {
        epoch: "550",
        kind: "daily",
        amount: "5",
        amountNum: 5,
        txHash: `0x${"ab".repeat(32)}`,
        blockNumber: "1550",
        logIndex: "1",
        blockHash: `0x${"cd".repeat(32)}`,
        finalizedAtBlock: "1550",
      },
    ]);
    storage.upsertRewardClaims([
      {
        id: "550-0",
        epoch: "550",
        user: miners[1]!,
        reward: "9.4",
        rewardNum: 9.4,
        winAmount: "9.4",
        nearMissAmount: "0",
        txHash: `0x${"ef".repeat(32)}`,
        blockNumber: "1550",
      },
    ]);
    storage.upsertProtocolFeeFlushes([
      {
        id: "flush-1",
        ownerAmount: "5",
        burnAmount: "2",
        txHash: `0x${"77".repeat(32)}`,
        blockNumber: "1550",
      },
    ]);
    storage.insertChatMessage({
      sender: miners[0]!,
      senderName: "SeasonTester",
      senderAvatar: null,
      text: "Preserved chat message across season prune",
      timestamp: Date.now(),
    });
    storage.upsertChatProfile(miners[0]!, {
      name: "SeasonTester",
      avatar: "miner-1",
      customAvatar: null,
      updatedAt: Date.now(),
    });

    const miningHourCfg = miningHour.normalizeMiningHourConfig({
      enabled: true,
      title: "Peak Mining Hour",
      durationMinutes: 60,
      startsAtIso: new Date().toISOString(),
    });
    storage.setMetaJson(miningHour.MINING_HOUR_META_KEY, miningHourCfg);
    storage.setMetaJson(miningHour.MINING_HOUR_EPOCHS_META_KEY, ["1", "2"]);
    storage.putJsonPath("gamedata/_meta/lastIndexedBlock", "1550");

    // Seed an expired (35 days old) weekly Merkle snapshot alongside fresh week 2
    const now = Date.now();
    const expiredSnap: import("../app/lib/seasonXp").SeasonMerkleSnapshot = {
      week: 1,
      merkleRoot: `0x${"11".repeat(32)}`,
      totalBudgetWei: "100000000000000000000",
      generatedAt: now - 35 * 86_400_000,
      allocations: {
        [miners[0]!.toLowerCase()]: {
          address: miners[0]!,
          amountWei: "100000000000000000000",
          proof: [],
        },
      },
    };
    storage.setMetaJson(seasonXp.SEASON_MERKLE_HISTORY_META_KEY, [expiredSnap]);

    // 3. Authenticate admin cookie and call /api/season-xp GET & POST
    const cookieRes = new NextResponse();
    await issueAdminSession(cookieRes, adminWallet, now);
    const setCookieHeader = cookieRes.headers.get("set-cookie") ?? "";
    const cookiePair = setCookieHeader.split(";")[0] ?? "";
    assert.ok(cookiePair.includes("lore_admin_session="), "Admin session cookie must issue");

    const getRes = await seasonRoute.GET(
      new NextRequest(`http://localhost/api/season-xp?wallet=${miners[0]}`),
    );
    assert.equal(getRes.status, 200);
    const getBody = (await getRes.json()) as {
      activeMiners: number;
      leaderboard: Array<{ address: string; xp: number; roundsPlayed: number }>;
      userSummary: { roundsPlayed: number; xp: number } | null;
      retainedMerkleWeeks: number[];
    };
    assert.equal(getBody.activeMiners, 30, "All 30 miners across 550 epochs must be tracked without .slice(-500)");
    assert.equal(getBody.leaderboard.length, 25, "Display leaderboard remains capped at top 25");
    assert.equal(getBody.userSummary?.roundsPlayed, 10, "Epochs 1..10 (>500 ago) must count in userSummary");
    assert.deepEqual(getBody.retainedMerkleWeeks, [], "Expired >30d Merkle snapshot must not appear in retained weeks");

    // Publish week 2 Merkle snapshot with budget 300 LINEA
    const publishReq = new NextRequest("http://localhost/api/season-xp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: cookiePair,
      },
      body: JSON.stringify({
        week: 2,
        totalBudgetWei: (300n * 10n ** 18n).toString(),
      }),
    });
    const publishRes = await seasonRoute.POST(publishReq);
    assert.equal(publishRes.status, 200);
    const publishJson = (await publishRes.json()) as { recipientsCount: number; week: number; merkleRoot: `0x${string}` };
    assert.equal(publishJson.recipientsCount, 30, "Merkle tree must include all 30 miners, not truncated to top 25");

    // Verify 30th miner (rank 30, beyond top 25) gets a valid Merkle claim & proof via GET /api/season-xp
    const lastMinerGetRes = await seasonRoute.GET(
      new NextRequest(`http://localhost/api/season-xp?wallet=${miners[29]}`),
    );
    assert.equal(lastMinerGetRes.status, 200);
    const lastMinerJson = (await lastMinerGetRes.json()) as {
      userClaim: { week: number; merkleRoot: `0x${string}`; amountWei: string; proof: `0x${string}`[] } | null;
      retainedMerkleWeeks: number[];
    };
    assert.ok(lastMinerJson.userClaim, "Rank 30 miner beyond top-25 must receive Merkle claim allocation");
    const leaf = seasonXp.computeSeasonXpDoubleLeaf(
      2n,
      miners[29]! as `0x${string}`,
      BigInt(lastMinerJson.userClaim!.amountWei),
    );
    assert.ok(
      verifySortedMerkleProof(leaf, lastMinerJson.userClaim!.proof, lastMinerJson.userClaim!.merkleRoot),
      "Rank 30 miner Merkle proof must verify against published Merkle root",
    );
    assert.deepEqual(lastMinerJson.retainedMerkleWeeks, [2], "Only <30d Week 2 snapshot retained");

    // 4. Capture global stats aggregate before post-season DB prune
    const statsBeforePrune = storage.getGlobalStatsAggregate();
    assert.ok(BigInt(statsBeforePrune.totalVolumeWei) > 0n);
    assert.ok(BigInt(statsBeforePrune.totalBurnWei) > 0n);
    assert.equal(statsBeforePrune.resolvedEpochs, 550);

    // Execute post-season prune via /api/season-xp DELETE
    const pruneRes = await seasonRoute.DELETE(
      new NextRequest("http://localhost/api/season-xp", {
        method: "DELETE",
        headers: { cookie: cookiePair },
      }),
    );
    assert.equal(pruneRes.status, 200);
    const pruneJson = (await pruneRes.json()) as import("../server/storage").PruneSeasonDataResult & { status: string };
    assert.equal(pruneJson.status, "ok");
    assert.equal(pruneJson.prunedEpochs, 550);
    assert.equal(pruneJson.prunedBets, 550);
    assert.equal(pruneJson.prunedJackpots, 1);
    assert.equal(pruneJson.prunedRewardClaims, 1);
    assert.equal(pruneJson.prunedFeeFlushes, 1);
    assert.equal(pruneJson.retainedMerkleSnapshots, 1);

    // 5. Verify pruned tables are clean, while global stats, chat, Mining Hour, lastIndexedBlock & <30d Merkle snapshots are intact
    assert.deepEqual(storage.getEpochMap(), {});
    assert.deepEqual(storage.getRecentJackpots(50), []);
    assert.deepEqual(storage.getAllRewardClaims(), []);
    const statsAfterPrune = storage.getGlobalStatsAggregate();
    assert.deepEqual(statsAfterPrune, statsBeforePrune, "Global aggregates must be preserved exactly after season prune");

    const chatMessages = storage.getChatMessages(10);
    assert.equal(chatMessages.length, 1);
    assert.equal(chatMessages[0]?.text, "Preserved chat message across season prune");
    const chatProfile = storage.getChatProfile(miners[0]!);
    assert.equal(chatProfile?.name, "SeasonTester");

    const preservedMiningHour = storage.getMetaJson<import("../app/lib/miningHour").MiningHourConfig>(
      miningHour.MINING_HOUR_META_KEY,
    );
    assert.equal(preservedMiningHour?.enabled, true);
    assert.equal(preservedMiningHour?.title, "Peak Mining Hour");

    const preservedHistory = storage.getMetaJson<Array<{ week: number }>>(seasonXp.SEASON_MERKLE_HISTORY_META_KEY);
    assert.equal(preservedHistory?.length, 1);
    assert.equal(preservedHistory?.[0]?.week, 2);

    // Also verify adding Season 2 data AFTER prune increments preserved baseline rather than wiping it
    storage.upsertEpochMap({
      "551": {
        winningTile: 2,
        totalPool: "10",
        rewardPool: "9.4",
        fee: "0.1",
        jackpotBonus: "0",
        isDailyJackpot: false,
        isWeeklyJackpot: false,
        resolvedBlock: "1551",
      },
    });
    storage.upsertBets([
      {
        epoch: "551",
        user: miners[0]!,
        tileIds: [2],
        amounts: ["10"],
        totalAmount: "10",
        totalAmountNum: 10,
        txHash: `0x${"55".repeat(32)}`,
        blockNumber: "1551",
        logIndex: "0",
      },
    ]);
    const statsSeason2 = storage.getGlobalStatsAggregate();
    assert.equal(statsSeason2.resolvedEpochs, 551, "Archived baseline + 1 new epoch = 551");
    assert.equal(
      BigInt(statsSeason2.totalVolumeWei) - BigInt(statsBeforePrune.totalVolumeWei),
      10n * 10n ** 18n,
      "Archived volume baseline + new bet volume must accumulate cleanly",
    );

    // 6. Verify empty 0-log indexer chunk does not churn Season XP revision, and cross-origin CSRF without Sec-Fetch-Site is rejected
    const leaseToken = "season-xp-test-indexer-lease-token";
    assert.equal(storage.acquireIndexerLease(leaseToken, 60_000), true);
    try {
      storage.setMetaBigInt("lastIndexedBlock", 2000n);
      const seasonRevBefore = storage.getSeasonXpDataRevision();
      const publicRevBefore = storage.getPublicReadModelRevision();
      storage.commitIndexerChunk(
        {
          leaseOwnerToken: leaseToken,
          expectedPreviousBlock: 2000n,
          expectedPreviousBlockHash: null,
          blockNumber: 2010n,
          blockHash: `0x${"ab".repeat(32)}`,
        },
        () => {},
      );
      assert.equal(
        storage.getSeasonXpDataRevision(),
        seasonRevBefore,
        "Empty 0-log indexer chunk must not invalidate Season XP data revision",
      );
      assert.ok(
        BigInt(storage.getPublicReadModelRevision()) > BigInt(publicRevBefore),
        "Chunk cursor advance still updates global-stats public revision once",
      );
    } finally {
      storage.releaseIndexerLease(leaseToken);
    }

    const csrfPostRes = await seasonRoute.POST(
      new NextRequest("http://localhost/api/season-xp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: cookiePair,
          origin: "https://evil.example",
        },
        body: JSON.stringify({ week: 3, totalBudgetWei: "1000" }),
      }),
    );
    assert.equal(csrfPostRes.status, 403, "Cross-origin POST without Sec-Fetch-Site must be blocked with 403");
    const csrfDeleteRes = await seasonRoute.DELETE(
      new NextRequest("http://localhost/api/season-xp", {
        method: "DELETE",
        headers: {
          cookie: cookiePair,
          origin: "https://evil.example",
        },
      }),
    );
    assert.equal(csrfDeleteRes.status, 403, "Cross-origin DELETE without Sec-Fetch-Site must be blocked with 403");

    console.log("test-season-xp-prune: ALL PASSED");
  } finally {
    try {
      (db as unknown as { close?: () => void }).close?.();
    } catch {
      // ignore close errors
    }
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

void main();

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";

const tempDir = mkdtempSync(join(tmpdir(), "lore-wave5-"));
process.env.LORE_DB_PATH = join(tempDir, "wave5.sqlite");

function makeWallet(index: number): `0x${string}` {
  const hex = index.toString(16).padStart(40, "0");
  return `0x${hex}`;
}

function makeTxHash(index: number): `0x${string}` {
  return `0x${index.toString(16).padStart(64, "0")}`;
}

async function main() {
  const dbModule = await import("../server/db");
  const storage = await import("../server/storage");
  const depositsRoute = await import("../app/api/deposits/route");
  const epochsRoute = await import("../app/api/epochs/route");
  const presenceRoute = await import("../app/api/presence/route");
  const { mapDepositEntries } = await import("../app/hooks/useDepositHistory");
  const { computeAchievementStats } = await import("../app/hooks/useAnalyticsAchievements");
  const { achievementDefs, fmtKFloor } = await import("../app/components/analytics/analyticsAchievements");
  const { AnalyticsDepositsPanel } = await import("../app/components/analytics/AnalyticsDepositsPanel");
  const { computeSeasonXpBoard, SEASON_XP_SECONDS_PER_DAY } = await import("../app/lib/seasonXp");
  const { getSharedSeasonXpBoard, invalidateSharedSeasonXpBoardCache } = await import(
    "../app/api/_lib/seasonXpBoardCache"
  );
  const { clearLineaPohCache } = await import("../app/api/_lib/lineaPoh");
  const { normalizeLeaderboardsData } = await import("../app/hooks/useLeaderboards");
  const {
    FUSAKA_TX_GAS_CAP,
    planSafeClaimBatchGas,
    recoverOldActiveBetEpochs,
  } = await import("../app/hooks/useRewardScanner");

  const origFetch = globalThis.fetch;
  const prevPohEnabled = process.env.LINEA_POH_ENABLED;
  const prevPohUrl = process.env.LINEA_POH_API_URL;

  try {
    // -------------------------------------------------------------------------
    // 1. Replay idempotency in upsertBets + >5,000-epoch lifetime achievement stats
    // -------------------------------------------------------------------------
    const USER_VET = makeWallet(0xabc1);
    const epochUpdates: Record<string, {
      winningTile: number;
      totalPool: string;
      rewardPool: string;
      isDailyJackpot: boolean;
      isWeeklyJackpot: boolean;
      resolvedBlock: string;
    }> = {};
    const betRows: Array<{
      epoch: string;
      user: string;
      tileIds: number[];
      amounts: string[];
      totalAmount: string;
      totalAmountNum: number;
      txHash: string;
      blockNumber: string;
      logIndex: string;
    }> = [];

    // Epoch 1: earliest bet LOST (bet tile 1, winning tile 2) -> first_blood must stay FALSE!
    const BASE_BLOCK = 40_000_000;
    epochUpdates["1"] = {
      winningTile: 2,
      totalPool: "100",
      rewardPool: "94",
      isDailyJackpot: false,
      isWeeklyJackpot: false,
      resolvedBlock: String(BASE_BLOCK + 1),
    };
    betRows.push({
      epoch: "1",
      user: USER_VET,
      tileIds: [1],
      amounts: ["10"],
      totalAmount: "10",
      totalAmountNum: 10,
      txHash: makeTxHash(1),
      blockNumber: String(BASE_BLOCK + 1),
      logIndex: "0",
    });

    // Epochs 2..5020: epoch 20 (earliest in 5,000-row truncated window!) wins; epochs 22..26 form 5-win precision streak;
    // epoch 5020 has TWO winning txs that sum to 120,000 LINEA reward (>100k Motherlode achievement);
    // all 25 tiles covered across bets.
    for (let ep = 2; ep <= 5020; ep += 1) {
      const tile = ((ep - 1) % 25) + 1;
      const isWin = ep === 20 || (ep >= 22 && ep <= 26) || ep === 5020;
      const winTile = isWin ? tile : tile === 25 ? 1 : tile + 1;
      const pool = ep === 5020 ? "120000" : "100";
      epochUpdates[String(ep)] = {
        winningTile: winTile,
        totalPool: pool,
        rewardPool: pool,
        isDailyJackpot: false,
        isWeeklyJackpot: false,
        resolvedBlock: String(BASE_BLOCK + ep),
      };

      if (ep === 5020) {
        // Two separate winning bets in epoch 5020 (60k + 60k of the 120k pool -> 120k total win, neither is >=100k alone)
        betRows.push(
          {
            epoch: "5020",
            user: USER_VET,
            tileIds: [tile],
            amounts: ["50"],
            totalAmount: "50",
            totalAmountNum: 50,
            txHash: makeTxHash(502001),
            blockNumber: String(BASE_BLOCK + ep),
            logIndex: "0",
          },
          {
            epoch: "5020",
            user: USER_VET,
            tileIds: [tile],
            amounts: ["50"],
            totalAmount: "50",
            totalAmountNum: 50,
            txHash: makeTxHash(502002),
            blockNumber: String(BASE_BLOCK + ep),
            logIndex: "1",
          },
        );
      } else {
        const tiles = ep % 50 === 0 ? [tile, (tile % 25) + 1] : [tile];
        const perTile = ep % 50 === 0 ? ["5", "5"] : ["10"];
        betRows.push({
          epoch: String(ep),
          user: USER_VET,
          tileIds: tiles,
          amounts: perTile,
          totalAmount: "10",
          totalAmountNum: 10,
          txHash: makeTxHash(ep),
          blockNumber: String(BASE_BLOCK + ep),
          logIndex: "0",
        });
      }
    }

    storage.upsertEpochMap(epochUpdates);
    storage.upsertBets(betRows);
    storage.setMetaNumber("currentEpoch", 5020);

    // Replay exact same rows: seasonXpDataRevision MUST NOT bump on identical replay!
    const xpRevBeforeReplay = storage.getSeasonXpDataRevision();
    const pubRevBeforeReplay = storage.getPublicReadModelRevision();
    storage.upsertBets(betRows.slice(0, 100));
    assert.equal(
      storage.getSeasonXpDataRevision(),
      xpRevBeforeReplay,
      "Idempotent upsertBets replay must not bump seasonXpDataRevision",
    );
    assert.equal(
      storage.getPublicReadModelRevision(),
      pubRevBeforeReplay,
      "Idempotent upsertBets replay must not bump publicReadModelRevision",
    );

    const lifetimeStats = storage.getUserLifetimeAchievementStats(USER_VET);
    assert.equal(lifetimeStats.uniqueEpochsCount, 5020, "Lifetime stats must span all 5020 epochs");
    assert.equal(lifetimeStats.firstBetWon, false, "Authoritative earliest bet lost -> false");
    assert.equal(lifetimeStats.uniqueTilesMask, (1 << 25) - 1, "All 25 tile bits must be recorded");
    assert.equal(lifetimeStats.maxWinStreak, 5, "5-round precision win streak must be detected");
    assert.equal(lifetimeStats.maxReward, 120_000, "Multi-tx win payouts in epoch 5020 must sum to 120,000");

    // Verify /api/deposits returns 5,000-row window + full lifetimeStats
    const depositsResp = await depositsRoute.GET(
      new NextRequest(`http://localhost/api/deposits?user=${USER_VET}&includeRewards=false`),
    );
    assert.equal(depositsResp.status, 200);
    const depositsPayload = (await depositsResp.json()) as {
      deposits: Array<{ epoch: string; tileIds: number[]; totalAmount: string; totalAmountNum: number; txHash: string; blockNumber: string }>;
      firstBetWon?: boolean;
      lifetimeStats?: typeof lifetimeStats;
    };
    assert.equal(depositsPayload.deposits.length, 5000);
    assert.equal(depositsPayload.firstBetWon, undefined);
    assert.equal(depositsPayload.lifetimeStats?.uniqueEpochsCount, 5020);
    assert.equal(depositsPayload.lifetimeStats?.firstBetWon, false);

    // Build DepositEntry window starting at epoch 20/21 where window earliest deposit WON!
    const mappedWindow = mapDepositEntries(depositsPayload.deposits, epochUpdates, {});
    const mergedStats = computeAchievementStats({
      deposits: mappedWindow,
      totalDeposited: depositsPayload.lifetimeStats!.totalDeposited,
      lifetimeStats: depositsPayload.lifetimeStats,
    });
    assert.equal(mergedStats.firstBetWon, false, "first_blood must NOT false-unlock on truncated 5000-row window");
    assert.equal(mergedStats.uniqueEpochsCount, 5020);
    assert.equal(mergedStats.uniqueTilesCount, 25);

    const defById = new Map(achievementDefs.map((d) => [d.id, d]));
    assert.equal(defById.get("first_blood")!.unlocked(mergedStats), false);
    assert.equal(defById.get("epochs_1000")!.unlocked(mergedStats), true);
    assert.equal(defById.get("grid_master")!.unlocked(mergedStats), true);
    assert.equal(defById.get("winstreak_5")!.unlocked(mergedStats), true);
    assert.equal(defById.get("jackpot_100k")!.unlocked(mergedStats), true);

    // Verify epochs_10k reachability when lifetimeStats reports 10,000 epochs
    const stats10k = computeAchievementStats({
      deposits: [],
      totalDeposited: 100_000,
      lifetimeStats: { ...lifetimeStats, uniqueEpochsCount: 10_000 },
    });
    assert.equal(defById.get("epochs_10k")!.unlocked(stats10k), true);

    // Verify fmtKFloor & near-threshold / snowball clamping
    assert.equal(fmtKFloor(999.9), "999");
    assert.equal(fmtKFloor(999_999), "999.9k");
    const nearStats = {
      ...mergedStats,
      maxSingleBet: 999.9,
      totalDeposited: 999_999,
      maxRewardToEpochBetRatio: 4.98,
      maxReward: 10,
    };
    assert.equal(defById.get("single_1k")!.unlocked(nearStats), false);
    assert.equal(defById.get("single_1k")!.progress(nearStats), "999/1k");
    assert.equal(defById.get("bankroll_1m")!.unlocked(nearStats), false);
    assert.equal(defById.get("bankroll_1m")!.progress(nearStats), "999.9k/1M");
    assert.equal(defById.get("multiplier_5x")!.unlocked(nearStats), false);
    assert.equal(defById.get("multiplier_5x")!.progress(nearStats), "4.9/5");
    // Snowball clamp check: maxReward == maxSingleBet -> locked & not >100%
    const eqSnowball = { ...mergedStats, maxSingleBet: 50, maxReward: 50 };
    assert.equal(defById.get("snowball")!.unlocked(eqSnowball), false);
    assert.notEqual(defById.get("snowball")!.progress(eqSnowball), "50/50");
    const wonSnowball = { ...mergedStats, maxSingleBet: 10, maxReward: 500 };
    assert.equal(defById.get("snowball")!.unlocked(wonSnowball), true);
    assert.equal(defById.get("snowball")!.progress(wonSnowball), "10/10");

    // -------------------------------------------------------------------------
    // 2. Near-Miss split + pure win achievements + standing-order composite keys
    // -------------------------------------------------------------------------
    const splitMapped = mapDepositEntries(
      [
        {
          epoch: "6001",
          tileIds: [7, 8], // 7 wins, 8 is orthogonal neighbor!
          amounts: ["10", "5"],
          totalAmount: "15",
          totalAmountNum: 15,
          txHash: makeTxHash(6001),
          blockNumber: "70001",
        },
        {
          epoch: "6002",
          tileIds: [2], // adjacent to winningTile 7 -> pure near-miss
          amounts: ["10"],
          totalAmount: "10",
          totalAmountNum: 10,
          txHash: makeTxHash(6002),
          blockNumber: "70002",
        },
      ],
      {
        "6001": { winningTile: 7, rewardPool: "500" },
        "6002": { winningTile: 7, rewardPool: "500" },
      },
      {
        "6001": {
          reward: "120",
          winReward: "100",
          nearMissReward: "20",
          winningTile: 7,
          rewardPool: "500",
          winningTilePool: "50",
          userWinningAmount: "10",
          adjacentUserStake: "5",
        },
        "6002": {
          reward: "25",
          winReward: "0",
          nearMissReward: "25",
          winningTile: 7,
          rewardPool: "500",
          winningTilePool: "50",
          userWinningAmount: "10",
          adjacentUserStake: "10",
        },
      },
    );
    assert.equal(splitMapped[0]!.epoch, "6002");
    assert.equal(splitMapped[0]!.winReward, null);
    assert.equal(splitMapped[0]!.nearMissReward, 25);
    assert.equal(splitMapped[1]!.winReward, 100);
    assert.equal(splitMapped[1]!.nearMissReward, 20);
    assert.equal(splitMapped[1]!.reward, 120);

    // Pure achievement stats must exclude near-miss from maxReward & multiplier
    const nearMissAchStats = computeAchievementStats({
      deposits: splitMapped,
      totalDeposited: 25,
    });
    assert.equal(nearMissAchStats.maxReward, 100, "Near-miss must not inflate maxReward above 100");
    assert.equal(nearMissAchStats.winsCount, 1);

    // Standing-order shared txHash across epochs + Near-Miss UI render check
    const sharedStandingTx = makeTxHash(9999);
    const standingRows = [
      { ...splitMapped[0]!, epoch: "6010", txHash: sharedStandingTx, blockNumber: "70010", blockNumberNum: 70010 },
      { ...splitMapped[1]!, epoch: "6011", txHash: sharedStandingTx, blockNumber: "70011", blockNumberNum: 70011 },
    ];
    const depositsHtml = renderToStaticMarkup(
      React.createElement(AnalyticsDepositsPanel, {
        hasWallet: true,
        deposits: standingRows,
        depositsError: null,
        depositsLoading: false,
        depositsRefreshing: false,
        depositsMetadataLoading: false,
        depositsLastLoadedAt: Date.now(),
        depositReadState: {
          freshness: "partial",
          coverage: "partial",
          indexedThroughBlock: "70011",
          lastUpdatedAt: Date.now(),
        },
        newDepositIds: new Set([`6010:${sharedStandingTx}`]),
        onLoadDeposits: () => undefined,
        onRefreshDeposits: () => undefined,
        showMore: () => undefined,
        totalDeposited: 25,
        visibleCount: 2,
        visibleDeposits: standingRows,
        hasMore: false,
      }),
    );
    assert.match(depositsHtml, /Near-Miss/);
    assert.match(depositsHtml, /1 near-miss/);
    assert.match(depositsHtml, /\+25\.00 LINEA/);
    assert.match(depositsHtml, /\+100\.00 LINEA/);
    assert.match(depositsHtml, /\+20\.00 Near-Miss/);

    // -------------------------------------------------------------------------
    // 3. Season XP UTC calendar-day streaks, rewardPool === "0" bug, & PoH >500 miners
    // -------------------------------------------------------------------------
    const USER_DAY = makeWallet(0xdd01);
    const day0 = 1_767_225_600; // 2026-01-01T00:00:00Z
    const blockTs = new Map<number, number>([
      [100, day0 + 3600],
      [110, day0 + SEASON_XP_SECONDS_PER_DAY + 3600],
      [120, day0 + 2 * SEASON_XP_SECONDS_PER_DAY + 3600],
    ]);
    const utcBoard = computeSeasonXpBoard({
      epochs: {
        "1": { winningTile: 1, totalPool: "10000", rewardPool: "0", isDailyJackpot: false, isWeeklyJackpot: false, resolvedBlock: "100" },
        "2": { winningTile: 1, totalPool: "10000", rewardPool: "0", isDailyJackpot: false, isWeeklyJackpot: false, resolvedBlock: "110" },
        "3": { winningTile: 1, totalPool: "10000", rewardPool: "0", isDailyJackpot: false, isWeeklyJackpot: false, resolvedBlock: "120" },
      },
      bets: [
        { epoch: "1", user: USER_DAY, tileIds: [1], amounts: ["10"], totalAmount: "10", totalAmountNum: 10, txHash: makeTxHash(7001), blockNumber: "100" },
        { epoch: "2", user: USER_DAY, tileIds: [1], amounts: ["10"], totalAmount: "10", totalAmountNum: 10, txHash: makeTxHash(7002), blockNumber: "110" },
        { epoch: "3", user: USER_DAY, tileIds: [1], amounts: ["10"], totalAmount: "10", totalAmountNum: 10, txHash: makeTxHash(7003), blockNumber: "120" },
      ],
      targetAddress: USER_DAY,
      blockTimestamps: blockTs,
    });
    assert.equal(utcBoard.userSummary?.streakDays, 3, "UTC calendar-day buckets must count 3 consecutive days across variable block speeds");
    assert.equal(utcBoard.userSummary?.rareHits, 0, "rewardPool === '0' must NOT fall back to totalPool for 5x rareHits");

    // 600+ miners PoH resolution (verify unsorted 500-miner cutoff is gone!)
    const { SEASON_START_EPOCH_META_KEY } = await import("../app/api/_lib/seasonXpBoardCache");
    storage.setMetaNumber(SEASON_START_EPOCH_META_KEY, 7001);
    const pohEpochs: Record<string, { winningTile: number; totalPool: string; rewardPool: string; isDailyJackpot: boolean; isWeeklyJackpot: boolean; resolvedBlock: string }> = {
      "7001": { winningTile: 1, totalPool: "6000", rewardPool: "5640", isDailyJackpot: false, isWeeklyJackpot: false, resolvedBlock: "500" },
    };
    const pohBets: Array<{ epoch: string; user: string; tileIds: number[]; amounts: string[]; totalAmount: string; totalAmountNum: number; txHash: string; blockNumber: string; logIndex: string }> = [];
    for (let idx = 1; idx <= 600; idx += 1) {
      pohBets.push({
        epoch: "7001",
        user: makeWallet(0x10000 + idx),
        tileIds: [2],
        amounts: [idx === 580 ? "1000" : "10"],
        totalAmount: idx === 580 ? "1000" : "10",
        totalAmountNum: idx === 580 ? 1000 : 10,
        txHash: makeTxHash(0x80000 + idx),
        blockNumber: "500",
        logIndex: String(idx),
      });
    }
    storage.upsertEpochMap(pohEpochs);
    storage.upsertBets(pohBets);

    const target580 = makeWallet(0x10000 + 580).toLowerCase();
    process.env.LINEA_POH_ENABLED = "true";
    process.env.LINEA_POH_API_URL = "https://poh-api.linea.invalid/poh/v2";
    clearLineaPohCache();
    invalidateSharedSeasonXpBoardCache();

    let pohCheckedCount = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      pohCheckedCount += 1;
      const url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
      return new Response(url.toLowerCase().endsWith(target580) ? "true" : "false", { status: 200 });
    }) as typeof fetch;

    const board600 = await getSharedSeasonXpBoard("rev-600", 500_000, {
      forceFresh: true,
      resolveBlockTimestamp: async () => day0 + 500,
    });
    assert.equal(board600.activeMiners, 600);
    assert.equal(pohCheckedCount, 600, "All 600 unique miners must be resolved (no 500 cutoff)");
    assert.equal(board600.userSummaryByWallet.get(target580)?.verifiedHuman, true);
    assert.equal(board600.userSummaryByWallet.get(target580)?.pohMultiplier, 1.25);

    globalThis.fetch = origFetch;
    if (prevPohEnabled === undefined) delete process.env.LINEA_POH_ENABLED;
    else process.env.LINEA_POH_ENABLED = prevPohEnabled;
    if (prevPohUrl === undefined) delete process.env.LINEA_POH_API_URL;
    else process.env.LINEA_POH_API_URL = prevPohUrl;
    storage.setMetaNumber(SEASON_START_EPOCH_META_KEY, 1);
    invalidateSharedSeasonXpBoardCache();

    // -------------------------------------------------------------------------
    // 4. Leaderboards verifiedHuman, RewardScanner >5000 epochs, EIP-7825 gas cap, & API cache revisions
    // -------------------------------------------------------------------------
    const normalizedLb = normalizeLeaderboardsData({
      biggestSingleWin: [
        { rank: 1, address: USER_VET, name: "Miner", verifiedHuman: true, value: "500", valueNum: 500 },
      ],
      whales: [
        { rank: 1, address: USER_VET, verifiedHuman: true, value: "1000", valueNum: 1000 },
      ],
    });
    assert.equal(normalizedLb.biggestSingleWin[0]?.verifiedHuman, true);
    assert.equal(normalizedLb.whales[0]?.verifiedHuman, true);

    // EIP-7825 Fusaka < 16M gas cap
    assert.equal(FUSAKA_TX_GAS_CAP, 16_000_000n);
    const overCapBatch = planSafeClaimBatchGas(16_500_000n, 64);
    assert.equal(overCapBatch.splitBatch, true, "Oversized batch must split cleanly before sending");
    assert.ok(overCapBatch.gas < 16_000_000n);
    const singleCap = planSafeClaimBatchGas(16_500_000n, 1);
    assert.equal(singleCap.splitBatch, false);
    assert.ok(singleCap.gas < 16_000_000n);

    // RewardScanner >5,000-epoch _activeBets recovery (Phase 1 candidates + Phase 2 BatchBetPlaced logs)
    const recoveredViaCandidates = await recoverOldActiveBetEpochs({
      userAddress: USER_VET,
      minEpoch: 5001n,
      activeBetTotal: 42_000n,
      existingEpochs: new Set(),
      publicClient: {
        multicall: async () => [{ status: "success", result: [42_000n, 0n] }],
      },
      fetchImpl: async () =>
        new Response(JSON.stringify({ epochs: [12], hasMore: false, nextCursor: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    });
    assert.deepEqual(recoveredViaCandidates, [{ epoch: "12", amountWei: "42000" }]);

    const { CONTRACT_DEPLOY_BLOCK } = await import("../app/lib/constants");
    const recoveredViaLogs = await recoverOldActiveBetEpochs({
      userAddress: USER_VET,
      minEpoch: 5001n,
      activeBetTotal: 7_777n,
      existingEpochs: new Set(),
      publicClient: {
        getBlockNumber: async () => CONTRACT_DEPLOY_BLOCK + 10_000n,
        getLogs: async () => [{ args: { epoch: 9n } }],
        multicall: async () => [{ status: "success", result: [0n, 7_777n] }],
      },
      fetchImpl: async () => new Response("{}", { status: 503 }),
    });
    assert.deepEqual(recoveredViaLogs, [{ epoch: "9", amountWei: "7777" }]);

    // /api/epochs & /api/presence revision cache invalidation
    storage.setMetaNumber("currentEpoch", 7100);
    storage.upsertEpochMap({
      "7099": {
        winningTile: 0,
        totalPool: "50",
        rewardPool: "0",
        isDailyJackpot: false,
        isWeeklyJackpot: false,
        resolvedBlock: String(BASE_BLOCK + 7099),
      },
    });
    const epResp1 = await epochsRoute.GET(new NextRequest("http://localhost/api/epochs?epochs=7099"));
    assert.equal(epResp1.status, 200);
    const epJson1 = (await epResp1.json()) as { epochs: Record<string, { winningTile: number }> };
    assert.equal(epJson1.epochs["7099"]?.winningTile ?? 0, 0);

    const presResp1 = await presenceRoute.GET(new NextRequest("http://localhost/api/presence"));
    assert.equal(presResp1.status, 200);

    // Resolve epoch 7099 immediately and verify both cached routes pick up the new public_read_model_revision
    storage.upsertEpochMap({
      "7099": {
        winningTile: 14,
        totalPool: "50",
        rewardPool: "47",
        isDailyJackpot: false,
        isWeeklyJackpot: false,
        resolvedBlock: String(BASE_BLOCK + 7100),
      },
    });
    const epResp2 = await epochsRoute.GET(new NextRequest("http://localhost/api/epochs?epochs=7099"));
    assert.equal(epResp2.status, 200);
    const epJson2 = (await epResp2.json()) as { epochs: Record<string, { winningTile: number }> };
    assert.equal(epJson2.epochs["7099"]?.winningTile, 14, "/api/epochs cache must invalidate on public_read_model_revision bump");

    const presResp2 = await presenceRoute.GET(new NextRequest("http://localhost/api/presence"));
    assert.equal(presResp2.status, 200);
    const presJson2 = (await presResp2.json()) as { recentTiles?: Array<{ epoch: string; tileId: number }> };
    assert.equal(presJson2.recentTiles?.[0]?.epoch, "7099");
    assert.equal(presJson2.recentTiles?.[0]?.tileId, 14, "/api/presence cache must invalidate on public_read_model_revision bump");

    console.log(
      JSON.stringify({
        status: "pass",
        checks: [
          "upsertBets_idempotency",
          "lifetime_stats_5020_epochs",
          "near_miss_split_and_ui",
          "season_xp_utc_days_and_600_poh",
          "leaderboards_verifiedHuman",
          "eip7825_gas_cap",
          "reward_scanner_old_active_bet",
          "api_epochs_presence_revision_cache",
        ],
      }),
    );
  } finally {
    globalThis.fetch = origFetch;
    if (prevPohEnabled === undefined) delete process.env.LINEA_POH_ENABLED;
    else process.env.LINEA_POH_ENABLED = prevPohEnabled;
    if (prevPohUrl === undefined) delete process.env.LINEA_POH_API_URL;
    else process.env.LINEA_POH_API_URL = prevPohUrl;
    dbModule.closeDatabaseGracefully();
    rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

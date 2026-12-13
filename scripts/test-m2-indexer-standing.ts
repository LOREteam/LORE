import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { encodeAbiParameters, encodeEventTopics, parseUnits, type Log } from "viem";
import { GAME_EVENTS_ABI } from "../config/generated/lineaOreV11Abi";
import type { UserActivityType } from "../server/storage";

const USER_A = "0x1111111111111111111111111111111111111111" as const;
const USER_B = "0x2222222222222222222222222222222222222222" as const;
const USER_C = "0x3333333333333333333333333333333333333333" as const;
const CONTRACT_ADDR = "0x7ac83443b19c1673358ee994ad3e945757c43647" as const;

function txHashFor(tag: number): `0x${string}` {
  return `0x${tag.toString(16).padStart(64, "0")}`;
}

function makeLog<TName extends string>(params: {
  eventName: TName;
  args: Record<string, unknown>;
  txHash: `0x${string}`;
  blockNumber: bigint;
  logIndex: number;
}): Log {
  const abiEvent = GAME_EVENTS_ABI.find(
    (entry) => entry.type === "event" && entry.name === params.eventName,
  );
  if (!abiEvent || abiEvent.type !== "event") {
    throw new Error(`Event ${params.eventName} not found in GAME_EVENTS_ABI`);
  }
  const topics = encodeEventTopics({
    abi: GAME_EVENTS_ABI,
    eventName: params.eventName as never,
    args: params.args as never,
  });
  const nonIndexedInputs = abiEvent.inputs.filter((input) => !input.indexed);
  const data = nonIndexedInputs.length > 0
    ? encodeAbiParameters(
        nonIndexedInputs,
        nonIndexedInputs.map((input) => params.args[input.name!]),
      )
    : "0x";
  return {
    address: CONTRACT_ADDR,
    blockHash: txHashFor(9000 + Number(params.blockNumber)),
    blockNumber: params.blockNumber,
    data,
    logIndex: params.logIndex,
    removed: false,
    topics: topics as [`0x${string}`, ...`0x${string}`[]],
    transactionHash: params.txHash,
    transactionIndex: 0,
  };
}

function seedLegacyDbWithThreeActivityTypes(dbPath: string, scope: string) {
  const legacyDb = new DatabaseSync(dbPath);
  try {
    legacyDb.exec(`
      CREATE TABLE scoped_user_activity (
        scope TEXT NOT NULL,
        event_id TEXT NOT NULL,
        user TEXT NOT NULL,
        activity_type TEXT NOT NULL CHECK(activity_type IN (
          'bet', 'reward_claim', 'reward_batch_claim'
        )),
        epoch INTEGER,
        amount TEXT NOT NULL,
        amount_num REAL NOT NULL,
        tx_hash TEXT NOT NULL,
        block_number INTEGER NOT NULL,
        PRIMARY KEY(scope, event_id)
      );
      CREATE INDEX idx_scoped_user_activity_scope_user_block
        ON scoped_user_activity(scope, user, block_number DESC, event_id DESC);
      CREATE INDEX idx_scoped_user_activity_scope_block
        ON scoped_user_activity(scope, block_number DESC, event_id DESC);
      CREATE INDEX idx_scoped_user_activity_scope_epoch
        ON scoped_user_activity(scope, epoch DESC);
    `);
    const tx1 = txHashFor(1);
    const tx2 = txHashFor(2);
    const tx3 = txHashFor(3);
    legacyDb.prepare(`
      INSERT INTO scoped_user_activity(
        scope, event_id, user, activity_type, epoch, amount, amount_num, tx_hash, block_number
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(scope, `1_${tx1}_0`, USER_A, "bet", 1, "1", 1, tx1, 10);
    legacyDb.prepare(`
      INSERT INTO scoped_user_activity(
        scope, event_id, user, activity_type, epoch, amount, amount_num, tx_hash, block_number
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(scope, `${tx2}:0`, USER_A, "reward_claim", 1, "2", 2, tx2, 11);
    legacyDb.prepare(`
      INSERT INTO scoped_user_activity(
        scope, event_id, user, activity_type, epoch, amount, amount_num, tx_hash, block_number
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(scope, `${tx3}:0`, USER_A, "reward_batch_claim", null, "3", 3, tx3, 12);
  } finally {
    (legacyDb as unknown as { close(): void }).close();
  }
}

async function main() {
  const tempRoot = mkdtempSync(join(tmpdir(), "lore-m2-standing-"));
  const tempDbPath = join(tempRoot, "m2-test.sqlite");
  process.env.LORE_DB_PATH = tempDbPath;
  process.env.NEXT_PUBLIC_LINEA_NETWORK = "sepolia";
  process.env.LINEA_NETWORK = "sepolia";
  process.env.NEXT_PUBLIC_CONTRACT_ADDRESS = CONTRACT_ADDR;
  process.env.INDEXER_FINALITY_BLOCKS = "2";
  process.env.INDEXER_NO_AUTORUN = "1";

  const scope = `sepolia:${CONTRACT_ADDR}`;
  seedLegacyDbWithThreeActivityTypes(tempDbPath, scope);

  const { db } = await import("../server/db");
  const storage = await import("../server/storage");
  const indexer = await import("./indexer");
  const seasonXp = await import("../app/lib/seasonXp");
  const { createIndexerRpcWorkBudget } = await import("./indexerSafety");

  const owner = randomUUID();
  try {
    // =========================================================================
    // 1. Legacy scoped_user_activity migration & 10 activity types
    // =========================================================================
    const migratedSql = db.prepare(`
      SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'scoped_user_activity'
    `).get() as { sql?: string } | undefined;
    assert.ok(migratedSql?.sql, "scoped_user_activity table must exist");
    for (const type of [
      "bet",
      "reward_claim",
      "reward_batch_claim",
      "bets_reinvested",
      "season_reward_claim",
      "standing_order_placed",
      "standing_order_cancelled",
      "standing_order_settled",
      "vault_deposit",
      "vault_withdraw",
    ] as const) {
      assert.ok(
        migratedSql.sql.includes(`'${type}'`),
        `migrated CHECK constraint must allow ${type}`,
      );
    }
    const migratedIndexes = db.prepare(`
      SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'scoped_user_activity'
    `).all() as Array<{ name: string }>;
    const idxSet = new Set(migratedIndexes.map((r) => r.name));
    assert.ok(idxSet.has("idx_scoped_user_activity_scope_user_block"));
    assert.ok(idxSet.has("idx_scoped_user_activity_scope_block"));
    assert.ok(idxSet.has("idx_scoped_user_activity_scope_epoch"));

    const legacyPage = storage.getUserActivityPage(USER_A, { limit: 64 });
    assert.equal(legacyPage.rows.length, 3, "legacy activity rows must be preserved after migration");

    const allTenTypes: UserActivityType[] = [
      "bet",
      "reward_claim",
      "reward_batch_claim",
      "bets_reinvested",
      "season_reward_claim",
      "standing_order_placed",
      "standing_order_cancelled",
      "standing_order_settled",
      "vault_deposit",
      "vault_withdraw",
    ];
    storage.upsertUserActivity(
      allTenTypes.map((activityType, i) => ({
        eventId: activityType === "bet"
          ? `2_${txHashFor(100 + i)}_${i}`
          : `${txHashFor(100 + i)}:${i}`,
        user: USER_B,
        activityType,
        ...(activityType === "bet" ? { epoch: "2" } : {}),
        amount: String(i + 1),
        amountNum: i + 1,
        txHash: txHashFor(100 + i),
        blockNumber: String(20 + i),
      })),
    );
    const userBPage = storage.getUserActivityPage(USER_B, { limit: 64 });
    assert.equal(userBPage.rows.length, 10, "all 10 activity types must insert and read cleanly");

    // Clean up test rows via prune before indexer pipeline tests
    storage.pruneSeasonData();

    // =========================================================================
    // 2. Task #2: ClaimedAll / VaultWithdrawn separation in claimAndWithdraw()
    // =========================================================================
    const txClaimAndWithdraw = txHashFor(201);
    const txZeroRewardWithdraw = txHashFor(202);
    const txPlainClaimAll = txHashFor(203);
    const txVaultDeposit = txHashFor(204);
    const txVaultWithdraw = txHashFor(205);

    const task2Logs: Log[] = [
      // claimAndWithdraw() with RewardClaimed(3+1) + RewardClaimed(2+0) + VaultWithdrawn(106) + ClaimedAll(106)
      makeLog({
        eventName: "RewardClaimed",
        args: { epoch: 1n, user: USER_A, winAmount: parseUnits("3", 18), nearMissAmount: parseUnits("1", 18) },
        txHash: txClaimAndWithdraw,
        blockNumber: 50n,
        logIndex: 0,
      }),
      makeLog({
        eventName: "RewardClaimed",
        args: { epoch: 2n, user: USER_A, winAmount: parseUnits("2", 18), nearMissAmount: 0n },
        txHash: txClaimAndWithdraw,
        blockNumber: 50n,
        logIndex: 1,
      }),
      makeLog({
        eventName: "VaultWithdrawn",
        args: { user: USER_A, amount: parseUnits("106", 18) },
        txHash: txClaimAndWithdraw,
        blockNumber: 50n,
        logIndex: 2,
      }),
      makeLog({
        eventName: "ClaimedAll",
        args: { user: USER_A, totalAmount: parseUnits("106", 18) },
        txHash: txClaimAndWithdraw,
        blockNumber: 50n,
        logIndex: 3,
      }),
      // claimAndWithdraw() with ZERO RewardClaimed: VaultWithdrawn(50) + ClaimedAll(50)
      makeLog({
        eventName: "VaultWithdrawn",
        args: { user: USER_A, amount: parseUnits("50", 18) },
        txHash: txZeroRewardWithdraw,
        blockNumber: 51n,
        logIndex: 0,
      }),
      makeLog({
        eventName: "ClaimedAll",
        args: { user: USER_A, totalAmount: parseUnits("50", 18) },
        txHash: txZeroRewardWithdraw,
        blockNumber: 51n,
        logIndex: 1,
      }),
      // plain claimAll() without VaultWithdrawn
      makeLog({
        eventName: "RewardClaimed",
        args: { epoch: 3n, user: USER_A, winAmount: parseUnits("5", 18), nearMissAmount: 0n },
        txHash: txPlainClaimAll,
        blockNumber: 52n,
        logIndex: 0,
      }),
      makeLog({
        eventName: "ClaimedAll",
        args: { user: USER_A, totalAmount: parseUnits("5", 18) },
        txHash: txPlainClaimAll,
        blockNumber: 52n,
        logIndex: 1,
      }),
      // plain deposit & withdraw
      makeLog({
        eventName: "VaultDeposited",
        args: { user: USER_A, amount: parseUnits("25", 18) },
        txHash: txVaultDeposit,
        blockNumber: 53n,
        logIndex: 0,
      }),
      makeLog({
        eventName: "VaultWithdrawn",
        args: { user: USER_A, amount: parseUnits("12", 18) },
        txHash: txVaultWithdraw,
        blockNumber: 54n,
        logIndex: 0,
      }),
    ];

    const parsedTask2 = indexer.processIndexerLogs(task2Logs, 54n);
    indexer.writeParsedIndexerLogs(parsedTask2);

    const userAActivity = storage.getUserActivityPage(USER_A, { limit: 64 }).rows;
    const byTxAndType = (txHash: string, type: UserActivityType) =>
      userAActivity.find((row) => row.txHash === txHash && row.activityType === type);

    assert.equal(
      byTxAndType(txClaimAndWithdraw, "reward_batch_claim")?.amount,
      "6",
      "claimAndWithdraw() reward_batch_claim must sum only same-tx RewardClaimed amounts",
    );
    assert.equal(
      byTxAndType(txClaimAndWithdraw, "vault_withdraw")?.amount,
      "100",
      "claimAndWithdraw() vault_withdraw must record net principal/refunds (106 - 6 = 100)",
    );
    assert.equal(
      byTxAndType(txClaimAndWithdraw, "reward_claim"),
      undefined,
      "per-epoch reward_claim activity must remain suppressed inside ClaimedAll tx",
    );
    assert.equal(
      byTxAndType(txZeroRewardWithdraw, "reward_batch_claim"),
      undefined,
      "claimAndWithdraw() with zero RewardClaimed must NOT emit reward_batch_claim",
    );
    assert.equal(
      byTxAndType(txZeroRewardWithdraw, "vault_withdraw")?.amount,
      "50",
      "claimAndWithdraw() with zero RewardClaimed must still emit vault_withdraw for principal",
    );
    assert.equal(
      byTxAndType(txPlainClaimAll, "reward_batch_claim")?.amount,
      "5",
      "plain claimAll() must record reward_batch_claim",
    );
    assert.equal(
      byTxAndType(txPlainClaimAll, "vault_withdraw"),
      undefined,
      "plain claimAll() must NOT emit vault_withdraw",
    );
    assert.equal(byTxAndType(txVaultDeposit, "vault_deposit")?.amount, "25");
    assert.equal(byTxAndType(txVaultWithdraw, "vault_withdraw")?.amount, "12");

    const batchClaimsMeta = storage.readJsonPath<Record<string, Record<string, unknown>>>("gamedata/batchClaims");
    assert.equal(batchClaimsMeta?.[`${txZeroRewardWithdraw}_1`]?.totalAmount, "0");
    assert.equal(batchClaimsMeta?.[`${txZeroRewardWithdraw}_1`]?.epochsClaimed, 0);
    assert.equal(batchClaimsMeta?.[`${txClaimAndWithdraw}_3`]?.viaClaimAndWithdraw, true);

    const vaultEventsUserA = storage.getVaultEvents(USER_A, 20);
    assert.equal(vaultEventsUserA.length, 4);
    const claimWithdrawVaultEvent = vaultEventsUserA.find((ev) => ev.txHash === txClaimAndWithdraw);
    assert.equal(claimWithdrawVaultEvent?.viaClaimAndWithdraw, true);
    assert.equal(claimWithdrawVaultEvent?.claimedRewardAmount, "6");
    assert.equal(claimWithdrawVaultEvent?.principalAmount, "100");
    assert.equal(storage.getAllRewardClaims().length, 3, "raw per-epoch reward claims remain intact");

    // =========================================================================
    // 3. Task #9a: Standing orders full lifecycle, reorg, prune & downstream consumers
    // =========================================================================
    storage.pruneSeasonData();
    assert.equal(storage.acquireIndexerLease(owner, 60_000), true);
    storage.setMetaNumber("currentEpoch", 10);

    const txPlaceOrderA = txHashFor(301);
    const placeOrderALogIndex = 2;
    // Tiles 1 and 5 -> mask = (1 << 0) | (1 << 4) = 17
    const placeLogA = makeLog({
      eventName: "StandingOrderPlaced",
      args: {
        user: USER_A,
        startEpoch: 10n,
        endEpoch: 15n,
        tileMask: 17,
        amountPerTile: parseUnits("2", 18),
        totalCost: parseUnits("24", 18), // 6 epochs * 2 tiles * 2 LINEA
      },
      txHash: txPlaceOrderA,
      blockNumber: 100n,
      logIndex: placeOrderALogIndex,
    });

    const parsedPlaceA = indexer.processIndexerLogs([placeLogA], 100n);
    indexer.writeParsedIndexerLogs(parsedPlaceA);

    assert.equal(storage.getStandingOrdersForUser(USER_A).length, 1);
    assert.equal(storage.getActiveStandingOrdersForEpoch(10).length, 1);
    assert.equal(storage.getActiveStandingOrdersForEpoch(15).length, 1);
    assert.equal(storage.getActiveStandingOrdersForEpoch(16).length, 0);

    // Only epoch 10 is materialized while currentEpoch === 10
    const userABets1 = storage.getUserBetsMap(USER_A);
    const canonicalBet10Id = `10_${txPlaceOrderA}_${placeOrderALogIndex}`;
    assert.deepEqual(Object.keys(userABets1), [canonicalBet10Id]);
    assert.equal(userABets1[canonicalBet10Id]?.logIndex, String(placeOrderALogIndex));
    assert.equal(userABets1[canonicalBet10Id]?.blockNumber, "100");
    assert.deepEqual(userABets1[canonicalBet10Id]?.tileIds, [1, 5]);
    assert.equal(
      storage.getGlobalStatsAggregate().totalVolumeWei,
      parseUnits("4", 18).toString(),
      "active standing order must count only active epoch 10 volume (4 LINEA), not all 6 epochs",
    );
    const tileSummary10 = storage.getEpochTileSummary(10);
    assert.equal(tileSummary10.tileUserCounts[0], 1);
    assert.equal(tileSummary10.tileUserCounts[4], 1);
    assert.equal(tileSummary10.tilePoolsWei[0], parseUnits("2", 18));
    assert.equal(tileSummary10.tilePoolsWei[4], parseUnits("2", 18));

    // Resolve epoch 10 (nearMissPool === 0) and advance currentEpoch to 11
    const txResolve10 = txHashFor(302);
    const resolve10Log = makeLog({
      eventName: "EpochResolved",
      args: {
        epoch: 10n,
        winningTile: 1,
        totalPool: parseUnits("4", 18),
        rewardPool: parseUnits("3.76", 18),
        nearMissPool: 0n,
        treasuryFee: parseUnits("0.24", 18),
        isSurgeJackpot: false,
        isGrandJackpot: false,
        nearMissTotalStake: 0n,
        winningTilePool: parseUnits("2", 18),
      },
      txHash: txResolve10,
      blockNumber: 120n,
      logIndex: 0,
    });
    const parsedResolve10 = indexer.processIndexerLogs([resolve10Log], 120n);
    assert.equal(
      parsedResolve10.epochs.get("10")?.nearMissTotalStake,
      "0",
      "EpochResolved with nearMissPool == 0 must set nearMissTotalStake = '0' synchronously",
    );
    indexer.writeParsedIndexerLogs(parsedResolve10);
    storage.setMetaNumber("currentEpoch", 11);

    const userABets2 = storage.getUserBetsMap(USER_A);
    const canonicalBet11Id = `11_${txPlaceOrderA}_${placeOrderALogIndex}`;
    assert.deepEqual(Object.keys(userABets2).sort(), [canonicalBet10Id, canonicalBet11Id]);
    assert.equal(userABets2[canonicalBet10Id]?.blockNumber, "120", "resolved epoch must adopt resolvedBlock");
    assert.equal(userABets2[canonicalBet11Id]?.blockNumber, "100", "active epoch must use placement block");
    assert.deepEqual(storage.getUserParticipatingEpochs(USER_A), [11, 10]);
    assert.equal(storage.getBetRowsByEpochs([10, 11]).length, 2);
    assert.equal(storage.getGlobalStatsAggregate().totalVolumeWei, parseUnits("8", 18).toString());

    // Downstream leaderboard & Season XP must see standing order user
    const leaderboard = storage.getLeaderboardReadModel();
    assert.equal(leaderboard.whales[0]?.address, USER_A);
    const xpBoard = seasonXp.computeSeasonXpBoard({
      epochs: storage.getEpochMap(),
      bets: storage.getAllBetRows(),
      targetAddress: USER_A,
    });
    const userAXp = xpBoard.allMiners.find((m) => m.address.toLowerCase() === USER_A);
    assert.ok(userAXp && userAXp.roundsPlayed === 2 && userAXp.wins === 1);

    // Solo-standing current epoch cancellation at epoch 11 (block 130)
    const txCancelSolo = txHashFor(303);
    const cancelSoloLog = makeLog({
      eventName: "StandingOrderCancelled",
      args: {
        user: USER_A,
        cancelledFromEpoch: 11n,
        refundedAmount: parseUnits("20", 18),
        withdrawnToWallet: false,
      },
      txHash: txCancelSolo,
      blockNumber: 130n,
      logIndex: 1,
    });
    indexer.writeParsedIndexerLogs(indexer.processIndexerLogs([cancelSoloLog], 130n));

    assert.deepEqual(
      Object.keys(storage.getUserBetsMap(USER_A)),
      [canonicalBet10Id],
      "solo-standing cancel at epoch 11 must delete epoch 11 from scoped_bets",
    );
    assert.equal(
      storage.getUserActivityPage(USER_A, { limit: 64 }).rows.some((r) => r.eventId === canonicalBet11Id),
      false,
      "solo-standing cancel must also remove epoch 11 'bet' activity row",
    );
    assert.equal(
      storage.getUserActivityPage(USER_A, { limit: 64 }).rows.some((r) => r.activityType === "standing_order_cancelled"),
      true,
    );
    assert.equal(
      storage.getGlobalStatsAggregate().totalVolumeWei,
      parseUnits("4", 18).toString(),
      "solo-standing cancel must decrement globalStatsAggregate volume",
    );

    // StandingOrderSettled + same-tx RewardClaimed suppresses duplicate reward_claim activity
    const txSettleOrder = txHashFor(304);
    indexer.writeParsedIndexerLogs(
      indexer.processIndexerLogs(
        [
          makeLog({
            eventName: "RewardClaimed",
            args: { epoch: 10n, user: USER_A, winAmount: parseUnits("3.76", 18), nearMissAmount: 0n },
            txHash: txSettleOrder,
            blockNumber: 135n,
            logIndex: 0,
          }),
          makeLog({
            eventName: "StandingOrderSettled",
            args: { user: USER_A, fromEpoch: 10n, toEpoch: 10n, totalSettled: parseUnits("3.76", 18) },
            txHash: txSettleOrder,
            blockNumber: 135n,
            logIndex: 1,
          }),
        ],
        135n,
      ),
    );
    const settleActivity = storage.getUserActivityPage(USER_A, { limit: 64 }).rows.filter(
      (r) => r.txHash === txSettleOrder,
    );
    assert.deepEqual(
      settleActivity.map((r) => r.activityType),
      ["standing_order_settled"],
      "StandingOrderSettled tx must suppress duplicate reward_claim activity",
    );
    assert.equal(storage.getAllRewardClaims().length, 1, "raw reward claim must still be persisted");

    // Reorg rollback test: create checkpoint at block 125, rollback to 125 (before solo cancel)
    storage.setMetaBigInt("lastIndexedBlock", 0n);
    storage.commitIndexerChunk(
      {
        leaseOwnerToken: owner,
        expectedPreviousBlock: 0n,
        expectedPreviousBlockHash: null,
        blockNumber: 125n,
        blockHash: txHashFor(8001),
      },
      () => {},
    );
    storage.rollbackIndexerToBlock(125n, txHashFor(8001), owner);
    assert.equal(
      storage.getStandingOrdersForUser(USER_A)[0]?.cancelledFromEpoch,
      null,
      "rollback before cancellation must clear cancelledFromEpoch",
    );
    assert.deepEqual(
      Object.keys(storage.getUserBetsMap(USER_A)).sort(),
      [canonicalBet10Id, canonicalBet11Id],
      "rollback before solo cancellation must re-materialize epoch 11",
    );
    assert.equal(storage.getGlobalStatsAggregate().totalVolumeWei, parseUnits("8", 18).toString());

    // Idempotent replay of placement and resolution must not duplicate rows or drift volume
    indexer.writeParsedIndexerLogs(indexer.processIndexerLogs([placeLogA, resolve10Log], 120n));
    assert.equal(Object.keys(storage.getUserBetsMap(USER_A)).length, 2);
    assert.equal(storage.getGlobalStatsAggregate().totalVolumeWei, parseUnits("8", 18).toString());

    // Non-solo standing-order cancel (USER_B places 20..23, currentEpoch=21, cancelledFromEpoch=22)
    storage.setMetaNumber("currentEpoch", 21);
    const txPlaceB = txHashFor(310);
    const txCancelB = txHashFor(311);
    indexer.writeParsedIndexerLogs(
      indexer.processIndexerLogs(
        [
          makeLog({
            eventName: "StandingOrderPlaced",
            args: {
              user: USER_B,
              startEpoch: 20n,
              endEpoch: 23n,
              tileMask: 1, // tile 1
              amountPerTile: parseUnits("1", 18),
              totalCost: parseUnits("4", 18),
            },
            txHash: txPlaceB,
            blockNumber: 126n,
            logIndex: 0,
          }),
          makeLog({
            eventName: "StandingOrderCancelled",
            args: {
              user: USER_B,
              cancelledFromEpoch: 22n,
              refundedAmount: parseUnits("2", 18),
              withdrawnToWallet: true,
            },
            txHash: txCancelB,
            blockNumber: 127n,
            logIndex: 0,
          }),
        ],
        127n,
      ),
    );
    assert.deepEqual(
      storage.getUserParticipatingEpochs(USER_B),
      [21, 20],
      "non-solo cancellation from epoch 22 must retain epochs 20..21 and exclude 22..23",
    );

    // Season prune (maxEpoch: 10): epoch 10 archived, order A clamped to startEpoch=11, never re-materialized
    const pruneResult = storage.pruneSeasonData({ maxEpoch: 10 });
    assert.equal(pruneResult.prunedEpochs, 1);
    assert.equal(storage.getStandingOrdersForUser(USER_A)[0]?.startEpoch, 11);
    storage.setMetaNumber("currentEpoch", 22);
    assert.equal(
      storage.getUserParticipatingEpochs(USER_A).includes(10),
      false,
      "pruned epoch 10 must NEVER re-materialize on subsequent currentEpoch updates",
    );

    // Rollback before placement (to block 95): removes order A and all its materialized bets
    storage.rollbackIndexerToBlock(95n, null, owner);
    assert.equal(storage.getStandingOrdersForUser(USER_A).length, 0);
    assert.deepEqual(storage.getUserBetsMap(USER_A), {});
    assert.equal(storage.releaseIndexerLease(owner), true);

    // =========================================================================
    // 4. Task #9a & #23b: BetsReinvested, SeasonRewardClaimed & nearMissTotalStake
    // =========================================================================
    storage.pruneSeasonData();
    const txReinvest = txHashFor(401);
    const txSeasonClaim = txHashFor(402);
    const txEpochNearMiss = txHashFor(403);

    const parsedTask4 = indexer.processIndexerLogs(
      [
        makeLog({
          eventName: "RewardClaimed",
          args: { epoch: 5n, user: USER_C, winAmount: parseUnits("3", 18), nearMissAmount: 0n },
          txHash: txReinvest,
          blockNumber: 200n,
          logIndex: 0,
        }),
        makeLog({
          eventName: "BatchBetPlaced",
          args: {
            user: USER_C,
            epoch: 30n,
            tileMask: 3, // tiles 1, 2
            amountPerTile: parseUnits("2", 18),
            totalAmount: parseUnits("4", 18),
          },
          txHash: txReinvest,
          blockNumber: 200n,
          logIndex: 1,
        }),
        makeLog({
          eventName: "BetsReinvested",
          args: {
            user: USER_C,
            epoch: 30n,
            claimedUsed: parseUnits("3", 18),
            totalBetCost: parseUnits("4", 18),
          },
          txHash: txReinvest,
          blockNumber: 200n,
          logIndex: 2,
        }),
        makeLog({
          eventName: "SeasonRewardClaimed",
          args: {
            week: 2n,
            user: USER_C,
            amount: parseUnits("15", 18),
          },
          txHash: txSeasonClaim,
          blockNumber: 201n,
          logIndex: 0,
        }),
        makeLog({
          eventName: "EpochResolved",
          args: {
            epoch: 30n,
            winningTile: 1,
            totalPool: parseUnits("20", 18),
            rewardPool: parseUnits("17", 18),
            nearMissPool: parseUnits("2", 18),
            treasuryFee: parseUnits("1", 18),
            isSurgeJackpot: false,
            isGrandJackpot: false,
            nearMissTotalStake: 0n,
            winningTilePool: parseUnits("10", 18),
          },
          txHash: txEpochNearMiss,
          blockNumber: 202n,
          logIndex: 0,
        }),
      ],
      202n,
    );

    assert.equal(
      parsedTask4.epochs.get("30")?.nearMissTotalStake,
      undefined,
      "non-zero nearMissPool with zero log stake must await populateEpochNearMissTotalStake",
    );

    // V11.7 EpochResolved carrying non-zero nearMissTotalStake populates it synchronously without extra RPC
    const parsedV117NearMiss = indexer.processIndexerLogs(
      [
        makeLog({
          eventName: "EpochResolved",
          args: {
            epoch: 31n,
            winningTile: 1,
            totalPool: parseUnits("20", 18),
            rewardPool: parseUnits("17", 18),
            nearMissPool: parseUnits("2", 18),
            treasuryFee: parseUnits("1", 18),
            isSurgeJackpot: false,
            isGrandJackpot: false,
            nearMissTotalStake: parseUnits("8.5", 18),
            winningTilePool: parseUnits("10", 18),
          },
          txHash: txHashFor(404),
          blockNumber: 203n,
          logIndex: 0,
        }),
      ],
      203n,
    );
    assert.equal(
      parsedV117NearMiss.epochs.get("31")?.nearMissTotalStake,
      "8.5",
      "V11.7 EpochResolved must populate nearMissTotalStake directly from event log",
    );

    const budget = createIndexerRpcWorkBudget({
      maxRpcCalls: 100,
      maxLogs: 1000,
      maxLogsPerResponse: 1000,
      maxSplitNodes: 10,
      maxElapsedMs: 10_000,
    });
    await indexer.populateEpochNearMissTotalStake(
      parsedTask4.epochs,
      202n,
      budget,
      async (epochKeys) => {
        assert.deepEqual(epochKeys, [30n]);
        return [
          {
            status: "success",
            result: [
              parseUnits("20", 18),
              parseUnits("17", 18),
              parseUnits("2", 18),
              parseUnits("12.5", 18),
            ],
          },
        ];
      },
    );
    assert.equal(parsedTask4.epochs.get("30")?.nearMissTotalStake, "12.5");

    indexer.writeParsedIndexerLogs(parsedTask4);

    // No duplicate bet in scoped_bets, and no duplicate 'bet' in scoped_user_activity
    assert.equal(Object.keys(storage.getUserBetsMap(USER_C)).length, 1);
    const userCActivity = storage.getUserActivityPage(USER_C, { limit: 64 }).rows;
    assert.deepEqual(
      userCActivity.map((r) => ({ type: r.activityType, amount: r.amount })),
      [
        { type: "season_reward_claim", amount: "15" },
        { type: "bets_reinvested", amount: "4" },
        { type: "reward_claim", amount: "3" },
      ],
    );
    assert.equal(storage.getReinvestEvents(USER_C).length, 1);
    assert.equal(storage.getSeasonRewardClaims(USER_C).length, 1);
    assert.equal(storage.getEpochMap()["30"]?.nearMissTotalStake, "12.5");

    console.log("M2 indexer & standing-order regression tests passed");
  } finally {
    (db as unknown as { close(): void }).close();
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

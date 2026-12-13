import { getAddress } from "viem";
import {
  computeWinningAmountWei,
  formatLineaWeiDisplayNumber,
  normalizeTileAmounts,
} from "../../app/lib/tokenAmountMath";
import { prepareCached } from "../db";
import {
  type BetStorageRow,
  CURRENT_STORAGE_SCOPE,
  type EpochStorageRow,
  type FeeFlushStorageRow,
  type IndexerEventCategory,
  type JackpotStorageRow,
  type JsonMap,
  MAX_INDEXER_EVENT_ID_LENGTH,
  PRUNED_THROUGH_EPOCH_META_KEY,
  type RewardClaimStorageRow,
  SCOPED_BETS_TABLE,
  SCOPED_EPOCHS_TABLE,
  SCOPED_INDEXER_EVENTS_TABLE,
  SCOPED_JACKPOTS_TABLE,
  SCOPED_PROTOCOL_FEE_FLUSHES_TABLE,
  SCOPED_REWARD_CLAIMS_TABLE,
  SCOPED_STANDING_ORDERS_TABLE,
  SCOPED_USER_ACTIVITY_TABLE,
  USER_ACTIVITY_TYPES,
  type UserActivityPage,
  type UserActivityStorageRow,
  type UserActivityType,
  boolToInt,
  bumpPublicReadModelRevision,
  bumpSeasonXpDataRevision,
  didStatementChangeRow,
  getMetaNumber,
  intToBool,
  isSafePositiveInteger,
  normalizeIndexerBlockHash,
  normalizeIndexerLogIndex,
  normalizePageLimit,
  normalizeWallet,
  parseAmountWei,
  parseGlobalStatsAmountWei,
  parseJsonArray,
  parseSafeNonNegativeIntegerString,
  parseSafePositiveIntegerString,
  runInTransaction,
  stringifyBoundedIndexerEventPayload,
} from "./core";
import {
  ensureGlobalStatsAggregateReadyInTransaction,
  finalizeGlobalStatsAggregateAfterRawMutationInTransaction,
  getCanonicalLastIndexedBlock,
} from "./globalStats";
import {
  ensureLeaderboardReadModelReadyInTransaction,
  finalizeLeaderboardReadModelAfterRawMutationInTransaction,
  markLeaderboardEpochDirtyInTransaction,
} from "./leaderboard";
import { syncStandingOrderBetsInTransaction } from "./standingOrders";

export function getRecentEpochs(limit = 50): Record<string, EpochStorageRow> {
  const safeLimit = normalizePageLimit(limit, 50, 500);
  const rows = prepareCached(`
    SELECT epoch, winning_tile, total_pool, reward_pool, fee, jackpot_bonus,
           near_miss_pool, near_miss_total_stake, is_daily_jackpot, is_weekly_jackpot, resolved_block
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ?
    ORDER BY epoch DESC
    LIMIT ?
  `).all(CURRENT_STORAGE_SCOPE, safeLimit) as Array<Record<string, unknown>>;

  const map: Record<string, EpochStorageRow> = {};
  for (const row of rows) {
    const epoch = String(row.epoch);
    map[epoch] = {
      winningTile: Number(row.winning_tile ?? 0),
      totalPool: String(row.total_pool ?? "0"),
      rewardPool: String(row.reward_pool ?? "0"),
      fee: row.fee == null ? undefined : String(row.fee),
      jackpotBonus: row.jackpot_bonus == null ? undefined : String(row.jackpot_bonus),
      nearMissPool: row.near_miss_pool == null ? undefined : String(row.near_miss_pool),
      nearMissTotalStake: row.near_miss_total_stake == null ? undefined : String(row.near_miss_total_stake),
      isDailyJackpot: intToBool(row.is_daily_jackpot),
      isWeeklyJackpot: intToBool(row.is_weekly_jackpot),
      resolvedBlock: row.resolved_block == null ? undefined : String(row.resolved_block),
    };
  }
  return map;
}

export function getEpochMapByIds(epochIds: number[]) {
  const normalizedIds = [...new Set(
    epochIds.filter(isSafePositiveInteger),
  )];
  if (normalizedIds.length === 0) {
    return {} as Record<string, EpochStorageRow>;
  }

  const map: Record<string, EpochStorageRow> = {};
  const chunkSize = 400;
  for (let offset = 0; offset < normalizedIds.length; offset += chunkSize) {
    const slice = normalizedIds.slice(offset, offset + chunkSize);
    const rows = prepareCached(`
      SELECT epoch, winning_tile, total_pool, reward_pool, fee, jackpot_bonus,
             near_miss_pool, near_miss_total_stake, is_daily_jackpot, is_weekly_jackpot, resolved_block
      FROM ${SCOPED_EPOCHS_TABLE}
      WHERE scope = ? AND epoch IN (SELECT value FROM json_each(?))
      ORDER BY epoch ASC
    `).all(CURRENT_STORAGE_SCOPE, JSON.stringify(slice)) as Array<Record<string, unknown>>;

    for (const row of rows) {
      const epoch = String(row.epoch);
      map[epoch] = {
        winningTile: Number(row.winning_tile ?? 0),
        totalPool: String(row.total_pool ?? "0"),
        rewardPool: String(row.reward_pool ?? "0"),
        fee: row.fee == null ? undefined : String(row.fee),
        jackpotBonus: row.jackpot_bonus == null ? undefined : String(row.jackpot_bonus),
        nearMissPool: row.near_miss_pool == null ? undefined : String(row.near_miss_pool),
        nearMissTotalStake: row.near_miss_total_stake == null ? undefined : String(row.near_miss_total_stake),
        isDailyJackpot: intToBool(row.is_daily_jackpot),
        isWeeklyJackpot: intToBool(row.is_weekly_jackpot),
        resolvedBlock: row.resolved_block == null ? undefined : String(row.resolved_block),
      };
    }
  }
  return map;
}

export function upsertEpochMap(rows: Record<string, EpochStorageRow>) {
  const entries = Object.entries(rows);
  if (entries.length === 0) return;

  const existingStatement = prepareCached(`
    SELECT 1 AS present
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ? AND epoch = ?
  `);
  const statement = prepareCached(`
    INSERT INTO ${SCOPED_EPOCHS_TABLE}(
      scope, epoch, winning_tile, total_pool, reward_pool, fee, jackpot_bonus,
      near_miss_pool, near_miss_total_stake, is_daily_jackpot, is_weekly_jackpot, resolved_block
    )
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope, epoch) DO UPDATE SET
      winning_tile = excluded.winning_tile,
      total_pool = excluded.total_pool,
      reward_pool = excluded.reward_pool,
      fee = excluded.fee,
      jackpot_bonus = excluded.jackpot_bonus,
      near_miss_pool = COALESCE(excluded.near_miss_pool, ${SCOPED_EPOCHS_TABLE}.near_miss_pool),
      near_miss_total_stake = COALESCE(excluded.near_miss_total_stake, ${SCOPED_EPOCHS_TABLE}.near_miss_total_stake),
      is_daily_jackpot = excluded.is_daily_jackpot,
      is_weekly_jackpot = excluded.is_weekly_jackpot,
      resolved_block = COALESCE(excluded.resolved_block, ${SCOPED_EPOCHS_TABLE}.resolved_block)
    WHERE ${SCOPED_EPOCHS_TABLE}.resolved_block IS NULL
       OR (excluded.resolved_block IS NOT NULL AND excluded.resolved_block >= ${SCOPED_EPOCHS_TABLE}.resolved_block)
  `);

  runInTransaction(() => {
    const readiness = ensureGlobalStatsAggregateReadyInTransaction();
    const leaderboardReadiness = ensureLeaderboardReadModelReadyInTransaction();
    let changed = false;
    let epochCountDelta = 0;
    for (const [epoch, row] of entries) {
      const epochNumber = parseSafePositiveIntegerString(epoch);
      const resolvedBlockNumber = row.resolvedBlock == null
        ? null
        : parseSafeNonNegativeIntegerString(row.resolvedBlock);
      if (epochNumber === null) continue;
      const existed = existingStatement.get(CURRENT_STORAGE_SCOPE, epochNumber) !== undefined;
      const accepted = didStatementChangeRow(statement.run(
        CURRENT_STORAGE_SCOPE,
        epochNumber,
        row.winningTile,
        row.totalPool,
        row.rewardPool,
        row.fee ?? null,
        row.jackpotBonus ?? null,
        row.nearMissPool ?? null,
        row.nearMissTotalStake ?? null,
        boolToInt(row.isDailyJackpot),
        boolToInt(row.isWeeklyJackpot),
        resolvedBlockNumber,
      ));
      if (accepted) {
        markLeaderboardEpochDirtyInTransaction(epochNumber);
        if (!existed) epochCountDelta += 1;
      }
      changed = accepted || changed;
    }
    const aggregateChanged = finalizeGlobalStatsAggregateAfterRawMutationInTransaction(
      { epochCount: epochCountDelta },
      changed,
    );
    const leaderboardChanged = finalizeLeaderboardReadModelAfterRawMutationInTransaction(changed);
    if (changed) {
      bumpSeasonXpDataRevision();
    }
    if (aggregateChanged || leaderboardChanged || readiness.needsRevisionBump || leaderboardReadiness.needsRevisionBump) {
      bumpPublicReadModelRevision();
    }
    syncStandingOrderBetsInTransaction();
  }, "epochs");
}

export function buildIndexerBetIdentity(
  epoch: string,
  txHash: string,
  blockNumber: string,
  logIndex?: unknown,
) {
  const normalizedHash = txHash.toLowerCase().trim();
  const legacyId = /^0x[0-9a-f]{64}$/.test(normalizedHash)
    ? `${epoch}_${normalizedHash}`
    : `${epoch}_nohash_${blockNumber}`;
  if (logIndex === undefined) {
    return { id: legacyId, legacyId };
  }
  const normalizedLogIndex = normalizeIndexerLogIndex(logIndex);
  if (normalizedLogIndex === null) return null;
  return {
    id: `${legacyId}_${normalizedLogIndex}`,
    legacyId,
  };
}

function readCanonicalBetLogIndex(row: Record<string, unknown>) {
  const id = String(row.id ?? "");
  const identity = buildIndexerBetIdentity(
    String(row.epoch ?? "0"),
    String(row.tx_hash ?? ""),
    String(row.block_number ?? "0"),
  );
  if (identity === null) return null;
  const prefix = `${identity.legacyId}_`;
  if (!id.startsWith(prefix)) return null;
  const normalizedLogIndex = normalizeIndexerLogIndex(id.slice(prefix.length));
  if (normalizedLogIndex === null || id !== `${identity.legacyId}_${normalizedLogIndex}`) {
    return null;
  }
  return normalizedLogIndex;
}

function mapBetRows(rows: Array<Record<string, unknown>>) {
  const map: Record<string, Omit<BetStorageRow, "user">> = {};
  for (const row of rows) {
    const id = String(row.id ?? "");
    if (!id) continue;
    const logIndex = readCanonicalBetLogIndex(row);
    map[id] = {
      epoch: String(row.epoch ?? "0"),
      tileIds: parseJsonArray<number>(row.tile_ids_json),
      amounts: parseJsonArray<string>(row.amounts_json),
      totalAmount: String(row.total_amount ?? "0"),
      totalAmountNum: Number(row.total_amount_num ?? 0),
      txHash: String(row.tx_hash ?? ""),
      blockNumber: String(row.block_number ?? "0"),
      ...(logIndex === null ? {} : { logIndex }),
    };
  }
  return map;
}

export function getUserBetsMap(user: string, limit?: number) {
  const normalized = normalizeWallet(user);
  const rows = (
    limit
      ? prepareCached(`
          SELECT id, epoch, tile_ids_json, amounts_json, total_amount, total_amount_num, tx_hash, block_number
          FROM ${SCOPED_BETS_TABLE}
          WHERE scope = ? AND user = ?
          ORDER BY epoch DESC, block_number DESC, id DESC
          LIMIT ?
        `).all(CURRENT_STORAGE_SCOPE, normalized, limit)
      : prepareCached(`
          SELECT id, epoch, tile_ids_json, amounts_json, total_amount, total_amount_num, tx_hash, block_number
          FROM ${SCOPED_BETS_TABLE}
          WHERE scope = ? AND user = ?
          ORDER BY epoch DESC, block_number DESC, id DESC
        `).all(CURRENT_STORAGE_SCOPE, normalized)
  ) as Array<Record<string, unknown>>;

  return mapBetRows(rows);
}

export function getUserEarliestBetWon(user: string): boolean {
  const normalized = normalizeWallet(user);
  if (!normalized) return false;
  const row = prepareCached(`
    SELECT b.tile_ids_json AS tile_ids_json, e.winning_tile AS winning_tile
    FROM ${SCOPED_BETS_TABLE} AS b
    LEFT JOIN ${SCOPED_EPOCHS_TABLE} AS e
      ON e.scope = b.scope AND e.epoch = b.epoch
    WHERE b.scope = ? AND b.user = ?
    ORDER BY b.epoch ASC, b.block_number ASC, b.id ASC
    LIMIT 1
  `).get(CURRENT_STORAGE_SCOPE, normalized) as Record<string, unknown> | undefined;
  if (!row) return false;
  const winningTile = Number(row.winning_tile ?? 0);
  if (!Number.isInteger(winningTile) || winningTile < 1) return false;
  const tileIds = parseJsonArray<number>(row.tile_ids_json);
  return tileIds.includes(winningTile);
}

export interface UserLifetimeAchievementStats {
  totalDeposited: number;
  maxSingleBet: number;
  maxEpochSpend: number;
  totalTilesPicked: number;
  uniqueTilesMask: number;
  multiTileBets: number;
  uniqueEpochsCount: number;
  winsCount: number;
  lossesCount: number;
  maxWinStreak: number;
  maxReward: number;
  maxRewardToEpochBetRatio: number;
  firstBetWon: boolean | null;
}

const LIFETIME_TILE_POOL_QUERY_CHUNK_SIZE = 400;

export function getUserLifetimeAchievementStats(user: string): UserLifetimeAchievementStats {
  const normalized = normalizeWallet(user);
  if (!normalized) {
    return {
      totalDeposited: 0,
      maxSingleBet: 0,
      maxEpochSpend: 0,
      totalTilesPicked: 0,
      uniqueTilesMask: 0,
      multiTileBets: 0,
      uniqueEpochsCount: 0,
      winsCount: 0,
      lossesCount: 0,
      maxWinStreak: 0,
      maxReward: 0,
      maxRewardToEpochBetRatio: 0,
      firstBetWon: null,
    };
  }

  const betRows = prepareCached(`
    SELECT b.epoch AS epoch,
           b.tile_ids_json AS tile_ids_json,
           b.amounts_json AS amounts_json,
           b.total_amount AS total_amount,
           e.winning_tile AS winning_tile,
           e.reward_pool AS reward_pool
    FROM ${SCOPED_BETS_TABLE} AS b
    LEFT JOIN ${SCOPED_EPOCHS_TABLE} AS e
      ON e.scope = b.scope AND e.epoch = b.epoch
    WHERE b.scope = ? AND b.user = ?
    ORDER BY b.epoch ASC, b.block_number ASC, b.id ASC
  `).all(CURRENT_STORAGE_SCOPE, normalized) as Array<Record<string, unknown>>;

  const claimRows = prepareCached(`
    SELECT epoch, reward, win_amount
    FROM ${SCOPED_REWARD_CLAIMS_TABLE}
    WHERE scope = ? AND user = ?
  `).all(CURRENT_STORAGE_SCOPE, normalized) as Array<Record<string, unknown>>;

  const claimsWinWeiByEpoch = new Map<number, bigint>();
  for (const claim of claimRows) {
    const epochNum = Number(claim.epoch ?? 0);
    if (!isSafePositiveInteger(epochNum)) continue;
    const hasExplicitWinAmount =
      claim.win_amount !== undefined &&
      claim.win_amount !== null &&
      String(claim.win_amount).trim() !== "";
    const winWei = hasExplicitWinAmount
      ? parseAmountWei(claim.win_amount)
      : parseAmountWei(claim.reward);
    if (winWei > 0n) {
      claimsWinWeiByEpoch.set(epochNum, (claimsWinWeiByEpoch.get(epochNum) ?? 0n) + winWei);
    }
  }

  let totalDepositedWei = 0n;
  let maxSingleBetWei = 0n;
  let totalTilesPicked = 0;
  let uniqueTilesMask = 0;
  let multiTileBets = 0;
  let firstBetWon: boolean | null = null;

  const epochOrder: number[] = [];
  const epochSpendWei = new Map<number, bigint>();
  const epochTiles = new Map<number, Set<number>>();
  const resolvedEpochMeta = new Map<number, { winningTile: number; rewardPoolWei: bigint }>();
  const epochWon = new Set<number>();
  const epochUserWinningWei = new Map<number, bigint>();

  for (let index = 0; index < betRows.length; index += 1) {
    const row = betRows[index];
    const epochNum = Number(row.epoch ?? 0);
    if (!isSafePositiveInteger(epochNum)) continue;

    const totalAmountStr = String(row.total_amount ?? "0");
    const betTotalWei = parseAmountWei(totalAmountStr);
    totalDepositedWei += betTotalWei;

    if (!epochSpendWei.has(epochNum)) {
      epochOrder.push(epochNum);
    }
    epochSpendWei.set(epochNum, (epochSpendWei.get(epochNum) ?? 0n) + betTotalWei);

    const rawTileIds = parseJsonArray<number>(row.tile_ids_json);
    const rawAmounts = row.amounts_json ? parseJsonArray<string>(row.amounts_json) : undefined;
    const normalizedBet = normalizeTileAmounts(rawTileIds, rawAmounts, totalAmountStr);
    const uniqueRowTiles = normalizedBet.tileIds;
    for (const perTileAmount of normalizedBet.amounts) {
      const tileAmountWei = parseAmountWei(perTileAmount);
      if (tileAmountWei > maxSingleBetWei) {
        maxSingleBetWei = tileAmountWei;
      }
    }
    if (normalizedBet.amounts.length === 0 && betTotalWei > maxSingleBetWei) {
      maxSingleBetWei = betTotalWei;
    }

    totalTilesPicked += uniqueRowTiles.length;
    if (uniqueRowTiles.length > 1) {
      multiTileBets += 1;
    }

    let tileSet = epochTiles.get(epochNum);
    if (!tileSet) {
      tileSet = new Set<number>();
      epochTiles.set(epochNum, tileSet);
    }
    for (const tileId of uniqueRowTiles) {
      tileSet.add(tileId);
      uniqueTilesMask |= 1 << (tileId - 1);
    }

    const winningTile = Number(row.winning_tile ?? 0);
    const isResolved = Number.isInteger(winningTile) && winningTile >= 1 && winningTile <= 25;
    if (index === 0) {
      firstBetWon = isResolved ? uniqueRowTiles.includes(winningTile) : null;
    }

    if (isResolved) {
      if (!resolvedEpochMeta.has(epochNum)) {
        resolvedEpochMeta.set(epochNum, {
          winningTile,
          rewardPoolWei: parseAmountWei(row.reward_pool),
        });
      }
      if (uniqueRowTiles.includes(winningTile)) {
        epochWon.add(epochNum);
        const winAmountWei = computeWinningAmountWei(rawTileIds, rawAmounts, winningTile, totalAmountStr);
        if (winAmountWei > 0n) {
          epochUserWinningWei.set(epochNum, (epochUserWinningWei.get(epochNum) ?? 0n) + winAmountWei);
        }
      }
    }
  }

  let maxEpochSpendWei = 0n;
  for (const spendWei of epochSpendWei.values()) {
    if (spendWei > maxEpochSpendWei) maxEpochSpendWei = spendWei;
  }

  let lossesCount = 0;
  for (const epochNum of resolvedEpochMeta.keys()) {
    if (!epochWon.has(epochNum)) {
      lossesCount += 1;
    }
  }

  let maxWinStreak = 0;
  let currentStreak = 0;
  for (const epochNum of epochOrder) {
    if (!resolvedEpochMeta.has(epochNum)) continue;
    const uniqueTilesInEpoch = epochTiles.get(epochNum)?.size ?? 0;
    const isPrecisionRound = uniqueTilesInEpoch > 0 && uniqueTilesInEpoch <= 4;
    if (isPrecisionRound && epochWon.has(epochNum)) {
      currentStreak += 1;
      if (currentStreak > maxWinStreak) {
        maxWinStreak = currentStreak;
      }
    } else {
      currentStreak = 0;
    }
  }

  const unclaimedWinningEpochs: number[] = [];
  for (const epochNum of epochWon) {
    if (claimsWinWeiByEpoch.has(epochNum)) continue;
    const meta = resolvedEpochMeta.get(epochNum);
    if (meta && meta.rewardPoolWei > 0n && (epochUserWinningWei.get(epochNum) ?? 0n) > 0n) {
      unclaimedWinningEpochs.push(epochNum);
    }
  }

  const winningTilePoolWeiByEpoch = new Map<number, bigint>();
  for (let offset = 0; offset < unclaimedWinningEpochs.length; offset += LIFETIME_TILE_POOL_QUERY_CHUNK_SIZE) {
    const chunk = unclaimedWinningEpochs.slice(offset, offset + LIFETIME_TILE_POOL_QUERY_CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(", ");
    const poolRows = prepareCached(`
      SELECT epoch, tile_ids_json, amounts_json, total_amount
      FROM ${SCOPED_BETS_TABLE}
      WHERE scope = ? AND epoch IN (${placeholders})
    `).all(CURRENT_STORAGE_SCOPE, ...chunk) as Array<Record<string, unknown>>;

    for (const poolRow of poolRows) {
      const epochNum = Number(poolRow.epoch ?? 0);
      const meta = resolvedEpochMeta.get(epochNum);
      if (!meta) continue;
      const tileIds = parseJsonArray<number>(poolRow.tile_ids_json);
      if (!tileIds.includes(meta.winningTile)) continue;
      const amounts = poolRow.amounts_json ? parseJsonArray<string>(poolRow.amounts_json) : undefined;
      const winningWei = computeWinningAmountWei(
        tileIds,
        amounts,
        meta.winningTile,
        String(poolRow.total_amount ?? "0"),
      );
      if (winningWei > 0n) {
        winningTilePoolWeiByEpoch.set(epochNum, (winningTilePoolWeiByEpoch.get(epochNum) ?? 0n) + winningWei);
      }
    }
  }

  let maxRewardWei = 0n;
  let maxRewardRatioScaled = 0n;
  for (const epochNum of epochWon) {
    let epochRewardWei = claimsWinWeiByEpoch.get(epochNum) ?? 0n;
    if (epochRewardWei <= 0n) {
      const meta = resolvedEpochMeta.get(epochNum);
      const userWinWei = epochUserWinningWei.get(epochNum) ?? 0n;
      const tilePoolWei = winningTilePoolWeiByEpoch.get(epochNum) ?? 0n;
      if (meta && meta.rewardPoolWei > 0n && userWinWei > 0n && tilePoolWei >= userWinWei && tilePoolWei > 0n) {
        epochRewardWei = (meta.rewardPoolWei * userWinWei) / tilePoolWei;
      }
    }
    if (epochRewardWei <= 0n) continue;
    if (epochRewardWei > maxRewardWei) {
      maxRewardWei = epochRewardWei;
    }
    const spendWei = epochSpendWei.get(epochNum) ?? 0n;
    if (spendWei > 0n) {
      const ratioScaled = (epochRewardWei * 1_000_000n) / spendWei;
      if (ratioScaled > maxRewardRatioScaled) {
        maxRewardRatioScaled = ratioScaled;
      }
    }
  }

  const maxRewardToEpochBetRatio =
    maxRewardRatioScaled > BigInt(Number.MAX_SAFE_INTEGER)
      ? Number.MAX_SAFE_INTEGER / 1_000_000
      : Number(maxRewardRatioScaled) / 1_000_000;

  return {
    totalDeposited: formatLineaWeiDisplayNumber(totalDepositedWei),
    maxSingleBet: formatLineaWeiDisplayNumber(maxSingleBetWei),
    maxEpochSpend: formatLineaWeiDisplayNumber(maxEpochSpendWei),
    totalTilesPicked,
    uniqueTilesMask,
    multiTileBets,
    uniqueEpochsCount: epochOrder.length,
    winsCount: epochWon.size,
    lossesCount,
    maxWinStreak,
    maxReward: formatLineaWeiDisplayNumber(maxRewardWei),
    maxRewardToEpochBetRatio,
    firstBetWon,
  };
}

function collectStandingOrderParticipatingEpochs(
  normalizedUser: string,
  options: { beforeEpoch?: number | null; maxCollect?: number } = {},
): number[] {
  const orders = prepareCached(`
    SELECT start_epoch, end_epoch, cancelled_from_epoch
    FROM ${SCOPED_STANDING_ORDERS_TABLE}
    WHERE scope = ? AND user = ?
    ORDER BY end_epoch DESC, start_epoch DESC
  `).all(CURRENT_STORAGE_SCOPE, normalizedUser) as Array<{
    start_epoch?: unknown;
    end_epoch?: unknown;
    cancelled_from_epoch?: unknown;
  }>;
  if (orders.length === 0) return [];

  const currentEpochMeta = getMetaNumber("currentEpoch") ?? 0;
  const maxResolvedRow = prepareCached(`
    SELECT MAX(epoch) AS max_epoch
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ?
  `).get(CURRENT_STORAGE_SCOPE) as { max_epoch?: unknown } | undefined;
  const maxResolvedEpoch =
    typeof maxResolvedRow?.max_epoch === "number" && isSafePositiveInteger(maxResolvedRow.max_epoch)
      ? maxResolvedRow.max_epoch
      : 0;
  const activeUpperEpoch = Math.max(
    Number.isSafeInteger(currentEpochMeta) && currentEpochMeta > 0 ? currentEpochMeta : 0,
    maxResolvedEpoch,
  );
  if (activeUpperEpoch <= 0) return [];

  const beforeEpoch = options.beforeEpoch;
  const maxCollect = options.maxCollect;
  const result = new Set<number>();

  for (const order of orders) {
    const startEpoch = Number(order.start_epoch ?? 0);
    const endEpoch = Number(order.end_epoch ?? 0);
    const cancelledFrom =
      order.cancelled_from_epoch == null ? null : Number(order.cancelled_from_epoch);
    if (!isSafePositiveInteger(startEpoch) || !isSafePositiveInteger(endEpoch) || endEpoch < startEpoch) {
      continue;
    }
    const effectiveEnd =
      cancelledFrom !== null && isSafePositiveInteger(cancelledFrom)
        ? Math.min(endEpoch, cancelledFrom - 1)
        : endEpoch;
    let upper = Math.min(effectiveEnd, activeUpperEpoch);
    if (beforeEpoch !== undefined && beforeEpoch !== null && isSafePositiveInteger(beforeEpoch)) {
      upper = Math.min(upper, beforeEpoch - 1);
    }
    if (upper < startEpoch) continue;

    const lower =
      maxCollect !== undefined && maxCollect > 0
        ? Math.max(startEpoch, upper - maxCollect + 1)
        : startEpoch;
    for (let ep = upper; ep >= lower; ep -= 1) {
      result.add(ep);
    }
  }

  return Array.from(result).sort((a, b) => b - a);
}

export function getUserParticipatingEpochs(user: string, limit?: number) {
  const normalized = normalizeWallet(user);
  const rows = (
    limit
      ? prepareCached(`
          SELECT DISTINCT epoch
          FROM ${SCOPED_BETS_TABLE}
          WHERE scope = ? AND user = ?
          ORDER BY epoch DESC
          LIMIT ?
        `).all(CURRENT_STORAGE_SCOPE, normalized, limit)
      : prepareCached(`
          SELECT DISTINCT epoch
          FROM ${SCOPED_BETS_TABLE}
          WHERE scope = ? AND user = ?
          ORDER BY epoch DESC
        `).all(CURRENT_STORAGE_SCOPE, normalized)
  ) as Array<Record<string, unknown>>;

  const betEpochs = rows
    .map((row) => parseSafePositiveIntegerString(String(row.epoch ?? "")))
    .filter((epoch): epoch is number => epoch !== null);
  const standingEpochs = collectStandingOrderParticipatingEpochs(normalized, {
    maxCollect: limit,
  });
  if (standingEpochs.length === 0) return betEpochs;

  const merged = Array.from(new Set([...betEpochs, ...standingEpochs])).sort((a, b) => b - a);
  return limit ? merged.slice(0, limit) : merged;
}

export function getUserParticipatingEpochPage(
  user: string,
  options?: { beforeEpoch?: number | null; limit?: number },
) {
  const normalized = normalizeWallet(user);
  const beforeEpoch = options?.beforeEpoch;
  const limit = normalizePageLimit(options?.limit, 200, 400);
  const rows = (
    isSafePositiveInteger(beforeEpoch ?? 0)
      ? prepareCached(`
          SELECT DISTINCT epoch
          FROM ${SCOPED_BETS_TABLE}
          WHERE scope = ? AND user = ? AND epoch < ?
          ORDER BY epoch DESC
          LIMIT ?
        `).all(CURRENT_STORAGE_SCOPE, normalized, beforeEpoch, limit + 1)
      : prepareCached(`
          SELECT DISTINCT epoch
          FROM ${SCOPED_BETS_TABLE}
          WHERE scope = ? AND user = ?
          ORDER BY epoch DESC
          LIMIT ?
        `).all(CURRENT_STORAGE_SCOPE, normalized, limit + 1)
  ) as Array<Record<string, unknown>>;

  const betEpochs = rows
    .map((row) => parseSafePositiveIntegerString(String(row.epoch ?? "")))
    .filter((epoch): epoch is number => epoch !== null);
  const standingEpochs = collectStandingOrderParticipatingEpochs(normalized, {
    beforeEpoch: isSafePositiveInteger(beforeEpoch ?? 0) ? beforeEpoch : null,
    maxCollect: limit + 1,
  });

  const merged =
    standingEpochs.length === 0
      ? betEpochs
      : Array.from(new Set([...betEpochs, ...standingEpochs])).sort((a, b) => b - a);

  const epochs = merged.slice(0, limit);
  const hasMore = merged.length > limit;

  return {
    epochs,
    hasMore,
    nextCursor: hasMore && epochs.length > 0 ? epochs[epochs.length - 1] : null,
  };
}

export function getClaimCandidatesProvenance() {
  const prunedThrough = getMetaNumber(PRUNED_THROUGH_EPOCH_META_KEY);
  const indexedThroughBlock = getCanonicalLastIndexedBlock();
  return {
    prunedThroughEpoch:
      prunedThrough !== null && isSafePositiveInteger(prunedThrough) ? prunedThrough : null,
    indexedThroughBlock: indexedThroughBlock !== null ? indexedThroughBlock.toString() : null,
  };
}

export function getAllBetRows() {
  const rows = prepareCached(`
    SELECT user, epoch, tile_ids_json, amounts_json, total_amount, total_amount_num, tx_hash, block_number
    FROM ${SCOPED_BETS_TABLE}
    WHERE scope = ?
    ORDER BY epoch DESC, block_number DESC, id DESC
  `).all(CURRENT_STORAGE_SCOPE) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    user: String(row.user ?? ""),
    epoch: String(row.epoch ?? "0"),
    tileIds: parseJsonArray<number>(row.tile_ids_json),
    amounts: parseJsonArray<string>(row.amounts_json),
    totalAmount: String(row.total_amount ?? "0"),
    totalAmountNum: Number(row.total_amount_num ?? 0),
    txHash: String(row.tx_hash ?? ""),
    blockNumber: String(row.block_number ?? "0"),
  })) satisfies BetStorageRow[];
}


export function getBetRowsByUserAndEpochs(user: string, epochIds: number[]) {
  const normalizedUser = normalizeWallet(user);
  const normalizedIds = [...new Set(
    epochIds.filter(isSafePositiveInteger),
  )];
  if (!normalizedUser || normalizedIds.length === 0) return [] satisfies BetStorageRow[];

  const result: BetStorageRow[] = [];
  const chunkSize = 400;
  for (let offset = 0; offset < normalizedIds.length; offset += chunkSize) {
    const slice = normalizedIds.slice(offset, offset + chunkSize);
    const rows = prepareCached(`
      SELECT user, epoch, tile_ids_json, amounts_json, total_amount, total_amount_num, tx_hash, block_number
      FROM ${SCOPED_BETS_TABLE}
      WHERE scope = ? AND user = ? AND epoch IN (SELECT value FROM json_each(?))
      ORDER BY epoch DESC, block_number DESC, id DESC
    `).all(CURRENT_STORAGE_SCOPE, normalizedUser, JSON.stringify(slice)) as Array<Record<string, unknown>>;

    for (const row of rows) {
      result.push({
        user: String(row.user ?? ""),
        epoch: String(row.epoch ?? "0"),
        tileIds: parseJsonArray<number>(row.tile_ids_json),
        amounts: parseJsonArray<string>(row.amounts_json),
        totalAmount: String(row.total_amount ?? "0"),
        totalAmountNum: Number(row.total_amount_num ?? 0),
        txHash: String(row.tx_hash ?? ""),
        blockNumber: String(row.block_number ?? "0"),
      });
    }
  }
  return result.sort(
    (a, b) => Number(b.epoch) - Number(a.epoch) || Number(b.blockNumber) - Number(a.blockNumber),
  );
}

export function getBetRowsByEpochs(epochIds: number[]) {
  const normalizedIds = [...new Set(
    epochIds.filter(isSafePositiveInteger),
  )];
  if (normalizedIds.length === 0) return [] satisfies BetStorageRow[];

  const result: BetStorageRow[] = [];
  const chunkSize = 400;
  for (let offset = 0; offset < normalizedIds.length; offset += chunkSize) {
    const slice = normalizedIds.slice(offset, offset + chunkSize);
    const rows = prepareCached(`
      SELECT user, epoch, tile_ids_json, amounts_json, total_amount, total_amount_num, tx_hash, block_number
      FROM ${SCOPED_BETS_TABLE}
      WHERE scope = ? AND epoch IN (SELECT value FROM json_each(?))
      ORDER BY epoch DESC, block_number DESC, id DESC
    `).all(CURRENT_STORAGE_SCOPE, JSON.stringify(slice)) as Array<Record<string, unknown>>;

    for (const row of rows) {
      result.push({
        user: String(row.user ?? ""),
        epoch: String(row.epoch ?? "0"),
        tileIds: parseJsonArray<number>(row.tile_ids_json),
        amounts: parseJsonArray<string>(row.amounts_json),
        totalAmount: String(row.total_amount ?? "0"),
        totalAmountNum: Number(row.total_amount_num ?? 0),
        txHash: String(row.tx_hash ?? ""),
        blockNumber: String(row.block_number ?? "0"),
      });
    }
  }
  return result.sort(
    (a, b) => Number(b.epoch) - Number(a.epoch) || Number(b.blockNumber) - Number(a.blockNumber),
  );
}

export function getBetJackpotContributionsWeiAfterBlocks(dailyBlockNumber: bigint, weeklyBlockNumber: bigint) {
  const minBlockNumber = dailyBlockNumber < weeklyBlockNumber ? dailyBlockNumber : weeklyBlockNumber;
  const rows = prepareCached(`
    SELECT total_amount, block_number
    FROM ${SCOPED_BETS_TABLE}
    WHERE scope = ? AND block_number > ?
  `).all(CURRENT_STORAGE_SCOPE, Number(minBlockNumber)) as Array<Record<string, unknown>>;

  let dailyWei = 0n;
  let weeklyWei = 0n;
  for (const row of rows) {
    const rowBlockNumber = BigInt(String(row.block_number ?? "0"));
    const totalWei = parseAmountWei(row.total_amount);
    if (totalWei <= 0n) continue;
    if (rowBlockNumber > dailyBlockNumber) {
      dailyWei += (totalWei * 150n) / 10_000n;
    }
    if (rowBlockNumber > weeklyBlockNumber) {
      weeklyWei += (totalWei * 150n) / 10_000n;
    }
  }

  return { dailyWei, weeklyWei };
}

export function getEpochTileUserSets(epoch: number, gridSize = 25) {
  const perTile = Array.from({ length: gridSize }, () => new Set<string>());
  if (!isSafePositiveInteger(epoch)) {
    return perTile;
  }

  const rows = prepareCached(`
    SELECT user, tile_ids_json
    FROM ${SCOPED_BETS_TABLE}
    WHERE scope = ? AND epoch = ?
    ORDER BY block_number ASC, id ASC
  `).all(CURRENT_STORAGE_SCOPE, epoch) as Array<Record<string, unknown>>;

  for (const row of rows) {
    const user = normalizeWallet(String(row.user ?? ""));
    if (!user) continue;
    const tileIds = parseJsonArray<number>(row.tile_ids_json);
    for (const tileId of tileIds) {
      const tileIdx = Number(tileId) - 1;
      if (tileIdx >= 0 && tileIdx < gridSize) {
        perTile[tileIdx].add(user);
      }
    }
  }

  return perTile;
}

export function getEpochTileUserCounts(epoch: number, gridSize = 25) {
  const perTile = getEpochTileUserSets(epoch, gridSize);
  return perTile.map((set) => set.size);
}

export function getEpochTileSummary(epoch: number, gridSize = 25): {
  tilePoolsWei: bigint[];
  tileUserCounts: number[];
  tileUserSets: Set<string>[];
} {
  const tilePoolsWei = Array.from({ length: gridSize }, () => 0n);
  const tileUserSets = Array.from({ length: gridSize }, () => new Set<string>());
  if (!isSafePositiveInteger(epoch)) {
    return {
      tilePoolsWei,
      tileUserCounts: Array.from({ length: gridSize }, () => 0),
      tileUserSets,
    };
  }

  const rows = prepareCached(`
    SELECT user, tile_ids_json, amounts_json, total_amount
    FROM ${SCOPED_BETS_TABLE}
    WHERE scope = ? AND epoch = ?
  `).all(CURRENT_STORAGE_SCOPE, epoch) as Array<Record<string, unknown>>;

  for (const row of rows) {
    const tileIds = parseJsonArray<number>(row.tile_ids_json);
    if (tileIds.length === 0) continue;
    const user = normalizeWallet(String(row.user ?? ""));
    if (user) {
      for (const tileId of tileIds) {
        const tileIdx = Number(tileId) - 1;
        if (tileIdx >= 0 && tileIdx < gridSize) {
          tileUserSets[tileIdx].add(user);
        }
      }
    }

    const amounts = parseJsonArray<string>(row.amounts_json);
    if (amounts.length === tileIds.length) {
      for (let index = 0; index < tileIds.length; index += 1) {
        const tileIdx = Number(tileIds[index]) - 1;
        if (tileIdx < 0 || tileIdx >= gridSize) continue;
        tilePoolsWei[tileIdx] += parseAmountWei(amounts[index]);
      }
      continue;
    }

    const totalWei = parseAmountWei(String(row.total_amount ?? "0"));
    if (totalWei <= 0n) continue;
    const validTileIdxs = tileIds
      .map((tileId) => Number(tileId) - 1)
      .filter((tileIdx) => tileIdx >= 0 && tileIdx < gridSize);
    if (validTileIdxs.length === 0) continue;
    const sharedWei = totalWei / BigInt(validTileIdxs.length);
    const remainder = totalWei % BigInt(validTileIdxs.length);
    for (let i = 0; i < validTileIdxs.length; i += 1) {
      tilePoolsWei[validTileIdxs[i]] += sharedWei + (i === 0 ? remainder : 0n);
    }
  }

  return {
    tilePoolsWei,
    tileUserCounts: tileUserSets.map((set) => set.size),
    tileUserSets,
  };
}

export function getEpochTilePoolsWei(epoch: number, gridSize = 25) {
  if (!isSafePositiveInteger(epoch)) {
    return Array.from({ length: gridSize }, () => 0n);
  }

  const rows = prepareCached(`
    SELECT tile_ids_json, amounts_json, total_amount
    FROM ${SCOPED_BETS_TABLE}
    WHERE scope = ? AND epoch = ?
    ORDER BY block_number ASC, id ASC
  `).all(CURRENT_STORAGE_SCOPE, epoch) as Array<Record<string, unknown>>;

  const perTile = Array.from({ length: gridSize }, () => 0n);
  for (const row of rows) {
    const tileIds = parseJsonArray<number>(row.tile_ids_json);
    if (tileIds.length === 0) continue;

    const amounts = parseJsonArray<string>(row.amounts_json);
    if (amounts.length === tileIds.length) {
      for (let index = 0; index < tileIds.length; index += 1) {
        const tileIdx = Number(tileIds[index]) - 1;
        if (tileIdx < 0 || tileIdx >= gridSize) continue;
        perTile[tileIdx] += parseAmountWei(amounts[index]);
      }
      continue;
    }

    const totalWei = parseAmountWei(String(row.total_amount ?? "0"));
    if (totalWei <= 0n) continue;
    const validTileIdxs = tileIds
      .map((tileId) => Number(tileId) - 1)
      .filter((tileIdx) => tileIdx >= 0 && tileIdx < gridSize);
    if (validTileIdxs.length === 0) continue;
    const sharedWei = totalWei / BigInt(validTileIdxs.length);
    const remainder = totalWei % BigInt(validTileIdxs.length);
    for (let i = 0; i < validTileIdxs.length; i += 1) {
      perTile[validTileIdxs[i]] += sharedWei + (i === 0 ? remainder : 0n);
    }
  }

  return perTile;
}

function normalizeCanonicalActivityEventId(value: string) {
  const normalized = value.trim().toLowerCase();
  const canonicalBet = /^[1-9]\d*_0x[0-9a-f]{64}_\d+$/.test(normalized);
  if (canonicalBet) return normalized;
  const canonicalLog = /^0x[0-9a-f]{64}[:_]\d+$/.test(normalized);
  if (canonicalLog) return normalized.replace("_", ":");
  return null;
}

function normalizeActivityTxHash(value: string) {
  const normalized = value.trim().toLowerCase();
  return /^0x[0-9a-f]{64}$/.test(normalized) ? normalized : null;
}

function encodeUserActivityCursor(blockNumber: string, eventId: string) {
  return Buffer.from(JSON.stringify({ b: blockNumber, i: eventId }), "utf8").toString("base64url");
}

export function decodeUserActivityCursor(value: string | null | undefined) {
  if (!value || value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    const blockNumber = typeof parsed.b === "string" ? parseSafePositiveIntegerString(parsed.b) : null;
    const eventId = typeof parsed.i === "string" ? normalizeCanonicalActivityEventId(parsed.i) : null;
    return blockNumber === null || eventId === null ? null : { blockNumber, eventId };
  } catch {
    return null;
  }
}

export function upsertUserActivity(rows: UserActivityStorageRow[]) {
  if (rows.length === 0) return;
  const statement = prepareCached(`
    INSERT INTO ${SCOPED_USER_ACTIVITY_TABLE}(
      scope, event_id, user, activity_type, epoch, amount, amount_num, tx_hash, block_number
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope, event_id) DO UPDATE SET
      user = excluded.user,
      activity_type = excluded.activity_type,
      epoch = excluded.epoch,
      amount = excluded.amount,
      amount_num = excluded.amount_num,
      tx_hash = excluded.tx_hash,
      block_number = excluded.block_number
    WHERE excluded.block_number >= ${SCOPED_USER_ACTIVITY_TABLE}.block_number
  `);
  runInTransaction(() => {
    for (const row of rows) {
      const eventId = normalizeCanonicalActivityEventId(row.eventId);
      const txHash = normalizeActivityTxHash(row.txHash);
      const epoch = row.epoch === undefined ? null : parseSafePositiveIntegerString(row.epoch);
      const blockNumber = parseSafePositiveIntegerString(row.blockNumber);
      let user: string;
      try {
        user = getAddress(row.user.trim().replace(/^0X/, "0x")).toLowerCase();
      } catch {
        continue;
      }
      if (eventId === null || txHash === null || blockNumber === null || !USER_ACTIVITY_TYPES.has(row.activityType) ||
        typeof row.amount !== "string" || row.amount.length === 0 || row.amount.length > 128 ||
        !Number.isFinite(row.amountNum) || (row.epoch !== undefined && epoch === null)) continue;
      statement.run(
        CURRENT_STORAGE_SCOPE,
        eventId,
        user,
        row.activityType,
        epoch,
        row.amount,
        row.amountNum,
        txHash,
        blockNumber,
      );
    }
  }, "user_activity");
}

export function getUserActivityPage(
  user: string,
  options?: { cursor?: string | null; limit?: number },
): UserActivityPage {
  let normalizedUser: string;
  try {
    normalizedUser = getAddress(user.trim().replace(/^0X/, "0x")).toLowerCase();
  } catch {
    return { rows: [], hasMore: false, nextCursor: null, coverage: "partial", indexedThroughBlock: "0" };
  }
  const limit = normalizePageLimit(options?.limit, 32, 64);
  const cursor = decodeUserActivityCursor(options?.cursor);
  const rows = (cursor
    ? prepareCached(`
        SELECT event_id, user, activity_type, epoch, amount, amount_num, tx_hash, block_number
        FROM ${SCOPED_USER_ACTIVITY_TABLE}
        WHERE scope = ? AND user = ?
          AND (block_number < ? OR (block_number = ? AND event_id < ?))
        ORDER BY block_number DESC, event_id DESC
        LIMIT ?
      `).all(CURRENT_STORAGE_SCOPE, normalizedUser, cursor.blockNumber, cursor.blockNumber, cursor.eventId, limit + 1)
    : prepareCached(`
        SELECT event_id, user, activity_type, epoch, amount, amount_num, tx_hash, block_number
        FROM ${SCOPED_USER_ACTIVITY_TABLE}
        WHERE scope = ? AND user = ?
        ORDER BY block_number DESC, event_id DESC
        LIMIT ?
      `).all(CURRENT_STORAGE_SCOPE, normalizedUser, limit + 1)
  ) as Array<Record<string, unknown>>;
  const pageRows = rows.slice(0, limit).flatMap((row) => {
    const eventId = normalizeCanonicalActivityEventId(String(row.event_id ?? ""));
    const txHash = normalizeActivityTxHash(String(row.tx_hash ?? ""));
    const blockNumber = parseSafePositiveIntegerString(String(row.block_number ?? ""));
    const epochValue = row.epoch == null ? undefined : parseSafePositiveIntegerString(String(row.epoch));
    const activityType = row.activity_type as UserActivityType;
    if (eventId === null || txHash === null || blockNumber === null ||
      !USER_ACTIVITY_TYPES.has(activityType) ||
      (row.epoch != null && epochValue === null)) return [];
    return [{
      eventId,
      user: normalizedUser,
      activityType,
      ...(epochValue === undefined ? {} : { epoch: String(epochValue) }),
      amount: String(row.amount ?? "0"),
      amountNum: Number(row.amount_num ?? 0),
      txHash,
      blockNumber: String(blockNumber),
    } satisfies UserActivityStorageRow];
  });
  const tail = pageRows.at(-1);
  return {
    rows: pageRows,
    hasMore: rows.length > limit,
    nextCursor: rows.length > limit && tail ? encodeUserActivityCursor(tail.blockNumber, tail.eventId) : null,
    coverage: "partial",
    indexedThroughBlock: getCanonicalLastIndexedBlock(),
  };
}

export function upsertBets(rows: BetStorageRow[]) {
  if (rows.length === 0) return;
  const activityRows = rows.flatMap((row) => {
    if (row.recordUserActivity === false) return [];
    const identity = buildIndexerBetIdentity(row.epoch, row.txHash, row.blockNumber, row.logIndex);
    if (identity === null || identity.id === identity.legacyId) return [];
    return [{
      eventId: identity.id,
      user: row.user,
      activityType: "bet" as const,
      epoch: row.epoch,
      amount: row.totalAmount,
      amountNum: row.totalAmountNum,
      txHash: row.txHash,
      blockNumber: row.blockNumber,
    } satisfies UserActivityStorageRow];
  });
  const migrateLegacyStatement = prepareCached(`
    UPDATE ${SCOPED_BETS_TABLE}
    SET id = ?
    WHERE scope = ?
      AND id = ?
      AND epoch = ?
      AND NOT EXISTS (
        SELECT 1
        FROM ${SCOPED_BETS_TABLE} AS canonical
        WHERE canonical.scope = ? AND canonical.id = ?
      )
  `);
  const statement = prepareCached(`
    INSERT INTO ${SCOPED_BETS_TABLE}(
      scope, id, user, epoch, tile_ids_json, amounts_json,
      total_amount, total_amount_num, tx_hash, block_number
    )
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope, id) DO UPDATE SET
      user = excluded.user,
      epoch = excluded.epoch,
      tile_ids_json = excluded.tile_ids_json,
      amounts_json = excluded.amounts_json,
      total_amount = excluded.total_amount,
      total_amount_num = excluded.total_amount_num,
      tx_hash = excluded.tx_hash,
      block_number = excluded.block_number
    WHERE excluded.block_number > ${SCOPED_BETS_TABLE}.block_number
       OR (
         excluded.block_number = ${SCOPED_BETS_TABLE}.block_number
         AND (
           ${SCOPED_BETS_TABLE}.user IS NOT excluded.user
           OR ${SCOPED_BETS_TABLE}.epoch IS NOT excluded.epoch
           OR ${SCOPED_BETS_TABLE}.tile_ids_json IS NOT excluded.tile_ids_json
           OR ${SCOPED_BETS_TABLE}.amounts_json IS NOT excluded.amounts_json
           OR ${SCOPED_BETS_TABLE}.total_amount IS NOT excluded.total_amount
           OR ${SCOPED_BETS_TABLE}.total_amount_num IS NOT excluded.total_amount_num
           OR ${SCOPED_BETS_TABLE}.tx_hash IS NOT excluded.tx_hash
         )
       )
  `);
  const previousAmountStatement = prepareCached(`
    SELECT total_amount
    FROM ${SCOPED_BETS_TABLE}
    WHERE scope = ? AND id = ?
  `);

  runInTransaction(() => {
    const readiness = ensureGlobalStatsAggregateReadyInTransaction();
    const leaderboardReadiness = ensureLeaderboardReadModelReadyInTransaction();
    let changed = false;
    let volumeWeiDelta = 0n;
    for (const row of rows) {
      const epochNumber = parseSafePositiveIntegerString(row.epoch);
      const blockNumber = parseSafePositiveIntegerString(row.blockNumber);
      if (epochNumber === null || blockNumber === null) continue;
      const identity = buildIndexerBetIdentity(
        row.epoch,
        row.txHash,
        row.blockNumber,
        row.logIndex,
      );
      if (identity === null) continue;
      if (identity.id !== identity.legacyId) {
        changed = didStatementChangeRow(migrateLegacyStatement.run(
          identity.id,
          CURRENT_STORAGE_SCOPE,
          identity.legacyId,
          epochNumber,
          CURRENT_STORAGE_SCOPE,
          identity.id,
        )) || changed;
      }
      const previous = previousAmountStatement.get(
        CURRENT_STORAGE_SCOPE,
        identity.id,
      ) as Record<string, unknown> | undefined;
      const accepted = didStatementChangeRow(statement.run(
        CURRENT_STORAGE_SCOPE,
        identity.id,
        normalizeWallet(row.user),
        epochNumber,
        JSON.stringify(row.tileIds),
        JSON.stringify(row.amounts ?? []),
        row.totalAmount,
        row.totalAmountNum,
        row.txHash,
        blockNumber,
      ));
      if (accepted) {
        markLeaderboardEpochDirtyInTransaction(epochNumber);
        volumeWeiDelta += parseGlobalStatsAmountWei(row.totalAmount) -
          parseGlobalStatsAmountWei(previous?.total_amount);
      }
      changed = accepted || changed;
    }
    const aggregateChanged = finalizeGlobalStatsAggregateAfterRawMutationInTransaction(
      { volumeWei: volumeWeiDelta },
      changed,
    );
    const leaderboardChanged = finalizeLeaderboardReadModelAfterRawMutationInTransaction(changed);
    if (changed) {
      bumpSeasonXpDataRevision();
    }
    if (aggregateChanged || leaderboardChanged || readiness.needsRevisionBump || leaderboardReadiness.needsRevisionBump) {
      bumpPublicReadModelRevision();
    }
    upsertUserActivity(activityRows);
  }, "bets");
}

export function buildIndexerJackpotIdentity(
  kind: JackpotStorageRow["kind"],
  epoch: string,
  txHash: string,
  logIndex?: unknown,
) {
  const legacyId = `${kind}_${epoch}`;
  if (logIndex === undefined) return { id: legacyId, legacyId };
  const normalizedTxHash = normalizeJackpotTxHash(txHash);
  const normalizedLogIndex = normalizeIndexerLogIndex(logIndex);
  if (normalizedTxHash === null || normalizedLogIndex === null) return null;
  return { id: `${normalizedTxHash}:${normalizedLogIndex}`, legacyId };
}

function normalizeJackpotTxHash(value: string | null | undefined) {
  const normalized = String(value ?? "").trim().toLowerCase();
  return /^0x[0-9a-f]{64}$/.test(normalized) ? normalized : null;
}

function readCanonicalJackpotIdentity(row: Record<string, unknown>) {
  const identity = buildIndexerJackpotIdentity(
    row.kind === "weekly" ? "weekly" : "daily",
    String(row.epoch ?? "0"),
    String(row.tx_hash ?? ""),
    row.log_index,
  );
  const blockHash = normalizeIndexerBlockHash(String(row.block_hash ?? ""));
  const blockNumber = parseSafePositiveIntegerString(String(row.block_number ?? ""));
  const finalizedAtBlock = parseSafePositiveIntegerString(String(row.finalized_at_block ?? ""));
  if (
    identity === null ||
    identity.id === identity.legacyId ||
    String(row.id ?? "") !== identity.id ||
    blockHash === null ||
    blockNumber === null ||
    finalizedAtBlock === null ||
    finalizedAtBlock < blockNumber
  ) return null;
  return {
    eventId: identity.id,
    logIndex: normalizeIndexerLogIndex(row.log_index)!,
    blockHash,
    finalizedAtBlock: String(finalizedAtBlock),
  };
}
export function getJackpotsMap(limit?: number) {
  const rows = (
    limit
      ? prepareCached(`
          SELECT id, epoch, kind, amount, amount_num, tx_hash, block_number, log_index, block_hash, finalized_at_block
          FROM ${SCOPED_JACKPOTS_TABLE}
          WHERE scope = ?
          ORDER BY block_number DESC, id DESC
          LIMIT ?
        `).all(CURRENT_STORAGE_SCOPE, limit)
      : prepareCached(`
          SELECT id, epoch, kind, amount, amount_num, tx_hash, block_number, log_index, block_hash, finalized_at_block
          FROM ${SCOPED_JACKPOTS_TABLE}
          WHERE scope = ?
          ORDER BY block_number DESC, id DESC
        `).all(CURRENT_STORAGE_SCOPE)
  ) as Array<Record<string, unknown>>;

  const map: Record<string, JackpotStorageRow> = {};
  for (const row of rows.reverse()) {
    const id = String(row.id ?? "");
    if (!id) continue;
    map[id] = {
      epoch: String(row.epoch ?? "0"),
      kind: row.kind === "weekly" ? "weekly" : "daily",
      amount: String(row.amount ?? "0"),
      amountNum: Number(row.amount_num ?? 0),
      txHash: String(row.tx_hash ?? ""),
      blockNumber: String(row.block_number ?? "0"),
      ...(readCanonicalJackpotIdentity(row) ?? {}),
    };
  }
  return map;
}

export function getRecentJackpots(limit = 200) {
  const safeLimit = normalizePageLimit(limit, 200, 1_000);
  const rows = prepareCached(`
    SELECT id, epoch, kind, amount, amount_num, tx_hash, block_number, log_index, block_hash, finalized_at_block
    FROM ${SCOPED_JACKPOTS_TABLE}
    WHERE scope = ?
    ORDER BY block_number DESC, id DESC
    LIMIT ?
  `).all(CURRENT_STORAGE_SCOPE, safeLimit) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    epoch: String(row.epoch ?? "0"),
    kind: row.kind === "weekly" ? "weekly" : "daily",
    amount: String(row.amount ?? "0"),
    amountNum: Number(row.amount_num ?? 0),
    txHash: String(row.tx_hash ?? ""),
    blockNumber: String(row.block_number ?? "0"),
    ...(readCanonicalJackpotIdentity(row) ?? {}),
  })) satisfies JackpotStorageRow[];
}

export function upsertJackpots(rows: JackpotStorageRow[]) {
  if (rows.length === 0) return;
  const migrateLegacyStatement = prepareCached(`
    UPDATE ${SCOPED_JACKPOTS_TABLE}
    SET id = ?
    WHERE scope = ? AND id = ? AND epoch = ? AND kind = ?
      AND NOT EXISTS (
        SELECT 1 FROM ${SCOPED_JACKPOTS_TABLE} AS canonical
        WHERE canonical.scope = ? AND canonical.id = ?
      )
  `);
  const statement = prepareCached(`
    INSERT INTO ${SCOPED_JACKPOTS_TABLE}(
      scope, id, epoch, kind, amount, amount_num, tx_hash, block_number,
      log_index, block_hash, finalized_at_block
    ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope, id) DO UPDATE SET
      epoch = excluded.epoch,
      kind = excluded.kind,
      amount = excluded.amount,
      amount_num = excluded.amount_num,
      tx_hash = excluded.tx_hash,
      block_number = excluded.block_number,
      log_index = excluded.log_index,
      block_hash = excluded.block_hash,
      finalized_at_block = excluded.finalized_at_block
    WHERE excluded.block_number >= ${SCOPED_JACKPOTS_TABLE}.block_number
  `);

  runInTransaction(() => {
    let changed = false;
    for (const row of rows) {
      const epochNumber = parseSafePositiveIntegerString(row.epoch);
      const blockNumber = parseSafePositiveIntegerString(row.blockNumber);
      if (epochNumber === null || blockNumber === null) continue;
      const identity = buildIndexerJackpotIdentity(row.kind, row.epoch, row.txHash, row.logIndex);
      if (identity === null) continue;
      const blockHash = row.blockHash === undefined ? null : normalizeIndexerBlockHash(row.blockHash);
      const finalizedAtBlock = row.finalizedAtBlock === undefined
        ? null
        : parseSafePositiveIntegerString(row.finalizedAtBlock);
      const canonicalProof =
        identity.id !== identity.legacyId &&
        blockHash !== null &&
        finalizedAtBlock !== null &&
        finalizedAtBlock >= blockNumber;
      // A caller that supplied a log identity but not its canonical block and
      // finality proof must not create a shareable event.
      if (identity.id !== identity.legacyId && !canonicalProof) continue;
      if (canonicalProof) {
        changed = didStatementChangeRow(migrateLegacyStatement.run(
          identity.id,
          CURRENT_STORAGE_SCOPE,
          identity.legacyId,
          epochNumber,
          row.kind,
          CURRENT_STORAGE_SCOPE,
          identity.id,
        )) || changed;
      }
      changed = didStatementChangeRow(statement.run(
        CURRENT_STORAGE_SCOPE,
        identity.id,
        epochNumber,
        row.kind,
        row.amount,
        row.amountNum,
        row.txHash,
        blockNumber,
        canonicalProof ? Number(identity.id.slice(identity.id.lastIndexOf(":") + 1)) : null,
        canonicalProof ? blockHash : null,
        canonicalProof ? finalizedAtBlock : null,
      )) || changed;
    }
    if (changed) bumpPublicReadModelRevision();
  }, "jackpots");
}
export function upsertRewardClaims(rows: RewardClaimStorageRow[]) {
  if (rows.length === 0) return;
  const activityRows = rows.filter((row) => row.recordUserActivity !== false).map((row) => ({
    eventId: row.id,
    user: row.user,
    activityType: "reward_claim" as const,
    epoch: row.epoch,
    amount: row.reward,
    amountNum: row.rewardNum,
    txHash: row.txHash,
    blockNumber: row.blockNumber,
  } satisfies UserActivityStorageRow));
  const statement = prepareCached(`
    INSERT INTO ${SCOPED_REWARD_CLAIMS_TABLE}(scope, id, epoch, user, reward, reward_num, win_amount, near_miss_amount, tx_hash, block_number)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope, id) DO UPDATE SET
      epoch = excluded.epoch,
      user = excluded.user,
      reward = excluded.reward,
      reward_num = excluded.reward_num,
      win_amount = excluded.win_amount,
      near_miss_amount = excluded.near_miss_amount,
      tx_hash = excluded.tx_hash,
      block_number = excluded.block_number
    WHERE excluded.block_number >= ${SCOPED_REWARD_CLAIMS_TABLE}.block_number
  `);

  runInTransaction(() => {
    const leaderboardReadiness = ensureLeaderboardReadModelReadyInTransaction();
    let changed = false;
    for (const row of rows) {
      const epochNumber = parseSafePositiveIntegerString(row.epoch);
      const blockNumber = parseSafePositiveIntegerString(row.blockNumber);
      if (epochNumber === null || blockNumber === null) continue;
      const accepted = didStatementChangeRow(statement.run(
        CURRENT_STORAGE_SCOPE,
        row.id,
        epochNumber,
        normalizeWallet(row.user),
        row.reward,
        row.rewardNum,
        row.winAmount ?? null,
        row.nearMissAmount ?? null,
        row.txHash,
        blockNumber,
      ));
      if (accepted) {
        markLeaderboardEpochDirtyInTransaction(epochNumber);
      }
      changed = accepted || changed;
    }
    const leaderboardChanged = finalizeLeaderboardReadModelAfterRawMutationInTransaction(changed);
    if (leaderboardChanged || leaderboardReadiness.needsRevisionBump) bumpPublicReadModelRevision();
    upsertUserActivity(activityRows);
  }, "reward_claims");
}

export function getRecentRewardClaims(
  limit = 100,
): Array<Omit<RewardClaimStorageRow, "id" | "recordUserActivity">> {
  const safeLimit = normalizePageLimit(limit, 100, 1_000);
  const rows = prepareCached(`
    SELECT epoch, user, reward, reward_num, win_amount, near_miss_amount, tx_hash, block_number
    FROM ${SCOPED_REWARD_CLAIMS_TABLE}
    WHERE scope = ?
    ORDER BY block_number DESC, id DESC
    LIMIT ?
  `).all(CURRENT_STORAGE_SCOPE, safeLimit) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    epoch: String(row.epoch ?? "0"),
    user: String(row.user ?? ""),
    reward: String(row.reward ?? "0"),
    rewardNum: Number(row.reward_num ?? 0),
    winAmount: row.win_amount == null ? undefined : String(row.win_amount),
    nearMissAmount: row.near_miss_amount == null ? undefined : String(row.near_miss_amount),
    txHash: String(row.tx_hash ?? ""),
    blockNumber: String(row.block_number ?? "0"),
  }));
}

export function getAllRewardClaims() {
  const rows = prepareCached(`
    SELECT id, epoch, user, reward, reward_num, win_amount, near_miss_amount, tx_hash, block_number
    FROM ${SCOPED_REWARD_CLAIMS_TABLE}
    WHERE scope = ?
    ORDER BY epoch DESC, block_number DESC, id DESC
  `).all(CURRENT_STORAGE_SCOPE) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    id: String(row.id ?? ""),
    epoch: String(row.epoch ?? "0"),
    user: String(row.user ?? ""),
    reward: String(row.reward ?? "0"),
    rewardNum: Number(row.reward_num ?? 0),
    winAmount: row.win_amount == null ? undefined : String(row.win_amount),
    nearMissAmount: row.near_miss_amount == null ? undefined : String(row.near_miss_amount),
    txHash: String(row.tx_hash ?? ""),
    blockNumber: String(row.block_number ?? "0"),
  })) satisfies RewardClaimStorageRow[];
}

export function upsertProtocolFeeFlushes(rows: FeeFlushStorageRow[]) {
  if (rows.length === 0) return;
  const statement = prepareCached(`
    INSERT INTO ${SCOPED_PROTOCOL_FEE_FLUSHES_TABLE}(scope, id, owner_amount, burn_amount, tx_hash, block_number)
    VALUES(?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope, id) DO UPDATE SET
      owner_amount = excluded.owner_amount,
      burn_amount = excluded.burn_amount,
      tx_hash = excluded.tx_hash,
      block_number = excluded.block_number
    WHERE excluded.block_number >= ${SCOPED_PROTOCOL_FEE_FLUSHES_TABLE}.block_number
  `);
  const previousBurnStatement = prepareCached(`
    SELECT burn_amount
    FROM ${SCOPED_PROTOCOL_FEE_FLUSHES_TABLE}
    WHERE scope = ? AND id = ?
  `);

  runInTransaction(() => {
    const readiness = ensureGlobalStatsAggregateReadyInTransaction();
    let changed = false;
    let burnWeiDelta = 0n;
    for (const row of rows) {
      const blockNumber = parseSafePositiveIntegerString(row.blockNumber);
      if (blockNumber === null) continue;
      const previous = previousBurnStatement.get(
        CURRENT_STORAGE_SCOPE,
        row.id,
      ) as Record<string, unknown> | undefined;
      const accepted = didStatementChangeRow(statement.run(
        CURRENT_STORAGE_SCOPE,
        row.id,
        row.ownerAmount,
        row.burnAmount,
        row.txHash,
        blockNumber,
      ));
      if (accepted) {
        burnWeiDelta += parseGlobalStatsAmountWei(row.burnAmount) -
          parseGlobalStatsAmountWei(previous?.burn_amount);
      }
      changed = accepted || changed;
    }
    const aggregateChanged = finalizeGlobalStatsAggregateAfterRawMutationInTransaction(
      { burnWei: burnWeiDelta },
      changed,
    );
    if (aggregateChanged || readiness.needsRevisionBump) bumpPublicReadModelRevision();
  }, "protocol_fee_flushes");
}

function normalizeOptionalIndexerEventLimit(value: number | null | undefined) {
  if (value === null || value === undefined) return null;
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  return Math.min(value, 5_000);
}

export function getIndexerEventMap(category: IndexerEventCategory, limitToLast?: number) {
  const limit = normalizeOptionalIndexerEventLimit(limitToLast);
  const rows = (limit === null
    ? prepareCached(`
        SELECT id, payload_json
        FROM ${SCOPED_INDEXER_EVENTS_TABLE}
        WHERE scope = ? AND category = ?
        ORDER BY block_number ASC, id ASC
      `).all(CURRENT_STORAGE_SCOPE, category)
    : prepareCached(`
        SELECT id, payload_json
        FROM ${SCOPED_INDEXER_EVENTS_TABLE}
        WHERE scope = ? AND category = ?
        ORDER BY block_number DESC, id DESC
        LIMIT ?
      `).all(CURRENT_STORAGE_SCOPE, category, limit).reverse()) as Array<Record<string, unknown>>;
  const result: JsonMap = {};
  for (const row of rows) {
    const id = String(row.id ?? "");
    if (!id) continue;
    try {
      result[id] = JSON.parse(String(row.payload_json ?? "{}"));
    } catch {
      console.warn("[storage] Invalid indexed event payload");
    }
  }
  return result;
}

export function upsertIndexerEvents(category: IndexerEventCategory, records: JsonMap) {
  const statement = prepareCached(`
    INSERT INTO ${SCOPED_INDEXER_EVENTS_TABLE}(scope, category, id, payload_json, block_number)
    VALUES(?, ?, ?, ?, ?)
    ON CONFLICT(scope, category, id) DO UPDATE SET
      payload_json = excluded.payload_json,
      block_number = excluded.block_number
    WHERE excluded.block_number >= ${SCOPED_INDEXER_EVENTS_TABLE}.block_number
  `);
  runInTransaction(() => {
    for (const [id, payload] of Object.entries(records)) {
      if (!id || id.length > MAX_INDEXER_EVENT_ID_LENGTH) continue;
      if (!payload || typeof payload !== "object") continue;
      const blockNumber = parseSafePositiveIntegerString(String((payload as JsonMap).blockNumber ?? ""));
      if (blockNumber === null) continue;
      const payloadJson = stringifyBoundedIndexerEventPayload(payload as JsonMap);
      if (payloadJson === null) continue;
      statement.run(CURRENT_STORAGE_SCOPE, category, id, payloadJson, blockNumber);
    }
  }, "indexer_events");
}


export function getIndexerEventsList(
  category: IndexerEventCategory,
  user?: string,
  limit = 100,
): JsonMap[] {
  const safeLimit = normalizePageLimit(limit, 100, 1_000);
  let normalizedUser: string | null = null;
  if (user !== undefined) {
    try {
      normalizedUser = getAddress(user.trim().replace(/^0X/, "0x")).toLowerCase();
    } catch {
      return [];
    }
  }
  const rows = (normalizedUser === null
    ? prepareCached(`
        SELECT payload_json
        FROM ${SCOPED_INDEXER_EVENTS_TABLE}
        WHERE scope = ? AND category = ?
        ORDER BY block_number DESC, id DESC
        LIMIT ?
      `).all(CURRENT_STORAGE_SCOPE, category, safeLimit)
    : prepareCached(`
        SELECT payload_json
        FROM ${SCOPED_INDEXER_EVENTS_TABLE}
        WHERE scope = ? AND category = ? AND json_valid(payload_json) AND lower(json_extract(payload_json, '$.user')) = ?
        ORDER BY block_number DESC, id DESC
        LIMIT ?
      `).all(CURRENT_STORAGE_SCOPE, category, normalizedUser, safeLimit)
  ) as Array<Record<string, unknown>>;

  const result: JsonMap[] = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(String(row.payload_json ?? "{}")) as JsonMap;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      if (normalizedUser !== null) {
        const eventUser = typeof parsed.user === "string" ? normalizeWallet(parsed.user) : "";
        if (eventUser !== normalizedUser) continue;
      }
      result.push(parsed);
      if (result.length >= safeLimit) break;
    } catch {
      console.warn("[storage] Invalid indexed event payload");
    }
  }
  return result;
}

export function getVaultEvents(user?: string, limit = 100): JsonMap[] {
  return getIndexerEventsList("vault_event", user, limit);
}

export function getSeasonRewardClaims(user?: string, limit = 100): JsonMap[] {
  return getIndexerEventsList("season_claim", user, limit);
}

export function getReinvestEvents(user?: string, limit = 100): JsonMap[] {
  return getIndexerEventsList("reinvest", user, limit);
}

export function getStoredEpochIdsUpTo(maxEpoch: number): number[] {
  if (!isSafePositiveInteger(maxEpoch)) return [];
  const rows = prepareCached(`
    SELECT epoch
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ? AND epoch > 0 AND epoch <= ?
    ORDER BY epoch ASC
  `).all(CURRENT_STORAGE_SCOPE, maxEpoch) as Array<Record<string, unknown>>;
  const ids: number[] = [];
  for (const row of rows) {
    const ep = Number(row.epoch);
    if (isSafePositiveInteger(ep)) ids.push(ep);
  }
  return ids;
}

export function getStoredEpochCoverageUpTo(
  maxEpoch: number,
  missingSampleLimit = 20,
): {
  storedCount: number;
  missingCount: number;
  latestStoredEpoch: number | null;
  highestContiguousEpoch: number;
  missingLatest: number[];
} {
  if (!isSafePositiveInteger(maxEpoch)) {
    return {
      storedCount: 0,
      missingCount: 0,
      latestStoredEpoch: null,
      highestContiguousEpoch: 0,
      missingLatest: [],
    };
  }
  const agg = prepareCached(`
    SELECT COUNT(*) AS cnt, MAX(epoch) AS max_ep
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ? AND epoch > 0 AND epoch <= ?
  `).get(CURRENT_STORAGE_SCOPE, maxEpoch) as { cnt?: unknown; max_ep?: unknown } | undefined;
  const storedCount = Math.max(0, Number(agg?.cnt ?? 0));
  const rawMax = agg?.max_ep == null ? null : Number(agg.max_ep);
  const latestStoredEpoch = rawMax !== null && isSafePositiveInteger(rawMax) ? rawMax : null;
  const missingCount = Math.max(0, maxEpoch - storedCount);

  if (missingCount === 0) {
    return {
      storedCount,
      missingCount: 0,
      latestStoredEpoch,
      highestContiguousEpoch: maxEpoch,
      missingLatest: [],
    };
  }

  let highestContiguousEpoch = 0;
  const hasEpochOne = prepareCached(`
    SELECT 1 AS ok
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ? AND epoch = 1
    LIMIT 1
  `).get(CURRENT_STORAGE_SCOPE) as { ok?: unknown } | undefined;
  if (hasEpochOne) {
    const firstEndRow = prepareCached(`
      SELECT a.epoch AS end_ep
      FROM ${SCOPED_EPOCHS_TABLE} a
      WHERE a.scope = ? AND a.epoch > 0 AND a.epoch <= ?
        AND NOT EXISTS (
          SELECT 1
          FROM ${SCOPED_EPOCHS_TABLE} b
          WHERE b.scope = a.scope AND b.epoch = a.epoch + 1
        )
      ORDER BY a.epoch ASC
      LIMIT 1
    `).get(CURRENT_STORAGE_SCOPE, maxEpoch) as { end_ep?: unknown } | undefined;
    const endEp = Number(firstEndRow?.end_ep ?? 0);
    highestContiguousEpoch = isSafePositiveInteger(endEp) ? Math.min(endEp, maxEpoch) : 0;
  }

  const safeSampleLimit = Math.max(1, Math.min(100, Math.trunc(missingSampleLimit)));
  const missingRows = prepareCached(`
    WITH RECURSIVE seq(n) AS (
      SELECT ?
      UNION ALL
      SELECT n - 1 FROM seq WHERE n > 1
    )
    SELECT n
    FROM seq
    WHERE NOT EXISTS (
      SELECT 1
      FROM ${SCOPED_EPOCHS_TABLE} e
      WHERE e.scope = ? AND e.epoch = seq.n
    )
    LIMIT ?
  `).all(maxEpoch, CURRENT_STORAGE_SCOPE, safeSampleLimit) as Array<{ n?: unknown }>;
  const missingLatest = missingRows
    .map((row) => Number(row.n))
    .filter((ep) => isSafePositiveInteger(ep))
    .reverse();

  return {
    storedCount,
    missingCount,
    latestStoredEpoch,
    highestContiguousEpoch,
    missingLatest,
  };
}

export function getJackpotSyncSummary(): {
  latestDaily: { epoch: string; amount: string; blockNumber: string } | null;
  latestWeekly: { epoch: string; amount: string; blockNumber: string } | null;
  latestDailyEpochWithFlag: number | null;
  latestWeeklyEpochWithFlag: number | null;
  hasLatestDailyInDb: boolean;
  hasLatestWeeklyInDb: boolean;
  latestStoredJackpotBlock: string | null;
  totalStored: number;
} {
  const latestDailyRow = prepareCached(`
    SELECT epoch, amount, block_number
    FROM ${SCOPED_JACKPOTS_TABLE}
    WHERE scope = ? AND kind = 'daily'
    ORDER BY epoch DESC, block_number DESC
    LIMIT 1
  `).get(CURRENT_STORAGE_SCOPE) as Record<string, unknown> | undefined;
  const latestWeeklyRow = prepareCached(`
    SELECT epoch, amount, block_number
    FROM ${SCOPED_JACKPOTS_TABLE}
    WHERE scope = ? AND kind = 'weekly'
    ORDER BY epoch DESC, block_number DESC
    LIMIT 1
  `).get(CURRENT_STORAGE_SCOPE) as Record<string, unknown> | undefined;

  const latestFlaggedDaily = prepareCached(`
    SELECT epoch
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ? AND is_daily_jackpot = 1
    ORDER BY epoch DESC
    LIMIT 1
  `).get(CURRENT_STORAGE_SCOPE) as Record<string, unknown> | undefined;
  const latestFlaggedWeekly = prepareCached(`
    SELECT epoch
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ? AND is_weekly_jackpot = 1
    ORDER BY epoch DESC
    LIMIT 1
  `).get(CURRENT_STORAGE_SCOPE) as Record<string, unknown> | undefined;

  const maxBlockRow = prepareCached(`
    SELECT MAX(block_number) AS max_block, COUNT(*) AS cnt
    FROM ${SCOPED_JACKPOTS_TABLE}
    WHERE scope = ? AND block_number > 0
  `).get(CURRENT_STORAGE_SCOPE) as Record<string, unknown> | undefined;
  const totalCountRow = prepareCached(`
    SELECT COUNT(*) AS cnt
    FROM ${SCOPED_JACKPOTS_TABLE}
    WHERE scope = ?
  `).get(CURRENT_STORAGE_SCOPE) as Record<string, unknown> | undefined;

  const latestDailyEpochWithFlag = latestFlaggedDaily
    ? Number(latestFlaggedDaily.epoch)
    : null;
  const latestWeeklyEpochWithFlag = latestFlaggedWeekly
    ? Number(latestFlaggedWeekly.epoch)
    : null;

  const dailyJackpotEpoch = latestDailyRow ? Number(latestDailyRow.epoch) : null;
  const weeklyJackpotEpoch = latestWeeklyRow ? Number(latestWeeklyRow.epoch) : null;

  const hasLatestDailyInDb =
    latestDailyEpochWithFlag !== null && isSafePositiveInteger(latestDailyEpochWithFlag)
      ? Boolean(
          prepareCached(`
            SELECT 1 FROM ${SCOPED_JACKPOTS_TABLE}
            WHERE scope = ? AND kind = 'daily' AND epoch = ?
            LIMIT 1
          `).get(CURRENT_STORAGE_SCOPE, latestDailyEpochWithFlag),
        )
      : dailyJackpotEpoch === null || isSafePositiveInteger(dailyJackpotEpoch);

  const hasLatestWeeklyInDb =
    latestWeeklyEpochWithFlag !== null && isSafePositiveInteger(latestWeeklyEpochWithFlag)
      ? Boolean(
          prepareCached(`
            SELECT 1 FROM ${SCOPED_JACKPOTS_TABLE}
            WHERE scope = ? AND kind = 'weekly' AND epoch = ?
            LIMIT 1
          `).get(CURRENT_STORAGE_SCOPE, latestWeeklyEpochWithFlag),
        )
      : weeklyJackpotEpoch === null || isSafePositiveInteger(weeklyJackpotEpoch);

  return {
    latestDaily: latestDailyRow
      ? {
          epoch: String(latestDailyRow.epoch ?? "0"),
          amount: String(latestDailyRow.amount ?? "0"),
          blockNumber: String(latestDailyRow.block_number ?? "0"),
        }
      : null,
    latestWeekly: latestWeeklyRow
      ? {
          epoch: String(latestWeeklyRow.epoch ?? "0"),
          amount: String(latestWeeklyRow.amount ?? "0"),
          blockNumber: String(latestWeeklyRow.block_number ?? "0"),
        }
      : null,
    latestDailyEpochWithFlag:
      latestDailyEpochWithFlag !== null && isSafePositiveInteger(latestDailyEpochWithFlag)
        ? latestDailyEpochWithFlag
        : null,
    latestWeeklyEpochWithFlag:
      latestWeeklyEpochWithFlag !== null && isSafePositiveInteger(latestWeeklyEpochWithFlag)
        ? latestWeeklyEpochWithFlag
        : null,
    hasLatestDailyInDb,
    hasLatestWeeklyInDb,
    latestStoredJackpotBlock:
      maxBlockRow && maxBlockRow.max_block != null && Number(maxBlockRow.max_block) > 0
        ? String(maxBlockRow.max_block)
        : null,
    totalStored: Number(totalCountRow?.cnt ?? 0),
  };
}


export function getBetCountsByEpoch(): Map<string, number> {
  const rows = prepareCached(
    `SELECT epoch, COUNT(*) AS cnt FROM ${SCOPED_BETS_TABLE} WHERE scope = ? GROUP BY epoch`,
  ).all(CURRENT_STORAGE_SCOPE) as Array<{ epoch: unknown; cnt: unknown }>;
  const counts = new Map<string, number>();
  for (const row of rows) {
    const ep = String(row.epoch ?? "");
    if (ep) counts.set(ep, Number(row.cnt ?? 0));
  }
  return counts;
}
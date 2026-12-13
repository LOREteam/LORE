import { getAddress } from "viem";
import { prepareCached } from "../db";
import {
  CURRENT_STORAGE_SCOPE,
  PRUNED_THROUGH_EPOCH_META_KEY,
  SCOPED_BETS_TABLE,
  SCOPED_EPOCHS_TABLE,
  SCOPED_STANDING_ORDERS_TABLE,
  SCOPED_USER_ACTIVITY_TABLE,
  bumpPublicReadModelRevision,
  bumpSeasonXpDataRevision,
  didStatementChangeRow,
  getMetaNumber,
  getMetaValue,
  isSafePositiveInteger,
  normalizeIndexerLogIndex,
  normalizeWallet,
  parseAmountWei,
  parseGlobalStatsAmountWei,
  parseJsonArray,
  parseSafePositiveIntegerString,
  requestStandingOrderSyncInTransaction,
  runInTransaction,
  setMetaValue,
} from "./core";
import {
  ensureGlobalStatsAggregateReadyInTransaction,
  finalizeGlobalStatsAggregateAfterRawMutationInTransaction,
  setLastIndexedBlockInTransaction,
} from "./globalStats";
import {
  ensureLeaderboardReadModelReadyInTransaction,
  finalizeLeaderboardReadModelAfterRawMutationInTransaction,
  markLeaderboardEpochDirtyInTransaction,
} from "./leaderboard";

export function setMetaBigInt(key: string, value: bigint) {
  if (key === "lastIndexedBlock") {
    runInTransaction(() => {
      if (setLastIndexedBlockInTransaction(value)) {
        bumpPublicReadModelRevision();
      }
    }, "meta_last_indexed_block");
    return;
  }
  setMetaValue(key, value.toString());
}

export function setMetaNumber(key: string, value: number) {
  if (key === "lastIndexedBlock") {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error("last indexed block metadata must be a non-negative safe integer");
    }
    setMetaBigInt(key, BigInt(value));
    return;
  }
  if (key === "currentEpoch") {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error("currentEpoch metadata must be a non-negative safe integer");
    }
    runInTransaction(() => {
      const next = String(value);
      if (getMetaValue(key) !== next) {
        setMetaValue(key, next);
      }
      syncStandingOrderBetsInTransaction();
    }, "meta_current_epoch");
    return;
  }
  if (!Number.isFinite(value)) {
    throw new Error(`metadata "${key}" must be a finite number`);
  }
  setMetaValue(key, String(value));
}

export interface StandingOrderPlacementInput {
  id: string;
  user: string;
  startEpoch: string;
  endEpoch: string;
  tileMask: number;
  tileIds: number[];
  amounts: string[];
  costPerEpoch: string;
  costPerEpochNum: number;
  totalCost: string;
  txHash: string;
  logIndex: string;
  blockNumber: string;
}

export interface StandingOrderCancellationInput {
  user: string;
  cancelledFromEpoch: string;
  blockNumber: string;
  logIndex?: string;
}

export interface StandingOrderSettlementInput {
  user: string;
  toEpoch: string;
  blockNumber: string;
}

export interface StandingOrderStorageRecord {
  id: string;
  user: string;
  startEpoch: number;
  endEpoch: number;
  cancelledFromEpoch: number | null;
  cancelledBlockNumber: number | null;
  settledThroughEpoch: number | null;
  settledBlockNumber: number | null;
  tileMask: number;
  tileIds: number[];
  amounts: string[];
  costPerEpoch: string;
  costPerEpochNum: number;
  totalCost: string;
  txHash: string;
  logIndex: number;
  blockNumber: number;
}

type StoredStandingOrderRow = {
  id: string;
  user: string;
  startEpoch: number;
  endEpoch: number;
  cancelledFromEpoch: number | null;
  settledThroughEpoch: number | null;
  tileIdsJson: string;
  amountsJson: string;
  costPerEpoch: string;
  costPerEpochNum: number;
  txHash: string;
  logIndex: number;
  blockNumber: number;
};

function mapStandingOrderStorageRecord(row: Record<string, unknown>): StandingOrderStorageRecord {
  return {
    id: String(row.id ?? ""),
    user: String(row.user ?? ""),
    startEpoch: Number(row.start_epoch ?? 0),
    endEpoch: Number(row.end_epoch ?? 0),
    cancelledFromEpoch: row.cancelled_from_epoch == null ? null : Number(row.cancelled_from_epoch),
    cancelledBlockNumber: row.cancelled_block_number == null ? null : Number(row.cancelled_block_number),
    settledThroughEpoch: row.settled_through_epoch == null ? null : Number(row.settled_through_epoch),
    settledBlockNumber: row.settled_block_number == null ? null : Number(row.settled_block_number),
    tileMask: Number(row.tile_mask ?? 0),
    tileIds: parseJsonArray<number>(row.tile_ids_json),
    amounts: parseJsonArray<string>(row.amounts_json),
    costPerEpoch: String(row.cost_per_epoch ?? "0"),
    costPerEpochNum: Number(row.cost_per_epoch_num ?? 0),
    totalCost: String(row.total_cost ?? "0"),
    txHash: String(row.tx_hash ?? ""),
    logIndex: Number(row.log_index ?? 0),
    blockNumber: Number(row.block_number ?? 0),
  };
}

export function syncStandingOrderBetsInTransaction(options?: { deferModelSync?: boolean }) {
  if (!options?.deferModelSync && !requestStandingOrderSyncInTransaction()) {
    return;
  }
  const readiness = ensureGlobalStatsAggregateReadyInTransaction();
  const leaderboardReadiness = ensureLeaderboardReadModelReadyInTransaction();

  const rawPrunedThrough = getMetaNumber(PRUNED_THROUGH_EPOCH_META_KEY);
  const prunedThrough = rawPrunedThrough !== null && isSafePositiveInteger(rawPrunedThrough) ? rawPrunedThrough : 0;

  const orderRows = (prunedThrough > 0
    ? prepareCached(`
        SELECT id, user, start_epoch, end_epoch, cancelled_from_epoch, settled_through_epoch,
               tile_ids_json, amounts_json, cost_per_epoch, cost_per_epoch_num,
               tx_hash, log_index, block_number
        FROM ${SCOPED_STANDING_ORDERS_TABLE}
        WHERE scope = ? AND end_epoch > ? AND (cancelled_from_epoch IS NULL OR cancelled_from_epoch > ?)
        ORDER BY block_number ASC, log_index ASC
      `).all(CURRENT_STORAGE_SCOPE, prunedThrough, prunedThrough + 1)
    : prepareCached(`
        SELECT id, user, start_epoch, end_epoch, cancelled_from_epoch, settled_through_epoch,
               tile_ids_json, amounts_json, cost_per_epoch, cost_per_epoch_num,
               tx_hash, log_index, block_number
        FROM ${SCOPED_STANDING_ORDERS_TABLE}
        WHERE scope = ?
        ORDER BY block_number ASC, log_index ASC
      `).all(CURRENT_STORAGE_SCOPE)
  ) as Array<Record<string, unknown>>;

  if (orderRows.length === 0) {
    if (!options?.deferModelSync && (readiness.needsRevisionBump || leaderboardReadiness.needsRevisionBump)) {
      bumpPublicReadModelRevision();
    }
    return;
  }

  const orders: StoredStandingOrderRow[] = [];
  const orderByCoordKey = new Map<string, StoredStandingOrderRow>();
  const distinctUsers = new Set<string>();
  let minStartEpoch = Number.MAX_SAFE_INTEGER;
  let maxEndEpoch = 0;

  for (const row of orderRows) {
    const user = normalizeWallet(String(row.user ?? ""));
    const startEpoch = Number(row.start_epoch ?? 0);
    const endEpoch = Number(row.end_epoch ?? 0);
    const txHash = String(row.tx_hash ?? "").toLowerCase().trim();
    const logIndex = Number(row.log_index ?? -1);
    const blockNumber = Number(row.block_number ?? 0);
    if (!user || !isSafePositiveInteger(startEpoch) || !isSafePositiveInteger(endEpoch) ||
      endEpoch < startEpoch || !/^0x[0-9a-f]{64}$/.test(txHash) ||
      !Number.isSafeInteger(logIndex) || logIndex < 0 || !isSafePositiveInteger(blockNumber)) {
      continue;
    }
    const order: StoredStandingOrderRow = {
      id: String(row.id ?? ""),
      user,
      startEpoch,
      endEpoch,
      cancelledFromEpoch: row.cancelled_from_epoch == null ? null : Number(row.cancelled_from_epoch),
      settledThroughEpoch: row.settled_through_epoch == null ? null : Number(row.settled_through_epoch),
      tileIdsJson: String(row.tile_ids_json ?? "[]"),
      amountsJson: String(row.amounts_json ?? "[]"),
      costPerEpoch: String(row.cost_per_epoch ?? "0"),
      costPerEpochNum: Number(row.cost_per_epoch_num ?? 0),
      txHash,
      logIndex,
      blockNumber,
    };
    orders.push(order);
    orderByCoordKey.set(`${txHash}_${logIndex}`, order);
    distinctUsers.add(user);
    if (startEpoch < minStartEpoch) minStartEpoch = startEpoch;
    if (endEpoch > maxEndEpoch) maxEndEpoch = endEpoch;
  }

  if (orders.length === 0) {
    if (!options?.deferModelSync && (readiness.needsRevisionBump || leaderboardReadiness.needsRevisionBump)) {
      bumpPublicReadModelRevision();
    }
    return;
  }

  const rawCurrentEpoch = getMetaNumber("currentEpoch");
  const currentEpoch = rawCurrentEpoch !== null && isSafePositiveInteger(rawCurrentEpoch) ? rawCurrentEpoch : 0;

  const epochMap = new Map<number, { totalPool: string; hasPositivePool: boolean; resolvedBlock: number | null }>();
  const epochRows = prepareCached(`
    SELECT epoch, total_pool, resolved_block
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ? AND epoch >= ? AND epoch <= ?
  `).all(CURRENT_STORAGE_SCOPE, minStartEpoch, maxEndEpoch) as Array<Record<string, unknown>>;
  for (const row of epochRows) {
    const ep = Number(row.epoch ?? 0);
    if (!isSafePositiveInteger(ep)) continue;
    const rb = row.resolved_block == null ? null : Number(row.resolved_block);
    const totalPool = String(row.total_pool ?? "0");
    epochMap.set(ep, {
      totalPool,
      hasPositivePool: parseAmountWei(totalPool) > 0n,
      resolvedBlock: rb !== null && isSafePositiveInteger(rb) ? rb : null,
    });
  }

  type ExistingBetRow = {
    id: string;
    user: string;
    epoch: number;
    tileIdsJson: string;
    amountsJson: string;
    totalAmount: string;
    totalAmountNum: number;
    txHash: string;
    blockNumber: number;
  };
  const existingMaterialized = new Map<string, ExistingBetRow>();
  const userList = [...distinctUsers];
  const userChunkSize = 400;
  const maxEffectiveEndEpoch = currentEpoch > 0 ? Math.min(maxEndEpoch, currentEpoch) : maxEndEpoch;
  for (let offset = 0; offset < userList.length; offset += userChunkSize) {
    const slice = userList.slice(offset, offset + userChunkSize);
    const betRows = prepareCached(`
      SELECT id, user, epoch, tile_ids_json, amounts_json, total_amount, total_amount_num, tx_hash, block_number
      FROM ${SCOPED_BETS_TABLE}
      WHERE scope = ? AND epoch >= ? AND epoch <= ? AND user IN (SELECT value FROM json_each(?))
    `).all(CURRENT_STORAGE_SCOPE, minStartEpoch, maxEffectiveEndEpoch, JSON.stringify(slice)) as Array<Record<string, unknown>>;
    for (const row of betRows) {
      const id = String(row.id ?? "");
      const match = /^([1-9]\d*)_(0x[0-9a-f]{64}_\d+)$/.exec(id);
      if (!match) continue;
      const ownerOrder = orderByCoordKey.get(match[2]);
      const rowUser = normalizeWallet(String(row.user ?? ""));
      if (!ownerOrder || ownerOrder.user !== rowUser) continue;
      existingMaterialized.set(id, {
        id,
        user: rowUser,
        epoch: Number(row.epoch ?? 0),
        tileIdsJson: String(row.tile_ids_json ?? "[]"),
        amountsJson: String(row.amounts_json ?? "[]"),
        totalAmount: String(row.total_amount ?? "0"),
        totalAmountNum: Number(row.total_amount_num ?? 0),
        txHash: String(row.tx_hash ?? "").toLowerCase(),
        blockNumber: Number(row.block_number ?? 0),
      });
    }
  }

  type DesiredBetRow = {
    id: string;
    user: string;
    epoch: number;
    tileIdsJson: string;
    amountsJson: string;
    totalAmount: string;
    totalAmountNum: number;
    txHash: string;
    blockNumber: number;
  };
  const desiredRows = new Map<string, DesiredBetRow>();
  for (const order of orders) {
    const minEpoch = Math.max(order.startEpoch, prunedThrough + 1);
    const effectiveEnd = order.cancelledFromEpoch !== null
      ? Math.min(order.endEpoch, order.cancelledFromEpoch - 1)
      : order.endEpoch;
    if (effectiveEnd < minEpoch) continue;

    for (let epoch = minEpoch; epoch <= effectiveEnd; epoch += 1) {
      const epochRow = epochMap.get(epoch);
      let blockNumber: number;
      if (epochRow) {
        if (!epochRow.hasPositivePool) continue;
        blockNumber = epochRow.resolvedBlock ?? order.blockNumber;
      } else {
        if (!(currentEpoch > 0 && epoch <= currentEpoch)) continue;
        blockNumber = order.blockNumber;
      }
      const id = `${epoch}_${order.txHash}_${order.logIndex}`;
      desiredRows.set(id, {
        id,
        user: order.user,
        epoch,
        tileIdsJson: order.tileIdsJson,
        amountsJson: order.amountsJson,
        totalAmount: order.costPerEpoch,
        totalAmountNum: order.costPerEpochNum,
        txHash: order.txHash,
        blockNumber,
      });
    }
  }

  const deleteBetStmt = prepareCached(`DELETE FROM ${SCOPED_BETS_TABLE} WHERE scope = ? AND id = ?`);
  const deleteActivityStmt = prepareCached(`
    DELETE FROM ${SCOPED_USER_ACTIVITY_TABLE}
    WHERE scope = ? AND event_id = ? AND activity_type = 'bet'
  `);
  const upsertBetStmt = prepareCached(`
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
  `);
  const upsertActivityStmt = prepareCached(`
    INSERT INTO ${SCOPED_USER_ACTIVITY_TABLE}(
      scope, event_id, user, activity_type, epoch, amount, amount_num, tx_hash, block_number
    )
    VALUES(?, ?, ?, 'bet', ?, ?, ?, ?, ?)
    ON CONFLICT(scope, event_id) DO UPDATE SET
      user = excluded.user,
      activity_type = 'bet',
      epoch = excluded.epoch,
      amount = excluded.amount,
      amount_num = excluded.amount_num,
      tx_hash = excluded.tx_hash,
      block_number = excluded.block_number
  `);

  let changed = false;
  let volumeWeiDelta = 0n;

  for (const [id, prev] of existingMaterialized) {
    if (desiredRows.has(id)) continue;
    if (didStatementChangeRow(deleteBetStmt.run(CURRENT_STORAGE_SCOPE, id))) {
      changed = true;
      volumeWeiDelta -= parseGlobalStatsAmountWei(prev.totalAmount);
      if (isSafePositiveInteger(prev.epoch)) {
        markLeaderboardEpochDirtyInTransaction(prev.epoch);
      }
    }
    deleteActivityStmt.run(CURRENT_STORAGE_SCOPE, id);
  }

  for (const [id, next] of desiredRows) {
    const prev = existingMaterialized.get(id);
    const isUnchanged = prev !== undefined &&
      prev.user === next.user &&
      prev.epoch === next.epoch &&
      prev.tileIdsJson === next.tileIdsJson &&
      prev.amountsJson === next.amountsJson &&
      prev.totalAmount === next.totalAmount &&
      prev.totalAmountNum === next.totalAmountNum &&
      prev.txHash === next.txHash &&
      prev.blockNumber === next.blockNumber;
    if (isUnchanged) continue;

    const betChanged = didStatementChangeRow(upsertBetStmt.run(
      CURRENT_STORAGE_SCOPE,
      next.id,
      next.user,
      next.epoch,
      next.tileIdsJson,
      next.amountsJson,
      next.totalAmount,
      next.totalAmountNum,
      next.txHash,
      next.blockNumber,
    ));
    upsertActivityStmt.run(
      CURRENT_STORAGE_SCOPE,
      next.id,
      next.user,
      next.epoch,
      next.totalAmount,
      next.totalAmountNum,
      next.txHash,
      next.blockNumber,
    );
    if (betChanged) {
      changed = true;
      volumeWeiDelta += parseGlobalStatsAmountWei(next.totalAmount) -
        parseGlobalStatsAmountWei(prev?.totalAmount);
      markLeaderboardEpochDirtyInTransaction(next.epoch);
    }
  }

  if (options?.deferModelSync) return;

  const aggregateChanged = finalizeGlobalStatsAggregateAfterRawMutationInTransaction(
    { volumeWei: volumeWeiDelta },
    changed,
  );
  const leaderboardChanged = finalizeLeaderboardReadModelAfterRawMutationInTransaction(changed);
  if (changed) {
    bumpSeasonXpDataRevision();
  }
  if (
    aggregateChanged ||
    leaderboardChanged ||
    readiness.needsRevisionBump ||
    leaderboardReadiness.needsRevisionBump
  ) {
    bumpPublicReadModelRevision();
  }
}

export function applyStandingOrderStorageUpdates(input: {
  placements?: StandingOrderPlacementInput[];
  cancellations?: StandingOrderCancellationInput[];
  settlements?: StandingOrderSettlementInput[];
}) {
  const placements = input.placements ?? [];
  const cancellations = input.cancellations ?? [];
  const settlements = input.settlements ?? [];
  if (placements.length === 0 && cancellations.length === 0 && settlements.length === 0) return;

  const upsertPlacementStmt = prepareCached(`
    INSERT INTO ${SCOPED_STANDING_ORDERS_TABLE}(
      scope, id, user, start_epoch, end_epoch, tile_mask, tile_ids_json, amounts_json,
      cost_per_epoch, cost_per_epoch_num, total_cost, tx_hash, log_index, block_number
    )
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope, id) DO UPDATE SET
      user = excluded.user,
      start_epoch = MAX(${SCOPED_STANDING_ORDERS_TABLE}.start_epoch, excluded.start_epoch),
      end_epoch = excluded.end_epoch,
      tile_mask = excluded.tile_mask,
      tile_ids_json = excluded.tile_ids_json,
      amounts_json = excluded.amounts_json,
      cost_per_epoch = excluded.cost_per_epoch,
      cost_per_epoch_num = excluded.cost_per_epoch_num,
      total_cost = excluded.total_cost,
      tx_hash = excluded.tx_hash,
      log_index = excluded.log_index,
      block_number = excluded.block_number
    WHERE excluded.block_number >= ${SCOPED_STANDING_ORDERS_TABLE}.block_number
  `);

  const findTargetForCancelWithLogStmt = prepareCached(`
    SELECT id
    FROM ${SCOPED_STANDING_ORDERS_TABLE}
    WHERE scope = ?
      AND user = ?
      AND start_epoch <= ?
      AND end_epoch >= ?
      AND (block_number < ? OR (block_number = ? AND log_index < ?))
    ORDER BY block_number DESC, log_index DESC
    LIMIT 1
  `);
  const findTargetForCancelStmt = prepareCached(`
    SELECT id
    FROM ${SCOPED_STANDING_ORDERS_TABLE}
    WHERE scope = ?
      AND user = ?
      AND start_epoch <= ?
      AND end_epoch >= ?
      AND block_number <= ?
    ORDER BY block_number DESC, log_index DESC
    LIMIT 1
  `);
  const updateCancelStmt = prepareCached(`
    UPDATE ${SCOPED_STANDING_ORDERS_TABLE}
    SET cancelled_from_epoch = ?, cancelled_block_number = ?
    WHERE scope = ?
      AND id = ?
      AND (cancelled_block_number IS NULL OR ? >= cancelled_block_number)
  `);

  const findTargetForSettleStmt = prepareCached(`
    SELECT id
    FROM ${SCOPED_STANDING_ORDERS_TABLE}
    WHERE scope = ?
      AND user = ?
      AND start_epoch <= ?
      AND end_epoch >= ?
      AND block_number <= ?
    ORDER BY block_number DESC, log_index DESC
    LIMIT 1
  `);
  const updateSettleStmt = prepareCached(`
    UPDATE ${SCOPED_STANDING_ORDERS_TABLE}
    SET settled_through_epoch = MAX(COALESCE(settled_through_epoch, 0), ?),
        settled_block_number = ?
    WHERE scope = ?
      AND id = ?
      AND (settled_block_number IS NULL OR ? >= settled_block_number)
  `);

  runInTransaction(() => {
    for (const row of placements) {
      const id = row.id.trim().toLowerCase();
      const txHash = row.txHash.trim().toLowerCase();
      const logIndex = normalizeIndexerLogIndex(row.logIndex);
      const startEpoch = parseSafePositiveIntegerString(row.startEpoch);
      const endEpoch = parseSafePositiveIntegerString(row.endEpoch);
      const blockNumber = parseSafePositiveIntegerString(row.blockNumber);
      let user: string;
      try {
        user = getAddress(row.user.trim().replace(/^0X/, "0x")).toLowerCase();
      } catch {
        continue;
      }
      if (!id || !/^0x[0-9a-f]{64}$/.test(txHash) || logIndex === null ||
        startEpoch === null || endEpoch === null || endEpoch < startEpoch ||
        blockNumber === null || !Number.isSafeInteger(row.tileMask) || row.tileMask <= 0 ||
        !Number.isFinite(row.costPerEpochNum)) {
        continue;
      }
      upsertPlacementStmt.run(
        CURRENT_STORAGE_SCOPE,
        id,
        user,
        startEpoch,
        endEpoch,
        row.tileMask,
        JSON.stringify(row.tileIds),
        JSON.stringify(row.amounts),
        row.costPerEpoch,
        row.costPerEpochNum,
        row.totalCost,
        txHash,
        Number(logIndex),
        blockNumber,
      );
    }

    for (const cancel of cancellations) {
      const cancelledFromEpoch = parseSafePositiveIntegerString(cancel.cancelledFromEpoch);
      const blockNumber = parseSafePositiveIntegerString(cancel.blockNumber);
      const cancelLogIndex = cancel.logIndex === undefined ? null : normalizeIndexerLogIndex(cancel.logIndex);
      let user: string;
      try {
        user = getAddress(cancel.user.trim().replace(/^0X/, "0x")).toLowerCase();
      } catch {
        continue;
      }
      if (cancelledFromEpoch === null || blockNumber === null) continue;
      const target = (
        cancelLogIndex !== null
          ? findTargetForCancelWithLogStmt.get(
              CURRENT_STORAGE_SCOPE,
              user,
              cancelledFromEpoch,
              cancelledFromEpoch,
              blockNumber,
              blockNumber,
              Number(cancelLogIndex),
            )
          : findTargetForCancelStmt.get(
              CURRENT_STORAGE_SCOPE,
              user,
              cancelledFromEpoch,
              cancelledFromEpoch,
              blockNumber,
            )
      ) as { id?: unknown } | undefined;
      if (typeof target?.id !== "string" || !target.id) continue;
      updateCancelStmt.run(
        cancelledFromEpoch,
        blockNumber,
        CURRENT_STORAGE_SCOPE,
        target.id,
        blockNumber,
      );
    }

    for (const settle of settlements) {
      const toEpoch = parseSafePositiveIntegerString(settle.toEpoch);
      const blockNumber = parseSafePositiveIntegerString(settle.blockNumber);
      let user: string;
      try {
        user = getAddress(settle.user.trim().replace(/^0X/, "0x")).toLowerCase();
      } catch {
        continue;
      }
      if (toEpoch === null || blockNumber === null) continue;
      const target = findTargetForSettleStmt.get(
        CURRENT_STORAGE_SCOPE,
        user,
        toEpoch,
        toEpoch,
        blockNumber,
      ) as { id?: unknown } | undefined;
      if (typeof target?.id !== "string" || !target.id) continue;
      updateSettleStmt.run(
        toEpoch,
        blockNumber,
        CURRENT_STORAGE_SCOPE,
        target.id,
        blockNumber,
      );
    }

    syncStandingOrderBetsInTransaction();
  }, "standing_orders");
}

export function getStandingOrdersForUser(user: string): StandingOrderStorageRecord[] {
  let normalizedUser: string;
  try {
    normalizedUser = getAddress(user.trim().replace(/^0X/, "0x")).toLowerCase();
  } catch {
    return [];
  }
  const rows = prepareCached(`
    SELECT id, user, start_epoch, end_epoch, cancelled_from_epoch, cancelled_block_number,
           settled_through_epoch, settled_block_number, tile_mask, tile_ids_json, amounts_json,
           cost_per_epoch, cost_per_epoch_num, total_cost, tx_hash, log_index, block_number
    FROM ${SCOPED_STANDING_ORDERS_TABLE}
    WHERE scope = ? AND user = ?
    ORDER BY block_number DESC, log_index DESC
  `).all(CURRENT_STORAGE_SCOPE, normalizedUser) as Array<Record<string, unknown>>;
  return rows.map(mapStandingOrderStorageRecord);
}

export function getActiveStandingOrdersForEpoch(epoch: number): StandingOrderStorageRecord[] {
  if (!isSafePositiveInteger(epoch)) return [];
  const rows = prepareCached(`
    SELECT id, user, start_epoch, end_epoch, cancelled_from_epoch, cancelled_block_number,
           settled_through_epoch, settled_block_number, tile_mask, tile_ids_json, amounts_json,
           cost_per_epoch, cost_per_epoch_num, total_cost, tx_hash, log_index, block_number
    FROM ${SCOPED_STANDING_ORDERS_TABLE}
    WHERE scope = ?
      AND start_epoch <= ?
      AND end_epoch >= ?
      AND (cancelled_from_epoch IS NULL OR cancelled_from_epoch > ?)
    ORDER BY block_number ASC, log_index ASC
  `).all(CURRENT_STORAGE_SCOPE, epoch, epoch, epoch) as Array<Record<string, unknown>>;
  return rows.map(mapStandingOrderStorageRecord);
}

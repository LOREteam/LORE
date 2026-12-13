import { prepareCached } from "../db";
import {
  CURRENT_STORAGE_SCOPE,
  GLOBAL_STATS_ARCHIVE_BASELINE_META_KEY,
  GLOBAL_STATS_MODEL_VERSION,
  SCOPED_BETS_TABLE,
  SCOPED_EPOCHS_TABLE,
  SCOPED_GLOBAL_STATS_AGGREGATE_TABLE,
  SCOPED_GLOBAL_STATS_DIRTY_TABLE,
  SCOPED_PROTOCOL_FEE_FLUSHES_TABLE,
  bumpPublicReadModelRevision,
  getMetaJsonStrict,
  getMetaValue,
  parseGlobalStatsAmountWei,
  parseSafeNonNegativeCount,
  readRawPublicReadModelRevision,
  readSqliteDataVersion,
  runInTransaction,
  setMetaValue,
} from "./core";

export type GlobalStatsAggregate = {
  totalVolumeWei: string;
  totalBurnWei: string;
  resolvedEpochs: number;
  lastIndexedBlock: string;
};

export type GlobalStatsAggregateRecord = Record<string, unknown>;

export type GlobalStatsAggregateDelta = {
  volumeWei?: bigint;
  burnWei?: bigint;
  epochCount?: number;
  lastIndexedBlock?: string;
};

export type GlobalStatsAggregateReadiness = {
  needsRevisionBump: boolean;
};

export function parseCanonicalNonNegativeBigInt(value: unknown, label: string) {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)$/.test(value)) {
    throw new Error(`${label} is not a canonical non-negative integer`);
  }
  const parsed = BigInt(value);
  if (parsed.toString() !== value) {
    throw new Error(`${label} is not a canonical non-negative integer`);
  }
  return parsed;
}

export function getGlobalStatsAggregateRecord() {
  return prepareCached(`
    SELECT model_version, total_volume_wei, total_burn_wei, epoch_count, last_indexed_block
    FROM ${SCOPED_GLOBAL_STATS_AGGREGATE_TABLE}
    WHERE scope = ?
  `).get(CURRENT_STORAGE_SCOPE) as GlobalStatsAggregateRecord | undefined;
}

export function isGlobalStatsAggregateDirty() {
  return prepareCached(`
    SELECT 1 AS dirty
    FROM ${SCOPED_GLOBAL_STATS_DIRTY_TABLE}
    WHERE scope = ?
  `).get(CURRENT_STORAGE_SCOPE) !== undefined;
}

export function clearGlobalStatsAggregateDirtyInTransaction() {
  prepareCached(`DELETE FROM ${SCOPED_GLOBAL_STATS_DIRTY_TABLE} WHERE scope = ?`)
    .run(CURRENT_STORAGE_SCOPE);
}

export function decodeGlobalStatsAggregateRecord(record: GlobalStatsAggregateRecord): GlobalStatsAggregate {
  if (record.model_version !== GLOBAL_STATS_MODEL_VERSION) {
    throw new Error("Global stats aggregate model is unavailable");
  }
  const totalVolumeWei = parseCanonicalNonNegativeBigInt(
    record.total_volume_wei,
    "global stats total volume",
  );
  const totalBurnWei = parseCanonicalNonNegativeBigInt(
    record.total_burn_wei,
    "global stats total burn",
  );
  const resolvedEpochs = parseSafeNonNegativeCount(record.epoch_count, "global stats epoch count");
  const lastIndexedBlock = parseCanonicalNonNegativeBigInt(
    record.last_indexed_block,
    "global stats last indexed block",
  );

  return {
    totalVolumeWei: totalVolumeWei.toString(),
    totalBurnWei: totalBurnWei.toString(),
    resolvedEpochs,
    lastIndexedBlock: lastIndexedBlock.toString(),
  };
}

/** Read-only canonical indexer watermark: absent is 0; malformed or negative metadata fails closed. */
export function getCanonicalLastIndexedBlock() {
  const raw = getMetaValue("lastIndexedBlock");
  if (raw === null) return "0";
  try {
    const parsed = BigInt(raw);
    if (parsed < 0n) throw new Error("last indexed block metadata is invalid");
    return parsed.toString();
  } catch {
    throw new Error("last indexed block metadata is invalid");
  }
}

export function getGlobalStatsArchiveBaseline() {
  const baseline = getMetaJsonStrict<{
    totalVolumeWei?: unknown;
    totalBurnWei?: unknown;
    resolvedEpochs?: unknown;
  }>(GLOBAL_STATS_ARCHIVE_BASELINE_META_KEY);
  if (!baseline) {
    return {
      totalVolumeWei: 0n,
      totalBurnWei: 0n,
      resolvedEpochs: 0,
    };
  }
  return {
    totalVolumeWei: parseCanonicalNonNegativeBigInt(baseline.totalVolumeWei ?? "0", "archived global stats total volume"),
    totalBurnWei: parseCanonicalNonNegativeBigInt(baseline.totalBurnWei ?? "0", "archived global stats total burn"),
    resolvedEpochs: parseSafeNonNegativeCount(baseline.resolvedEpochs ?? 0, "archived global stats epoch count"),
  };
}

export function writeGlobalStatsArchiveBaselineInTransaction(baseline: {
  totalVolumeWei: bigint;
  totalBurnWei: bigint;
  resolvedEpochs: number;
}) {
  setMetaValue(
    GLOBAL_STATS_ARCHIVE_BASELINE_META_KEY,
    JSON.stringify({
      totalVolumeWei: baseline.totalVolumeWei.toString(),
      totalBurnWei: baseline.totalBurnWei.toString(),
      resolvedEpochs: baseline.resolvedEpochs,
    }),
  );
}

function iterateStatementRows(
  stmt: ReturnType<typeof prepareCached>,
  ...params: Parameters<ReturnType<typeof prepareCached>["all"]>
): Iterable<Record<string, unknown>> {
  const maybeIterable = stmt as unknown as {
    iterate?: (...args: unknown[]) => IterableIterator<Record<string, unknown>>;
  };
  if (typeof maybeIterable.iterate === "function") {
    return maybeIterable.iterate(...params);
  }
  return stmt.all(...params) as Array<Record<string, unknown>>;
}

export function calculateGlobalStatsAggregateFromRaw(): GlobalStatsAggregate {
  const archivedBaseline = getGlobalStatsArchiveBaseline();
  let betVolumeWei = archivedBaseline.totalVolumeWei;
  const betStmt = prepareCached(`
    SELECT total_amount
    FROM ${SCOPED_BETS_TABLE}
    WHERE scope = ?
  `);
  for (const row of iterateStatementRows(betStmt, CURRENT_STORAGE_SCOPE)) {
    betVolumeWei += parseGlobalStatsAmountWei(row.total_amount);
  }

  let burnWei = archivedBaseline.totalBurnWei;
  const feeStmt = prepareCached(`
    SELECT burn_amount
    FROM ${SCOPED_PROTOCOL_FEE_FLUSHES_TABLE}
    WHERE scope = ?
  `);
  for (const row of iterateStatementRows(feeStmt, CURRENT_STORAGE_SCOPE)) {
    burnWei += parseGlobalStatsAmountWei(row.burn_amount);
  }

  const resolved = prepareCached(`
    SELECT COUNT(*) AS count
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ?
  `).get(CURRENT_STORAGE_SCOPE) as { count?: unknown } | undefined;

  return {
    totalVolumeWei: betVolumeWei.toString(),
    totalBurnWei: burnWei.toString(),
    resolvedEpochs:
      archivedBaseline.resolvedEpochs +
      parseSafeNonNegativeCount(resolved?.count ?? 0, "raw global stats epoch count"),
    lastIndexedBlock: getCanonicalLastIndexedBlock(),
  };
}

export function writeGlobalStatsAggregate(aggregate: GlobalStatsAggregate) {
  prepareCached(`
    INSERT INTO ${SCOPED_GLOBAL_STATS_AGGREGATE_TABLE}(
      scope, model_version, total_volume_wei, total_burn_wei, epoch_count, last_indexed_block
    ) VALUES(?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope) DO UPDATE SET
      model_version = excluded.model_version,
      total_volume_wei = excluded.total_volume_wei,
      total_burn_wei = excluded.total_burn_wei,
      epoch_count = excluded.epoch_count,
      last_indexed_block = excluded.last_indexed_block
  `).run(
    CURRENT_STORAGE_SCOPE,
    GLOBAL_STATS_MODEL_VERSION,
    aggregate.totalVolumeWei,
    aggregate.totalBurnWei,
    aggregate.resolvedEpochs,
    aggregate.lastIndexedBlock,
  );
}

export function rebuildGlobalStatsAggregateInTransaction() {
  const aggregate = calculateGlobalStatsAggregateFromRaw();
  writeGlobalStatsAggregate(aggregate);
  clearGlobalStatsAggregateDirtyInTransaction();
  return aggregate;
}

export function ensureGlobalStatsAggregateReadyInTransaction(): GlobalStatsAggregateReadiness {
  const record = getGlobalStatsAggregateRecord();
  const wasDirty = isGlobalStatsAggregateDirty();
  if (record === undefined) {
    rebuildGlobalStatsAggregateInTransaction();
    return { needsRevisionBump: wasDirty };
  }

  const modelVersion = parseSafeNonNegativeCount(
    record.model_version,
    "global stats aggregate model version",
  );
  if (modelVersion > GLOBAL_STATS_MODEL_VERSION) {
    throw new Error("Global stats aggregate model version is newer than this runtime");
  }
  if (modelVersion !== GLOBAL_STATS_MODEL_VERSION || wasDirty) {
    rebuildGlobalStatsAggregateInTransaction();
    return { needsRevisionBump: true };
  }

  decodeGlobalStatsAggregateRecord(record);
  return { needsRevisionBump: false };
}

export function ensureGlobalStatsAggregate() {
  const existingBefore = getGlobalStatsAggregateRecord();
  const wasDirtyBefore = isGlobalStatsAggregateDirty();
  if (!wasDirtyBefore && existingBefore !== undefined && existingBefore.model_version === GLOBAL_STATS_MODEL_VERSION) {
    try {
      decodeGlobalStatsAggregateRecord(existingBefore);
      return;
    } catch {
      // Fall through to off-lock calculation when stored payload is malformed.
    }
  }
  const revBefore = readRawPublicReadModelRevision();
  const dataVerBefore = readSqliteDataVersion();
  const precomputedAggregate = calculateGlobalStatsAggregateFromRaw();
  runInTransaction(() => {
    const unchanged =
      readSqliteDataVersion() === dataVerBefore &&
      readRawPublicReadModelRevision() === revBefore &&
      isGlobalStatsAggregateDirty() === wasDirtyBefore;
    if (unchanged) {
      writeGlobalStatsAggregate(precomputedAggregate);
      clearGlobalStatsAggregateDirtyInTransaction();
      if (wasDirtyBefore) bumpPublicReadModelRevision();
      return;
    }
    const readiness = ensureGlobalStatsAggregateReadyInTransaction();
    if (readiness.needsRevisionBump) bumpPublicReadModelRevision();
  }, "global_stats_backfill");
}

export function readGlobalStatsAggregate() {
  if (isGlobalStatsAggregateDirty()) {
    throw new Error("Global stats aggregate source data is dirty");
  }
  const record = getGlobalStatsAggregateRecord();
  if (record === undefined) {
    throw new Error("Global stats aggregate model is unavailable");
  }
  return decodeGlobalStatsAggregateRecord(record);
}

export function readGlobalStatsAggregateForSynchronizedMutationInTransaction() {
  const record = getGlobalStatsAggregateRecord();
  if (record === undefined) {
    throw new Error("Global stats aggregate model is unavailable");
  }
  return decodeGlobalStatsAggregateRecord(record);
}

export function applyGlobalStatsAggregateDeltaInTransaction({
  volumeWei = 0n,
  burnWei = 0n,
  epochCount = 0,
  lastIndexedBlock,
  forceWrite = false,
}: GlobalStatsAggregateDelta & { forceWrite?: boolean }) {
  if (!forceWrite && volumeWei === 0n && burnWei === 0n && epochCount === 0 && lastIndexedBlock === undefined) {
    return;
  }
  if (!Number.isSafeInteger(epochCount)) {
    throw new Error("global stats epoch delta must be a safe integer");
  }

  // Source mutation triggers deliberately set the dirty marker before this point.
  // Callers first establish a clean base in the same transaction, then use the
  // exact delta below and clear that marker after the aggregate write.
  const current = readGlobalStatsAggregateForSynchronizedMutationInTransaction();
  const nextVolumeWei = BigInt(current.totalVolumeWei) + volumeWei;
  const nextBurnWei = BigInt(current.totalBurnWei) + burnWei;
  const nextEpochCount = current.resolvedEpochs + epochCount;
  if (nextVolumeWei < 0n || nextBurnWei < 0n || !Number.isSafeInteger(nextEpochCount) || nextEpochCount < 0) {
    throw new Error("global stats aggregate delta would violate model invariants");
  }

  const nextLastIndexedBlock = lastIndexedBlock === undefined
    ? current.lastIndexedBlock
    : parseCanonicalNonNegativeBigInt(lastIndexedBlock, "global stats last indexed block").toString();
  writeGlobalStatsAggregate({
    totalVolumeWei: nextVolumeWei.toString(),
    totalBurnWei: nextBurnWei.toString(),
    resolvedEpochs: nextEpochCount,
    lastIndexedBlock: nextLastIndexedBlock,
  });
}

export function synchronizeGlobalStatsAggregateAfterSourceMutationInTransaction(delta: GlobalStatsAggregateDelta) {
  applyGlobalStatsAggregateDeltaInTransaction({ ...delta, forceWrite: true });
  clearGlobalStatsAggregateDirtyInTransaction();
}

export function finalizeGlobalStatsAggregateAfterRawMutationInTransaction(
  delta: GlobalStatsAggregateDelta,
  rawChanged: boolean,
) {
  if (rawChanged) {
    synchronizeGlobalStatsAggregateAfterSourceMutationInTransaction(delta);
    return true;
  }
  // SQLite reports changed rows for the UPSERTs above. If that invariant ever
  // diverges from a trigger firing, rebuild rather than leave a dirty model or
  // apply an unproven delta.
  if (isGlobalStatsAggregateDirty()) {
    rebuildGlobalStatsAggregateInTransaction();
    return true;
  }
  return false;
}


export function setLastIndexedBlockInTransaction(value: bigint): boolean {
  if (value < 0n) {
    throw new Error("last indexed block metadata must be non-negative");
  }
  ensureGlobalStatsAggregateReadyInTransaction();
  const canonical = value.toString();
  const previous = getMetaValue("lastIndexedBlock");
  if (previous === canonical) {
    synchronizeGlobalStatsAggregateAfterSourceMutationInTransaction({ lastIndexedBlock: canonical });
    return false;
  }
  setMetaValue("lastIndexedBlock", canonical);
  synchronizeGlobalStatsAggregateAfterSourceMutationInTransaction({ lastIndexedBlock: canonical });
  return true;
}


export function getGlobalStatsAggregate() {
  return readGlobalStatsAggregate();
}

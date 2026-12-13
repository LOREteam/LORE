import { createHash } from "node:crypto";
import { readdirSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  MINING_HOUR_EPOCHS_META_KEY,
  normalizeMiningHourEpochIds,
} from "../../app/lib/miningHour";
import {
  pruneSeasonMerkleHistory,
  SEASON_MERKLE_HISTORY_META_KEY,
  SEASON_MERKLE_META_KEY,
  SEASON_MERKLE_RETENTION_MS,
} from "../../app/lib/seasonXp";
import { db, dbPath, isDbShuttingDown, prepareCached } from "../db";
import {
  ACTIVE_CONTRACT_SCOPE_META_KEY,
  CONTRACT_SCOPE_PURGE_ENV,
  CURRENT_STORAGE_SCOPE,
  type IndexerBlockCheckpoint,
  type IndexerChunkCommit,
  type JsonMap,
  LEGACY_CONTRACT_META_KEYS,
  PRUNED_THROUGH_EPOCH_META_KEY,
  SCOPED_BETS_TABLE,
  SCOPED_EPOCHS_TABLE,
  SCOPED_GLOBAL_STATS_AGGREGATE_TABLE,
  SCOPED_GLOBAL_STATS_DIRTY_TABLE,
  SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE,
  SCOPED_INDEXER_EVENTS_TABLE,
  SCOPED_INDEXER_LEASES_TABLE,
  SCOPED_JACKPOTS_TABLE,
  SCOPED_LEADERBOARD_DIRTY_TABLE,
  SCOPED_LEADERBOARD_READ_MODEL_TABLE,
  SCOPED_PROTOCOL_FEE_FLUSHES_TABLE,
  SCOPED_REWARD_CLAIMS_TABLE,
  SCOPED_STANDING_ORDERS_TABLE,
  SCOPED_USER_ACTIVITY_TABLE,
  adjustDeferLeaderboardRebuildDepth,
  adjustDeferRevisionBumpDepth,
  adjustDeferStandingOrderSyncDepth,
  bumpPublicReadModelRevision,
  bumpSeasonXpDataRevision,
  commitPublicReadModelRevisionBumpNow,
  commitSeasonXpDataRevisionBumpNow,
  describeStorageError,
  didStatementChangeRow,
  getDeferLeaderboardRebuildDepth,
  getDeferRevisionBumpDepth,
  getDeferStandingOrderSyncDepth,
  getDeferredLeaderboardRebuildNeeded,
  getDeferredPublicRevisionBumpNeeded,
  getDeferredSeasonXpRevisionBumpNeeded,
  getDeferredStandingOrderSyncNeeded,
  getGlobalMetaValue,
  getMetaBigInt,
  getMetaJson,
  getMetaNumber,
  getMetaValue,
  isSafePositiveInteger,
  normalizeIndexerBlockHash,
  normalizeIndexerLogIndex,
  normalizeWallet,
  parseGlobalStatsAmountWei,
  parseSafeNonNegativeIntegerString,
  parseSafePositiveIntegerString,
  runInTransaction,
  scopeMetaKey,
  setDeferredLeaderboardRebuildNeeded,
  setDeferredPublicRevisionBumpNeeded,
  setDeferredSeasonXpRevisionBumpNeeded,
  setDeferredStandingOrderSyncNeeded,
  setGlobalMetaValue,
  setMetaJson,
  setMetaValue,
  validateIndexerLeaseOwnerToken,
  validateIndexerLeaseTtlMs,
} from "./core";
import {
  type GlobalStatsAggregate,
  ensureGlobalStatsAggregateReadyInTransaction,
  getGlobalStatsArchiveBaseline,
  rebuildGlobalStatsAggregateInTransaction,
  setLastIndexedBlockInTransaction,
  writeGlobalStatsArchiveBaselineInTransaction,
} from "./globalStats";
import {
  ensureLeaderboardReadModelReadyInTransaction,
  rebuildLeaderboardReadModelInTransaction,
  resetLeaderboardEpochIndexCache,
} from "./leaderboard";
import { syncStandingOrderBetsInTransaction } from "./standingOrders";

function purgeScopedContractData(exceptScope: string) {
  const scopedTables = [
    SCOPED_EPOCHS_TABLE,
    SCOPED_BETS_TABLE,
    SCOPED_JACKPOTS_TABLE,
    SCOPED_REWARD_CLAIMS_TABLE,
    SCOPED_USER_ACTIVITY_TABLE,
    SCOPED_PROTOCOL_FEE_FLUSHES_TABLE,
    SCOPED_GLOBAL_STATS_AGGREGATE_TABLE,
    SCOPED_GLOBAL_STATS_DIRTY_TABLE,
    SCOPED_LEADERBOARD_READ_MODEL_TABLE,
    SCOPED_LEADERBOARD_DIRTY_TABLE,
    SCOPED_INDEXER_EVENTS_TABLE,
    SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE,
    SCOPED_STANDING_ORDERS_TABLE,
  ];

  runInTransaction(() => {
    resetLeaderboardEpochIndexCache();
    for (const table of scopedTables) {
      prepareCached(`DELETE FROM ${table} WHERE scope <> ?`).run(exceptScope);
    }

    prepareCached(`
      DELETE FROM meta
      WHERE (
        key GLOB 'mainnet:0x*:*'
        OR key GLOB 'sepolia:0x*:*'
      ) AND key NOT GLOB ?
    `).run(`${exceptScope}:*`);

    for (const key of LEGACY_CONTRACT_META_KEYS) {
      prepareCached("DELETE FROM meta WHERE key = ?").run(key);
    }

    prepareCached("DELETE FROM epochs").run();
    prepareCached("DELETE FROM bets").run();
    prepareCached("DELETE FROM jackpots").run();
    prepareCached("DELETE FROM reward_claims").run();
    prepareCached("DELETE FROM protocol_fee_flushes").run();
    bumpSeasonXpDataRevision();
    bumpPublicReadModelRevision();
  }, "purge_scoped_contract_data");
}

function purgeLegacyScopedDbFiles(currentDbPath: string) {
  const currentBase = basename(currentDbPath);
  const dbDir = dirname(currentDbPath);
  let removedCount = 0;

  let entries: string[] = [];
  try {
    entries = readdirSync(dbDir);
  } catch {
    return removedCount;
  }

  const currentArtifacts = new Set([currentBase, `${currentBase}-shm`, `${currentBase}-wal`]);
  for (const entry of entries) {
    if (currentArtifacts.has(entry)) continue;
    if (!/^lore-v\d+\.sqlite(?:-(?:shm|wal))?$/.test(entry)) continue;
    try {
      rmSync(join(dbDir, entry), { force: true });
      removedCount += 1;
    } catch (error) {
      const details = describeStorageError(error);
      console.warn(`[storage] Failed to remove non-current DB artifact ${entry}: ${details.name}: ${details.message}`);
    }
  }

  return removedCount;
}

function isContractScopePurgeAllowed() {
  const normalized = process.env[CONTRACT_SCOPE_PURGE_ENV]?.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on";
}

function hasForeignScopedContractData(exceptScope: string) {
  const scopedTables = [
    SCOPED_EPOCHS_TABLE,
    SCOPED_BETS_TABLE,
    SCOPED_JACKPOTS_TABLE,
    SCOPED_REWARD_CLAIMS_TABLE,
    SCOPED_USER_ACTIVITY_TABLE,
    SCOPED_PROTOCOL_FEE_FLUSHES_TABLE,
    SCOPED_GLOBAL_STATS_AGGREGATE_TABLE,
    SCOPED_GLOBAL_STATS_DIRTY_TABLE,
    SCOPED_LEADERBOARD_READ_MODEL_TABLE,
    SCOPED_LEADERBOARD_DIRTY_TABLE,
    SCOPED_INDEXER_EVENTS_TABLE,
    SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE,
    SCOPED_STANDING_ORDERS_TABLE,
  ];

  for (const table of scopedTables) {
    const row = prepareCached(`SELECT 1 AS present FROM ${table} WHERE scope <> ? LIMIT 1`).get(exceptScope);
    if (row?.present === 1) return true;
  }

  const metaRow = prepareCached(`
    SELECT 1 AS present
    FROM meta
    WHERE (
      key GLOB 'mainnet:0x*:*'
      OR key GLOB 'sepolia:0x*:*'
    ) AND key NOT GLOB ?
    LIMIT 1
  `).get(`${exceptScope}:*`);

  return metaRow?.present === 1;
}

export function reconcileContractStorageScope() {
  if (isDbShuttingDown()) return;

  const previousScope = getGlobalMetaValue(ACTIVE_CONTRACT_SCOPE_META_KEY);
  const foundForeignData = hasForeignScopedContractData(CURRENT_STORAGE_SCOPE);
  const scopeChanged = Boolean(previousScope && previousScope !== CURRENT_STORAGE_SCOPE);
  const purgeAllowed = isContractScopePurgeAllowed();
  if (previousScope === CURRENT_STORAGE_SCOPE && !foundForeignData && !purgeAllowed) return;

  if (purgeAllowed && scopeChanged) {
    purgeScopedContractData(CURRENT_STORAGE_SCOPE);
    console.warn(`[storage] Contract scope changed: ${previousScope} -> ${CURRENT_STORAGE_SCOPE}. Purged non-current contract data.`);
  } else if (purgeAllowed && foundForeignData) {
    purgeScopedContractData(CURRENT_STORAGE_SCOPE);
    console.warn(`[storage] Found stale contract-scoped data outside ${CURRENT_STORAGE_SCOPE}. Purged non-current contract data.`);
  } else if (scopeChanged || foundForeignData) {
    console.warn(
      `[storage] Contract scope changed or stale scoped data exists, but automatic purge is disabled. ` +
      `Set ${CONTRACT_SCOPE_PURGE_ENV}=1 only after backing up the DB if you intentionally want non-current contract data removed.`,
    );
  }

  if (purgeAllowed) {
    const removedLegacyDbFiles = purgeLegacyScopedDbFiles(dbPath);
    if (removedLegacyDbFiles > 0) {
      console.warn(`[storage] Removed ${removedLegacyDbFiles} non-current DB artifact(s).`);
    }
  }

  setGlobalMetaValue(ACTIVE_CONTRACT_SCOPE_META_KEY, CURRENT_STORAGE_SCOPE);
}


const LOCAL_HOST_LEASE_TAG = createHash("sha256")
  .update(hostname())
  .digest("hex")
  .slice(0, 12);
const PID_LEASE_TOKEN_RE = /^pid-([1-9]\d*)-([0-9a-f]{12})-/;

function isDeadLocalLeaseOwner(ownerToken: unknown): boolean {
  if (typeof ownerToken !== "string") return false;
  const match = PID_LEASE_TOKEN_RE.exec(ownerToken);
  if (!match) return false;
  const [, pidStr, hostTag] = match;
  if (hostTag !== LOCAL_HOST_LEASE_TAG) return false;
  const pid = Number(pidStr);
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    return code === "ESRCH";
  }
}

export function acquireIndexerLease(ownerToken: string, ttlMs: number) {
  const owner = validateIndexerLeaseOwnerToken(ownerToken);
  const ttl = validateIndexerLeaseTtlMs(ttlMs);
  return runInTransaction(() => {
    const now = Date.now();
    const existing = prepareCached(`
      SELECT owner_token, expires_at
      FROM ${SCOPED_INDEXER_LEASES_TABLE}
      WHERE scope = ?
    `).get(CURRENT_STORAGE_SCOPE) as { owner_token?: unknown; expires_at?: unknown } | undefined;
    const allowDeadPidTakeover =
      existing !== undefined &&
      Number(existing.expires_at ?? 0) > now &&
      existing.owner_token !== owner &&
      isDeadLocalLeaseOwner(existing.owner_token);

    const result = prepareCached(`
      INSERT INTO ${SCOPED_INDEXER_LEASES_TABLE}(
        scope, owner_token, acquired_at, heartbeat_at, expires_at
      ) VALUES(?, ?, ?, ?, ?)
      ON CONFLICT(scope) DO UPDATE SET
        owner_token = excluded.owner_token,
        acquired_at = excluded.acquired_at,
        heartbeat_at = excluded.heartbeat_at,
        expires_at = excluded.expires_at
      WHERE ${SCOPED_INDEXER_LEASES_TABLE}.expires_at <= ?
         OR ${SCOPED_INDEXER_LEASES_TABLE}.owner_token = excluded.owner_token
         OR ? = 1
    `).run(
      CURRENT_STORAGE_SCOPE,
      owner,
      now,
      now,
      now + ttl,
      now,
      allowDeadPidTakeover ? 1 : 0,
    );
    return didStatementChangeRow(result);
  }, "indexer_lease_acquire");
}

export function heartbeatIndexerLease(ownerToken: string, ttlMs: number) {
  const owner = validateIndexerLeaseOwnerToken(ownerToken);
  const ttl = validateIndexerLeaseTtlMs(ttlMs);
  return runInTransaction(() => {
    const now = Date.now();
    const result = prepareCached(`
      UPDATE ${SCOPED_INDEXER_LEASES_TABLE}
      SET heartbeat_at = ?, expires_at = ?
      WHERE scope = ?
        AND owner_token = ?
        AND expires_at > ?
    `).run(now, now + ttl, CURRENT_STORAGE_SCOPE, owner, now);
    return didStatementChangeRow(result);
  }, "indexer_lease_heartbeat");
}

export function releaseIndexerLease(ownerToken: string) {
  const owner = validateIndexerLeaseOwnerToken(ownerToken);
  return runInTransaction(() => {
    const result = prepareCached(`
      DELETE FROM ${SCOPED_INDEXER_LEASES_TABLE}
      WHERE scope = ? AND owner_token = ?
    `).run(CURRENT_STORAGE_SCOPE, owner);
    return didStatementChangeRow(result);
  }, "indexer_lease_release");
}

export function hasActiveIndexerLease(nowMs = Date.now()) {
  const row = prepareCached(`
    SELECT 1 AS held
    FROM ${SCOPED_INDEXER_LEASES_TABLE}
    WHERE scope = ?
      AND expires_at > ?
  `).get(CURRENT_STORAGE_SCOPE, nowMs);
  return row?.held === 1;
}

function assertIndexerLeaseOwner(ownerToken: string) {
  const owner = validateIndexerLeaseOwnerToken(ownerToken);
  const row = prepareCached(`
    SELECT 1 AS held
    FROM ${SCOPED_INDEXER_LEASES_TABLE}
    WHERE scope = ?
      AND owner_token = ?
      AND expires_at > ?
  `).get(CURRENT_STORAGE_SCOPE, owner, Date.now());
  if (row?.held !== 1) {
    throw new Error("indexer lease is unavailable or lost");
  }
}

function toSafeIndexerBlockNumber(value: bigint, label: string) {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`${label} is outside the safe SQLite integer range`);
  }
  return Number(value);
}

function getStoredIndexerCheckpointHash(blockNumber: number) {
  const row = prepareCached(`
    SELECT block_hash
    FROM ${SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE}
    WHERE scope = ? AND block_number = ?
  `).get(CURRENT_STORAGE_SCOPE, blockNumber);
  return typeof row?.block_hash === "string" ? row.block_hash : null;
}

const MAX_RETAINED_INDEXER_BLOCK_CHECKPOINTS = 2_048;

export function getIndexerBlockCheckpoints(limit = MAX_RETAINED_INDEXER_BLOCK_CHECKPOINTS): IndexerBlockCheckpoint[] {
  const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 10_000));
  const rows = prepareCached(`
    SELECT block_number, block_hash
    FROM ${SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE}
    WHERE scope = ?
    ORDER BY block_number DESC
    LIMIT ?
  `).all(CURRENT_STORAGE_SCOPE, safeLimit) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    blockNumber: String(row.block_number ?? ""),
    blockHash: String(row.block_hash ?? ""),
  }));
}

export function runChatTransaction<T>(action: () => T): T {
  return runInTransaction(action, "chat_mutation");
}

export function getIndexerCheckpointHashByBlock(blockNumber: number | bigint): string | null {
  const safeBlock =
    typeof blockNumber === "bigint"
      ? (blockNumber >= 0n && blockNumber <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(blockNumber) : null)
      : (Number.isSafeInteger(blockNumber) && blockNumber >= 0 ? blockNumber : null);
  if (safeBlock === null) return null;
  return getStoredIndexerCheckpointHash(safeBlock);
}

export function runIndexerStorageTransaction<T>(
  leaseOwnerToken: string,
  action: () => T,
): T {
  return runInTransaction(() => {
    assertIndexerLeaseOwner(leaseOwnerToken);
    adjustDeferStandingOrderSyncDepth(1);
    adjustDeferLeaderboardRebuildDepth(1);
    adjustDeferRevisionBumpDepth(1);
    let actionSucceeded = false;
    let result: T;
    try {
      result = action();
      actionSucceeded = true;
    } finally {
      adjustDeferStandingOrderSyncDepth(-1);
      adjustDeferLeaderboardRebuildDepth(-1);
      adjustDeferRevisionBumpDepth(-1);
      if (!actionSucceeded && getDeferStandingOrderSyncDepth() === 0) {
        setDeferredStandingOrderSyncNeeded(false);
      }
      if (!actionSucceeded && getDeferLeaderboardRebuildDepth() === 0) {
        setDeferredLeaderboardRebuildNeeded(false);
      }
      if (!actionSucceeded && getDeferRevisionBumpDepth() === 0) {
        setDeferredPublicRevisionBumpNeeded(false);
        setDeferredSeasonXpRevisionBumpNeeded(false);
      }
    }
    if (getDeferStandingOrderSyncDepth() === 0 && getDeferredStandingOrderSyncNeeded()) {
      setDeferredStandingOrderSyncNeeded(false);
      adjustDeferLeaderboardRebuildDepth(1);
      adjustDeferRevisionBumpDepth(1);
      let syncSucceeded = false;
      try {
        syncStandingOrderBetsInTransaction();
        syncSucceeded = true;
      } finally {
        adjustDeferLeaderboardRebuildDepth(-1);
        adjustDeferRevisionBumpDepth(-1);
        if (!syncSucceeded && getDeferLeaderboardRebuildDepth() === 0) {
          setDeferredLeaderboardRebuildNeeded(false);
        }
        if (!syncSucceeded && getDeferRevisionBumpDepth() === 0) {
          setDeferredPublicRevisionBumpNeeded(false);
          setDeferredSeasonXpRevisionBumpNeeded(false);
        }
      }
    }
    if (getDeferLeaderboardRebuildDepth() === 0 && getDeferredLeaderboardRebuildNeeded()) {
      setDeferredLeaderboardRebuildNeeded(false);
      rebuildLeaderboardReadModelInTransaction();
    }
    if (getDeferRevisionBumpDepth() === 0) {
      if (getDeferredSeasonXpRevisionBumpNeeded()) {
        setDeferredSeasonXpRevisionBumpNeeded(false);
        commitSeasonXpDataRevisionBumpNow();
      }
      if (getDeferredPublicRevisionBumpNeeded()) {
        setDeferredPublicRevisionBumpNeeded(false);
        commitPublicReadModelRevisionBumpNow();
      }
    }
    return result;
  }, "indexer_mutation");
}

export function commitIndexerChunk(commit: IndexerChunkCommit, action: () => void) {
  const previousBlockNumber = toSafeIndexerBlockNumber(
    commit.expectedPreviousBlock,
    "expected previous indexer block",
  );
  const blockNumber = toSafeIndexerBlockNumber(commit.blockNumber, "indexer checkpoint block");
  if (blockNumber <= previousBlockNumber) {
    throw new Error("indexer checkpoint block must advance the cursor");
  }
  const blockHash = normalizeIndexerBlockHash(commit.blockHash);
  if (blockHash === null) {
    throw new Error("invalid indexer checkpoint block hash");
  }
  const previousBlockHash = commit.expectedPreviousBlockHash === null
    ? null
    : normalizeIndexerBlockHash(commit.expectedPreviousBlockHash);
  if (commit.expectedPreviousBlockHash !== null && previousBlockHash === null) {
    throw new Error("invalid previous indexer checkpoint block hash");
  }

  runInTransaction(() => {
    assertIndexerLeaseOwner(commit.leaseOwnerToken);
    const storedCursor = getMetaBigInt("lastIndexedBlock");
    if (storedCursor !== commit.expectedPreviousBlock) {
      throw new Error("indexer cursor changed before chunk commit");
    }
    const storedPreviousHash = normalizeIndexerBlockHash(
      getStoredIndexerCheckpointHash(previousBlockNumber),
    );
    if (previousBlockHash === null) {
      if (storedPreviousHash !== null) {
        throw new Error("indexer predecessor checkpoint changed before chunk commit");
      }
    } else if (storedPreviousHash !== previousBlockHash) {
      throw new Error("indexer predecessor checkpoint changed before chunk commit");
    }

    adjustDeferStandingOrderSyncDepth(1);
    adjustDeferLeaderboardRebuildDepth(1);
    adjustDeferRevisionBumpDepth(1);
    let actionSucceeded = false;
    try {
      action();
      actionSucceeded = true;
    } finally {
      adjustDeferStandingOrderSyncDepth(-1);
      adjustDeferLeaderboardRebuildDepth(-1);
      adjustDeferRevisionBumpDepth(-1);
      if (!actionSucceeded && getDeferStandingOrderSyncDepth() === 0) {
        setDeferredStandingOrderSyncNeeded(false);
      }
      if (!actionSucceeded && getDeferLeaderboardRebuildDepth() === 0) {
        setDeferredLeaderboardRebuildNeeded(false);
      }
      if (!actionSucceeded && getDeferRevisionBumpDepth() === 0) {
        setDeferredPublicRevisionBumpNeeded(false);
        setDeferredSeasonXpRevisionBumpNeeded(false);
      }
    }
    if (getDeferStandingOrderSyncDepth() === 0 && getDeferredStandingOrderSyncNeeded()) {
      setDeferredStandingOrderSyncNeeded(false);
      adjustDeferLeaderboardRebuildDepth(1);
      adjustDeferRevisionBumpDepth(1);
      let syncSucceeded = false;
      try {
        syncStandingOrderBetsInTransaction();
        syncSucceeded = true;
      } finally {
        adjustDeferLeaderboardRebuildDepth(-1);
        adjustDeferRevisionBumpDepth(-1);
        if (!syncSucceeded && getDeferLeaderboardRebuildDepth() === 0) {
          setDeferredLeaderboardRebuildNeeded(false);
        }
        if (!syncSucceeded && getDeferRevisionBumpDepth() === 0) {
          setDeferredPublicRevisionBumpNeeded(false);
          setDeferredSeasonXpRevisionBumpNeeded(false);
        }
      }
    }
    if (getDeferLeaderboardRebuildDepth() === 0 && getDeferredLeaderboardRebuildNeeded()) {
      setDeferredLeaderboardRebuildNeeded(false);
      rebuildLeaderboardReadModelInTransaction();
    }
    prepareCached(`
      INSERT INTO ${SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE}(
        scope, block_number, block_hash
      ) VALUES(?, ?, ?)
      ON CONFLICT(scope, block_number) DO UPDATE SET
        block_hash = excluded.block_hash
    `).run(CURRENT_STORAGE_SCOPE, blockNumber, blockHash);
    prepareCached(`
      DELETE FROM ${SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE}
      WHERE scope = ?
        AND block_number NOT IN (
          SELECT block_number
          FROM ${SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE}
          WHERE scope = ?
          ORDER BY block_number DESC
          LIMIT ?
        )
    `).run(CURRENT_STORAGE_SCOPE, CURRENT_STORAGE_SCOPE, MAX_RETAINED_INDEXER_BLOCK_CHECKPOINTS);
    const cursorChanged = setLastIndexedBlockInTransaction(BigInt(blockNumber));
    if (getDeferRevisionBumpDepth() === 0) {
      if (getDeferredSeasonXpRevisionBumpNeeded()) {
        setDeferredSeasonXpRevisionBumpNeeded(false);
        commitSeasonXpDataRevisionBumpNow();
      }
      if (getDeferredPublicRevisionBumpNeeded() || cursorChanged) {
        setDeferredPublicRevisionBumpNeeded(false);
        commitPublicReadModelRevisionBumpNow();
      }
    } else if (cursorChanged) {
      setDeferredPublicRevisionBumpNeeded(true);
    }
  }, "indexer_chunk");
}

function pruneLegacyIndexerEventMeta(key: string, rollbackBlock: number) {
  const raw = getMetaValue(key);
  if (raw === null) return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    prepareCached("DELETE FROM meta WHERE key = ?").run(scopeMetaKey(key));
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    prepareCached("DELETE FROM meta WHERE key = ?").run(scopeMetaKey(key));
    return;
  }

  const retained: JsonMap = {};
  for (const [id, payload] of Object.entries(parsed as JsonMap)) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) continue;
    const eventBlock = parseSafeNonNegativeIntegerString(
      String((payload as JsonMap).blockNumber ?? ""),
    );
    if (eventBlock !== null && eventBlock <= rollbackBlock) {
      retained[id] = payload;
    }
  }
  setMetaValue(key, JSON.stringify(retained));
}

export function rollbackIndexerToBlock(
  rollbackBlock: bigint,
  retainedCheckpointHash: string | null,
  leaseOwnerToken: string,
) {
  const blockNumber = toSafeIndexerBlockNumber(rollbackBlock, "indexer rollback block");
  const normalizedRetainedHash = retainedCheckpointHash === null
    ? null
    : normalizeIndexerBlockHash(retainedCheckpointHash);
  if (retainedCheckpointHash !== null && normalizedRetainedHash === null) {
    throw new Error("invalid retained indexer checkpoint block hash");
  }

  runInTransaction(() => {
    assertIndexerLeaseOwner(leaseOwnerToken);
    if (normalizedRetainedHash !== null) {
      const storedHash = normalizeIndexerBlockHash(getStoredIndexerCheckpointHash(blockNumber));
      if (storedHash !== normalizedRetainedHash) {
        throw new Error("retained indexer checkpoint does not match storage");
      }
    }
    ensureGlobalStatsAggregateReadyInTransaction();
    ensureLeaderboardReadModelReadyInTransaction();

    prepareCached(`
      DELETE FROM ${SCOPED_EPOCHS_TABLE}
      WHERE scope = ? AND (resolved_block IS NULL OR resolved_block > ?)
    `)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    prepareCached(`DELETE FROM ${SCOPED_BETS_TABLE} WHERE scope = ? AND block_number > ?`)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    prepareCached(`DELETE FROM ${SCOPED_JACKPOTS_TABLE} WHERE scope = ? AND block_number > ?`)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    prepareCached(`DELETE FROM ${SCOPED_REWARD_CLAIMS_TABLE} WHERE scope = ? AND block_number > ?`)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    prepareCached(`DELETE FROM ${SCOPED_USER_ACTIVITY_TABLE} WHERE scope = ? AND block_number > ?`)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    prepareCached(`DELETE FROM ${SCOPED_PROTOCOL_FEE_FLUSHES_TABLE} WHERE scope = ? AND block_number > ?`)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    prepareCached(`DELETE FROM ${SCOPED_INDEXER_EVENTS_TABLE} WHERE scope = ? AND block_number > ?`)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    prepareCached(`
      DELETE FROM ${SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE}
      WHERE scope = ? AND block_number > ?
    `).run(CURRENT_STORAGE_SCOPE, blockNumber);
    if (normalizedRetainedHash === null) {
      prepareCached(`
        DELETE FROM ${SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE}
        WHERE scope = ? AND block_number = ?
      `).run(CURRENT_STORAGE_SCOPE, blockNumber);
    }

    for (const key of [
      "gamedata:batchClaims",
      "gamedata:resolverRewards",
      "gamedata:dustSettlements",
    ]) {
      pruneLegacyIndexerEventMeta(key, blockNumber);
    }

    const deletedOrders = prepareCached(`
      SELECT user, tx_hash, log_index
      FROM ${SCOPED_STANDING_ORDERS_TABLE}
      WHERE scope = ? AND block_number > ?
    `).all(CURRENT_STORAGE_SCOPE, blockNumber) as Array<Record<string, unknown>>;
    for (const order of deletedOrders) {
      const orderUser = normalizeWallet(String(order.user ?? ""));
      const orderTxHash = String(order.tx_hash ?? "").toLowerCase().trim();
      const orderLogIndex = normalizeIndexerLogIndex(order.log_index);
      if (!orderUser || !/^0x[0-9a-f]{64}$/.test(orderTxHash) || orderLogIndex === null) continue;
      const suffixPattern = `[0-9]*_${orderTxHash}_${orderLogIndex}`;
      prepareCached(`
        DELETE FROM ${SCOPED_BETS_TABLE}
        WHERE scope = ? AND user = ? AND tx_hash = ? AND id GLOB ?
      `).run(CURRENT_STORAGE_SCOPE, orderUser, orderTxHash, suffixPattern);
      prepareCached(`
        DELETE FROM ${SCOPED_USER_ACTIVITY_TABLE}
        WHERE scope = ? AND user = ? AND activity_type = 'bet' AND event_id GLOB ?
      `).run(CURRENT_STORAGE_SCOPE, orderUser, suffixPattern);
    }
    prepareCached(`DELETE FROM ${SCOPED_STANDING_ORDERS_TABLE} WHERE scope = ? AND block_number > ?`)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);

    const affectedCancelledOrders = prepareCached(`
      SELECT id
      FROM ${SCOPED_STANDING_ORDERS_TABLE}
      WHERE scope = ? AND cancelled_block_number > ?
    `).all(CURRENT_STORAGE_SCOPE, blockNumber) as Array<Record<string, unknown>>;
    const affectedSettledOrders = prepareCached(`
      SELECT id
      FROM ${SCOPED_STANDING_ORDERS_TABLE}
      WHERE scope = ? AND settled_block_number > ?
    `).all(CURRENT_STORAGE_SCOPE, blockNumber) as Array<Record<string, unknown>>;
    if (affectedCancelledOrders.length > 0 || affectedSettledOrders.length > 0) {
      const affectedCancelIdSet = new Set(
        affectedCancelledOrders
          .map((row) => String(row.id ?? ""))
          .filter((id) => id.length > 0),
      );
      const affectedSettleIdSet = new Set(
        affectedSettledOrders
          .map((row) => String(row.id ?? ""))
          .filter((id) => id.length > 0),
      );
      const survivingOrders = prepareCached(`
        SELECT id, user, start_epoch, end_epoch, block_number, log_index
        FROM ${SCOPED_STANDING_ORDERS_TABLE}
        WHERE scope = ?
        ORDER BY block_number DESC, log_index DESC
      `).all(CURRENT_STORAGE_SCOPE) as Array<Record<string, unknown>>;

      const standingEventRows = prepareCached(`
        SELECT block_number, payload_json
        FROM ${SCOPED_INDEXER_EVENTS_TABLE}
        WHERE scope = ? AND category = 'standing_order'
        ORDER BY block_number ASC, id ASC
      `).all(CURRENT_STORAGE_SCOPE) as Array<Record<string, unknown>>;

      const bestCancelByOrderId = new Map<string, { cancelledFromEpoch: number; blockNumber: number }>();
      const bestSettleByOrderId = new Map<string, { toEpoch: number; blockNumber: number }>();
      for (const row of standingEventRows) {
        let payload: JsonMap | null = null;
        try {
          const parsed = JSON.parse(String(row.payload_json ?? "{}")) as JsonMap;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            payload = parsed;
          }
        } catch {
          payload = null;
        }
        if (!payload) continue;

        if (payload.kind === "cancelled" && affectedCancelIdSet.size > 0) {
          const evUser = normalizeWallet(String(payload.user ?? ""));
          const cancelledFromEpoch = parseSafePositiveIntegerString(
            String(payload.cancelledFromEpoch ?? payload.fromEpoch ?? ""),
          );
          const evBlock = parseSafePositiveIntegerString(
            String(payload.blockNumber ?? row.block_number ?? ""),
          );
          const evLogIndex = normalizeIndexerLogIndex(payload.logIndex);
          if (!evUser || cancelledFromEpoch === null || evBlock === null || evBlock > blockNumber) {
            continue;
          }
          const target = survivingOrders.find((order) => {
            if (normalizeWallet(String(order.user ?? "")) !== evUser) return false;
            if (Number(order.start_epoch ?? 0) > cancelledFromEpoch) return false;
            if (Number(order.end_epoch ?? 0) < cancelledFromEpoch) return false;
            const orderBlock = Number(order.block_number ?? 0);
            if (orderBlock > evBlock) return false;
            if (evLogIndex !== null && orderBlock === evBlock && Number(order.log_index ?? 0) > Number(evLogIndex)) {
              return false;
            }
            return true;
          });
          const targetId = typeof target?.id === "string" ? target.id : "";
          if (!targetId || !affectedCancelIdSet.has(targetId)) continue;

          const prev = bestCancelByOrderId.get(targetId);
          if (!prev || evBlock >= prev.blockNumber) {
            bestCancelByOrderId.set(targetId, { cancelledFromEpoch, blockNumber: evBlock });
          }
          continue;
        }

        if (payload.kind === "settled" && affectedSettleIdSet.size > 0) {
          const evUser = normalizeWallet(String(payload.user ?? ""));
          const toEpoch = parseSafePositiveIntegerString(String(payload.toEpoch ?? ""));
          const evBlock = parseSafePositiveIntegerString(
            String(payload.blockNumber ?? row.block_number ?? ""),
          );
          if (!evUser || toEpoch === null || evBlock === null || evBlock > blockNumber) continue;

          const target = survivingOrders.find((order) =>
            normalizeWallet(String(order.user ?? "")) === evUser &&
            Number(order.start_epoch ?? 0) <= toEpoch &&
            Number(order.end_epoch ?? 0) >= toEpoch &&
            Number(order.block_number ?? 0) <= evBlock
          );
          const targetId = typeof target?.id === "string" ? target.id : "";
          if (!targetId || !affectedSettleIdSet.has(targetId)) continue;

          const prev = bestSettleByOrderId.get(targetId);
          if (
            !prev ||
            toEpoch > prev.toEpoch ||
            (toEpoch === prev.toEpoch && evBlock > prev.blockNumber)
          ) {
            bestSettleByOrderId.set(targetId, { toEpoch, blockNumber: evBlock });
          }
        }
      }

      if (affectedCancelIdSet.size > 0) {
        const updateAffectedCancelStmt = prepareCached(`
          UPDATE ${SCOPED_STANDING_ORDERS_TABLE}
          SET cancelled_from_epoch = ?, cancelled_block_number = ?
          WHERE scope = ? AND id = ?
        `);
        for (const id of affectedCancelIdSet) {
          const best = bestCancelByOrderId.get(id);
          updateAffectedCancelStmt.run(
            best ? best.cancelledFromEpoch : null,
            best ? best.blockNumber : null,
            CURRENT_STORAGE_SCOPE,
            id,
          );
        }
      }

      if (affectedSettleIdSet.size > 0) {
        const updateAffectedSettleStmt = prepareCached(`
          UPDATE ${SCOPED_STANDING_ORDERS_TABLE}
          SET settled_through_epoch = ?, settled_block_number = ?
          WHERE scope = ? AND id = ?
        `);
        for (const id of affectedSettleIdSet) {
          const best = bestSettleByOrderId.get(id);
          updateAffectedSettleStmt.run(
            best ? best.toEpoch : null,
            best ? best.blockNumber : null,
            CURRENT_STORAGE_SCOPE,
            id,
          );
        }
      }
    }

    const maxResolvedEpochRow = prepareCached(`
      SELECT MAX(epoch) AS max_epoch
      FROM ${SCOPED_EPOCHS_TABLE}
      WHERE scope = ?
    `).get(CURRENT_STORAGE_SCOPE) as { max_epoch?: unknown } | undefined;
    const maxManualBetEpochRow = prepareCached(`
      SELECT MAX(b.epoch) AS max_epoch
      FROM ${SCOPED_BETS_TABLE} b
      WHERE b.scope = ?
        AND NOT EXISTS (
          SELECT 1
          FROM ${SCOPED_STANDING_ORDERS_TABLE} o
          WHERE o.scope = b.scope
            AND b.tx_hash = o.tx_hash
            AND b.id GLOB ('[0-9]*_' || o.tx_hash || '_' || o.log_index)
        )
    `).get(CURRENT_STORAGE_SCOPE) as { max_epoch?: unknown } | undefined;
    const maxStandingOrderEpochRow = prepareCached(`
      SELECT MAX(start_epoch) AS max_epoch
      FROM ${SCOPED_STANDING_ORDERS_TABLE}
      WHERE scope = ?
    `).get(CURRENT_STORAGE_SCOPE) as { max_epoch?: unknown } | undefined;
    const maxResolvedEpoch =
      typeof maxResolvedEpochRow?.max_epoch === "number" &&
      isSafePositiveInteger(maxResolvedEpochRow.max_epoch)
        ? maxResolvedEpochRow.max_epoch
        : 0;
    const maxManualBetEpoch =
      typeof maxManualBetEpochRow?.max_epoch === "number" &&
      isSafePositiveInteger(maxManualBetEpochRow.max_epoch)
        ? maxManualBetEpochRow.max_epoch
        : 0;
    const maxStandingOrderEpoch =
      typeof maxStandingOrderEpochRow?.max_epoch === "number" &&
      isSafePositiveInteger(maxStandingOrderEpochRow.max_epoch)
        ? maxStandingOrderEpochRow.max_epoch
        : 0;
    const derivedEpochBound = Math.max(
      maxResolvedEpoch > 0 ? maxResolvedEpoch + 1 : 0,
      maxManualBetEpoch,
      maxStandingOrderEpoch,
    );
    const storedCurrentEpoch = getMetaNumber("currentEpoch");
    if (storedCurrentEpoch !== null) {
      const clampedCurrentEpoch =
        Number.isSafeInteger(storedCurrentEpoch) && storedCurrentEpoch >= 0
          ? Math.min(storedCurrentEpoch, derivedEpochBound)
          : derivedEpochBound;
      if (clampedCurrentEpoch !== storedCurrentEpoch) {
        setMetaValue("currentEpoch", String(clampedCurrentEpoch));
      }
    }

    const rawMiningHourEpochs = getMetaJson<unknown>(MINING_HOUR_EPOCHS_META_KEY);
    if (Array.isArray(rawMiningHourEpochs) && rawMiningHourEpochs.length > 0) {
      const normalizedMiningHour = normalizeMiningHourEpochIds(rawMiningHourEpochs);
      const retainedMiningHour = normalizedMiningHour.filter((epochId) => {
        const epochNum = parseSafePositiveIntegerString(epochId);
        return epochNum !== null && maxResolvedEpoch > 0 && epochNum <= maxResolvedEpoch;
      });
      if (retainedMiningHour.length !== normalizedMiningHour.length) {
        setMetaJson(MINING_HOUR_EPOCHS_META_KEY, retainedMiningHour);
      }
    }

    prepareCached("DELETE FROM meta WHERE key = ?")
      .run(scopeMetaKey("snapshot:live-state:v1"));

    syncStandingOrderBetsInTransaction({ deferModelSync: true });
    resetLeaderboardEpochIndexCache();
    rebuildGlobalStatsAggregateInTransaction();
    rebuildLeaderboardReadModelInTransaction();
    setLastIndexedBlockInTransaction(BigInt(blockNumber));
    prepareCached("DELETE FROM meta WHERE key = ?")
      .run(scopeMetaKey("indexerReconcileBlockCursor"));
    const repairCursor = getMetaBigInt("repairCursorBlock");
    const nextRepairBlock = rollbackBlock + 1n;
    if (repairCursor === null || repairCursor > nextRepairBlock) {
      setMetaValue("repairCursorBlock", nextRepairBlock.toString());
    }
    bumpSeasonXpDataRevision();
    bumpPublicReadModelRevision();
  }, "indexer_rollback");
}


export interface PruneSeasonDataOptions {
  maxEpoch?: number;
  now?: number;
  merkleRetentionMs?: number;
}

export interface PruneSeasonDataResult {
  prunedEpochs: number;
  prunedBets: number;
  prunedJackpots: number;
  prunedRewardClaims: number;
  prunedUserActivity: number;
  prunedFeeFlushes: number;
  prunedIndexerEvents: number;
  retainedMerkleSnapshots: number;
  preservedGlobalStats: GlobalStatsAggregate;
}

export function pruneSeasonData(options: PruneSeasonDataOptions = {}): PruneSeasonDataResult {
  const { maxEpoch, now = Date.now(), merkleRetentionMs = SEASON_MERKLE_RETENTION_MS } = options;
  if (maxEpoch !== undefined && !isSafePositiveInteger(maxEpoch)) {
    throw new Error("prune maxEpoch must be a positive safe integer");
  }
  if (!Number.isFinite(now) || now <= 0) {
    throw new Error("prune timestamp must be a finite positive millisecond epoch");
  }
  if (!Number.isFinite(merkleRetentionMs) || merkleRetentionMs <= 0) {
    throw new Error("prune Merkle retention window must be positive");
  }

  const result = runInTransaction(() => {
    ensureGlobalStatsAggregateReadyInTransaction();
    ensureLeaderboardReadModelReadyInTransaction();

    const epochClause = maxEpoch === undefined ? "" : " AND epoch <= ?";
    const epochParams = maxEpoch === undefined ? [CURRENT_STORAGE_SCOPE] : [CURRENT_STORAGE_SCOPE, maxEpoch];

    const betRowsToPrune = prepareCached(`
      SELECT total_amount, block_number
      FROM ${SCOPED_BETS_TABLE}
      WHERE scope = ?${epochClause}
    `).all(...epochParams) as Array<Record<string, unknown>>;

    const epochRowsToPrune = prepareCached(`
      SELECT resolved_block
      FROM ${SCOPED_EPOCHS_TABLE}
      WHERE scope = ?${epochClause}
    `).all(...epochParams) as Array<Record<string, unknown>>;

    let minRetainedBlock: number | null = null;
    if (maxEpoch !== undefined) {
      const retainedEpochBlockRow = prepareCached(`
        SELECT MIN(resolved_block) AS min_block
        FROM ${SCOPED_EPOCHS_TABLE}
        WHERE scope = ? AND epoch > ? AND resolved_block IS NOT NULL
      `).get(CURRENT_STORAGE_SCOPE, maxEpoch) as { min_block?: unknown } | undefined;
      const retainedBetBlockRow = prepareCached(`
        SELECT MIN(block_number) AS min_block
        FROM ${SCOPED_BETS_TABLE}
        WHERE scope = ? AND epoch > ?
      `).get(CURRENT_STORAGE_SCOPE, maxEpoch) as { min_block?: unknown } | undefined;
      const retainedStandingOrderBlockRow = prepareCached(`
        SELECT MIN(block_number) AS min_block
        FROM ${SCOPED_STANDING_ORDERS_TABLE}
        WHERE scope = ?
          AND (
            CASE
              WHEN cancelled_from_epoch IS NOT NULL THEN MIN(end_epoch, cancelled_from_epoch - 1)
              ELSE end_epoch
            END
          ) > ?
      `).get(CURRENT_STORAGE_SCOPE, maxEpoch) as { min_block?: unknown } | undefined;
      const candidates = [
        retainedEpochBlockRow?.min_block,
        retainedBetBlockRow?.min_block,
        retainedStandingOrderBlockRow?.min_block,
      ].filter((value): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
      if (candidates.length > 0) {
        minRetainedBlock = Math.min(...candidates);
      }
    }

    const feeFlushesWhere =
      maxEpoch === undefined
        ? `WHERE scope = ?`
        : minRetainedBlock !== null
          ? `WHERE scope = ? AND block_number < ?`
          : `WHERE scope = ?`;
    const feeFlushesParams =
      maxEpoch === undefined
        ? [CURRENT_STORAGE_SCOPE]
        : minRetainedBlock !== null
          ? [CURRENT_STORAGE_SCOPE, minRetainedBlock]
          : [CURRENT_STORAGE_SCOPE];

    const feeRowsToPrune = (prepareCached(`
        SELECT burn_amount
        FROM ${SCOPED_PROTOCOL_FEE_FLUSHES_TABLE}
        ${feeFlushesWhere}
      `).all(...feeFlushesParams) as Array<Record<string, unknown>>);

    const existingBaseline = getGlobalStatsArchiveBaseline();
    const archivedVolumeDelta = betRowsToPrune.reduce(
      (sum, row) => sum + parseGlobalStatsAmountWei(row.total_amount),
      0n,
    );
    const archivedBurnDelta = feeRowsToPrune.reduce(
      (sum, row) => sum + parseGlobalStatsAmountWei(row.burn_amount),
      0n,
    );
    const archivedEpochsDelta = epochRowsToPrune.length;

    writeGlobalStatsArchiveBaselineInTransaction({
      totalVolumeWei: existingBaseline.totalVolumeWei + archivedVolumeDelta,
      totalBurnWei: existingBaseline.totalBurnWei + archivedBurnDelta,
      resolvedEpochs: existingBaseline.resolvedEpochs + archivedEpochsDelta,
    });

    const fullPruneMaxEpoch =
      maxEpoch === undefined
        ? (() => {
            const maxEpRow = prepareCached(`
              SELECT MAX(ep) AS max_ep FROM (
                SELECT MAX(epoch) AS ep FROM ${SCOPED_EPOCHS_TABLE} WHERE scope = ?
                UNION ALL
                SELECT MAX(epoch) AS ep FROM ${SCOPED_BETS_TABLE} WHERE scope = ?
                UNION ALL
                SELECT MAX(end_epoch) AS ep FROM ${SCOPED_STANDING_ORDERS_TABLE} WHERE scope = ?
              )
            `).get(CURRENT_STORAGE_SCOPE, CURRENT_STORAGE_SCOPE, CURRENT_STORAGE_SCOPE) as { max_ep?: unknown } | undefined;
            const tableMax =
              typeof maxEpRow?.max_ep === "number" && isSafePositiveInteger(maxEpRow.max_ep)
                ? maxEpRow.max_ep
                : 0;
            const currentMeta = getMetaNumber("currentEpoch") ?? 0;
            return Math.max(tableMax, Number.isSafeInteger(currentMeta) && currentMeta > 0 ? currentMeta : 0);
          })()
        : null;

    const delBets = prepareCached(`DELETE FROM ${SCOPED_BETS_TABLE} WHERE scope = ?${epochClause}`).run(...epochParams);
    const delEpochs = prepareCached(`DELETE FROM ${SCOPED_EPOCHS_TABLE} WHERE scope = ?${epochClause}`).run(...epochParams);
    const delJackpots = prepareCached(`DELETE FROM ${SCOPED_JACKPOTS_TABLE} WHERE scope = ?${epochClause}`).run(...epochParams);
    const delClaims = prepareCached(`DELETE FROM ${SCOPED_REWARD_CLAIMS_TABLE} WHERE scope = ?${epochClause}`).run(...epochParams);

    const delActivity = maxEpoch === undefined
      ? prepareCached(`DELETE FROM ${SCOPED_USER_ACTIVITY_TABLE} WHERE scope = ?`).run(CURRENT_STORAGE_SCOPE)
      : minRetainedBlock !== null
        ? prepareCached(`
            DELETE FROM ${SCOPED_USER_ACTIVITY_TABLE}
            WHERE scope = ? AND ((epoch IS NOT NULL AND epoch <= ?) OR (epoch IS NULL AND block_number < ?))
          `).run(CURRENT_STORAGE_SCOPE, maxEpoch, minRetainedBlock)
        : prepareCached(`DELETE FROM ${SCOPED_USER_ACTIVITY_TABLE} WHERE scope = ?`).run(CURRENT_STORAGE_SCOPE);

    const delFlushes = prepareCached(`DELETE FROM ${SCOPED_PROTOCOL_FEE_FLUSHES_TABLE} ${feeFlushesWhere}`).run(...feeFlushesParams);

    const delIndexerEvents =
      maxEpoch === undefined
        ? prepareCached(`DELETE FROM ${SCOPED_INDEXER_EVENTS_TABLE} WHERE scope = ?`).run(CURRENT_STORAGE_SCOPE)
        : minRetainedBlock !== null
          ? prepareCached(`DELETE FROM ${SCOPED_INDEXER_EVENTS_TABLE} WHERE scope = ? AND block_number < ?`).run(CURRENT_STORAGE_SCOPE, minRetainedBlock)
          : prepareCached(`DELETE FROM ${SCOPED_INDEXER_EVENTS_TABLE} WHERE scope = ?`).run(CURRENT_STORAGE_SCOPE);

    if (maxEpoch === undefined) {
      prepareCached(`DELETE FROM ${SCOPED_STANDING_ORDERS_TABLE} WHERE scope = ?`).run(CURRENT_STORAGE_SCOPE);
      if (fullPruneMaxEpoch !== null && fullPruneMaxEpoch > 0) {
        const prevPrunedThrough = getMetaNumber(PRUNED_THROUGH_EPOCH_META_KEY) ?? 0;
        const nextPrunedThrough = Math.max(prevPrunedThrough, fullPruneMaxEpoch);
        setMetaValue(PRUNED_THROUGH_EPOCH_META_KEY, String(nextPrunedThrough));
      }
    } else {
      prepareCached(`
        DELETE FROM ${SCOPED_STANDING_ORDERS_TABLE}
        WHERE scope = ?
          AND (
            CASE
              WHEN cancelled_from_epoch IS NOT NULL THEN MIN(end_epoch, cancelled_from_epoch - 1)
              ELSE end_epoch
            END
          ) <= ?
      `).run(CURRENT_STORAGE_SCOPE, maxEpoch);
      prepareCached(`
        UPDATE ${SCOPED_STANDING_ORDERS_TABLE}
        SET start_epoch = ?
        WHERE scope = ? AND start_epoch <= ?
      `).run(maxEpoch + 1, CURRENT_STORAGE_SCOPE, maxEpoch);
      const prevPrunedThrough = getMetaNumber(PRUNED_THROUGH_EPOCH_META_KEY) ?? 0;
      const nextPrunedThrough = Math.max(prevPrunedThrough, maxEpoch);
      setMetaValue(PRUNED_THROUGH_EPOCH_META_KEY, String(nextPrunedThrough));
    }

    const rawHistory = getMetaJson<unknown>(SEASON_MERKLE_HISTORY_META_KEY);
    const rawLatest = getMetaJson<unknown>(SEASON_MERKLE_META_KEY);
    const prevHistoryRaw = getMetaValue(SEASON_MERKLE_HISTORY_META_KEY);
    const prevLatestRaw = getMetaValue(SEASON_MERKLE_META_KEY);
    const combinedMerkle = [
      ...(Array.isArray(rawHistory) ? rawHistory : []),
      ...(rawLatest ? [rawLatest] : []),
    ];
    const retainedMerkle = pruneSeasonMerkleHistory(combinedMerkle, now, merkleRetentionMs);
    setMetaJson(SEASON_MERKLE_HISTORY_META_KEY, retainedMerkle);
    let deletedLatestMerkle = false;
    if (retainedMerkle.length > 0) {
      setMetaJson(SEASON_MERKLE_META_KEY, retainedMerkle[0]);
    } else {
      deletedLatestMerkle = didStatementChangeRow(
        prepareCached("DELETE FROM meta WHERE key = ?").run(scopeMetaKey(SEASON_MERKLE_META_KEY)),
      );
    }

    resetLeaderboardEpochIndexCache();
    const preservedGlobalStats = rebuildGlobalStatsAggregateInTransaction();
    rebuildLeaderboardReadModelInTransaction();

    const getChangesCount = (result: unknown) =>
      Number((result as { changes?: number | bigint } | null)?.changes ?? 0);

    const prunedEpochs = getChangesCount(delEpochs);
    const prunedBets = getChangesCount(delBets);
    const prunedJackpots = getChangesCount(delJackpots);
    const prunedRewardClaims = getChangesCount(delClaims);
    const prunedUserActivity = getChangesCount(delActivity);
    const prunedFeeFlushes = getChangesCount(delFlushes);
    const prunedIndexerEvents = getChangesCount(delIndexerEvents);
    const merkleChanged =
      deletedLatestMerkle ||
      getMetaValue(SEASON_MERKLE_HISTORY_META_KEY) !== prevHistoryRaw ||
      getMetaValue(SEASON_MERKLE_META_KEY) !== prevLatestRaw;
    if (
      prunedEpochs > 0 ||
      prunedBets > 0 ||
      prunedJackpots > 0 ||
      prunedRewardClaims > 0 ||
      prunedFeeFlushes > 0 ||
      merkleChanged
    ) {
      bumpSeasonXpDataRevision();
      bumpPublicReadModelRevision();
    }

    return {
      prunedEpochs,
      prunedBets,
      prunedJackpots,
      prunedRewardClaims,
      prunedUserActivity,
      prunedFeeFlushes,
      prunedIndexerEvents,
      retainedMerkleSnapshots: retainedMerkle.length,
      preservedGlobalStats,
    };
  }, "prune_season_data");

  try {
    db.exec("PRAGMA optimize;");
    db.exec("PRAGMA incremental_vacuum(200);");
  } catch {
    // best-effort query planner refresh and page reclaim after bulk prune
  }
  return result;
}

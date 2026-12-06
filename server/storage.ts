import { readdirSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { formatUnits, getAddress, parseUnits } from "viem";
import {
  computeWinningAmountWei,
  formatLineaAmountFixed,
  formatLineaWeiDisplayNumber,
  parseLineaAmountWei,
} from "../app/lib/tokenAmountMath";
import { LEADERBOARD_TOP_N } from "../app/lib/constants";
import { sanitizeSentryPayload } from "../app/lib/sentrySanitize";
import {
  pruneSeasonMerkleHistory,
  SEASON_MERKLE_HISTORY_META_KEY,
  SEASON_MERKLE_META_KEY,
  SEASON_MERKLE_RETENTION_MS,
} from "../app/lib/seasonXp";
import {
  getConfiguredContractAddress,
  getConfiguredLineaNetwork,
} from "../config/publicConfig";
import { db, dbPath, isDbShuttingDown } from "./db";

const MAX_CHAT_MESSAGES = 100;
const CURRENT_STORAGE_SCOPE = [
  getConfiguredLineaNetwork(),
  getConfiguredContractAddress(
    process.env.KEEPER_CONTRACT_ADDRESS ??
      process.env.NEXT_PUBLIC_CONTRACT_ADDRESS,
    getConfiguredLineaNetwork(),
  ).toLowerCase(),
].join(":");
const SCOPED_EPOCHS_TABLE = "scoped_epochs";
const SCOPED_BETS_TABLE = "scoped_bets";
const SCOPED_JACKPOTS_TABLE = "scoped_jackpots";
const SCOPED_REWARD_CLAIMS_TABLE = "scoped_reward_claims";
const SCOPED_USER_ACTIVITY_TABLE = "scoped_user_activity";
const SCOPED_PROTOCOL_FEE_FLUSHES_TABLE = "scoped_protocol_fee_flushes";
const SCOPED_GLOBAL_STATS_AGGREGATE_TABLE = "scoped_global_stats_aggregate";
const SCOPED_GLOBAL_STATS_DIRTY_TABLE = "scoped_global_stats_dirty";
const SCOPED_LEADERBOARD_READ_MODEL_TABLE = "scoped_leaderboard_read_model";
const SCOPED_LEADERBOARD_DIRTY_TABLE = "scoped_leaderboard_dirty";
const SCOPED_INDEXER_EVENTS_TABLE = "scoped_indexer_events";
const SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE = "scoped_indexer_block_checkpoints";
const SCOPED_INDEXER_LEASES_TABLE = "scoped_indexer_leases";
const SCOPED_STANDING_ORDERS_TABLE = "scoped_standing_orders";
const ACTIVE_CONTRACT_SCOPE_META_KEY = "__storage_active_contract_scope";
const PUBLIC_READ_MODEL_REVISION_META_KEY = "publicReadModelRevision";
const SEASON_XP_READ_MODEL_REVISION_META_KEY = "seasonXpReadModelRevision";
const PRUNED_THROUGH_EPOCH_META_KEY = "prunedThroughEpoch";
const GLOBAL_STATS_ARCHIVE_BASELINE_META_KEY = "globalStatsArchiveBaseline:v1";
const GLOBAL_STATS_MODEL_VERSION = 3;
const LEADERBOARD_READ_MODEL_VERSION = 1;
const LEGACY_CONTRACT_META_KEYS = [
  "currentEpoch",
  "lastIndexedBlock",
  "repairCursorBlock",
  "snapshot:live-state:v1",
  "gamedata:epochLifecycle",
  "gamedata:batchClaims",
  "gamedata:resolverRewards",
  "gamedata:dustSettlements",
] as const;
const CONTRACT_SCOPE_PURGE_ENV = "LORE_ALLOW_CONTRACT_SCOPE_PURGE";
export const MIN_INDEXER_LEASE_TTL_MS = 1_000;
export const MAX_INDEXER_LEASE_TTL_MS = 120_000;
const MIN_INDEXER_LEASE_OWNER_TOKEN_LENGTH = 16;
const MAX_INDEXER_LEASE_OWNER_TOKEN_LENGTH = 200;

export interface EpochStorageRow {
  winningTile: number;
  totalPool: string;
  rewardPool: string;
  fee?: string;
  jackpotBonus?: string;
  nearMissPool?: string;
  nearMissTotalStake?: string;
  isDailyJackpot: boolean;
  isWeeklyJackpot: boolean;
  resolvedBlock?: string;
}

export interface BetStorageRow {
  epoch: string;
  user: string;
  tileIds: number[];
  amounts?: string[];
  totalAmount: string;
  totalAmountNum: number;
  txHash: string;
  blockNumber: string;
  logIndex?: string;
  /** Suppress activity row when another event (e.g. BetsReinvested) owns the tx activity. */
  recordUserActivity?: boolean;
}

export interface JackpotStorageRow {
  epoch: string;
  kind: "daily" | "weekly";
  amount: string;
  amountNum: number;
  txHash: string;
  blockNumber: string;
  /** Required for canonical shareability; omitted rows remain legacy history only. */
  logIndex?: string;
  blockHash?: string;
  finalizedAtBlock?: string;
  eventId?: string;
}

export interface RewardClaimStorageRow {
  id: string;
  epoch: string;
  user: string;
  reward: string;
  rewardNum: number;
  winAmount?: string;
  nearMissAmount?: string;
  txHash: string;
  blockNumber: string;
  /** Batch event owns the user-activity row; retain this raw claim for read models. */
  recordUserActivity?: boolean;
}

export type UserActivityType =
  | "bet"
  | "reward_claim"
  | "reward_batch_claim"
  | "bets_reinvested"
  | "season_reward_claim"
  | "standing_order_placed"
  | "standing_order_cancelled"
  | "standing_order_settled"
  | "vault_deposit"
  | "vault_withdraw";

export interface UserActivityStorageRow {
  eventId: string;
  user: string;
  activityType: UserActivityType;
  epoch?: string;
  amount: string;
  amountNum: number;
  txHash: string;
  blockNumber: string;
}

export interface UserActivityPage {
  rows: UserActivityStorageRow[];
  hasMore: boolean;
  nextCursor: string | null;
  /** New ledger rows are durable, but historical raw rows are not backfilled. */
  coverage: "partial";
  indexedThroughBlock: string;
}

export interface FeeFlushStorageRow {
  id: string;
  ownerAmount: string;
  burnAmount: string;
  txHash: string;
  blockNumber: string;
}

export interface IndexerBlockCheckpoint {
  blockNumber: string;
  blockHash: string;
}

export interface IndexerChunkCommit {
  leaseOwnerToken: string;
  expectedPreviousBlock: bigint;
  expectedPreviousBlockHash: string | null;
  blockNumber: bigint;
  blockHash: string;
}

export interface ChatMessageRow {
  id: string;
  sender: string;
  senderName: string | null;
  senderAvatar: string | null;
  text: string;
  timestamp: number;
}

export interface ChatProfileRow {
  name: string | null;
  avatar: string | null;
  customAvatar: string | null;
  updatedAt: number;
}

type JsonMap = Record<string, unknown>;
type IndexerEventCategory =
  | "batch_claim"
  | "resolver_reward"
  | "dust_settlement"
  | "vault_event"
  | "standing_order"
  | "reinvest"
  | "season_claim";

const INDEXER_EVENT_PATHS: Record<string, IndexerEventCategory> = {
  "gamedata/batchClaims": "batch_claim",
  "gamedata/resolverRewards": "resolver_reward",
  "gamedata/dustSettlements": "dust_settlement",
  "gamedata/vaultEvents": "vault_event",
  "gamedata/standingOrders": "standing_order",
  "gamedata/reinvests": "reinvest",
  "gamedata/seasonClaims": "season_claim",
};
const MAX_INDEXER_EVENT_ID_LENGTH = 160;
const MAX_INDEXER_EVENT_PAYLOAD_BYTES = 16 * 1024;
const USER_ACTIVITY_TYPES = new Set<UserActivityType>([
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
]);

function stringifyBoundedIndexerEventPayload(payload: JsonMap) {
  try {
    const payloadJson = JSON.stringify(payload);
    return Buffer.byteLength(payloadJson, "utf8") <= MAX_INDEXER_EVENT_PAYLOAD_BYTES
      ? payloadJson
      : null;
  } catch {
    return null;
  }
}

function parseJsonArray<T>(value: unknown): T[] {
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    console.warn("[storage] Invalid JSON array value");
    return [];
  }
}

function boolToInt(value: boolean) {
  return value ? 1 : 0;
}

function intToBool(value: unknown) {
  return Number(value) === 1;
}

function normalizeWallet(value: string) {
  return value.trim().toLowerCase();
}

function isSafePositiveInteger(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}

function parseSafePositiveIntegerString(value: string | null | undefined) {
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return isSafePositiveInteger(parsed) ? parsed : null;
}

function parseSafeNonNegativeIntegerString(value: string | null | undefined) {
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function normalizeIndexerBlockHash(value: string | null | undefined) {
  const normalized = value?.trim().toLowerCase() ?? "";
  return /^0x[0-9a-f]{64}$/.test(normalized) ? normalized : null;
}

function validateIndexerLeaseOwnerToken(value: string) {
  if (
    typeof value !== "string" ||
    value.length < MIN_INDEXER_LEASE_OWNER_TOKEN_LENGTH ||
    value.length > MAX_INDEXER_LEASE_OWNER_TOKEN_LENGTH ||
    value.trim() !== value ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new Error("invalid opaque indexer lease owner token");
  }
  return value;
}

function validateIndexerLeaseTtlMs(value: number) {
  if (
    !Number.isSafeInteger(value) ||
    value < MIN_INDEXER_LEASE_TTL_MS ||
    value > MAX_INDEXER_LEASE_TTL_MS
  ) {
    throw new Error(
      `indexer lease TTL must be between ${MIN_INDEXER_LEASE_TTL_MS} and ${MAX_INDEXER_LEASE_TTL_MS} milliseconds`,
    );
  }
  return value;
}

function normalizePageLimit(value: number | null | undefined, defaultValue: number, maxValue: number) {
  if (value === null || value === undefined) return defaultValue;
  if (!Number.isSafeInteger(value) || value <= 0) return defaultValue;
  return Math.min(maxValue, value);
}

function parseAmountWei(value: unknown) {
  if (typeof value !== "string" || !value) return 0n;
  try {
    return parseUnits(value, 18);
  } catch {
    console.warn("[storage] Invalid token amount value");
    return 0n;
  }
}

function parseGlobalStatsAmountWei(value: unknown) {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(String(value ?? "").trim());
  if (match === null) return 0n;
  const [, whole, fraction = ""] = match;
  return BigInt(`${whole}${fraction.slice(0, 18).padEnd(18, "0")}`);
}

function describeStorageError(error: unknown) {
  return sanitizeSentryPayload({
    name: error instanceof Error ? error.name : "Error",
    message: error instanceof Error ? error.message : String(error),
  });
}

let transactionDepth = 0;
let savepointSequence = 0;
let deferRevisionBumpDepth = 0;
let deferredPublicRevisionBumpNeeded = false;
let deferredSeasonXpRevisionBumpNeeded = false;
let resetLeaderboardCacheOnRollback: (() => void) | null = null;

function runInTransaction<T>(action: () => T, label = "tx"): T {
  const isOuterTransaction = transactionDepth === 0;
  const savepoint = `storage_tx_${savepointSequence++}`;
  db.exec(isOuterTransaction ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
  transactionDepth += 1;
  try {
    const result = action();
    db.exec(isOuterTransaction ? "COMMIT" : `RELEASE SAVEPOINT ${savepoint}`);
    transactionDepth -= 1;
    return result;
  } catch (error) {
    transactionDepth -= 1;
    if (isOuterTransaction) {
      deferredPublicRevisionBumpNeeded = false;
      deferredSeasonXpRevisionBumpNeeded = false;
      resetLeaderboardCacheOnRollback?.();
    }
    try {
      if (isOuterTransaction) {
        db.exec("ROLLBACK");
      } else {
        db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      }
    } catch (rollbackErr) {
      const details = describeStorageError(rollbackErr);
      console.error(`[storage] Rollback failed: ${details.name}: ${details.message}`);
    }
    const details = describeStorageError(error);
    console.error(`[storage] ${label} failed: ${details.name}: ${details.message}`);
    throw error;
  }
}

function runWrite<T>(action: () => T, label = "write"): T {
  try {
    return action();
  } catch (error) {
    const details = describeStorageError(error);
    console.error(`[storage] ${label} failed: ${details.name}: ${details.message}`);
    throw error;
  }
}

function scopeMetaKey(key: string) {
  return `${CURRENT_STORAGE_SCOPE}:${key}`;
}

function getGlobalMetaValue(key: string) {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key);
  return typeof row?.value === "string" ? row.value : null;
}

function setGlobalMetaValue(key: string, value: string) {
  runWrite(() => {
    db.prepare(`
      INSERT INTO meta(key, value)
      VALUES(?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(key, value);
  }, "global_meta");
}

function getMetaValue(key: string) {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(scopeMetaKey(key));
  return typeof row?.value === "string" ? row.value : null;
}

function setMetaValue(key: string, value: string) {
  runWrite(() => {
    db.prepare(`
      INSERT INTO meta(key, value)
      VALUES(?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(scopeMetaKey(key), value);
  }, "meta");
}

function commitPublicReadModelRevisionBumpNow() {
  const current = getMetaBigInt(PUBLIC_READ_MODEL_REVISION_META_KEY);
  const next = current !== null && current >= 0n ? current + 1n : 1n;
  setMetaValue(PUBLIC_READ_MODEL_REVISION_META_KEY, next.toString());
  return next.toString();
}

function commitSeasonXpDataRevisionBumpNow() {
  const current = getMetaBigInt(SEASON_XP_READ_MODEL_REVISION_META_KEY);
  const next = current !== null && current >= 0n ? current + 1n : 1n;
  setMetaValue(SEASON_XP_READ_MODEL_REVISION_META_KEY, next.toString());
  return next.toString();
}

/**
 * Monotonic, contract-scoped version for cached public aggregates. Call this
 * only from the same transaction as a write that can change a public model.
 */
function bumpPublicReadModelRevision() {
  if (deferRevisionBumpDepth > 0) {
    deferredPublicRevisionBumpNeeded = true;
    return "";
  }
  return commitPublicReadModelRevisionBumpNow();
}

function bumpSeasonXpDataRevision() {
  if (deferRevisionBumpDepth > 0) {
    deferredSeasonXpRevisionBumpNeeded = true;
    return "";
  }
  return commitSeasonXpDataRevisionBumpNow();
}

function readRawPublicReadModelRevision(): string {
  const revision = getMetaBigInt(PUBLIC_READ_MODEL_REVISION_META_KEY);
  return revision !== null && revision >= 0n ? revision.toString() : "0";
}

function readSqliteDataVersion(): number {
  const row = db.prepare("PRAGMA data_version").get() as { data_version?: number } | undefined;
  return typeof row?.data_version === "number" ? row.data_version : 0;
}

export function getPublicReadModelRevision() {
  // Public route caches consult this before their payload getters. A dirty
  // source marker must therefore fail before a stale cache entry can win.
  if (isGlobalStatsAggregateDirty() || isLeaderboardReadModelDirty()) {
    throw new Error("Public read model source data is dirty");
  }
  // Cache keys must not validate a stale route payload when a versioned
  // materialization row is missing or malformed. This is bounded by top-K JSON,
  // never by the raw history tables.
  getLeaderboardReadModel();
  return readRawPublicReadModelRevision();
}

export function getSeasonXpDataRevision() {
  if (isGlobalStatsAggregateDirty() || isLeaderboardReadModelDirty()) {
    throw new Error("Public read model source data is dirty");
  }
  const revision = getMetaBigInt(SEASON_XP_READ_MODEL_REVISION_META_KEY);
  return revision !== null && revision >= 0n ? revision.toString() : "0";
}

type GlobalStatsAggregate = {
  totalVolumeWei: string;
  totalBurnWei: string;
  resolvedEpochs: number;
  lastIndexedBlock: string;
};

type GlobalStatsAggregateRecord = Record<string, unknown>;

type GlobalStatsAggregateDelta = {
  volumeWei?: bigint;
  burnWei?: bigint;
  epochCount?: number;
  lastIndexedBlock?: string;
};

type GlobalStatsAggregateReadiness = {
  needsRevisionBump: boolean;
};

function parseCanonicalNonNegativeBigInt(value: unknown, label: string) {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)$/.test(value)) {
    throw new Error(`${label} is not a canonical non-negative integer`);
  }
  const parsed = BigInt(value);
  if (parsed.toString() !== value) {
    throw new Error(`${label} is not a canonical non-negative integer`);
  }
  return parsed;
}

function parseSafeNonNegativeCount(value: unknown, label: string) {
  let parsed: unknown = value;
  if (typeof value === "bigint") {
    parsed = value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : Number.NaN;
  }
  if (!Number.isSafeInteger(parsed) || Number(parsed) < 0) {
    throw new Error(`${label} is not a safe non-negative integer`);
  }
  return Number(parsed);
}

function getGlobalStatsAggregateRecord() {
  return db.prepare(`
    SELECT model_version, total_volume_wei, total_burn_wei, epoch_count, last_indexed_block
    FROM ${SCOPED_GLOBAL_STATS_AGGREGATE_TABLE}
    WHERE scope = ?
  `).get(CURRENT_STORAGE_SCOPE) as GlobalStatsAggregateRecord | undefined;
}

function isGlobalStatsAggregateDirty() {
  return db.prepare(`
    SELECT 1 AS dirty
    FROM ${SCOPED_GLOBAL_STATS_DIRTY_TABLE}
    WHERE scope = ?
  `).get(CURRENT_STORAGE_SCOPE) !== undefined;
}

function clearGlobalStatsAggregateDirtyInTransaction() {
  db.prepare(`DELETE FROM ${SCOPED_GLOBAL_STATS_DIRTY_TABLE} WHERE scope = ?`)
    .run(CURRENT_STORAGE_SCOPE);
}

function decodeGlobalStatsAggregateRecord(record: GlobalStatsAggregateRecord): GlobalStatsAggregate {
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

function getGlobalStatsArchiveBaseline() {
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

function writeGlobalStatsArchiveBaselineInTransaction(baseline: {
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

function calculateGlobalStatsAggregateFromRaw(): GlobalStatsAggregate {
  const archivedBaseline = getGlobalStatsArchiveBaseline();
  const betRows = db.prepare(`
    SELECT total_amount
    FROM ${SCOPED_BETS_TABLE}
    WHERE scope = ?
  `).all(CURRENT_STORAGE_SCOPE) as Array<Record<string, unknown>>;
  const feeRows = db.prepare(`
    SELECT burn_amount
    FROM ${SCOPED_PROTOCOL_FEE_FLUSHES_TABLE}
    WHERE scope = ?
  `).all(CURRENT_STORAGE_SCOPE) as Array<Record<string, unknown>>;
  const resolved = db.prepare(`
    SELECT COUNT(*) AS count
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ?
  `).get(CURRENT_STORAGE_SCOPE) as { count?: unknown } | undefined;

  return {
    totalVolumeWei: (
      archivedBaseline.totalVolumeWei +
      betRows.reduce(
        (total, row) => total + parseGlobalStatsAmountWei(row.total_amount),
        0n,
      )
    ).toString(),
    totalBurnWei: (
      archivedBaseline.totalBurnWei +
      feeRows.reduce(
        (total, row) => total + parseGlobalStatsAmountWei(row.burn_amount),
        0n,
      )
    ).toString(),
    resolvedEpochs:
      archivedBaseline.resolvedEpochs +
      parseSafeNonNegativeCount(resolved?.count ?? 0, "raw global stats epoch count"),
    lastIndexedBlock: getCanonicalLastIndexedBlock(),
  };
}

function writeGlobalStatsAggregate(aggregate: GlobalStatsAggregate) {
  db.prepare(`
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

function rebuildGlobalStatsAggregateInTransaction() {
  const aggregate = calculateGlobalStatsAggregateFromRaw();
  writeGlobalStatsAggregate(aggregate);
  clearGlobalStatsAggregateDirtyInTransaction();
  return aggregate;
}

function ensureGlobalStatsAggregateReadyInTransaction(): GlobalStatsAggregateReadiness {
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

function ensureGlobalStatsAggregate() {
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

function readGlobalStatsAggregate() {
  if (isGlobalStatsAggregateDirty()) {
    throw new Error("Global stats aggregate source data is dirty");
  }
  const record = getGlobalStatsAggregateRecord();
  if (record === undefined) {
    throw new Error("Global stats aggregate model is unavailable");
  }
  return decodeGlobalStatsAggregateRecord(record);
}

function readGlobalStatsAggregateForSynchronizedMutationInTransaction() {
  const record = getGlobalStatsAggregateRecord();
  if (record === undefined) {
    throw new Error("Global stats aggregate model is unavailable");
  }
  return decodeGlobalStatsAggregateRecord(record);
}

function applyGlobalStatsAggregateDeltaInTransaction({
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

function synchronizeGlobalStatsAggregateAfterSourceMutationInTransaction(delta: GlobalStatsAggregateDelta) {
  applyGlobalStatsAggregateDeltaInTransaction({ ...delta, forceWrite: true });
  clearGlobalStatsAggregateDirtyInTransaction();
}

function finalizeGlobalStatsAggregateAfterRawMutationInTransaction(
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

type LeaderboardReadModelEntry = {
  address: string;
  value: string;
  valueNum: number;
  extra?: string;
};

export type LeaderboardReadModel = {
  biggestSingleWin: LeaderboardReadModelEntry[];
  luckiest: LeaderboardReadModelEntry[];
  oneTileWonder: LeaderboardReadModelEntry[];
  mostWins: LeaderboardReadModelEntry[];
  whales: LeaderboardReadModelEntry[];
  underdog: LeaderboardReadModelEntry[];
  luckyTile: Array<{ tileId: number; wins: number; pct: number }>;
};

type LeaderboardReadModelRecord = Record<string, unknown>;

function normalizeLeaderboardAddress(value: string): `0x${string}` | null {
  try {
    return getAddress(value).toLowerCase() as `0x${string}`;
  } catch {
    return null;
  }
}

function compareLeaderboardBigIntDesc(left: bigint, right: bigint) {
  if (left === right) return 0;
  return left > right ? -1 : 1;
}

function getLeaderboardWinningTile(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= 25
    ? value
    : null;
}

function formatLeaderboardAmount(wei: bigint) {
  return formatLineaAmountFixed(wei, 2);
}

function toLeaderboardDisplayNumber(wei: bigint) {
  return formatLineaWeiDisplayNumber(wei);
}

type RawLeaderboardBetRow = {
  user?: unknown;
  epoch?: unknown;
  tile_ids_json?: unknown;
  amounts_json?: unknown;
  total_amount?: unknown;
};

type RawLeaderboardClaimRow = {
  epoch?: unknown;
  user?: unknown;
  reward?: unknown;
};

type LeaderboardUnderdogCandidate = {
  address: string;
  rewardWei: bigint;
  tile: number;
  tilePoolWei: bigint;
};

type EpochLeaderboardContribution = {
  winningTile: number | null;
  wageredByUser: Map<string, bigint>;
  claimsByUser: Map<string, { totalWon: bigint; winCount: number; maxSingleWin: bigint }>;
  maxSingleTileWinByUser: Map<string, bigint>;
  underdogCandidates: LeaderboardUnderdogCandidate[];
};

type UserLeaderboardAggregate = {
  totalWagered: bigint;
  totalWon: bigint;
  winCount: number;
  maxClaimByEpoch: Map<number, bigint>;
  maxTileWinByEpoch: Map<number, bigint>;
  cachedMaxSingleWin: bigint | null;
  cachedMaxSingleTileWin: bigint | null;
};

type LeaderboardEpochIndex = {
  scope: string;
  epochs: Map<number, EpochLeaderboardContribution>;
  luckyTileWins: Map<number, number>;
  resolvedCount: number;
  users: Map<string, UserLeaderboardAggregate>;
  addressCache: Map<string, `0x${string}` | null>;
};

let leaderboardEpochIndex: LeaderboardEpochIndex | null = null;
const pendingLeaderboardDirtyEpochs = new Set<number>();
let forceFullLeaderboardRebuild = false;

function resetLeaderboardEpochIndexCache() {
  leaderboardEpochIndex = null;
  pendingLeaderboardDirtyEpochs.clear();
  forceFullLeaderboardRebuild = false;
}
resetLeaderboardCacheOnRollback = resetLeaderboardEpochIndexCache;

function markLeaderboardEpochDirtyInTransaction(epochNumber: number) {
  if (Number.isSafeInteger(epochNumber) && epochNumber > 0) {
    pendingLeaderboardDirtyEpochs.add(epochNumber);
  }
}

function compareUnderdogCandidate(left: LeaderboardUnderdogCandidate, right: LeaderboardUnderdogCandidate) {
  if (left.tilePoolWei !== right.tilePoolWei) return left.tilePoolWei < right.tilePoolWei ? -1 : 1;
  return compareLeaderboardBigIntDesc(left.rewardWei, right.rewardWei) || left.address.localeCompare(right.address);
}

function resolveLeaderboardAddressWithCache(
  rawUser: unknown,
  addressCache: Map<string, `0x${string}` | null>,
): `0x${string}` | null {
  if (typeof rawUser !== "string" || !rawUser) return null;
  const cached = addressCache.get(rawUser);
  if (cached !== undefined) return cached;
  const normalized = normalizeLeaderboardAddress(rawUser);
  addressCache.set(rawUser, normalized);
  return normalized;
}

function buildEpochLeaderboardContribution(
  epochRow: EpochStorageRow | undefined,
  epochBets: readonly RawLeaderboardBetRow[],
  epochClaims: readonly RawLeaderboardClaimRow[],
  addressCache: Map<string, `0x${string}` | null>,
): EpochLeaderboardContribution | null {
  const winningTile = epochRow ? getLeaderboardWinningTile(epochRow.winningTile) : null;
  if (winningTile === null && epochBets.length === 0 && epochClaims.length === 0) {
    return null;
  }

  const wageredByUser = new Map<string, bigint>();
  const userWinningAmounts = new Map<string, bigint>();
  const winningBetRecords: Array<{ address: `0x${string}`; winningAmountWei: bigint }> = [];
  for (const bet of epochBets) {
    const address = resolveLeaderboardAddressWithCache(bet.user, addressCache);
    if (!address) continue;
    const totalAmountStr = String(bet.total_amount ?? "0");
    wageredByUser.set(address, (wageredByUser.get(address) ?? 0n) + parseLineaAmountWei(totalAmountStr));
    if (winningTile === null) continue;
    const tileIds = parseJsonArray<number>(bet.tile_ids_json);
    if (!tileIds.includes(winningTile)) continue;
    const amounts = bet.amounts_json ? parseJsonArray<string>(bet.amounts_json) : undefined;
    const winningAmountWei = computeWinningAmountWei(tileIds, amounts, winningTile, totalAmountStr);
    if (winningAmountWei <= 0n) continue;
    userWinningAmounts.set(address, (userWinningAmounts.get(address) ?? 0n) + winningAmountWei);
    winningBetRecords.push({ address, winningAmountWei });
  }

  const claimsByUser = new Map<string, { totalWon: bigint; winCount: number; maxSingleWin: bigint }>();
  const rewardByUser = new Map<string, bigint>();
  const underdogCandidates: LeaderboardUnderdogCandidate[] = [];
  const rewardPoolWei = winningTile !== null && epochRow ? parseLineaAmountWei(epochRow.rewardPool) : 0n;
  for (const claim of epochClaims) {
    const address = resolveLeaderboardAddressWithCache(claim.user, addressCache);
    if (!address) continue;
    const rewardWei = parseLineaAmountWei(String(claim.reward ?? "0"));
    rewardByUser.set(address, (rewardByUser.get(address) ?? 0n) + rewardWei);
    const prevClaimStats = claimsByUser.get(address);
    if (prevClaimStats) {
      prevClaimStats.totalWon += rewardWei;
      prevClaimStats.winCount += 1;
      if (rewardWei > prevClaimStats.maxSingleWin) prevClaimStats.maxSingleWin = rewardWei;
    } else {
      claimsByUser.set(address, { totalWon: rewardWei, winCount: 1, maxSingleWin: rewardWei });
    }
    if (winningTile === null || rewardPoolWei <= 0n || rewardWei <= 0n) continue;
    const userWinningWei = userWinningAmounts.get(address) ?? 0n;
    if (userWinningWei <= 0n) continue;
    const tilePoolWei = (rewardPoolWei * userWinningWei) / rewardWei;
    if (tilePoolWei <= 0n) continue;
    underdogCandidates.push({ address, rewardWei, tile: winningTile, tilePoolWei });
  }
  if (underdogCandidates.length > LEADERBOARD_TOP_N) {
    underdogCandidates.sort(compareUnderdogCandidate);
    underdogCandidates.length = LEADERBOARD_TOP_N;
  }

  const maxSingleTileWinByUser = new Map<string, bigint>();
  for (const winBet of winningBetRecords) {
    const userWinningWei = userWinningAmounts.get(winBet.address) ?? 0n;
    const rewardWei = rewardByUser.get(winBet.address) ?? 0n;
    if (userWinningWei <= 0n || rewardWei <= 0n) continue;
    const singleTileRewardWei = (rewardWei * winBet.winningAmountWei) / userWinningWei;
    if (singleTileRewardWei > (maxSingleTileWinByUser.get(winBet.address) ?? 0n)) {
      maxSingleTileWinByUser.set(winBet.address, singleTileRewardWei);
    }
  }

  return {
    winningTile,
    wageredByUser,
    claimsByUser,
    maxSingleTileWinByUser,
    underdogCandidates,
  };
}

function getOrCreateUserAggregate(index: LeaderboardEpochIndex, address: string): UserLeaderboardAggregate {
  let entry = index.users.get(address);
  if (!entry) {
    entry = {
      totalWagered: 0n,
      totalWon: 0n,
      winCount: 0,
      maxClaimByEpoch: new Map(),
      maxTileWinByEpoch: new Map(),
      cachedMaxSingleWin: 0n,
      cachedMaxSingleTileWin: 0n,
    };
    index.users.set(address, entry);
  }
  return entry;
}

function replaceEpochInLeaderboardIndex(
  index: LeaderboardEpochIndex,
  epochNumber: number,
  nextContribution: EpochLeaderboardContribution | null,
) {
  const prev = index.epochs.get(epochNumber);
  if (prev) {
    if (prev.winningTile !== null) {
      const nextCount = (index.luckyTileWins.get(prev.winningTile) ?? 0) - 1;
      if (nextCount > 0) {
        index.luckyTileWins.set(prev.winningTile, nextCount);
      } else {
        index.luckyTileWins.delete(prev.winningTile);
      }
      index.resolvedCount = Math.max(0, index.resolvedCount - 1);
    }
    for (const [address, wagerWei] of prev.wageredByUser) {
      const user = index.users.get(address);
      if (user) user.totalWagered -= wagerWei;
    }
    for (const [address, claimStats] of prev.claimsByUser) {
      const user = index.users.get(address);
      if (!user) continue;
      user.totalWon -= claimStats.totalWon;
      user.winCount -= claimStats.winCount;
      const removedMax = user.maxClaimByEpoch.get(epochNumber);
      user.maxClaimByEpoch.delete(epochNumber);
      if (removedMax !== undefined && user.cachedMaxSingleWin !== null && removedMax >= user.cachedMaxSingleWin) {
        user.cachedMaxSingleWin = null;
      }
    }
    for (const [address] of prev.maxSingleTileWinByUser) {
      const user = index.users.get(address);
      if (!user) continue;
      const removedMax = user.maxTileWinByEpoch.get(epochNumber);
      user.maxTileWinByEpoch.delete(epochNumber);
      if (removedMax !== undefined && user.cachedMaxSingleTileWin !== null && removedMax >= user.cachedMaxSingleTileWin) {
        user.cachedMaxSingleTileWin = null;
      }
    }
    index.epochs.delete(epochNumber);
  }

  if (nextContribution) {
    index.epochs.set(epochNumber, nextContribution);
    if (nextContribution.winningTile !== null) {
      index.luckyTileWins.set(
        nextContribution.winningTile,
        (index.luckyTileWins.get(nextContribution.winningTile) ?? 0) + 1,
      );
      index.resolvedCount += 1;
    }
    for (const [address, wagerWei] of nextContribution.wageredByUser) {
      const user = getOrCreateUserAggregate(index, address);
      user.totalWagered += wagerWei;
    }
    for (const [address, claimStats] of nextContribution.claimsByUser) {
      const user = getOrCreateUserAggregate(index, address);
      user.totalWon += claimStats.totalWon;
      user.winCount += claimStats.winCount;
      if (claimStats.maxSingleWin > 0n) {
        user.maxClaimByEpoch.set(epochNumber, claimStats.maxSingleWin);
        if (user.cachedMaxSingleWin !== null && claimStats.maxSingleWin > user.cachedMaxSingleWin) {
          user.cachedMaxSingleWin = claimStats.maxSingleWin;
        }
      }
    }
    for (const [address, tileWinWei] of nextContribution.maxSingleTileWinByUser) {
      if (tileWinWei <= 0n) continue;
      const user = getOrCreateUserAggregate(index, address);
      user.maxTileWinByEpoch.set(epochNumber, tileWinWei);
      if (user.cachedMaxSingleTileWin !== null && tileWinWei > user.cachedMaxSingleTileWin) {
        user.cachedMaxSingleTileWin = tileWinWei;
      }
    }
  }
}

function getUserMaxSingleWin(user: UserLeaderboardAggregate): bigint {
  if (user.cachedMaxSingleWin !== null) return user.cachedMaxSingleWin;
  let max = 0n;
  for (const val of user.maxClaimByEpoch.values()) {
    if (val > max) max = val;
  }
  user.cachedMaxSingleWin = max;
  return max;
}

function getUserMaxSingleTileWin(user: UserLeaderboardAggregate): bigint {
  if (user.cachedMaxSingleTileWin !== null) return user.cachedMaxSingleTileWin;
  let max = 0n;
  for (const val of user.maxTileWinByEpoch.values()) {
    if (val > max) max = val;
  }
  user.cachedMaxSingleTileWin = max;
  return max;
}

function materializeLeaderboardFromIndex(index: LeaderboardEpochIndex): LeaderboardReadModel {
  const userRows: Array<{
    address: string;
    totalWagered: bigint;
    totalWon: bigint;
    maxSingleWin: bigint;
    winCount: number;
  }> = [];
  const oneTileCandidates: Array<[string, bigint]> = [];
  for (const [address, row] of index.users) {
    const maxSingleWin = getUserMaxSingleWin(row);
    const maxTileWin = getUserMaxSingleTileWin(row);
    if (row.totalWagered <= 0n && row.totalWon <= 0n && row.winCount <= 0 && maxSingleWin <= 0n && maxTileWin <= 0n) {
      index.users.delete(address);
      continue;
    }
    userRows.push({
      address,
      totalWagered: row.totalWagered,
      totalWon: row.totalWon,
      maxSingleWin,
      winCount: row.winCount,
    });
    if (maxTileWin > 0n) {
      oneTileCandidates.push([address, maxTileWin]);
    }
  }

  const underdogCandidates: LeaderboardUnderdogCandidate[] = [];
  for (const contribution of index.epochs.values()) {
    if (contribution.underdogCandidates.length > 0) {
      underdogCandidates.push(...contribution.underdogCandidates);
    }
  }

  const biggestSingleWin = userRows
    .filter((row) => row.maxSingleWin > 0n)
    .sort((left, right) => compareLeaderboardBigIntDesc(left.maxSingleWin, right.maxSingleWin) || left.address.localeCompare(right.address))
    .slice(0, LEADERBOARD_TOP_N)
    .map((row) => ({ address: row.address, value: formatLeaderboardAmount(row.maxSingleWin), valueNum: toLeaderboardDisplayNumber(row.maxSingleWin) }));
  const luckiest = userRows
    .filter((row) => row.totalWagered > 0n && row.totalWon > 0n)
    .map((row) => {
      const roiBasisPoints = (row.totalWon * 10_000n) / row.totalWagered;
      const roundedTenths = (roiBasisPoints + 5n) / 10n;
      return {
        address: row.address,
        value: `${roundedTenths / 10n}.${roundedTenths % 10n}%`,
        valueNum: Number(roiBasisPoints > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : roiBasisPoints) / 100,
        roiBasisPoints,
        extra: `won ${formatUnits(row.totalWon, 18)} / wagered ${formatUnits(row.totalWagered, 18)}`,
      };
    })
    .sort((left, right) => compareLeaderboardBigIntDesc(left.roiBasisPoints, right.roiBasisPoints) || left.address.localeCompare(right.address))
    .slice(0, LEADERBOARD_TOP_N)
    .map(({ address, value, valueNum, extra }) => ({ address, value, valueNum, extra }));
  const mostWins = userRows
    .filter((row) => row.winCount > 0)
    .sort((left, right) => right.winCount - left.winCount || left.address.localeCompare(right.address))
    .slice(0, LEADERBOARD_TOP_N)
    .map((row) => ({ address: row.address, value: String(row.winCount), valueNum: row.winCount }));
  const whales = userRows
    .filter((row) => row.totalWagered > 0n)
    .sort((left, right) => compareLeaderboardBigIntDesc(left.totalWagered, right.totalWagered) || left.address.localeCompare(right.address))
    .slice(0, LEADERBOARD_TOP_N)
    .map((row) => ({ address: row.address, value: formatLeaderboardAmount(row.totalWagered), valueNum: toLeaderboardDisplayNumber(row.totalWagered) }));
  const underdog = underdogCandidates
    .sort(compareUnderdogCandidate)
    .slice(0, LEADERBOARD_TOP_N)
    .map((row) => ({
      address: row.address,
      value: formatLeaderboardAmount(row.rewardWei),
      valueNum: toLeaderboardDisplayNumber(row.rewardWei),
      extra: `pool on tile ${row.tile} was ${formatLeaderboardAmount(row.tilePoolWei)} LINEA`,
    }));
  const oneTileWonder = oneTileCandidates
    .sort((left, right) => compareLeaderboardBigIntDesc(left[1], right[1]) || left[0].localeCompare(right[0]))
    .slice(0, LEADERBOARD_TOP_N)
    .map(([address, rewardWei]) => ({ address, value: formatLeaderboardAmount(rewardWei), valueNum: toLeaderboardDisplayNumber(rewardWei) }));
  const luckyTile = [...index.luckyTileWins.entries()]
    .map(([tileId, wins]) => ({ tileId, wins, pct: index.resolvedCount > 0 ? (wins / index.resolvedCount) * 100 : 0 }))
    .sort((left, right) => right.wins - left.wins || left.tileId - right.tileId);

  return { biggestSingleWin, luckiest, oneTileWonder, mostWins, whales, underdog, luckyTile };
}

function buildLeaderboardEpochIndexFromRaw(): LeaderboardEpochIndex {
  const epochs = getEpochMap();
  const rawBets = db.prepare(`
    SELECT user, epoch, tile_ids_json, amounts_json, total_amount
    FROM ${SCOPED_BETS_TABLE}
    WHERE scope = ?
  `).all(CURRENT_STORAGE_SCOPE) as RawLeaderboardBetRow[];
  const rawClaims = db.prepare(`
    SELECT epoch, user, reward
    FROM ${SCOPED_REWARD_CLAIMS_TABLE}
    WHERE scope = ?
  `).all(CURRENT_STORAGE_SCOPE) as RawLeaderboardClaimRow[];

  const betsByEpoch = new Map<number, RawLeaderboardBetRow[]>();
  const allEpochNumbers = new Set<number>();
  for (const epochKey of Object.keys(epochs)) {
    const num = parseSafePositiveIntegerString(epochKey);
    if (num !== null) allEpochNumbers.add(num);
  }
  for (const bet of rawBets) {
    const num = parseSafePositiveIntegerString(String(bet.epoch ?? ""));
    if (num === null) continue;
    allEpochNumbers.add(num);
    let bucket = betsByEpoch.get(num);
    if (!bucket) {
      bucket = [];
      betsByEpoch.set(num, bucket);
    }
    bucket.push(bet);
  }
  const claimsByEpoch = new Map<number, RawLeaderboardClaimRow[]>();
  for (const claim of rawClaims) {
    const num = parseSafePositiveIntegerString(String(claim.epoch ?? ""));
    if (num === null) continue;
    allEpochNumbers.add(num);
    let bucket = claimsByEpoch.get(num);
    if (!bucket) {
      bucket = [];
      claimsByEpoch.set(num, bucket);
    }
    bucket.push(claim);
  }

  const index: LeaderboardEpochIndex = {
    scope: CURRENT_STORAGE_SCOPE,
    epochs: new Map(),
    luckyTileWins: new Map(),
    resolvedCount: 0,
    users: new Map(),
    addressCache: new Map(),
  };

  for (const epochNumber of allEpochNumbers) {
    const contribution = buildEpochLeaderboardContribution(
      epochs[String(epochNumber)],
      betsByEpoch.get(epochNumber) ?? [],
      claimsByEpoch.get(epochNumber) ?? [],
      index.addressCache,
    );
    replaceEpochInLeaderboardIndex(index, epochNumber, contribution);
  }
  return index;
}

function updateLeaderboardEpochIndexForEpochs(
  index: LeaderboardEpochIndex,
  dirtyEpochs: ReadonlySet<number>,
) {
  const selectEpochStmt = db.prepare(`
    SELECT winning_tile, total_pool, reward_pool, fee, jackpot_bonus,
           is_daily_jackpot, is_weekly_jackpot, resolved_block
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ? AND epoch = ?
  `);
  const selectBetsStmt = db.prepare(`
    SELECT user, epoch, tile_ids_json, amounts_json, total_amount
    FROM ${SCOPED_BETS_TABLE}
    WHERE scope = ? AND epoch = ?
  `);
  const selectClaimsStmt = db.prepare(`
    SELECT epoch, user, reward
    FROM ${SCOPED_REWARD_CLAIMS_TABLE}
    WHERE scope = ? AND epoch = ?
  `);

  for (const epochNumber of dirtyEpochs) {
    const rawEpoch = selectEpochStmt.get(CURRENT_STORAGE_SCOPE, epochNumber) as Record<string, unknown> | undefined;
    const epochRow: EpochStorageRow | undefined = rawEpoch
      ? {
          winningTile: Number(rawEpoch.winning_tile ?? 0),
          totalPool: String(rawEpoch.total_pool ?? "0"),
          rewardPool: String(rawEpoch.reward_pool ?? "0"),
          fee: rawEpoch.fee == null ? undefined : String(rawEpoch.fee),
          jackpotBonus: rawEpoch.jackpot_bonus == null ? undefined : String(rawEpoch.jackpot_bonus),
          isDailyJackpot: intToBool(rawEpoch.is_daily_jackpot),
          isWeeklyJackpot: intToBool(rawEpoch.is_weekly_jackpot),
          resolvedBlock: rawEpoch.resolved_block == null ? undefined : String(rawEpoch.resolved_block),
        }
      : undefined;
    const epochBets = selectBetsStmt.all(CURRENT_STORAGE_SCOPE, epochNumber) as RawLeaderboardBetRow[];
    const epochClaims = selectClaimsStmt.all(CURRENT_STORAGE_SCOPE, epochNumber) as RawLeaderboardClaimRow[];
    const contribution = buildEpochLeaderboardContribution(
      epochRow,
      epochBets,
      epochClaims,
      index.addressCache,
    );
    replaceEpochInLeaderboardIndex(index, epochNumber, contribution);
  }
}

function calculateLeaderboardReadModelFromRaw(): LeaderboardReadModel {
  if (
    leaderboardEpochIndex !== null &&
    leaderboardEpochIndex.scope === CURRENT_STORAGE_SCOPE &&
    !forceFullLeaderboardRebuild &&
    pendingLeaderboardDirtyEpochs.size > 0
  ) {
    updateLeaderboardEpochIndexForEpochs(leaderboardEpochIndex, pendingLeaderboardDirtyEpochs);
    pendingLeaderboardDirtyEpochs.clear();
    return materializeLeaderboardFromIndex(leaderboardEpochIndex);
  }

  leaderboardEpochIndex = buildLeaderboardEpochIndexFromRaw();
  pendingLeaderboardDirtyEpochs.clear();
  forceFullLeaderboardRebuild = false;
  return materializeLeaderboardFromIndex(leaderboardEpochIndex);
}

function isLeaderboardReadModelDirty() {
  return db.prepare(`SELECT 1 AS dirty FROM ${SCOPED_LEADERBOARD_DIRTY_TABLE} WHERE scope = ?`)
    .get(CURRENT_STORAGE_SCOPE) !== undefined;
}

function clearLeaderboardReadModelDirtyInTransaction() {
  db.prepare(`DELETE FROM ${SCOPED_LEADERBOARD_DIRTY_TABLE} WHERE scope = ?`).run(CURRENT_STORAGE_SCOPE);
}

let lastValidatedLeaderboardCache: {
  scope: string;
  payloadJson: string;
  decoded: LeaderboardReadModel;
} | null = null;

function writeLeaderboardReadModel(readModel: LeaderboardReadModel) {
  const payloadJson = JSON.stringify(readModel);
  db.prepare(`
    INSERT INTO ${SCOPED_LEADERBOARD_READ_MODEL_TABLE}(scope, model_version, payload_json)
    VALUES(?, ?, ?)
    ON CONFLICT(scope) DO UPDATE SET model_version = excluded.model_version, payload_json = excluded.payload_json
  `).run(CURRENT_STORAGE_SCOPE, LEADERBOARD_READ_MODEL_VERSION, payloadJson);
  lastValidatedLeaderboardCache = {
    scope: CURRENT_STORAGE_SCOPE,
    payloadJson,
    decoded: readModel,
  };
}

let deferLeaderboardRebuildDepth = 0;
let deferredLeaderboardRebuildNeeded = false;

function rebuildLeaderboardReadModelInTransaction() {
  const readModel = calculateLeaderboardReadModelFromRaw();
  writeLeaderboardReadModel(readModel);
  clearLeaderboardReadModelDirtyInTransaction();
  return readModel;
}

function ensureLeaderboardReadModelReadyInTransaction() {
  if (deferLeaderboardRebuildDepth > 0) {
    return { needsRevisionBump: false };
  }
  const record = db.prepare(`
    SELECT model_version, payload_json FROM ${SCOPED_LEADERBOARD_READ_MODEL_TABLE} WHERE scope = ?
  `).get(CURRENT_STORAGE_SCOPE) as LeaderboardReadModelRecord | undefined;
  const wasDirty = isLeaderboardReadModelDirty();
  if (record === undefined) {
    forceFullLeaderboardRebuild = true;
    rebuildLeaderboardReadModelInTransaction();
    return { needsRevisionBump: wasDirty };
  }
  const modelVersion = parseSafeNonNegativeCount(record.model_version, "leaderboard read model version");
  if (modelVersion > LEADERBOARD_READ_MODEL_VERSION) {
    throw new Error("leaderboard read model version is newer than this runtime");
  }
  if (modelVersion !== LEADERBOARD_READ_MODEL_VERSION || wasDirty) {
    forceFullLeaderboardRebuild = true;
    rebuildLeaderboardReadModelInTransaction();
    return { needsRevisionBump: true };
  }
  decodeLeaderboardReadModelRecord(record);
  return { needsRevisionBump: false };
}

function ensureLeaderboardReadModel() {
  const wasDirtyBefore = isLeaderboardReadModelDirty();
  if (!wasDirtyBefore) {
    const existing = db.prepare(`
      SELECT model_version, payload_json FROM ${SCOPED_LEADERBOARD_READ_MODEL_TABLE} WHERE scope = ?
    `).get(CURRENT_STORAGE_SCOPE) as LeaderboardReadModelRecord | undefined;
    if (existing !== undefined && existing.model_version === LEADERBOARD_READ_MODEL_VERSION) {
      try {
        decodeLeaderboardReadModelRecord(existing);
        return;
      } catch {
        // Fall through to off-lock calculation when stored payload is malformed.
      }
    }
  }
  const revBefore = readRawPublicReadModelRevision();
  const dataVerBefore = readSqliteDataVersion();
  forceFullLeaderboardRebuild = true;
  const precomputedReadModel = calculateLeaderboardReadModelFromRaw();
  runInTransaction(() => {
    const unchanged =
      readSqliteDataVersion() === dataVerBefore &&
      readRawPublicReadModelRevision() === revBefore &&
      isLeaderboardReadModelDirty() === wasDirtyBefore;
    if (unchanged) {
      writeLeaderboardReadModel(precomputedReadModel);
      clearLeaderboardReadModelDirtyInTransaction();
      if (wasDirtyBefore) bumpPublicReadModelRevision();
      return;
    }
    const readiness = ensureLeaderboardReadModelReadyInTransaction();
    if (readiness.needsRevisionBump) bumpPublicReadModelRevision();
  }, "leaderboard_read_model_backfill");
}

function finalizeLeaderboardReadModelAfterRawMutationInTransaction(rawChanged: boolean) {
  if (rawChanged || isLeaderboardReadModelDirty()) {
    if (!rawChanged && pendingLeaderboardDirtyEpochs.size === 0) {
      forceFullLeaderboardRebuild = true;
    }
    if (deferLeaderboardRebuildDepth > 0) {
      deferredLeaderboardRebuildNeeded = true;
      return true;
    }
    rebuildLeaderboardReadModelInTransaction();
    return true;
  }
  return false;
}

function decodeLeaderboardReadModelRecord(record: LeaderboardReadModelRecord): LeaderboardReadModel {
  if (record.model_version !== LEADERBOARD_READ_MODEL_VERSION || typeof record.payload_json !== "string") {
    throw new Error("leaderboard read model is unavailable");
  }
  if (
    lastValidatedLeaderboardCache &&
    lastValidatedLeaderboardCache.scope === CURRENT_STORAGE_SCOPE &&
    lastValidatedLeaderboardCache.payloadJson === record.payload_json
  ) {
    return lastValidatedLeaderboardCache.decoded;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(record.payload_json);
  } catch {
    throw new Error("leaderboard read model payload is invalid");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("leaderboard read model payload is invalid");
  }
  const source = parsed as Record<string, unknown>;
  const decodeEntries = (key: keyof LeaderboardReadModel) => {
    const rows = source[key];
    if (!Array.isArray(rows) || rows.length > LEADERBOARD_TOP_N) throw new Error("leaderboard read model payload is invalid");
    return rows.map((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("leaderboard read model payload is invalid");
      const entry = row as Record<string, unknown>;
      if (typeof entry.address !== "string" || normalizeLeaderboardAddress(entry.address) !== entry.address ||
        typeof entry.value !== "string" || typeof entry.valueNum !== "number" || !Number.isFinite(entry.valueNum) ||
        (entry.extra !== undefined && typeof entry.extra !== "string")) {
        throw new Error("leaderboard read model payload is invalid");
      }
      return entry.extra === undefined
        ? { address: entry.address, value: entry.value, valueNum: entry.valueNum }
        : { address: entry.address, value: entry.value, valueNum: entry.valueNum, extra: entry.extra };
    });
  };
  const luckyTile = source.luckyTile;
  if (!Array.isArray(luckyTile) || luckyTile.length > 25) throw new Error("leaderboard read model payload is invalid");
  const decoded: LeaderboardReadModel = {
    biggestSingleWin: decodeEntries("biggestSingleWin"),
    luckiest: decodeEntries("luckiest"),
    oneTileWonder: decodeEntries("oneTileWonder"),
    mostWins: decodeEntries("mostWins"),
    whales: decodeEntries("whales"),
    underdog: decodeEntries("underdog"),
    luckyTile: luckyTile.map((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("leaderboard read model payload is invalid");
      const entry = row as Record<string, unknown>;
      if (typeof entry.tileId !== "number" || !Number.isSafeInteger(entry.tileId) || entry.tileId < 1 || entry.tileId > 25 ||
        typeof entry.wins !== "number" || !Number.isSafeInteger(entry.wins) || entry.wins < 0 ||
        typeof entry.pct !== "number" || !Number.isFinite(entry.pct)) {
        throw new Error("leaderboard read model payload is invalid");
      }
      return { tileId: Number(entry.tileId), wins: Number(entry.wins), pct: entry.pct };
    }),
  };
  lastValidatedLeaderboardCache = {
    scope: CURRENT_STORAGE_SCOPE,
    payloadJson: record.payload_json,
    decoded,
  };
  return decoded;
}

export function getLeaderboardReadModel() {
  if (isLeaderboardReadModelDirty()) throw new Error("Leaderboard read model source data is dirty");
  const record = db.prepare(`
    SELECT model_version, payload_json FROM ${SCOPED_LEADERBOARD_READ_MODEL_TABLE} WHERE scope = ?
  `).get(CURRENT_STORAGE_SCOPE) as LeaderboardReadModelRecord | undefined;
  if (record === undefined) throw new Error("leaderboard read model is unavailable");
  return decodeLeaderboardReadModelRecord(record);
}

function setLastIndexedBlockInTransaction(value: bigint): boolean {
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
      db.prepare(`DELETE FROM ${table} WHERE scope <> ?`).run(exceptScope);
    }

    db.prepare(`
      DELETE FROM meta
      WHERE (
        key GLOB 'mainnet:0x*:*'
        OR key GLOB 'sepolia:0x*:*'
      ) AND key NOT GLOB ?
    `).run(`${exceptScope}:*`);

    for (const key of LEGACY_CONTRACT_META_KEYS) {
      db.prepare("DELETE FROM meta WHERE key = ?").run(key);
    }

    db.prepare("DELETE FROM epochs").run();
    db.prepare("DELETE FROM bets").run();
    db.prepare("DELETE FROM jackpots").run();
    db.prepare("DELETE FROM reward_claims").run();
    db.prepare("DELETE FROM protocol_fee_flushes").run();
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
    const row = db.prepare(`SELECT 1 AS present FROM ${table} WHERE scope <> ? LIMIT 1`).get(exceptScope);
    if (row?.present === 1) return true;
  }

  const metaRow = db.prepare(`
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

function reconcileContractStorageScope() {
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

reconcileContractStorageScope();
ensureGlobalStatsAggregate();
ensureLeaderboardReadModel();

export function getMetaJson<T>(key: string): T | null {
  const raw = getMetaValue(key);
  if (raw == null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    console.warn("[storage] Invalid JSON metadata value");
    return null;
  }
}

export function readMetaJsonStrict<T>(key: string):
  | { found: false }
  | { found: true; value: T } {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(scopeMetaKey(key));
  if (!row) return { found: false };
  if (typeof row.value !== "string") {
    throw new Error("stored metadata value is not text");
  }
  try {
    return { found: true, value: JSON.parse(row.value) as T };
  } catch {
    throw new Error("stored metadata JSON is invalid");
  }
}

export function getMetaJsonStrict<T>(key: string): T | null {
  const result = readMetaJsonStrict<T>(key);
  return result.found ? result.value : null;
}

export function setMetaJson(key: string, value: unknown) {
  const serialized = JSON.stringify(value);
  if (getMetaValue(key) === serialized) return;
  setMetaValue(key, serialized);
  if (key === "mining-hour:epochs") {
    bumpSeasonXpDataRevision();
  }
}

const KEEPER_DAILY_BUDGET_META_PREFIX = "keeper:daily-budget:v1";
const UTC_DAY_MS = 86_400_000;

type KeeperDailyBudgetReservation = {
  epoch: string;
  signingIntentHash: string;
  reservedMaxCostWei: string;
  reservedAt: number;
};

type KeeperDailyBudgetState = {
  version: 1;
  chainId: number;
  contractAddress: string;
  utcDay: number;
  reservedSignatureCount: number;
  reservedMaxCostWei: string;
  reservations: Record<string, KeeperDailyBudgetReservation>;
};

export type KeeperDailyBudgetReservationInput = {
  chainId: number;
  contractAddress: string;
  signerAddress: string;
  nonce: number;
  epoch: bigint;
  signingIntentHash: string;
  reservedMaxCostWei: bigint;
  nowMs?: number;
  policy: {
    maxSignatures: number;
    maxReservedCostWei: bigint;
  };
};

export type KeeperDailyBudgetReservationResult = {
  status: "reserved" | "already_reserved";
  utcDay: number;
  reservedSignatureCount: number;
  reservedMaxCostWei: bigint;
};

function keeperDailyBudgetError(message: string) {
  const error = new Error(`keeper daily budget ${message}`);
  error.name = "KeeperDailyBudgetError";
  return error;
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeKeeperBudgetAddress(value: string, label: string) {
  const normalized = value.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(normalized)) {
    throw keeperDailyBudgetError(`input invalid field=${label}`);
  }
  return normalized;
}

function parseCanonicalStoredBigInt(
  value: unknown,
  options: { positive: boolean },
) {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)$/.test(value)) return null;
  const parsed = BigInt(value);
  if (options.positive && parsed <= 0n) return null;
  return parsed;
}

function parseKeeperDailyBudgetState(
  raw: string,
  expected: { chainId: number; contractAddress: string; utcDay: number },
): KeeperDailyBudgetState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw keeperDailyBudgetError("state invalid; manual reconciliation required");
  }
  if (!isJsonRecord(parsed) || !isJsonRecord(parsed.reservations)) {
    throw keeperDailyBudgetError("state invalid; manual reconciliation required");
  }
  if (
    parsed.version !== 1 ||
    parsed.chainId !== expected.chainId ||
    parsed.contractAddress !== expected.contractAddress ||
    parsed.utcDay !== expected.utcDay ||
    !Number.isSafeInteger(parsed.reservedSignatureCount) ||
    Number(parsed.reservedSignatureCount) < 0
  ) {
    throw keeperDailyBudgetError("state invalid; manual reconciliation required");
  }

  const storedTotal = parseCanonicalStoredBigInt(parsed.reservedMaxCostWei, {
    positive: false,
  });
  if (storedTotal === null) {
    throw keeperDailyBudgetError("state invalid; manual reconciliation required");
  }

  const reservations: Record<string, KeeperDailyBudgetReservation> = {};
  let computedTotal = 0n;
  for (const [reservationKey, rawReservation] of Object.entries(parsed.reservations)) {
    const keyMatch = /^(0x[0-9a-f]{40}):(0|[1-9]\d*)$/.exec(reservationKey);
    if (!keyMatch || !isJsonRecord(rawReservation)) {
      throw keeperDailyBudgetError("state invalid; manual reconciliation required");
    }
    const nonce = Number(keyMatch[2]);
    const cost = parseCanonicalStoredBigInt(rawReservation.reservedMaxCostWei, {
      positive: true,
    });
    if (
      !Number.isSafeInteger(nonce) ||
      nonce < 0 ||
      typeof rawReservation.epoch !== "string" ||
      !/^(?:0|[1-9]\d*)$/.test(rawReservation.epoch) ||
      typeof rawReservation.signingIntentHash !== "string" ||
      !/^0x[0-9a-f]{64}$/.test(rawReservation.signingIntentHash) ||
      cost === null ||
      !Number.isSafeInteger(rawReservation.reservedAt) ||
      Number(rawReservation.reservedAt) < 0 ||
      Math.floor(Number(rawReservation.reservedAt) / UTC_DAY_MS) !== expected.utcDay
    ) {
      throw keeperDailyBudgetError("state invalid; manual reconciliation required");
    }
    reservations[reservationKey] = {
      epoch: rawReservation.epoch,
      signingIntentHash: rawReservation.signingIntentHash,
      reservedMaxCostWei: cost.toString(),
      reservedAt: Number(rawReservation.reservedAt),
    };
    computedTotal += cost;
  }

  const reservationCount = Object.keys(reservations).length;
  if (
    reservationCount !== Number(parsed.reservedSignatureCount) ||
    computedTotal !== storedTotal
  ) {
    throw keeperDailyBudgetError("state invalid; manual reconciliation required");
  }

  return {
    version: 1,
    chainId: expected.chainId,
    contractAddress: expected.contractAddress,
    utcDay: expected.utcDay,
    reservedSignatureCount: reservationCount,
    reservedMaxCostWei: storedTotal.toString(),
    reservations,
  };
}

/**
 * Atomically reserves one keeper signing intent in the current contract scope.
 * Reservations are never released within their UTC window: a signed,
 * broadcast-unknown, reverted, or confirmed transaction all consumed keeper
 * authority and retain their maximum possible cost conservatively.
 */
export function reserveKeeperDailyBudget(
  input: KeeperDailyBudgetReservationInput,
): KeeperDailyBudgetReservationResult {
  const contractAddress = normalizeKeeperBudgetAddress(
    input.contractAddress,
    "contractAddress",
  );
  const signerAddress = normalizeKeeperBudgetAddress(
    input.signerAddress,
    "signerAddress",
  );
  const nowMs = input.nowMs ?? Date.now();
  if (
    !Number.isSafeInteger(input.chainId) ||
    input.chainId <= 0 ||
    !Number.isSafeInteger(input.nonce) ||
    input.nonce < 0 ||
    input.epoch < 0n ||
    typeof input.signingIntentHash !== "string" ||
    !/^0x[0-9a-f]{64}$/.test(input.signingIntentHash) ||
    input.reservedMaxCostWei <= 0n ||
    !Number.isSafeInteger(nowMs) ||
    nowMs < 0 ||
    !Number.isSafeInteger(input.policy.maxSignatures) ||
    input.policy.maxSignatures <= 0 ||
    input.policy.maxReservedCostWei <= 0n ||
    input.reservedMaxCostWei > input.policy.maxReservedCostWei
  ) {
    throw keeperDailyBudgetError("input invalid");
  }

  const utcDay = Math.floor(nowMs / UTC_DAY_MS);
  const metaKey = [
    KEEPER_DAILY_BUDGET_META_PREFIX,
    input.chainId,
    contractAddress,
    utcDay,
  ].join(":");
  const reservationKey = `${signerAddress}:${input.nonce}`;
  const expectedState = { chainId: input.chainId, contractAddress, utcDay };

  return runInTransaction(() => {
    const rawState = getMetaValue(metaKey);
    const state = rawState === null
      ? {
          version: 1 as const,
          ...expectedState,
          reservedSignatureCount: 0,
          reservedMaxCostWei: "0",
          reservations: {},
        }
      : parseKeeperDailyBudgetState(rawState, expectedState);
    const storedCost = BigInt(state.reservedMaxCostWei);
    if (
      state.reservedSignatureCount > input.policy.maxSignatures ||
      storedCost > input.policy.maxReservedCostWei
    ) {
      throw keeperDailyBudgetError("stored usage exceeds active policy");
    }

    const existing = state.reservations[reservationKey];
    if (existing) {
      if (
        existing.epoch !== input.epoch.toString() ||
        existing.signingIntentHash !== input.signingIntentHash ||
        existing.reservedMaxCostWei !== input.reservedMaxCostWei.toString()
      ) {
        throw keeperDailyBudgetError("reservation conflict");
      }
      return {
        status: "already_reserved",
        utcDay,
        reservedSignatureCount: state.reservedSignatureCount,
        reservedMaxCostWei: storedCost,
      };
    }

    const nextSignatureCount = state.reservedSignatureCount + 1;
    if (nextSignatureCount > input.policy.maxSignatures) {
      throw keeperDailyBudgetError("signature count exhausted");
    }
    const nextReservedCost = storedCost + input.reservedMaxCostWei;
    if (nextReservedCost > input.policy.maxReservedCostWei) {
      throw keeperDailyBudgetError("reserved cost exhausted");
    }

    const nextState: KeeperDailyBudgetState = {
      ...state,
      reservedSignatureCount: nextSignatureCount,
      reservedMaxCostWei: nextReservedCost.toString(),
      reservations: {
        ...state.reservations,
        [reservationKey]: {
          epoch: input.epoch.toString(),
          signingIntentHash: input.signingIntentHash,
          reservedMaxCostWei: input.reservedMaxCostWei.toString(),
          reservedAt: nowMs,
        },
      },
    };
    setMetaValue(metaKey, JSON.stringify(nextState));
    return {
      status: "reserved",
      utcDay,
      reservedSignatureCount: nextSignatureCount,
      reservedMaxCostWei: nextReservedCost,
    };
  }, "keeper_daily_budget_reserve");
}

export function deleteMetaJson(key: string) {
  runWrite(() => {
    db.prepare("DELETE FROM meta WHERE key = ?").run(scopeMetaKey(key));
  }, "delete_meta_json");
}

function getMetaJsonMap<T extends JsonMap>(key: string): T {
  const value = getMetaJson<T>(key);
  return value && typeof value === "object" ? value : ({} as T);
}

function patchMetaJsonMap(key: string, patch: JsonMap) {
  const current = getMetaJsonMap<JsonMap>(key);
  setMetaJson(key, {
    ...current,
    ...patch,
  });
}

export function getMetaNumber(key: string) {
  const raw = getMetaValue(key);
  if (raw == null) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function getMetaBigInt(key: string) {
  const raw = getMetaValue(key);
  if (raw == null) return null;
  try {
    return BigInt(raw);
  } catch {
    return null;
  }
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

export function setMetaBigInt(key: string, value: bigint) {
  if (key === "lastIndexedBlock") {
    runInTransaction(() => {
      if (setLastIndexedBlockInTransaction(value)) {
        bumpPublicReadModelRevision();
      }
    }, "set_indexed_block");
    return;
  }
  setMetaValue(key, value.toString());
}

export function getCurrentStorageScope() {
  return CURRENT_STORAGE_SCOPE;
}

function didStatementChangeRow(result: unknown) {
  const changes = (result as { changes?: number | bigint } | null)?.changes;
  return typeof changes === "bigint" ? changes > 0n : Number(changes ?? 0) > 0;
}

export function acquireIndexerLease(ownerToken: string, ttlMs: number) {
  const owner = validateIndexerLeaseOwnerToken(ownerToken);
  const ttl = validateIndexerLeaseTtlMs(ttlMs);
  return runInTransaction(() => {
    const now = Date.now();
    const result = db.prepare(`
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
    `).run(
      CURRENT_STORAGE_SCOPE,
      owner,
      now,
      now,
      now + ttl,
      now,
    );
    return didStatementChangeRow(result);
  }, "indexer_lease_acquire");
}

export function heartbeatIndexerLease(ownerToken: string, ttlMs: number) {
  const owner = validateIndexerLeaseOwnerToken(ownerToken);
  const ttl = validateIndexerLeaseTtlMs(ttlMs);
  return runInTransaction(() => {
    const now = Date.now();
    const result = db.prepare(`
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
    const result = db.prepare(`
      DELETE FROM ${SCOPED_INDEXER_LEASES_TABLE}
      WHERE scope = ? AND owner_token = ?
    `).run(CURRENT_STORAGE_SCOPE, owner);
    return didStatementChangeRow(result);
  }, "indexer_lease_release");
}

export function hasActiveIndexerLease(nowMs = Date.now()) {
  const row = db.prepare(`
    SELECT 1 AS held
    FROM ${SCOPED_INDEXER_LEASES_TABLE}
    WHERE scope = ?
      AND expires_at > ?
  `).get(CURRENT_STORAGE_SCOPE, nowMs);
  return row?.held === 1;
}

function assertIndexerLeaseOwner(ownerToken: string) {
  const owner = validateIndexerLeaseOwnerToken(ownerToken);
  const row = db.prepare(`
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
  const row = db.prepare(`
    SELECT block_hash
    FROM ${SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE}
    WHERE scope = ? AND block_number = ?
  `).get(CURRENT_STORAGE_SCOPE, blockNumber);
  return typeof row?.block_hash === "string" ? row.block_hash : null;
}

const MAX_RETAINED_INDEXER_BLOCK_CHECKPOINTS = 2_048;

export function getIndexerBlockCheckpoints(limit = MAX_RETAINED_INDEXER_BLOCK_CHECKPOINTS): IndexerBlockCheckpoint[] {
  const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 10_000));
  const rows = db.prepare(`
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
    deferLeaderboardRebuildDepth += 1;
    deferRevisionBumpDepth += 1;
    let actionSucceeded = false;
    let result: T;
    try {
      result = action();
      actionSucceeded = true;
    } finally {
      deferLeaderboardRebuildDepth -= 1;
      deferRevisionBumpDepth -= 1;
      if (!actionSucceeded && deferLeaderboardRebuildDepth === 0) {
        deferredLeaderboardRebuildNeeded = false;
      }
      if (!actionSucceeded && deferRevisionBumpDepth === 0) {
        deferredPublicRevisionBumpNeeded = false;
        deferredSeasonXpRevisionBumpNeeded = false;
      }
    }
    if (deferLeaderboardRebuildDepth === 0 && deferredLeaderboardRebuildNeeded) {
      deferredLeaderboardRebuildNeeded = false;
      rebuildLeaderboardReadModelInTransaction();
    }
    if (deferRevisionBumpDepth === 0) {
      if (deferredSeasonXpRevisionBumpNeeded) {
        deferredSeasonXpRevisionBumpNeeded = false;
        commitSeasonXpDataRevisionBumpNow();
      }
      if (deferredPublicRevisionBumpNeeded) {
        deferredPublicRevisionBumpNeeded = false;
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

    deferLeaderboardRebuildDepth += 1;
    deferRevisionBumpDepth += 1;
    let actionSucceeded = false;
    try {
      action();
      actionSucceeded = true;
    } finally {
      deferLeaderboardRebuildDepth -= 1;
      deferRevisionBumpDepth -= 1;
      if (!actionSucceeded && deferLeaderboardRebuildDepth === 0) {
        deferredLeaderboardRebuildNeeded = false;
      }
      if (!actionSucceeded && deferRevisionBumpDepth === 0) {
        deferredPublicRevisionBumpNeeded = false;
        deferredSeasonXpRevisionBumpNeeded = false;
      }
    }
    if (deferLeaderboardRebuildDepth === 0 && deferredLeaderboardRebuildNeeded) {
      deferredLeaderboardRebuildNeeded = false;
      rebuildLeaderboardReadModelInTransaction();
    }
    db.prepare(`
      INSERT INTO ${SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE}(
        scope, block_number, block_hash
      ) VALUES(?, ?, ?)
      ON CONFLICT(scope, block_number) DO UPDATE SET
        block_hash = excluded.block_hash
    `).run(CURRENT_STORAGE_SCOPE, blockNumber, blockHash);
    db.prepare(`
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
    if (deferRevisionBumpDepth === 0) {
      if (deferredSeasonXpRevisionBumpNeeded) {
        deferredSeasonXpRevisionBumpNeeded = false;
        commitSeasonXpDataRevisionBumpNow();
      }
      if (deferredPublicRevisionBumpNeeded || cursorChanged) {
        deferredPublicRevisionBumpNeeded = false;
        commitPublicReadModelRevisionBumpNow();
      }
    } else if (cursorChanged) {
      deferredPublicRevisionBumpNeeded = true;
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
    db.prepare("DELETE FROM meta WHERE key = ?").run(scopeMetaKey(key));
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    db.prepare("DELETE FROM meta WHERE key = ?").run(scopeMetaKey(key));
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

    db.prepare(`
      DELETE FROM ${SCOPED_EPOCHS_TABLE}
      WHERE scope = ? AND (resolved_block IS NULL OR resolved_block > ?)
    `)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    db.prepare(`DELETE FROM ${SCOPED_BETS_TABLE} WHERE scope = ? AND block_number > ?`)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    db.prepare(`DELETE FROM ${SCOPED_JACKPOTS_TABLE} WHERE scope = ? AND block_number > ?`)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    db.prepare(`DELETE FROM ${SCOPED_REWARD_CLAIMS_TABLE} WHERE scope = ? AND block_number > ?`)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    db.prepare(`DELETE FROM ${SCOPED_USER_ACTIVITY_TABLE} WHERE scope = ? AND block_number > ?`)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    db.prepare(`DELETE FROM ${SCOPED_PROTOCOL_FEE_FLUSHES_TABLE} WHERE scope = ? AND block_number > ?`)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    db.prepare(`DELETE FROM ${SCOPED_INDEXER_EVENTS_TABLE} WHERE scope = ? AND block_number > ?`)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    db.prepare(`
      DELETE FROM ${SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE}
      WHERE scope = ? AND block_number > ?
    `).run(CURRENT_STORAGE_SCOPE, blockNumber);
    if (normalizedRetainedHash === null) {
      db.prepare(`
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

    const deletedOrders = db.prepare(`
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
      db.prepare(`
        DELETE FROM ${SCOPED_BETS_TABLE}
        WHERE scope = ? AND user = ? AND tx_hash = ? AND id GLOB ?
      `).run(CURRENT_STORAGE_SCOPE, orderUser, orderTxHash, suffixPattern);
      db.prepare(`
        DELETE FROM ${SCOPED_USER_ACTIVITY_TABLE}
        WHERE scope = ? AND user = ? AND activity_type = 'bet' AND event_id GLOB ?
      `).run(CURRENT_STORAGE_SCOPE, orderUser, suffixPattern);
    }
    db.prepare(`DELETE FROM ${SCOPED_STANDING_ORDERS_TABLE} WHERE scope = ? AND block_number > ?`)
      .run(CURRENT_STORAGE_SCOPE, blockNumber);
    db.prepare(`
      UPDATE ${SCOPED_STANDING_ORDERS_TABLE}
      SET cancelled_from_epoch = NULL, cancelled_block_number = NULL
      WHERE scope = ? AND cancelled_block_number > ?
    `).run(CURRENT_STORAGE_SCOPE, blockNumber);

    const affectedSettledOrders = db.prepare(`
      SELECT id
      FROM ${SCOPED_STANDING_ORDERS_TABLE}
      WHERE scope = ? AND settled_block_number > ?
    `).all(CURRENT_STORAGE_SCOPE, blockNumber) as Array<Record<string, unknown>>;
    if (affectedSettledOrders.length > 0) {
      const affectedIdSet = new Set(
        affectedSettledOrders
          .map((row) => String(row.id ?? ""))
          .filter((id) => id.length > 0),
      );
      const survivingOrders = db.prepare(`
        SELECT id, user, start_epoch, end_epoch, block_number, log_index
        FROM ${SCOPED_STANDING_ORDERS_TABLE}
        WHERE scope = ?
        ORDER BY block_number DESC, log_index DESC
      `).all(CURRENT_STORAGE_SCOPE) as Array<Record<string, unknown>>;

      const settledEventRows = db.prepare(`
        SELECT block_number, payload_json
        FROM ${SCOPED_INDEXER_EVENTS_TABLE}
        WHERE scope = ? AND category = 'standing_order'
        ORDER BY block_number ASC, id ASC
      `).all(CURRENT_STORAGE_SCOPE) as Array<Record<string, unknown>>;

      const bestSettleByOrderId = new Map<string, { toEpoch: number; blockNumber: number }>();
      for (const row of settledEventRows) {
        let payload: JsonMap | null = null;
        try {
          const parsed = JSON.parse(String(row.payload_json ?? "{}")) as JsonMap;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            payload = parsed;
          }
        } catch {
          payload = null;
        }
        if (!payload || payload.kind !== "settled") continue;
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
        if (!targetId || !affectedIdSet.has(targetId)) continue;

        const prev = bestSettleByOrderId.get(targetId);
        if (
          !prev ||
          toEpoch > prev.toEpoch ||
          (toEpoch === prev.toEpoch && evBlock > prev.blockNumber)
        ) {
          bestSettleByOrderId.set(targetId, { toEpoch, blockNumber: evBlock });
        }
      }

      const updateAffectedSettleStmt = db.prepare(`
        UPDATE ${SCOPED_STANDING_ORDERS_TABLE}
        SET settled_through_epoch = ?, settled_block_number = ?
        WHERE scope = ? AND id = ?
      `);
      for (const id of affectedIdSet) {
        const best = bestSettleByOrderId.get(id);
        updateAffectedSettleStmt.run(
          best ? best.toEpoch : null,
          best ? best.blockNumber : null,
          CURRENT_STORAGE_SCOPE,
          id,
        );
      }
    }

    const maxResolvedEpochRow = db.prepare(`
      SELECT MAX(epoch) AS max_epoch
      FROM ${SCOPED_EPOCHS_TABLE}
      WHERE scope = ?
    `).get(CURRENT_STORAGE_SCOPE) as { max_epoch?: unknown } | undefined;
    const maxManualBetEpochRow = db.prepare(`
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
    const derivedEpochBound = Math.max(
      maxResolvedEpoch > 0 ? maxResolvedEpoch + 1 : 0,
      maxManualBetEpoch,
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

    syncStandingOrderBetsInTransaction({ deferModelSync: true });
    resetLeaderboardEpochIndexCache();
    rebuildGlobalStatsAggregateInTransaction();
    rebuildLeaderboardReadModelInTransaction();
    setLastIndexedBlockInTransaction(BigInt(blockNumber));
    db.prepare("DELETE FROM meta WHERE key = ?")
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

export function getEpochMap() {
  const rows = db.prepare(`
    SELECT epoch, winning_tile, total_pool, reward_pool, fee, jackpot_bonus,
           near_miss_pool, near_miss_total_stake, is_daily_jackpot, is_weekly_jackpot, resolved_block
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ?
    ORDER BY epoch ASC
  `).all(CURRENT_STORAGE_SCOPE);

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

export function getRecentEpochs(limit = 50): Record<string, EpochStorageRow> {
  const safeLimit = normalizePageLimit(limit, 50, 500);
  const rows = db.prepare(`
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
    const placeholders = slice.map(() => "?").join(", ");
    const rows = db.prepare(`
      SELECT epoch, winning_tile, total_pool, reward_pool, fee, jackpot_bonus,
             near_miss_pool, near_miss_total_stake, is_daily_jackpot, is_weekly_jackpot, resolved_block
      FROM ${SCOPED_EPOCHS_TABLE}
      WHERE scope = ? AND epoch IN (${placeholders})
      ORDER BY epoch ASC
    `).all(CURRENT_STORAGE_SCOPE, ...slice) as Array<Record<string, unknown>>;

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

  const existingStatement = db.prepare(`
    SELECT 1 AS present
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ? AND epoch = ?
  `);
  const statement = db.prepare(`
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

export function normalizeIndexerLogIndex(value: unknown) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
  }
  if (typeof value === "bigint") {
    return value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER) ? value.toString() : null;
  }
  if (typeof value === "string") {
    const parsed = parseSafeNonNegativeIntegerString(value);
    return parsed === null ? null : String(parsed);
  }
  return null;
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
      ? db.prepare(`
          SELECT id, epoch, tile_ids_json, amounts_json, total_amount, total_amount_num, tx_hash, block_number
          FROM ${SCOPED_BETS_TABLE}
          WHERE scope = ? AND user = ?
          ORDER BY epoch DESC, block_number DESC, id DESC
          LIMIT ?
        `).all(CURRENT_STORAGE_SCOPE, normalized, limit)
      : db.prepare(`
          SELECT id, epoch, tile_ids_json, amounts_json, total_amount, total_amount_num, tx_hash, block_number
          FROM ${SCOPED_BETS_TABLE}
          WHERE scope = ? AND user = ?
          ORDER BY epoch DESC, block_number DESC, id DESC
        `).all(CURRENT_STORAGE_SCOPE, normalized)
  ) as Array<Record<string, unknown>>;

  return mapBetRows(rows);
}

export function getUserParticipatingEpochs(user: string, limit?: number) {
  const normalized = normalizeWallet(user);
  const rows = (
    limit
      ? db.prepare(`
          SELECT DISTINCT epoch
          FROM ${SCOPED_BETS_TABLE}
          WHERE scope = ? AND user = ?
          ORDER BY epoch DESC
          LIMIT ?
        `).all(CURRENT_STORAGE_SCOPE, normalized, limit)
      : db.prepare(`
          SELECT DISTINCT epoch
          FROM ${SCOPED_BETS_TABLE}
          WHERE scope = ? AND user = ?
          ORDER BY epoch DESC
        `).all(CURRENT_STORAGE_SCOPE, normalized)
  ) as Array<Record<string, unknown>>;

  return rows
    .map((row) => parseSafePositiveIntegerString(String(row.epoch ?? "")))
    .filter((epoch): epoch is number => epoch !== null);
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
      ? db.prepare(`
          SELECT DISTINCT epoch
          FROM ${SCOPED_BETS_TABLE}
          WHERE scope = ? AND user = ? AND epoch < ?
          ORDER BY epoch DESC
          LIMIT ?
        `).all(CURRENT_STORAGE_SCOPE, normalized, beforeEpoch, limit + 1)
      : db.prepare(`
          SELECT DISTINCT epoch
          FROM ${SCOPED_BETS_TABLE}
          WHERE scope = ? AND user = ?
          ORDER BY epoch DESC
          LIMIT ?
        `).all(CURRENT_STORAGE_SCOPE, normalized, limit + 1)
  ) as Array<Record<string, unknown>>;

  const epochs = rows
    .slice(0, limit)
    .map((row) => parseSafePositiveIntegerString(String(row.epoch ?? "")))
    .filter((epoch): epoch is number => epoch !== null);
  const hasMore = rows.length > limit;

  return {
    epochs,
    hasMore,
    nextCursor: hasMore && epochs.length > 0 ? epochs[epochs.length - 1] : null,
  };
}

export function getAllBetRows() {
  const rows = db.prepare(`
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

export function getGlobalStatsAggregate() {
  return readGlobalStatsAggregate();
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
    const placeholders = slice.map(() => "?").join(", ");
    const rows = db.prepare(`
      SELECT user, epoch, tile_ids_json, amounts_json, total_amount, total_amount_num, tx_hash, block_number
      FROM ${SCOPED_BETS_TABLE}
      WHERE scope = ? AND epoch IN (${placeholders})
      ORDER BY epoch DESC, block_number DESC, id DESC
    `).all(CURRENT_STORAGE_SCOPE, ...slice) as Array<Record<string, unknown>>;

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
  const rows = db.prepare(`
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

  const rows = db.prepare(`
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

  const rows = db.prepare(`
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

  const rows = db.prepare(`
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
  const statement = db.prepare(`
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
    ? db.prepare(`
        SELECT event_id, user, activity_type, epoch, amount, amount_num, tx_hash, block_number
        FROM ${SCOPED_USER_ACTIVITY_TABLE}
        WHERE scope = ? AND user = ?
          AND (block_number < ? OR (block_number = ? AND event_id < ?))
        ORDER BY block_number DESC, event_id DESC
        LIMIT ?
      `).all(CURRENT_STORAGE_SCOPE, normalizedUser, cursor.blockNumber, cursor.blockNumber, cursor.eventId, limit + 1)
    : db.prepare(`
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
  const migrateLegacyStatement = db.prepare(`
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
  const statement = db.prepare(`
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
    WHERE excluded.block_number >= ${SCOPED_BETS_TABLE}.block_number
  `);
  const previousAmountStatement = db.prepare(`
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
      ? db.prepare(`
          SELECT id, epoch, kind, amount, amount_num, tx_hash, block_number, log_index, block_hash, finalized_at_block
          FROM ${SCOPED_JACKPOTS_TABLE}
          WHERE scope = ?
          ORDER BY block_number DESC, id DESC
          LIMIT ?
        `).all(CURRENT_STORAGE_SCOPE, limit)
      : db.prepare(`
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
  const rows = db.prepare(`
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
  const migrateLegacyStatement = db.prepare(`
    UPDATE ${SCOPED_JACKPOTS_TABLE}
    SET id = ?
    WHERE scope = ? AND id = ? AND epoch = ? AND kind = ?
      AND NOT EXISTS (
        SELECT 1 FROM ${SCOPED_JACKPOTS_TABLE} AS canonical
        WHERE canonical.scope = ? AND canonical.id = ?
      )
  `);
  const statement = db.prepare(`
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
  const statement = db.prepare(`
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
  const rows = db.prepare(`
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
  const rows = db.prepare(`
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
  const statement = db.prepare(`
    INSERT INTO ${SCOPED_PROTOCOL_FEE_FLUSHES_TABLE}(scope, id, owner_amount, burn_amount, tx_hash, block_number)
    VALUES(?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope, id) DO UPDATE SET
      owner_amount = excluded.owner_amount,
      burn_amount = excluded.burn_amount,
      tx_hash = excluded.tx_hash,
      block_number = excluded.block_number
    WHERE excluded.block_number >= ${SCOPED_PROTOCOL_FEE_FLUSHES_TABLE}.block_number
  `);
  const previousBurnStatement = db.prepare(`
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

function getIndexerEventMap(category: IndexerEventCategory, limitToLast?: number) {
  const limit = normalizeOptionalIndexerEventLimit(limitToLast);
  const rows = (limit === null
    ? db.prepare(`
        SELECT id, payload_json
        FROM ${SCOPED_INDEXER_EVENTS_TABLE}
        WHERE scope = ? AND category = ?
        ORDER BY block_number ASC, id ASC
      `).all(CURRENT_STORAGE_SCOPE, category)
    : db.prepare(`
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

function upsertIndexerEvents(category: IndexerEventCategory, records: JsonMap) {
  const statement = db.prepare(`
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

export function getChatMessages(limit = MAX_CHAT_MESSAGES): ChatMessageRow[] {
  const safeLimit = normalizePageLimit(limit, MAX_CHAT_MESSAGES, MAX_CHAT_MESSAGES);
  const rows = db.prepare(`
    SELECT id, sender, sender_name, sender_avatar, text, timestamp
    FROM chat_messages
    ORDER BY timestamp DESC, id DESC
    LIMIT ?
  `).all(safeLimit) as Array<Record<string, unknown>>;

  return rows
    .reverse()
    .map((row) => ({
      id: String(row.id ?? ""),
      sender: String(row.sender ?? ""),
      senderName: row.sender_name == null ? null : String(row.sender_name),
      senderAvatar: row.sender_avatar == null ? null : String(row.sender_avatar),
      text: String(row.text ?? ""),
      timestamp: Number(row.timestamp ?? 0),
    }));
}

export function insertChatMessage(message: Omit<ChatMessageRow, "id">): ChatMessageRow {
  const insert = db.prepare(`
    INSERT INTO chat_messages(sender, sender_name, sender_avatar, text, timestamp)
    VALUES(?, ?, ?, ?, ?)
  `);
  const trim = db.prepare(`
    DELETE FROM chat_messages
    WHERE id NOT IN (
      SELECT id
      FROM chat_messages
      ORDER BY timestamp DESC, id DESC
      LIMIT ?
    )
  `);

  const sender = normalizeWallet(message.sender);
  let id = "";

  runInTransaction(() => {
    const result = insert.run(
      sender,
      message.senderName,
      message.senderAvatar,
      message.text,
      message.timestamp,
    ) as { lastInsertRowid: number | bigint };
    id = String(result.lastInsertRowid);
    trim.run(MAX_CHAT_MESSAGES);
  }, "chat_messages");

  return {
    id,
    sender,
    senderName: message.senderName,
    senderAvatar: message.senderAvatar,
    text: message.text,
    timestamp: message.timestamp,
  };
}

export function getChatProfile(wallet: string) {
  const row = db.prepare(`
    SELECT name, avatar, custom_avatar, updated_at
    FROM chat_profiles
    WHERE wallet = ?
  `).get(normalizeWallet(wallet));
  if (!row) return null;
  return {
    name: row.name == null ? null : String(row.name),
    avatar: row.avatar == null ? null : String(row.avatar),
    customAvatar: row.custom_avatar == null ? null : String(row.custom_avatar),
    updatedAt: Number(row.updated_at ?? 0),
  } satisfies ChatProfileRow;
}

export function getChatProfiles(wallets?: string[]) {
  const map: Record<string, ChatProfileRow> = {};
  if (wallets && wallets.length === 0) return map;

  if (wallets && wallets.length > 0) {
    const normalized = [...new Set(wallets.map(normalizeWallet).filter(Boolean))];
    if (normalized.length === 0) return map;
    const placeholders = normalized.map(() => "?").join(", ");
    const rows = db.prepare(`
      SELECT wallet, name, avatar, custom_avatar, updated_at
      FROM chat_profiles
      WHERE wallet IN (${placeholders})
    `).all(...normalized) as Array<Record<string, unknown>>;

    for (const row of rows) {
      const wallet = String(row.wallet ?? "");
      if (!wallet) continue;
      map[wallet] = {
        name: row.name == null ? null : String(row.name),
        avatar: row.avatar == null ? null : String(row.avatar),
        customAvatar: row.custom_avatar == null ? null : String(row.custom_avatar),
        updatedAt: Number(row.updated_at ?? 0),
      };
    }
    return map;
  }

  const rows = db.prepare(`
    SELECT wallet, name, avatar, custom_avatar, updated_at
    FROM chat_profiles
  `).all() as Array<Record<string, unknown>>;

  for (const row of rows) {
    const wallet = String(row.wallet ?? "");
    if (!wallet) continue;
    map[wallet] = {
      name: row.name == null ? null : String(row.name),
      avatar: row.avatar == null ? null : String(row.avatar),
      customAvatar: row.custom_avatar == null ? null : String(row.custom_avatar),
      updatedAt: Number(row.updated_at ?? 0),
    };
  }
  return map;
}

export function upsertChatProfile(wallet: string, profile: ChatProfileRow) {
  runInTransaction(() => {
    const result = db.prepare(`
      INSERT INTO chat_profiles(wallet, name, avatar, custom_avatar, updated_at)
      VALUES(?, ?, ?, ?, ?)
      ON CONFLICT(wallet) DO UPDATE SET
        name = excluded.name,
        avatar = excluded.avatar,
        custom_avatar = excluded.custom_avatar,
        updated_at = excluded.updated_at
    `).run(
      normalizeWallet(wallet),
      profile.name,
      profile.avatar,
      profile.customAvatar,
      profile.updatedAt,
    );
    if (didStatementChangeRow(result)) bumpPublicReadModelRevision();
  }, "chat_profile");
}

export function acquireExpiringLock(name: string, epoch: string, ttlMs: number) {
  const now = Date.now();
  const expiresAt = now + ttlMs;

  return runInTransaction(() => {
    db.prepare("DELETE FROM ephemeral_locks WHERE expires_at <= ?").run(now);

    const current = db.prepare(`
      SELECT epoch, expires_at
      FROM ephemeral_locks
      WHERE name = ?
    `).get(name);

    if (
      current &&
      String(current.epoch ?? "") === epoch &&
      Number(current.expires_at ?? 0) > now
    ) {
      return false;
    }

    db.prepare(`
      INSERT INTO ephemeral_locks(name, epoch, acquired_at, expires_at)
      VALUES(?, ?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET
        epoch = excluded.epoch,
        acquired_at = excluded.acquired_at,
        expires_at = excluded.expires_at
    `).run(name, epoch, now, expiresAt);

    return true;
  }, "ephemeral_lock");
}

export function releaseExpiringLock(name: string, epoch?: string) {
  return runInTransaction(() => {
    const result = epoch !== undefined
      ? db.prepare("DELETE FROM ephemeral_locks WHERE name = ? AND epoch = ?").run(name, epoch)
      : db.prepare("DELETE FROM ephemeral_locks WHERE name = ?").run(name);
    return didStatementChangeRow(result);
  }, "ephemeral_lock_release");
}

function assertAdminSessionStorageTimestamp(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer`);
  }
}

function adminSessionStorageChangedOneRow(result: unknown) {
  if (!result || typeof result !== "object" || !("changes" in result)) {
    throw new Error("admin session storage returned an invalid mutation result");
  }
  const changes = result.changes;
  if (changes !== 0 && changes !== 0n && changes !== 1 && changes !== 1n) {
    throw new Error("admin session storage changed an unexpected number of rows");
  }
  return changes === 1 || changes === 1n;
}

export function createLocalAdminSessionRecord(
  sessionKey: string,
  recordValue: string,
  expiresAt: number,
  now: number,
) {
  assertAdminSessionStorageTimestamp(expiresAt, "admin session expiry");
  assertAdminSessionStorageTimestamp(now, "admin session clock");
  if (expiresAt <= now) throw new Error("admin session expiry must be in the future");

  return runInTransaction(() => {
    db.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").run(now);
    const result = db.prepare(`
      INSERT INTO admin_sessions(scope, session_key, record_value, expires_at)
      VALUES(?, ?, ?, ?)
      ON CONFLICT(scope, session_key) DO NOTHING
    `).run(CURRENT_STORAGE_SCOPE, sessionKey, recordValue, expiresAt);
    return adminSessionStorageChangedOneRow(result);
  }, "admin_session_create");
}

export function readLocalAdminSessionRecord(sessionKey: string, now: number) {
  assertAdminSessionStorageTimestamp(now, "admin session clock");
  const row = db.prepare(`
    SELECT record_value
    FROM admin_sessions
    WHERE scope = ? AND session_key = ? AND expires_at > ?
  `).get(CURRENT_STORAGE_SCOPE, sessionKey, now);
  return typeof row?.record_value === "string" ? row.record_value : null;
}

export function rotateLocalAdminSessionRecord(
  sessionKey: string,
  previousValue: string,
  nextValue: string,
  expiresAt: number,
  now: number,
) {
  assertAdminSessionStorageTimestamp(expiresAt, "admin session expiry");
  assertAdminSessionStorageTimestamp(now, "admin session clock");
  if (expiresAt <= now) return false;

  const result = db.prepare(`
    UPDATE admin_sessions
    SET record_value = ?, expires_at = ?
    WHERE scope = ?
      AND session_key = ?
      AND record_value = ?
      AND expires_at > ?
  `).run(
    nextValue,
    expiresAt,
    CURRENT_STORAGE_SCOPE,
    sessionKey,
    previousValue,
    now,
  );
  return adminSessionStorageChangedOneRow(result);
}

export function deleteLocalAdminSessionRecord(sessionKey: string) {
  db.prepare(`
    DELETE FROM admin_sessions
    WHERE scope = ? AND session_key = ?
  `).run(CURRENT_STORAGE_SCOPE, sessionKey);
}

let lastRateLimitPruneAt = 0;
const RATE_LIMIT_PRUNE_INTERVAL_MS = 30_000;

export function consumeRateLimit(bucket: string, key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const windowStartedAt = now - (now % windowMs);
  const resetAt = windowStartedAt + windowMs;

  return runInTransaction(() => {
    if (now - lastRateLimitPruneAt >= RATE_LIMIT_PRUNE_INTERVAL_MS) {
      db.prepare(`
        DELETE FROM rate_limits
        WHERE reset_at <= ?
      `).run(now);
      lastRateLimitPruneAt = now;
    }

    const current = db.prepare(`
      SELECT count, window_started_at, reset_at
      FROM rate_limits
      WHERE bucket = ? AND limiter_key = ?
    `).get(bucket, key);

    const count =
      !current ||
      Number(current.reset_at ?? 0) <= now ||
      Number(current.window_started_at ?? 0) !== windowStartedAt
        ? 0
        : Number(current.count ?? 0);
    const activeResetAt =
      !current ||
      Number(current.reset_at ?? 0) <= now ||
      Number(current.window_started_at ?? 0) !== windowStartedAt
        ? resetAt
        : Number(current.reset_at ?? resetAt);

    if (count >= limit) {
      return {
        allowed: false as const,
        retryAfter: Math.max(1, Math.ceil((activeResetAt - now) / 1000)),
      };
    }

    db.prepare(`
      INSERT INTO rate_limits(bucket, limiter_key, count, window_started_at, reset_at)
      VALUES(?, ?, ?, ?, ?)
      ON CONFLICT(bucket, limiter_key) DO UPDATE SET
        count = excluded.count,
        window_started_at = excluded.window_started_at,
        reset_at = excluded.reset_at
    `).run(bucket, key, count + 1, windowStartedAt, resetAt);

    return { allowed: true as const };
  }, "rate_limit");
}

export function readJsonPath<T>(path: string, limitToLast?: number): T | null {
  if (path === "gamedata/epochs") {
    return getEpochMap() as T;
  }

  if (path === "gamedata/jackpots") {
    return getJackpotsMap(limitToLast) as T;
  }

  if (path === "gamedata/_meta/currentEpoch") {
    return getMetaNumber("currentEpoch") as T | null;
  }

  if (path === "gamedata/_meta/lastIndexedBlock") {
    const value = getMetaBigInt("lastIndexedBlock");
    return (value == null ? null : value.toString()) as T | null;
  }

  if (path === "gamedata/_meta/repairCursorBlock") {
    const value = getMetaBigInt("repairCursorBlock");
    return (value == null ? null : value.toString()) as T | null;
  }

  if (path === "gamedata/chatProfiles") {
    return getChatProfiles() as T;
  }

  if (path.startsWith("gamedata/chatProfiles/")) {
    const wallet = path.slice("gamedata/chatProfiles/".length);
    return getChatProfile(wallet) as T | null;
  }

  if (path.startsWith("gamedata/bets/")) {
    const user = path.slice("gamedata/bets/".length);
    return getUserBetsMap(user, limitToLast) as T;
  }

  if (path === "gamedata/epochLifecycle") {
    return getMetaJsonMap<T & JsonMap>("gamedata:epochLifecycle") as T;
  }

  const indexerEventCategory = INDEXER_EVENT_PATHS[path];
  if (indexerEventCategory) {
    const legacy = getMetaJsonMap<JsonMap>(path.replace("/", ":"));
    return { ...legacy, ...getIndexerEventMap(indexerEventCategory, limitToLast) } as T;
  }

  return null;
}

export function patchJsonPath(path: string, data: JsonMap) {
  if (path === "gamedata/epochs") {
    upsertEpochMap(data as Record<string, EpochStorageRow>);
    return;
  }

  if (path === "gamedata/jackpots") {
    upsertJackpots(Object.values(data) as JackpotStorageRow[]);
    return;
  }

  if (path.startsWith("gamedata/bets/")) {
    const user = path.slice("gamedata/bets/".length);
    const rows = Object.values(data).map((row) => ({
      ...(row as Omit<BetStorageRow, "user">),
      user,
    })) as BetStorageRow[];
    upsertBets(rows);
    return;
  }

  if (path === "gamedata/epochLifecycle") {
    patchMetaJsonMap("gamedata:epochLifecycle", data);
    return;
  }

  const indexerEventCategory = INDEXER_EVENT_PATHS[path];
  if (indexerEventCategory) {
    upsertIndexerEvents(indexerEventCategory, data);
    return;
  }

  throw new Error(`Unsupported patch path: ${path}`);
}

export function putJsonPath(path: string, value: unknown) {
  if (path === "gamedata/_meta/currentEpoch") {
    setMetaNumber("currentEpoch", Number(value));
    return;
  }

  if (path === "gamedata/_meta/lastIndexedBlock") {
    runInTransaction(() => {
      if (setLastIndexedBlockInTransaction(BigInt(String(value ?? "0")))) {
        bumpPublicReadModelRevision();
      }
    }, "put_indexed_block");
    return;
  }

  if (path === "gamedata/_meta/repairCursorBlock") {
    setMetaBigInt("repairCursorBlock", BigInt(String(value ?? "0")));
    return;
  }

  throw new Error(`Unsupported put path: ${path}`);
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

  return runInTransaction(() => {
    ensureGlobalStatsAggregateReadyInTransaction();
    ensureLeaderboardReadModelReadyInTransaction();

    const epochClause = maxEpoch === undefined ? "" : " AND epoch <= ?";
    const epochParams = maxEpoch === undefined ? [CURRENT_STORAGE_SCOPE] : [CURRENT_STORAGE_SCOPE, maxEpoch];

    const betRowsToPrune = db.prepare(`
      SELECT total_amount, block_number
      FROM ${SCOPED_BETS_TABLE}
      WHERE scope = ?${epochClause}
    `).all(...epochParams) as Array<Record<string, unknown>>;

    const epochRowsToPrune = db.prepare(`
      SELECT resolved_block
      FROM ${SCOPED_EPOCHS_TABLE}
      WHERE scope = ?${epochClause}
    `).all(...epochParams) as Array<Record<string, unknown>>;

    let minRetainedBlock: number | null = null;
    if (maxEpoch !== undefined) {
      const retainedEpochBlockRow = db.prepare(`
        SELECT MIN(resolved_block) AS min_block
        FROM ${SCOPED_EPOCHS_TABLE}
        WHERE scope = ? AND epoch > ? AND resolved_block IS NOT NULL
      `).get(CURRENT_STORAGE_SCOPE, maxEpoch) as { min_block?: unknown } | undefined;
      const retainedBetBlockRow = db.prepare(`
        SELECT MIN(block_number) AS min_block
        FROM ${SCOPED_BETS_TABLE}
        WHERE scope = ? AND epoch > ?
      `).get(CURRENT_STORAGE_SCOPE, maxEpoch) as { min_block?: unknown } | undefined;
      const retainedStandingOrderBlockRow = db.prepare(`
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

    const feeRowsToPrune = (db.prepare(`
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

    const delBets = db.prepare(`DELETE FROM ${SCOPED_BETS_TABLE} WHERE scope = ?${epochClause}`).run(...epochParams);
    const delEpochs = db.prepare(`DELETE FROM ${SCOPED_EPOCHS_TABLE} WHERE scope = ?${epochClause}`).run(...epochParams);
    const delJackpots = db.prepare(`DELETE FROM ${SCOPED_JACKPOTS_TABLE} WHERE scope = ?${epochClause}`).run(...epochParams);
    const delClaims = db.prepare(`DELETE FROM ${SCOPED_REWARD_CLAIMS_TABLE} WHERE scope = ?${epochClause}`).run(...epochParams);

    const delActivity = maxEpoch === undefined
      ? db.prepare(`DELETE FROM ${SCOPED_USER_ACTIVITY_TABLE} WHERE scope = ?`).run(CURRENT_STORAGE_SCOPE)
      : minRetainedBlock !== null
        ? db.prepare(`
            DELETE FROM ${SCOPED_USER_ACTIVITY_TABLE}
            WHERE scope = ? AND ((epoch IS NOT NULL AND epoch <= ?) OR (epoch IS NULL AND block_number < ?))
          `).run(CURRENT_STORAGE_SCOPE, maxEpoch, minRetainedBlock)
        : db.prepare(`DELETE FROM ${SCOPED_USER_ACTIVITY_TABLE} WHERE scope = ?`).run(CURRENT_STORAGE_SCOPE);

    const delFlushes = db.prepare(`DELETE FROM ${SCOPED_PROTOCOL_FEE_FLUSHES_TABLE} ${feeFlushesWhere}`).run(...feeFlushesParams);

    const delIndexerEvents =
      maxEpoch === undefined
        ? db.prepare(`DELETE FROM ${SCOPED_INDEXER_EVENTS_TABLE} WHERE scope = ?`).run(CURRENT_STORAGE_SCOPE)
        : minRetainedBlock !== null
          ? db.prepare(`DELETE FROM ${SCOPED_INDEXER_EVENTS_TABLE} WHERE scope = ? AND block_number < ?`).run(CURRENT_STORAGE_SCOPE, minRetainedBlock)
          : db.prepare(`DELETE FROM ${SCOPED_INDEXER_EVENTS_TABLE} WHERE scope = ?`).run(CURRENT_STORAGE_SCOPE);

    if (maxEpoch === undefined) {
      db.prepare(`DELETE FROM ${SCOPED_STANDING_ORDERS_TABLE} WHERE scope = ?`).run(CURRENT_STORAGE_SCOPE);
    } else {
      db.prepare(`
        DELETE FROM ${SCOPED_STANDING_ORDERS_TABLE}
        WHERE scope = ?
          AND (
            CASE
              WHEN cancelled_from_epoch IS NOT NULL THEN MIN(end_epoch, cancelled_from_epoch - 1)
              ELSE end_epoch
            END
          ) <= ?
      `).run(CURRENT_STORAGE_SCOPE, maxEpoch);
      db.prepare(`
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
        db.prepare("DELETE FROM meta WHERE key = ?").run(scopeMetaKey(SEASON_MERKLE_META_KEY)),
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

function syncStandingOrderBetsInTransaction(options?: { deferModelSync?: boolean }) {
  const readiness = ensureGlobalStatsAggregateReadyInTransaction();
  const leaderboardReadiness = ensureLeaderboardReadModelReadyInTransaction();

  const orderRows = db.prepare(`
    SELECT id, user, start_epoch, end_epoch, cancelled_from_epoch, settled_through_epoch,
           tile_ids_json, amounts_json, cost_per_epoch, cost_per_epoch_num,
           tx_hash, log_index, block_number
    FROM ${SCOPED_STANDING_ORDERS_TABLE}
    WHERE scope = ?
    ORDER BY block_number ASC, log_index ASC
  `).all(CURRENT_STORAGE_SCOPE) as Array<Record<string, unknown>>;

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
  const rawPrunedThrough = getMetaNumber(PRUNED_THROUGH_EPOCH_META_KEY);
  const prunedThrough = rawPrunedThrough !== null && isSafePositiveInteger(rawPrunedThrough) ? rawPrunedThrough : 0;

  const epochMap = new Map<number, { totalPool: string; resolvedBlock: number | null }>();
  const epochRows = db.prepare(`
    SELECT epoch, total_pool, resolved_block
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ? AND epoch >= ? AND epoch <= ?
  `).all(CURRENT_STORAGE_SCOPE, minStartEpoch, maxEndEpoch) as Array<Record<string, unknown>>;
  for (const row of epochRows) {
    const ep = Number(row.epoch ?? 0);
    if (!isSafePositiveInteger(ep)) continue;
    const rb = row.resolved_block == null ? null : Number(row.resolved_block);
    epochMap.set(ep, {
      totalPool: String(row.total_pool ?? "0"),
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
  for (let offset = 0; offset < userList.length; offset += userChunkSize) {
    const slice = userList.slice(offset, offset + userChunkSize);
    const placeholders = slice.map(() => "?").join(", ");
    const betRows = db.prepare(`
      SELECT id, user, epoch, tile_ids_json, amounts_json, total_amount, total_amount_num, tx_hash, block_number
      FROM ${SCOPED_BETS_TABLE}
      WHERE scope = ? AND user IN (${placeholders})
    `).all(CURRENT_STORAGE_SCOPE, ...slice) as Array<Record<string, unknown>>;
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
        if (parseAmountWei(epochRow.totalPool) <= 0n) continue;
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

  const deleteBetStmt = db.prepare(`DELETE FROM ${SCOPED_BETS_TABLE} WHERE scope = ? AND id = ?`);
  const deleteActivityStmt = db.prepare(`
    DELETE FROM ${SCOPED_USER_ACTIVITY_TABLE}
    WHERE scope = ? AND event_id = ? AND activity_type = 'bet'
  `);
  const upsertBetStmt = db.prepare(`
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
  const upsertActivityStmt = db.prepare(`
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

  const upsertPlacementStmt = db.prepare(`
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

  const findTargetForCancelWithLogStmt = db.prepare(`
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
  const findTargetForCancelStmt = db.prepare(`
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
  const updateCancelStmt = db.prepare(`
    UPDATE ${SCOPED_STANDING_ORDERS_TABLE}
    SET cancelled_from_epoch = ?, cancelled_block_number = ?
    WHERE scope = ?
      AND id = ?
      AND (cancelled_block_number IS NULL OR ? >= cancelled_block_number)
  `);

  const findTargetForSettleStmt = db.prepare(`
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
  const updateSettleStmt = db.prepare(`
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
  const rows = db.prepare(`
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
  const rows = db.prepare(`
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

function getIndexerEventsList(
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
    ? db.prepare(`
        SELECT payload_json
        FROM ${SCOPED_INDEXER_EVENTS_TABLE}
        WHERE scope = ? AND category = ?
        ORDER BY block_number DESC, id DESC
        LIMIT ?
      `).all(CURRENT_STORAGE_SCOPE, category, safeLimit)
    : db.prepare(`
        SELECT payload_json
        FROM ${SCOPED_INDEXER_EVENTS_TABLE}
        WHERE scope = ? AND category = ?
        ORDER BY block_number DESC, id DESC
      `).all(CURRENT_STORAGE_SCOPE, category)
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
  const rows = db.prepare(`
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
  const latestDailyRow = db.prepare(`
    SELECT epoch, amount, block_number
    FROM ${SCOPED_JACKPOTS_TABLE}
    WHERE scope = ? AND kind = 'daily'
    ORDER BY epoch DESC, block_number DESC
    LIMIT 1
  `).get(CURRENT_STORAGE_SCOPE) as Record<string, unknown> | undefined;
  const latestWeeklyRow = db.prepare(`
    SELECT epoch, amount, block_number
    FROM ${SCOPED_JACKPOTS_TABLE}
    WHERE scope = ? AND kind = 'weekly'
    ORDER BY epoch DESC, block_number DESC
    LIMIT 1
  `).get(CURRENT_STORAGE_SCOPE) as Record<string, unknown> | undefined;

  const latestFlaggedDaily = db.prepare(`
    SELECT epoch
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ? AND is_daily_jackpot = 1
    ORDER BY epoch DESC
    LIMIT 1
  `).get(CURRENT_STORAGE_SCOPE) as Record<string, unknown> | undefined;
  const latestFlaggedWeekly = db.prepare(`
    SELECT epoch
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ? AND is_weekly_jackpot = 1
    ORDER BY epoch DESC
    LIMIT 1
  `).get(CURRENT_STORAGE_SCOPE) as Record<string, unknown> | undefined;

  const maxBlockRow = db.prepare(`
    SELECT MAX(block_number) AS max_block, COUNT(*) AS cnt
    FROM ${SCOPED_JACKPOTS_TABLE}
    WHERE scope = ? AND block_number > 0
  `).get(CURRENT_STORAGE_SCOPE) as Record<string, unknown> | undefined;
  const totalCountRow = db.prepare(`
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
          db.prepare(`
            SELECT 1 FROM ${SCOPED_JACKPOTS_TABLE}
            WHERE scope = ? AND kind = 'daily' AND epoch = ?
            LIMIT 1
          `).get(CURRENT_STORAGE_SCOPE, latestDailyEpochWithFlag),
        )
      : dailyJackpotEpoch === null || isSafePositiveInteger(dailyJackpotEpoch);

  const hasLatestWeeklyInDb =
    latestWeeklyEpochWithFlag !== null && isSafePositiveInteger(latestWeeklyEpochWithFlag)
      ? Boolean(
          db.prepare(`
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

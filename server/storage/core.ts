import { parseUnits } from "viem";
import { MINING_HOUR_EPOCHS_META_KEY } from "../../app/lib/miningHour";
import { sanitizeSentryPayload } from "../../app/lib/sentrySanitize";
import { getConfiguredContractAddress, getConfiguredLineaNetwork } from "../../config/publicConfig";
import { db, prepareCached } from "../db";

export const MAX_CHAT_MESSAGES = 100;
export const CURRENT_STORAGE_SCOPE = [
  getConfiguredLineaNetwork(),
  getConfiguredContractAddress(
    process.env.KEEPER_CONTRACT_ADDRESS ??
      process.env.NEXT_PUBLIC_CONTRACT_ADDRESS,
    getConfiguredLineaNetwork(),
  ).toLowerCase(),
].join(":");
export const SCOPED_EPOCHS_TABLE = "scoped_epochs";
export const SCOPED_BETS_TABLE = "scoped_bets";
export const SCOPED_JACKPOTS_TABLE = "scoped_jackpots";
export const SCOPED_REWARD_CLAIMS_TABLE = "scoped_reward_claims";
export const SCOPED_USER_ACTIVITY_TABLE = "scoped_user_activity";
export const SCOPED_PROTOCOL_FEE_FLUSHES_TABLE = "scoped_protocol_fee_flushes";
export const SCOPED_GLOBAL_STATS_AGGREGATE_TABLE = "scoped_global_stats_aggregate";
export const SCOPED_GLOBAL_STATS_DIRTY_TABLE = "scoped_global_stats_dirty";
export const SCOPED_LEADERBOARD_READ_MODEL_TABLE = "scoped_leaderboard_read_model";
export const SCOPED_LEADERBOARD_DIRTY_TABLE = "scoped_leaderboard_dirty";
export const SCOPED_INDEXER_EVENTS_TABLE = "scoped_indexer_events";
export const SCOPED_INDEXER_BLOCK_CHECKPOINTS_TABLE = "scoped_indexer_block_checkpoints";
export const SCOPED_INDEXER_LEASES_TABLE = "scoped_indexer_leases";
export const SCOPED_STANDING_ORDERS_TABLE = "scoped_standing_orders";
export const ACTIVE_CONTRACT_SCOPE_META_KEY = "__storage_active_contract_scope";
export const PUBLIC_READ_MODEL_REVISION_META_KEY = "publicReadModelRevision";
export const SEASON_XP_READ_MODEL_REVISION_META_KEY = "seasonXpReadModelRevision";
export const CHAT_PROFILE_REVISION_META_KEY = "chatProfileRevision";
export const PRUNED_THROUGH_EPOCH_META_KEY = "prunedThroughEpoch";
export const GLOBAL_STATS_ARCHIVE_BASELINE_META_KEY = "globalStatsArchiveBaseline:v1";
export const GLOBAL_STATS_MODEL_VERSION = 3;
export const LEADERBOARD_READ_MODEL_VERSION = 1;
export const LEGACY_CONTRACT_META_KEYS = [
  "currentEpoch",
  "lastIndexedBlock",
  "repairCursorBlock",
  "snapshot:live-state:v1",
  "gamedata:epochLifecycle",
  "gamedata:batchClaims",
  "gamedata:resolverRewards",
  "gamedata:dustSettlements",
] as const;
export const CONTRACT_SCOPE_PURGE_ENV = "LORE_ALLOW_CONTRACT_SCOPE_PURGE";
export const MIN_INDEXER_LEASE_TTL_MS = 1_000;
export const MAX_INDEXER_LEASE_TTL_MS = 120_000;
export const MIN_INDEXER_LEASE_OWNER_TOKEN_LENGTH = 16;
export const MAX_INDEXER_LEASE_OWNER_TOKEN_LENGTH = 200;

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

export type JsonMap = Record<string, unknown>;
export type IndexerEventCategory =
  | "batch_claim"
  | "resolver_reward"
  | "dust_settlement"
  | "vault_event"
  | "standing_order"
  | "reinvest"
  | "season_claim"
  | "protocol_governance";

export const INDEXER_EVENT_PATHS: Record<string, IndexerEventCategory> = {
  "gamedata/batchClaims": "batch_claim",
  "gamedata/resolverRewards": "resolver_reward",
  "gamedata/dustSettlements": "dust_settlement",
  "gamedata/vaultEvents": "vault_event",
  "gamedata/standingOrders": "standing_order",
  "gamedata/reinvests": "reinvest",
  "gamedata/seasonClaims": "season_claim",
  "gamedata/protocolGovernance": "protocol_governance",
};
export const MAX_INDEXER_EVENT_ID_LENGTH = 160;
export const MAX_INDEXER_EVENT_PAYLOAD_BYTES = 16 * 1024;
export const USER_ACTIVITY_TYPES = new Set<UserActivityType>([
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

export function stringifyBoundedIndexerEventPayload(payload: JsonMap) {
  try {
    const payloadJson = JSON.stringify(payload);
    return Buffer.byteLength(payloadJson, "utf8") <= MAX_INDEXER_EVENT_PAYLOAD_BYTES
      ? payloadJson
      : null;
  } catch {
    return null;
  }
}

export function parseJsonArray<T>(value: unknown): T[] {
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    console.warn("[storage] Invalid JSON array value");
    return [];
  }
}

export function boolToInt(value: boolean) {
  return value ? 1 : 0;
}

export function intToBool(value: unknown) {
  return Number(value) === 1;
}

export function normalizeWallet(value: string) {
  return value.trim().toLowerCase();
}

export function isSafePositiveInteger(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}

export function parseSafePositiveIntegerString(value: string | null | undefined) {
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return isSafePositiveInteger(parsed) ? parsed : null;
}

export function parseSafeNonNegativeIntegerString(value: string | null | undefined) {
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function normalizeIndexerBlockHash(value: string | null | undefined) {
  const normalized = value?.trim().toLowerCase() ?? "";
  return /^0x[0-9a-f]{64}$/.test(normalized) ? normalized : null;
}

export function validateIndexerLeaseOwnerToken(value: string) {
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

export function validateIndexerLeaseTtlMs(value: number) {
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

export function normalizePageLimit(value: number | null | undefined, defaultValue: number, maxValue: number) {
  if (value === null || value === undefined) return defaultValue;
  if (!Number.isSafeInteger(value) || value <= 0) return defaultValue;
  return Math.min(maxValue, value);
}

export function parseAmountWei(value: unknown) {
  if (typeof value !== "string" || !value) return 0n;
  try {
    return parseUnits(value, 18);
  } catch {
    console.warn("[storage] Invalid token amount value");
    return 0n;
  }
}

export function parseGlobalStatsAmountWei(value: unknown) {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(String(value ?? "").trim());
  if (match === null) return 0n;
  const [, whole, fraction = ""] = match;
  return BigInt(`${whole}${fraction.slice(0, 18).padEnd(18, "0")}`);
}

export function describeStorageError(error: unknown) {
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
export let resetLeaderboardCacheOnRollback: (() => void) | null = null;
let syncRevisionOnCommit: ((prevRevision: string, nextRevision: string) => void) | null = null;

export function registerRollbackLeaderboardReset(fn: () => void) { resetLeaderboardCacheOnRollback = fn; }
export function registerPublicRevisionBumpSync(fn: (prevRevision: string, nextRevision: string) => void) {
  syncRevisionOnCommit = fn;
}
export function triggerRegisteredLeaderboardReset() { resetLeaderboardCacheOnRollback?.(); }
export function getDeferRevisionBumpDepth() { return deferRevisionBumpDepth; }
export function adjustDeferRevisionBumpDepth(delta: number) { deferRevisionBumpDepth += delta; }
export function getDeferredPublicRevisionBumpNeeded() { return deferredPublicRevisionBumpNeeded; }
export function setDeferredPublicRevisionBumpNeeded(val: boolean) { deferredPublicRevisionBumpNeeded = val; }
export function getDeferredSeasonXpRevisionBumpNeeded() { return deferredSeasonXpRevisionBumpNeeded; }
export function setDeferredSeasonXpRevisionBumpNeeded(val: boolean) { deferredSeasonXpRevisionBumpNeeded = val; }
let deferLeaderboardRebuildDepth = 0;
let deferredLeaderboardRebuildNeeded = false;
let deferStandingOrderSyncDepth = 0;
let deferredStandingOrderSyncNeeded = false;
export function getDeferLeaderboardRebuildDepth() { return deferLeaderboardRebuildDepth; }
export function adjustDeferLeaderboardRebuildDepth(delta: number) { deferLeaderboardRebuildDepth += delta; }
export function getDeferredLeaderboardRebuildNeeded() { return deferredLeaderboardRebuildNeeded; }
export function setDeferredLeaderboardRebuildNeeded(val: boolean) { deferredLeaderboardRebuildNeeded = val; }
export function getDeferStandingOrderSyncDepth() { return deferStandingOrderSyncDepth; }
export function adjustDeferStandingOrderSyncDepth(delta: number) { deferStandingOrderSyncDepth += delta; }
export function getDeferredStandingOrderSyncNeeded() { return deferredStandingOrderSyncNeeded; }
export function setDeferredStandingOrderSyncNeeded(val: boolean) { deferredStandingOrderSyncNeeded = val; }
export function requestStandingOrderSyncInTransaction() {
  if (deferStandingOrderSyncDepth > 0) {
    deferredStandingOrderSyncNeeded = true;
    return false;
  }
  return true;
}

const SQLITE_BUSY_MAX_ATTEMPTS = 6;
const SQLITE_BUSY_BASE_DELAY_MS = 15;
const sqliteBusyWaitArray = new Int32Array(new SharedArrayBuffer(4));

function isTransientSqliteBusyError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { code?: unknown; errcode?: unknown; message?: unknown };
  const code = typeof err.code === "string" ? err.code.toUpperCase() : "";
  const message = typeof err.message === "string" ? err.message.toLowerCase() : "";
  return (
    code === "SQLITE_BUSY" ||
    code === "SQLITE_LOCKED" ||
    err.errcode === 5 ||
    err.errcode === 6 ||
    message.includes("database is locked") ||
    message.includes("database table is locked") ||
    message.includes("sqlite_busy")
  );
}

function sleepSyncForSqliteBusy(attempt: number) {
  const backoff = SQLITE_BUSY_BASE_DELAY_MS * (2 ** Math.min(attempt, 4));
  const jitter = Math.floor(Math.random() * 12);
  Atomics.wait(sqliteBusyWaitArray, 0, 0, backoff + jitter);
}

export function runInTransaction<T>(action: () => T, label = "tx"): T {
  const isOuterTransaction = transactionDepth === 0;
  const maxAttempts = isOuterTransaction ? SQLITE_BUSY_MAX_ATTEMPTS : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const savepoint = `storage_tx_${savepointSequence++}`;
    let transactionStarted = false;
    try {
      db.exec(isOuterTransaction ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
      transactionStarted = true;
      transactionDepth += 1;
      const result = action();
      db.exec(isOuterTransaction ? "COMMIT" : `RELEASE SAVEPOINT ${savepoint}`);
      transactionDepth -= 1;
      return result;
    } catch (error) {
      if (transactionStarted) {
        transactionDepth -= 1;
      }
      if (isOuterTransaction) {
        deferredPublicRevisionBumpNeeded = false;
        deferredSeasonXpRevisionBumpNeeded = false;
        resetLeaderboardCacheOnRollback?.();
      }
      if (transactionStarted) {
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
      }
      if (attempt < maxAttempts - 1 && isTransientSqliteBusyError(error)) {
        sleepSyncForSqliteBusy(attempt);
        continue;
      }
      const details = describeStorageError(error);
      console.error(`[storage] ${label} failed: ${details.name}: ${details.message}`);
      throw error;
    }
  }
  throw new Error(`${label} transaction failed after retries`);
}

export function runWrite<T>(action: () => T, label = "write"): T {
  const maxAttempts = transactionDepth === 0 ? SQLITE_BUSY_MAX_ATTEMPTS : 1;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return action();
    } catch (error) {
      if (attempt < maxAttempts - 1 && isTransientSqliteBusyError(error)) {
        sleepSyncForSqliteBusy(attempt);
        continue;
      }
      const details = describeStorageError(error);
      console.error(`[storage] ${label} failed: ${details.name}: ${details.message}`);
      throw error;
    }
  }
  throw new Error(`${label} write failed after retries`);
}

export function scopeMetaKey(key: string) {
  return `${CURRENT_STORAGE_SCOPE}:${key}`;
}

export function getGlobalMetaValue(key: string) {
  const row = prepareCached("SELECT value FROM meta WHERE key = ?").get(key);
  return typeof row?.value === "string" ? row.value : null;
}

export function setGlobalMetaValue(key: string, value: string) {
  runWrite(() => {
    prepareCached(`
      INSERT INTO meta(key, value)
      VALUES(?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(key, value);
  }, "global_meta");
}

export function getMetaValue(key: string) {
  const row = prepareCached("SELECT value FROM meta WHERE key = ?").get(scopeMetaKey(key));
  return typeof row?.value === "string" ? row.value : null;
}

export function setMetaValue(key: string, value: string) {
  runWrite(() => {
    prepareCached(`
      INSERT INTO meta(key, value)
      VALUES(?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(scopeMetaKey(key), value);
  }, "meta");
}

export function commitPublicReadModelRevisionBumpNow() {
  const current = getMetaBigInt(PUBLIC_READ_MODEL_REVISION_META_KEY);
  const prevStr = current !== null && current >= 0n ? current.toString() : "0";
  const next = current !== null && current >= 0n ? current + 1n : 1n;
  const nextStr = next.toString();
  setMetaValue(PUBLIC_READ_MODEL_REVISION_META_KEY, nextStr);
  syncRevisionOnCommit?.(prevStr, nextStr);
  return nextStr;
}

export function commitSeasonXpDataRevisionBumpNow() {
  const current = getMetaBigInt(SEASON_XP_READ_MODEL_REVISION_META_KEY);
  const next = current !== null && current >= 0n ? current + 1n : 1n;
  setMetaValue(SEASON_XP_READ_MODEL_REVISION_META_KEY, next.toString());
  return next.toString();
}

/**
 * Monotonic, contract-scoped version for cached public aggregates. Call this
 * only from the same transaction as a write that can change a public model.
 */
export function bumpPublicReadModelRevision() {
  if (deferRevisionBumpDepth > 0) {
    deferredPublicRevisionBumpNeeded = true;
    return "";
  }
  return commitPublicReadModelRevisionBumpNow();
}

export function bumpSeasonXpDataRevision() {
  if (deferRevisionBumpDepth > 0) {
    deferredSeasonXpRevisionBumpNeeded = true;
    return "";
  }
  return commitSeasonXpDataRevisionBumpNow();
}

export function getChatProfileRevision(): string {
  const revision = getMetaBigInt(CHAT_PROFILE_REVISION_META_KEY);
  return revision !== null && revision >= 0n ? revision.toString() : "0";
}

export function bumpChatProfileRevision(): string {
  const current = getMetaBigInt(CHAT_PROFILE_REVISION_META_KEY);
  const next = current !== null && current >= 0n ? current + 1n : 1n;
  setMetaValue(CHAT_PROFILE_REVISION_META_KEY, next.toString());
  return next.toString();
}

export function readRawPublicReadModelRevision(): string {
  const revision = getMetaBigInt(PUBLIC_READ_MODEL_REVISION_META_KEY);
  return revision !== null && revision >= 0n ? revision.toString() : "0";
}

export function readSqliteDataVersion(): number {
  const row = db.prepare("PRAGMA data_version").get() as { data_version?: number } | undefined;
  return typeof row?.data_version === "number" ? row.data_version : 0;
}


export function parseSafeNonNegativeCount(value: unknown, label: string) {
  let parsed: unknown = value;
  if (typeof value === "bigint") {
    parsed = value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : Number.NaN;
  }
  if (!Number.isSafeInteger(parsed) || Number(parsed) < 0) {
    throw new Error(`${label} is not a safe non-negative integer`);
  }
  return Number(parsed);
}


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
  const row = prepareCached("SELECT value FROM meta WHERE key = ?").get(scopeMetaKey(key));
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
  if (key === MINING_HOUR_EPOCHS_META_KEY) {
    bumpSeasonXpDataRevision();
  }
}


export function deleteMetaJson(key: string) {
  runWrite(() => {
    prepareCached("DELETE FROM meta WHERE key = ?").run(scopeMetaKey(key));
  }, "delete_meta_json");
}

export function getMetaJsonMap<T extends JsonMap>(key: string): T {
  const value = getMetaJson<T>(key);
  return value && typeof value === "object" ? value : ({} as T);
}

export function patchMetaJsonMap(key: string, patch: JsonMap) {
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

export function getCurrentStorageScope() {
  return CURRENT_STORAGE_SCOPE;
}

export function didStatementChangeRow(result: unknown) {
  const changes = (result as { changes?: number | bigint } | null)?.changes;
  return typeof changes === "bigint" ? changes > 0n : Number(changes ?? 0) > 0;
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

export function getEpochMap() {
  const rows = prepareCached(`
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

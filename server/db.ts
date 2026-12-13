import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { threadId } from "node:worker_threads";
import { assertProductionRuntimeConfig } from "../config/productionRuntime";

const DEFAULT_DB_PATH = "data/lore.sqlite";
const HERMETIC_BUILD_MARKER = "1";
const HERMETIC_BUILD_DB_ROOT_ENV = "LORE_HERMETIC_BUILD_DB_ROOT";

assertProductionRuntimeConfig("server");

function isPathInsideOrSame(rootPath: string, candidatePath: string) {
  const relativePath = relative(rootPath, candidatePath);
  return relativePath === "" || (!relativePath.startsWith("..") && !isAbsolute(relativePath));
}

function samePath(left: string, right: string) {
  return process.platform === "win32"
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

export function resolveHermeticBuildDbPath(
  rootInput = process.env[HERMETIC_BUILD_DB_ROOT_ENV],
  processId = process.pid,
  workerThreadId = threadId,
) {
  const rawRoot = rootInput?.trim() ?? "";
  if (!rawRoot || !isAbsolute(rawRoot)) {
    throw new Error(`${HERMETIC_BUILD_DB_ROOT_ENV} must be an absolute directory during a hermetic build.`);
  }
  if (!Number.isSafeInteger(processId) || processId <= 0) {
    throw new Error("Hermetic build database process identity must be a positive safe integer.");
  }
  if (!Number.isSafeInteger(workerThreadId) || workerThreadId < 0) {
    throw new Error("Hermetic build database worker identity must be a non-negative safe integer.");
  }
  const lexicalRoot = resolve(rawRoot);
  const rootStats = lstatSync(lexicalRoot);
  if (!rootStats.isDirectory() || rootStats.isSymbolicLink()) {
    throw new Error(`${HERMETIC_BUILD_DB_ROOT_ENV} must be an ordinary non-reparse directory during a hermetic build.`);
  }
  const canonicalRoot = realpathSync(lexicalRoot);
  if (!samePath(canonicalRoot, lexicalRoot)) {
    throw new Error(`${HERMETIC_BUILD_DB_ROOT_ENV} must not resolve through a symlink, junction, or reparse point.`);
  }
  const dbPath = resolve(canonicalRoot, `worker-${processId}-${workerThreadId}.sqlite`);
  if (!isPathInsideOrSame(canonicalRoot, dbPath) || dirname(dbPath) !== canonicalRoot) {
    throw new Error("Hermetic build database path escaped its owned directory.");
  }
  return dbPath;
}

export function resolveDbPath() {
  if (process.env.LORE_HERMETIC_BUILD === HERMETIC_BUILD_MARKER) {
    return resolveHermeticBuildDbPath();
  }
  const configured = process.env.LORE_DB_PATH?.trim() || DEFAULT_DB_PATH;
  return isAbsolute(configured) ? configured : resolve(process.cwd(), configured);
}

export const dbPath = resolveDbPath();

mkdirSync(dirname(dbPath), { recursive: true });

let dbShuttingDown = false;
const shutdownGlobal = globalThis as typeof globalThis & {
  __loreDbShutdownHandlersInstalled?: boolean;
  __loreSqliteDbByPath?: Map<string, DatabaseSync>;
};

const MAX_PREPARED_STATEMENT_CACHE_ENTRIES = 512;
const preparedStatementCacheByDb = new WeakMap<DatabaseSync, Map<string, StatementSync>>();

function getOrCreateDatabaseConnection(targetPath: string): DatabaseSync {
  const normalizedKey = process.platform === "win32" ? targetPath.toLowerCase() : targetPath;
  const registry =
    shutdownGlobal.__loreSqliteDbByPath ??
    (shutdownGlobal.__loreSqliteDbByPath = new Map<string, DatabaseSync>());
  const existing = registry.get(normalizedKey);
  if (existing) {
    return existing;
  }
  const instance = new DatabaseSync(targetPath);
  const closable = instance as unknown as { close?: () => void };
  const rawClose = typeof closable.close === "function" ? closable.close.bind(instance) : null;
  if (rawClose) {
    closable.close = () => {
      preparedStatementCacheByDb.get(instance)?.clear();
      preparedStatementCacheByDb.delete(instance);
      registry.delete(normalizedKey);
      rawClose();
    };
  }
  registry.set(normalizedKey, instance);
  return instance;
}

export const db = getOrCreateDatabaseConnection(dbPath);

/**
 * Returns a cached prepared statement for `sql` scoped to the active `db` handle.
 */
export function prepareCached(sql: string): StatementSync {
  let cache = preparedStatementCacheByDb.get(db);
  if (!cache) {
    cache = new Map<string, StatementSync>();
    preparedStatementCacheByDb.set(db, cache);
  }
  const existing = cache.get(sql);
  if (existing) {
    return existing;
  }
  const stmt = db.prepare(sql);
  if (cache.size >= MAX_PREPARED_STATEMENT_CACHE_ENTRIES) {
    const oldestSql = cache.keys().next().value;
    if (oldestSql !== undefined) {
      cache.delete(oldestSql);
    }
  }
  cache.set(sql, stmt);
  return stmt;
}

export function isDbShuttingDown() {
  return dbShuttingDown;
}

function configureConnection() {
  db.exec(`
    PRAGMA busy_timeout = 15000;
    PRAGMA auto_vacuum = INCREMENTAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -64000;
    PRAGMA mmap_size = 268435456;
    PRAGMA journal_size_limit = 67108864;
    PRAGMA foreign_keys = ON;
  `);
}

const EXPECTED_V2_TRIGGER_COUNT = 21;

function needsDirtyTriggerMigration(): boolean {
  try {
    const legacyRow = db.prepare(`
      SELECT COUNT(*) AS count
      FROM sqlite_master
      WHERE type = 'trigger'
        AND (
          name IN (
            'scoped_global_stats_dirty_bets_after_insert',
            'scoped_global_stats_dirty_bets_after_update',
            'scoped_global_stats_dirty_bets_after_delete',
            'scoped_global_stats_dirty_epochs_after_insert',
            'scoped_global_stats_dirty_epochs_after_update',
            'scoped_global_stats_dirty_epochs_after_delete',
            'scoped_global_stats_dirty_fee_flushes_after_insert',
            'scoped_global_stats_dirty_fee_flushes_after_update',
            'scoped_global_stats_dirty_fee_flushes_after_delete',
            'scoped_global_stats_dirty_meta_last_indexed_block_after_insert',
            'scoped_global_stats_dirty_meta_last_indexed_block_after_update',
            'scoped_global_stats_dirty_meta_last_indexed_block_after_delete',
            'scoped_leaderboard_dirty_bets_after_insert_v1',
            'scoped_leaderboard_dirty_bets_after_update_v1',
            'scoped_leaderboard_dirty_bets_after_delete_v1',
            'scoped_leaderboard_dirty_reward_claims_after_insert_v1',
            'scoped_leaderboard_dirty_reward_claims_after_update_v1',
            'scoped_leaderboard_dirty_reward_claims_after_delete_v1',
            'scoped_leaderboard_dirty_epochs_after_insert_v1',
            'scoped_leaderboard_dirty_epochs_after_update_v1',
            'scoped_leaderboard_dirty_epochs_after_delete_v1'
          )
        )
    `).get() as { count?: unknown } | undefined;
    if (Number(legacyRow?.count ?? 0) > 0) return true;

    const v2Row = db.prepare(`
      SELECT COUNT(*) AS count
      FROM sqlite_master
      WHERE type = 'trigger'
        AND (
          name GLOB 'scoped_global_stats_dirty_*_v2'
          OR name GLOB 'scoped_leaderboard_dirty_*_v2'
        )
    `).get() as { count?: unknown } | undefined;
    return Number(v2Row?.count ?? 0) !== EXPECTED_V2_TRIGGER_COUNT;
  } catch {
    return true;
  }
}

const REQUIRED_USER_ACTIVITY_TYPES = [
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
] as const;

function needsUserActivityCheckMigration(): boolean {
  try {
    const row = db.prepare(`
      SELECT sql
      FROM sqlite_master
      WHERE type = 'table' AND name = 'scoped_user_activity'
    `).get() as { sql?: unknown } | undefined;
    const sql = row?.sql;
    if (typeof sql !== "string") return false;
    return REQUIRED_USER_ACTIVITY_TYPES.some((type) => !sql.includes(`'${type}'`));
  } catch {
    return false;
  }
}

function bootstrapSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS epochs (
      epoch INTEGER PRIMARY KEY,
      winning_tile INTEGER NOT NULL,
      total_pool TEXT NOT NULL,
      reward_pool TEXT NOT NULL,
      fee TEXT,
      jackpot_bonus TEXT,
      is_daily_jackpot INTEGER NOT NULL DEFAULT 0,
      is_weekly_jackpot INTEGER NOT NULL DEFAULT 0,
      resolved_block INTEGER
    );

    CREATE TABLE IF NOT EXISTS bets (
      id TEXT PRIMARY KEY,
      user TEXT NOT NULL,
      epoch INTEGER NOT NULL,
      tile_ids_json TEXT NOT NULL,
      amounts_json TEXT,
      total_amount TEXT NOT NULL,
      total_amount_num REAL NOT NULL,
      tx_hash TEXT NOT NULL,
      block_number INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bets_user_epoch ON bets(user, epoch DESC, block_number DESC);
    CREATE INDEX IF NOT EXISTS idx_bets_epoch ON bets(epoch DESC);

    CREATE TABLE IF NOT EXISTS scoped_epochs (
      scope TEXT NOT NULL,
      epoch INTEGER NOT NULL,
      winning_tile INTEGER NOT NULL,
      total_pool TEXT NOT NULL,
      reward_pool TEXT NOT NULL,
      fee TEXT,
      jackpot_bonus TEXT,
      near_miss_pool TEXT,
      near_miss_total_stake TEXT,
      is_daily_jackpot INTEGER NOT NULL DEFAULT 0,
      is_weekly_jackpot INTEGER NOT NULL DEFAULT 0,
      resolved_block INTEGER,
      PRIMARY KEY(scope, epoch)
    );
    CREATE INDEX IF NOT EXISTS idx_scoped_epochs_scope_resolved_block ON scoped_epochs(scope, resolved_block DESC, epoch DESC);
    CREATE INDEX IF NOT EXISTS idx_scoped_epochs_scope_daily_jackpot
      ON scoped_epochs(scope, epoch DESC)
      WHERE is_daily_jackpot = 1;
    CREATE INDEX IF NOT EXISTS idx_scoped_epochs_scope_weekly_jackpot
      ON scoped_epochs(scope, epoch DESC)
      WHERE is_weekly_jackpot = 1;

    CREATE TABLE IF NOT EXISTS scoped_bets (
      scope TEXT NOT NULL,
      id TEXT NOT NULL,
      user TEXT NOT NULL,
      epoch INTEGER NOT NULL,
      tile_ids_json TEXT NOT NULL,
      amounts_json TEXT,
      total_amount TEXT NOT NULL,
      total_amount_num REAL NOT NULL,
      tx_hash TEXT NOT NULL,
      block_number INTEGER NOT NULL,
      PRIMARY KEY(scope, id)
    );
    CREATE INDEX IF NOT EXISTS idx_scoped_bets_scope_epoch_block ON scoped_bets(scope, epoch DESC, block_number ASC, id ASC);
    CREATE INDEX IF NOT EXISTS idx_scoped_bets_scope_block ON scoped_bets(scope, block_number DESC, id DESC);

    CREATE TABLE IF NOT EXISTS jackpots (
      id TEXT PRIMARY KEY,
      epoch INTEGER NOT NULL,
      kind TEXT NOT NULL,
      amount TEXT NOT NULL,
      amount_num REAL NOT NULL,
      tx_hash TEXT NOT NULL,
      block_number INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_jackpots_epoch ON jackpots(epoch DESC, block_number DESC);
    CREATE INDEX IF NOT EXISTS idx_jackpots_block ON jackpots(block_number DESC, id DESC);

    CREATE TABLE IF NOT EXISTS scoped_jackpots (
      scope TEXT NOT NULL,
      id TEXT NOT NULL,
      epoch INTEGER NOT NULL,
      kind TEXT NOT NULL,
      amount TEXT NOT NULL,
      amount_num REAL NOT NULL,
      tx_hash TEXT NOT NULL,
      block_number INTEGER NOT NULL,
      log_index INTEGER,
      block_hash TEXT,
      finalized_at_block INTEGER,
      PRIMARY KEY(scope, id)
    );
    CREATE INDEX IF NOT EXISTS idx_scoped_jackpots_scope_epoch ON scoped_jackpots(scope, epoch DESC, block_number DESC);
    CREATE INDEX IF NOT EXISTS idx_scoped_jackpots_scope_block ON scoped_jackpots(scope, block_number DESC, id DESC);

    CREATE TABLE IF NOT EXISTS reward_claims (
      id TEXT PRIMARY KEY,
      epoch INTEGER NOT NULL,
      user TEXT NOT NULL,
      reward TEXT NOT NULL,
      reward_num REAL NOT NULL,
      win_amount TEXT,
      near_miss_amount TEXT,
      tx_hash TEXT NOT NULL,
      block_number INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reward_claims_user_epoch ON reward_claims(user, epoch DESC, block_number DESC);
    CREATE INDEX IF NOT EXISTS idx_reward_claims_epoch ON reward_claims(epoch DESC, block_number DESC);
    CREATE INDEX IF NOT EXISTS idx_reward_claims_block ON reward_claims(block_number DESC, id DESC);

    CREATE TABLE IF NOT EXISTS scoped_reward_claims (
      scope TEXT NOT NULL,
      id TEXT NOT NULL,
      epoch INTEGER NOT NULL,
      user TEXT NOT NULL,
      reward TEXT NOT NULL,
      reward_num REAL NOT NULL,
      win_amount TEXT,
      near_miss_amount TEXT,
      tx_hash TEXT NOT NULL,
      block_number INTEGER NOT NULL,
      PRIMARY KEY(scope, id)
    );
    CREATE INDEX IF NOT EXISTS idx_scoped_reward_claims_scope_user_epoch ON scoped_reward_claims(scope, user, epoch DESC, block_number DESC);
    CREATE INDEX IF NOT EXISTS idx_scoped_reward_claims_scope_epoch ON scoped_reward_claims(scope, epoch DESC, block_number DESC);
    CREATE INDEX IF NOT EXISTS idx_scoped_reward_claims_scope_block ON scoped_reward_claims(scope, block_number DESC, id DESC);

    -- The user-facing ledger is deliberately append-only from the first
    -- indexer version that writes it. Existing raw tables are not silently
    -- backfilled: callers must surface the resulting partial coverage.
    CREATE TABLE IF NOT EXISTS scoped_user_activity (
      scope TEXT NOT NULL,
      event_id TEXT NOT NULL,
      user TEXT NOT NULL,
      activity_type TEXT NOT NULL CHECK(activity_type IN (
        'bet', 'reward_claim', 'reward_batch_claim',
        'bets_reinvested', 'season_reward_claim',
        'standing_order_placed', 'standing_order_cancelled', 'standing_order_settled',
        'vault_deposit', 'vault_withdraw'
      )),
      epoch INTEGER,
      amount TEXT NOT NULL,
      amount_num REAL NOT NULL,
      tx_hash TEXT NOT NULL,
      block_number INTEGER NOT NULL,
      PRIMARY KEY(scope, event_id)
    );
    CREATE INDEX IF NOT EXISTS idx_scoped_user_activity_scope_user_block
      ON scoped_user_activity(scope, user, block_number DESC, event_id DESC);
    CREATE INDEX IF NOT EXISTS idx_scoped_user_activity_scope_block
      ON scoped_user_activity(scope, block_number DESC, event_id DESC);
    CREATE INDEX IF NOT EXISTS idx_scoped_user_activity_scope_epoch
      ON scoped_user_activity(scope, epoch DESC);

    CREATE TABLE IF NOT EXISTS scoped_standing_orders (
      scope TEXT NOT NULL,
      id TEXT NOT NULL,
      user TEXT NOT NULL,
      start_epoch INTEGER NOT NULL,
      end_epoch INTEGER NOT NULL,
      cancelled_from_epoch INTEGER,
      cancelled_block_number INTEGER,
      settled_through_epoch INTEGER,
      settled_block_number INTEGER,
      tile_mask INTEGER NOT NULL,
      tile_ids_json TEXT NOT NULL,
      amounts_json TEXT NOT NULL,
      cost_per_epoch TEXT NOT NULL,
      cost_per_epoch_num REAL NOT NULL,
      total_cost TEXT NOT NULL,
      tx_hash TEXT NOT NULL,
      log_index INTEGER NOT NULL,
      block_number INTEGER NOT NULL,
      PRIMARY KEY(scope, id)
    );
    CREATE INDEX IF NOT EXISTS idx_scoped_standing_orders_scope_user_range
      ON scoped_standing_orders(scope, user, start_epoch, end_epoch);
    CREATE INDEX IF NOT EXISTS idx_scoped_standing_orders_scope_range
      ON scoped_standing_orders(scope, start_epoch, end_epoch);
    CREATE INDEX IF NOT EXISTS idx_scoped_standing_orders_scope_block
      ON scoped_standing_orders(scope, block_number DESC, log_index DESC);

    CREATE TABLE IF NOT EXISTS protocol_fee_flushes (
      id TEXT PRIMARY KEY,
      owner_amount TEXT NOT NULL,
      burn_amount TEXT NOT NULL,
      tx_hash TEXT NOT NULL,
      block_number INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scoped_protocol_fee_flushes (
      scope TEXT NOT NULL,
      id TEXT NOT NULL,
      owner_amount TEXT NOT NULL,
      burn_amount TEXT NOT NULL,
      tx_hash TEXT NOT NULL,
      block_number INTEGER NOT NULL,
      PRIMARY KEY(scope, id)
    );
    CREATE INDEX IF NOT EXISTS idx_scoped_protocol_fee_flushes_scope_block ON scoped_protocol_fee_flushes(scope, block_number DESC, id DESC);

    CREATE TABLE IF NOT EXISTS scoped_global_stats_aggregate (
      scope TEXT PRIMARY KEY,
      model_version INTEGER NOT NULL,
      total_volume_wei TEXT NOT NULL,
      total_burn_wei TEXT NOT NULL,
      epoch_count INTEGER NOT NULL,
      last_indexed_block TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scoped_global_stats_dirty (
      scope TEXT PRIMARY KEY
    );

    CREATE TABLE IF NOT EXISTS scoped_leaderboard_read_model (
      scope TEXT PRIMARY KEY,
      model_version INTEGER NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS scoped_leaderboard_dirty (
      scope TEXT PRIMARY KEY
    );
  `);

  if (needsDirtyTriggerMigration()) {
    try {
      db.exec(`
        BEGIN IMMEDIATE;
      DROP TRIGGER IF EXISTS scoped_global_stats_dirty_bets_after_insert;
      DROP TRIGGER IF EXISTS scoped_global_stats_dirty_bets_after_update;
      DROP TRIGGER IF EXISTS scoped_global_stats_dirty_bets_after_delete;
      DROP TRIGGER IF EXISTS scoped_global_stats_dirty_epochs_after_insert;
      DROP TRIGGER IF EXISTS scoped_global_stats_dirty_epochs_after_update;
      DROP TRIGGER IF EXISTS scoped_global_stats_dirty_epochs_after_delete;
      DROP TRIGGER IF EXISTS scoped_global_stats_dirty_fee_flushes_after_insert;
      DROP TRIGGER IF EXISTS scoped_global_stats_dirty_fee_flushes_after_update;
      DROP TRIGGER IF EXISTS scoped_global_stats_dirty_fee_flushes_after_delete;
      DROP TRIGGER IF EXISTS scoped_global_stats_dirty_meta_last_indexed_block_after_insert;
      DROP TRIGGER IF EXISTS scoped_global_stats_dirty_meta_last_indexed_block_after_update;
      DROP TRIGGER IF EXISTS scoped_global_stats_dirty_meta_last_indexed_block_after_delete;

      CREATE TRIGGER IF NOT EXISTS scoped_global_stats_dirty_bets_after_insert_v2
      AFTER INSERT ON scoped_bets
      BEGIN
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT NEW.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_global_stats_dirty WHERE scope = NEW.scope);
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_global_stats_dirty_bets_after_update_v2
      AFTER UPDATE ON scoped_bets
      BEGIN
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT OLD.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_global_stats_dirty WHERE scope = OLD.scope);
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT NEW.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_global_stats_dirty WHERE scope = NEW.scope);
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_global_stats_dirty_bets_after_delete_v2
      AFTER DELETE ON scoped_bets
      BEGIN
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT OLD.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_global_stats_dirty WHERE scope = OLD.scope);
      END;

      CREATE TRIGGER IF NOT EXISTS scoped_global_stats_dirty_epochs_after_insert_v2
      AFTER INSERT ON scoped_epochs
      BEGIN
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT NEW.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_global_stats_dirty WHERE scope = NEW.scope);
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_global_stats_dirty_epochs_after_update_v2
      AFTER UPDATE ON scoped_epochs
      BEGIN
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT OLD.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_global_stats_dirty WHERE scope = OLD.scope);
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT NEW.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_global_stats_dirty WHERE scope = NEW.scope);
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_global_stats_dirty_epochs_after_delete_v2
      AFTER DELETE ON scoped_epochs
      BEGIN
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT OLD.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_global_stats_dirty WHERE scope = OLD.scope);
      END;

      CREATE TRIGGER IF NOT EXISTS scoped_global_stats_dirty_fee_flushes_after_insert_v2
      AFTER INSERT ON scoped_protocol_fee_flushes
      BEGIN
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT NEW.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_global_stats_dirty WHERE scope = NEW.scope);
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_global_stats_dirty_fee_flushes_after_update_v2
      AFTER UPDATE ON scoped_protocol_fee_flushes
      BEGIN
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT OLD.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_global_stats_dirty WHERE scope = OLD.scope);
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT NEW.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_global_stats_dirty WHERE scope = NEW.scope);
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_global_stats_dirty_fee_flushes_after_delete_v2
      AFTER DELETE ON scoped_protocol_fee_flushes
      BEGIN
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT OLD.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_global_stats_dirty WHERE scope = OLD.scope);
      END;

      CREATE TRIGGER IF NOT EXISTS scoped_global_stats_dirty_meta_last_indexed_block_after_insert_v2
      AFTER INSERT ON meta
      WHEN NEW.key GLOB '?*:lastIndexedBlock'
      BEGIN
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT substr(NEW.key, 1, length(NEW.key) - length(':lastIndexedBlock'))
        WHERE NOT EXISTS (
          SELECT 1
          FROM scoped_global_stats_dirty
          WHERE scope = substr(NEW.key, 1, length(NEW.key) - length(':lastIndexedBlock'))
        );
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_global_stats_dirty_meta_last_indexed_block_after_update_v2
      AFTER UPDATE ON meta
      BEGIN
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT substr(OLD.key, 1, length(OLD.key) - length(':lastIndexedBlock'))
        WHERE OLD.key GLOB '?*:lastIndexedBlock'
          AND NOT EXISTS (
            SELECT 1
            FROM scoped_global_stats_dirty
            WHERE scope = substr(OLD.key, 1, length(OLD.key) - length(':lastIndexedBlock'))
          );
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT substr(NEW.key, 1, length(NEW.key) - length(':lastIndexedBlock'))
        WHERE NEW.key GLOB '?*:lastIndexedBlock'
          AND NOT EXISTS (
            SELECT 1
            FROM scoped_global_stats_dirty
            WHERE scope = substr(NEW.key, 1, length(NEW.key) - length(':lastIndexedBlock'))
          );
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_global_stats_dirty_meta_last_indexed_block_after_delete_v2
      AFTER DELETE ON meta
      WHEN OLD.key GLOB '?*:lastIndexedBlock'
      BEGIN
        INSERT INTO scoped_global_stats_dirty(scope)
        SELECT substr(OLD.key, 1, length(OLD.key) - length(':lastIndexedBlock'))
        WHERE NOT EXISTS (
          SELECT 1
          FROM scoped_global_stats_dirty
          WHERE scope = substr(OLD.key, 1, length(OLD.key) - length(':lastIndexedBlock'))
        );
      END;

      DROP TRIGGER IF EXISTS scoped_leaderboard_dirty_bets_after_insert_v1;
      DROP TRIGGER IF EXISTS scoped_leaderboard_dirty_bets_after_update_v1;
      DROP TRIGGER IF EXISTS scoped_leaderboard_dirty_bets_after_delete_v1;
      DROP TRIGGER IF EXISTS scoped_leaderboard_dirty_reward_claims_after_insert_v1;
      DROP TRIGGER IF EXISTS scoped_leaderboard_dirty_reward_claims_after_update_v1;
      DROP TRIGGER IF EXISTS scoped_leaderboard_dirty_reward_claims_after_delete_v1;
      DROP TRIGGER IF EXISTS scoped_leaderboard_dirty_epochs_after_insert_v1;
      DROP TRIGGER IF EXISTS scoped_leaderboard_dirty_epochs_after_update_v1;
      DROP TRIGGER IF EXISTS scoped_leaderboard_dirty_epochs_after_delete_v1;

      CREATE TRIGGER IF NOT EXISTS scoped_leaderboard_dirty_bets_after_insert_v2
      AFTER INSERT ON scoped_bets
      BEGIN
        INSERT INTO scoped_leaderboard_dirty(scope)
        SELECT NEW.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_leaderboard_dirty WHERE scope = NEW.scope);
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_leaderboard_dirty_bets_after_update_v2
      AFTER UPDATE ON scoped_bets
      BEGIN
        INSERT INTO scoped_leaderboard_dirty(scope)
        SELECT OLD.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_leaderboard_dirty WHERE scope = OLD.scope);
        INSERT INTO scoped_leaderboard_dirty(scope)
        SELECT NEW.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_leaderboard_dirty WHERE scope = NEW.scope);
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_leaderboard_dirty_bets_after_delete_v2
      AFTER DELETE ON scoped_bets
      BEGIN
        INSERT INTO scoped_leaderboard_dirty(scope)
        SELECT OLD.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_leaderboard_dirty WHERE scope = OLD.scope);
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_leaderboard_dirty_reward_claims_after_insert_v2
      AFTER INSERT ON scoped_reward_claims
      BEGIN
        INSERT INTO scoped_leaderboard_dirty(scope)
        SELECT NEW.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_leaderboard_dirty WHERE scope = NEW.scope);
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_leaderboard_dirty_reward_claims_after_update_v2
      AFTER UPDATE ON scoped_reward_claims
      BEGIN
        INSERT INTO scoped_leaderboard_dirty(scope)
        SELECT OLD.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_leaderboard_dirty WHERE scope = OLD.scope);
        INSERT INTO scoped_leaderboard_dirty(scope)
        SELECT NEW.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_leaderboard_dirty WHERE scope = NEW.scope);
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_leaderboard_dirty_reward_claims_after_delete_v2
      AFTER DELETE ON scoped_reward_claims
      BEGIN
        INSERT INTO scoped_leaderboard_dirty(scope)
        SELECT OLD.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_leaderboard_dirty WHERE scope = OLD.scope);
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_leaderboard_dirty_epochs_after_insert_v2
      AFTER INSERT ON scoped_epochs
      BEGIN
        INSERT INTO scoped_leaderboard_dirty(scope)
        SELECT NEW.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_leaderboard_dirty WHERE scope = NEW.scope);
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_leaderboard_dirty_epochs_after_update_v2
      AFTER UPDATE ON scoped_epochs
      BEGIN
        INSERT INTO scoped_leaderboard_dirty(scope)
        SELECT OLD.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_leaderboard_dirty WHERE scope = OLD.scope);
        INSERT INTO scoped_leaderboard_dirty(scope)
        SELECT NEW.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_leaderboard_dirty WHERE scope = NEW.scope);
      END;
      CREATE TRIGGER IF NOT EXISTS scoped_leaderboard_dirty_epochs_after_delete_v2
      AFTER DELETE ON scoped_epochs
      BEGIN
        INSERT INTO scoped_leaderboard_dirty(scope)
        SELECT OLD.scope
        WHERE NOT EXISTS (SELECT 1 FROM scoped_leaderboard_dirty WHERE scope = OLD.scope);
      END;
      COMMIT;
    `);
    } catch (err) {
      try { db.exec("ROLLBACK;"); } catch { /* best effort */ }
      throw err;
    }
  }

  if (needsUserActivityCheckMigration()) {
    try {
      db.exec(`
        BEGIN IMMEDIATE;
        DROP TABLE IF EXISTS scoped_user_activity_new;
        CREATE TABLE scoped_user_activity_new (
          scope TEXT NOT NULL,
          event_id TEXT NOT NULL,
          user TEXT NOT NULL,
          activity_type TEXT NOT NULL CHECK(activity_type IN (
            'bet', 'reward_claim', 'reward_batch_claim',
            'bets_reinvested', 'season_reward_claim',
            'standing_order_placed', 'standing_order_cancelled', 'standing_order_settled',
            'vault_deposit', 'vault_withdraw'
          )),
          epoch INTEGER,
          amount TEXT NOT NULL,
          amount_num REAL NOT NULL,
          tx_hash TEXT NOT NULL,
          block_number INTEGER NOT NULL,
          PRIMARY KEY(scope, event_id)
        );
        INSERT INTO scoped_user_activity_new(
          scope, event_id, user, activity_type, epoch, amount, amount_num, tx_hash, block_number
        )
        SELECT
          scope, event_id, user, activity_type, epoch, amount, amount_num, tx_hash, block_number
        FROM scoped_user_activity;
        DROP TABLE scoped_user_activity;
        ALTER TABLE scoped_user_activity_new RENAME TO scoped_user_activity;
        CREATE INDEX IF NOT EXISTS idx_scoped_user_activity_scope_user_block
          ON scoped_user_activity(scope, user, block_number DESC, event_id DESC);
        CREATE INDEX IF NOT EXISTS idx_scoped_user_activity_scope_block
          ON scoped_user_activity(scope, block_number DESC, event_id DESC);
        CREATE INDEX IF NOT EXISTS idx_scoped_user_activity_scope_epoch
          ON scoped_user_activity(scope, epoch DESC);
        COMMIT;
      `);
    } catch (err) {
      try { db.exec("ROLLBACK;"); } catch { /* best effort */ }
      throw err;
    }
  }

  db.exec(`

    CREATE TABLE IF NOT EXISTS scoped_indexer_events (
      scope TEXT NOT NULL,
      category TEXT NOT NULL,
      id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      block_number INTEGER NOT NULL,
      PRIMARY KEY(scope, category, id)
    );
    CREATE INDEX IF NOT EXISTS idx_scoped_indexer_events_scope_category_block
      ON scoped_indexer_events(scope, category, block_number DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_scoped_indexer_events_scope_block
      ON scoped_indexer_events(scope, block_number DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_scoped_indexer_events_scope_cat_user
      ON scoped_indexer_events(scope, category, lower(json_extract(payload_json, '$.user')), block_number DESC, id DESC)
      WHERE json_valid(payload_json);

    CREATE INDEX IF NOT EXISTS idx_scoped_jackpots_scope_kind_epoch
      ON scoped_jackpots(scope, kind, epoch DESC, block_number DESC);
    CREATE INDEX IF NOT EXISTS idx_scoped_standing_orders_scope_end
      ON scoped_standing_orders(scope, end_epoch, cancelled_from_epoch);
    CREATE INDEX IF NOT EXISTS idx_scoped_standing_orders_scope_end_start
      ON scoped_standing_orders(scope, end_epoch, start_epoch);
    CREATE INDEX IF NOT EXISTS idx_scoped_standing_orders_scope_user_block
      ON scoped_standing_orders(scope, user, block_number DESC, log_index DESC);
    CREATE INDEX IF NOT EXISTS idx_scoped_standing_orders_scope_settled
      ON scoped_standing_orders(scope, settled_block_number);
    CREATE INDEX IF NOT EXISTS idx_scoped_standing_orders_scope_cancelled
      ON scoped_standing_orders(scope, cancelled_block_number);
    CREATE INDEX IF NOT EXISTS idx_scoped_bets_scope_user_epoch_id
      ON scoped_bets(scope, user, epoch DESC, block_number DESC, id DESC);

    CREATE TABLE IF NOT EXISTS scoped_indexer_block_checkpoints (
      scope TEXT NOT NULL,
      block_number INTEGER NOT NULL,
      block_hash TEXT NOT NULL,
      PRIMARY KEY(scope, block_number)
    );

    CREATE TABLE IF NOT EXISTS scoped_indexer_leases (
      scope TEXT PRIMARY KEY,
      owner_token TEXT NOT NULL CHECK(length(owner_token) BETWEEN 16 AND 200),
      acquired_at INTEGER NOT NULL,
      heartbeat_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_profiles (
      wallet TEXT PRIMARY KEY,
      name TEXT,
      avatar TEXT,
      custom_avatar TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender TEXT NOT NULL,
      sender_name TEXT,
      sender_avatar TEXT,
      text TEXT NOT NULL,
      timestamp INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_messages_timestamp ON chat_messages(timestamp DESC, id DESC);

    CREATE TABLE IF NOT EXISTS rate_limits (
      bucket TEXT NOT NULL,
      limiter_key TEXT NOT NULL,
      count INTEGER NOT NULL,
      window_started_at INTEGER NOT NULL,
      reset_at INTEGER NOT NULL,
      PRIMARY KEY(bucket, limiter_key)
    );
    CREATE INDEX IF NOT EXISTS idx_rate_limits_reset_at
      ON rate_limits(reset_at);

    CREATE TABLE IF NOT EXISTS ephemeral_locks (
      name TEXT PRIMARY KEY,
      epoch TEXT,
      acquired_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ephemeral_locks_expires
      ON ephemeral_locks(expires_at);

    CREATE TABLE IF NOT EXISTS admin_sessions (
      scope TEXT NOT NULL,
      session_key TEXT NOT NULL,
      record_value TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY(scope, session_key)
    );
    CREATE INDEX IF NOT EXISTS idx_admin_sessions_scope_expires
      ON admin_sessions(scope, expires_at);
  `);
}

function ensureScopedJackpotColumn(column: "log_index" | "block_hash" | "finalized_at_block", definition: string) {
  const columns = db.prepare("PRAGMA table_info(scoped_jackpots)").all() as Array<{ name?: unknown }>;
  if (columns.some((entry) => entry.name === column)) return;
  db.exec(`ALTER TABLE scoped_jackpots ADD COLUMN ${column} ${definition}`);
}

function ensureScopedRewardClaimColumn(column: "win_amount" | "near_miss_amount", definition: string) {
  const columns = db.prepare("PRAGMA table_info(scoped_reward_claims)").all() as Array<{ name?: unknown }>;
  if (columns.some((entry) => entry.name === column)) return;
  db.exec(`ALTER TABLE scoped_reward_claims ADD COLUMN ${column} ${definition}`);
}

function ensureScopedEpochColumn(column: "near_miss_pool" | "near_miss_total_stake", definition: string) {
  const columns = db.prepare("PRAGMA table_info(scoped_epochs)").all() as Array<{ name?: unknown }>;
  if (columns.some((entry) => entry.name === column)) return;
  db.exec(`ALTER TABLE scoped_epochs ADD COLUMN ${column} ${definition}`);
}

const REDUNDANT_SCOPED_INDEXES = [
  "idx_scoped_epochs_scope_epoch",
  "idx_scoped_bets_scope_user_epoch",
  "idx_scoped_bets_scope_epoch",
  "idx_scoped_indexer_block_checkpoints_scope_block",
] as const;

function dropRedundantScopedIndexes() {
  const existing = db.prepare(`
    SELECT name FROM sqlite_master
    WHERE type = 'index'
      AND name IN (
        'idx_scoped_epochs_scope_epoch',
        'idx_scoped_bets_scope_user_epoch',
        'idx_scoped_bets_scope_epoch',
        'idx_scoped_indexer_block_checkpoints_scope_block'
      )
  `).all() as Array<{ name?: unknown }>;
  const existingNames = new Set(existing.map((row) => String(row.name ?? "")));
  for (const indexName of REDUNDANT_SCOPED_INDEXES) {
    if (existingNames.has(indexName)) {
      db.exec(`DROP INDEX IF EXISTS ${indexName}`);
    }
  }
}

configureConnection();
db.exec("PRAGMA journal_mode = WAL;");
bootstrapSchema();
db.exec("BEGIN IMMEDIATE;");
try {
  // Existing databases predate immutable jackpot-log identities and V11.3 near-miss metadata.
  ensureScopedJackpotColumn("log_index", "INTEGER");
  ensureScopedJackpotColumn("block_hash", "TEXT");
  ensureScopedJackpotColumn("finalized_at_block", "INTEGER");
  ensureScopedRewardClaimColumn("win_amount", "TEXT");
  ensureScopedRewardClaimColumn("near_miss_amount", "TEXT");
  ensureScopedEpochColumn("near_miss_pool", "TEXT");
  ensureScopedEpochColumn("near_miss_total_stake", "TEXT");
  dropRedundantScopedIndexes();
  db.exec("COMMIT");
} catch (err) {
  try { db.exec("ROLLBACK"); } catch { /* best effort */ }
  throw err;
}

const shutdownHooks: Array<() => void> = [];

export function registerDbShutdownHook(hook: () => void) {
  shutdownHooks.push(hook);
  return () => {
    const idx = shutdownHooks.indexOf(hook);
    if (idx !== -1) shutdownHooks.splice(idx, 1);
  };
}

export function closeDatabaseGracefully() {
  if (dbShuttingDown) return;
  for (const hook of [...shutdownHooks]) {
    try { hook(); } catch { /* best effort */ }
  }
  dbShuttingDown = true;
  try { db.exec("PRAGMA optimize;"); } catch { /* best effort */ }
  try { (db as unknown as { close?: () => void }).close?.(); } catch { /* best effort */ }
}

export function installDbProcessShutdownHandlers() {
  if (shutdownGlobal.__loreDbShutdownHandlersInstalled) return;
  shutdownGlobal.__loreDbShutdownHandlersInstalled = true;
  // Graceful shutdown: run registered hooks (e.g. lease release) before closing SQLite.
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.once(sig, () => {
      closeDatabaseGracefully();
      process.exit(sig === "SIGINT" ? 130 : 143);
    });
  }
}

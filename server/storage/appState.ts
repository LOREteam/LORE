import { prepareCached } from "../db";
import {
  BOT_SENDER_ADDRESS,
  BOT_SENDER_NAME,
  evaluateBotEpochAnnouncements,
} from "../../app/lib/chatBotAnnouncements";
import {
  type BetStorageRow,
  type ChatMessageRow,
  type ChatProfileRow,
  CURRENT_STORAGE_SCOPE,
  type EpochStorageRow,
  INDEXER_EVENT_PATHS,
  type JackpotStorageRow,
  type JsonMap,
  MAX_CHAT_MESSAGES,
  bumpChatProfileRevision,
  bumpPublicReadModelRevision,
  didStatementChangeRow,
  getEpochMap,
  getMetaBigInt,
  getMetaJsonMap,
  getMetaNumber,
  normalizePageLimit,
  normalizeWallet,
  patchMetaJsonMap,
  runInTransaction,
} from "./core";
import { setLastIndexedBlockInTransaction } from "./globalStats";
import { setMetaBigInt, setMetaNumber } from "./standingOrders";
import {
  getBetRowsByEpochs,
  getIndexerEventMap,
  getJackpotsMap,
  getRecentEpochs,
  getUserBetsMap,
  upsertBets,
  upsertEpochMap,
  upsertIndexerEvents,
  upsertJackpots,
} from "./gameData";

export function getChatMessages(limit = MAX_CHAT_MESSAGES): ChatMessageRow[] {
  const safeLimit = normalizePageLimit(limit, MAX_CHAT_MESSAGES, MAX_CHAT_MESSAGES);
  const rows = prepareCached(`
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
  const insert = prepareCached(`
    INSERT INTO chat_messages(sender, sender_name, sender_avatar, text, timestamp)
    VALUES(?, ?, ?, ?, ?)
  `);
  const trim = prepareCached(`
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
  const row = prepareCached(`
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

export const MAX_CHAT_PROFILES = 2_000;

export function getChatProfiles(wallets?: string[]) {
  const map: Record<string, ChatProfileRow> = {};
  if (wallets && wallets.length === 0) return map;

  if (wallets && wallets.length > 0) {
    const normalized = [...new Set(wallets.map(normalizeWallet).filter(Boolean))];
    if (normalized.length === 0) return map;
    const rows = prepareCached(`
      SELECT wallet, name, avatar, custom_avatar, updated_at
      FROM chat_profiles
      WHERE wallet IN (SELECT value FROM json_each(?))
    `).all(JSON.stringify(normalized)) as Array<Record<string, unknown>>;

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

  const rows = prepareCached(`
    SELECT wallet, name, avatar, custom_avatar, updated_at
    FROM chat_profiles
    ORDER BY updated_at DESC, wallet DESC
    LIMIT ?
  `).all(MAX_CHAT_PROFILES) as Array<Record<string, unknown>>;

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
    const result = prepareCached(`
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
    prepareCached(`
      DELETE FROM chat_profiles
      WHERE wallet NOT IN (
        SELECT wallet
        FROM chat_profiles
        ORDER BY updated_at DESC, wallet DESC
        LIMIT ?
      )
    `).run(MAX_CHAT_PROFILES);
    if (didStatementChangeRow(result)) bumpChatProfileRevision();
  }, "chat_profile");
}

export function hasActiveExpiringLock(name: string, now = Date.now()) {
  const row = prepareCached(`
    SELECT 1 AS active
    FROM ephemeral_locks
    WHERE name = ? AND expires_at > ?
  `).get(name, now);
  return row !== undefined;
}

const CHAT_BOT_ANNOUNCED_EPOCH_META_KEY = "chat:bot:last-announced-epoch:v1";

export function syncBotChatAnnouncements() {
  try {
    const epochs = getRecentEpochs(30);
    const epochKeys = Object.keys(epochs)
      .map((key) => Number.parseInt(key, 10))
      .filter((n) => Number.isSafeInteger(n) && n > 0)
      .sort((a, b) => a - b);
    if (epochKeys.length === 0) return;

    const latestEpoch = epochKeys[epochKeys.length - 1]!;
    const initialCursor = getMetaNumber(CHAT_BOT_ANNOUNCED_EPOCH_META_KEY);
    if (initialCursor !== null && Number.isSafeInteger(initialCursor) && latestEpoch <= initialCursor) {
      return;
    }

    runInTransaction(() => {
      const storedCursor = getMetaNumber(CHAT_BOT_ANNOUNCED_EPOCH_META_KEY);
      const alreadyAnnouncedEpoch =
        storedCursor !== null && Number.isSafeInteger(storedCursor) && storedCursor >= 0
          ? storedCursor
          : Math.max(0, latestEpoch - 1);

      if (latestEpoch <= alreadyAnnouncedEpoch) {
        if (storedCursor === null) {
          setMetaNumber(CHAT_BOT_ANNOUNCED_EPOCH_META_KEY, latestEpoch);
        }
        return;
      }

      const recentEpochsSlice = epochKeys.slice(-25);
      const recentEpochsMap: typeof epochs = {};
      for (const ep of recentEpochsSlice) {
        const key = String(ep);
        if (epochs[key]) recentEpochsMap[key] = epochs[key];
      }
      const bets = getBetRowsByEpochs(recentEpochsSlice);
      const { messages, latestEpoch: nextCursor } = evaluateBotEpochAnnouncements({
        epochs: recentEpochsMap,
        bets,
        alreadyAnnouncedEpoch,
      });

      for (const item of messages) {
        insertChatMessage({
          sender: BOT_SENDER_ADDRESS,
          senderName: BOT_SENDER_NAME,
          senderAvatar: null,
          text: item.text,
          timestamp: item.timestamp,
        });
      }
      if (nextCursor > alreadyAnnouncedEpoch) {
        setMetaNumber(CHAT_BOT_ANNOUNCED_EPOCH_META_KEY, nextCursor);
      }
    }, "chat_bot_announcements");
  } catch {
    // Non-critical bot announcement failure must never interrupt indexer progress
  }
}

export function acquireExpiringLock(name: string, epoch: string, ttlMs: number) {
  const now = Date.now();
  const expiresAt = now + ttlMs;

  return runInTransaction(() => {
    prepareCached("DELETE FROM ephemeral_locks WHERE expires_at <= ?").run(now);

    const current = prepareCached(`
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

    prepareCached(`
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
      ? prepareCached("DELETE FROM ephemeral_locks WHERE name = ? AND epoch = ?").run(name, epoch)
      : prepareCached("DELETE FROM ephemeral_locks WHERE name = ?").run(name);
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
    prepareCached("DELETE FROM admin_sessions WHERE expires_at <= ?").run(now);
    const result = prepareCached(`
      INSERT INTO admin_sessions(scope, session_key, record_value, expires_at)
      VALUES(?, ?, ?, ?)
      ON CONFLICT(scope, session_key) DO NOTHING
    `).run(CURRENT_STORAGE_SCOPE, sessionKey, recordValue, expiresAt);
    return adminSessionStorageChangedOneRow(result);
  }, "admin_session_create");
}

export function readLocalAdminSessionRecord(sessionKey: string, now: number) {
  assertAdminSessionStorageTimestamp(now, "admin session clock");
  const row = prepareCached(`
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

  const result = prepareCached(`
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
  prepareCached(`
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
      prepareCached(`
        DELETE FROM rate_limits
        WHERE reset_at <= ?
      `).run(now);
      lastRateLimitPruneAt = now;
    }

    const current = prepareCached(`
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

    prepareCached(`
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

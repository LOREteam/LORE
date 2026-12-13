const PRESENCE_TTL_MS = 65_000;
const MAX_TRACKED_CLIENTS = 2_000;

const MAX_SESSIONS_PER_BASE_CLIENT = 4;

const PRESENCE_PRUNE_INTERVAL_MS = 5_000;

interface PresenceState {
  clients: Map<string, number>;
  sessionsByBase: Map<string, string[]>;
  streamSubscribers: number;
  lastPrunedAt: number;
}

const globalForPresence = globalThis as typeof globalThis & {
  __loreOnlinePresence?: PresenceState;
};

function getPresenceState(): PresenceState {
  if (!globalForPresence.__loreOnlinePresence) {
    globalForPresence.__loreOnlinePresence = {
      clients: new Map<string, number>(),
      sessionsByBase: new Map<string, string[]>(),
      streamSubscribers: 0,
      lastPrunedAt: 0,
    };
  }
  if (!globalForPresence.__loreOnlinePresence.sessionsByBase) {
    globalForPresence.__loreOnlinePresence.sessionsByBase = new Map<string, string[]>();
  }
  if (typeof globalForPresence.__loreOnlinePresence.lastPrunedAt !== "number") {
    globalForPresence.__loreOnlinePresence.lastPrunedAt = 0;
  }
  return globalForPresence.__loreOnlinePresence;
}

function pruneExpiredClients(state: PresenceState, now: number, force = false): void {
  if (
    !force &&
    state.clients.size <= MAX_TRACKED_CLIENTS &&
    now - state.lastPrunedAt < PRESENCE_PRUNE_INTERVAL_MS
  ) {
    return;
  }
  state.lastPrunedAt = now;
  for (const [key, seenAt] of state.clients.entries()) {
    if (now - seenAt > PRESENCE_TTL_MS) {
      state.clients.delete(key);
    }
  }
  if (state.clients.size > MAX_TRACKED_CLIENTS) {
    const excess = state.clients.size - MAX_TRACKED_CLIENTS;
    let removed = 0;
    for (const key of state.clients.keys()) {
      state.clients.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
  for (const [baseKey, keys] of state.sessionsByBase.entries()) {
    const active = keys.filter((k) => state.clients.has(k));
    if (active.length === 0) {
      state.sessionsByBase.delete(baseKey);
    } else if (active.length !== keys.length) {
      state.sessionsByBase.set(baseKey, active);
    }
  }
}

export function touchOnlinePresence(clientKey: string, now = Date.now()): number {
  const state = getPresenceState();
  if (clientKey) {
    state.clients.set(clientKey, now);
  }
  pruneExpiredClients(state, now);
  return Math.max(1, state.clients.size, state.streamSubscribers);
}

export function touchOnlineSessionPresence(
  baseKey: string,
  sessionId?: string | null,
  now = Date.now(),
): number {
  const state = getPresenceState();
  pruneExpiredClients(state, now);
  const normalizedBase = baseKey.trim();
  const normalizedSid = sessionId?.trim() ?? "";
  if (normalizedBase && normalizedSid) {
    const fullKey = `${normalizedBase}:${normalizedSid}`;
    const existing = state.sessionsByBase.get(normalizedBase) ?? [];
    const nextList = existing.filter((k) => k !== fullKey && state.clients.has(k));
    while (nextList.length >= MAX_SESSIONS_PER_BASE_CLIENT) {
      const evicted = nextList.shift();
      if (evicted) state.clients.delete(evicted);
    }
    nextList.push(fullKey);
    state.sessionsByBase.set(normalizedBase, nextList);
    state.clients.set(fullKey, now);
  } else if (normalizedBase) {
    state.clients.set(normalizedBase, now);
  }
  return Math.max(1, state.clients.size, state.streamSubscribers);
}

export function setLiveStreamSubscriberCount(count: number): void {
  const state = getPresenceState();
  state.streamSubscribers = Math.max(0, Math.floor(count));
}

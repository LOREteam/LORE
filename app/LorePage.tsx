import LineaOreClient from "./LineaOreClient";
import {
  buildStoredLiveStateBootstrap,
  getLiveStatePayloadWithSnapshotFallback,
  loadLiveStateSnapshot,
  type LiveStatePayload,
} from "./api/live-state/shared";
import {
  getRecentWinsPayloadForRender,
  loadRecentWinsSnapshot,
  saveRecentWinsSnapshot,
} from "./api/recent-wins/data";
import type { TabId } from "./lib/types";

const PAGE_LIVE_STATE_CACHE_MS = 4_000;
const PAGE_LIVE_STATE_RENDER_WAIT_MS = 1_200;
const PAGE_RECENT_WINS_RENDER_WAIT_MS = 1_200;
const MAX_TIMER_DELAY_MS = 2_147_483_647;

type CachedInitialLiveState = {
  payload: LiveStatePayload | null;
  expiresAt: number;
};

type CachedInitialRecentWins = {
  wins: RecentWin[];
  expiresAt: number;
};

type RecentWin = Awaited<ReturnType<typeof getRecentWinsPayloadForRender>>["wins"][number];

const PAGE_RECENT_WINS_CACHE_MS = 4_000;

let initialLiveStateCache: CachedInitialLiveState | null = null;
let initialLiveStateInflight: Promise<LiveStatePayload | null> | null = null;
let initialRecentWinsCache: CachedInitialRecentWins | null = null;
let initialRecentWinsInflight: Promise<RecentWin[]> | null = null;

function sanitizeInitialLiveState(payload: LiveStatePayload | null): LiveStatePayload | null {
  if (!payload) return null;
  return JSON.parse(
    JSON.stringify(payload, (_key, value) => (typeof value === "bigint" ? value.toString() : value)),
  ) as LiveStatePayload;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMER_DELAY_MS) {
    promise.catch(() => {});
    return Promise.resolve(null);
  }

  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  return Promise.race<T | null>([
    promise,
    new Promise<null>((resolve) => {
      timeoutId = setTimeout(() => resolve(null), timeoutMs);
    }),
  ]).finally(() => {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  });
}

function startInitialLiveStateRefresh() {
  if (!initialLiveStateInflight) {
    initialLiveStateInflight = getLiveStatePayloadWithSnapshotFallback()
      .then((payload) => {
        const sanitizedPayload = sanitizeInitialLiveState(payload);
        initialLiveStateCache = {
          payload: sanitizedPayload,
          expiresAt: Date.now() + PAGE_LIVE_STATE_CACHE_MS,
        };
        return sanitizedPayload;
      })
      .catch(() => {
        const previousPayload = initialLiveStateCache?.payload ?? null;
        initialLiveStateCache = {
          payload: previousPayload,
          expiresAt: Date.now() + (previousPayload ? PAGE_LIVE_STATE_CACHE_MS : 1_000),
        };
        return previousPayload;
      })
      .finally(() => {
        initialLiveStateInflight = null;
      });
  }

  return initialLiveStateInflight;
}

async function getInitialLiveState() {
  const now = Date.now();
  if (initialLiveStateCache && initialLiveStateCache.expiresAt > now) {
    return initialLiveStateCache.payload;
  }

  const persistedSnapshot = sanitizeInitialLiveState(
    loadLiveStateSnapshot(Number.POSITIVE_INFINITY) ?? buildStoredLiveStateBootstrap(),
  );
  if (persistedSnapshot) {
    initialLiveStateCache = {
      payload: persistedSnapshot,
      expiresAt: now + PAGE_LIVE_STATE_CACHE_MS,
    };
    void startInitialLiveStateRefresh();
    return persistedSnapshot;
  }

  if (initialLiveStateCache) {
    void startInitialLiveStateRefresh();
    return initialLiveStateCache.payload;
  }

  const payload = await withTimeout(startInitialLiveStateRefresh(), PAGE_LIVE_STATE_RENDER_WAIT_MS);
  return payload;
}

function startInitialRecentWinsRefresh() {
  if (!initialRecentWinsInflight) {
    initialRecentWinsInflight = getRecentWinsPayloadForRender()
      .then((payload) => {
        saveRecentWinsSnapshot(payload);
        initialRecentWinsCache = {
          wins: payload.wins,
          expiresAt: Date.now() + PAGE_RECENT_WINS_CACHE_MS,
        };
        return payload.wins;
      })
      .catch(() => {
        const previousWins = initialRecentWinsCache?.wins ?? [];
        initialRecentWinsCache = {
          wins: previousWins,
          expiresAt: Date.now() + (previousWins.length > 0 ? PAGE_RECENT_WINS_CACHE_MS : 1_000),
        };
        return previousWins;
      })
      .finally(() => {
        initialRecentWinsInflight = null;
      });
  }
  return initialRecentWinsInflight;
}

async function getInitialRecentWins() {
  const now = Date.now();
  if (initialRecentWinsCache && initialRecentWinsCache.expiresAt > now) {
    return initialRecentWinsCache.wins;
  }

  const snapshot = loadRecentWinsSnapshot();
  if (snapshot) {
    initialRecentWinsCache = {
      wins: snapshot.wins,
      expiresAt: now + PAGE_RECENT_WINS_CACHE_MS,
    };
    void startInitialRecentWinsRefresh();
    return snapshot.wins;
  }

  if (initialRecentWinsCache) {
    void startInitialRecentWinsRefresh();
    return initialRecentWinsCache.wins;
  }

  const wins = await withTimeout(
    startInitialRecentWinsRefresh(),
    PAGE_RECENT_WINS_RENDER_WAIT_MS,
  );
  return wins ?? [];
}

export async function LorePage({ initialTab = "hub" }: { initialTab?: TabId } = {}) {
  const [initialLiveState, initialRecentWins] = await Promise.all([
    getInitialLiveState(),
    getInitialRecentWins(),
  ]);
  return (
    <LineaOreClient
      initialLiveState={initialLiveState}
      initialNowMs={Date.now()}
      initialRecentWins={initialRecentWins}
      initialTab={initialTab}
    />
  );
}

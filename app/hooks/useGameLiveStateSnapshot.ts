"use client";

import { log } from "../lib/logger";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { APP_CHAIN_ID, CONTRACT_ADDRESS, GRID_SIZE } from "../lib/constants";
import { readJsonResponse } from "../lib/readJsonResponse";
import { EpochTuple } from "./useGameData.helpers";

export interface LiveStateApiResponse {
  currentEpoch?: string | null;
  epochEndTime?: string | null;
  currentBlock?: string | null;
  epochEndBlock?: string | null;
  epochBlocks?: string | null;
  pendingEpochBlocks?: string | null;
  pendingEpochBlocksEta?: string | null;
  jackpotInfo?: string[] | null;
  surgeActiveRounds?: string | null;
  grandActiveRounds?: string | null;
  rolloverPool?: string | null;
  currentEpochData?: [string, string, string, boolean, boolean, boolean] | null;
  previousEpoch?: string | null;
  previousEpochData?: [string, string, string, boolean, boolean, boolean] | null;
  tileData?: { pools?: string[] | null; users?: string[] | null } | null;
  tileUserCounts?: number[] | null;
  indexedTilePools?: string[] | null;
  epochDuration?: string | null;
  pendingEpochDuration?: string | null;
  pendingEpochDurationEta?: string | null;
  pendingEpochDurationEffectiveFromEpoch?: string | null;
  fetchedAt?: number;
}

interface UseGameLiveStateSnapshotOptions {
  initialSnapshot?: LiveStateApiResponse | null;
  isPageVisible: boolean;
  forceLiveContractReads?: boolean;
}

const LIVE_STATE_FALLBACK_POLL_MS = 20_000;
const LIVE_STATE_SSE_FRESH_MS = 15_000;
const LIVE_STATE_FETCH_TIMEOUT_MS = 10_000;
const LIVE_STATE_SNAPSHOT_MAX_AGE_MS = 2 * 60 * 1000;
const LIVE_STATE_SNAPSHOT_MAX_FUTURE_SKEW_MS = 5_000;
const LIVE_STATE_BOOT_TIMEOUT_MS = 2_500;
const LIVE_READ_DEFER_MS = 1_200;
const LIVE_STATE_CACHE_WRITE_MIN_MS = 60_000;
const LIVE_STATE_SSE_BACKOFF_INITIAL_MS = 3_000;
const LIVE_STATE_SSE_BACKOFF_MAX_MS = 30_000;
const LIVE_STATE_DISPOSE_ABORT_REASON = "live-state-effect-disposed";
const LIVE_STATE_TIMEOUT_ABORT_REASON = "live-state-request-timeout";

export function getLiveStateSnapshotKey() {
  return `lore:live-state-snapshot:v1:${APP_CHAIN_ID}:${CONTRACT_ADDRESS.toLowerCase()}`;
}

function normalizeLiveStateSnapshotTimestamp(value: unknown, now = Date.now()) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) return null;
  if (typeof now !== "number" || !Number.isSafeInteger(now) || now < 0) return null;
  if (value - now > LIVE_STATE_SNAPSHOT_MAX_FUTURE_SKEW_MS) return null;
  return value;
}

export function isLiveStateSnapshotFresh(fetchedAt: unknown, now = Date.now()): boolean {
  const normalizedFetchedAt = normalizeLiveStateSnapshotTimestamp(fetchedAt, now);
  if (normalizedFetchedAt === null) return false;
  if (now - normalizedFetchedAt < 0) return true;
  return now - normalizedFetchedAt <= LIVE_STATE_SNAPSHOT_MAX_AGE_MS;
}

export function getLiveStateFailurePollIntervalCount(consecutiveFailures: number): number {
  const failures = Number.isSafeInteger(consecutiveFailures) && consecutiveFailures > 0
    ? consecutiveFailures
    : 0;
  return 1 + Math.min(Math.max(failures - 2, 0), 3);
}

export function shouldDisableLiveContractReadsAfterRecovery(
  forceLiveContractReads: boolean,
  consecutiveSuccesses: number,
): boolean {
  return (
    !forceLiveContractReads &&
    Number.isSafeInteger(consecutiveSuccesses) &&
    consecutiveSuccesses >= 2
  );
}

export function shouldPollLiveStateFallback(
  sseConnected: boolean,
  lastSseMessageAt: number,
  now = Date.now(),
  freshWindowMs = LIVE_STATE_SSE_FRESH_MS,
): boolean {
  if (!sseConnected) return true;
  if (!Number.isFinite(lastSseMessageAt) || lastSseMessageAt <= 0) return true;
  return now - lastSseMessageAt >= freshWindowMs;
}

export async function fetchLiveStateSnapshotResponse(
  signal: AbortSignal,
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = fetch,
) {
  const response = await fetchImpl("/api/live-state", { cache: "no-store", signal });
  if (!response.ok) throw new Error(`Live state request failed (HTTP ${response.status})`);
  const payload = await readJsonResponse<LiveStateApiResponse>(response);
  if (!payload) throw new Error(`Live state returned empty JSON (HTTP ${response.status})`);
  return payload;
}

export function loadLiveStateSnapshot(): LiveStateApiResponse | null {
  if (typeof window === "undefined") return null;
  const storageKey = getLiveStateSnapshotKey();
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LiveStateApiResponse;
    if (!parsed || !isLiveStateSnapshotFresh(parsed.fetchedAt)) {
      window.localStorage.removeItem(storageKey);
      return null;
    }
    return parsed;
  } catch {
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // ignore snapshot cleanup failures
    }
    return null;
  }
}

function getSnapshotSignature(snapshot: LiveStateApiResponse | null) {
  if (!snapshot) return "";
  try {
    const { fetchedAt, ...stableSnapshot } = snapshot;
    void fetchedAt;
    return JSON.stringify(stableSnapshot);
  } catch {
    return "";
  }
}

function getCachePersistenceSignature(snapshot: LiveStateApiResponse | null) {
  if (!snapshot) return "";
  try {
    const { fetchedAt, currentBlock, ...persistableSnapshot } = snapshot;
    void fetchedAt;
    void currentBlock;
    return JSON.stringify(persistableSnapshot);
  } catch {
    return "";
  }
}

function toBigIntOrNull(value?: string | null) {
  if (!value) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

function toSafeNonNegativeIntOrNull(value?: string | number | null): number | null {
  if (value == null) return null;
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = BigInt(trimmed);
  return parsed <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(parsed) : null;
}

function toBigIntArray(values?: string[] | null) {
  if (!values) return null;
  const parsed: bigint[] = [];
  for (const value of values) {
    try {
      parsed.push(BigInt(value));
    } catch {
      return null;
    }
  }
  return parsed;
}

export function hasLiveStateGridLength<T>(values: T[] | null | undefined): values is T[] {
  return Array.isArray(values) && values.length === GRID_SIZE;
}

function shallowEqualArray<T>(
  left: readonly T[] | null | undefined,
  right: readonly T[] | null | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (!Object.is(left[index], right[index])) return false;
  }
  return true;
}

export function useGameLiveStateSnapshot(options: UseGameLiveStateSnapshotOptions) {
  const { initialSnapshot = null, isPageVisible, forceLiveContractReads = false } = options;
  const [snapshotState, setSnapshotState] = useState(() => {
    const snapshot = initialSnapshot;
    return {
      snapshot,
      bootstrapPending: snapshot == null,
      liveContractReadsEnabled: false,
    };
  });
  const snapshotSignature = useMemo(
    () => getSnapshotSignature(snapshotState.snapshot),
    [snapshotState.snapshot],
  );
  const snapshotSignatureRef = useRef(snapshotSignature);
  const cacheSignatureRef = useRef(getCachePersistenceSignature(snapshotState.snapshot));
  const lastPersistedEpochRef = useRef<string | null>(snapshotState.snapshot?.currentEpoch ?? null);
  const lastCacheWriteAtRef = useRef(
    typeof initialSnapshot?.fetchedAt === "number" ? initialSnapshot.fetchedAt : 0,
  );
  const serverLiveState = snapshotState.snapshot;
  const liveContractReadsEnabled = snapshotState.liveContractReadsEnabled;
  const liveStateBootstrapPending = snapshotState.bootstrapPending;

  const bootstrapPendingRef = useRef(snapshotState.bootstrapPending);
  bootstrapPendingRef.current = snapshotState.bootstrapPending;
  const forceLiveContractReadsRef = useRef(forceLiveContractReads);
  forceLiveContractReadsRef.current = forceLiveContractReads;

  useEffect(() => {
    snapshotSignatureRef.current = snapshotSignature;
  }, [snapshotSignature]);

  useLayoutEffect(() => {
    setSnapshotState((current) => {
      if (current.snapshot) {
        return current;
      }
      const snapshot = initialSnapshot ?? loadLiveStateSnapshot();
      if (!snapshot) {
        return current;
      }
      lastCacheWriteAtRef.current =
        typeof snapshot.fetchedAt === "number" ? snapshot.fetchedAt : lastCacheWriteAtRef.current;
      return {
        snapshot,
        bootstrapPending: false,
        liveContractReadsEnabled: false,
      };
    });
  }, [initialSnapshot]);

  useEffect(() => {
    if (liveContractReadsEnabled) return;
    if (forceLiveContractReads) {
      setSnapshotState((current) =>
        current.liveContractReadsEnabled ? current : { ...current, liveContractReadsEnabled: true },
      );
      return;
    }
    if (snapshotState.snapshot != null && !snapshotState.bootstrapPending) return;
    const timeoutMs =
      snapshotState.snapshot == null && snapshotState.bootstrapPending
        ? LIVE_STATE_BOOT_TIMEOUT_MS
        : LIVE_READ_DEFER_MS;
    const timeoutId = window.setTimeout(() => {
      setSnapshotState((current) =>
        current.liveContractReadsEnabled ? current : { ...current, liveContractReadsEnabled: true },
      );
    }, timeoutMs);
    return () => window.clearTimeout(timeoutId);
  }, [forceLiveContractReads, liveContractReadsEnabled, snapshotState.bootstrapPending, snapshotState.snapshot]);

  useEffect(() => {
    if (!isPageVisible) return;
    const controller = new AbortController();
    let consecutiveFailures = 0;
    let consecutiveSuccesses = 0;
    let pollIntervalsSinceAttempt = 0;
    let requestInFlight = false;
    let sseConnected = false;
    let lastSseMessageAt = 0;
    let sseFailureCount = 0;
    let eventSource: EventSource | null = null;
    let sseReconnectTimer: number | null = null;

    const persistSnapshotIfDue = (payload: LiveStateApiResponse) => {
      const now = Date.now();
      const nextCacheSignature = getCachePersistenceSignature(payload);
      const epochChanged =
        typeof payload.currentEpoch === "string" &&
        payload.currentEpoch !== lastPersistedEpochRef.current;
      const intervalElapsed = now - lastCacheWriteAtRef.current >= LIVE_STATE_CACHE_WRITE_MIN_MS;
      const materialChange =
        nextCacheSignature !== cacheSignatureRef.current &&
        now - lastCacheWriteAtRef.current >= 15_000;
      if (!epochChanged && !intervalElapsed && !materialChange) return;
      cacheSignatureRef.current = nextCacheSignature;
      lastPersistedEpochRef.current = payload.currentEpoch ?? lastPersistedEpochRef.current;
      try {
        window.localStorage.setItem(getLiveStateSnapshotKey(), JSON.stringify(payload));
        lastCacheWriteAtRef.current = now;
      } catch {
        // Ignore storage quota/privacy mode failures.
      }
    };

    const applyIncomingPayload = (payload: LiveStateApiResponse) => {
      consecutiveFailures = 0;
      consecutiveSuccesses += 1;
      const disableLiveReads = shouldDisableLiveContractReadsAfterRecovery(
        forceLiveContractReadsRef.current,
        consecutiveSuccesses,
      );
      const nextSignature = getSnapshotSignature(payload);
      if (nextSignature !== snapshotSignatureRef.current) {
        snapshotSignatureRef.current = nextSignature;
        setSnapshotState((current) => ({
          snapshot: payload,
          bootstrapPending: false,
          liveContractReadsEnabled: disableLiveReads ? false : current.liveContractReadsEnabled,
        }));
        persistSnapshotIfDue(payload);
      } else {
        persistSnapshotIfDue(payload);
        setSnapshotState((current) => {
          const nextLiveReadsEnabled = disableLiveReads ? false : current.liveContractReadsEnabled;
          if (!current.bootstrapPending && nextLiveReadsEnabled === current.liveContractReadsEnabled) return current;
          return {
            ...current,
            bootstrapPending: false,
            liveContractReadsEnabled: nextLiveReadsEnabled,
          };
        });
      }
    };

    const fetchLiveState = async () => {
      if (requestInFlight) return;
      pollIntervalsSinceAttempt = 0;
      requestInFlight = true;
      const requestController = new AbortController();
      const abortRequest = () => requestController.abort(LIVE_STATE_DISPOSE_ABORT_REASON);
      const timeoutId = window.setTimeout(
        () => requestController.abort(LIVE_STATE_TIMEOUT_ABORT_REASON),
        LIVE_STATE_FETCH_TIMEOUT_MS,
      );
      controller.signal.addEventListener("abort", abortRequest, { once: true });
      const enableLiveReadsAfterFailure = () => {
        if (consecutiveFailures < 2) return;
        setSnapshotState((current) =>
          current.liveContractReadsEnabled ? current : { ...current, liveContractReadsEnabled: true },
        );
      };

      try {
        const payload = await fetchLiveStateSnapshotResponse(requestController.signal);
        if (controller.signal.aborted || requestController.signal.aborted) return;
        applyIncomingPayload(payload);
      } catch (err) {
        if (
          controller.signal.aborted ||
          requestController.signal.reason === LIVE_STATE_DISPOSE_ABORT_REASON
        ) {
          return;
        }
        consecutiveFailures++;
        consecutiveSuccesses = 0;
        enableLiveReadsAfterFailure();
        if (consecutiveFailures <= 2) {
          log.warn("LiveState", "fetch failed", {
            message:
              requestController.signal.reason === LIVE_STATE_TIMEOUT_ABORT_REASON
                ? `request timed out after ${LIVE_STATE_FETCH_TIMEOUT_MS}ms`
                : err instanceof Error ? err.message : String(err),
          });
        }
        setSnapshotState((current) => ({
          ...current,
          bootstrapPending: false,
        }));
      } finally {
        window.clearTimeout(timeoutId);
        controller.signal.removeEventListener("abort", abortRequest);
        requestInFlight = false;
      }
    };

    const closeEventSource = () => {
      if (eventSource) {
        try {
          eventSource.close();
        } catch {
          // ignore close errors
        }
        eventSource = null;
      }
    };

    const scheduleSseReconnect = () => {
      if (controller.signal.aborted || sseReconnectTimer !== null) return;
      const exponent = Math.min(Math.max(0, sseFailureCount - 1), 4);
      const backoffMs = Math.min(
        LIVE_STATE_SSE_BACKOFF_MAX_MS,
        LIVE_STATE_SSE_BACKOFF_INITIAL_MS * 2 ** exponent,
      );
      sseReconnectTimer = window.setTimeout(() => {
        sseReconnectTimer = null;
        if (!controller.signal.aborted) {
          connectEventSource();
        }
      }, backoffMs);
    };

    const connectEventSource = () => {
      if (typeof EventSource === "undefined" || controller.signal.aborted) return;
      closeEventSource();
      try {
        const nextSource = new EventSource("/api/live-stream");
        eventSource = nextSource;
        nextSource.addEventListener("open", () => {
          if (controller.signal.aborted || eventSource !== nextSource) return;
          sseConnected = true;
          sseFailureCount = 0;
        });
        nextSource.addEventListener("live-state", (event) => {
          if (controller.signal.aborted || eventSource !== nextSource) return;
          try {
            const parsed = JSON.parse((event as MessageEvent<string>).data) as LiveStateApiResponse;
            if (!parsed || typeof parsed !== "object") return;
            sseConnected = true;
            sseFailureCount = 0;
            lastSseMessageAt = Date.now();
            applyIncomingPayload(parsed);
          } catch {
            // ignore malformed SSE frame
          }
        });
        nextSource.addEventListener("head", (event) => {
          if (controller.signal.aborted || eventSource !== nextSource) return;
          try {
            const parsed = JSON.parse((event as MessageEvent<string>).data) as {
              currentBlock?: string | null;
              fetchedAt?: number;
            };
            if (!parsed || typeof parsed !== "object" || typeof parsed.currentBlock !== "string") return;
            sseConnected = true;
            sseFailureCount = 0;
            lastSseMessageAt = Date.now();
            setSnapshotState((current) => {
              if (!current.snapshot || current.snapshot.currentBlock === parsed.currentBlock) {
                return current;
              }
              return {
                ...current,
                snapshot: {
                  ...current.snapshot,
                  currentBlock: parsed.currentBlock,
                  ...(typeof parsed.fetchedAt === "number" ? { fetchedAt: parsed.fetchedAt } : {}),
                },
              };
            });
          } catch {
            // ignore malformed head frame
          }
        });
        nextSource.addEventListener("error", () => {
          if (controller.signal.aborted || eventSource !== nextSource) return;
          sseConnected = false;
          sseFailureCount += 1;
          closeEventSource();
          scheduleSseReconnect();
        });
      } catch {
        sseConnected = false;
        sseFailureCount += 1;
        scheduleSseReconnect();
      }
    };

    connectEventSource();

    if (bootstrapPendingRef.current || typeof EventSource === "undefined") {
      void fetchLiveState();
    }
    const intervalId = window.setInterval(() => {
      if (!shouldPollLiveStateFallback(sseConnected, lastSseMessageAt)) return;
      // Back off failed reads by at most three intervals, but always retry.
      pollIntervalsSinceAttempt += 1;
      if (pollIntervalsSinceAttempt < getLiveStateFailurePollIntervalCount(consecutiveFailures)) return;
      void fetchLiveState();
    }, LIVE_STATE_FALLBACK_POLL_MS);
    return () => {
      controller.abort(LIVE_STATE_DISPOSE_ABORT_REASON);
      if (sseReconnectTimer !== null) {
        window.clearTimeout(sseReconnectTimer);
        sseReconnectTimer = null;
      }
      closeEventSource();
      window.clearInterval(intervalId);
    };
  }, [isPageVisible]);

  const fallbackCurrentEpoch = useMemo(
    () => toBigIntOrNull(serverLiveState?.currentEpoch ?? null),
    [serverLiveState?.currentEpoch],
  );
  const fallbackEpochEndTime = useMemo(
    () => toBigIntOrNull(serverLiveState?.epochEndTime ?? null),
    [serverLiveState?.epochEndTime],
  );
  const fallbackCurrentBlock = useMemo(
    () => toBigIntOrNull(serverLiveState?.currentBlock ?? null),
    [serverLiveState?.currentBlock],
  );
  const fallbackEpochEndBlock = useMemo(
    () => toBigIntOrNull(serverLiveState?.epochEndBlock ?? null),
    [serverLiveState?.epochEndBlock],
  );
  const fallbackEpochBlocks = useMemo(
    () => toBigIntOrNull(serverLiveState?.epochBlocks ?? null),
    [serverLiveState?.epochBlocks],
  );
  const fallbackPendingEpochBlocks = useMemo(
    () => toBigIntOrNull(serverLiveState?.pendingEpochBlocks ?? null),
    [serverLiveState?.pendingEpochBlocks],
  );
  const fallbackPendingEpochBlocksEta = useMemo(
    () => toBigIntOrNull(serverLiveState?.pendingEpochBlocksEta ?? null),
    [serverLiveState?.pendingEpochBlocksEta],
  );
  const prevJackpotInfoRawRef = useRef<[bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint] | null>(null);
  const fallbackJackpotInfoRaw = useMemo(() => {
    const tuple = serverLiveState?.jackpotInfo;
    if (!tuple || tuple.length !== 8) {
      prevJackpotInfoRawRef.current = null;
      return null;
    }
    const parsed = toBigIntArray(tuple);
    if (!parsed || parsed.length !== 8) {
      prevJackpotInfoRawRef.current = null;
      return null;
    }
    const next = parsed as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint];
    if (shallowEqualArray(prevJackpotInfoRawRef.current, next)) {
      return prevJackpotInfoRawRef.current;
    }
    prevJackpotInfoRawRef.current = next;
    return next;
  }, [serverLiveState?.jackpotInfo]);
  const fallbackSurgeActiveRounds = useMemo(
    () => toSafeNonNegativeIntOrNull(serverLiveState?.surgeActiveRounds ?? null),
    [serverLiveState?.surgeActiveRounds],
  );
  const fallbackGrandActiveRounds = useMemo(
    () => toSafeNonNegativeIntOrNull(serverLiveState?.grandActiveRounds ?? null),
    [serverLiveState?.grandActiveRounds],
  );
  const fallbackRolloverPoolRaw = useMemo(
    () => toBigIntOrNull(serverLiveState?.rolloverPool ?? null),
    [serverLiveState?.rolloverPool],
  );
  const prevCurrentEpochDataRef = useRef<EpochTuple | null>(null);
  const fallbackCurrentEpochData = useMemo(() => {
    const tuple = serverLiveState?.currentEpochData;
    if (!tuple) {
      prevCurrentEpochDataRef.current = null;
      return null;
    }
    const totalPool = toBigIntOrNull(tuple[0]);
    const rewardPool = toBigIntOrNull(tuple[1]);
    const winningTile = toBigIntOrNull(tuple[2]);
    if (totalPool == null || rewardPool == null || winningTile == null) {
      prevCurrentEpochDataRef.current = null;
      return null;
    }
    const next: EpochTuple = [
      totalPool,
      rewardPool,
      winningTile,
      Boolean(tuple[3]),
      Boolean(tuple[4]),
      Boolean(tuple[5]),
    ];
    if (shallowEqualArray(prevCurrentEpochDataRef.current, next)) {
      return prevCurrentEpochDataRef.current;
    }
    prevCurrentEpochDataRef.current = next;
    return next;
  }, [serverLiveState?.currentEpochData]);
  const fallbackPreviousEpoch = useMemo(
    () => toBigIntOrNull(serverLiveState?.previousEpoch ?? null),
    [serverLiveState?.previousEpoch],
  );
  const prevPreviousEpochDataRef = useRef<EpochTuple | null>(null);
  const fallbackPreviousEpochData = useMemo(() => {
    const tuple = serverLiveState?.previousEpochData;
    if (!tuple) {
      prevPreviousEpochDataRef.current = null;
      return null;
    }
    const totalPool = toBigIntOrNull(tuple[0]);
    const rewardPool = toBigIntOrNull(tuple[1]);
    const winningTile = toBigIntOrNull(tuple[2]);
    if (totalPool == null || rewardPool == null || winningTile == null) {
      prevPreviousEpochDataRef.current = null;
      return null;
    }
    const next: EpochTuple = [
      totalPool,
      rewardPool,
      winningTile,
      Boolean(tuple[3]),
      Boolean(tuple[4]),
      Boolean(tuple[5]),
    ];
    if (shallowEqualArray(prevPreviousEpochDataRef.current, next)) {
      return prevPreviousEpochDataRef.current;
    }
    prevPreviousEpochDataRef.current = next;
    return next;
  }, [serverLiveState?.previousEpochData]);
  const prevTileDataRef = useRef<[bigint[], bigint[]] | null>(null);
  const fallbackTileData = useMemo(() => {
    const tileData = serverLiveState?.tileData;
    if (!tileData) {
      prevTileDataRef.current = null;
      return null;
    }
    if (!hasLiveStateGridLength(tileData.pools ?? null) || !hasLiveStateGridLength(tileData.users ?? null)) {
      prevTileDataRef.current = null;
      return null;
    }
    const pools = toBigIntArray(tileData.pools ?? null);
    const users = toBigIntArray(tileData.users ?? null);
    if (!pools || !users) {
      prevTileDataRef.current = null;
      return null;
    }
    const prev = prevTileDataRef.current;
    const stablePools = prev && shallowEqualArray(prev[0], pools) ? prev[0] : pools;
    const stableUsers = prev && shallowEqualArray(prev[1], users) ? prev[1] : users;
    if (prev && prev[0] === stablePools && prev[1] === stableUsers) {
      return prev;
    }
    const next: [bigint[], bigint[]] = [stablePools, stableUsers];
    prevTileDataRef.current = next;
    return next;
  }, [serverLiveState?.tileData]);
  const prevTileUserCountsRef = useRef<number[] | null>(null);
  const fallbackTileUserCounts = useMemo(() => {
    const counts = serverLiveState?.tileUserCounts ?? null;
    if (!hasLiveStateGridLength(counts)) {
      prevTileUserCountsRef.current = null;
      return null;
    }
    const next = counts.slice(0, 25).map((value) => {
      const count = Number(value);
      return Number.isFinite(count) && count >= 0 ? count : 0;
    });
    if (shallowEqualArray(prevTileUserCountsRef.current, next)) {
      return prevTileUserCountsRef.current;
    }
    prevTileUserCountsRef.current = next;
    return next;
  }, [serverLiveState?.tileUserCounts]);
  const prevIndexedTilePoolsRef = useRef<bigint[] | null>(null);
  const fallbackIndexedTilePools = useMemo(() => {
    const indexedTilePools = serverLiveState?.indexedTilePools ?? null;
    if (!hasLiveStateGridLength(indexedTilePools)) {
      prevIndexedTilePoolsRef.current = null;
      return null;
    }
    const next = toBigIntArray(indexedTilePools);
    if (!next) {
      prevIndexedTilePoolsRef.current = null;
      return null;
    }
    if (shallowEqualArray(prevIndexedTilePoolsRef.current, next)) {
      return prevIndexedTilePoolsRef.current;
    }
    prevIndexedTilePoolsRef.current = next;
    return next;
  }, [serverLiveState?.indexedTilePools]);
  const fallbackEpochDuration = useMemo(
    () => toBigIntOrNull(serverLiveState?.epochDuration ?? null),
    [serverLiveState?.epochDuration],
  );
  const fallbackPendingEpochDuration = useMemo(
    () => toBigIntOrNull(serverLiveState?.pendingEpochDuration ?? null),
    [serverLiveState?.pendingEpochDuration],
  );
  const fallbackPendingEpochDurationEta = useMemo(
    () => toBigIntOrNull(serverLiveState?.pendingEpochDurationEta ?? null),
    [serverLiveState?.pendingEpochDurationEta],
  );
  const fallbackPendingEpochDurationEffectiveFromEpoch = useMemo(
    () => toBigIntOrNull(serverLiveState?.pendingEpochDurationEffectiveFromEpoch ?? null),
    [serverLiveState?.pendingEpochDurationEffectiveFromEpoch],
  );

  return useMemo(
    () => ({
      serverLiveState,
      liveContractReadsEnabled,
      liveStateBootstrapPending,
      fallbackCurrentEpoch,
      fallbackEpochEndTime,
      fallbackCurrentBlock,
      fallbackEpochEndBlock,
      fallbackEpochBlocks,
      fallbackPendingEpochBlocks,
      fallbackPendingEpochBlocksEta,
      fallbackJackpotInfoRaw,
      fallbackSurgeActiveRounds,
      fallbackGrandActiveRounds,
      fallbackRolloverPoolRaw,
      fallbackCurrentEpochData,
      fallbackPreviousEpoch,
      fallbackPreviousEpochData,
      fallbackTileData,
      fallbackTileUserCounts,
      fallbackIndexedTilePools,
      fallbackEpochDuration,
      fallbackPendingEpochDuration,
      fallbackPendingEpochDurationEta,
      fallbackPendingEpochDurationEffectiveFromEpoch,
    }),
    [
      serverLiveState,
      liveContractReadsEnabled,
      liveStateBootstrapPending,
      fallbackCurrentEpoch,
      fallbackEpochEndTime,
      fallbackCurrentBlock,
      fallbackEpochEndBlock,
      fallbackEpochBlocks,
      fallbackPendingEpochBlocks,
      fallbackPendingEpochBlocksEta,
      fallbackJackpotInfoRaw,
      fallbackSurgeActiveRounds,
      fallbackGrandActiveRounds,
      fallbackRolloverPoolRaw,
      fallbackCurrentEpochData,
      fallbackPreviousEpoch,
      fallbackPreviousEpochData,
      fallbackTileData,
      fallbackTileUserCounts,
      fallbackIndexedTilePools,
      fallbackEpochDuration,
      fallbackPendingEpochDuration,
      fallbackPendingEpochDurationEta,
      fallbackPendingEpochDurationEffectiveFromEpoch,
    ],
  );
}

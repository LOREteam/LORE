import { decodeEventLog, getAbiItem } from "viem";
import {
  GAME_ABI as GENERATED_LIVE_STATE_ABI,
  GAME_EVENTS_ABI as LIVE_STATE_EVENTS_ABI,
} from "../../../config/generated/lineaOreV11Abi";
import { buildV11JackpotTuple, normalizeV11EpochTuple } from "../../lib/v11Adapters";
import {
  publicClient,
  CONTRACT_ADDRESS,
  CONTRACT_DEPLOY_BLOCK,
  isSafePositiveInteger,
} from "../_lib/dataBridge";
import {
  isRpcLogRangeLimitError,
  resolveReducedRpcLogChunk,
} from "../_lib/rpcLogRange";
import { parseLineaAmountWei } from "../../lib/tokenAmountMath";
import {
  LIVE_STATE_LOG_SCAN_CHUNK,
  buildLiveStateWithSnapshotFallback,
  isFreshLiveStateSnapshotMemoryEntry,
  isFreshLiveStateSnapshotSavedAt,
  normalizeLiveStateSnapshotMaxAge,
  normalizeLiveStateSnapshotSavedAt,
  parseLiveStateChainEpoch,
  parseLiveStateChainTileId,
  parseLiveStateStoredBlock,
  planLiveStateLogScanWindow,
  withLiveStateTimeout,
} from "./runtimePolicy";
import {
  getActiveStandingOrdersForEpoch,
  getBetJackpotContributionsWeiAfterBlocks,
  getEpochMapByIds,
  getEpochTileSummary,
  getMetaBigInt,
  getMetaJson,
  getMetaNumber,
  getRecentJackpots,
  setMetaJson,
} from "../../../server/storage";

const LIVE_STATE_RPC_TIMEOUT_MS = 15_000;
const LIVE_STATE_TILE_USER_COUNTS_TIMEOUT_MS = 3_000;
const LIVE_STATE_LOG_SCAN_MIN_CHUNK = 50n;
const LIVE_STATE_TILE_USER_SCAN_MAX_BLOCK_QUERIES = 80_000n;
const LIVE_STATE_TILE_USER_SCAN_MAX_RPC_CALLS = 16;
const LIVE_STATE_TILE_USER_SCAN_MAX_LOGS = 10_000;
const LIVE_STATE_SNAPSHOT_META_KEY = "snapshot:live-state:v1";
const LIVE_STATE_SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export const LIVE_STATE_ABI = GENERATED_LIVE_STATE_ABI;
const BATCH_BET_PLACED_EVENT = getAbiItem({
  abi: LIVE_STATE_EVENTS_ABI,
  name: "BatchBetPlaced",
});

export type LiveStatePayload = {
  currentEpoch: string;
  epochEndTime: string | null;
  currentBlock?: string | null;
  epochEndBlock?: string | null;
  epochBlocks?: string | null;
  pendingEpochBlocks?: string | null;
  pendingEpochBlocksEta?: string | null;
  jackpotInfo: string[] | null;
  surgeActiveRounds: string | null;
  grandActiveRounds: string | null;
  rolloverPool: string | null;
  currentEpochData: [string, string, string, boolean, boolean, boolean] | null;
  previousEpoch?: string | null;
  previousEpochData?: [string, string, string, boolean, boolean, boolean] | null;
  tileData: { pools: string[]; users: string[] } | null;
  tileUserCounts: number[] | null;
  indexedTilePools: string[] | null;
  epochDuration: string | null;
  pendingEpochDuration: string | null;
  pendingEpochDurationEta: string | null;
  pendingEpochDurationEffectiveFromEpoch: string | null;
  fetchedAt: number;
};

type LiveStateSnapshotEnvelope = {
  payload: LiveStatePayload;
  savedAt: number;
  source: "indexed";
};

type CachedStoredBootstrap = {
  payload: LiveStatePayload | null;
  watermark: string | null;
};

type CachedLiveStateSnapshot = {
  payload: LiveStatePayload | null;
  savedAt: number | null;
  loadedAt: number;
};

type LiveStateTileUserScan = {
  key: string;
  promise: Promise<number[] | null>;
};

type LiveStateTileTuple = [bigint[], bigint[]];

let storedBootstrapCache: CachedStoredBootstrap | null = null;
let lastLiveStateSnapshotSignature: string | null = null;
let liveStateSnapshotCache: CachedLiveStateSnapshot | null = null;
let liveStateTileUserScan: LiveStateTileUserScan | null = null;

function hasAnyPositivePool(tileData: LiveStateTileTuple | null) {
  return Boolean(tileData?.[0]?.some((value) => value > 0n));
}

function hasAnyPositiveCount(counts: number[] | null) {
  return Boolean(counts?.some((value) => Number.isFinite(value) && value > 0));
}

async function scanEpochTileUserCountsFromChain(
  epoch: bigint,
  fromBlock: bigint,
  toBlock: bigint,
  seedTileUsers?: Set<string>[],
  gridSize = 25,
) {
  const scanStartedAt = Date.now();
  const deadlineAt = scanStartedAt > Number.MAX_SAFE_INTEGER - LIVE_STATE_TILE_USER_COUNTS_TIMEOUT_MS
    ? Number.MAX_SAFE_INTEGER
    : scanStartedAt + LIVE_STATE_TILE_USER_COUNTS_TIMEOUT_MS;
  const perTile = Array.from(
    { length: gridSize },
    (_, index) => new Set(seedTileUsers?.[index] ?? []),
  );
  let queriedBlockWindows = 0n;
  let rpcCalls = 0;
  let observedLogs = 0;

  const appendUsers = (
    users: string[],
    tileIds: number[],
  ) => {
    for (const user of users) {
      const normalizedUser = user.trim().toLowerCase();
      if (!normalizedUser) continue;
      for (const tileId of tileIds) {
        const tileIndex = tileId - 1;
        if (tileIndex >= 0 && tileIndex < gridSize) {
          perTile[tileIndex].add(normalizedUser);
        }
      }
    }
  };

  const decodeTileLog = (
    log: Awaited<ReturnType<typeof publicClient.getLogs>>[number],
  ) => {
    const decoded = decodeEventLog({
      abi: LIVE_STATE_EVENTS_ABI,
      data: log.data,
      topics: log.topics,
    });
    if (decoded.eventName === "BatchBetPlaced") {
      const args = decoded.args as { user: string; epoch: bigint; tileMask: number | bigint };
      if (args.epoch !== epoch) return;
      const maskNum = typeof args.tileMask === "bigint" ? Number(args.tileMask) : Number(args.tileMask);
      if (!Number.isSafeInteger(maskNum) || maskNum <= 0 || maskNum > 0x1ffffff) return;
      const tileIds: number[] = [];
      for (let i = 0; i < gridSize; i += 1) {
        if ((maskNum & (1 << i)) !== 0) {
          const tileId = parseLiveStateChainTileId(BigInt(i + 1), gridSize);
          if (tileId !== null) tileIds.push(tileId);
        }
      }
      if (tileIds.length > 0) appendUsers([args.user], tileIds);
      return;
    }
  };

  let cursor = fromBlock;
  let maxChunkSize = LIVE_STATE_LOG_SCAN_CHUNK;
  let chunkSize = maxChunkSize;
  while (cursor <= toBlock) {
    if (
      rpcCalls >= LIVE_STATE_TILE_USER_SCAN_MAX_RPC_CALLS ||
      queriedBlockWindows >= LIVE_STATE_TILE_USER_SCAN_MAX_BLOCK_QUERIES ||
      observedLogs >= LIVE_STATE_TILE_USER_SCAN_MAX_LOGS ||
      Date.now() >= deadlineAt
    ) return null;

    const remainingBlockBudget = LIVE_STATE_TILE_USER_SCAN_MAX_BLOCK_QUERIES - queriedBlockWindows;
    const scanWindow = planLiveStateLogScanWindow({
      cursor,
      toBlock,
      chunkSize,
      remainingBlockBudget,
    });
    if (!scanWindow) return null;
    const { requestedBlocks, chunkTo } = scanWindow;
    rpcCalls += 1;

    try {
      const logs = await publicClient.getLogs({
        address: CONTRACT_ADDRESS,
        event: BATCH_BET_PLACED_EVENT,
        args: { epoch },
        fromBlock: cursor,
        toBlock: chunkTo,
      });
      queriedBlockWindows += requestedBlocks;
      if (
        Date.now() >= deadlineAt ||
        logs.length > LIVE_STATE_TILE_USER_SCAN_MAX_LOGS - observedLogs
      ) return null;
      observedLogs += logs.length;
      for (const log of logs) {
        try {
          decodeTileLog(log);
        } catch {
          // Ignore malformed logs and keep best-effort tile counts.
        }
      }
      cursor = chunkTo + 1n;
      if (chunkSize < maxChunkSize) {
        chunkSize =
          chunkSize * 2n > maxChunkSize ? maxChunkSize : chunkSize * 2n;
      }
    } catch (err) {
      if (!isRpcLogRangeLimitError(err)) {
        throw err;
      }
      const reduced = resolveReducedRpcLogChunk({
        currentChunk: chunkSize,
        maxChunk: maxChunkSize,
        minChunk: LIVE_STATE_LOG_SCAN_MIN_CHUNK,
        error: err,
      });
      if (!reduced) {
        throw err;
      }
      chunkSize = reduced.nextChunk;
      maxChunkSize = reduced.nextMaxChunk;
    }
  }

  return {
    counts: perTile.map((set) => set.size),
    sets: perTile,
  };
}

let cachedTileUserDeltaScan: {
  epoch: bigint;
  fromBlock: bigint;
  toBlock: bigint;
  gridSize: number;
  seedSignature: string;
  counts: number[];
  sets: Set<string>[];
} | null = null;

const LIVE_STATE_TILE_USER_SCAN_BACKOFF_MS = 30_000;
let tileUserScanBackoff: { epoch: bigint; until: number } | null = null;

export function fetchEpochTileUserCountsFromChain(
  epoch: bigint,
  fromBlock: bigint,
  toBlock: bigint,
  seedTileUsers?: Set<string>[],
  gridSize = 25,
) {
  const nowMs = Date.now();
  if (tileUserScanBackoff && tileUserScanBackoff.epoch === epoch && nowMs < tileUserScanBackoff.until) {
    return Promise.resolve(cachedTileUserDeltaScan?.epoch === epoch ? cachedTileUserDeltaScan.counts : null);
  }
  const effectiveFromBlock =
    toBlock >= fromBlock && toBlock - fromBlock + 1n > LIVE_STATE_TILE_USER_SCAN_MAX_BLOCK_QUERIES
      ? toBlock - LIVE_STATE_TILE_USER_SCAN_MAX_BLOCK_QUERIES + 1n
      : fromBlock;
  const seedSignature = seedTileUsers?.map((set) => set.size).join(",") ?? "none";
  const cachedDelta = cachedTileUserDeltaScan;
  if (
    cachedDelta &&
    cachedDelta.epoch === epoch &&
    cachedDelta.fromBlock === effectiveFromBlock &&
    cachedDelta.gridSize === gridSize &&
    cachedDelta.seedSignature === seedSignature
  ) {
    if (toBlock === cachedDelta.toBlock) {
      return Promise.resolve(cachedDelta.counts);
    }
    if (toBlock > cachedDelta.toBlock) {
      const deltaFrom = BigInt(cachedDelta.toBlock) + BigInt(1);
      const deltaKey = `${epoch}:${deltaFrom}:${toBlock}:${gridSize}:${seedSignature}`;
      if (liveStateTileUserScan) {
        return liveStateTileUserScan.key === deltaKey
          ? liveStateTileUserScan.promise
          : Promise.resolve(cachedDelta.counts);
      }
      const deltaBaseSets = cachedDelta.sets;
      const deltaTask: Promise<number[] | null> = scanEpochTileUserCountsFromChain(
        epoch,
        deltaFrom,
        toBlock,
        deltaBaseSets,
        gridSize,
      )
        .then((res) => {
          if (!res) {
            tileUserScanBackoff = { epoch, until: Date.now() + LIVE_STATE_TILE_USER_SCAN_BACKOFF_MS };
            return null;
          }
          tileUserScanBackoff = null;
          cachedTileUserDeltaScan = {
            epoch,
            fromBlock: effectiveFromBlock,
            toBlock,
            gridSize,
            seedSignature,
            counts: res.counts,
            sets: res.sets,
          };
          return res.counts;
        })
        .finally(() => {
          if (liveStateTileUserScan?.promise === deltaTask) {
            liveStateTileUserScan = null;
          }
        });
      liveStateTileUserScan = { key: deltaKey, promise: deltaTask };
      return deltaTask;
    }
  }

  const key = `${epoch}:${effectiveFromBlock}:${toBlock}:${gridSize}:${seedSignature}`;
  if (liveStateTileUserScan) {
    return liveStateTileUserScan.key === key
      ? liveStateTileUserScan.promise
      : Promise.resolve(null);
  }

  const task: Promise<number[] | null> = scanEpochTileUserCountsFromChain(
    epoch,
    effectiveFromBlock,
    toBlock,
    seedTileUsers,
    gridSize,
  )
    .then((res) => {
      if (!res) {
        tileUserScanBackoff = { epoch, until: Date.now() + LIVE_STATE_TILE_USER_SCAN_BACKOFF_MS };
        return null;
      }
      tileUserScanBackoff = null;
      cachedTileUserDeltaScan = {
        epoch,
        fromBlock: effectiveFromBlock,
        toBlock,
        gridSize,
        seedSignature,
        counts: res.counts,
        sets: res.sets,
      };
      return res.counts;
    })
    .finally(() => {
      if (liveStateTileUserScan?.promise === task) {
        liveStateTileUserScan = null;
      }
    });
  liveStateTileUserScan = { key, promise: task };
  return task;
}

async function readLiveStateContract<T>(label: string, promise: Promise<T>) {
  return withLiveStateTimeout(promise, LIVE_STATE_RPC_TIMEOUT_MS, `live-state ${label}`);
}

export function loadLiveStateSnapshot(maxAgeMs = LIVE_STATE_SNAPSHOT_MAX_AGE_MS): LiveStatePayload | null {
  const now = Date.now();
  const normalizedMaxAgeMs = normalizeLiveStateSnapshotMaxAge(maxAgeMs);
  const memorySnapshot = liveStateSnapshotCache;
  if (isFreshLiveStateSnapshotMemoryEntry(memorySnapshot, normalizedMaxAgeMs, now)) {
    return memorySnapshot.payload;
  }

  const snapshot = getMetaJson<LiveStateSnapshotEnvelope | LiveStatePayload>(LIVE_STATE_SNAPSHOT_META_KEY);
  if (!snapshot) {
    liveStateSnapshotCache = {
      payload: null,
      savedAt: null,
      loadedAt: now,
    };
    return null;
  }
  if ("payload" in snapshot) {
    if (snapshot.source !== "indexed") {
      liveStateSnapshotCache = {
        payload: null,
        savedAt: null,
        loadedAt: now,
      };
      return null;
    }
    const savedAt = normalizeLiveStateSnapshotSavedAt(snapshot.savedAt);
    if (!isFreshLiveStateSnapshotSavedAt(snapshot.savedAt, normalizedMaxAgeMs, now)) {
      liveStateSnapshotCache = {
        payload: null,
        savedAt,
        loadedAt: now,
      };
      return null;
    }
    lastLiveStateSnapshotSignature = getLiveStateSnapshotSignature(snapshot.payload);
    liveStateSnapshotCache = {
      payload: snapshot.payload,
      savedAt,
      loadedAt: now,
    };
    return snapshot.payload;
  }
  liveStateSnapshotCache = {
    payload: null,
    savedAt: null,
    loadedAt: now,
  };
  return null;
}

function getLiveStateSnapshotSignature(payload: LiveStatePayload | null) {
  if (!payload) return "";
  const { fetchedAt, ...stablePayload } = payload;
  void fetchedAt;
  return JSON.stringify(stablePayload);
}

const LIVE_STATE_SNAPSHOT_PERSIST_HEARTBEAT_MS = 60_000;

export function saveLiveStateSnapshot(payload: LiveStatePayload, source: "indexed") {
  const savedAt = Date.now();
  const previousSavedAt = liveStateSnapshotCache?.savedAt ?? 0;
  if (liveStateSnapshotCache?.payload === payload) {
    liveStateSnapshotCache = {
      payload,
      savedAt,
      loadedAt: savedAt,
    };
    if (savedAt - previousSavedAt >= LIVE_STATE_SNAPSHOT_PERSIST_HEARTBEAT_MS) {
      setMetaJson(LIVE_STATE_SNAPSHOT_META_KEY, {
        payload,
        savedAt,
        source,
      });
    }
    return;
  }
  const signature = getLiveStateSnapshotSignature(payload);
  if (lastLiveStateSnapshotSignature === signature) {
    liveStateSnapshotCache = {
      payload,
      savedAt,
      loadedAt: savedAt,
    };
    if (savedAt - previousSavedAt >= LIVE_STATE_SNAPSHOT_PERSIST_HEARTBEAT_MS) {
      setMetaJson(LIVE_STATE_SNAPSHOT_META_KEY, {
        payload,
        savedAt,
        source,
      });
    }
    return;
  }
  lastLiveStateSnapshotSignature = signature;
  liveStateSnapshotCache = {
    payload,
    savedAt,
    loadedAt: savedAt,
  };
  setMetaJson(LIVE_STATE_SNAPSHOT_META_KEY, {
    payload,
    savedAt,
    source,
  });
}

function getStoredLiveStateBootstrapWatermark(recentJackpots = getRecentJackpots(8)) {
  const currentEpoch = getMetaNumber("currentEpoch");
  const lastIndexedBlock = getMetaBigInt("lastIndexedBlock")?.toString() ?? "null";
  const latestDaily = recentJackpots.find((row) => row.kind === "daily") ?? null;
  const latestWeekly = recentJackpots.find((row) => row.kind === "weekly") ?? null;
  return [
    isSafePositiveInteger(currentEpoch ?? 0) ? String(currentEpoch) : "null",
    lastIndexedBlock,
    latestDaily ? `d:${latestDaily.epoch}:${latestDaily.blockNumber}` : "d:none",
    latestWeekly ? `w:${latestWeekly.epoch}:${latestWeekly.blockNumber}` : "w:none",
  ].join("|");
}

function buildStoredJackpotInfoFallback(snapshot: LiveStatePayload | null, recentJackpots = getRecentJackpots(64)) {
  if (snapshot?.jackpotInfo && snapshot.jackpotInfo.length === 8) {
    return snapshot.jackpotInfo;
  }

  const latestDaily = recentJackpots.find((row) => row.kind === "daily") ?? null;
  const latestWeekly = recentJackpots.find((row) => row.kind === "weekly") ?? null;

  let dailyPoolWei = 0n;
  let weeklyPoolWei = 0n;
  const lastDailyBlock = latestDaily ? parseLiveStateStoredBlock(latestDaily.blockNumber) : 0n;
  const lastWeeklyBlock = latestWeekly ? parseLiveStateStoredBlock(latestWeekly.blockNumber) : 0n;

  const jackpotContributions = getBetJackpotContributionsWeiAfterBlocks(lastDailyBlock, lastWeeklyBlock);
  dailyPoolWei = jackpotContributions.dailyWei;
  weeklyPoolWei = jackpotContributions.weeklyWei;

  if (dailyPoolWei <= 0n && weeklyPoolWei <= 0n && !latestDaily && !latestWeekly) {
    return null;
  }

  const lastDailyAmountWei = latestDaily ? parseLineaAmountWei(latestDaily.amount) : 0n;
  const lastWeeklyAmountWei = latestWeekly ? parseLineaAmountWei(latestWeekly.amount) : 0n;

  return [
    dailyPoolWei.toString(),
    weeklyPoolWei.toString(),
    "0",
    "0",
    latestDaily?.epoch ?? "0",
    latestWeekly?.epoch ?? "0",
    lastDailyAmountWei.toString(),
    lastWeeklyAmountWei.toString(),
  ];
}

function mergeStandingOrderTileUsers(
  epochNumber: number | null,
  baseCounts: number[] | null,
  seedSets?: Set<string>[],
): { counts: number[] | null; sets: Set<string>[] | undefined } {
  if (epochNumber === null || !isSafePositiveInteger(epochNumber)) {
    return { counts: baseCounts, sets: seedSets };
  }
  const activeOrders = getActiveStandingOrdersForEpoch(epochNumber);
  if (activeOrders.length === 0) {
    return { counts: baseCounts, sets: seedSets };
  }
  const sets: Set<string>[] = Array.from({ length: 25 }, (_, index) => {
    const s = new Set<string>(seedSets?.[index] ?? []);
    return s;
  });
  let addedAny = false;
  for (const order of activeOrders) {
    const user = order.user.trim().toLowerCase();
    if (!user) continue;
    for (const tileId of order.tileIds) {
      if (Number.isInteger(tileId) && tileId >= 1 && tileId <= 25) {
        sets[tileId - 1]?.add(user);
        addedAny = true;
      }
    }
  }
  if (!addedAny) {
    return { counts: baseCounts, sets: seedSets };
  }
  const counts = sets.map((set, index) => Math.max(baseCounts?.[index] ?? 0, set.size));
  return { counts, sets };
}

export function buildStoredLiveStateBootstrap(): LiveStatePayload | null {
  const recentJackpots = getRecentJackpots(64);
  const watermark = getStoredLiveStateBootstrapWatermark(recentJackpots);
  if (storedBootstrapCache?.watermark === watermark) {
    return storedBootstrapCache.payload;
  }

  const storedCurrentEpoch = getMetaNumber("currentEpoch");
  const storedCurrentEpochNumber = storedCurrentEpoch ?? 0;
  if (!isSafePositiveInteger(storedCurrentEpochNumber)) {
    storedBootstrapCache = { payload: null, watermark };
    return null;
  }

  const currentEpoch = String(storedCurrentEpochNumber);
  const {
    tilePoolsWei: indexedTilePoolsWei,
    tileUserCounts: baseTileUserCounts,
    tileUserSets,
  } = getEpochTileSummary(storedCurrentEpochNumber);
  const { counts: mergedTileUserCounts } = mergeStandingOrderTileUsers(
    storedCurrentEpochNumber,
    baseTileUserCounts,
    tileUserSets,
  );
  const tileUserCounts = mergedTileUserCounts ?? baseTileUserCounts;
  const indexedTilePools = indexedTilePoolsWei.map((value) => value.toString());
  const epochRow = getEpochMapByIds([storedCurrentEpochNumber])[currentEpoch];
  const totalPoolWei = indexedTilePoolsWei.reduce((acc, value) => acc + value, 0n);
  const snapshot = loadLiveStateSnapshot(Number.POSITIVE_INFINITY);
  const sameEpochSnapshot = snapshot?.currentEpoch === currentEpoch ? snapshot : null;
  const storedJackpotInfo = buildStoredJackpotInfoFallback(snapshot, recentJackpots);

  const payload: LiveStatePayload = {
    currentEpoch,
    epochEndTime: sameEpochSnapshot?.epochEndTime ?? snapshot?.epochEndTime ?? null,
    currentBlock: snapshot?.currentBlock ?? null,
    epochEndBlock: sameEpochSnapshot?.epochEndBlock ?? snapshot?.epochEndBlock ?? null,
    epochBlocks: snapshot?.epochBlocks ?? null,
    pendingEpochBlocks: snapshot?.pendingEpochBlocks ?? null,
    pendingEpochBlocksEta: snapshot?.pendingEpochBlocksEta ?? null,
    jackpotInfo: storedJackpotInfo,
    surgeActiveRounds: sameEpochSnapshot?.surgeActiveRounds ?? snapshot?.surgeActiveRounds ?? null,
    grandActiveRounds: sameEpochSnapshot?.grandActiveRounds ?? snapshot?.grandActiveRounds ?? null,
    rolloverPool: snapshot?.rolloverPool ?? "0",
    currentEpochData:
      epochRow != null
        ? [
            parseLineaAmountWei(epochRow.totalPool).toString(),
            parseLineaAmountWei(epochRow.rewardPool).toString(),
            String(epochRow.winningTile ?? 0),
            true,
            Boolean(epochRow.isDailyJackpot),
            Boolean(epochRow.isWeeklyJackpot),
          ]
        : sameEpochSnapshot?.currentEpochData ?? [
            totalPoolWei.toString(),
            "0",
            "0",
            false,
            false,
            false,
          ],
    tileData: {
      pools: indexedTilePools,
      users: tileUserCounts.map((value) => String(value)),
    },
    tileUserCounts,
    indexedTilePools,
    epochDuration: snapshot?.epochDuration ?? null,
    pendingEpochDuration: snapshot?.pendingEpochDuration ?? null,
    pendingEpochDurationEta: snapshot?.pendingEpochDurationEta ?? null,
    pendingEpochDurationEffectiveFromEpoch: snapshot?.pendingEpochDurationEffectiveFromEpoch ?? null,
    fetchedAt: Date.now(),
  };
  storedBootstrapCache = {
    payload,
    watermark,
  };
  return payload;
}

export async function buildLiveStatePayload(): Promise<LiveStatePayload> {
  const snapshot = loadLiveStateSnapshot();
  const headBlock = await readLiveStateContract("blockNumber", publicClient.getBlockNumber());

  let liveCurrentEpoch: bigint | null = null;
  let epochEndTimeVal: bigint | null = null;
  let epochEndBlockVal: bigint | null = null;
  let epochBlocksVal: bigint | null = null;
  let pendingEpochBlocksVal: bigint | null = null;
  let pendingEpochBlocksEtaVal: bigint | null = null;
  let epochDurationVal: bigint | null = null;
  let pendingEpochDurationVal: bigint | null = null;
  let pendingEpochDurationEtaVal: bigint | null = null;
  let surgePoolVal: bigint | null = null;
  let grandPoolVal: bigint | null = null;
  let surgeWindowStartVal: bigint | null = null;
  let grandWindowStartVal: bigint | null = null;
  let surgeActiveRoundsVal: bigint | null = null;
  let grandActiveRoundsVal: bigint | null = null;
  let rolloverPoolVal: bigint | null = null;
  let normalizedCurrentEpochData: ReturnType<typeof normalizeV11EpochTuple> = null;
  let previousEpochBigInt: bigint | null = null;
  let normalizedPreviousEpochData: ReturnType<typeof normalizeV11EpochTuple> = null;
  let liveTileTuple: LiveStateTileTuple | null = null;

  try {
    const rawSnap = await readLiveStateContract(
      "liveSnapshot",
      publicClient.readContract({
        address: CONTRACT_ADDRESS,
        abi: LIVE_STATE_ABI,
        functionName: "getLiveSnapshot",
        blockNumber: headBlock,
      }),
    );
    if (Array.isArray(rawSnap) && rawSnap.length === 51 && typeof rawSnap[0] === "bigint" && rawSnap[0] > 0n) {
      const flags = rawSnap[20];
      const curResolved = (flags & 2n) !== 0n;
      if (!curResolved) {
        liveCurrentEpoch = rawSnap[0];
        epochEndTimeVal = rawSnap[2];
        epochEndBlockVal = rawSnap[3];
        epochDurationVal = rawSnap[4];
        pendingEpochDurationVal = rawSnap[5];
        pendingEpochDurationEtaVal = rawSnap[6];
        epochBlocksVal = rawSnap[7];
        pendingEpochBlocksVal = rawSnap[8];
        pendingEpochBlocksEtaVal = rawSnap[9];
        surgePoolVal = rawSnap[10];
        grandPoolVal = rawSnap[11];
        surgeWindowStartVal = rawSnap[12];
        grandWindowStartVal = rawSnap[13];
        surgeActiveRoundsVal = rawSnap[14];
        grandActiveRoundsVal = rawSnap[15];
        rolloverPoolVal = 0n;
        normalizedCurrentEpochData = [rawSnap[16], 0n, 0n, false, false, false] as const;
        previousEpochBigInt = liveCurrentEpoch > 1n ? liveCurrentEpoch - 1n : null;
        normalizedPreviousEpochData =
          previousEpochBigInt !== null
            ? ([
                rawSnap[22],
                rawSnap[23],
                rawSnap[21],
                (flags & 8n) !== 0n,
                (flags & 16n) !== 0n,
                (flags & 32n) !== 0n,
              ] as const)
            : null;
        liveTileTuple = [
          rawSnap.slice(26, 51) as bigint[],
          Array.from({ length: 25 }, () => 0n),
        ];
      }
    }
  } catch {
    // Fall back to legacy multicall on pre-V11.7 contracts or partial RPC mocks.
  }

  if (liveCurrentEpoch === null) {
    const initialCurrentEpoch = await readLiveStateContract(
      "currentEpoch",
      publicClient.readContract({
        address: CONTRACT_ADDRESS,
        abi: LIVE_STATE_ABI,
        functionName: "currentEpoch",
      }),
    );

    const runPinnedSnapshotMulticall = (targetEpoch: bigint, prevEpoch: bigint | null) =>
      readLiveStateContract(
        "snapshot",
        publicClient.multicall({
          allowFailure: true,
          blockNumber: headBlock,
          contracts: [
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "epochEndTime",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "surgeJackpotPool",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "rolloverPool",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "epochs",
              args: [targetEpoch],
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "getTileData",
              args: [targetEpoch],
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "epochDuration",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "pendingEpochDuration",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "pendingEpochDurationEta",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "grandJackpotPool",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "surgeWindowStart",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "grandWindowStart",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "epochEndBlock",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "epochBlocks",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "pendingEpochBlocks",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "pendingEpochBlocksEta",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "surgeActiveRounds",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "grandActiveRounds",
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "epochs",
              args: [prevEpoch ?? 0n],
            },
            {
              address: CONTRACT_ADDRESS,
              abi: LIVE_STATE_ABI,
              functionName: "currentEpoch",
            },
          ],
        }),
      );

    liveCurrentEpoch = initialCurrentEpoch;
    previousEpochBigInt = liveCurrentEpoch > 1n ? liveCurrentEpoch - 1n : null;
    let snapshotResults = await runPinnedSnapshotMulticall(liveCurrentEpoch, previousEpochBigInt);
    const pinnedEpochRes = snapshotResults[18];
    if (
      pinnedEpochRes &&
      pinnedEpochRes.status === "success" &&
      typeof pinnedEpochRes.result === "bigint" &&
      pinnedEpochRes.result !== liveCurrentEpoch
    ) {
      liveCurrentEpoch = pinnedEpochRes.result;
      previousEpochBigInt = liveCurrentEpoch > 1n ? liveCurrentEpoch - 1n : null;
      snapshotResults = await runPinnedSnapshotMulticall(liveCurrentEpoch, previousEpochBigInt);
    }

    const epochEndTime = snapshotResults[0];
    const surgePoolRes = snapshotResults[1];
    const rolloverPool = snapshotResults[2];
    const currentEpochData = snapshotResults[3];
    const tileData = snapshotResults[4];
    const epochDuration = snapshotResults[5];
    const pendingEpochDuration = snapshotResults[6];
    const pendingEpochDurationEta = snapshotResults[7];
    const grandPoolRes = snapshotResults[8];
    const surgeWindowStartRes = snapshotResults[9];
    const grandWindowStartRes = snapshotResults[10];
    const epochEndBlockRes = snapshotResults[11];
    const epochBlocksRes = snapshotResults[12];
    const pendingEpochBlocksRes = snapshotResults[13];
    const pendingEpochBlocksEtaRes = snapshotResults[14];
    const surgeActiveRoundsRes = snapshotResults[15];
    const grandActiveRoundsRes = snapshotResults[16];
    const previousEpochDataRes = previousEpochBigInt !== null ? snapshotResults[17] : undefined;

    epochEndTimeVal = epochEndTime.status === "success" ? (epochEndTime.result as bigint) : null;
    epochEndBlockVal = epochEndBlockRes.status === "success" ? (epochEndBlockRes.result as bigint) : null;
    epochBlocksVal = epochBlocksRes.status === "success" ? (epochBlocksRes.result as bigint) : null;
    pendingEpochBlocksVal = pendingEpochBlocksRes.status === "success" ? (pendingEpochBlocksRes.result as bigint) : null;
    pendingEpochBlocksEtaVal = pendingEpochBlocksEtaRes.status === "success" ? (pendingEpochBlocksEtaRes.result as bigint) : null;
    epochDurationVal = epochDuration.status === "success" ? (epochDuration.result as bigint) : null;
    pendingEpochDurationVal = pendingEpochDuration.status === "success" ? (pendingEpochDuration.result as bigint) : null;
    pendingEpochDurationEtaVal = pendingEpochDurationEta.status === "success" ? (pendingEpochDurationEta.result as bigint) : null;
    surgePoolVal = surgePoolRes.status === "success" ? (surgePoolRes.result as bigint) : null;
    grandPoolVal = grandPoolRes.status === "success" ? (grandPoolRes.result as bigint) : null;
    surgeWindowStartVal = surgeWindowStartRes.status === "success" ? (surgeWindowStartRes.result as bigint) : null;
    grandWindowStartVal = grandWindowStartRes.status === "success" ? (grandWindowStartRes.result as bigint) : null;
    surgeActiveRoundsVal = surgeActiveRoundsRes.status === "success" ? BigInt(surgeActiveRoundsRes.result) : null;
    grandActiveRoundsVal = grandActiveRoundsRes.status === "success" ? BigInt(grandActiveRoundsRes.result) : null;
    rolloverPoolVal = rolloverPool.status === "success" ? (rolloverPool.result as bigint) : null;
    normalizedCurrentEpochData =
      currentEpochData.status === "success" ? normalizeV11EpochTuple(currentEpochData.result) : null;
    normalizedPreviousEpochData =
      previousEpochDataRes && previousEpochDataRes.status === "success"
        ? normalizeV11EpochTuple(previousEpochDataRes.result)
        : null;
    liveTileTuple =
      tileData.status === "success" ? (tileData.result as LiveStateTileTuple) : null;
  }

  const recentJackpots = getRecentJackpots(64);
  const latestDaily = recentJackpots.find((row) => row.kind === "daily") ?? null;
  const latestWeekly = recentJackpots.find((row) => row.kind === "weekly") ?? null;
  const liveJackpotTuple =
    surgePoolVal !== null || grandPoolVal !== null
      ? buildV11JackpotTuple({
          surgePool: surgePoolVal ?? 0n,
          grandPool: grandPoolVal ?? 0n,
          surgeWindowStart: surgeWindowStartVal ?? 0n,
          grandWindowStart: grandWindowStartVal ?? 0n,
          lastSurgeEpoch: latestDaily
            ? BigInt(latestDaily.epoch)
            : snapshot?.jackpotInfo?.[4]
              ? BigInt(snapshot.jackpotInfo[4])
              : 0n,
          lastGrandEpoch: latestWeekly
            ? BigInt(latestWeekly.epoch)
            : snapshot?.jackpotInfo?.[5]
              ? BigInt(snapshot.jackpotInfo[5])
              : 0n,
          lastSurgeAmount: latestDaily
            ? parseLineaAmountWei(latestDaily.amount)
            : snapshot?.jackpotInfo?.[6]
              ? BigInt(snapshot.jackpotInfo[6])
              : 0n,
          lastGrandAmount: latestWeekly
            ? parseLineaAmountWei(latestWeekly.amount)
            : snapshot?.jackpotInfo?.[7]
              ? BigInt(snapshot.jackpotInfo[7])
              : 0n,
        })
      : null;
  const currentEpochString = liveCurrentEpoch.toString();
  const sameEpochSnapshot = snapshot?.currentEpoch === currentEpochString ? snapshot : null;
  const currentEpochNumber = parseLiveStateChainEpoch(liveCurrentEpoch);
  const epochTileSummary =
    currentEpochNumber !== null
      ? getEpochTileSummary(currentEpochNumber)
      : null;
  const { counts: indexedTileUserCounts, sets: indexedTileUserSets } = mergeStandingOrderTileUsers(
    currentEpochNumber,
    epochTileSummary?.tileUserCounts ?? null,
    epochTileSummary?.tileUserSets,
  );
  const indexedTilePools = epochTileSummary
    ? epochTileSummary.tilePoolsWei.map((value) => value.toString())
    : sameEpochSnapshot?.indexedTilePools ?? null;
  const shouldRefreshCurrentEpochTileUserCounts =
    currentEpochNumber !== null &&
    hasAnyPositivePool(liveTileTuple);
  let tileUserCounts = indexedTileUserCounts ?? sameEpochSnapshot?.tileUserCounts ?? null;
  if (shouldRefreshCurrentEpochTileUserCounts) {
    try {
      const recoveredTileUserCounts = await fetchEpochTileUserCountsFromChain(
        liveCurrentEpoch,
        (() => {
          const lastIndexedBlock = getMetaBigInt("lastIndexedBlock");
          if (!lastIndexedBlock || lastIndexedBlock < CONTRACT_DEPLOY_BLOCK) {
            return CONTRACT_DEPLOY_BLOCK;
          }
          return lastIndexedBlock + 1n;
        })(),
        headBlock,
        hasAnyPositiveCount(indexedTileUserCounts)
          ? indexedTileUserSets
          : undefined,
      );
      if (recoveredTileUserCounts) {
        tileUserCounts = mergeStandingOrderTileUsers(
          currentEpochNumber,
          recoveredTileUserCounts,
          indexedTileUserSets,
        ).counts ?? recoveredTileUserCounts;
      }
    } catch {
      tileUserCounts = indexedTileUserCounts ?? sameEpochSnapshot?.tileUserCounts ?? null;
    }
  }

  const payload: LiveStatePayload = {
    currentEpoch: currentEpochString,
    epochEndTime:
      epochEndTimeVal !== null
        ? epochEndTimeVal.toString()
        : sameEpochSnapshot?.epochEndTime ?? null,
    currentBlock: headBlock.toString(),
    epochEndBlock:
      epochEndBlockVal !== null
        ? epochEndBlockVal.toString()
        : sameEpochSnapshot?.epochEndBlock ?? null,
    epochBlocks:
      epochBlocksVal !== null
        ? epochBlocksVal.toString()
        : snapshot?.epochBlocks ?? null,
    pendingEpochBlocks:
      pendingEpochBlocksVal !== null
        ? pendingEpochBlocksVal.toString()
        : snapshot?.pendingEpochBlocks ?? null,
    pendingEpochBlocksEta:
      pendingEpochBlocksEtaVal !== null
        ? pendingEpochBlocksEtaVal.toString()
        : snapshot?.pendingEpochBlocksEta ?? null,
    jackpotInfo: liveJackpotTuple
      ? liveJackpotTuple.map((value) => value.toString())
      : snapshot?.jackpotInfo ?? null,
    surgeActiveRounds:
      surgeActiveRoundsVal !== null
        ? surgeActiveRoundsVal.toString()
        : snapshot?.surgeActiveRounds ?? null,
    grandActiveRounds:
      grandActiveRoundsVal !== null
        ? grandActiveRoundsVal.toString()
        : snapshot?.grandActiveRounds ?? null,
    rolloverPool:
      rolloverPoolVal !== null ? rolloverPoolVal.toString() : snapshot?.rolloverPool ?? null,
    currentEpochData: normalizedCurrentEpochData
      ? [
          normalizedCurrentEpochData[0].toString(),
          normalizedCurrentEpochData[1].toString(),
          normalizedCurrentEpochData[2].toString(),
          normalizedCurrentEpochData[3],
          normalizedCurrentEpochData[4],
          normalizedCurrentEpochData[5],
        ]
      : sameEpochSnapshot?.currentEpochData ?? null,
    previousEpoch: previousEpochBigInt !== null ? previousEpochBigInt.toString() : null,
    previousEpochData: normalizedPreviousEpochData
      ? [
          normalizedPreviousEpochData[0].toString(),
          normalizedPreviousEpochData[1].toString(),
          normalizedPreviousEpochData[2].toString(),
          normalizedPreviousEpochData[3],
          normalizedPreviousEpochData[4],
          normalizedPreviousEpochData[5],
        ]
      : sameEpochSnapshot?.previousEpochData ?? null,
    tileData:
      liveTileTuple !== null
        ? {
            pools: liveTileTuple[0].map((value) => value.toString()),
            users: liveTileTuple[1].map((value) => value.toString()),
          }
        : sameEpochSnapshot?.tileData ?? null,
    tileUserCounts,
    indexedTilePools,
    epochDuration:
      epochDurationVal !== null ? epochDurationVal.toString() : snapshot?.epochDuration ?? null,
    pendingEpochDuration:
      pendingEpochDurationVal !== null
        ? pendingEpochDurationVal.toString()
        : snapshot?.pendingEpochDuration ?? null,
    pendingEpochDurationEta:
      pendingEpochDurationEtaVal !== null
        ? pendingEpochDurationEtaVal.toString()
        : snapshot?.pendingEpochDurationEta ?? null,
    pendingEpochDurationEffectiveFromEpoch: snapshot?.pendingEpochDurationEffectiveFromEpoch ?? null,
    fetchedAt: Date.now(),
  };

  return payload;
}

export function persistIndexedLiveStateSnapshot() {
  const indexedSnapshot = buildStoredLiveStateBootstrap();
  if (indexedSnapshot) {
    saveLiveStateSnapshot(indexedSnapshot, "indexed");
  }
}

export async function getLiveStatePayloadWithSnapshotFallback(): Promise<LiveStatePayload> {
  return buildLiveStateWithSnapshotFallback({
    build: buildLiveStatePayload,
    loadSnapshot: () => loadLiveStateSnapshot(Number.POSITIVE_INFINITY),
    buildStoredBootstrap: buildStoredLiveStateBootstrap,
  });
}

let sharedLiveStateCacheEntry: { payload: LiveStatePayload; expiresAt: number } | null = null;
let sharedLiveStateInflight: Promise<LiveStatePayload> | null = null;

export async function getSharedLiveStatePayload(ttlMs = 1_500): Promise<LiveStatePayload> {
  const now = Date.now();
  if (sharedLiveStateCacheEntry && sharedLiveStateCacheEntry.expiresAt > now) {
    return sharedLiveStateCacheEntry.payload;
  }
  if (!sharedLiveStateInflight) {
    sharedLiveStateInflight = getLiveStatePayloadWithSnapshotFallback()
      .then((payload) => {
        sharedLiveStateCacheEntry = {
          payload,
          expiresAt: Date.now() + Math.max(250, ttlMs),
        };
        return payload;
      })
      .finally(() => {
        sharedLiveStateInflight = null;
      });
  }
  return sharedLiveStateInflight;
}

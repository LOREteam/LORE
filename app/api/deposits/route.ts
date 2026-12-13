import { NextRequest } from "next/server";
import { decodeEventLog, encodeEventTopics, formatUnits, getAbiItem, getAddress } from "viem";
import {
  GAME_ABI as CURRENT_EPOCH_ABI,
  GAME_EVENTS_ABI as EVENTS_ABI,
} from "../../../config/generated/lineaOreV11Abi";
import { applyNoStoreHeaders, jsonNoStore } from "../_lib/responseHeaders";
import { parseIndexerFinalityBlocks } from "../../lib/indexerFinality";
import { formatLineaWeiDisplayNumber, normalizeTileAmounts, parseLineaAmountWei } from "../../lib/tokenAmountMath";
import {
  beginRouteMetric,
  failRouteMetric,
  finishRouteMetric,
  markRouteCacheHit,
  markRouteInflightJoin,
  markRouteStaleServed,
} from "../_lib/runtimeMetrics";
import { loadRewardMapsForUserEpochs } from "../_lib/rewardSummary";
import * as storageModule from "../../../server/storage";
import {
  getCanonicalLastIndexedBlock,
  getMetaBigInt,
  getMetaNumber,
  getUserBetsMap,
  type UserLifetimeAchievementStats,
} from "../../../server/storage";
import {
  CONTRACT_ADDRESS,
  CONTRACT_DEPLOY_BLOCK,
  filterByCurrentEpoch,
  isSafePositiveInteger,
  publicClient,
} from "../_lib/dataBridge";
import {
  isFinalizedDepositsRecoveryEnabled,
  planFinalizedDepositsRecoveryRange,
} from "./recoveryPolicy";
import {
  parseStoredBlockNumberOrZero,
  parseStoredPositiveIntegerOrZero,
} from "../_lib/storedNumberParsing";
import { logRouteError } from "../_lib/routeError";
import { acquireResponseConcurrencySlot } from "../_lib/responseConcurrencyBudget";
import { enforceSharedRateLimit } from "../_lib/sharedRateLimit";
import { createRouteCache } from "../_lib/routeCache";
import { startVersionedBackgroundRefresh, startVersionedInflightBuild } from "../_lib/versionedRouteCache";
import {
  buildRecoveredDepositIdentity,
  dedupeDepositRowsByIdentity,
} from "./recoveryIdentity";
import {
  isRpcLogRangeLimitError,
  resolveReducedRpcLogChunk,
} from "../_lib/rpcLogRange";

const LOG_CHUNK_BLOCKS = 10_000n;
const MIN_LOG_CHUNK_BLOCKS = 50n;

function isDepositLogRangeError(error: unknown): boolean {
  return isRpcLogRangeLimitError(error);
}
const ENABLE_CHAIN_RECOVERY = process.env.API_DEPOSITS_CHAIN_RECOVERY === "1";
const INDEXER_FINALITY_BLOCKS = parseIndexerFinalityBlocks(process.env.INDEXER_FINALITY_BLOCKS);
const ENABLE_FINALIZED_CHAIN_RECOVERY = isFinalizedDepositsRecoveryEnabled(
  ENABLE_CHAIN_RECOVERY,
  INDEXER_FINALITY_BLOCKS,
);
const DEPOSITS_ROUTE_CACHE_MS = 15_000;
const DEPOSITS_ROUTE_CACHE_MAX_KEYS = 512;
const ROUTE_METRIC_KEY = "api/deposits";
const DEPOSIT_RECOVERY_EPOCH_LAG = 8;
const RECENT_RECOVERY_BLOCK_WINDOW = 100_000n;
const DEPOSITS_BACKGROUND_RECOVERY_COOLDOWN_MS = 15_000;
const CURRENT_EPOCH_CACHE_MS = 60_000;
const INLINE_REWARD_EPOCH_LIMIT = 64;
const INLINE_REWARD_ENRICH_TIMEOUT_MS = 2_500;
const MAX_TILE_ID = 25;
const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const depositsBuildInflight = new Map<string, Promise<DepositsBuildResult>>();
const [betSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "BatchBetPlaced" });

type DepositRow = {
  epoch: string;
  tileIds: number[];
  totalAmount: string;
  totalAmountNum: number;
  txHash: string;
  blockNumber: string;
  logIndex?: string;
  amounts?: string[];
};

type EpochInfoRow = {
  winningTile: number;
  rewardPool: string;
};

type RewardInfoRow = {
  reward: string;
  winReward?: string;
  nearMissReward?: string;
  winningTile: number;
  rewardPool: string;
  winningTilePool: string;
  userWinningAmount: string;
  adjacentUserStake?: string;
};

type DepositsSuccessPayload = {
  deposits: DepositRow[];
  /** Indexed reads are intentionally a lower-bound snapshot, never a complete chain history. */
  coverage: "partial";
  /** Canonical decimal block number through which the indexer has processed data. */
  indexedThroughBlock: string;
  epochs?: Record<string, EpochInfoRow>;
  rewards?: Record<string, RewardInfoRow>;
  rewardsStatus?: "available" | "unavailable";
  firstBetWon?: boolean;
  lifetimeStats?: UserLifetimeAchievementStats;
};

type DepositsErrorPayload = {
  deposits: DepositRow[];
  error: string;
};

type DepositsPayload = DepositsSuccessPayload | DepositsErrorPayload;

type DepositsBuildOptions = {
  allowSlowRecovery?: boolean;
};

type DepositsBuildResult = {
  payload: DepositsPayload;
  recoveryNeeded: boolean;
};

const DEPOSITS_LOG_SCAN_TIMEOUT_MS = 6_000;
const DEPOSITS_LOG_SCAN_MAX_RPC_CALLS = 16;
const DEPOSITS_USER_COOLDOWN_MAX_ENTRIES = 256;
const DEPOSITS_GLOBAL_RECOVERY_MIN_INTERVAL_MS = 5_000;
const DEPOSITS_INLINE_REWARDS_CONCURRENCY_BUDGET_KEY = "api-deposits-inline-rewards";
const MAX_CONCURRENT_DEPOSITS_INLINE_REWARDS = 8;

const depositsRouteCache = createRouteCache<DepositsPayload>(DEPOSITS_ROUTE_CACHE_MAX_KEYS);
const depositsCacheWatermarks = createRouteCache<string>(DEPOSITS_ROUTE_CACHE_MAX_KEYS);
let currentEpochCache: { value: number | null; expiresAt: number; source: "indexed" | "chain" } | null = null;
let currentEpochInflight: Promise<number | null> | null = null;
let currentEpochBackgroundRefresh: Promise<void> | null = null;
let depositsRecoveryInflight: Promise<DepositRow[]> | null = null;
let lastGlobalDepositsRecoveryAt = 0;
const depositsRecoveryStartedByUser = new Map<string, number>();

function getDepositsDataWatermark() {
  const currentEpoch = getMetaNumber("currentEpoch");
  return `${Number.isInteger(currentEpoch) ? String(currentEpoch) : "null"}|${getCanonicalLastIndexedBlock()}`;
}

function buildDepositKey(epoch: string, txHash: string, blockNumber: string): string {
  const normalizedHash = txHash.toLowerCase().trim();
  if (/^0x[0-9a-f]{64}$/.test(normalizedHash)) {
    return `${epoch}_${normalizedHash}`;
  }
  return `${epoch}_nohash_${blockNumber}`;
}

function normalizeDepositTxHash(txHash: string | null | undefined): `0x${string}` | "" {
  const normalized = String(txHash ?? "").toLowerCase().trim();
  return /^0x[0-9a-f]{64}$/.test(normalized) ? (normalized as `0x${string}`) : "";
}

function parseStoredBlockNumber(value: string | null | undefined): bigint {
  return parseStoredBlockNumberOrZero(value);
}

function parseStoredEpochNumber(value: string | null | undefined): number {
  return parseStoredPositiveIntegerOrZero(value);
}

function parseChainEpochNumber(value: bigint): number | null {
  if (value <= 0n || value > MAX_SAFE_INTEGER_BIGINT) return null;
  const parsed = Number(value);
  return isSafePositiveInteger(parsed) ? parsed : null;
}

function expandDepositTileMask(rawMask: number | bigint): number[] | null {
  const maskNum = typeof rawMask === "bigint" ? Number(rawMask) : Number(rawMask);
  if (!Number.isSafeInteger(maskNum) || maskNum <= 0 || maskNum > 0x1ffffff) return null;
  const ids: number[] = [];
  for (let i = 0; i < MAX_TILE_ID; i += 1) {
    if ((maskNum & (1 << i)) !== 0) {
      ids.push(i + 1);
    }
  }
  return ids.length > 0 ? ids : null;
}

function toDisplayNumberWei(value: bigint): number {
  return formatLineaWeiDisplayNumber(value);
}

function dedupeDeposits(rows: DepositRow[]): DepositRow[] {
  return dedupeDepositRowsByIdentity(rows, {
    buildLegacyKey: buildDepositKey,
    parseBlockNumber: parseStoredBlockNumber,
  });
}

function normalizeDepositRow(row: DepositRow): DepositRow {
  const tileIds = Array.isArray(row.tileIds) ? row.tileIds : [];
  const txHash = normalizeDepositTxHash(row.txHash);
  if (tileIds.length === 0) {
    return { ...row, txHash, tileIds: [], amounts: [] };
  }

  const normalized = normalizeTileAmounts(tileIds, row.amounts, row.totalAmount);
  const mergedTileIds = normalized.tileIds;
  if (mergedTileIds.length === tileIds.length) {
    return {
      ...row,
      txHash,
      amounts: normalized.amounts,
    };
  }

  return {
    ...row,
    txHash,
    tileIds: mergedTileIds,
    amounts: normalized.amounts,
  };
}

function hasDepositTiles(row: DepositRow): boolean {
  return row.tileIds.length > 0;
}

function sortDepositsDesc<T extends { epoch: string; blockNumber: string; txHash: string }>(rows: T[]) {
  return rows.toSorted((a, b) => {
    const aBlock = parseStoredBlockNumber(a.blockNumber);
    const bBlock = parseStoredBlockNumber(b.blockNumber);
    if (aBlock === bBlock) {
      const epochDelta = parseStoredEpochNumber(b.epoch) - parseStoredEpochNumber(a.epoch);
      if (epochDelta !== 0) return epochDelta;
      return (b.txHash ?? "").localeCompare(a.txHash ?? "");
    }
    return aBlock > bBlock ? -1 : 1;
  });
}

const BATCH_BET_PLACED_EVENT = getAbiItem({
  abi: EVENTS_ABI,
  name: "BatchBetPlaced",
});

async function getLogsByTopicAndUser(
  userAddress: `0x${string}`,
  fromBlock: bigint,
  toBlock: bigint,
) {
  const all: Awaited<ReturnType<typeof publicClient.getLogs>> = [];
  const startBlock = fromBlock > CONTRACT_DEPLOY_BLOCK ? fromBlock : CONTRACT_DEPLOY_BLOCK;
  if (startBlock > toBlock) return all;
  const deadlineAt = Date.now() + DEPOSITS_LOG_SCAN_TIMEOUT_MS;
  let rpcCalls = 0;
  let from = startBlock;
  let maxChunkBlocks = LOG_CHUNK_BLOCKS;
  let chunkBlocks = maxChunkBlocks;
  while (from <= toBlock) {
    if (rpcCalls >= DEPOSITS_LOG_SCAN_MAX_RPC_CALLS || Date.now() >= deadlineAt) {
      break;
    }
    const to = from + chunkBlocks - 1n > toBlock ? toBlock : from + chunkBlocks - 1n;
    rpcCalls += 1;
    try {
      const logs = await publicClient.getLogs({
        address: CONTRACT_ADDRESS,
        event: BATCH_BET_PLACED_EVENT,
        args: { user: userAddress },
        fromBlock: from,
        toBlock: to,
      });
      all.push(...logs);
      from = to + 1n;
      if (chunkBlocks < maxChunkBlocks) {
        chunkBlocks = chunkBlocks * 2n > maxChunkBlocks ? maxChunkBlocks : chunkBlocks * 2n;
      }
    } catch (err) {
      if (!isDepositLogRangeError(err)) {
        throw err;
      }
      const reduced = resolveReducedRpcLogChunk({
        currentChunk: chunkBlocks,
        maxChunk: maxChunkBlocks,
        minChunk: MIN_LOG_CHUNK_BLOCKS,
        error: err,
      });
      if (!reduced) {
        throw err;
      }
      chunkBlocks = reduced.nextChunk;
      maxChunkBlocks = reduced.nextMaxChunk;
    }
  }
  return all;
}

async function fetchDepositsFromChain(
  user: string,
  currentEpoch: number | null,
  fromBlock: bigint,
  toBlock: bigint,
) {
  const checksumUser = getAddress(user);
  const normalizedUser = checksumUser.toLowerCase();
  const betLogs = betSig ? await getLogsByTopicAndUser(checksumUser, fromBlock, toBlock) : [];
  const byKey = new Map<string, DepositRow>();
  const seenLogKeys = new Set<string>();
  const all = [...betLogs];
  all.sort((a, b) => {
    const aBlock = a.blockNumber ?? 0n;
    const bBlock = b.blockNumber ?? 0n;
    return aBlock < bBlock ? -1 : aBlock > bBlock ? 1 : 0;
  });

  for (const log of all) {
    const topic0 = log.topics[0];
    if (!topic0) continue;
    try {
      if (topic0 === betSig) {
        const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
        if (decoded.eventName !== "BatchBetPlaced") continue;
        const args = decoded.args as {
          user: string;
          epoch: bigint;
          tileMask: number | bigint;
          amountPerTile: bigint;
          totalAmount: bigint;
        };
        if (typeof args.user !== "string" || args.user.toLowerCase() !== normalizedUser) continue;
        const ep = parseChainEpochNumber(args.epoch);
        if (ep === null || (currentEpoch && ep > currentEpoch)) continue;
        const tileIds = expandDepositTileMask(args.tileMask);
        if (tileIds === null) continue;
        const txHash = normalizeDepositTxHash(log.transactionHash);
        const identity = buildRecoveredDepositIdentity(
          args.epoch.toString(),
          txHash,
          (log.blockNumber ?? 0n).toString(),
          log.logIndex,
        );
        if (identity === null) continue;
        const logDedupeKey = `${txHash}:${identity.logIndex}`;
        if (seenLogKeys.has(logDedupeKey)) continue;
        seenLogKeys.add(logDedupeKey);
        const key = identity.id;
        const perTileStr = formatUnits(args.amountPerTile, 18);
        const amounts = tileIds.map(() => perTileStr);
        const prev = byKey.get(key);
        if (prev) {
          prev.tileIds.push(...tileIds);
          const totalWei = parseLineaAmountWei(prev.totalAmount) + args.totalAmount;
          prev.totalAmount = formatUnits(totalWei, 18);
          prev.totalAmountNum = toDisplayNumberWei(totalWei);
          prev.amounts = [...(prev.amounts ?? []), ...amounts];
        } else {
          byKey.set(key, {
            epoch: args.epoch.toString(),
            tileIds,
            amounts,
            totalAmount: formatUnits(args.totalAmount, 18),
            totalAmountNum: toDisplayNumberWei(args.totalAmount),
            txHash,
            blockNumber: (log.blockNumber ?? 0n).toString(),
            logIndex: identity.logIndex,
          });
        }
      }
    } catch {
      // malformed log
    }
  }

  return sortDepositsDesc(Array.from(byKey.values())).slice(0, 5000);
}

function isValidEpochNumber(value: number | null | undefined): value is number {
  return typeof value === "number" && isSafePositiveInteger(value);
}

async function readCurrentEpochFromChain(fallback: number | null) {
  if (currentEpochInflight) {
    return currentEpochInflight;
  }

  currentEpochInflight = (async () => {
    try {
      const onChainCurrentEpoch = await publicClient.readContract({
        address: CONTRACT_ADDRESS,
        abi: CURRENT_EPOCH_ABI,
        functionName: "currentEpoch",
      });
      const onChainCurrentEpochNum = parseChainEpochNumber(onChainCurrentEpoch);
      if (onChainCurrentEpochNum !== null) {
        currentEpochCache = {
          value: onChainCurrentEpochNum,
          expiresAt: Date.now() + CURRENT_EPOCH_CACHE_MS,
          source: "chain",
        };
        return onChainCurrentEpochNum;
      }
    } catch {
      // Fall back to indexed meta when RPC is unavailable.
    }

    currentEpochCache = {
      value: fallback,
      expiresAt: Date.now() + CURRENT_EPOCH_CACHE_MS,
      source: "indexed",
    };
    return fallback;
  })().finally(() => {
    currentEpochInflight = null;
  });

  return currentEpochInflight;
}

function refreshCurrentEpochFromChainInBackground(storedCurrentEpoch: number) {
  if (currentEpochBackgroundRefresh) return;

  currentEpochBackgroundRefresh = (async () => {
    try {
      const onChainCurrentEpoch = await publicClient.readContract({
        address: CONTRACT_ADDRESS,
        abi: CURRENT_EPOCH_ABI,
        functionName: "currentEpoch",
      });
      const onChainCurrentEpochNum = parseChainEpochNumber(onChainCurrentEpoch);
      if (onChainCurrentEpochNum !== null && onChainCurrentEpochNum >= storedCurrentEpoch) {
        currentEpochCache = {
          value: onChainCurrentEpochNum,
          expiresAt: Date.now() + CURRENT_EPOCH_CACHE_MS,
          source: "chain",
        };
      }
    } catch {
      // Keep serving indexed meta when RPC is slow or unavailable.
    } finally {
      currentEpochBackgroundRefresh = null;
    }
  })();
}

async function resolveFreshCurrentEpochNumber(options: { preferOnChain?: boolean } = {}) {
  const now = Date.now();
  if (
    currentEpochCache &&
    currentEpochCache.expiresAt > now &&
    (!options.preferOnChain || currentEpochCache.source === "chain")
  ) {
    return currentEpochCache.value;
  }

  const storedCurrentEpoch = getMetaNumber("currentEpoch");
  if (options.preferOnChain) {
    return readCurrentEpochFromChain(isValidEpochNumber(storedCurrentEpoch) ? storedCurrentEpoch : null);
  }

  if (isValidEpochNumber(storedCurrentEpoch)) {
    currentEpochCache = {
      value: storedCurrentEpoch,
      expiresAt: now + CURRENT_EPOCH_CACHE_MS,
      source: "indexed",
    };

    refreshCurrentEpochFromChainInBackground(storedCurrentEpoch);

    return storedCurrentEpoch;
  }

  return readCurrentEpochFromChain(null);
}

function readIndexedDeposits(user: string, currentEpochNum: number | null) {
  const raw = getUserBetsMap(user, 5000) as Record<string, DepositRow>;
  if (!raw || typeof raw !== "object") {
    return [] as DepositRow[];
  }

  let deposits = Object.values(raw) as DepositRow[];
  deposits = filterByCurrentEpoch(deposits, currentEpochNum);
  deposits = deposits.filter((d) => {
    const blockNumber = parseStoredBlockNumber(d.blockNumber);
    if (blockNumber > 0n && blockNumber < CONTRACT_DEPLOY_BLOCK) return false;
    return true;
  });
  return dedupeDeposits(deposits).map(normalizeDepositRow).filter(hasDepositTiles);
}

async function recoverDepositsFromChain(user: string, currentEpochNum: number | null) {
  if (!ENABLE_FINALIZED_CHAIN_RECOVERY) return [];

  const latestIndexedBlock = getMetaBigInt("lastIndexedBlock");
  const headBlock = await publicClient.getBlockNumber();
  const recoveryRange = planFinalizedDepositsRecoveryRange({
    enabled: ENABLE_FINALIZED_CHAIN_RECOVERY,
    headBlock,
    finalityBlocks: INDEXER_FINALITY_BLOCKS,
    contractDeployBlock: CONTRACT_DEPLOY_BLOCK,
    latestIndexedBlock,
    recentWindowBlocks: RECENT_RECOVERY_BLOCK_WINDOW,
  });
  if (recoveryRange === null) return [];

  return await fetchDepositsFromChain(
    user,
    currentEpochNum,
    recoveryRange.fromBlock,
    recoveryRange.toBlock,
  );
}

async function recoverDepositsWithGlobalBound(user: string, currentEpochNum: number | null) {
  const now = Date.now();
  const normalizedUser = user.toLowerCase();
  const userLastStartedAt = depositsRecoveryStartedByUser.get(normalizedUser) ?? 0;
  if (
    depositsRecoveryInflight ||
    now - lastGlobalDepositsRecoveryAt < DEPOSITS_GLOBAL_RECOVERY_MIN_INTERVAL_MS ||
    now - userLastStartedAt < DEPOSITS_BACKGROUND_RECOVERY_COOLDOWN_MS
  ) {
    return null;
  }

  lastGlobalDepositsRecoveryAt = now;
  if (depositsRecoveryStartedByUser.has(normalizedUser)) {
    depositsRecoveryStartedByUser.delete(normalizedUser);
  } else if (depositsRecoveryStartedByUser.size >= DEPOSITS_USER_COOLDOWN_MAX_ENTRIES) {
    const oldestKey = depositsRecoveryStartedByUser.keys().next().value;
    if (oldestKey !== undefined) {
      depositsRecoveryStartedByUser.delete(oldestKey);
    }
  }
  depositsRecoveryStartedByUser.set(normalizedUser, now);
  const task = recoverDepositsFromChain(user, currentEpochNum);
  depositsRecoveryInflight = task;
  try {
    return await task;
  } finally {
    if (depositsRecoveryInflight === task) {
      depositsRecoveryInflight = null;
    }
  }
}

async function buildDepositsPayload(
  user: string,
  includeRewards = false,
  options: DepositsBuildOptions = {},
): Promise<DepositsBuildResult> {
  const indexedCurrentEpochNum = getMetaNumber("currentEpoch");
  const currentEpochNum = ENABLE_FINALIZED_CHAIN_RECOVERY
    ? await resolveFreshCurrentEpochNumber({
        preferOnChain: Boolean(options.allowSlowRecovery),
      })
    : isValidEpochNumber(indexedCurrentEpochNum)
      ? indexedCurrentEpochNum
      : null;
  let deposits = readIndexedDeposits(user, currentEpochNum);
  const provenance = {
    coverage: "partial" as const,
    indexedThroughBlock: getCanonicalLastIndexedBlock(),
  };

  const indexedEpochLag =
    currentEpochNum && indexedCurrentEpochNum ? currentEpochNum - indexedCurrentEpochNum : 0;
  const shouldAttemptRecovery =
    ENABLE_FINALIZED_CHAIN_RECOVERY &&
    (deposits.length === 0 || indexedEpochLag >= DEPOSIT_RECOVERY_EPOCH_LAG);

  if (shouldAttemptRecovery && options.allowSlowRecovery) {
    const recovered = await recoverDepositsWithGlobalBound(user, currentEpochNum);
    if (recovered && recovered.length > 0) {
      deposits = dedupeDeposits([...deposits, ...recovered]).map(normalizeDepositRow).filter(hasDepositTiles);
    }
  }

  deposits = sortDepositsDesc(deposits).slice(0, 5000);
  const lifetimeStats =
    typeof storageModule.getUserLifetimeAchievementStats === "function"
      ? storageModule.getUserLifetimeAchievementStats(user)
      : undefined;
  const lifetimeStatsField =
    lifetimeStats && (deposits.length > 0 || lifetimeStats.uniqueEpochsCount > 0)
      ? { lifetimeStats }
      : {};
  const firstBetWon =
    lifetimeStats
      ? lifetimeStats.firstBetWon === true
      : deposits.length > 0 && typeof storageModule.getUserEarliestBetWon === "function"
        ? storageModule.getUserEarliestBetWon(user)
        : false;
  const firstBetWonField = firstBetWon ? { firstBetWon: true } : {};

  if (!includeRewards || deposits.length === 0) {
    return {
      payload: { deposits, ...provenance, ...firstBetWonField, ...lifetimeStatsField },
      recoveryNeeded: shouldAttemptRecovery,
    };
  }

  const epochs = [...new Set(
    deposits
      .map((row) => parseStoredEpochNumber(row.epoch))
      .filter(isSafePositiveInteger),
  )].slice(0, INLINE_REWARD_EPOCH_LIMIT);
  const releaseRewardSlot = acquireResponseConcurrencySlot(
    DEPOSITS_INLINE_REWARDS_CONCURRENCY_BUDGET_KEY,
    MAX_CONCURRENT_DEPOSITS_INLINE_REWARDS,
  );
  if (!releaseRewardSlot) {
    return {
      payload: {
        deposits,
        ...provenance,
        ...firstBetWonField,
        ...lifetimeStatsField,
        epochs: {},
        rewards: {},
        rewardsStatus: "unavailable",
      },
      recoveryNeeded: shouldAttemptRecovery,
    };
  }
  let slotReleased = false;
  const releaseSlotOnce = () => {
    if (slotReleased) return;
    slotReleased = true;
    releaseRewardSlot();
  };
  try {
    const rewardSummaryPromise = loadRewardMapsForUserEpochs(user, epochs).finally(releaseSlotOnce);
    // Avoid unhandled rejection if the timeout wins while reward enrichment finishes warming cache in the background.
    void rewardSummaryPromise.catch(() => {});
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    const rewardSummary = await Promise.race([
      rewardSummaryPromise,
      new Promise<null>((resolve) => {
        timeoutHandle = setTimeout(() => resolve(null), INLINE_REWARD_ENRICH_TIMEOUT_MS);
      }),
    ]).finally(() => {
      if (timeoutHandle !== null) clearTimeout(timeoutHandle);
    });
    if (rewardSummary === null) {
      return {
        payload: {
          deposits,
          ...provenance,
          ...firstBetWonField,
          ...lifetimeStatsField,
          epochs: {},
          rewards: {},
          rewardsStatus: "unavailable",
        },
        recoveryNeeded: shouldAttemptRecovery,
      };
    }
    return {
      payload: {
        deposits,
        ...provenance,
        ...firstBetWonField,
        ...lifetimeStatsField,
        epochs: rewardSummary.epochs,
        rewards: rewardSummary.rewards,
        rewardsStatus: "available",
      },
      recoveryNeeded: shouldAttemptRecovery,
    };
  } catch (error) {
    releaseSlotOnce();
    logRouteError(ROUTE_METRIC_KEY, error, { user, includeRewards, phase: "reward-enrichment" });
    return {
      payload: {
        deposits,
        ...provenance,
        ...firstBetWonField,
        ...lifetimeStatsField,
        epochs: {},
        rewards: {},
        rewardsStatus: "unavailable",
      },
      recoveryNeeded: shouldAttemptRecovery,
    };
  }
}

function startDepositsRefresh(cacheKey: string, user: string, includeRewards: boolean) {
  let watermark: string;
  try {
    watermark = getDepositsDataWatermark();
  } catch (error) {
    logRouteError(ROUTE_METRIC_KEY, error, { user, includeRewards, phase: "watermark" });
    return;
  }
  startVersionedBackgroundRefresh({
    cache: depositsRouteCache,
    cacheKey,
    ttlMs: DEPOSITS_ROUTE_CACHE_MS,
    routeMetricKey: ROUTE_METRIC_KEY,
    shouldSkip: () =>
      depositsBuildInflight.has(cacheKey) || depositsCacheWatermarks.getStale(cacheKey) === watermark,
    build: () => buildDepositsPayload(user, includeRewards, { allowSlowRecovery: true }),
    toPayload: (result) => result.payload,
    onCommit: (result) => {
      const rewardsUnavailable =
        "rewardsStatus" in result.payload && result.payload.rewardsStatus === "unavailable";
      if (result.recoveryNeeded || rewardsUnavailable) {
        depositsCacheWatermarks.delete(cacheKey);
        return;
      }
      depositsCacheWatermarks.set(cacheKey, watermark, DEPOSITS_ROUTE_CACHE_MS);
    },
    onError: (error) => {
      logRouteError(ROUTE_METRIC_KEY, error, { user, includeRewards, phase: "background-refresh" });
    },
  });
}

export async function GET(request: NextRequest) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-deposits",
    limit: 20,
    windowMs: 60_000,
  });
  if (rateLimited) return applyNoStoreHeaders(rateLimited);

  const userParam = request.nextUrl.searchParams.get("user");
  const includeRewards = request.nextUrl.searchParams.get("includeRewards") === "1";
  let user: `0x${string}`;
  try {
    user = getAddress(userParam ?? "").toLowerCase() as `0x${string}`;
  } catch {
    return jsonNoStore({ deposits: [], error: "Missing or invalid ?user=0x..." }, 400);
  }

  const metric = beginRouteMetric(ROUTE_METRIC_KEY);
  const cacheKey = includeRewards ? `${user}:rewards` : user;
  let currentWatermark: string;
  try {
    currentWatermark = getDepositsDataWatermark();
  } catch (error) {
    logRouteError(ROUTE_METRIC_KEY, error, { user, includeRewards, phase: "watermark" });
    failRouteMetric(metric, 503);
    return jsonNoStore({ deposits: [], error: "Deposit index watermark is unavailable" }, 503);
  }
  const now = Date.now();
  const cached = depositsRouteCache.getFresh(cacheKey, now);
  const cachedWatermark = depositsCacheWatermarks.getFresh(cacheKey, now);
  if (cached && cachedWatermark === currentWatermark) {
    markRouteCacheHit(ROUTE_METRIC_KEY);
    finishRouteMetric(metric, 200);
    return jsonNoStore(cached);
  }
  const staleCache = cached ?? depositsRouteCache.getStale(cacheKey);
  if (staleCache) {
    markRouteStaleServed(ROUTE_METRIC_KEY);
    startDepositsRefresh(cacheKey, user, includeRewards);
    finishRouteMetric(metric, 200);
    return jsonNoStore(staleCache);
  }

  try {
    const inflightBuild = depositsBuildInflight.get(cacheKey);
    const result = inflightBuild
      ? (markRouteInflightJoin(ROUTE_METRIC_KEY), await inflightBuild)
      : await (() => {
          const { buildPromise } = startVersionedInflightBuild({
            cache: depositsRouteCache,
            cacheKey,
            ttlMs: DEPOSITS_ROUTE_CACHE_MS,
            build: () =>
              buildDepositsPayload(user, includeRewards, { allowSlowRecovery: false }).finally(() => {
                depositsBuildInflight.delete(cacheKey);
              }),
            toPayload: (result) => result.payload,
            onCommit: (result) => {
              const rewardsUnavailable =
                "rewardsStatus" in result.payload && result.payload.rewardsStatus === "unavailable";
              if (result.recoveryNeeded || rewardsUnavailable) {
                depositsCacheWatermarks.delete(cacheKey);
                return;
              }
              depositsCacheWatermarks.set(cacheKey, currentWatermark, DEPOSITS_ROUTE_CACHE_MS);
            },
          });
          depositsBuildInflight.set(cacheKey, buildPromise);
          return buildPromise;
        })();

    if (result.recoveryNeeded) {
      startDepositsRefresh(cacheKey, user, includeRewards);
    }

    finishRouteMetric(metric, 200);
    return jsonNoStore(result.payload);
  } catch (err) {
    logRouteError(ROUTE_METRIC_KEY, err, { user, includeRewards });
    failRouteMetric(metric, 500);
    return jsonNoStore(
      { deposits: [], error: "Unable to load deposits" },
      500,
    );
  }
}

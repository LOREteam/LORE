import { formatUnits, getAddress, type Abi } from "viem";
import { GAME_ABI } from "../../../config/generated/lineaOreV11Abi";
import { normalizeV11EpochTuple } from "../../lib/v11Adapters";
import { CONTRACT_ADDRESS, isSafePositiveInteger, publicClient } from "./dataBridge";
import { parseLineaAmountWei } from "../../lib/tokenAmountMath";
import {
  getBetRowsByEpochs,
  getBetRowsByUserAndEpochs,
  getEpochMapByIds,
  getMetaBigInt,
  getPublicReadModelRevision,
} from "../../../server/storage";
import { createRouteCache } from "./routeCache";
import { parseReadModelEpochNumber, parseReadModelTileId } from "./readModelSafety";
import { parseStoredBlockNumberOrZero } from "./storedNumberParsing";
import {
  isRecoveryContextCurrent,
  loadFinalizedRecoveryContext,
  type FinalizedRecoveryContext,
} from "./jackpotsService";

const READ_ABI: Abi = GAME_ABI;
const MULTICALL_CHUNK = 100;
const MAX_EPOCHS_PER_REQUEST = 400;
const REWARD_SUMMARY_CACHE_TTL_MS = 30_000;
const REWARD_SUMMARY_CACHE_MAX_KEYS = 200;
const IMMUTABLE_EPOCH_CACHE_MAX_KEYS = 1_024;
const IMMUTABLE_EPOCH_CACHE_TTL_MS = 5 * 60_000;
type ImmutableEpochCacheEntry = {
  row: RewardEpochRuntimeRow;
  cachedAt: number;
};
const immutableResolvedEpochCache = new Map<string, ImmutableEpochCacheEntry>();
let highestObservedIndexedBlock = -1n;

function syncImmutableEpochCacheWithIndexedBlock() {
  const lastBlock = typeof getMetaBigInt === "function" ? getMetaBigInt("lastIndexedBlock") : null;
  if (lastBlock === null) return;
  if (highestObservedIndexedBlock >= 0n && lastBlock < highestObservedIndexedBlock) {
    // Indexer rolled back after a reorg; clear cached resolved epochs.
    immutableResolvedEpochCache.clear();
  }
  highestObservedIndexedBlock = lastBlock;
}

function readSafeRewardRevision(): string {
  try {
    if (typeof getPublicReadModelRevision === "function") {
      return getPublicReadModelRevision();
    }
  } catch {
    // Fall through to lastIndexedBlock metadata when read-model revision helper is unavailable.
  }
  const lastBlock = typeof getMetaBigInt === "function" ? getMetaBigInt("lastIndexedBlock") : null;
  return `blk:${lastBlock?.toString() ?? "0"}`;
}

function setImmutableResolvedEpoch(
  epoch: number,
  row: RewardEpochRuntimeRow,
  _revision: string,
  now = Date.now(),
): void {
  const key = `${CONTRACT_ADDRESS.toLowerCase()}:${epoch}`;
  if (immutableResolvedEpochCache.has(key)) {
    immutableResolvedEpochCache.delete(key);
  } else if (immutableResolvedEpochCache.size >= IMMUTABLE_EPOCH_CACHE_MAX_KEYS) {
    const oldestKey = immutableResolvedEpochCache.keys().next().value;
    if (oldestKey !== undefined) {
      immutableResolvedEpochCache.delete(oldestKey);
    }
  }
  immutableResolvedEpochCache.set(key, { row, cachedAt: now });
}

function getImmutableResolvedEpoch(
  epoch: number,
  _revision: string,
  now = Date.now(),
): RewardEpochRuntimeRow | undefined {
  syncImmutableEpochCacheWithIndexedBlock();
  const key = `${CONTRACT_ADDRESS.toLowerCase()}:${epoch}`;
  const hit = immutableResolvedEpochCache.get(key);
  if (!hit) return undefined;
  if (now - hit.cachedAt > IMMUTABLE_EPOCH_CACHE_TTL_MS) {
    immutableResolvedEpochCache.delete(key);
    return undefined;
  }
  immutableResolvedEpochCache.delete(key);
  immutableResolvedEpochCache.set(key, hit);
  return hit.row;
}

export type RewardEpochRow = {
  winningTile: number;
  rewardPool: string;
  isDailyJackpot: boolean;
  isWeeklyJackpot: boolean;
};

export type RewardRow = {
  reward: string;
  winReward: string;
  nearMissReward: string;
  winningTile: number;
  rewardPool: string;
  winningTilePool: string;
  userWinningAmount: string;
  adjacentUserStake: string;
};

type RewardMapsForUserEpochs = {
  epochs: Record<string, RewardEpochRow>;
  rewards: Record<string, RewardRow>;
};

type RewardEpochRuntimeRow = {
  winningTile: number;
  totalPool: string;
  rewardPool: string;
  rewardPoolWei: bigint;
  nearMissPoolWei: bigint;
  nearMissTotalStakeWei: bigint;
  hasNearMissMetadata: boolean;
  isDailyJackpot: boolean;
  isWeeklyJackpot: boolean;
  resolvedBlock: bigint | null;
};

const GRID_SIDE = 5;

export function getOrthogonalAdjacentTiles(winTile: number): number[] {
  if (!Number.isInteger(winTile) || winTile < 1 || winTile > 25) return [];
  const idx = winTile - 1;
  const row = Math.floor(idx / GRID_SIDE);
  const col = idx % GRID_SIDE;
  const neighbors: number[] = [];
  if (row > 0) neighbors.push(winTile - GRID_SIDE);
  if (row + 1 < GRID_SIDE) neighbors.push(winTile + GRID_SIDE);
  if (col > 0) neighbors.push(winTile - 1);
  if (col + 1 < GRID_SIDE) neighbors.push(winTile + 1);
  return neighbors;
}

function extractNearMissTupleFields(raw: unknown): { nearMissPoolWei: bigint; nearMissTotalStakeWei: bigint } {
  if (Array.isArray(raw) && raw.length >= 11) {
    const nearMissPoolWei = typeof raw[2] === "bigint" && raw[2] > 0n ? raw[2] : 0n;
    const nearMissTotalStakeWei = typeof raw[3] === "bigint" && raw[3] > 0n ? raw[3] : 0n;
    return { nearMissPoolWei, nearMissTotalStakeWei };
  }
  return { nearMissPoolWei: 0n, nearMissTotalStakeWei: 0n };
}

const rewardSummaryCache = createRouteCache<RewardMapsForUserEpochs>(REWARD_SUMMARY_CACHE_MAX_KEYS);

function getRewardSummaryCacheKey(user: string, epochs: number[], revision: string) {
  const sorted = epochs.toSorted((a, b) => a - b);
  return `${revision}:${getAddress(user).toLowerCase()}:${sorted.join(",")}`;
}

async function loadEpochRows(epochs: number[], revision: string): Promise<{
  epochRows: Record<string, RewardEpochRuntimeRow>;
  recoveryContext: FinalizedRecoveryContext | null;
}> {
  const now = Date.now();
  const normalizedEpochs = [...new Set(
    epochs.filter(isSafePositiveInteger),
  )].slice(0, MAX_EPOCHS_PER_REQUEST);

  const epochRows: Record<string, RewardEpochRuntimeRow> = {};
  const uncachedEpochs: number[] = [];
  for (const epoch of normalizedEpochs) {
    const cachedEpoch = getImmutableResolvedEpoch(epoch, revision, now);
    if (cachedEpoch) {
      epochRows[String(epoch)] = cachedEpoch;
    } else {
      uncachedEpochs.push(epoch);
    }
  }

  const storedRows = uncachedEpochs.length > 0 ? getEpochMapByIds(uncachedEpochs) : {};
  const missingEpochs: number[] = [];

  for (const epoch of uncachedEpochs) {
    const stored = storedRows[String(epoch)];
    const storedWinningTile = stored ? parseReadModelTileId(stored.winningTile) : null;
    if (stored && storedWinningTile !== null) {
      const hasStoredNearMiss =
        stored.nearMissPool !== undefined && stored.nearMissTotalStake !== undefined;
      const parsedResolvedBlock = stored.resolvedBlock
        ? parseStoredBlockNumberOrZero(stored.resolvedBlock)
        : 0n;
      const runtimeRow: RewardEpochRuntimeRow = {
        winningTile: storedWinningTile,
        totalPool: stored.totalPool,
        rewardPool: stored.rewardPool,
        rewardPoolWei: parseLineaAmountWei(stored.rewardPool),
        nearMissPoolWei: hasStoredNearMiss ? parseLineaAmountWei(stored.nearMissPool!) : 0n,
        nearMissTotalStakeWei: hasStoredNearMiss ? parseLineaAmountWei(stored.nearMissTotalStake!) : 0n,
        hasNearMissMetadata: hasStoredNearMiss,
        isDailyJackpot: Boolean(stored.isDailyJackpot),
        isWeeklyJackpot: Boolean(stored.isWeeklyJackpot),
        resolvedBlock: parsedResolvedBlock > 0n ? parsedResolvedBlock : null,
      };
      epochRows[String(epoch)] = runtimeRow;
      if (hasStoredNearMiss) {
        setImmutableResolvedEpoch(epoch, runtimeRow, revision, now);
      }
    } else {
      missingEpochs.push(epoch);
    }
  }

  if (missingEpochs.length === 0) {
    return { epochRows, recoveryContext: null };
  }
  const recoveryContext = await loadFinalizedRecoveryContext();
  if (recoveryContext === null) {
    return { epochRows, recoveryContext: null };
  }

  for (let offset = 0; offset < missingEpochs.length; offset += MULTICALL_CHUNK) {
    const chunk = missingEpochs.slice(offset, offset + MULTICALL_CHUNK);
    const results = await publicClient.multicall({
      contracts: chunk.map((epoch) => ({
        address: CONTRACT_ADDRESS,
        abi: READ_ABI,
        functionName: "epochs",
        args: [BigInt(epoch)],
      })),
      blockNumber: recoveryContext.blockNumber,
    });

    chunk.forEach((epoch, index) => {
      const rawResult = results[index]?.result;
      const row = normalizeV11EpochTuple(rawResult);
      if (!row) return;
      const isResolved = Boolean(row[3]);
      const totalPool = row[0];
      const rewardPool = row[1];
      const { nearMissPoolWei, nearMissTotalStakeWei } = extractNearMissTupleFields(rawResult);
      const winningTile = parseReadModelTileId(row[2]);
      if (!isResolved || (rewardPool <= 0n && nearMissPoolWei <= 0n) || winningTile === null) return;
      const recovered: RewardEpochRuntimeRow = {
        winningTile,
        totalPool: formatUnits(totalPool, 18),
        rewardPool: formatUnits(rewardPool, 18),
        rewardPoolWei: rewardPool,
        nearMissPoolWei,
        nearMissTotalStakeWei,
        hasNearMissMetadata: true,
        isDailyJackpot: Boolean(row[4]),
        isWeeklyJackpot: Boolean(row[5]),
        resolvedBlock: null,
      };
      epochRows[String(epoch)] = recovered;
    });
  }

  if (!(await isRecoveryContextCurrent(recoveryContext))) {
    for (const epoch of missingEpochs) delete epochRows[String(epoch)];
    return { epochRows, recoveryContext: null };
  }
  for (const epoch of missingEpochs) {
    const recovered = epochRows[String(epoch)];
    if (recovered && recovered.hasNearMissMetadata) {
      setImmutableResolvedEpoch(epoch, recovered, revision, now);
    }
  }
  return { epochRows, recoveryContext };
}

export async function loadRewardMapsForUserEpochs(
  user: string,
  epochs: number[],
): Promise<RewardMapsForUserEpochs> {
  const normalizedUser = getAddress(user).toLowerCase() as `0x${string}`;
  const normalizedEpochs = [...new Set(
    epochs.filter(isSafePositiveInteger),
  )].slice(0, MAX_EPOCHS_PER_REQUEST);
  if (normalizedEpochs.length === 0) {
    return { epochs: {}, rewards: {} };
  }

  const revision = readSafeRewardRevision();
  const cacheKey = getRewardSummaryCacheKey(normalizedUser, normalizedEpochs, revision);
  const cached = rewardSummaryCache.getFresh(cacheKey);
  if (cached) {
    return cached;
  }

  const inflight = rewardSummaryCache.getInflight(cacheKey);
  if (inflight) {
    return inflight;
  }

  const task: Promise<RewardMapsForUserEpochs> = (async (): Promise<RewardMapsForUserEpochs> => {
    const { epochRows: epochMap, recoveryContext } = await loadEpochRows(
      normalizedEpochs,
      revision,
    );
    const indexedThroughBlock =
      typeof getMetaBigInt === "function" ? getMetaBigInt("lastIndexedBlock") : null;
    const winningEpochs = Object.entries(epochMap)
      .flatMap(([epoch, row]) => {
        const parsedEpoch = parseReadModelEpochNumber(epoch);
        return parsedEpoch !== null && isSafePositiveInteger(parsedEpoch)
          ? [{
              epoch: parsedEpoch,
              winningTile: BigInt(row.winningTile),
              rewardPool: row.rewardPool,
              needsEpochTuple: !row.hasNearMissMetadata && parseLineaAmountWei(row.totalPool) > 0n,
            }]
          : [];
      });

    const rewards: Record<string, RewardRow> = {};
    const serializedEpochs: Record<string, RewardEpochRow> = Object.fromEntries(
      Object.entries(epochMap).map(([epoch, row]) => [
        epoch,
        {
          winningTile: row.winningTile,
          rewardPool: row.rewardPool,
          isDailyJackpot: row.isDailyJackpot,
          isWeeklyJackpot: row.isWeeklyJackpot,
        },
      ]),
    );

    if (winningEpochs.length === 0) {
      return { epochs: serializedEpochs, rewards };
    }

    const indexedUserStakesByEpoch = new Map<number, bigint[]>();
    const epochIds = winningEpochs.map((entry) => entry.epoch);
    const indexedBets = typeof getBetRowsByUserAndEpochs === "function"
      ? getBetRowsByUserAndEpochs(normalizedUser, epochIds)
      : typeof getBetRowsByEpochs === "function"
        ? getBetRowsByEpochs(epochIds)
        : [];
    for (const bet of indexedBets) {
      if (bet.user.trim().toLowerCase() !== normalizedUser) continue;
      const parsedEpoch = parseReadModelEpochNumber(bet.epoch);
      if (parsedEpoch === null || !isSafePositiveInteger(parsedEpoch)) continue;
      let perTile = indexedUserStakesByEpoch.get(parsedEpoch);
      if (!perTile) {
        perTile = Array.from({ length: 25 }, () => 0n);
        indexedUserStakesByEpoch.set(parsedEpoch, perTile);
      }
      const tileIds = Array.isArray(bet.tileIds) ? bet.tileIds : [];
      const amounts = Array.isArray(bet.amounts) ? bet.amounts : [];
      const fallbackPerTileWei =
        tileIds.length > 0 ? parseLineaAmountWei(bet.totalAmount) / BigInt(tileIds.length) : 0n;
      for (let i = 0; i < tileIds.length; i += 1) {
        const tileId = parseReadModelTileId(tileIds[i]);
        if (tileId === null) continue;
        const stakeWei =
          typeof amounts[i] === "string" && amounts[i]!.trim().length > 0
            ? parseLineaAmountWei(amounts[i])
            : fallbackPerTileWei;
        if (stakeWei > 0n) {
          perTile[tileId - 1] = (perTile[tileId - 1] ?? 0n) + stakeWei;
        }
      }
    }

    const hasCompleteIndexedBetsForEpoch = (epoch: number) => {
      if (!indexedUserStakesByEpoch.has(epoch)) return false;
      const sourceEpoch = epochMap[String(epoch)];
      if (!sourceEpoch || sourceEpoch.resolvedBlock === null || sourceEpoch.resolvedBlock <= 0n) {
        return false;
      }
      return indexedThroughBlock !== null && indexedThroughBlock >= sourceEpoch.resolvedBlock;
    };

    let hadSubcallFailure = false;
    for (let offset = 0; offset < winningEpochs.length; offset += MULTICALL_CHUNK) {
      const chunk = winningEpochs.slice(offset, offset + MULTICALL_CHUNK);
      const chainFallbackEntries = chunk.filter((entry) => !hasCompleteIndexedBetsForEpoch(entry.epoch));
      const epochTupleEntries = chunk.filter((entry) => entry.needsEpochTuple);
      const pinnedMulticallBlock =
        recoveryContext?.blockNumber ??
        (indexedThroughBlock !== null &&
        indexedThroughBlock > 0n &&
        chunk.every((entry) => {
          const sourceEpoch = epochMap[String(entry.epoch)];
          return (
            sourceEpoch !== undefined &&
            sourceEpoch.resolvedBlock !== null &&
            sourceEpoch.resolvedBlock > 0n &&
            indexedThroughBlock >= sourceEpoch.resolvedBlock
          );
        })
          ? indexedThroughBlock
          : undefined);
      const contracts = [
        ...chainFallbackEntries.map((entry) => ({
          address: CONTRACT_ADDRESS,
          abi: READ_ABI,
          functionName: "getUserBets" as const,
          args: [BigInt(entry.epoch), normalizedUser] as const,
        })),
        ...chunk.map((entry) => ({
          address: CONTRACT_ADDRESS,
          abi: READ_ABI,
          functionName: "tilePools" as const,
          args: [BigInt(entry.epoch), entry.winningTile] as const,
        })),
        ...epochTupleEntries.map((entry) => ({
          address: CONTRACT_ADDRESS,
          abi: READ_ABI,
          functionName: "epochs" as const,
          args: [BigInt(entry.epoch)] as const,
        })),
      ];
      const combinedResults = await publicClient.multicall({
        contracts,
        ...(pinnedMulticallBlock !== undefined ? { blockNumber: pinnedMulticallBlock } : {}),
      });
      const userBetsSlice = combinedResults.slice(0, chainFallbackEntries.length);
      const tilePoolSlice = combinedResults.slice(
        chainFallbackEntries.length,
        chainFallbackEntries.length + chunk.length,
      );
      const epochTupleSlice = combinedResults.slice(chainFallbackEntries.length + chunk.length);

      const fallbackBetsByEpoch = new Map<number, readonly bigint[] | null>();
      chainFallbackEntries.forEach((entry, idx) => {
        const subcall = userBetsSlice[idx];
        if (!subcall || subcall.status !== "success") {
          hadSubcallFailure = true;
          fallbackBetsByEpoch.set(entry.epoch, null);
          return;
        }
        const userBetsRaw = subcall.result;
        fallbackBetsByEpoch.set(
          entry.epoch,
          Array.isArray(userBetsRaw) ? (userBetsRaw as readonly bigint[]) : null,
        );
      });

      epochTupleEntries.forEach((entry, idx) => {
        const sourceEpoch = epochMap[String(entry.epoch)];
        if (!sourceEpoch) return;
        const subcall = epochTupleSlice[idx];
        if (!subcall || subcall.status !== "success") {
          hadSubcallFailure = true;
          return;
        }
        const { nearMissPoolWei, nearMissTotalStakeWei } = extractNearMissTupleFields(subcall.result);
        sourceEpoch.nearMissPoolWei = nearMissPoolWei;
        sourceEpoch.nearMissTotalStakeWei = nearMissTotalStakeWei;
        sourceEpoch.hasNearMissMetadata = true;
      });

      chunk.forEach((entry, index) => {
        const sourceEpoch = epochMap[String(entry.epoch)];
        if (!sourceEpoch) return;
        const tilePoolSubcall = tilePoolSlice[index];
        if (!tilePoolSubcall || tilePoolSubcall.status !== "success") {
          hadSubcallFailure = true;
          return;
        }
        const userBetsArr =
          fallbackBetsByEpoch.get(entry.epoch) ??
          indexedUserStakesByEpoch.get(entry.epoch) ??
          null;
        const winTileIdx = sourceEpoch.winningTile - 1;
        const userWinningAmount =
          userBetsArr && winTileIdx >= 0 && winTileIdx < userBetsArr.length
            ? (typeof userBetsArr[winTileIdx] === "bigint" ? userBetsArr[winTileIdx] : 0n)
            : 0n;
        const winningTilePool = (tilePoolSubcall.result as bigint | undefined) ?? 0n;

        let winRewardWei = 0n;
        if (userWinningAmount > 0n && winningTilePool > 0n && sourceEpoch.rewardPoolWei > 0n) {
          winRewardWei = (sourceEpoch.rewardPoolWei * userWinningAmount) / winningTilePool;
        }

        let nearMissRewardWei = 0n;
        let adjacentUserStakeWei = 0n;
        if (userBetsArr && sourceEpoch.nearMissPoolWei > 0n && sourceEpoch.nearMissTotalStakeWei > 0n) {
          for (const neighborTile of getOrthogonalAdjacentTiles(sourceEpoch.winningTile)) {
            const stake = userBetsArr[neighborTile - 1];
            if (typeof stake === "bigint" && stake > 0n) {
              adjacentUserStakeWei += stake;
            }
          }
          if (adjacentUserStakeWei > 0n) {
            nearMissRewardWei =
              (sourceEpoch.nearMissPoolWei * adjacentUserStakeWei) / sourceEpoch.nearMissTotalStakeWei;
          }
        }

        const totalRewardWei = winRewardWei + nearMissRewardWei;
        if (totalRewardWei <= 0n) return;

        rewards[String(entry.epoch)] = {
          reward: formatUnits(totalRewardWei, 18),
          winReward: formatUnits(winRewardWei, 18),
          nearMissReward: formatUnits(nearMissRewardWei, 18),
          winningTile: sourceEpoch.winningTile,
          rewardPool: entry.rewardPool,
          winningTilePool: formatUnits(winningTilePool, 18),
          userWinningAmount: formatUnits(
            userWinningAmount > 0n ? userWinningAmount : adjacentUserStakeWei,
            18,
          ),
          adjacentUserStake: formatUnits(adjacentUserStakeWei, 18),
        };
      });
    }

    const payload = { epochs: serializedEpochs, rewards };
    if (!hadSubcallFailure) {
      rewardSummaryCache.set(cacheKey, payload, REWARD_SUMMARY_CACHE_TTL_MS);
    }
    return payload;
  })()
    .finally(() => {
      rewardSummaryCache.clearInflight(cacheKey, task);
    });

  return rewardSummaryCache.setInflight(cacheKey, task);
}

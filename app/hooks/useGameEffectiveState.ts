"use client";

import { useEffect, useMemo, useState } from "react";
import {
  EpochTuple,
  mergeIndexedTilePools,
} from "./useGameData.helpers";
import { normalizeV11EpochTuple } from "../lib/v11Adapters";

const positiveBigIntOrUndefined = (value: bigint | null | undefined) =>
  value != null && value > 0n ? value : undefined;

export function resolveLatestPositiveEpoch(
  actualCurrentEpoch?: bigint | null,
  fallbackCurrentEpoch?: bigint | null,
): bigint | undefined {
  const live = positiveBigIntOrUndefined(actualCurrentEpoch);
  const fallback = positiveBigIntOrUndefined(fallbackCurrentEpoch);
  if (live != null && fallback != null) {
    return live >= fallback ? live : fallback;
  }
  return live ?? fallback;
}

export function pickFresherEpochTuple(
  liveTuple: EpochTuple | null | undefined,
  fallbackTuple: EpochTuple | null | undefined,
): EpochTuple | undefined {
  if (!liveTuple) return fallbackTuple ?? undefined;
  if (!fallbackTuple) return liveTuple;
  if (fallbackTuple[3] && !liveTuple[3]) return fallbackTuple;
  if (liveTuple[3] && !fallbackTuple[3]) return liveTuple;
  if (fallbackTuple[0] > liveTuple[0]) return fallbackTuple;
  return liveTuple;
}

const safeNonNegativeIntOrNull = (value: bigint | number | null | undefined): number | null => {
  if (typeof value === "bigint") {
    return value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
  }
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  return null;
};

interface UseGameEffectiveStateOptions {
  actualCurrentEpoch?: bigint | null;
  fallbackCurrentEpoch?: bigint | null;
  gridDisplayEpochBigInt: bigint | null;
  gridEpochData?: unknown;
  fallbackCurrentEpochData?: unknown;
  fallbackPreviousEpoch?: bigint | null;
  fallbackPreviousEpochData?: unknown;
  tileData?: unknown;
  fallbackTileData?: unknown;
  fallbackIndexedTilePools?: bigint[] | null;
  gridAndCurrentAreSame: boolean;
  separateCurrentEpochData?: unknown;
  epochEndTime?: bigint | null;
  fallbackEpochEndTime?: bigint | null;
  currentBlock?: bigint | null;
  fallbackCurrentBlock?: bigint | null;
  epochEndBlock?: bigint | null;
  fallbackEpochEndBlock?: bigint | null;
  epochBlocks?: bigint | null;
  fallbackEpochBlocks?: bigint | null;
  pendingEpochBlocks?: bigint | null;
  fallbackPendingEpochBlocks?: bigint | null;
  pendingEpochBlocksEta?: bigint | null;
  fallbackPendingEpochBlocksEta?: bigint | null;
  jackpotInfoRaw?: readonly [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint] | null;
  fallbackJackpotInfoRaw?: readonly [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint] | null;
  surgeActiveRounds?: bigint | number | null;
  fallbackSurgeActiveRounds?: bigint | number | null;
  grandActiveRounds?: bigint | number | null;
  fallbackGrandActiveRounds?: bigint | number | null;
  rolloverPoolRaw?: bigint | null;
  fallbackRolloverPoolRaw?: bigint | null;
  epochDurationSec?: bigint | null;
  fallbackEpochDuration?: bigint | null;
  pendingEpochDuration?: bigint | null;
  fallbackPendingEpochDuration?: bigint | null;
  pendingEpochDurationEta?: bigint | null;
  fallbackPendingEpochDurationEta?: bigint | null;
  pendingEpochDurationEffectiveFromEpoch?: bigint | null;
  fallbackPendingEpochDurationEffectiveFromEpoch?: bigint | null;
}

export function useGameEffectiveState({
  actualCurrentEpoch,
  fallbackCurrentEpoch,
  gridDisplayEpochBigInt,
  gridEpochData,
  fallbackCurrentEpochData,
  fallbackPreviousEpoch,
  fallbackPreviousEpochData,
  tileData,
  fallbackTileData,
  fallbackIndexedTilePools,
  gridAndCurrentAreSame,
  separateCurrentEpochData,
  epochEndTime,
  fallbackEpochEndTime,
  currentBlock,
  fallbackCurrentBlock,
  epochEndBlock,
  fallbackEpochEndBlock,
  epochBlocks,
  fallbackEpochBlocks,
  pendingEpochBlocks,
  fallbackPendingEpochBlocks,
  pendingEpochBlocksEta,
  fallbackPendingEpochBlocksEta,
  jackpotInfoRaw,
  fallbackJackpotInfoRaw,
  surgeActiveRounds,
  fallbackSurgeActiveRounds,
  grandActiveRounds,
  fallbackGrandActiveRounds,
  rolloverPoolRaw,
  fallbackRolloverPoolRaw,
  epochDurationSec,
  fallbackEpochDuration,
  pendingEpochDuration,
  fallbackPendingEpochDuration,
  pendingEpochDurationEta,
  fallbackPendingEpochDurationEta,
  pendingEpochDurationEffectiveFromEpoch,
  fallbackPendingEpochDurationEffectiveFromEpoch,
}: UseGameEffectiveStateOptions) {
  const liveCurrentEpoch = positiveBigIntOrUndefined(actualCurrentEpoch);
  const resolvedCurrentEpoch = resolveLatestPositiveEpoch(actualCurrentEpoch, fallbackCurrentEpoch);
  const liveCoreBehindSnapshot =
    liveCurrentEpoch != null &&
    resolvedCurrentEpoch != null &&
    liveCurrentEpoch < resolvedCurrentEpoch;

  const serverStateMatchesGrid =
    fallbackCurrentEpoch != null &&
    (gridDisplayEpochBigInt == null || gridDisplayEpochBigInt === fallbackCurrentEpoch);
  const serverPreviousMatchesGrid =
    fallbackPreviousEpoch != null &&
    gridDisplayEpochBigInt != null &&
    gridDisplayEpochBigInt === fallbackPreviousEpoch;

  const normalizedGridEpochData = useMemo(() => normalizeV11EpochTuple(gridEpochData), [gridEpochData]);
  const normalizedSeparateEpochData = useMemo(
    () => normalizeV11EpochTuple(separateCurrentEpochData),
    [separateCurrentEpochData],
  );
  const normalizedFallbackEpochData = useMemo(
    () => normalizeV11EpochTuple(fallbackCurrentEpochData),
    [fallbackCurrentEpochData],
  );
  const normalizedFallbackPreviousEpochData = useMemo(
    () => normalizeV11EpochTuple(fallbackPreviousEpochData),
    [fallbackPreviousEpochData],
  );

  const serverGridEpochData = serverStateMatchesGrid
    ? normalizedFallbackEpochData
    : serverPreviousMatchesGrid
      ? normalizedFallbackPreviousEpochData
      : undefined;

  const effectiveGridEpochData = pickFresherEpochTuple(
    normalizedGridEpochData,
    serverGridEpochData,
  );

  const [cachedEpochTileData, setCachedEpochTileData] = useState<{
    epoch: bigint;
    data: unknown;
  } | null>(null);

  const liveOrServerTileData = useMemo(() => {
    const serverTileCandidate = serverStateMatchesGrid ? fallbackTileData : undefined;
    const baseTileData =
      liveCoreBehindSnapshot && serverTileCandidate !== undefined
        ? serverTileCandidate
        : (tileData ?? serverTileCandidate);
    if (!serverStateMatchesGrid) return baseTileData;
    return mergeIndexedTilePools(baseTileData, fallbackIndexedTilePools);
  }, [fallbackIndexedTilePools, fallbackTileData, liveCoreBehindSnapshot, serverStateMatchesGrid, tileData]);

  useEffect(() => {
    if (gridDisplayEpochBigInt == null || !liveOrServerTileData) return;
    setCachedEpochTileData((prev) =>
      prev && prev.epoch === gridDisplayEpochBigInt && prev.data === liveOrServerTileData
        ? prev
        : { epoch: gridDisplayEpochBigInt, data: liveOrServerTileData },
    );
  }, [gridDisplayEpochBigInt, liveOrServerTileData]);

  const effectiveTileData =
    liveOrServerTileData ??
    (gridDisplayEpochBigInt != null && cachedEpochTileData?.epoch === gridDisplayEpochBigInt
      ? cachedEpochTileData.data
      : undefined);

  const snapshotMatchesCurrentEpoch =
    resolvedCurrentEpoch != null && fallbackCurrentEpoch === resolvedCurrentEpoch;

  const currentEpochData = pickFresherEpochTuple(
    gridAndCurrentAreSame ? normalizedGridEpochData : normalizedSeparateEpochData,
    snapshotMatchesCurrentEpoch ? normalizedFallbackEpochData : undefined,
  );

  const effectiveEpochEndTime = useMemo(() => {
    const liveEpochEndTime = liveCoreBehindSnapshot ? undefined : positiveBigIntOrUndefined(epochEndTime);
    const snapshotEpochEndTime = snapshotMatchesCurrentEpoch
      ? positiveBigIntOrUndefined(fallbackEpochEndTime)
      : undefined;
    if (liveEpochEndTime && snapshotEpochEndTime) {
      return liveEpochEndTime > snapshotEpochEndTime ? liveEpochEndTime : snapshotEpochEndTime;
    }
    return liveEpochEndTime ?? snapshotEpochEndTime;
  }, [epochEndTime, fallbackEpochEndTime, liveCoreBehindSnapshot, snapshotMatchesCurrentEpoch]);

  const effectiveCurrentBlock = useMemo(() => {
    const liveBlock = positiveBigIntOrUndefined(currentBlock);
    const snapshotBlock = positiveBigIntOrUndefined(fallbackCurrentBlock);
    if (liveBlock && snapshotBlock) {
      return liveBlock > snapshotBlock ? liveBlock : snapshotBlock;
    }
    return liveBlock ?? snapshotBlock;
  }, [currentBlock, fallbackCurrentBlock]);

  const effectiveEpochEndBlock = useMemo(() => {
    const liveEndBlock = liveCoreBehindSnapshot ? undefined : positiveBigIntOrUndefined(epochEndBlock);
    const snapshotEndBlock = snapshotMatchesCurrentEpoch
      ? positiveBigIntOrUndefined(fallbackEpochEndBlock)
      : undefined;
    if (liveEndBlock && snapshotEndBlock) {
      return liveEndBlock > snapshotEndBlock ? liveEndBlock : snapshotEndBlock;
    }
    return liveEndBlock ?? snapshotEndBlock;
  }, [epochEndBlock, fallbackEpochEndBlock, liveCoreBehindSnapshot, snapshotMatchesCurrentEpoch]);

  const effectiveEpochBlocks =
    (liveCoreBehindSnapshot ? undefined : epochBlocks) ?? fallbackEpochBlocks ?? undefined;
  const effectivePendingEpochBlocks =
    (liveCoreBehindSnapshot ? undefined : pendingEpochBlocks) ?? fallbackPendingEpochBlocks ?? undefined;
  const effectivePendingEpochBlocksEta =
    (liveCoreBehindSnapshot ? undefined : pendingEpochBlocksEta) ?? fallbackPendingEpochBlocksEta ?? undefined;
  const effectiveBlocksLeft = useMemo(() => {
    if (effectiveEpochEndBlock == null || effectiveCurrentBlock == null) return null;
    if (effectiveEpochEndBlock <= effectiveCurrentBlock) return 0;
    let diff = effectiveEpochEndBlock - effectiveCurrentBlock;
    if (effectiveEpochBlocks != null && effectiveEpochBlocks > 0n && diff > effectiveEpochBlocks) {
      diff = effectiveEpochBlocks;
    }
    return diff > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(diff);
  }, [effectiveCurrentBlock, effectiveEpochBlocks, effectiveEpochEndBlock]);

  const effectiveJackpotInfoRaw =
    (liveCoreBehindSnapshot ? undefined : jackpotInfoRaw) ?? fallbackJackpotInfoRaw ?? undefined;
  const effectiveSurgeActiveRounds =
    (liveCoreBehindSnapshot ? null : safeNonNegativeIntOrNull(surgeActiveRounds)) ??
    safeNonNegativeIntOrNull(fallbackSurgeActiveRounds);
  const effectiveGrandActiveRounds =
    (liveCoreBehindSnapshot ? null : safeNonNegativeIntOrNull(grandActiveRounds)) ??
    safeNonNegativeIntOrNull(fallbackGrandActiveRounds);
  const effectiveRolloverPoolRaw =
    (liveCoreBehindSnapshot ? undefined : rolloverPoolRaw) ?? fallbackRolloverPoolRaw ?? undefined;
  const effectiveEpochDurationSec =
    (liveCoreBehindSnapshot ? undefined : epochDurationSec) ?? fallbackEpochDuration ?? undefined;
  const effectivePendingEpochDuration =
    (liveCoreBehindSnapshot ? undefined : pendingEpochDuration) ?? fallbackPendingEpochDuration ?? undefined;
  const effectivePendingEpochDurationEta =
    (liveCoreBehindSnapshot ? undefined : pendingEpochDurationEta) ??
    fallbackPendingEpochDurationEta ??
    undefined;
  const effectivePendingEpochDurationEffectiveFromEpoch =
    (liveCoreBehindSnapshot ? undefined : pendingEpochDurationEffectiveFromEpoch) ??
    fallbackPendingEpochDurationEffectiveFromEpoch ??
    undefined;

  const hasGridEpochData = Boolean(effectiveGridEpochData);
  const hasTileData = Boolean(effectiveTileData);
  const hasBlockTimerReady = Boolean(
    effectiveEpochEndBlock != null &&
      effectiveEpochEndBlock > 0n &&
      effectiveCurrentBlock != null &&
      effectiveCurrentBlock > 0n,
  );
  const timerReady = Boolean(
    resolvedCurrentEpoch != null &&
      resolvedCurrentEpoch > 0n &&
      ((effectiveEpochEndTime != null && effectiveEpochEndTime > 0n) || hasBlockTimerReady),
  );
  const liveStateReady = Boolean(
    resolvedCurrentEpoch != null &&
      resolvedCurrentEpoch > 0n &&
      (timerReady || hasGridEpochData || hasTileData),
  );

  const currentEpochResolved = currentEpochData
    ? Boolean((currentEpochData as EpochTuple)[3])
    : undefined;

  return {
    resolvedCurrentEpoch,
    serverStateMatchesGrid,
    effectiveGridEpochData,
    effectiveTileData,
    currentEpochData,
    currentEpochResolved,
    effectiveEpochEndTime,
    effectiveCurrentBlock,
    effectiveEpochEndBlock,
    effectiveEpochBlocks,
    effectivePendingEpochBlocks,
    effectivePendingEpochBlocksEta,
    effectiveBlocksLeft,
    effectiveJackpotInfoRaw,
    effectiveSurgeActiveRounds,
    effectiveGrandActiveRounds,
    effectiveRolloverPoolRaw,
    effectiveEpochDurationSec,
    effectivePendingEpochDuration,
    effectivePendingEpochDurationEta,
    effectivePendingEpochDurationEffectiveFromEpoch,
    timerReady,
    liveStateReady,
  };
}

"use client";

import { useEffect, useMemo, useRef } from "react";
import { useGameCountdown } from "./useGameCountdown";
import { useGameCoreReads } from "./useGameCoreReads";
import { useGameDerivedState } from "./useGameDerivedState";
import { useGameEffectiveState, resolveLatestPositiveEpoch } from "./useGameEffectiveState";
import { useGameRevealState } from "./useGameEpochPresentation";
import { useGameEpochUiState } from "./useGameEpochUiState";
import { useGameGridReads } from "./useGameGridReads";
import { useGameHistoryData } from "./useGameHistoryData";
import { useGameLiveStateSnapshot, type LiveStateApiResponse } from "./useGameLiveStateSnapshot";
import { getFormattedBalance } from "../lib/balanceFormatting";
import { deriveCurrentRoundEvidence, type CurrentRoundEvidence } from "../lib/currentRoundEvidence";
import { useGamePollingConfig } from "./useGamePollingConfig";
import { createZeroTileUserCounts } from "./useGameData.helpers";
import { useGameUserBets } from "./useGameUserBets";
import { useGameWalletContext } from "./useGameWalletContext";

const ZERO_TILE_USER_COUNTS = Object.freeze(createZeroTileUserCounts()) as unknown as number[];

function shallowEqualObject<T extends object>(left: T | null, right: T | null): boolean {
  if (Object.is(left, right)) return true;
  if (!left || !right) return false;
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord);
  const rightKeys = Object.keys(rightRecord);
  if (leftKeys.length !== rightKeys.length) return false;
  for (let i = 0; i < rightKeys.length; i += 1) {
    const key = rightKeys[i]!;
    if (!Object.prototype.hasOwnProperty.call(leftRecord, key) || !Object.is(leftRecord[key], rightRecord[key])) {
      return false;
    }
  }
  return true;
}

function stabilizeObjectArray<T extends object>(previous: T[] | null, next: T[]): T[] {
  if (!previous) return next;
  let allSame = previous.length === next.length;
  const merged = next.map((item, index) => {
    const prevItem = previous[index];
    if (prevItem && shallowEqualObject(prevItem, item)) {
      return prevItem;
    }
    allSame = false;
    return item;
  });
  return allSame ? previous : merged;
}

interface UseGameDataOptions {
  historyDetailed?: boolean;
  initialServerLiveState?: LiveStateApiResponse | null;
  liveGrid?: boolean;
  preferredAddress?: `0x${string}` | string | null;
}

export function shouldTriggerBlockZeroRefetch(liveContractReadsEnabled: boolean): boolean {
  return Boolean(liveContractReadsEnabled);
}

export function useGameData(options?: UseGameDataOptions) {
  const historyDetailed = options?.historyDetailed ?? false;
  const initialServerLiveState = options?.initialServerLiveState ?? null;
  const liveGrid = options?.liveGrid ?? true;
  const preferredAddress = options?.preferredAddress ?? null;
  const seededCurrentEpoch = initialServerLiveState?.currentEpoch ?? null;
  const seededVisualEpoch = useMemo(() => {
    if (!seededCurrentEpoch) return null;
    try {
      return BigInt(seededCurrentEpoch) > 0n ? seededCurrentEpoch : null;
    } catch {
      return null;
    }
  }, [seededCurrentEpoch]);
  const {
    address,
    chainId,
    walletAddress,
    tokenBalance,
    tokenBalancePending,
    tokenBalanceStatus,
    refetchTokenBalance,
    isPageVisible,
    autoMineSessionActive,
  } = useGameWalletContext({ preferredAddress });

  const {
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
    liveStateBootstrapPending,
    liveContractReadsEnabled,
  } = useGameLiveStateSnapshot({
    initialSnapshot: initialServerLiveState,
    isPageVisible,
    forceLiveContractReads: autoMineSessionActive,
  });

  const {
    visualEpoch,
    setVisualEpoch,
    isRevealing,
    setIsRevealing,
    lockedGridEpoch,
    setLockedGridEpoch,
    gridDisplayEpoch,
    gridDisplayEpochBigInt,
    timeLeft,
    setTimeLeft,
    pollPhase,
    setPollPhase,
  } = useGameEpochUiState({ seededVisualEpoch });

  const {
    epochInterval,
    epochEndInterval,
    liveGridInterval,
    liveUserBetsInterval,
    gridEpochInterval,
  } = useGamePollingConfig({
    isPageVisible,
    pollPhase,
    liveGrid,
    autoMineSessionActive,
    isRevealing,
  });

  const {
    actualCurrentEpoch,
    refetchEpoch,
    epochDurationSec,
    pendingEpochDuration,
    pendingEpochDurationEta,
    pendingEpochDurationEffectiveFromEpoch,
    epochBlocksRaw,
    pendingEpochBlocks,
    pendingEpochBlocksEta,
    jackpotInfoRaw,
    surgeActiveRounds,
    grandActiveRounds,
    rolloverPoolRaw,
  } = useGameCoreReads({
    liveContractReadsEnabled,
    isPageVisible,
    epochInterval,
  });
  const currentEpochForReads = resolveLatestPositiveEpoch(actualCurrentEpoch, fallbackCurrentEpoch);
  const {
    epochEndTime,
    refetchEpochEndTime,
    epochEndBlockRaw,
    refetchEpochEndBlock,
    currentBlockRaw,
    tileData,
    refetchTileData,
    gridAndCurrentAreSame,
    gridEpochData,
    refetchGridEpochData,
    separateCurrentEpochData,
    currentAllowance,
    refetchAllowance,
  } = useGameGridReads({
    liveContractReadsEnabled,
    liveGrid,
    isPageVisible,
    isRevealing,
    walletAddress,
    resolvedCurrentEpoch: currentEpochForReads,
    gridDisplayEpochBigInt,
    epochEndInterval,
    liveGridInterval,
    gridEpochInterval,
  });
  const {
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
  } = useGameEffectiveState({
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
    currentBlock: currentBlockRaw,
    fallbackCurrentBlock,
    epochEndBlock: epochEndBlockRaw,
    fallbackEpochEndBlock,
    epochBlocks: epochBlocksRaw,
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
  });

  const prevCurrentRoundEvidenceRef = useRef<CurrentRoundEvidence | null>(null);
  const currentRoundEvidence = useMemo(() => {
    const next = deriveCurrentRoundEvidence({
      currentEpoch: resolvedCurrentEpoch,
      currentEpochData,
      effectiveEpochEndTime,
      currentBlock: effectiveCurrentBlock,
      epochEndBlock: effectiveEpochEndBlock,
      epochBlocks: effectiveEpochBlocks,
    });
    if (shallowEqualObject(prevCurrentRoundEvidenceRef.current, next)) {
      return prevCurrentRoundEvidenceRef.current!;
    }
    prevCurrentRoundEvidenceRef.current = next;
    return next;
  }, [
    currentEpochData,
    effectiveCurrentBlock,
    effectiveEpochBlocks,
    effectiveEpochEndBlock,
    effectiveEpochEndTime,
    resolvedCurrentEpoch,
  ]);

  const { userBetsAll, refetchUserBets } = useGameUserBets({
    chainId,
    gridDisplayEpochBigInt,
    walletAddress,
    isPageVisible,
    liveUserBetsInterval,
  });

  useGameRevealState({
    actualCurrentEpoch: resolvedCurrentEpoch,
    gridEpochData: effectiveGridEpochData,
    visualEpoch,
    isRevealing,
    lockedGridEpoch,
    setVisualEpoch,
    setIsRevealing,
    setLockedGridEpoch,
    refetchGridEpochData,
    refetchUserBets,
  });

  const tileUserCounts = useMemo(() => {
    if (!gridDisplayEpochBigInt || !liveGrid || !serverStateMatchesGrid || !fallbackTileUserCounts) {
      return ZERO_TILE_USER_COUNTS;
    }
    return fallbackTileUserCounts;
  }, [fallbackTileUserCounts, gridDisplayEpochBigInt, liveGrid, serverStateMatchesGrid]);

  useGameCountdown({
    effectiveEpochEndTime,
    hasBlockCountdown: effectiveBlocksLeft !== null,
    liveContractReadsEnabled,
    liveStateReady: timerReady,
    isRevealing,
    visualEpoch,
    lockedGridEpoch,
    setLockedGridEpoch,
    refetchEpoch,
    refetchGridEpochData,
    refetchEpochEndTime,
    setTimeLeft,
    setPollPhase,
  });

  const lastBlockZeroRefetchAtRef = useRef(0);
  const prevBlocksLeftRef = useRef<number | null>(null);
  useEffect(() => {
    if (!timerReady || effectiveBlocksLeft === null) return;
    const nextPhase = effectiveBlocksLeft === 0 ? "fast" : effectiveBlocksLeft <= 2 ? "medium" : "slow";
    setPollPhase(nextPhase);
    const prevBlocks = prevBlocksLeftRef.current;
    prevBlocksLeftRef.current = effectiveBlocksLeft;
    const now = Date.now();
    const justHitBlockZero = effectiveBlocksLeft === 0 && prevBlocks !== null && prevBlocks > 0;
    const shouldRetryStalledBlockZero =
      effectiveBlocksLeft === 0 &&
      !isRevealing &&
      isPageVisible &&
      now - lastBlockZeroRefetchAtRef.current >= 5_000;
    if (justHitBlockZero || shouldRetryStalledBlockZero) {
      lastBlockZeroRefetchAtRef.current = now;
      if (visualEpoch && !lockedGridEpoch && !isRevealing) {
        setLockedGridEpoch(visualEpoch);
      }
      if (shouldTriggerBlockZeroRefetch(liveContractReadsEnabled)) {
        refetchEpoch();
        refetchGridEpochData();
        refetchEpochEndBlock();
      }
    }
  }, [
    effectiveBlocksLeft,
    isPageVisible,
    isRevealing,
    liveContractReadsEnabled,
    lockedGridEpoch,
    refetchEpoch,
    refetchEpochEndBlock,
    refetchGridEpochData,
    setLockedGridEpoch,
    setPollPhase,
    timerReady,
    visualEpoch,
  ]);

  const tokenBalanceFormatted = useMemo(
    () => getFormattedBalance(tokenBalance) ?? undefined,
    [tokenBalance],
  );

  const {
    jackpotInfo: rawJackpotInfo,
    rolloverAmount,
    realTotalStaked,
    formattedLineaBalance,
    winningTileId,
    hasMyWinningBet,
    currentEpochJackpotInfo,
    jackpotAmount,
    tileViewData: rawTileViewData,
    epochDurationChange: rawEpochDurationChange,
    epochBlocksChange: rawEpochBlocksChange,
  } = useGameDerivedState({
    chainId,
    effectiveJackpotInfoRaw,
    effectiveSurgeActiveRounds,
    effectiveGrandActiveRounds,
    effectiveRolloverPoolRaw,
    effectiveTileData,
    tokenBalanceFormatted,
    isRevealing,
    effectiveGridEpochData,
    gridDisplayEpochBigInt,
    walletAddress,
    isPageVisible,
    tileUserCounts,
    userBetsAll,
    effectiveEpochDurationSec,
    effectivePendingEpochDuration,
    effectivePendingEpochDurationEta,
    effectivePendingEpochDurationEffectiveFromEpoch,
    effectiveEpochBlocks,
    effectivePendingEpochBlocks,
    effectivePendingEpochBlocksEta,
  });

  const {
    historyViewData: rawHistoryViewData,
    historyError,
    historyLoading,
    historyRefreshing,
    refetchHistory,
    historyPage,
    setHistoryPage,
    maxHistoryPages,
  } = useGameHistoryData({
    chainId,
    historyDetailed,
    isPageVisible,
    resolvedCurrentEpoch,
    walletAddress,
  });

  const prevJackpotInfoRef = useRef<typeof rawJackpotInfo>(null);
  const jackpotInfo = useMemo(() => {
    if (shallowEqualObject(prevJackpotInfoRef.current, rawJackpotInfo)) {
      return prevJackpotInfoRef.current;
    }
    prevJackpotInfoRef.current = rawJackpotInfo;
    return rawJackpotInfo;
  }, [rawJackpotInfo]);

  const prevTileViewDataRef = useRef<typeof rawTileViewData | null>(null);
  const tileViewData = useMemo(() => {
    const stabilized = stabilizeObjectArray(prevTileViewDataRef.current, rawTileViewData);
    prevTileViewDataRef.current = stabilized;
    return stabilized;
  }, [rawTileViewData]);

  const prevHistoryViewDataRef = useRef<typeof rawHistoryViewData | null>(null);
  const historyViewData = useMemo(() => {
    const stabilized = stabilizeObjectArray(prevHistoryViewDataRef.current, rawHistoryViewData);
    prevHistoryViewDataRef.current = stabilized;
    return stabilized;
  }, [rawHistoryViewData]);

  const prevEpochDurationChangeRef = useRef<typeof rawEpochDurationChange>(null);
  const epochDurationChange = useMemo(() => {
    if (shallowEqualObject(prevEpochDurationChangeRef.current, rawEpochDurationChange)) {
      return prevEpochDurationChangeRef.current;
    }
    prevEpochDurationChangeRef.current = rawEpochDurationChange;
    return rawEpochDurationChange;
  }, [rawEpochDurationChange]);

  const prevEpochBlocksChangeRef = useRef<typeof rawEpochBlocksChange>(null);
  const epochBlocksChange = useMemo(() => {
    if (shallowEqualObject(prevEpochBlocksChangeRef.current, rawEpochBlocksChange)) {
      return prevEpochBlocksChangeRef.current;
    }
    prevEpochBlocksChangeRef.current = rawEpochBlocksChange;
    return rawEpochBlocksChange;
  }, [rawEpochBlocksChange]);

  return useMemo(
    () => ({
      address,
      chainId,
      visualEpoch,
      gridDisplayEpoch,
      isRevealing,
      timeLeft,
      blocksLeft: effectiveBlocksLeft,
      realTotalStaked,
      rolloverAmount,
      jackpotInfo,
      formattedLineaBalance,
      tokenBalance,
      tokenBalancePending,
    tokenBalanceStatus,
      refetchTokenBalance,
      winningTileId,
      hasMyWinningBet,
      isDailyJackpot: currentEpochJackpotInfo.isDailyJackpot,
      isWeeklyJackpot: currentEpochJackpotInfo.isWeeklyJackpot,
      jackpotAmount,
      currentEpochResolved,
      currentRoundEvidence,
      tileViewData,
      currentAllowance,
      actualCurrentEpoch: resolvedCurrentEpoch,
      historyViewData,
      historyError,
      historyLoading,
      historyRefreshing,
      epochDurationChange,
      epochBlocksChange,
      liveStateBootstrapPending,
      liveStateReady,
      timerReady,
      refetchEpoch,
      refetchGridEpochData,
      refetchTileData,
      refetchUserBets,
      refetchAllowance,
      refetchHistory,
      setHistoryPage,
      historyPage,
      maxHistoryPages,
    }),
    [
      address,
      chainId,
      visualEpoch,
      gridDisplayEpoch,
      isRevealing,
      timeLeft,
      effectiveBlocksLeft,
      realTotalStaked,
      rolloverAmount,
      jackpotInfo,
      formattedLineaBalance,
      tokenBalance,
      tokenBalancePending,
    tokenBalanceStatus,
      refetchTokenBalance,
      winningTileId,
      hasMyWinningBet,
      currentEpochJackpotInfo.isDailyJackpot,
      currentEpochJackpotInfo.isWeeklyJackpot,
      jackpotAmount,
      currentEpochResolved,
      currentRoundEvidence,
      tileViewData,
      currentAllowance,
      resolvedCurrentEpoch,
      historyViewData,
      historyError,
      historyLoading,
      historyRefreshing,
      epochDurationChange,
      epochBlocksChange,
      liveStateBootstrapPending,
      liveStateReady,
      timerReady,
      refetchEpoch,
      refetchGridEpochData,
      refetchTileData,
      refetchUserBets,
      refetchAllowance,
      refetchHistory,
      setHistoryPage,
      historyPage,
      maxHistoryPages,
    ],
  );
}

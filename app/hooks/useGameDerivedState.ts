"use client";

import { useMemo } from "react";
import { useReadContract } from "wagmi";
import { formatDecimalTextFixed } from "../lib/balanceFormatting";
import { CONTRACT_ADDRESS, GAME_ABI } from "../lib/constants";
import {
  buildCurrentEpochJackpotInfo,
  buildCurrentJackpotAmount,
  buildEpochDurationChange,
  buildJackpotInfo,
  buildRealTotalStaked,
  buildRolloverAmount,
  buildTileViewData,
  buildWinningTileId,
} from "./useGameData.helpers";

interface UseGameDerivedStateOptions {
  chainId: number;
  effectiveJackpotInfoRaw: unknown;
  effectiveSurgeActiveRounds?: number | null;
  effectiveGrandActiveRounds?: number | null;
  effectiveRolloverPoolRaw: unknown;
  effectiveTileData: unknown;
  tokenBalanceFormatted?: string;
  isRevealing: boolean;
  effectiveGridEpochData: unknown;
  gridDisplayEpochBigInt: bigint | null;
  walletAddress?: `0x${string}`;
  isPageVisible: boolean;
  tileUserCounts: number[];
  userBetsAll?: bigint[];
  effectiveEpochDurationSec: unknown;
  effectivePendingEpochDuration: unknown;
  effectivePendingEpochDurationEta: unknown;
  effectivePendingEpochDurationEffectiveFromEpoch: unknown;
  effectiveEpochBlocks?: unknown;
  effectivePendingEpochBlocks?: unknown;
  effectivePendingEpochBlocksEta?: unknown;
}

export function useGameDerivedState({
  chainId,
  effectiveJackpotInfoRaw,
  effectiveSurgeActiveRounds = null,
  effectiveGrandActiveRounds = null,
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
}: UseGameDerivedStateOptions) {
  const jackpotInfo = useMemo(
    () =>
      buildJackpotInfo(effectiveJackpotInfoRaw, {
        surgeActiveRounds: effectiveSurgeActiveRounds,
        grandActiveRounds: effectiveGrandActiveRounds,
      }),
    [effectiveJackpotInfoRaw, effectiveSurgeActiveRounds, effectiveGrandActiveRounds],
  );
  const rolloverAmount = useMemo(() => buildRolloverAmount(effectiveRolloverPoolRaw), [effectiveRolloverPoolRaw]);
  const realTotalStaked = useMemo(
    () => buildRealTotalStaked(effectiveTileData, effectiveRolloverPoolRaw),
    [effectiveTileData, effectiveRolloverPoolRaw],
  );
  const formattedLineaBalance = useMemo(
    () => (tokenBalanceFormatted ? formatDecimalTextFixed(tokenBalanceFormatted, 2) : null),
    [tokenBalanceFormatted],
  );
  const winningTileId = useMemo(
    () => buildWinningTileId(isRevealing, effectiveGridEpochData),
    [isRevealing, effectiveGridEpochData],
  );

  const hasUserBetsArray = Array.isArray(userBetsAll);
  const { data: myWinningBetRaw } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "userTileBets",
    args:
      gridDisplayEpochBigInt && walletAddress && winningTileId !== null
        ? [gridDisplayEpochBigInt, BigInt(winningTileId), walletAddress]
        : undefined,
    chainId,
    query: {
      enabled: !!gridDisplayEpochBigInt && !!walletAddress && winningTileId !== null && !hasUserBetsArray,
      refetchInterval: isPageVisible ? (isRevealing ? 750 : 5000) : 15000,
    },
  });

  const currentEpochJackpotInfo = useMemo(
    () => buildCurrentEpochJackpotInfo(effectiveGridEpochData),
    [effectiveGridEpochData],
  );
  const jackpotAmount = useMemo(
    () => buildCurrentJackpotAmount(jackpotInfo, currentEpochJackpotInfo),
    [jackpotInfo, currentEpochJackpotInfo],
  );
  const tileViewData = useMemo(
    () => buildTileViewData(effectiveTileData, tileUserCounts, userBetsAll),
    [effectiveTileData, tileUserCounts, userBetsAll],
  );
  const hasMyWinningBet = useMemo(() => {
    if (winningTileId === null) {
      return false;
    }
    if (Array.isArray(userBetsAll) && winningTileId >= 1 && winningTileId <= userBetsAll.length) {
      const betOnWinningTile = userBetsAll[winningTileId - 1];
      if (typeof betOnWinningTile === "bigint") {
        return betOnWinningTile > 0n;
      }
    }
    if (typeof myWinningBetRaw === "bigint") {
      return myWinningBetRaw > 0n;
    }
    return tileViewData.some((tile) => tile.tileId === winningTileId && tile.hasMyBet);
  }, [myWinningBetRaw, tileViewData, userBetsAll, winningTileId]);
  const epochDurationChange = useMemo(() => {
    return buildEpochDurationChange(
      effectiveEpochDurationSec,
      effectivePendingEpochDuration,
      effectivePendingEpochDurationEta,
      effectivePendingEpochDurationEffectiveFromEpoch,
    );
  }, [
    effectiveEpochDurationSec,
    effectivePendingEpochDuration,
    effectivePendingEpochDurationEta,
    effectivePendingEpochDurationEffectiveFromEpoch,
  ]);
  const epochBlocksChange = useMemo(() => {
    return buildEpochDurationChange(
      effectiveEpochBlocks,
      effectivePendingEpochBlocks,
      effectivePendingEpochBlocksEta,
      null,
    );
  }, [
    effectiveEpochBlocks,
    effectivePendingEpochBlocks,
    effectivePendingEpochBlocksEta,
  ]);

  return useMemo(
    () => ({
      jackpotInfo,
      rolloverAmount,
      realTotalStaked,
      formattedLineaBalance,
      winningTileId,
      hasMyWinningBet,
      currentEpochJackpotInfo,
      jackpotAmount,
      tileViewData,
      epochDurationChange,
      epochBlocksChange,
    }),
    [
      jackpotInfo,
      rolloverAmount,
      realTotalStaked,
      formattedLineaBalance,
      winningTileId,
      hasMyWinningBet,
      currentEpochJackpotInfo,
      jackpotAmount,
      tileViewData,
      epochDurationChange,
      epochBlocksChange,
    ],
  );
}

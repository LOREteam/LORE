"use client";

import { useMemo } from "react";
import { useBlockNumber, useReadContract } from "wagmi";
import { APP_CHAIN_ID, CONTRACT_ADDRESS, GAME_ABI, LINEA_TOKEN_ADDRESS, TOKEN_ABI } from "../lib/constants";

interface UseGameGridReadsOptions {
  liveContractReadsEnabled: boolean;
  liveGrid: boolean;
  isPageVisible: boolean;
  isRevealing: boolean;
  walletAddress?: `0x${string}`;
  resolvedCurrentEpoch?: bigint;
  gridDisplayEpochBigInt: bigint | null;
  epochEndInterval: number | false;
  liveGridInterval: number | false;
  gridEpochInterval: number | false;
}

export function getGameGridReadQueryFlags({
  liveContractReadsEnabled,
  isRevealing,
  resolvedCurrentEpoch,
  gridDisplayEpochBigInt,
}: {
  liveContractReadsEnabled: boolean;
  isRevealing: boolean;
  resolvedCurrentEpoch?: bigint;
  gridDisplayEpochBigInt: bigint | null;
}) {
  return {
    epochQueriesEnabled: liveContractReadsEnabled && !!resolvedCurrentEpoch,
    tileQueryEnabled: (liveContractReadsEnabled || isRevealing) && !!gridDisplayEpochBigInt,
    gridEpochQueryEnabled: (liveContractReadsEnabled || isRevealing) && !!gridDisplayEpochBigInt,
  };
}

export function useGameGridReads({
  liveContractReadsEnabled,
  liveGrid,
  isPageVisible,
  isRevealing,
  walletAddress,
  resolvedCurrentEpoch,
  gridDisplayEpochBigInt,
  epochEndInterval,
  liveGridInterval,
  gridEpochInterval,
}: UseGameGridReadsOptions) {
  const chainId = APP_CHAIN_ID;

  const { epochQueriesEnabled, tileQueryEnabled, gridEpochQueryEnabled } = getGameGridReadQueryFlags({
    liveContractReadsEnabled,
    isRevealing,
    resolvedCurrentEpoch,
    gridDisplayEpochBigInt,
  });

  const { data: epochEndTimeData, refetch: refetchEpochEndTime } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "epochEndTime",
    chainId,
    query: { enabled: epochQueriesEnabled, refetchInterval: epochEndInterval },
  });

  const { data: epochEndBlockData, refetch: refetchEpochEndBlock } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "epochEndBlock",
    chainId,
    query: { enabled: epochQueriesEnabled, refetchInterval: epochEndInterval },
  });

  const { data: currentBlockData } = useBlockNumber({
    chainId,
    query: { enabled: epochQueriesEnabled, refetchInterval: epochEndInterval },
  });

  const { data: tileDataRaw, refetch: refetchTileData } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "getTileData",
    args: gridDisplayEpochBigInt ? [gridDisplayEpochBigInt] : undefined,
    chainId,
    query: {
      enabled: tileQueryEnabled,
      // T-41: When SSE is healthy (`!liveContractReadsEnabled`), avoid 500ms/3s RPC polling during reveal;
      // when hidden with inactive Auto-Miner (`liveGridInterval === false`), stop background polling.
      refetchInterval: !liveContractReadsEnabled ? false : liveGridInterval,
    },
  });

  const prefetchEpoch = useMemo(
    () =>
      liveGrid &&
      isRevealing &&
      resolvedCurrentEpoch &&
      gridDisplayEpochBigInt &&
      resolvedCurrentEpoch !== gridDisplayEpochBigInt
        ? resolvedCurrentEpoch
        : undefined,
    [liveGrid, isRevealing, resolvedCurrentEpoch, gridDisplayEpochBigInt],
  );

  useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "getTileData",
    args: prefetchEpoch ? [prefetchEpoch] : undefined,
    chainId,
    query: { enabled: liveContractReadsEnabled && !!prefetchEpoch && isPageVisible, refetchInterval: 0 },
  });

  useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "getUserBets",
    args: prefetchEpoch && walletAddress ? [prefetchEpoch, walletAddress] : undefined,
    chainId,
    query: {
      enabled: liveContractReadsEnabled && !!prefetchEpoch && !!walletAddress && isPageVisible,
      refetchInterval: 0,
    },
  });

  const gridAndCurrentAreSame =
    gridDisplayEpochBigInt != null &&
    resolvedCurrentEpoch != null &&
    gridDisplayEpochBigInt === resolvedCurrentEpoch;

  const { data: gridEpochDataRaw, refetch: refetchGridEpochData } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "epochs",
    args: gridDisplayEpochBigInt ? [gridDisplayEpochBigInt] : undefined,
    chainId,
    query: {
      enabled: gridEpochQueryEnabled,
      // T-41: Prevent 500ms reveal polling storm across all tabs when SSE stream is healthy.
      refetchInterval: !liveContractReadsEnabled ? false : gridEpochInterval,
    },
  });

  const separateCurrentEpochQueryEnabled =
    liveContractReadsEnabled && !!resolvedCurrentEpoch && !gridAndCurrentAreSame;

  const { data: separateCurrentEpochDataRaw } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "epochs",
    args: resolvedCurrentEpoch ? [resolvedCurrentEpoch] : undefined,
    chainId,
    query: {
      enabled: separateCurrentEpochQueryEnabled,
      refetchInterval: !liveContractReadsEnabled ? false : liveGridInterval,
    },
  });

  const { data: currentAllowanceData, refetch: refetchAllowance } = useReadContract({
    address: LINEA_TOKEN_ADDRESS,
    abi: TOKEN_ABI,
    functionName: "allowance",
    args: walletAddress ? [walletAddress, CONTRACT_ADDRESS] : undefined,
    chainId,
    query: { enabled: !!walletAddress },
  });

  const epochEndTime = epochQueriesEnabled ? epochEndTimeData : undefined;
  const epochEndBlockRaw = epochQueriesEnabled ? epochEndBlockData : undefined;
  const currentBlockRaw = epochQueriesEnabled ? currentBlockData : undefined;
  const tileData = tileQueryEnabled ? tileDataRaw : undefined;
  const gridEpochData = gridEpochQueryEnabled ? gridEpochDataRaw : undefined;
  const separateCurrentEpochData = separateCurrentEpochQueryEnabled
    ? separateCurrentEpochDataRaw
    : undefined;
  const currentAllowance = walletAddress ? currentAllowanceData : undefined;

  return useMemo(
    () => ({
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
    }),
    [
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
    ],
  );
}

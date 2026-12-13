"use client";

import { useEffect, useMemo, useRef } from "react";
import { useReadContract } from "wagmi";
import { CONTRACT_ADDRESS, GAME_ABI } from "../lib/constants";

const HEALTHY_SSE_USER_BETS_FALLBACK_MS = 15_000;

interface UseGameUserBetsOptions {
  chainId: number;
  gridDisplayEpochBigInt: bigint | null;
  walletAddress?: `0x${string}`;
  isPageVisible: boolean;
  liveUserBetsInterval: number | false;
  liveContractReadsEnabled?: boolean;
}

export function resolveUserBetsRefetchInterval({
  isPageVisible,
  liveUserBetsInterval,
  liveContractReadsEnabled,
}: {
  isPageVisible: boolean;
  liveUserBetsInterval: number | false;
  liveContractReadsEnabled?: boolean;
}): number | false {
  if (liveUserBetsInterval === false) return false;
  if (!isPageVisible) return 60_000;
  // When SSE live stream is healthy (or outside fast 1s Auto-Miner mode), avoid 1s/3s RPC spam;
  // epoch transitions and bet mutations trigger immediate refetches with a 15s safety fallback.
  if (liveContractReadsEnabled === false) {
    return Math.max(liveUserBetsInterval, HEALTHY_SSE_USER_BETS_FALLBACK_MS);
  }
  if (liveContractReadsEnabled === undefined && liveUserBetsInterval !== 1_000) {
    return Math.max(liveUserBetsInterval, HEALTHY_SSE_USER_BETS_FALLBACK_MS);
  }
  return liveUserBetsInterval;
}

export function useGameUserBets({
  chainId,
  gridDisplayEpochBigInt,
  walletAddress,
  isPageVisible,
  liveUserBetsInterval,
  liveContractReadsEnabled,
}: UseGameUserBetsOptions) {
  const enabled = Boolean(gridDisplayEpochBigInt && walletAddress);
  const refetchInterval = resolveUserBetsRefetchInterval({
    isPageVisible,
    liveUserBetsInterval,
    liveContractReadsEnabled,
  });

  const { data: userBetsAllRaw, refetch: refetchUserBets } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "getUserBets",
    args: enabled ? [gridDisplayEpochBigInt!, walletAddress!] : undefined,
    chainId,
    query: {
      enabled,
      refetchInterval,
    },
  });

  const lastEpochKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const epochKey = gridDisplayEpochBigInt ? gridDisplayEpochBigInt.toString() : null;
    if (!enabled || !epochKey) {
      lastEpochKeyRef.current = epochKey;
      return;
    }
    if (lastEpochKeyRef.current !== null && lastEpochKeyRef.current !== epochKey) {
      void refetchUserBets();
    }
    lastEpochKeyRef.current = epochKey;
  }, [enabled, gridDisplayEpochBigInt, refetchUserBets]);

  const userBetsAll = enabled ? (userBetsAllRaw as bigint[] | undefined) : undefined;

  return useMemo(
    () => ({
      userBetsAll,
      refetchUserBets,
    }),
    [refetchUserBets, userBetsAll],
  );
}

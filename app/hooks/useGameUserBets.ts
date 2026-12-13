"use client";

import { useMemo } from "react";
import { useReadContract } from "wagmi";
import { CONTRACT_ADDRESS, GAME_ABI } from "../lib/constants";

interface UseGameUserBetsOptions {
  chainId: number;
  gridDisplayEpochBigInt: bigint | null;
  walletAddress?: `0x${string}`;
  isPageVisible: boolean;
  liveUserBetsInterval: number | false;
}

export function useGameUserBets({
  chainId,
  gridDisplayEpochBigInt,
  walletAddress,
  isPageVisible,
  liveUserBetsInterval,
}: UseGameUserBetsOptions) {
  const enabled = Boolean(gridDisplayEpochBigInt && walletAddress);
  const { data: userBetsAllRaw, refetch: refetchUserBets } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "getUserBets",
    args: enabled ? [gridDisplayEpochBigInt!, walletAddress!] : undefined,
    chainId,
    query: {
      enabled,
      refetchInterval: isPageVisible ? liveUserBetsInterval : (liveUserBetsInterval === false ? false : 60_000),
    },
  });

  const userBetsAll = enabled ? (userBetsAllRaw as bigint[] | undefined) : undefined;

  return useMemo(
    () => ({
      userBetsAll,
      refetchUserBets,
    }),
    [refetchUserBets, userBetsAll],
  );
}

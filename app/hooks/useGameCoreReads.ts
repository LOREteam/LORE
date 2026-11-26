"use client";

import { useMemo } from "react";
import { useReadContract } from "wagmi";
import { APP_CHAIN_ID, CONTRACT_ADDRESS, GAME_ABI } from "../lib/constants";
import { buildV11JackpotTuple } from "../lib/v11Adapters";

interface UseGameCoreReadsOptions {
  liveContractReadsEnabled: boolean;
  isPageVisible: boolean;
  epochInterval: number;
}

export function useGameCoreReads({
  liveContractReadsEnabled,
  isPageVisible,
  epochInterval,
}: UseGameCoreReadsOptions) {
  const chainId = APP_CHAIN_ID;

  const { data: actualCurrentEpoch, refetch: refetchEpoch } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "currentEpoch",
    chainId,
    query: { enabled: liveContractReadsEnabled, refetchInterval: epochInterval },
  });

  const { data: epochDurationSec } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "epochDuration",
    chainId,
    query: { enabled: liveContractReadsEnabled, refetchInterval: isPageVisible ? 15000 : 30000 },
  });

  const { data: pendingEpochDuration } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "pendingEpochDuration",
    chainId,
    query: { enabled: liveContractReadsEnabled, refetchInterval: isPageVisible ? 30000 : 60000 },
  });

  const { data: pendingEpochDurationEta } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "pendingEpochDurationEta",
    chainId,
    query: { enabled: liveContractReadsEnabled, refetchInterval: isPageVisible ? 30000 : 60000 },
  });

  const pendingEpochDurationEffectiveFromEpoch = undefined;

  const { data: surgeJackpotPoolRaw } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "surgeJackpotPool",
    chainId,
    query: { enabled: liveContractReadsEnabled, refetchInterval: isPageVisible ? 15000 : 30000 },
  });

  const { data: grandJackpotPoolRaw } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "grandJackpotPool",
    chainId,
    query: { enabled: liveContractReadsEnabled, refetchInterval: isPageVisible ? 15000 : 30000 },
  });

  const { data: surgeWindowStartRaw } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "surgeWindowStart",
    chainId,
    query: { enabled: liveContractReadsEnabled, refetchInterval: isPageVisible ? 30000 : 60000 },
  });

  const { data: grandWindowStartRaw } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "grandWindowStart",
    chainId,
    query: { enabled: liveContractReadsEnabled, refetchInterval: isPageVisible ? 30000 : 60000 },
  });

  const jackpotInfoRaw = useMemo(() => {
    if (surgeJackpotPoolRaw === undefined && grandJackpotPoolRaw === undefined) return undefined;
    return buildV11JackpotTuple({
      surgePool: typeof surgeJackpotPoolRaw === "bigint" ? surgeJackpotPoolRaw : 0n,
      grandPool: typeof grandJackpotPoolRaw === "bigint" ? grandJackpotPoolRaw : 0n,
      surgeWindowStart: typeof surgeWindowStartRaw === "bigint" ? surgeWindowStartRaw : 0n,
      grandWindowStart: typeof grandWindowStartRaw === "bigint" ? grandWindowStartRaw : 0n,
    });
  }, [surgeJackpotPoolRaw, grandJackpotPoolRaw, surgeWindowStartRaw, grandWindowStartRaw]);

  const { data: rolloverPoolRaw } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "rolloverPool",
    chainId,
    query: { enabled: liveContractReadsEnabled, refetchInterval: isPageVisible ? 15000 : 30000 },
  });

  return useMemo(
    () => ({
      actualCurrentEpoch,
      refetchEpoch,
      epochDurationSec,
      pendingEpochDuration,
      pendingEpochDurationEta,
      pendingEpochDurationEffectiveFromEpoch,
      jackpotInfoRaw,
      rolloverPoolRaw,
    }),
    [
      actualCurrentEpoch,
      refetchEpoch,
      epochDurationSec,
      pendingEpochDuration,
      pendingEpochDurationEta,
      pendingEpochDurationEffectiveFromEpoch,
      jackpotInfoRaw,
      rolloverPoolRaw,
    ],
  );
}

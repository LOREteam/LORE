"use client";

import { useMemo } from "react";
import { useReadContract, useReadContracts } from "wagmi";
import { APP_CHAIN_ID, CONTRACT_ADDRESS, GAME_ABI } from "../lib/constants";
import { buildV11JackpotTuple } from "../lib/v11Adapters";

interface UseGameCoreReadsOptions {
  liveContractReadsEnabled: boolean;
  isPageVisible: boolean;
  epochInterval: number | false;
}

export function useGameCoreReads({
  liveContractReadsEnabled,
  isPageVisible,
  epochInterval,
}: UseGameCoreReadsOptions) {
  const chainId = APP_CHAIN_ID;

  const { data: actualCurrentEpochData, refetch: refetchEpoch } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "currentEpoch",
    chainId,
    query: { enabled: liveContractReadsEnabled, refetchInterval: epochInterval },
  });

  const coreContracts = useMemo(
    () => [
      { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "epochDuration" as const, chainId },
      { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "pendingEpochDuration" as const, chainId },
      { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "pendingEpochDurationEta" as const, chainId },
      { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "epochBlocks" as const, chainId },
      { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "pendingEpochBlocks" as const, chainId },
      { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "pendingEpochBlocksEta" as const, chainId },
      { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "surgeJackpotPool" as const, chainId },
      { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "grandJackpotPool" as const, chainId },
      { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "surgeWindowStart" as const, chainId },
      { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "grandWindowStart" as const, chainId },
      { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "surgeActiveRounds" as const, chainId },
      { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "grandActiveRounds" as const, chainId },
      { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "rolloverPool" as const, chainId },
    ],
    [chainId],
  );

  const { data: coreResults } = useReadContracts({
    contracts: coreContracts,
    query: {
      enabled: liveContractReadsEnabled,
      refetchInterval: isPageVisible ? 15000 : (epochInterval === false ? false : 30000),
    },
  });

  const readBigIntResult = (index: number): bigint | undefined => {
    const val = coreResults?.[index]?.result;
    return typeof val === "bigint" ? val : undefined;
  };

  const pendingEpochDurationEffectiveFromEpoch = undefined;

  const actualCurrentEpoch = liveContractReadsEnabled ? actualCurrentEpochData : undefined;
  const epochDurationSec = liveContractReadsEnabled ? readBigIntResult(0) : undefined;
  const pendingEpochDuration = liveContractReadsEnabled ? readBigIntResult(1) : undefined;
  const pendingEpochDurationEta = liveContractReadsEnabled ? readBigIntResult(2) : undefined;
  const epochBlocksRaw = liveContractReadsEnabled ? readBigIntResult(3) : undefined;
  const pendingEpochBlocks = liveContractReadsEnabled ? readBigIntResult(4) : undefined;
  const pendingEpochBlocksEta = liveContractReadsEnabled ? readBigIntResult(5) : undefined;
  const surgeJackpotPoolRaw = liveContractReadsEnabled ? readBigIntResult(6) : undefined;
  const grandJackpotPoolRaw = liveContractReadsEnabled ? readBigIntResult(7) : undefined;
  const surgeWindowStartRaw = liveContractReadsEnabled ? readBigIntResult(8) : undefined;
  const grandWindowStartRaw = liveContractReadsEnabled ? readBigIntResult(9) : undefined;
  const surgeActiveRoundsRaw = liveContractReadsEnabled ? readBigIntResult(10) : undefined;
  const grandActiveRoundsRaw = liveContractReadsEnabled ? readBigIntResult(11) : undefined;
  const rolloverPoolRaw = liveContractReadsEnabled ? readBigIntResult(12) : undefined;

  const surgeActiveRounds =
    typeof surgeActiveRoundsRaw === "bigint" &&
    surgeActiveRoundsRaw >= 0n &&
    surgeActiveRoundsRaw <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(surgeActiveRoundsRaw)
      : undefined;

  const grandActiveRounds =
    typeof grandActiveRoundsRaw === "bigint" &&
    grandActiveRoundsRaw >= 0n &&
    grandActiveRoundsRaw <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(grandActiveRoundsRaw)
      : undefined;

  const jackpotInfoRaw = useMemo(() => {
    if (surgeJackpotPoolRaw === undefined && grandJackpotPoolRaw === undefined) return undefined;
    return buildV11JackpotTuple({
      surgePool: typeof surgeJackpotPoolRaw === "bigint" ? surgeJackpotPoolRaw : 0n,
      grandPool: typeof grandJackpotPoolRaw === "bigint" ? grandJackpotPoolRaw : 0n,
      surgeWindowStart: typeof surgeWindowStartRaw === "bigint" ? surgeWindowStartRaw : 0n,
      grandWindowStart: typeof grandWindowStartRaw === "bigint" ? grandWindowStartRaw : 0n,
    });
  }, [surgeJackpotPoolRaw, grandJackpotPoolRaw, surgeWindowStartRaw, grandWindowStartRaw]);

  return useMemo(
    () => ({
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
    }),
    [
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
    ],
  );
}

"use client";

import { useMemo, useRef } from "react";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { APP_CHAIN_ID } from "../lib/constants";
import { useMiningRuntimeState } from "./useMiningRuntimeState";
import { useMiningOrchestration } from "./useMiningOrchestration";
import type { UseMiningOptions } from "./useMining.types";

export function resolveEffectiveMiningWriteContract(
  injectedWriteContractAsync: ((args: unknown) => Promise<`0x${string}`>) | undefined,
  wagmiWriteContractAsync: (args: unknown) => Promise<`0x${string}`>,
): (args: unknown) => Promise<`0x${string}`> {
  return injectedWriteContractAsync ?? wagmiWriteContractAsync;
}

export function useMining({
  refetchAllowance,
  refetchTileData,
  refetchUserBets,
  refetchEpoch,
  refetchGridEpochData,
  preferredAddress,
  ensurePreferredWallet,
  getExternalWalletProvider,
  sendTransactionSilent,
  sessionTransport,
  refreshSession,
  onAutoMineBetConfirmed,
  onNotify,
  writeContractAsync,
  readOnlyReason = null,
  wrongNetwork = false,
}: UseMiningOptions) {
  const getExternalWalletProviderRef = useRef(getExternalWalletProvider);
  getExternalWalletProviderRef.current = getExternalWalletProvider;
  const sessionTransportRef = useRef(sessionTransport);
  sessionTransportRef.current = sessionTransport;
  const { address } = useAccount();
  const publicClient = usePublicClient({ chainId: APP_CHAIN_ID });
  const { writeContractAsync: wagmiWriteContractAsync } = useWriteContract();
  const effectiveWriteContractAsync = resolveEffectiveMiningWriteContract(
    writeContractAsync,
    (args: unknown) => wagmiWriteContractAsync(args as never),
  );

  const {
    isPending,
    setIsPending,
    autoMinePhase,
    isAutoMining,
    setIsAutoMining,
    autoMineProgress,
    setAutoMineProgress,
    runningParams,
    setRunningParams,
    activateAutoMineUi,
    deactivateAutoMineUi,
    setAutoMinePhase,
    hasPreferredActor,
    getActorAddress,
    getPreferredActorAddress,
    autoMineRef,
    autoResumeRequestedRef,
    restoreAttemptedRef,
    sessionExpiredErrorRef,
    tokenGetterWarningShownRef,
    pendingApproveRef,
    pendingBetRef,
    publicClientRef,
    silentSendRef,
    refreshSessionRef,
    writeContractAsyncRef,
    ensurePreferredWalletRef,
    refetchAllowanceRef,
    refetchTileDataRef,
    refetchUserBetsRef,
    refetchEpochRef,
    refetchGridEpochDataRef,
    onAutoMineBetConfirmedRef,
    notifyRef,
  } = useMiningRuntimeState({
    address,
    publicClient,
    writeContractAsync: effectiveWriteContractAsync,
    preferredAddress,
    ensurePreferredWallet,
    sendTransactionSilent,
    refreshSession,
    onAutoMineBetConfirmed,
    onNotify,
    refetchAllowance,
    refetchTileData,
    refetchUserBets,
    refetchEpoch,
    refetchGridEpochData,
  });

  const {
    selectedTiles,
    selectedTilesEpoch,
    manualBetStage,
    handleManualMine,
    handleDirectMine,
    handleAutoMineToggle,
    handleTileClick,
    setTiles,
    ensureAllowance,
  } = useMiningOrchestration({
    publicClient,
    getActorAddress,
    getPreferredActorAddress,
    hasPreferredActor,
    autoMineRef,
    autoResumeRequestedRef,
    restoreAttemptedRef,
    sessionExpiredErrorRef,
    tokenGetterWarningShownRef,
    pendingApproveRef,
    pendingBetRef,
    publicClientRef,
    silentSendRef,
    refreshSessionRef,
    writeContractAsyncRef,
    ensurePreferredWalletRef,
    getExternalWalletProviderRef,
    sessionTransportRef,
    refetchAllowanceRef,
    refetchTileDataRef,
    refetchUserBetsRef,
    refetchEpochRef,
    refetchGridEpochDataRef,
    onAutoMineBetConfirmedRef,
    notifyRef,
    autoMinePhase,
    isAutoMining,
    setIsPending,
    setIsAutoMining,
    setAutoMineProgress,
    setRunningParams,
    activateAutoMineUi,
    deactivateAutoMineUi,
    setAutoMinePhase,
    readOnlyReason,
    wrongNetwork,
  });

  return useMemo(
    () => ({
      isPending,
      manualBetStage,
      selectedTiles,
      selectedTilesEpoch,
      autoMinePhase,
      isAutoMining,
      autoMineProgress,
      runningParams,
      handleManualMine,
      handleDirectMine,
      handleAutoMineToggle,
      handleTileClick,
      setTiles,
      ensureAllowance,
    }),
    [
      isPending,
      manualBetStage,
      selectedTiles,
      selectedTilesEpoch,
      autoMinePhase,
      isAutoMining,
      autoMineProgress,
      runningParams,
      handleManualMine,
      handleDirectMine,
      handleAutoMineToggle,
      handleTileClick,
      setTiles,
      ensureAllowance,
    ],
  );
}

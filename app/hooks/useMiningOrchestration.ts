"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { REFETCH_DELAY_MS, MAX_BET_ATTEMPTS } from "../lib/constants";
import { clearSession, readSession, saveSession } from "./useMining.shared";
import { useMiningAllowance } from "./useMiningAllowance";
import { useMiningRuntimeHelpers } from "./useMiningRuntimeHelpers";
import { useMiningBetExecution } from "./useMiningBetExecution";
import { useMiningRoundCompletion } from "./useMiningRoundCompletion";
import { useMiningManualActions } from "./useMiningManualActions";
import { useMiningSelectionState } from "./useMiningSelectionState";
import { useMiningReceipt } from "./useMiningReceipt";
import { useMiningBetStatus } from "./useMiningBetStatus";
import { useMiningAutoMineRunner } from "./useMiningAutoMineRunner";
import { useMiningLifecycle } from "./useMiningLifecycle";
import { releaseTabLock } from "./useMiningTabLock";
import type { AutoMinePhase, GasOverrides, ManualBetLifecycleStage, MiningNotifyFn, RefreshSessionFn, RunningParams } from "./useMining.types";
import type { PendingApproveState, PendingBetState } from "./useMining.stateTypes";
import type { PublicClient } from "viem";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { Eip1193LikeProvider } from "../lib/eip5792Batch";
import type { SessionExecutionTransport } from "../lib/sessionExecutionTransport";
import { createAutoMineRuntimeController } from "../lib/mining/autoMineRuntimeController";

interface UseMiningOrchestrationOptions {
  publicClient: PublicClient | undefined;
  getActorAddress: () => string | null;
  getPreferredActorAddress: () => string | null;
  hasPreferredActor: boolean;
  autoMineRef: MutableRefObject<boolean>;
  autoResumeRequestedRef: MutableRefObject<boolean>;
  restoreAttemptedRef: MutableRefObject<boolean>;
  sessionExpiredErrorRef: MutableRefObject<boolean>;
  tokenGetterWarningShownRef: MutableRefObject<boolean>;
  pendingApproveRef: MutableRefObject<PendingApproveState | null>;
  pendingBetRef: MutableRefObject<PendingBetState | null>;
  publicClientRef: MutableRefObject<PublicClient | undefined>;
  silentSendRef: MutableRefObject<
    | ((
        tx: { to: `0x${string}`; data?: `0x${string}`; value?: bigint; gas?: bigint; nonce?: number },
        gasOverrides?: GasOverrides,
      ) => Promise<`0x${string}`>)
    | undefined
  >;
  refreshSessionRef: MutableRefObject<RefreshSessionFn | undefined>;
  writeContractAsyncRef: MutableRefObject<(args: unknown) => Promise<`0x${string}`>>;
  ensurePreferredWalletRef: MutableRefObject<(() => Promise<void> | void) | undefined>;
  getExternalWalletProviderRef?: MutableRefObject<(() => Promise<Eip1193LikeProvider | null>) | undefined>;
  sessionTransportRef?: MutableRefObject<SessionExecutionTransport | null | undefined>;
  refetchAllowanceRef: MutableRefObject<() => void>;
  refetchTileDataRef: MutableRefObject<() => void>;
  refetchUserBetsRef: MutableRefObject<() => void>;
  refetchEpochRef: MutableRefObject<(() => void) | undefined>;
  refetchGridEpochDataRef: MutableRefObject<(() => void) | undefined>;
  onAutoMineBetConfirmedRef: MutableRefObject<(() => void) | undefined>;
  notifyRef: MutableRefObject<MiningNotifyFn | undefined>;
  autoMinePhase: AutoMinePhase;
  isAutoMining: boolean;
  setIsPending: Dispatch<SetStateAction<boolean>>;
  setIsAutoMining: Dispatch<SetStateAction<boolean>>;
  setAutoMineProgress: Dispatch<SetStateAction<string | null>>;
  setRunningParams: Dispatch<SetStateAction<RunningParams>>;
  activateAutoMineUi: (options: {
    phase: Extract<AutoMinePhase, "starting" | "restoring" | "running">;
    params: NonNullable<RunningParams>;
    progress?: string | null;
  }) => void;
  deactivateAutoMineUi: (options?: {
    phase?: Extract<AutoMinePhase, "idle" | "retry-wait" | "session-expired">;
    progress?: string | null;
  }) => void;
  setAutoMinePhase: (phase: AutoMinePhase) => void;
  readOnlyReason?: string | null;
  wrongNetwork?: boolean;
}

const NETWORK_RETRY_MAX = 120;
const NETWORK_BACKOFF_INITIAL_MS = 1_500;
const NETWORK_BACKOFF_MAX_MS = 15_000;
const APPROVE_RETRY_MAX = 3;
const BET_PENDING_STALE_MS = 45_000;
const BET_PENDING_GRACE_MS = 12_000;
const FORCE_REPLACE_PENDING_NONCE_GAP = 6;
const GAS_BUMP_BASE = BigInt(105);
const GAS_BUMP_REPLACEMENT_STEP = BigInt(15);
const MIN_GAS_PLACE_BET = BigInt(180_000);
const MIN_GAS_PLACE_BATCH = BigInt(260_000);
const MIN_GAS_APPROVE = BigInt(65_000);
const GAS_COST_BUFFER_BPS = BigInt(12500);
const BPS_DENOMINATOR = BigInt(10000);

export function useMiningOrchestration({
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
  readOnlyReason = null,
  wrongNetwork = false,
}: UseMiningOrchestrationOptions) {
  const autoMineController = useMemo(
    () =>
      createAutoMineRuntimeController({
        clearSession,
        readSession,
        releaseTabLock,
        saveSession,
      }),
    [],
  );

  const waitReceipt = useMiningReceipt({ publicClientRef });
  const [manualBetStage, setManualBetStage] = useState<ManualBetLifecycleStage | null>(null);
  const manualHadApprovalRef = useRef(false);
  const manualBetTxHashRef = useRef<`0x${string}` | null>(null);
  const manualStageClearTimerRef = useRef<number | null>(null);

  const clearManualStageTimer = useCallback(() => {
    if (manualStageClearTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(manualStageClearTimerRef.current);
      manualStageClearTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearManualStageTimer(), [clearManualStageTimer]);

  const handleManualLifecycleStart = useCallback(() => {
    clearManualStageTimer();
    manualHadApprovalRef.current = false;
    manualBetTxHashRef.current = null;
    setManualBetStage({ step: "preparing", hadApproval: false, txHash: null });
  }, [clearManualStageTimer]);

  const handleApprovalStageChange = useCallback(
    (stage: "approving" | null, txHash: `0x${string}` | null = null) => {
      if (autoMineRef.current) return;
      if (stage === "approving") {
        manualHadApprovalRef.current = true;
        setManualBetStage({ step: "approving", hadApproval: true, txHash });
      }
    },
    [autoMineRef],
  );

  const handleBetStageChange = useCallback(
    (stage: "preparing" | "settling" | "signing" | "confirming", txHash: `0x${string}` | null) => {
      if (autoMineRef.current) return;
      if (txHash) manualBetTxHashRef.current = txHash;
      setManualBetStage({
        step: stage,
        hadApproval: manualHadApprovalRef.current,
        txHash: txHash ?? manualBetTxHashRef.current,
      });
    },
    [autoMineRef],
  );

  const handleManualLifecycleFinish = useCallback(
    (result: "confirmed" | "pending" | false) => {
      clearManualStageTimer();
      const txHash = manualBetTxHashRef.current;
      if (result === "confirmed" && txHash) {
        setManualBetStage({
          step: "confirmed",
          hadApproval: manualHadApprovalRef.current,
          txHash,
        });
        if (typeof window !== "undefined") {
          manualStageClearTimerRef.current = window.setTimeout(() => {
            manualStageClearTimerRef.current = null;
            setManualBetStage(null);
          }, 12_000);
        }
        return;
      }
      if (result === "pending" && txHash) {
        setManualBetStage({
          step: "confirming",
          hadApproval: manualHadApprovalRef.current,
          txHash,
        });
        if (typeof window !== "undefined") {
          manualStageClearTimerRef.current = window.setTimeout(() => {
            manualStageClearTimerRef.current = null;
            setManualBetStage(null);
          }, 15_000);
        }
        return;
      }
      setManualBetStage(null);
    },
    [clearManualStageTimer],
  );

  const {
    getBumpedFees,
    getUrgentFees,
    getApproveFees,
    assertNativeGasBalance,
    estimateGas,
    ensureContractPreflight,
  } = useMiningRuntimeHelpers({
    getActorAddress,
    publicClientRef,
    tokenGetterWarningShownRef,
    gasBumpBase: GAS_BUMP_BASE,
    minGasPlaceBet: MIN_GAS_PLACE_BET,
    minGasPlaceBatch: MIN_GAS_PLACE_BATCH,
    gasCostBufferBps: GAS_COST_BUFFER_BPS,
    bpsDenominator: BPS_DENOMINATOR,
  });

  const { assertSufficientAllowance, ensureAllowance } = useMiningAllowance({
    assertNativeGasBalance,
    ensureContractPreflight,
    getActorAddress,
    getApproveFees,
    getUrgentFees,
    pendingApproveRef,
    readPublicClient: () => {
      const pc = publicClientRef.current;
      if (!pc) return null;
      return {
        getTransactionCount: (args: unknown) => pc.getTransactionCount(args as never),
        readContract: (args: unknown) => pc.readContract(args as never),
      };
    },
    readSilentSend: () => silentSendRef.current,
    readWriteContractAsync: () => (args: unknown) => writeContractAsyncRef.current(args as never),
    refetchAllowance: () => refetchAllowanceRef.current(),
    waitReceipt,
    ensurePreferredWallet: () => ensurePreferredWalletRef.current?.(),
    onApprovalStageChange: handleApprovalStageChange,
  });

  const { placeBets, placeBetsSilent, placeBetsPreferSilent, readSessionTransport } = useMiningBetExecution({
    assertNativeGasBalance,
    assertSufficientAllowance,
    ensureAllowance,
    ensureContractPreflight,
    estimateGas,
    getBumpedFees,
    waitReceipt,
    getActorAddress,
    getExternalWalletProvider: getExternalWalletProviderRef
      ? () => getExternalWalletProviderRef.current?.() ?? Promise.resolve(null)
      : undefined,
    readPublicClient: () => publicClientRef.current,
    readSilentSend: () => silentSendRef.current,
    readSessionTransport: sessionTransportRef ? () => sessionTransportRef.current : undefined,
    readWriteContractAsync: () => (args: unknown) => writeContractAsyncRef.current(args as never),
    ensurePreferredWallet: () => ensurePreferredWalletRef.current?.(),
    onBetStageChange: handleBetStageChange,
  });

  const {
    clearScheduledRefetch,
    finalizeMineSuccess,
    handleTileClick,
    selectedTiles,
    selectedTilesEpoch,
    setSelectedTiles,
    setSelectedTilesEpoch,
    setTiles,
  } = useMiningSelectionState({
    autoMineActive: () => autoMineRef.current,
    refetchDelayMs: REFETCH_DELAY_MS,
    refetchTileData: () => refetchTileDataRef.current(),
    refetchUserBets: () => refetchUserBetsRef.current(),
  });

  const prepareBetConfirmation = useMiningBetStatus({ publicClientRef });

  const { handleDirectMine, handleManualMine } = useMiningManualActions({
    autoMineActive: () => autoMineRef.current,
    ensureAllowance,
    finalizeMineSuccess,
    getActorAddress,
    getBumpedFees,
    placeBetsPreferSilent,
    prepareBetConfirmation,
    selectedTiles,
    setIsPending,
    setSelectedTiles,
    setSelectedTilesEpoch,
    notify: notifyRef.current,
    onLifecycleStart: handleManualLifecycleStart,
    onLifecycleFinish: handleManualLifecycleFinish,
  });

  const completeAutoMineRound = useMiningRoundCompletion({
    onAnnounceBet: () => onAutoMineBetConfirmedRef.current?.(),
    refetchEpoch: () => refetchEpochRef.current?.(),
    refetchGridEpochData: () => refetchGridEpochDataRef.current?.(),
    refetchTileData: () => refetchTileDataRef.current(),
    refetchUserBets: () => refetchUserBetsRef.current(),
    saveSession: (payload) => autoMineController.persistCheckpoint(payload),
    setAutoMineProgress,
    setSelectedTiles,
    setSelectedTilesEpoch,
    refetchDelayMs: REFETCH_DELAY_MS,
  });

  const runAutoMining = useMiningAutoMineRunner({
    approveRetryMax: APPROVE_RETRY_MAX,
    assertNativeGasBalance,
    autoMineRef,
    autoResumeRequestedRef,
    betPendingGraceMs: BET_PENDING_GRACE_MS,
    betPendingStaleMs: BET_PENDING_STALE_MS,
    completeAutoMineRound,
    forceReplacePendingNonceGap: FORCE_REPLACE_PENDING_NONCE_GAP,
    gasBumpBase: GAS_BUMP_BASE,
    gasBumpReplacementStep: GAS_BUMP_REPLACEMENT_STEP,
    getBumpedFees,
    getPreferredActorAddress,
    getUrgentFees: () => getApproveFees(0),
    maxBetAttempts: MAX_BET_ATTEMPTS,
    maxNetworkAttempts: NETWORK_RETRY_MAX,
    maxNetworkMs: NETWORK_BACKOFF_MAX_MS,
    minGasApprove: MIN_GAS_APPROVE,
    networkInitialMs: NETWORK_BACKOFF_INITIAL_MS,
    networkRetryMax: NETWORK_RETRY_MAX,
    runtimeController: autoMineController,
    onAutoMineBetConfirmedRef,
    pendingApproveRef,
    pendingBetRef,
    placeBets,
    placeBetsSilent,
    publicClientRef,
    refetchAllowanceRef,
    refetchEpochRef,
    refreshSessionRef,
    sessionExpiredErrorRef,
    setAutoMineProgress,
    setIsAutoMining,
    setRunningParams,
    activateAutoMineUi,
    deactivateAutoMineUi,
    setAutoMinePhase,
    setSelectedTiles,
    setSelectedTilesEpoch,
    silentSendRef,
    readSessionTransport,
    waitReceipt,
    readWriteContractAsync: () => (args: unknown) => writeContractAsyncRef.current(args as never),
    ensurePreferredWalletRef,
  });

  const { handleAutoMineToggle } = useMiningLifecycle({
    autoMineRef,
    autoResumeRequestedRef,
    clearScheduledRefetch,
    autoMinePhase,
    runtimeController: autoMineController,
    getPreferredActorAddress,
    hasPreferredActor,
    isAutoMining,
    publicClientReady: Boolean(publicClient),
    readOnlyReason,
    wrongNetwork,
    restoreAttemptedRef,
    runAutoMining,
    sessionExpiredErrorRef,
    activateAutoMineUi,
    deactivateAutoMineUi,
  });

  return useMemo(
    () => ({
      selectedTiles,
      selectedTilesEpoch,
      manualBetStage,
      handleManualMine,
      handleDirectMine,
      handleAutoMineToggle,
      handleTileClick,
      setTiles,
      ensureAllowance,
    }),
    [
      selectedTiles,
      selectedTilesEpoch,
      manualBetStage,
      handleManualMine,
      handleDirectMine,
      handleAutoMineToggle,
      handleTileClick,
      setTiles,
      ensureAllowance,
    ],
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import type { PublicClient } from "viem";
import { COPY_BET_EVENT, normalizeCopyBetTiles } from "../lib/chatBotAnnouncements";
import type { WagmiBalanceLike } from "../lib/balanceFormatting";
import type { ExternalWalletEip1193Provider } from "../lib/externalWalletProviderContext";
import type { SoundName } from "./useSound";
import { useMining } from "./useMining";
import { useAutoMineDebugOverride } from "./useAutoMineDebugOverride";
import { useMiningGuards } from "./useMiningGuards";
import { useMiningReinvest } from "./useMiningReinvest";
import { usePageEpochPresentation } from "./usePageEpochPresentation";
import { usePageMiningOptions } from "./usePageMiningOptions";
import { usePageRuntimeEffects } from "./usePageRuntimeEffects";
import { useRewardScanner } from "./useRewardScanner";
import { useVaultAndStandingOrder, type VaultActionKind } from "./useVaultAndStandingOrder";

type NotifyFn = (message: string, tone?: "info" | "success" | "warning" | "danger") => void;
type PlaySoundFn = (name: SoundName) => void;
type SilentSendFn = (
  tx: { to: `0x${string}`; data?: `0x${string}`; value?: bigint; gas?: bigint; nonce?: number; feeMode?: "normal" | "keeper" },
  gasOverrides?: { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint } | { gasPrice?: bigint },
) => Promise<`0x${string}`>;

interface UseLineaOreHubRuntimeOptions {
  activeTab: string;
  isPageVisible: boolean;
  embeddedWalletAddress: string | null;
  embeddedWalletReady: boolean;
  ensureEmbeddedWallet: () => Promise<void>;
  getAccessToken: () => Promise<string | null>;
  notify: NotifyFn;
  playSound: PlaySoundFn;
  refetchAllowance: () => void;
  refetchEpoch: () => void;
  refetchGridEpochData: () => void;
  refetchTileData: () => void;
  refetchTokenBalance?: () => Promise<unknown> | unknown;
  refetchUserBets: () => void;
  sendTransactionSilent?: SilentSendFn;
  writeContractAsync?: (args: unknown) => Promise<`0x${string}`>;
  actualCurrentEpoch: bigint | null | undefined;
  gridDisplayEpoch: string | null;
  alreadyBetInCurrentRound?: boolean;
  isRevealing: boolean;
  liveStateReady: boolean;
  timeLeft: number;
  blocksLeft?: number | null;
  visualEpoch: string | null;
  currentEpochResolved: boolean | undefined;
  embeddedEthBalance?: WagmiBalanceLike;
  historyViewData: Array<{ isResolved: boolean; winningTile: string }>;
  publicClient?: PublicClient;
  syncHotTiles: (tiles: { tileId: number; wins: number }[]) => void;
  winningTileId: number | null;
  hasMyWinningBet: boolean;
  address?: `0x${string}`;
  embeddedTokenBalance?: WagmiBalanceLike;
  openWalletSettings: () => void;
  minEthForGas: number;
  readOnlyReason?: string | null;
  wrongNetwork?: boolean;
  getExternalWalletProvider?: () => Promise<ExternalWalletEip1193Provider | null>;
  getEmbeddedWalletProvider?: () => Promise<ExternalWalletEip1193Provider | null>;
}

export function useLineaOreHubRuntime({
  activeTab,
  isPageVisible,
  embeddedWalletAddress,
  embeddedWalletReady,
  ensureEmbeddedWallet,
  getAccessToken,
  notify,
  playSound,
  refetchAllowance,
  refetchEpoch,
  refetchGridEpochData,
  refetchTileData,
  refetchTokenBalance,
  refetchUserBets,
  sendTransactionSilent,
  writeContractAsync,
  actualCurrentEpoch,
  gridDisplayEpoch,
  alreadyBetInCurrentRound = false,
  isRevealing,
  liveStateReady,
  timeLeft,
  blocksLeft = null,
  visualEpoch,
  currentEpochResolved,
  embeddedEthBalance,
  historyViewData,
  publicClient,
  syncHotTiles,
  winningTileId,
  hasMyWinningBet,
  address,
  embeddedTokenBalance,
  openWalletSettings,
  minEthForGas,
  readOnlyReason = null,
  wrongNetwork = false,
  getExternalWalletProvider,
  getEmbeddedWalletProvider,
}: UseLineaOreHubRuntimeOptions) {
  const miningEmbeddedWalletAddress = embeddedWalletReady ? embeddedWalletAddress : null;
  const miningSendTransactionSilent = embeddedWalletReady ? sendTransactionSilent : undefined;
  const miningOptions = usePageMiningOptions({
    embeddedWalletAddress: miningEmbeddedWalletAddress,
    ensureEmbeddedWallet: embeddedWalletReady ? ensureEmbeddedWallet : undefined,
    getExternalWalletProvider,
    getAccessToken,
    notify,
    playSound,
    refetchAllowance,
    refetchEpoch,
    refetchGridEpochData,
    refetchTileData,
    refetchUserBets,
    sendTransactionSilent: miningSendTransactionSilent,
    writeContractAsync,
    readOnlyReason,
    wrongNetwork,
  });

  const mining = useMining(miningOptions);
  const { setTiles } = mining;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleCopyBet = (event: Event) => {
      const detail = (event as CustomEvent<{ tiles?: number[] }>).detail;
      const tiles = normalizeCopyBetTiles(Array.isArray(detail?.tiles) ? detail.tiles : []);
      if (tiles.length === 0) return;
      setTiles(tiles);
      notify(`Copied tiles to grid: #${tiles.join(", #")}`, "success");
    };
    window.addEventListener(COPY_BET_EVENT, handleCopyBet);
    return () => window.removeEventListener(COPY_BET_EVENT, handleCopyBet);
  }, [notify, setTiles]);
  const autoMineDebugOverride = useAutoMineDebugOverride();
  const effectiveAutoMinePhase = autoMineDebugOverride?.phase ?? mining.autoMinePhase;
  const effectiveAutoMineProgress = autoMineDebugOverride?.progress ?? mining.autoMineProgress;
  const effectiveRunningParams = autoMineDebugOverride?.runningParams ?? mining.runningParams;
  const effectiveIsAutoMining =
    effectiveAutoMinePhase === "starting" ||
    effectiveAutoMinePhase === "restoring" ||
    effectiveAutoMinePhase === "running";
  const epochPresentation = usePageEpochPresentation({
    actualCurrentEpoch,
    gridDisplayEpoch,
    isRevealing,
    liveStateReady,
    selectedTiles: mining.selectedTiles,
    selectedTilesEpoch: mining.selectedTilesEpoch,
    timeLeft,
    blocksLeft,
    visualEpoch,
  });

  const refreshVaultStateRef = useRef<(() => Promise<void>) | null>(null);
  const handleRewardClaimed = useCallback(() => {
    void refetchTokenBalance?.();
    void refreshVaultStateRef.current?.();
  }, [refetchTokenBalance]);

  const rewardScanner = useRewardScanner(actualCurrentEpoch ?? undefined, {
    enabled: activeTab === "hub" && Boolean(embeddedWalletAddress || address),
    isPageVisible,
    preferredAddress: embeddedWalletAddress ?? address ?? null,
    sendTransactionSilent: miningSendTransactionSilent,
    writeContractAsync,
    onNotify: notify,
    onRewardClaimed: handleRewardClaimed,
  });

  const { handleManualMine, handleDirectMine } = mining;
  const { scanRewards } = rewardScanner;
  const isSoloStandingPausedRef = useRef(false);
  const latestRoundRef = useRef({ timeLeft, blocksLeft, actualCurrentEpoch });
  latestRoundRef.current = { timeLeft, blocksLeft, actualCurrentEpoch };

  const handleManualMineCallback = useCallback(
    (amount: string) => {
      const {
        timeLeft: currentLeft,
        blocksLeft: currentBlocksLeft,
        actualCurrentEpoch: currentEpoch,
      } = latestRoundRef.current;
      const roundEnded =
        currentBlocksLeft !== null && currentBlocksLeft !== undefined
          ? currentBlocksLeft <= 0
          : currentLeft === 0;
      const targetEpoch =
        roundEnded && currentEpoch != null && !isSoloStandingPausedRef.current
          ? currentEpoch + 1n
          : currentEpoch;
      return handleManualMine(amount, targetEpoch);
    },
    [handleManualMine],
  );

  const handleDirectMineCallback = useCallback(
    (tiles: number[], amount: string) => {
      const {
        timeLeft: currentLeft,
        blocksLeft: currentBlocksLeft,
        actualCurrentEpoch: currentEpoch,
      } = latestRoundRef.current;
      const roundEnded =
        currentBlocksLeft !== null && currentBlocksLeft !== undefined
          ? currentBlocksLeft <= 0
          : currentLeft === 0;
      const targetEpoch =
        roundEnded && currentEpoch != null && !isSoloStandingPausedRef.current
          ? currentEpoch + 1n
          : currentEpoch;
      return handleDirectMine(tiles, amount, targetEpoch);
    },
    [handleDirectMine],
  );

  const handleBetConfirmed = useCallback(() => {
    playSound("bet");
  }, [playSound]);

  const handleReinvestSuccess = useCallback(() => {
    refetchAllowance();
    refetchEpoch();
    refetchGridEpochData();
    refetchTileData();
    refetchUserBets();
    void refetchTokenBalance?.();
    setTiles([]);
    playSound("bet");
    void scanRewards();
  }, [
    playSound,
    refetchAllowance,
    refetchEpoch,
    refetchGridEpochData,
    refetchTileData,
    refetchTokenBalance,
    refetchUserBets,
    scanRewards,
    setTiles,
  ]);

  // T-41: Split Vault state mutations from bet/reinvest success so withdrawing,
  // depositing, claiming, or settling Vault funds never wipes selected tiles or plays a bet sound.
  const handleVaultStateMutated = useCallback(
    (action: VaultActionKind) => {
      refetchAllowance();
      void refetchTokenBalance?.();
      if (action === "place-order" || action === "cancel-order") {
        refetchEpoch();
        refetchGridEpochData();
        refetchTileData();
        refetchUserBets();
      }
      if (action === "place-order") {
        setTiles([]);
        playSound("bet");
      }
      void scanRewards();
    },
    [
      playSound,
      refetchAllowance,
      refetchEpoch,
      refetchGridEpochData,
      refetchTileData,
      refetchTokenBalance,
      refetchUserBets,
      scanRewards,
      setTiles,
    ],
  );

  const isRoundEnded =
    blocksLeft !== null && blocksLeft !== undefined ? blocksLeft <= 0 : timeLeft === 0;

  const vaultState = useVaultAndStandingOrder({
    actorAddress: miningEmbeddedWalletAddress ?? address ?? null,
    publicClient,
    actualCurrentEpoch,
    isPageVisible,
    roundEnded: isRoundEnded,
    getExternalWalletProvider,
    getEmbeddedWalletProvider,
    sendTransactionSilent: miningSendTransactionSilent,
    writeContractAsync,
    ensureAllowance: mining.ensureAllowance,
    notify,
    onStateMutated: handleVaultStateMutated,
  });
  isSoloStandingPausedRef.current = vaultState.isSoloStandingPaused;
  refreshVaultStateRef.current = vaultState.refreshVaultState;

  const vaultProps = useMemo(
    () => ({
      vaultBalanceWei: vaultState.vaultBalanceWei,
      standingOrder: vaultState.standingOrder,
      totalClaimable: vaultState.totalClaimable,
      isSoloStandingPaused: vaultState.isSoloStandingPaused,
      maxStandingEpochs: vaultState.maxStandingEpochs,
      activeAction: vaultState.activeAction,
      isBusy: vaultState.isBusy,
      onDepositToVault: vaultState.depositToVault,
      onWithdrawFromVault: vaultState.withdrawFromVault,
      onClaimAndWithdrawAll: vaultState.claimAndWithdrawAll,
      onPlaceStandingOrder: vaultState.placeStandingOrder,
      onCancelStandingOrder: vaultState.cancelStandingOrder,
      onSettleStandingOrder: vaultState.settleStandingOrder,
    }),
    [
      vaultState.activeAction,
      vaultState.cancelStandingOrder,
      vaultState.claimAndWithdrawAll,
      vaultState.depositToVault,
      vaultState.isBusy,
      vaultState.isSoloStandingPaused,
      vaultState.maxStandingEpochs,
      vaultState.placeStandingOrder,
      vaultState.settleStandingOrder,
      vaultState.standingOrder,
      vaultState.totalClaimable,
      vaultState.vaultBalanceWei,
      vaultState.withdrawFromVault,
    ],
  );

  const miningGuards = useMiningGuards({
    connectedWalletAddress: address,
    embeddedWalletAddress: miningEmbeddedWalletAddress,
    embeddedEthBalance,
    embeddedTokenBalance,
    isAutoMining: mining.isAutoMining,
    isAnalyzing: epochPresentation.isAnalyzing,
    isRevealing,
    liveStateReady,
    readOnlyReason,
    selectedTiles: mining.selectedTiles,
    minEthForGas,
    onManualMine: handleManualMineCallback,
    onDirectMine: handleDirectMineCallback,
    onAutoMineToggle: mining.handleAutoMineToggle,
    notify,
    onOpenWalletSettings: openWalletSettings,
    onBetConfirmed: handleBetConfirmed,
  });

  const miningReinvest = useMiningReinvest({
    address,
    embeddedWalletAddress,
    embeddedWalletReady,
    publicClient,
    sendTransactionSilent: miningSendTransactionSilent,
    writeContractAsync,
    ensureAllowance: mining.ensureAllowance,
    actualCurrentEpoch,
    timeLeft,
    blocksLeft,
    alreadyBetThisEpoch: alreadyBetInCurrentRound,
    selectedTiles: mining.selectedTiles,
    unclaimedWins: rewardScanner.unclaimedWins,
    isPending: mining.isPending,
    isAutoMining: effectiveIsAutoMining,
    liveStateReady,
    readOnlyReason,
    onOpenWalletSettings: openWalletSettings,
    notify,
    onReinvestSuccess: handleReinvestSuccess,
  });

  const runtimeEffects = usePageRuntimeEffects({
    actualCurrentEpoch,
    blocksLeft,
    currentEpochResolved,
    handleTileClick: mining.handleTileClick,
    historyViewData,
    isAnalyzing: epochPresentation.isAnalyzing,
    isRevealing,
    liveStateReady,
    playSound,
    publicClient,
    refetchEpoch,
    refetchGridEpochData,
    refetchTileData,
    refetchUserBets,
    syncHotTiles,
    timeLeft,
    winningTileId,
    hasMyWinningBet,
  });

  return useMemo(
    () => ({
      ...mining,
      ...epochPresentation,
      ...rewardScanner,
      ...miningGuards,
      ...miningReinvest,
      ...runtimeEffects,
      autoMinePhase: effectiveAutoMinePhase,
      autoMineProgress: effectiveAutoMineProgress,
      runningParams: effectiveRunningParams,
      isAutoMining: effectiveIsAutoMining,
      readOnlyReason,
      vaultProps,
    }),
    [
      effectiveAutoMinePhase,
      effectiveAutoMineProgress,
      effectiveIsAutoMining,
      effectiveRunningParams,
      epochPresentation,
      mining,
      miningGuards,
      miningReinvest,
      readOnlyReason,
      rewardScanner,
      runtimeEffects,
      vaultProps,
    ],
  );
}

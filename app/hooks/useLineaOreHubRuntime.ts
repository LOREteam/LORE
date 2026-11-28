"use client";

import { useEffect, useMemo } from "react";
import type { PublicClient } from "viem";
import { COPY_BET_EVENT, normalizeCopyBetTiles } from "../lib/chatBotAnnouncements";
import type { WagmiBalanceLike } from "../lib/balanceFormatting";
import type { SoundName } from "./useSound";
import { useMining } from "./useMining";
import { useAutoMineDebugOverride } from "./useAutoMineDebugOverride";
import { useMiningGuards } from "./useMiningGuards";
import { useMiningReinvest } from "./useMiningReinvest";
import { usePageEpochPresentation } from "./usePageEpochPresentation";
import { usePageMiningOptions } from "./usePageMiningOptions";
import { usePageRuntimeEffects } from "./usePageRuntimeEffects";
import { useRewardScanner } from "./useRewardScanner";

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
  refetchUserBets: () => void;
  sendTransactionSilent?: SilentSendFn;
  writeContractAsync?: (args: unknown) => Promise<`0x${string}`>;
  actualCurrentEpoch: bigint | null | undefined;
  gridDisplayEpoch: string | null;
  alreadyBetInCurrentRound?: boolean;
  isRevealing: boolean;
  liveStateReady: boolean;
  timeLeft: number;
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
  refetchUserBets,
  sendTransactionSilent,
  writeContractAsync,
  actualCurrentEpoch,
  gridDisplayEpoch,
  alreadyBetInCurrentRound = false,
  isRevealing,
  liveStateReady,
  timeLeft,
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
}: UseLineaOreHubRuntimeOptions) {
  const miningEmbeddedWalletAddress = embeddedWalletReady ? embeddedWalletAddress : null;
  const miningSendTransactionSilent = embeddedWalletReady ? sendTransactionSilent : undefined;
  const miningOptions = usePageMiningOptions({
    embeddedWalletAddress: miningEmbeddedWalletAddress,
    ensureEmbeddedWallet: embeddedWalletReady ? ensureEmbeddedWallet : undefined,
    getAccessToken,
    notify,
    playSound,
    refetchAllowance,
    refetchEpoch,
    refetchGridEpochData,
    refetchTileData,
    refetchUserBets,
    sendTransactionSilent: miningSendTransactionSilent,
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
    visualEpoch,
  });

  const rewardScanner = useRewardScanner(actualCurrentEpoch ?? undefined, {
    enabled: activeTab === "hub" && Boolean(embeddedWalletAddress || address),
    isPageVisible,
    preferredAddress: embeddedWalletAddress ?? address ?? null,
    sendTransactionSilent: miningSendTransactionSilent,
    onNotify: notify,
  });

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
    onManualMine: (amount) =>
      mining.handleManualMine(
        amount,
        timeLeft === 0 && actualCurrentEpoch != null ? actualCurrentEpoch + 1n : actualCurrentEpoch,
      ),
    onDirectMine: (tiles, amount) =>
      mining.handleDirectMine(
        tiles,
        amount,
        timeLeft === 0 && actualCurrentEpoch != null ? actualCurrentEpoch + 1n : actualCurrentEpoch,
      ),
    onAutoMineToggle: mining.handleAutoMineToggle,
    notify,
    onOpenWalletSettings: openWalletSettings,
    onBetConfirmed: () => playSound("bet"),
  });

  const miningReinvest = useMiningReinvest({
    address,
    embeddedWalletAddress,
    embeddedWalletReady,
    publicClient,
    sendTransactionSilent: miningSendTransactionSilent,
    writeContractAsync,
    actualCurrentEpoch,
    timeLeft,
    alreadyBetThisEpoch: alreadyBetInCurrentRound,
    selectedTiles: mining.selectedTiles,
    unclaimedWins: rewardScanner.unclaimedWins,
    isPending: mining.isPending,
    isAutoMining: effectiveIsAutoMining,
    liveStateReady,
    readOnlyReason,
    onOpenWalletSettings: openWalletSettings,
    notify,
    onReinvestSuccess: () => {
      refetchAllowance();
      refetchEpoch();
      refetchGridEpochData();
      refetchTileData();
      refetchUserBets();
      setTiles([]);
      playSound("bet");
      void rewardScanner.scanRewards();
    },
  });

  const runtimeEffects = usePageRuntimeEffects({
    actualCurrentEpoch,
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
    ],
  );
}

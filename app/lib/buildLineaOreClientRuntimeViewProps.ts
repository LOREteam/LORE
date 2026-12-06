import { createLineaOreClientViewProps } from "./lineaOreClientViewProps";
import type { useLineaOreClientBaseState } from "../hooks/useLineaOreClientBaseState";
import type { useLineaOreHubRuntime } from "../hooks/useLineaOreHubRuntime";
import type { useLineaOreWalletRuntime } from "../hooks/useLineaOreWalletRuntime";
import type { usePageAncillaryData } from "../hooks/usePageAncillaryData";

export function resolveManualPlayableWalletConnected({
  walletAuthenticated,
  normalizedEmbeddedAddress,
  externalWalletAddress,
  activeAddress,
}: {
  walletAuthenticated: boolean;
  normalizedEmbeddedAddress?: string | null;
  externalWalletAddress?: string | null;
  activeAddress?: string | null;
}): boolean {
  const hasEmbeddedWallet = walletAuthenticated && Boolean(normalizedEmbeddedAddress);
  const hasExternalWallet = Boolean(externalWalletAddress || activeAddress);
  return hasEmbeddedWallet || hasExternalWallet;
}

interface BuildLineaOreClientRuntimeViewPropsOptions {
  baseState: ReturnType<typeof useLineaOreClientBaseState>;
  ancillaryState: ReturnType<typeof usePageAncillaryData>;
  walletRuntime: ReturnType<typeof useLineaOreWalletRuntime>;
  hubRuntime: ReturnType<typeof useLineaOreHubRuntime>;
  onCreateEmbeddedWallet: () => Promise<void>;
  onExportEmbeddedWallet?: () => void;
  onLogout?: () => void;
  walletSetupCreating: boolean;
  walletSetupError: string | null;
  readOnlyReason?: string | null;
  alreadyBetInCurrentRound?: boolean;
  onClaimSeasonReward?: Parameters<typeof createLineaOreClientViewProps>[0]["onClaimSeasonReward"];
  wrongNetwork?: boolean;
  externalWalletWrongNetwork?: boolean;
  targetChainName?: string;
  isSwitchingNetwork?: boolean;
  onSwitchNetwork?: () => void;
  exportKeyError?: string | null;
  minEthWithdrawReserveWei?: bigint;
  minEthForGas?: number;
  demoSimulation?: Parameters<typeof createLineaOreClientViewProps>[0]["demoSimulation"];
  demoRound?: Parameters<typeof createLineaOreClientViewProps>[0]["demoRound"];
}

export function buildLineaOreClientRuntimeViewProps({
  baseState,
  ancillaryState,
  walletRuntime,
  hubRuntime,
  onCreateEmbeddedWallet,
  onExportEmbeddedWallet,
  onLogout,
  walletSetupCreating,
  walletSetupError,
  readOnlyReason = null,
  alreadyBetInCurrentRound = false,
  onClaimSeasonReward,
  wrongNetwork = false,
  externalWalletWrongNetwork = false,
  targetChainName,
  isSwitchingNetwork = false,
  onSwitchNetwork,
  exportKeyError = null,
  minEthWithdrawReserveWei,
  minEthForGas,
  demoSimulation,
  demoRound = null,
}: BuildLineaOreClientRuntimeViewPropsOptions) {
  const { shell, gameData, wallet, motion, sound, normalizedEmbeddedAddress, chatWalletAddress, coldBootDefaults } =
    baseState;
  const {
    deposits,
    depositsLoading,
    depositsMetadataLoading,
    depositsLastLoadedAt,
    depositsReadState,
    totalDeposited,
    depositsError,
    fetchDeposits,
    refreshDeposits,
    walletTransfers,
    walletTransfersLoading,
    fetchWalletTransfers,
    deepScanWins,
    deepScanScanning,
    deepScanClaiming,
    deepScanProgress,
    deepScan,
    deepScanStop,
    deepClaimOne,
    claimAllDeep,
    leaderboardsData,
    leaderboardsLoading,
    leaderboardsError,
    leaderboardsRefetch,
    recentWins,
    jackpotHistory,
    jackpotHistoryLoading,
    jackpotHistoryError,
    refreshJackpotHistory,
  } = ancillaryState;

  return createLineaOreClientViewProps({
    activeTab: shell.activeTab,
    actualCurrentEpoch: gameData.actualCurrentEpoch,
    address: gameData.address,
    alreadyBetInCurrentRound,
    autoMinePhase: hubRuntime.autoMinePhase,
    autoMineProgress: hubRuntime.autoMineProgress,
    readOnlyReason,
    backupGateVersion: shell.backupGateVersion,
    balanceWarningDismissed: hubRuntime.balanceWarningDismissed,
    chatOpen: shell.chatOpen,
    claimAll: hubRuntime.claimAll,
    claimAllDeep,
    claimConnectedResolverRewards: walletRuntime.handleClaimConnectedResolverRewards,
    claimEmbeddedResolverRewards: walletRuntime.handleClaimEmbeddedResolverRewards,
    claimReward: hubRuntime.claimReward,
    closeWalletSettings: shell.closeWalletSettings,
    coldBootDefaults,
    currentRoundEvidence: gameData.currentRoundEvidence,
    createEmbeddedWallet: onCreateEmbeddedWallet,
    deepClaimOne,
    deepScan,
    deepScanClaiming,
    deepScanProgress,
    deepScanScanning,
    deepScanStop,
    deepScanWins,
    connectedResolverRewards: walletRuntime.connectedResolverRewards,
    connectedResolverRewardsWei: walletRuntime.connectedResolverRewardsWei,
    depositEthAmount: walletRuntime.depositEthAmount,
    depositTokenAmount: walletRuntime.depositTokenAmount,
    deposits,
    depositsError,
    depositsLoading,
    depositsMetadataLoading,
    depositsLastLoadedAt,
    depositsReadState,
    dismissBalanceWarning: hubRuntime.dismissBalanceWarning,
    embeddedAddressCopied: walletRuntime.embeddedAddressCopied,
    embeddedResolverRewards: walletRuntime.embeddedResolverRewards,
    embeddedResolverRewardsWei: walletRuntime.embeddedResolverRewardsWei,
    embeddedWalletAddress: wallet.embeddedWalletAddress,
    embeddedWalletSyncing: wallet.embeddedWalletSyncing,
    walletSetupCreating,
    walletSetupError,
    epochDurationChange: gameData.epochDurationChange,
    epochBlocksChange: gameData.epochBlocksChange,
    exportEmbeddedWallet:
      onExportEmbeddedWallet ??
      (() => {
        void wallet.exportEmbeddedWallet().catch((error: unknown) => {
          const message = error instanceof Error && error.message.trim()
            ? error.message.trim()
            : "Unable to open key export modal right now.";
          if (!/cancel|closed|dismiss/i.test(message)) {
            shell.notify(`Export key failed: ${message}`, "danger");
          }
        });
      }),
    externalWalletAddress: wallet.externalWalletAddress,
    fetchDeposits,
    fetchWalletTransfers,
    formattedLineaBalance: gameData.formattedLineaBalance,
    tokenBalanceWei: typeof gameData.tokenBalance?.value === "bigint" ? gameData.tokenBalance.value : null,
    currentAllowance: typeof gameData.currentAllowance === "bigint" ? gameData.currentAllowance : null,
    manualBetStage: hubRuntime.manualBetStage ?? null,
    onLogout,
    walletAuthenticated: wallet.authenticated,
    walletConnected: resolveManualPlayableWalletConnected({
      walletAuthenticated: wallet.authenticated,
      normalizedEmbeddedAddress,
      externalWalletAddress: wallet.externalWalletAddress,
      activeAddress: gameData.address,
    }),
    formattedPrivyBalance: walletRuntime.formattedPrivyBalance,
    formattedPrivyEthBalance: walletRuntime.formattedPrivyEthBalance,
    gridDisplayEpoch: gameData.gridDisplayEpoch,
    gridSelectedTiles: hubRuntime.gridSelectedTiles,
    handleAutoMineWithGuard: hubRuntime.handleAutoMineWithGuard,
    handleBackupConfirm: shell.handleBackupConfirm,
    handleCopyEmbeddedAddress: walletRuntime.handleCopyEmbeddedAddress,
    handleDepositEthToEmbedded: walletRuntime.handleDepositEthToEmbedded,
    handleDepositTokenToEmbedded: walletRuntime.handleDepositTokenToEmbedded,
    handleManualMineWithGuard: hubRuntime.handleManualMineWithGuard,
    handleReinvestWithGuard: hubRuntime.handleReinvestWithGuard,
    handleTabChange: shell.handleTabChange,
    handleWithdrawEthToExternal: walletRuntime.handleWithdrawEthToExternal,
    handleWithdrawToExternal: walletRuntime.handleWithdrawToExternal,
    hasMyWinningBet: gameData.hasMyWinningBet,
    headerEthBalanceStatus: walletRuntime.headerEthBalanceStatus,
    headerLineaBalance: walletRuntime.headerLineaBalance,
    headerLineaBalanceStatus: walletRuntime.headerLineaBalanceStatus,
    historyError: gameData.historyError,
    historyLoading: gameData.historyLoading,
    historyRefreshing: gameData.historyRefreshing,
    historyViewData: gameData.historyViewData,
    isAnalyzing: hubRuntime.isAnalyzing,
    isAutoMining: hubRuntime.isAutoMining,
    isReinvesting: hubRuntime.isReinvesting,
    isCancellingPendingTx: walletRuntime.isCancellingPendingTx,
    isClaiming: hubRuntime.isClaiming,
    isClaimingConnectedResolverRewards: walletRuntime.isClaimingConnectedResolverRewards,
    isClaimingEmbeddedResolverRewards: walletRuntime.isClaimingEmbeddedResolverRewards,
    isDailyJackpot: gameData.isDailyJackpot,
    isDeepScanning: hubRuntime.isDeepScanning,
    isDepositingEth: walletRuntime.isDepositingEth,
    isDepositingToken: walletRuntime.isDepositingToken,
    isPageVisible: shell.isPageVisible,
    isPending: hubRuntime.isPending,
    isRefreshingPendingTx: walletRuntime.isRefreshingPendingTx,
    isRevealing: gameData.isRevealing,
    isScanning: hubRuntime.isScanning,
    isWalletSettingsOpen: shell.isWalletSettingsOpen,
    isWeeklyJackpot: gameData.isWeeklyJackpot,
    isWithdrawing: walletRuntime.isWithdrawing,
    isWithdrawingEth: walletRuntime.isWithdrawingEth,
    jackpotAmount: gameData.jackpotAmount,
    jackpotHistory,
    jackpotHistoryError,
    jackpotHistoryLoading,
    jackpotInfo: gameData.jackpotInfo,
    leaderboardsData,
    leaderboardsError,
    leaderboardsLoading,
    leaderboardsRefetch,
    liveStateReady: gameData.liveStateReady,
    timerReady: gameData.timerReady,
    lowEthBalance: hubRuntime.lowEthBalance,
    lowTokenBalance: hubRuntime.lowTokenBalance,
    chatWalletAddress,
    normalizedEmbeddedAddress,
    onChatOpenChange: shell.setChatOpen,
    openWalletSettings: shell.openWalletSettings,
    pendingTransactionStatus: walletRuntime.pendingTransactionStatus,
    recentWins,
    reducedMotion: motion.reducedMotion,
    refreshDeposits,
    refreshJackpotHistory,
    refreshPendingTransactionStatus: walletRuntime.refreshPendingTransactionStatus,
    rolloverAmount: gameData.rolloverAmount,
    runningParams: hubRuntime.runningParams,
    rewardScanState: hubRuntime.rewardScanState,
    scanRewards: hubRuntime.scanRewards,
    selectedTilesCount: hubRuntime.selectedTiles.length,
    setTiles: hubRuntime.setTiles,
    setDepositEthAmount: walletRuntime.setDepositEthAmount,
    setDepositTokenAmount: walletRuntime.setDepositTokenAmount,
    setReducedMotion: motion.setReducedMotion,
    setSoundEnabled: sound.setSoundEnabled,
    setWithdrawAmount: walletRuntime.setWithdrawAmount,
    setWithdrawEthAmount: walletRuntime.setWithdrawEthAmount,
    showSelectionOnGrid: hubRuntime.showSelectionOnGrid,
    soundMuted: sound.muted,
    soundSettings: sound.soundSettings,
    stableTileClick: hubRuntime.stableTileClick,
    tileViewData: gameData.tileViewData,
    timeLeft: gameData.timeLeft,
    toggleSoundMute: sound.toggleMute,
    totalDeposited,
    unclaimedWins: hubRuntime.unclaimedWins,
    visibleHotTiles: shell.visibleHotTiles,
    visualEpoch: gameData.visualEpoch,
    walletTransfers,
    walletTransfersLoading,
    winningTileId: gameData.winningTileId,
    withdrawAmount: walletRuntime.withdrawAmount,
    withdrawEthAmount: walletRuntime.withdrawEthAmount,
    cancelPendingTransaction: walletRuntime.cancelPendingTransaction,
    isReconcilingPendingTx: walletRuntime.isReconcilingPendingTx,
    reconcilePendingMiningTx: walletRuntime.reconcilePendingMiningTx,
    onClaimSeasonReward,
    wrongNetwork,
    externalWalletWrongNetwork,
    targetChainName,
    isSwitchingNetwork,
    onSwitchNetwork,
    withdrawFeedback: walletRuntime.withdrawFeedback,
    depositFeedback: walletRuntime.depositFeedback,
    exportKeyError,
    lineaBalanceWei: walletRuntime.embeddedTokenBalance?.value ?? null,
    ethBalanceWei: walletRuntime.embeddedEthBalance?.value ?? null,
    minEthWithdrawReserveWei,
    minEthForGas,
    demoSimulation,
    demoRound,
    vaultProps: hubRuntime.vaultProps,
  });
}

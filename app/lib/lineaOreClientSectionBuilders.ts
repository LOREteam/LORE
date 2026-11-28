import type React from "react";
import { FloatingActions } from "../components/FloatingActions";
import { Header } from "../components/Header";
import { PageTabContent } from "../components/PageTabContent";
import { Sidebar } from "../components/Sidebar";
import { WalletShell } from "../components/WalletShell";

type SidebarProps = React.ComponentProps<typeof Sidebar>;
type HeaderProps = React.ComponentProps<typeof Header>;
type WalletShellProps = React.ComponentProps<typeof WalletShell>;
type WalletSettingsProps = WalletShellProps["walletSettingsProps"];
type PageTabContentProps = React.ComponentProps<typeof PageTabContent>;
type FloatingActionsProps = React.ComponentProps<typeof FloatingActions>;

type BuildSidebarPropsOptions = {
  activeTab: SidebarProps["activeTab"];
  actualCurrentEpoch?: bigint;
  isPageVisible: SidebarProps["isPageVisible"];
  handleTabChange: SidebarProps["onTabChange"];
  visibleHotTiles: SidebarProps["hotTiles"];
  unclaimedWins: SidebarProps["unclaimedWins"];
  rewardScanState: SidebarProps["rewardScanState"];
  rewardsWalletCta: SidebarProps["rewardsWalletCta"];
  isScanning: SidebarProps["isScanning"];
  isDeepScanning: SidebarProps["isDeepScanning"];
  isClaiming: SidebarProps["isClaiming"];
  claimReward: SidebarProps["onClaim"];
  claimAll: SidebarProps["onClaimAll"];
  createEmbeddedWallet: SidebarProps["onCreateWallet"];
  walletSetupError: SidebarProps["walletSetupError"];
  scanRewards: SidebarProps["onScan"];
};

export function buildSidebarProps({
  activeTab,
  actualCurrentEpoch,
  isPageVisible,
  handleTabChange,
  visibleHotTiles,
  unclaimedWins,
  rewardScanState,
  rewardsWalletCta,
  isScanning,
  isDeepScanning,
  isClaiming,
  claimReward,
  claimAll,
  createEmbeddedWallet,
  walletSetupError,
  scanRewards,
}: BuildSidebarPropsOptions): SidebarProps {
  return {
    activeTab,
    currentEpoch: actualCurrentEpoch,
    isPageVisible,
    onTabChange: handleTabChange,
    hotTiles: visibleHotTiles,
    unclaimedWins,
    rewardScanState,
    rewardsWalletCta,
    isScanning,
    isDeepScanning,
    isClaiming,
    onClaim: claimReward,
    onClaimAll: claimAll,
    onCreateWallet: createEmbeddedWallet,
    walletSetupError,
    onScan: scanRewards,
  };
}

type BuildHeaderPropsOptions = {
  actualCurrentEpoch: HeaderProps["actualCurrentEpoch"];
  gridDisplayEpoch: HeaderProps["gridDisplayEpoch"];
  currentRoundEvidence: HeaderProps["currentRoundEvidence"];
  visualEpoch: HeaderProps["visualEpoch"];
  isRevealing: HeaderProps["isRevealing"];
  coldBootDefaults: HeaderProps["coldBootDefaults"];
  liveStateReady: HeaderProps["liveStateReady"];
  timerReady: HeaderProps["timerReady"];
  timeLeft: HeaderProps["timeLeft"];
  rolloverAmount: HeaderProps["rolloverAmount"];
  jackpotInfo: HeaderProps["jackpotInfo"];
  embeddedWalletAddress: HeaderProps["embeddedWalletAddress"];
  embeddedWalletSyncing: HeaderProps["embeddedWalletSyncing"];
  formattedPrivyEthBalance: string | null;
  headerEthBalanceStatus: HeaderProps["privyEthBalanceStatus"];
  headerLineaBalance: string | null;
  headerLineaBalanceStatus: HeaderProps["privyTokenBalanceStatus"];
  openWalletSettings: HeaderProps["onOpenWalletSettings"];
  soundMuted: HeaderProps["muted"];
  toggleSoundMute: HeaderProps["onToggleMute"];
  recentWins: HeaderProps["recentWins"];
  jackpotHistory: HeaderProps["jackpotHistory"];
  reducedMotion: HeaderProps["reducedMotion"];
  isPageVisible: HeaderProps["isPageVisible"];
  epochDurationChange: HeaderProps["epochDurationChange"];
};

export function buildHeaderProps({
  actualCurrentEpoch,
  gridDisplayEpoch,
  currentRoundEvidence,
  visualEpoch,
  isRevealing,
  coldBootDefaults,
  liveStateReady,
  timerReady,
  timeLeft,
  rolloverAmount,
  jackpotInfo,
  embeddedWalletAddress,
  embeddedWalletSyncing,
  formattedPrivyEthBalance,
  headerEthBalanceStatus,
  headerLineaBalance,
  headerLineaBalanceStatus,
  openWalletSettings,
  soundMuted,
  toggleSoundMute,
  recentWins,
  jackpotHistory,
  reducedMotion,
  isPageVisible,
  epochDurationChange,
}: BuildHeaderPropsOptions): Omit<HeaderProps, "initialNowMs" | "realTotalStaked" | "linePath"> {
  return {
    actualCurrentEpoch,
    gridDisplayEpoch,
    currentRoundEvidence,
    visualEpoch,
    isRevealing,
    coldBootDefaults,
    liveStateReady,
    timerReady,
    timeLeft,
    rolloverAmount,
    jackpotInfo,
    embeddedWalletAddress,
    embeddedWalletSyncing,
    privyEthBalance: formattedPrivyEthBalance ?? "—",
    privyEthBalanceStatus: headerEthBalanceStatus,
    privyTokenBalance: headerLineaBalance ?? "—",
    privyTokenBalanceStatus: headerLineaBalanceStatus,
    onOpenWalletSettings: openWalletSettings,
    muted: soundMuted,
    onToggleMute: toggleSoundMute,
    recentWins,
    jackpotHistory,
    showWinsTicker: true,
    reducedMotion,
    isPageVisible,
    epochDurationChange,
  };
}

type BuildWalletShellPropsOptions = {
  backupGateVersion: number;
  embeddedWalletAddress: string | null;
  exportEmbeddedWallet: WalletSettingsProps["onExportEmbeddedWallet"];
  handleBackupConfirm: WalletShellProps["backupProps"]["onConfirm"];
  isWalletSettingsOpen: WalletShellProps["showWalletSettings"];
  closeWalletSettings: WalletSettingsProps["onClose"];
  address?: WalletSettingsProps["connectedWalletAddress"];
  externalWalletAddress: string | null;
  formattedPrivyBalance: WalletSettingsProps["formattedLineaBalance"];
  formattedPrivyEthBalance: WalletSettingsProps["formattedEthBalance"];
  withdrawAmount: string;
  withdrawEthAmount: string;
  depositEthAmount: string;
  depositTokenAmount: string;
  isWithdrawing: WalletSettingsProps["isWithdrawing"];
  isWithdrawingEth: WalletSettingsProps["isWithdrawingEth"];
  isDepositingEth: WalletSettingsProps["isDepositingEth"];
  isDepositingToken: WalletSettingsProps["isDepositingToken"];
  setWithdrawAmount: WalletSettingsProps["onWithdrawAmountChange"];
  setWithdrawEthAmount: WalletSettingsProps["onWithdrawEthAmountChange"];
  setDepositEthAmount: WalletSettingsProps["onDepositEthAmountChange"];
  setDepositTokenAmount: WalletSettingsProps["onDepositTokenAmountChange"];
  createEmbeddedWallet: WalletSettingsProps["onCreateEmbeddedWallet"];
  walletSetupCreating: WalletSettingsProps["walletSetupCreating"];
  walletSetupError: WalletSettingsProps["walletSetupError"];
  handleCopyEmbeddedAddress: WalletSettingsProps["onCopyEmbeddedAddress"];
  embeddedAddressCopied: WalletSettingsProps["embeddedAddressCopied"];
  handleWithdrawToExternal: WalletSettingsProps["onWithdrawToExternal"];
  handleWithdrawEthToExternal: WalletSettingsProps["onWithdrawEthToExternal"];
  handleDepositEthToEmbedded: WalletSettingsProps["onDepositEthToEmbedded"];
  handleDepositTokenToEmbedded: WalletSettingsProps["onDepositTokenToEmbedded"];
  walletTransfers: WalletSettingsProps["walletTransfers"];
  walletTransfersLoading: WalletSettingsProps["walletTransfersLoading"];
  fetchWalletTransfers: WalletSettingsProps["onLoadWalletTransfers"];
  deepScanWins: WalletSettingsProps["deepScanWins"];
  deepScanScanning: WalletSettingsProps["deepScanScanning"];
  deepScanClaiming: WalletSettingsProps["deepScanClaiming"];
  deepScanProgress: WalletSettingsProps["deepScanProgress"];
  deepScan: WalletSettingsProps["onDeepScan"];
  deepScanStop: WalletSettingsProps["onDeepScanStop"];
  deepClaimOne: WalletSettingsProps["onDeepClaimOne"];
  claimAllDeep: WalletSettingsProps["onDeepClaimAll"];
  connectedResolverRewards: WalletSettingsProps["connectedResolverRewards"];
  connectedResolverRewardsWei: WalletSettingsProps["connectedResolverRewardsWei"];
  embeddedResolverRewards: WalletSettingsProps["embeddedResolverRewards"];
  embeddedResolverRewardsWei: WalletSettingsProps["embeddedResolverRewardsWei"];
  isClaimingConnectedResolverRewards: WalletSettingsProps["isClaimingConnectedResolverRewards"];
  isClaimingEmbeddedResolverRewards: WalletSettingsProps["isClaimingEmbeddedResolverRewards"];
  claimConnectedResolverRewards: WalletSettingsProps["onClaimConnectedResolverRewards"];
  claimEmbeddedResolverRewards: WalletSettingsProps["onClaimEmbeddedResolverRewards"];
  soundSettings: WalletSettingsProps["soundSettings"];
  setSoundEnabled: WalletSettingsProps["onSoundSettingChange"];
  reducedMotion: WalletSettingsProps["reducedMotion"];
  setReducedMotion: WalletSettingsProps["onReducedMotionChange"];
  pendingTransactionStatus: WalletSettingsProps["pendingTransactionStatus"];
  isRefreshingPendingTx: WalletSettingsProps["isRefreshingPendingTx"];
  isCancellingPendingTx: WalletSettingsProps["isCancellingPendingTx"];
  refreshPendingTransactionStatus: WalletSettingsProps["onRefreshPendingTx"];
  cancelPendingTransaction: WalletSettingsProps["onCancelPendingTx"];
};

export function shouldShowPrivyBackupGate(
  embeddedWalletAddress: string | null | undefined,
  formattedPrivyEthBalance: string | null | undefined,
  formattedPrivyBalance: string | null | undefined,
): boolean {
  if (!embeddedWalletAddress) return false;
  const ethBalance = Number.parseFloat(String(formattedPrivyEthBalance ?? "0").replace(",", "."));
  const tokenBalance = Number.parseFloat(String(formattedPrivyBalance ?? "0").replace(",", "."));
  return (Number.isFinite(ethBalance) && ethBalance > 0) || (Number.isFinite(tokenBalance) && tokenBalance > 0);
}

export function buildWalletShellProps({
  backupGateVersion,
  embeddedWalletAddress,
  exportEmbeddedWallet,
  handleBackupConfirm,
  isWalletSettingsOpen,
  closeWalletSettings,
  address,
  externalWalletAddress,
  formattedPrivyBalance,
  formattedPrivyEthBalance,
  withdrawAmount,
  withdrawEthAmount,
  depositEthAmount,
  depositTokenAmount,
  isWithdrawing,
  isWithdrawingEth,
  isDepositingEth,
  isDepositingToken,
  setWithdrawAmount,
  setWithdrawEthAmount,
  setDepositEthAmount,
  setDepositTokenAmount,
  createEmbeddedWallet,
  walletSetupCreating,
  walletSetupError,
  handleCopyEmbeddedAddress,
  embeddedAddressCopied,
  handleWithdrawToExternal,
  handleWithdrawEthToExternal,
  handleDepositEthToEmbedded,
  handleDepositTokenToEmbedded,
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
  connectedResolverRewards,
  connectedResolverRewardsWei,
  embeddedResolverRewards,
  embeddedResolverRewardsWei,
  isClaimingConnectedResolverRewards,
  isClaimingEmbeddedResolverRewards,
  claimConnectedResolverRewards,
  claimEmbeddedResolverRewards,
  soundSettings,
  setSoundEnabled,
  reducedMotion,
  setReducedMotion,
  pendingTransactionStatus,
  isRefreshingPendingTx,
  isCancellingPendingTx,
  refreshPendingTransactionStatus,
  cancelPendingTransaction,
}: BuildWalletShellPropsOptions): WalletShellProps {
  return {
    backupGateVersion,
    backupProps: {
      embeddedWalletAddress,
      onExportPrivateKey: exportEmbeddedWallet,
      onConfirm: handleBackupConfirm,
    },
    showBackupGate: shouldShowPrivyBackupGate(
      embeddedWalletAddress,
      formattedPrivyEthBalance,
      formattedPrivyBalance,
    ),
    showWalletSettings: isWalletSettingsOpen,
    walletSettingsProps: {
      isOpen: isWalletSettingsOpen,
      onClose: closeWalletSettings,
      connectedWalletAddress: address,
      embeddedWalletAddress,
      externalWalletAddress,
      formattedLineaBalance: formattedPrivyBalance,
      formattedEthBalance: formattedPrivyEthBalance,
      withdrawAmount,
      withdrawEthAmount,
      depositEthAmount,
      depositTokenAmount,
      isWithdrawing,
      isWithdrawingEth,
      isDepositingEth,
      isDepositingToken,
      onWithdrawAmountChange: setWithdrawAmount,
      onWithdrawEthAmountChange: setWithdrawEthAmount,
      onDepositEthAmountChange: setDepositEthAmount,
      onDepositTokenAmountChange: setDepositTokenAmount,
      onCreateEmbeddedWallet: createEmbeddedWallet,
      walletSetupCreating,
      walletSetupError,
      onCopyEmbeddedAddress: handleCopyEmbeddedAddress,
      embeddedAddressCopied,
      onExportEmbeddedWallet: exportEmbeddedWallet,
      onWithdrawToExternal: handleWithdrawToExternal,
      onWithdrawEthToExternal: handleWithdrawEthToExternal,
      onDepositEthToEmbedded: handleDepositEthToEmbedded,
      onDepositTokenToEmbedded: handleDepositTokenToEmbedded,
      walletTransfers,
      walletTransfersLoading,
      onLoadWalletTransfers: fetchWalletTransfers,
      deepScanWins,
      deepScanScanning,
      deepScanClaiming,
      deepScanProgress,
      onDeepScan: deepScan,
      onDeepScanStop: deepScanStop,
      onDeepClaimOne: deepClaimOne,
      onDeepClaimAll: claimAllDeep,
      connectedResolverRewards,
      connectedResolverRewardsWei,
      embeddedResolverRewards,
      embeddedResolverRewardsWei,
      isClaimingConnectedResolverRewards,
      isClaimingEmbeddedResolverRewards,
      onClaimConnectedResolverRewards: claimConnectedResolverRewards,
      onClaimEmbeddedResolverRewards: claimEmbeddedResolverRewards,
      soundSettings,
      onSoundSettingChange: setSoundEnabled,
      reducedMotion,
      onReducedMotionChange: setReducedMotion,
      pendingTransactionStatus,
      isRefreshingPendingTx,
      isCancellingPendingTx,
      onRefreshPendingTx: refreshPendingTransactionStatus,
      onCancelPendingTx: cancelPendingTransaction,
    },
  };
}

type BuildPageTabContentPropsOptions = {
  activeTab: PageTabContentProps["activeTab"];
  normalizedEmbeddedAddress?: `0x${string}`;
  historyViewData: PageTabContentProps["analyticsProps"]["historyViewData"];
  historyError: PageTabContentProps["analyticsProps"]["historyError"];
  historyLoading: PageTabContentProps["analyticsProps"]["historyLoading"];
  historyRefreshing: PageTabContentProps["analyticsProps"]["historyRefreshing"];
  deposits: PageTabContentProps["analyticsProps"]["deposits"];
  depositsLoading: PageTabContentProps["analyticsProps"]["depositsLoading"];
  depositsMetadataLoading: PageTabContentProps["analyticsProps"]["depositsMetadataLoading"];
  depositsLastLoadedAt: PageTabContentProps["analyticsProps"]["depositsLastLoadedAt"];
  depositsReadState: PageTabContentProps["analyticsProps"]["depositReadState"];
  depositsError: PageTabContentProps["analyticsProps"]["depositsError"];
  totalDeposited: PageTabContentProps["analyticsProps"]["totalDeposited"];
  fetchDeposits: PageTabContentProps["analyticsProps"]["onLoadDeposits"];
  refreshDeposits: PageTabContentProps["analyticsProps"]["onRefreshDeposits"];
  jackpotHistory: PageTabContentProps["analyticsProps"]["jackpotHistory"];
  jackpotHistoryLoading: PageTabContentProps["analyticsProps"]["jackpotHistoryLoading"];
  jackpotHistoryError: PageTabContentProps["analyticsProps"]["jackpotHistoryError"];
  refreshJackpotHistory: PageTabContentProps["analyticsProps"]["onRefreshJackpotHistory"];
  walletTransfers?: PageTabContentProps["analyticsProps"]["walletTransfers"];
  walletTransfersLoading?: PageTabContentProps["analyticsProps"]["walletTransfersLoading"];
  fetchWalletTransfers?: PageTabContentProps["analyticsProps"]["onLoadWalletTransfers"];
  autoMinePhase: PageTabContentProps["hubProps"]["autoMinePhase"];
  autoMineProgress: PageTabContentProps["hubProps"]["autoMineProgress"];
  readOnlyReason: PageTabContentProps["hubProps"]["readOnlyReason"];
  chatOpen: PageTabContentProps["hubProps"]["chatOpen"];
  formattedLineaBalance: PageTabContentProps["hubProps"]["formattedBalance"];
  walletAuthenticated: PageTabContentProps["hubProps"]["walletAuthenticated"];
  walletConnected: PageTabContentProps["hubProps"]["walletConnected"];
  embeddedWalletSyncing: PageTabContentProps["hubProps"]["embeddedWalletSyncing"];
  walletSetupCreating: PageTabContentProps["hubProps"]["walletSetupCreating"];
  walletSetupError: PageTabContentProps["hubProps"]["walletSetupError"];
  onCreateEmbeddedWallet: PageTabContentProps["hubProps"]["onCreateEmbeddedWallet"];
  onOpenWalletSettings: PageTabContentProps["hubProps"]["onOpenWalletSettings"];
  formattedEthBalance: PageTabContentProps["hubProps"]["formattedEthBalance"];
  gridDisplayEpoch: PageTabContentProps["hubProps"]["gridDisplayEpoch"];
  gridSelectedTiles: PageTabContentProps["hubProps"]["gridSelectedTiles"];
  handleAutoMineWithGuard: PageTabContentProps["hubProps"]["handleAutoMineWithGuard"];
  handleManualMineWithGuard: PageTabContentProps["hubProps"]["handleManualMineWithGuard"];
  handleReinvestWithGuard?: PageTabContentProps["hubProps"]["handleReinvestWithGuard"];
  isReinvesting?: PageTabContentProps["hubProps"]["isReinvesting"];
  isAnalyzing: PageTabContentProps["hubProps"]["isAnalyzing"];
  isAutoMining: PageTabContentProps["hubProps"]["isAutoMining"];
  isClaiming: PageTabContentProps["hubProps"]["isClaiming"];
  isDailyJackpot: PageTabContentProps["hubProps"]["isDailyJackpot"];
  isDeepScanning: PageTabContentProps["hubProps"]["isDeepScanning"];
  isPending: PageTabContentProps["hubProps"]["isPending"];
  isRevealing: PageTabContentProps["hubProps"]["isRevealing"];
  isScanning: PageTabContentProps["hubProps"]["isScanning"];
  rewardScanState: PageTabContentProps["hubProps"]["rewardScanState"];
  coldBootDefaults: PageTabContentProps["hubProps"]["coldBootDefaults"];
  liveStateReady: PageTabContentProps["hubProps"]["liveStateReady"];
  isWeeklyJackpot: PageTabContentProps["hubProps"]["isWeeklyJackpot"];
  jackpotAmount: PageTabContentProps["hubProps"]["jackpotAmount"];
  jackpotFallbackAmount: PageTabContentProps["hubProps"]["jackpotFallbackAmount"];
  dailyJackpotFallbackAmount: PageTabContentProps["hubProps"]["dailyJackpotFallbackAmount"];
  weeklyJackpotFallbackAmount: PageTabContentProps["hubProps"]["weeklyJackpotFallbackAmount"];
  lowEthBalance: boolean;
  claimReward: PageTabContentProps["hubProps"]["onClaim"];
  claimAll: PageTabContentProps["hubProps"]["onClaimAll"];
  setTiles: PageTabContentProps["hubProps"]["onQuickPickTiles"];
  scanRewards: PageTabContentProps["hubProps"]["onScan"];
  stableTileClick: PageTabContentProps["hubProps"]["onTileClick"];
  reducedMotion: PageTabContentProps["hubProps"]["reducedMotion"];
  runningParams: PageTabContentProps["hubProps"]["runningParams"];
  selectedTilesCount: PageTabContentProps["hubProps"]["selectedTilesCount"];
  showSelectionOnGrid: PageTabContentProps["hubProps"]["showSelectionOnGrid"];
  tileViewData: PageTabContentProps["hubProps"]["tileViewData"];
  unclaimedWins: PageTabContentProps["hubProps"]["unclaimedWins"];
  winningTileId: PageTabContentProps["hubProps"]["winningTileId"];
  hasMyWinningBet: PageTabContentProps["hubProps"]["hasMyWinningBet"];
  alreadyBetInCurrentRound?: PageTabContentProps["hubProps"]["alreadyBetInCurrentRound"];
  rolloverAmount?: PageTabContentProps["hubProps"]["rolloverAmount"];
  leaderboardsData: PageTabContentProps["leaderboardsProps"]["data"];
  leaderboardsLoading: PageTabContentProps["leaderboardsProps"]["loading"];
  leaderboardsError: PageTabContentProps["leaderboardsProps"]["error"];
  leaderboardsRefetch: PageTabContentProps["leaderboardsProps"]["refetch"];
  lowTokenBalance: boolean;
  balanceWarningDismissed: boolean;
  dismissBalanceWarning: PageTabContentProps["onDismissBalanceWarning"];
  rewardsProps?: PageTabContentProps["rewardsProps"];
};

export function buildPageTabContentProps({
  activeTab,
  normalizedEmbeddedAddress,
  historyViewData,
  historyError,
  historyLoading,
  historyRefreshing,
  deposits,
  depositsLoading,
  depositsMetadataLoading,
  depositsLastLoadedAt,
  depositsReadState,
  depositsError,
  totalDeposited,
  fetchDeposits,
  refreshDeposits,
  jackpotHistory,
  jackpotHistoryLoading,
  jackpotHistoryError,
  refreshJackpotHistory,
  walletTransfers,
  walletTransfersLoading,
  fetchWalletTransfers,
  autoMinePhase,
  autoMineProgress,
  readOnlyReason,
  chatOpen,
  formattedLineaBalance,
  walletAuthenticated,
  walletConnected,
  embeddedWalletSyncing,
  walletSetupCreating,
  walletSetupError,
  onCreateEmbeddedWallet,
  onOpenWalletSettings,
  formattedEthBalance,
  gridDisplayEpoch,
  gridSelectedTiles,
  handleAutoMineWithGuard,
  handleManualMineWithGuard,
  handleReinvestWithGuard,
  isReinvesting,
  isAnalyzing,
  isAutoMining,
  isClaiming,
  isDailyJackpot,
  isDeepScanning,
  isPending,
  isRevealing,
  isScanning,
  rewardScanState,
  coldBootDefaults,
  liveStateReady,
  isWeeklyJackpot,
  jackpotAmount,
  jackpotFallbackAmount,
  dailyJackpotFallbackAmount,
  weeklyJackpotFallbackAmount,
  lowEthBalance,
  claimReward,
  claimAll,
  setTiles,
  scanRewards,
  stableTileClick,
  reducedMotion,
  runningParams,
  selectedTilesCount,
  showSelectionOnGrid,
  tileViewData,
  unclaimedWins,
  winningTileId,
  hasMyWinningBet,
  alreadyBetInCurrentRound = false,
  rolloverAmount,
  leaderboardsData,
  leaderboardsLoading,
  leaderboardsError,
  leaderboardsRefetch,
  lowTokenBalance,
  balanceWarningDismissed,
  dismissBalanceWarning,
  rewardsProps,
}: BuildPageTabContentPropsOptions): PageTabContentProps {
  return {
    activeTab,
    rewardsProps,
    analyticsProps: {
      walletAddress: normalizedEmbeddedAddress,
      historyViewData,
      historyError,
      historyLoading,
      historyRefreshing,
      deposits,
      depositsLoading,
      depositsMetadataLoading,
      depositsLastLoadedAt,
      depositReadState: depositsReadState,
      depositsError,
      totalDeposited,
      onLoadDeposits: fetchDeposits,
      onRefreshDeposits: refreshDeposits,
      jackpotHistory,
      jackpotHistoryLoading,
      jackpotHistoryError,
      onRefreshJackpotHistory: refreshJackpotHistory,
      walletTransfers,
      walletTransfersLoading,
      onLoadWalletTransfers: fetchWalletTransfers,
    },
    hubProps: {
      autoMinePhase,
      autoMineProgress,
      readOnlyReason,
      alreadyBetInCurrentRound,
      chatOpen,
      formattedBalance: formattedLineaBalance,
      walletAuthenticated,
      walletConnected,
      embeddedWalletSyncing,
      walletSetupCreating,
      walletSetupError,
      onCreateEmbeddedWallet,
      onOpenWalletSettings,
      formattedEthBalance,
      gridDisplayEpoch,
      gridSelectedTiles,
      handleAutoMineWithGuard,
      handleManualMineWithGuard,
      handleReinvestWithGuard,
      isReinvesting,
      isAnalyzing,
      isAutoMining,
      isClaiming,
      isDailyJackpot,
      isDeepScanning,
      isPending,
      isRevealing,
      isScanning,
      rewardScanState,
      coldBootDefaults,
      liveStateReady,
      isWeeklyJackpot,
      jackpotAmount,
      jackpotFallbackAmount,
      dailyJackpotFallbackAmount,
      weeklyJackpotFallbackAmount,
      lowEthBalance,
      onClaim: claimReward,
      onClaimAll: claimAll,
      onQuickPickTiles: setTiles,
      onScan: scanRewards,
      onTileClick: stableTileClick,
      reducedMotion,
      runningParams,
      selectedTilesCount,
      showSelectionOnGrid,
      tileViewData,
      unclaimedWins,
      walletAddress: normalizedEmbeddedAddress ?? null,
      winningTileId,
      hasMyWinningBet,
      rolloverAmount,
    },
    leaderboardsProps: {
      data: leaderboardsData,
      loading: leaderboardsLoading,
      error: leaderboardsError,
      refetch: leaderboardsRefetch,
    },
    lowEthBalance,
    lowTokenBalance,
    balanceWarningDismissed,
    onDismissBalanceWarning: dismissBalanceWarning,
  };
}

type BuildFloatingActionsPropsOptions = {
  chatWalletAddress?: `0x${string}` | null;
  onChatOpenChange: FloatingActionsProps["onChatOpenChange"];
  chatOpen: boolean;
};

export function buildFloatingActionsProps({
  chatWalletAddress,
  onChatOpenChange,
  chatOpen,
}: BuildFloatingActionsPropsOptions): FloatingActionsProps {
  return {
    walletAddress: chatWalletAddress ?? null,
    onChatOpenChange,
    chatOpen,
  };
}

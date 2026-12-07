import type React from "react";
import { FloatingActions } from "../components/FloatingActions";
import { Header } from "../components/Header";
import { PageTabContent } from "../components/PageTabContent";
import { Sidebar } from "../components/Sidebar";
import { WalletShell } from "../components/WalletShell";
import { deriveWalletCta } from "../components/BetPanel";
import {
  buildFloatingActionsProps,
  buildHeaderProps,
  buildPageTabContentProps,
  buildSidebarProps,
  buildWalletShellProps,
} from "./lineaOreClientSectionBuilders";
import type { CurrentRoundEvidence } from "./currentRoundEvidence";

type SidebarProps = React.ComponentProps<typeof Sidebar>;
type HeaderProps = React.ComponentProps<typeof Header>;
type WalletShellProps = React.ComponentProps<typeof WalletShell>;
type WalletSettingsProps = WalletShellProps["walletSettingsProps"];
type PageTabContentProps = React.ComponentProps<typeof PageTabContent>;

interface CreateLineaOreClientViewPropsOptions {
  activeTab: SidebarProps["activeTab"];
  actualCurrentEpoch?: bigint;
  address?: WalletShellProps["walletSettingsProps"]["connectedWalletAddress"];
  autoMinePhase: PageTabContentProps["hubProps"]["autoMinePhase"];
  autoMineProgress: PageTabContentProps["hubProps"]["autoMineProgress"];
  readOnlyReason?: PageTabContentProps["hubProps"]["readOnlyReason"];
  alreadyBetInCurrentRound?: PageTabContentProps["hubProps"]["alreadyBetInCurrentRound"];
  backupGateVersion: number;
  balanceWarningDismissed: boolean;
  chatOpen: PageTabContentProps["hubProps"]["chatOpen"];
  claimAll: SidebarProps["onClaimAll"];
  claimAllDeep: WalletSettingsProps["onDeepClaimAll"];
  claimConnectedResolverRewards: WalletSettingsProps["onClaimConnectedResolverRewards"];
  claimEmbeddedResolverRewards: WalletSettingsProps["onClaimEmbeddedResolverRewards"];
  claimReward: SidebarProps["onClaim"];
  closeWalletSettings: WalletSettingsProps["onClose"];
  coldBootDefaults: boolean;
  currentRoundEvidence: CurrentRoundEvidence;
  createEmbeddedWallet: WalletSettingsProps["onCreateEmbeddedWallet"];
  deepClaimOne: WalletSettingsProps["onDeepClaimOne"];
  deepScan: WalletSettingsProps["onDeepScan"];
  deepScanClaiming: WalletSettingsProps["deepScanClaiming"];
  deepScanProgress: WalletSettingsProps["deepScanProgress"];
  deepScanScanning: WalletSettingsProps["deepScanScanning"];
  deepScanStop: WalletSettingsProps["onDeepScanStop"];
  deepScanWins: WalletSettingsProps["deepScanWins"];
  connectedResolverRewards: WalletSettingsProps["connectedResolverRewards"];
  connectedResolverRewardsWei: WalletSettingsProps["connectedResolverRewardsWei"];
  depositEthAmount: string;
  depositTokenAmount: string;
  deposits: PageTabContentProps["analyticsProps"]["deposits"];
  depositsError: PageTabContentProps["analyticsProps"]["depositsError"];
  depositsLastLoadedAt: PageTabContentProps["analyticsProps"]["depositsLastLoadedAt"];
  depositsReadState: PageTabContentProps["analyticsProps"]["depositReadState"];
  depositsLoading: PageTabContentProps["analyticsProps"]["depositsLoading"];
  depositsMetadataLoading: PageTabContentProps["analyticsProps"]["depositsMetadataLoading"];
  dismissBalanceWarning: PageTabContentProps["onDismissBalanceWarning"];
  embeddedAddressCopied: WalletSettingsProps["embeddedAddressCopied"];
  embeddedResolverRewards: WalletSettingsProps["embeddedResolverRewards"];
  embeddedResolverRewardsWei: WalletSettingsProps["embeddedResolverRewardsWei"];
  embeddedWalletAddress: string | null;
  embeddedWalletSyncing: PageTabContentProps["hubProps"]["embeddedWalletSyncing"];
  walletSetupCreating: boolean;
  walletSetupError: string | null;
  epochDurationChange: HeaderProps["epochDurationChange"];
  epochBlocksChange?: HeaderProps["epochBlocksChange"];
  exportEmbeddedWallet: WalletSettingsProps["onExportEmbeddedWallet"];
  externalWalletAddress: string | null;
  externalWalletWrongNetwork?: WalletSettingsProps["externalWalletWrongNetwork"];
  isReconcilingPendingTx?: WalletSettingsProps["isReconcilingPendingTx"];
  reconcilePendingMiningTx?: WalletSettingsProps["onReconcilePendingTx"];
  fetchDeposits: PageTabContentProps["analyticsProps"]["onLoadDeposits"];
  fetchWalletTransfers: WalletSettingsProps["onLoadWalletTransfers"];
  formattedLineaBalance: PageTabContentProps["hubProps"]["formattedBalance"];
  tokenBalanceWei?: bigint | null;
  currentAllowance?: bigint | null;
  manualBetStage?: PageTabContentProps["hubProps"]["manualBetStage"];
  onLogout?: () => void;
  formattedPrivyBalance: WalletSettingsProps["formattedLineaBalance"];
  formattedPrivyEthBalance: WalletSettingsProps["formattedEthBalance"];
  gridDisplayEpoch: PageTabContentProps["hubProps"]["gridDisplayEpoch"];
  gridSelectedTiles: PageTabContentProps["hubProps"]["gridSelectedTiles"];
  handleAutoMineWithGuard: PageTabContentProps["hubProps"]["handleAutoMineWithGuard"];
  handleBackupConfirm: WalletShellProps["backupProps"]["onConfirm"];
  handleCopyEmbeddedAddress: WalletSettingsProps["onCopyEmbeddedAddress"];
  handleDepositEthToEmbedded: WalletSettingsProps["onDepositEthToEmbedded"];
  handleDepositTokenToEmbedded: WalletSettingsProps["onDepositTokenToEmbedded"];
  handleManualMineWithGuard: PageTabContentProps["hubProps"]["handleManualMineWithGuard"];
  handleReinvestWithGuard?: PageTabContentProps["hubProps"]["handleReinvestWithGuard"];
  isReinvesting?: PageTabContentProps["hubProps"]["isReinvesting"];
  handleTabChange: SidebarProps["onTabChange"];
  handleWithdrawEthToExternal: WalletSettingsProps["onWithdrawEthToExternal"];
  handleWithdrawToExternal: WalletSettingsProps["onWithdrawToExternal"];
  hasMyWinningBet: PageTabContentProps["hubProps"]["hasMyWinningBet"];
  headerEthBalanceStatus: HeaderProps["privyEthBalanceStatus"];
  headerLineaBalance: HeaderProps["privyTokenBalance"];
  headerLineaBalanceStatus: HeaderProps["privyTokenBalanceStatus"];
  historyError: PageTabContentProps["analyticsProps"]["historyError"];
  historyLoading: PageTabContentProps["analyticsProps"]["historyLoading"];
  historyRefreshing: PageTabContentProps["analyticsProps"]["historyRefreshing"];
  historyViewData: PageTabContentProps["analyticsProps"]["historyViewData"];
  isAnalyzing: PageTabContentProps["hubProps"]["isAnalyzing"];
  isAutoMining: PageTabContentProps["hubProps"]["isAutoMining"];
  isCancellingPendingTx: WalletSettingsProps["isCancellingPendingTx"];
  isClaiming: SidebarProps["isClaiming"];
  isClaimingConnectedResolverRewards: WalletSettingsProps["isClaimingConnectedResolverRewards"];
  isClaimingEmbeddedResolverRewards: WalletSettingsProps["isClaimingEmbeddedResolverRewards"];
  isDailyJackpot: PageTabContentProps["hubProps"]["isDailyJackpot"];
  isDeepScanning: SidebarProps["isDeepScanning"];
  isDepositingEth: WalletSettingsProps["isDepositingEth"];
  isDepositingToken: WalletSettingsProps["isDepositingToken"];
  isPageVisible: SidebarProps["isPageVisible"];
  isPending: PageTabContentProps["hubProps"]["isPending"];
  isRefreshingPendingTx: WalletSettingsProps["isRefreshingPendingTx"];
  isRevealing: HeaderProps["isRevealing"];
  isScanning: SidebarProps["isScanning"];
  isWalletSettingsOpen: WalletShellProps["showWalletSettings"];
  isWeeklyJackpot: PageTabContentProps["hubProps"]["isWeeklyJackpot"];
  isWithdrawing: WalletSettingsProps["isWithdrawing"];
  isWithdrawingEth: WalletSettingsProps["isWithdrawingEth"];
  jackpotAmount: PageTabContentProps["hubProps"]["jackpotAmount"];
  jackpotInfo: HeaderProps["jackpotInfo"];
  jackpotHistory: PageTabContentProps["analyticsProps"]["jackpotHistory"];
  jackpotHistoryError: PageTabContentProps["analyticsProps"]["jackpotHistoryError"];
  jackpotHistoryLoading: PageTabContentProps["analyticsProps"]["jackpotHistoryLoading"];
  leaderboardsData: PageTabContentProps["leaderboardsProps"]["data"];
  leaderboardsError: PageTabContentProps["leaderboardsProps"]["error"];
  leaderboardsLoading: PageTabContentProps["leaderboardsProps"]["loading"];
  leaderboardsRefetch: PageTabContentProps["leaderboardsProps"]["refetch"];
  liveStateReady: PageTabContentProps["hubProps"]["liveStateReady"];
  timerReady: HeaderProps["timerReady"];
  lowEthBalance: boolean;
  lowTokenBalance: boolean;
  chatWalletAddress?: `0x${string}` | null;
  normalizedEmbeddedAddress?: `0x${string}`;
  onChatOpenChange: React.ComponentProps<typeof FloatingActions>["onChatOpenChange"];
  openWalletSettings: HeaderProps["onOpenWalletSettings"];
  pendingTransactionStatus: WalletSettingsProps["pendingTransactionStatus"];
  recentWins: HeaderProps["recentWins"];
  reducedMotion: boolean;
  refreshDeposits: PageTabContentProps["analyticsProps"]["onRefreshDeposits"];
  refreshJackpotHistory: PageTabContentProps["analyticsProps"]["onRefreshJackpotHistory"];
  refreshPendingTransactionStatus: WalletSettingsProps["onRefreshPendingTx"];
  rolloverAmount: HeaderProps["rolloverAmount"];
  runningParams: PageTabContentProps["hubProps"]["runningParams"];
  rewardScanState: SidebarProps["rewardScanState"];
  scanRewards: PageTabContentProps["hubProps"]["onScan"];
  selectedTilesCount: PageTabContentProps["hubProps"]["selectedTilesCount"];
  setTiles: PageTabContentProps["hubProps"]["onQuickPickTiles"];
  setDepositEthAmount: WalletSettingsProps["onDepositEthAmountChange"];
  setDepositTokenAmount: WalletSettingsProps["onDepositTokenAmountChange"];
  setReducedMotion: WalletSettingsProps["onReducedMotionChange"];
  setSoundEnabled: WalletSettingsProps["onSoundSettingChange"];
  setWithdrawAmount: WalletSettingsProps["onWithdrawAmountChange"];
  setWithdrawEthAmount: WalletSettingsProps["onWithdrawEthAmountChange"];
  showSelectionOnGrid: PageTabContentProps["hubProps"]["showSelectionOnGrid"];
  soundMuted: HeaderProps["muted"];
  soundSettings: WalletSettingsProps["soundSettings"];
  stableTileClick: PageTabContentProps["hubProps"]["onTileClick"];
  tileViewData: PageTabContentProps["hubProps"]["tileViewData"];
  timeLeft: HeaderProps["timeLeft"];
  toggleSoundMute: HeaderProps["onToggleMute"];
  totalDeposited: PageTabContentProps["analyticsProps"]["totalDeposited"];
  unclaimedWins: SidebarProps["unclaimedWins"];
  visibleHotTiles: SidebarProps["hotTiles"];
  visualEpoch: HeaderProps["visualEpoch"];
  walletTransfers: WalletSettingsProps["walletTransfers"];
  walletTransfersLoading: WalletSettingsProps["walletTransfersLoading"];
  walletAuthenticated: PageTabContentProps["hubProps"]["walletAuthenticated"];
  walletConnected: PageTabContentProps["hubProps"]["walletConnected"];
  winningTileId: PageTabContentProps["hubProps"]["winningTileId"];
  withdrawAmount: string;
  withdrawEthAmount: string;
  cancelPendingTransaction: WalletSettingsProps["onCancelPendingTx"];
  onClaimSeasonReward?: NonNullable<PageTabContentProps["rewardsProps"]>["onClaimSeasonReward"];
  wrongNetwork?: boolean;
  targetChainName?: string;
  isSwitchingNetwork?: boolean;
  onSwitchNetwork?: () => void;
  withdrawFeedback?: WalletSettingsProps["withdrawFeedback"];
  depositFeedback?: WalletSettingsProps["depositFeedback"];
  exportKeyError?: string | null;
  lineaBalanceWei?: bigint | null;
  ethBalanceWei?: bigint | null;
  minEthWithdrawReserveWei?: bigint;
  minEthForGas?: number;
  demoSimulation?: PageTabContentProps["hubProps"]["demoSimulation"];
  demoRound?: HeaderProps["demoRound"];
  vaultProps?: PageTabContentProps["hubProps"]["vaultProps"];
}

function findJackpotHistoryAmount(
  entries: PageTabContentProps["analyticsProps"]["jackpotHistory"],
  kind: "daily" | "weekly",
  epochs: Array<string | null | undefined>,
) {
  const epochSet = new Set(epochs.filter((epoch): epoch is string => Boolean(epoch)));
  const entry = entries.find((item) => item.kind === kind && epochSet.has(item.epoch));
  return entry?.amountNum ?? 0;
}

export function derivePreviousGridEpoch(gridDisplayEpoch: string | null | undefined): string | null {
  if (!gridDisplayEpoch || !/^(?:0|[1-9]\d*)$/.test(gridDisplayEpoch)) return null;
  const epoch = BigInt(gridDisplayEpoch);
  return epoch > 0n ? (epoch - 1n).toString() : null;
}

export function createLineaOreClientViewProps({
  activeTab,
  actualCurrentEpoch,
  address,
  autoMinePhase,
  autoMineProgress,
  readOnlyReason = null,
  alreadyBetInCurrentRound = false,
  backupGateVersion,
  balanceWarningDismissed,
  chatOpen,
  claimAll,
  claimAllDeep,
  claimConnectedResolverRewards,
  claimEmbeddedResolverRewards,
  claimReward,
  closeWalletSettings,
  coldBootDefaults,
  currentRoundEvidence,
  createEmbeddedWallet,
  deepClaimOne,
  deepScan,
  deepScanClaiming,
  deepScanProgress,
  vaultProps,
  deepScanScanning,
  deepScanStop,
  deepScanWins,
  connectedResolverRewards,
  connectedResolverRewardsWei,
  depositEthAmount,
  depositTokenAmount,
  deposits,
  depositsError,
  depositsLastLoadedAt,
  depositsReadState,
  depositsLoading,
  depositsMetadataLoading,
  dismissBalanceWarning,
  embeddedAddressCopied,
  embeddedResolverRewards,
  embeddedResolverRewardsWei,
  embeddedWalletAddress,
  embeddedWalletSyncing,
  walletSetupCreating,
  walletSetupError,
  epochDurationChange,
  epochBlocksChange = null,
  exportEmbeddedWallet,
  externalWalletAddress,
  fetchDeposits,
  fetchWalletTransfers,
  formattedLineaBalance,
  tokenBalanceWei,
  currentAllowance = null,
  manualBetStage = null,
  onLogout,
  formattedPrivyBalance,
  formattedPrivyEthBalance,
  gridDisplayEpoch,
  gridSelectedTiles,
  handleAutoMineWithGuard,
  handleBackupConfirm,
  handleCopyEmbeddedAddress,
  handleDepositEthToEmbedded,
  handleDepositTokenToEmbedded,
  handleManualMineWithGuard,
  handleReinvestWithGuard,
  isReinvesting,
  handleTabChange,
  handleWithdrawEthToExternal,
  handleWithdrawToExternal,
  hasMyWinningBet,
  headerEthBalanceStatus,
  headerLineaBalance,
  headerLineaBalanceStatus,
  historyError,
  historyLoading,
  historyRefreshing,
  historyViewData,
  isAnalyzing,
  isAutoMining,
  isCancellingPendingTx,
  isClaiming,
  isClaimingConnectedResolverRewards,
  isClaimingEmbeddedResolverRewards,
  isDailyJackpot,
  isDeepScanning,
  isDepositingEth,
  isDepositingToken,
  isPageVisible,
  isPending,
  isRefreshingPendingTx,
  isRevealing,
  isScanning,
  isWalletSettingsOpen,
  isWeeklyJackpot,
  isWithdrawing,
  isWithdrawingEth,
  jackpotAmount,
  jackpotHistory,
  jackpotHistoryError,
  jackpotHistoryLoading,
  jackpotInfo,
  leaderboardsData,
  leaderboardsError,
  leaderboardsLoading,
  leaderboardsRefetch,
  liveStateReady,
  timerReady,
  lowEthBalance,
  lowTokenBalance,
  chatWalletAddress,
  normalizedEmbeddedAddress,
  onChatOpenChange,
  openWalletSettings,
  pendingTransactionStatus,
  recentWins,
  reducedMotion,
  refreshDeposits,
  refreshJackpotHistory,
  refreshPendingTransactionStatus,
  rolloverAmount,
  runningParams,
  rewardScanState,
  scanRewards,
  selectedTilesCount,
  setTiles,
  setDepositEthAmount,
  setDepositTokenAmount,
  setReducedMotion,
  setSoundEnabled,
  setWithdrawAmount,
  setWithdrawEthAmount,
  showSelectionOnGrid,
  soundMuted,
  soundSettings,
  stableTileClick,
  tileViewData,
  timeLeft,
  toggleSoundMute,
  totalDeposited,
  unclaimedWins,
  visibleHotTiles,
  visualEpoch,
  walletTransfers,
  walletTransfersLoading,
  walletAuthenticated,
  walletConnected,
  winningTileId,
  withdrawAmount,
  withdrawEthAmount,
  cancelPendingTransaction,
  onClaimSeasonReward,
  wrongNetwork = false,
  targetChainName,
  isSwitchingNetwork = false,
  onSwitchNetwork,
  withdrawFeedback,
  depositFeedback,
  exportKeyError,
  lineaBalanceWei,
  ethBalanceWei,
  minEthWithdrawReserveWei,
  minEthForGas,
  isReconcilingPendingTx,
  reconcilePendingMiningTx,
  externalWalletWrongNetwork = false,
  demoSimulation,
  demoRound = null,
}: CreateLineaOreClientViewPropsOptions) {
  const previousGridEpoch = derivePreviousGridEpoch(gridDisplayEpoch);
  const dailyHistoryAmount = isDailyJackpot
    ? findJackpotHistoryAmount(jackpotHistory, "daily", [
        jackpotInfo?.lastDailyJackpotEpoch,
        gridDisplayEpoch,
        previousGridEpoch,
      ])
    : 0;
  const weeklyHistoryAmount = isWeeklyJackpot
    ? findJackpotHistoryAmount(jackpotHistory, "weekly", [
        jackpotInfo?.lastWeeklyJackpotEpoch,
        gridDisplayEpoch,
        previousGridEpoch,
      ])
    : 0;
  const candidateJackpotEpochs = new Set(
    [gridDisplayEpoch, previousGridEpoch].filter((item): item is string => Boolean(item)),
  );
  const dailyInfoAmount =
    jackpotInfo?.lastDailyJackpotEpoch && candidateJackpotEpochs.has(jackpotInfo.lastDailyJackpotEpoch)
      ? jackpotInfo.lastDailyJackpotAmount
      : 0;
  const weeklyInfoAmount =
    jackpotInfo?.lastWeeklyJackpotEpoch && candidateJackpotEpochs.has(jackpotInfo.lastWeeklyJackpotEpoch)
      ? jackpotInfo.lastWeeklyJackpotAmount
      : 0;
  const dailyJackpotFallbackAmount = isDailyJackpot
    ? (dailyInfoAmount || dailyHistoryAmount)
    : 0;
  const weeklyJackpotFallbackAmount = isWeeklyJackpot
    ? (weeklyInfoAmount || weeklyHistoryAmount)
    : 0;
  const jackpotFallbackAmount = dailyJackpotFallbackAmount + weeklyJackpotFallbackAmount;

  return {
    currentRoundEvidence,
    sidebarProps: buildSidebarProps({
      rewardsWalletCta: deriveWalletCta({ walletAuthenticated, walletConnected, embeddedWalletSyncing, walletSetupCreating }),
      activeTab,
      actualCurrentEpoch,
      isPageVisible,
      handleTabChange,
      visibleHotTiles,
      selectedTiles: demoSimulation?.demoState.enabled ? demoSimulation.selectedTiles : gridSelectedTiles,
      onSelectTile: demoSimulation?.demoState.enabled ? demoSimulation.toggleTile : stableTileClick,
      unclaimedWins,
      rewardScanState,
      isScanning,
      isDeepScanning,
      isClaiming,
      claimReward,
      claimAll,
      createEmbeddedWallet,
      walletSetupError,
      scanRewards,
      vaultBalanceWei: vaultProps?.vaultBalanceWei ?? 0n,
      standingClaimableWei:
        (vaultProps?.totalClaimable?.standingWin ?? 0n) +
        (vaultProps?.totalClaimable?.standingNearMiss ?? 0n),
      isVaultBusy: vaultProps?.isBusy ?? false,
      onClaimAndWithdrawVault: vaultProps?.onClaimAndWithdrawAll,
    }),
    headerProps: buildHeaderProps({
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
      epochBlocksChange,
      demoRound,
    }),
    walletShellProps: buildWalletShellProps({
      backupGateVersion,
      embeddedWalletAddress,
      exportEmbeddedWallet,
      handleBackupConfirm,
      onLogout,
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
      isReconcilingPendingTx,
      refreshPendingTransactionStatus,
      cancelPendingTransaction,
      reconcilePendingMiningTx,
      withdrawFeedback,
      depositFeedback,
      exportKeyError,
      lineaBalanceWei,
      ethBalanceWei,
      minEthWithdrawReserveWei,
      minEthForGas,
      externalWalletWrongNetwork,
      isSwitchingNetwork,
      targetChainName,
      onSwitchNetwork,
    }),
    pageTabContentProps: buildPageTabContentProps({
      activeTab,
      alreadyBetInCurrentRound,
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
      tokenBalanceWei,
      currentAllowance,
      manualBetStage,
      walletAuthenticated,
      walletConnected,
      embeddedWalletSyncing,
      walletSetupCreating,
      walletSetupError,
      onCreateEmbeddedWallet: createEmbeddedWallet,
      onOpenWalletSettings: openWalletSettings,
      formattedEthBalance: formattedPrivyEthBalance,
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
      rolloverAmount,
      recentWins,
      leaderboardsData,
      leaderboardsLoading,
      leaderboardsError,
      leaderboardsRefetch,
      lowTokenBalance,
      balanceWarningDismissed,
      dismissBalanceWarning,
      wrongNetwork,
      targetChainName,
      isSwitchingNetwork,
      onSwitchNetwork,
      demoSimulation,
      demoMode: Boolean(demoSimulation?.demoState.enabled ?? demoRound),
      actualCurrentEpoch: actualCurrentEpoch ?? null,
      vaultProps: vaultProps ?? null,
      rewardsProps: {
        walletAddress: address ?? normalizedEmbeddedAddress ?? null,
        onClaimSeasonReward,
      },
    }),
    floatingActionsProps: buildFloatingActionsProps({
      chatWalletAddress,
      onChatOpenChange,
      chatOpen,
    }),
  };
}

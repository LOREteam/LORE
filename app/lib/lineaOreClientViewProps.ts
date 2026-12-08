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
  type LineaOreClientSectionStabilizers,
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
  claimReward: SidebarProps["onClaim"];
  closeWalletSettings: WalletSettingsProps["onClose"];
  coldBootDefaults: boolean;
  currentRoundEvidence: CurrentRoundEvidence;
  createEmbeddedWallet: WalletSettingsProps["onCreateEmbeddedWallet"];
  dismissBalanceWarning: PageTabContentProps["onDismissBalanceWarning"];
  embeddedAddressCopied: WalletSettingsProps["embeddedAddressCopied"];
  embeddedWalletAddress: string | null;
  embeddedWalletSyncing: PageTabContentProps["hubProps"]["embeddedWalletSyncing"];
  walletSetupCreating: boolean;
  walletSetupError: string | null;
  epochDurationChange: HeaderProps["epochDurationChange"];
  epochBlocksChange?: HeaderProps["epochBlocksChange"];
  exportEmbeddedWallet: WalletSettingsProps["onExportEmbeddedWallet"];
  externalWalletAddress: string | null;
  externalWalletWrongNetwork?: WalletSettingsProps["externalWalletWrongNetwork"];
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
  handleManualMineWithGuard: PageTabContentProps["hubProps"]["handleManualMineWithGuard"];
  handleReinvestWithGuard?: PageTabContentProps["hubProps"]["handleReinvestWithGuard"];
  isReinvesting?: PageTabContentProps["hubProps"]["isReinvesting"];
  handleTabChange: SidebarProps["onTabChange"];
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
  isClaiming: SidebarProps["isClaiming"];
  isDailyJackpot: PageTabContentProps["hubProps"]["isDailyJackpot"];
  isDeepScanning: SidebarProps["isDeepScanning"];
  isPageVisible: boolean;
  isPending: PageTabContentProps["hubProps"]["isPending"];
  isRevealing: HeaderProps["isRevealing"];
  isScanning: SidebarProps["isScanning"];
  isWalletSettingsOpen: WalletShellProps["showWalletSettings"];
  isWeeklyJackpot: PageTabContentProps["hubProps"]["isWeeklyJackpot"];
  jackpotAmount: PageTabContentProps["hubProps"]["jackpotAmount"];
  jackpotInfo: HeaderProps["jackpotInfo"];
  liveStateReady: PageTabContentProps["hubProps"]["liveStateReady"];
  timerReady: HeaderProps["timerReady"];
  lowEthBalance: boolean;
  lowTokenBalance: boolean;
  chatWalletAddress?: `0x${string}` | null;
  normalizedEmbeddedAddress?: `0x${string}`;
  onChatOpenChange: React.ComponentProps<typeof FloatingActions>["onChatOpenChange"];
  openWalletSettings: HeaderProps["onOpenWalletSettings"];
  recentWins: HeaderProps["recentWins"];
  reducedMotion: boolean;
  rolloverAmount: HeaderProps["rolloverAmount"];
  runningParams: PageTabContentProps["hubProps"]["runningParams"];
  rewardScanState: SidebarProps["rewardScanState"];
  scanRewards: PageTabContentProps["hubProps"]["onScan"];
  selectedTilesCount: PageTabContentProps["hubProps"]["selectedTilesCount"];
  setTiles: PageTabContentProps["hubProps"]["onQuickPickTiles"];
  setReducedMotion: WalletSettingsProps["onReducedMotionChange"];
  setSoundEnabled: WalletSettingsProps["onSoundSettingChange"];
  showSelectionOnGrid: PageTabContentProps["hubProps"]["showSelectionOnGrid"];
  soundMuted: HeaderProps["muted"];
  soundSettings: WalletSettingsProps["soundSettings"];
  stableTileClick: PageTabContentProps["hubProps"]["onTileClick"];
  tileViewData: PageTabContentProps["hubProps"]["tileViewData"];
  timeLeft: HeaderProps["timeLeft"];
  toggleSoundMute: HeaderProps["onToggleMute"];
  unclaimedWins: SidebarProps["unclaimedWins"];
  visibleHotTiles: SidebarProps["hotTiles"];
  visualEpoch: HeaderProps["visualEpoch"];
  walletAuthenticated: PageTabContentProps["hubProps"]["walletAuthenticated"];
  walletConnected: PageTabContentProps["hubProps"]["walletConnected"];
  winningTileId: PageTabContentProps["hubProps"]["winningTileId"];
  onClaimSeasonReward?: NonNullable<PageTabContentProps["rewardsProps"]>["onClaimSeasonReward"];
  wrongNetwork?: boolean;
  targetChainName?: string;
  isSwitchingNetwork?: boolean;
  onSwitchNetwork?: () => void;
  exportKeyError?: string | null;
  lineaBalanceWei?: bigint | null;
  ethBalanceWei?: bigint | null;
  minEthWithdrawReserveWei: bigint;
  minEthForGas: number;
  embeddedTokenBalance: WalletSettingsProps["embeddedTokenBalance"];
  embeddedEthBalance: WalletSettingsProps["embeddedEthBalance"];
  writeContractAsync: WalletSettingsProps["writeContractAsync"];
  sendTransactionSilent?: WalletSettingsProps["sendTransactionSilent"];
  sendTransactionFromExternal: WalletSettingsProps["sendTransactionFromExternal"];
  publicClient?: WalletSettingsProps["publicClient"];
  refetchEmbeddedEthBalance: WalletSettingsProps["refetchEmbeddedEthBalance"];
  refetchEmbeddedTokenBalance: WalletSettingsProps["refetchEmbeddedTokenBalance"];
  notify: WalletSettingsProps["notify"];
  onRewardClaimed?: WalletSettingsProps["onRewardClaimed"];
  demoSimulation?: PageTabContentProps["hubProps"]["demoSimulation"];
  demoRound?: HeaderProps["demoRound"];
  vaultProps?: PageTabContentProps["hubProps"]["vaultProps"];
  sectionStabilizers?: LineaOreClientSectionStabilizers;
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
  claimReward,
  closeWalletSettings,
  coldBootDefaults,
  currentRoundEvidence,
  createEmbeddedWallet,
  vaultProps,
  dismissBalanceWarning,
  embeddedAddressCopied,
  embeddedWalletAddress,
  embeddedWalletSyncing,
  walletSetupCreating,
  walletSetupError,
  epochDurationChange,
  epochBlocksChange = null,
  exportEmbeddedWallet,
  externalWalletAddress,
  formattedLineaBalance,
  tokenBalanceWei = null,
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
  handleManualMineWithGuard,
  handleReinvestWithGuard,
  isReinvesting = false,
  handleTabChange,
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
  isClaiming,
  isDailyJackpot,
  isDeepScanning,
  isPageVisible,
  isPending,
  isRevealing,
  isScanning,
  isWalletSettingsOpen,
  isWeeklyJackpot,
  jackpotAmount,
  jackpotInfo,
  liveStateReady,
  timerReady,
  lowEthBalance,
  lowTokenBalance,
  chatWalletAddress = null,
  normalizedEmbeddedAddress,
  onChatOpenChange,
  openWalletSettings,
  recentWins,
  reducedMotion,
  rolloverAmount,
  runningParams,
  rewardScanState,
  scanRewards,
  selectedTilesCount,
  setTiles,
  setReducedMotion,
  setSoundEnabled,
  showSelectionOnGrid,
  soundMuted,
  soundSettings,
  stableTileClick,
  tileViewData,
  timeLeft,
  toggleSoundMute,
  unclaimedWins,
  visibleHotTiles,
  visualEpoch,
  walletAuthenticated,
  walletConnected,
  winningTileId,
  onClaimSeasonReward,
  wrongNetwork = false,
  targetChainName,
  isSwitchingNetwork = false,
  onSwitchNetwork,
  exportKeyError,
  lineaBalanceWei,
  ethBalanceWei,
  minEthWithdrawReserveWei,
  minEthForGas,
  embeddedTokenBalance,
  embeddedEthBalance,
  writeContractAsync,
  sendTransactionSilent,
  sendTransactionFromExternal,
  publicClient,
  refetchEmbeddedEthBalance,
  refetchEmbeddedTokenBalance,
  notify,
  onRewardClaimed,
  externalWalletWrongNetwork = false,
  demoSimulation,
  demoRound = null,
  sectionStabilizers,
}: CreateLineaOreClientViewPropsOptions) {
  const previousGridEpoch = derivePreviousGridEpoch(gridDisplayEpoch);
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
  const dailyJackpotFallbackAmount = isDailyJackpot ? dailyInfoAmount : 0;
  const weeklyJackpotFallbackAmount = isWeeklyJackpot ? weeklyInfoAmount : 0;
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
    }, sectionStabilizers),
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
      reducedMotion,
      isPageVisible,
      epochDurationChange,
      epochBlocksChange,
      demoRound,
    }, sectionStabilizers),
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
      createEmbeddedWallet,
      walletSetupCreating,
      walletSetupError,
      handleCopyEmbeddedAddress,
      embeddedAddressCopied,
      soundSettings,
      setSoundEnabled,
      reducedMotion,
      setReducedMotion,
      exportKeyError,
      lineaBalanceWei,
      ethBalanceWei,
      minEthWithdrawReserveWei,
      minEthForGas,
      externalWalletWrongNetwork,
      isSwitchingNetwork,
      targetChainName,
      onSwitchNetwork,
      embeddedTokenBalance,
      embeddedEthBalance,
      writeContractAsync,
      sendTransactionSilent,
      sendTransactionFromExternal,
      publicClient,
      refetchEmbeddedEthBalance,
      refetchEmbeddedTokenBalance,
      notify,
      openWalletSettings,
      isPageVisible,
      onRewardClaimed,
    }, sectionStabilizers),
    pageTabContentProps: buildPageTabContentProps({
      activeTab,
      isPageVisible,
      address: address ?? null,
      externalWalletAddress,
      alreadyBetInCurrentRound,
      normalizedEmbeddedAddress,
      historyViewData,
      historyError,
      historyLoading,
      historyRefreshing,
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
    }, sectionStabilizers),
    floatingActionsProps: buildFloatingActionsProps({
      chatWalletAddress,
      onChatOpenChange,
      chatOpen,
    }, sectionStabilizers),
  };
}

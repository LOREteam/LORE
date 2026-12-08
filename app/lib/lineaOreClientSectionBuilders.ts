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

const EMPTY_JACKPOT_HISTORY: NonNullable<HeaderProps["jackpotHistory"]> = [];

function shallowEqualRecord(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  if (Object.is(left, right)) return true;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (let index = 0; index < rightKeys.length; index += 1) {
    const key = rightKeys[index]!;
    if (!Object.prototype.hasOwnProperty.call(left, key) || !Object.is(left[key], right[key])) {
      return false;
    }
  }
  return true;
}

function createShallowObjectStabilizer<T extends object>() {
  let previous: T | null = null;
  return (next: T): T => {
    if (
      previous !== null &&
      shallowEqualRecord(previous as Record<string, unknown>, next as Record<string, unknown>)
    ) {
      return previous;
    }
    previous = next;
    return next;
  };
}

function createNullableShallowObjectStabilizer<T extends object>() {
  let previous: T | null | undefined = undefined;
  return <V extends T | null | undefined>(next: V): V => {
    if (!next) {
      previous = next;
      return next;
    }
    if (
      previous &&
      shallowEqualRecord(previous as Record<string, unknown>, next as Record<string, unknown>)
    ) {
      return previous as V;
    }
    previous = next;
    return next;
  };
}

function createShallowPrimitiveArrayStabilizer<T>() {
  let previous: readonly T[] | undefined = undefined;
  return <V extends readonly T[] | undefined>(next: V): V => {
    if (!next) {
      previous = undefined;
      return next;
    }
    if (
      previous !== undefined &&
      previous.length === next.length &&
      previous.every((value, index) => Object.is(value, next[index]))
    ) {
      return previous as V;
    }
    previous = next;
    return next;
  };
}

function createHotTilesStabilizer() {
  let previous: SidebarProps["hotTiles"] = undefined;
  return (next: SidebarProps["hotTiles"]): SidebarProps["hotTiles"] => {
    if (!next) {
      previous = next;
      return next;
    }
    if (
      previous &&
      previous.length === next.length &&
      previous.every(
        (item, index) => item.tileId === next[index]?.tileId && item.wins === next[index]?.wins,
      )
    ) {
      return previous;
    }
    previous = next;
    return next;
  };
}

export function createLineaOreClientSectionStabilizers() {
  return {
    sidebarHotTiles: createHotTilesStabilizer(),
    sidebarSelectedTiles: createShallowPrimitiveArrayStabilizer<number>(),
    sidebarProps: createShallowObjectStabilizer<SidebarProps>(),
    headerDemoRound: createNullableShallowObjectStabilizer<NonNullable<HeaderProps["demoRound"]>>(),
    headerProps: createShallowObjectStabilizer<Omit<HeaderProps, "initialNowMs" | "realTotalStaked" | "linePath">>(),
    walletBackupProps: createShallowObjectStabilizer<WalletShellProps["backupProps"]>(),
    walletSettingsProps: createShallowObjectStabilizer<WalletSettingsProps>(),
    walletShellProps: createShallowObjectStabilizer<WalletShellProps>(),
    hubGridSelectedTiles: createShallowPrimitiveArrayStabilizer<number>(),
    rewardsProps: createNullableShallowObjectStabilizer<NonNullable<PageTabContentProps["rewardsProps"]>>(),
    analyticsProps: createShallowObjectStabilizer<PageTabContentProps["analyticsProps"]>(),
    hubProps: createShallowObjectStabilizer<PageTabContentProps["hubProps"]>(),
    leaderboardsProps: createShallowObjectStabilizer<PageTabContentProps["leaderboardsProps"]>(),
    pageTabContentProps: createShallowObjectStabilizer<PageTabContentProps>(),
    floatingActionsProps: createShallowObjectStabilizer<FloatingActionsProps>(),
  };
}

export type LineaOreClientSectionStabilizers = ReturnType<typeof createLineaOreClientSectionStabilizers>;

type BuildSidebarPropsOptions = {
  activeTab: SidebarProps["activeTab"];
  actualCurrentEpoch?: bigint;
  isPageVisible: SidebarProps["isPageVisible"];
  handleTabChange: SidebarProps["onTabChange"];
  visibleHotTiles: SidebarProps["hotTiles"];
  selectedTiles?: SidebarProps["selectedTiles"];
  onSelectTile?: SidebarProps["onSelectTile"];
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
  vaultBalanceWei?: SidebarProps["vaultBalanceWei"];
  standingClaimableWei?: SidebarProps["standingClaimableWei"];
  isVaultBusy?: SidebarProps["isVaultBusy"];
  onClaimAndWithdrawVault?: SidebarProps["onClaimAndWithdrawVault"];
};

export function buildSidebarProps({
  activeTab,
  actualCurrentEpoch,
  isPageVisible,
  handleTabChange,
  visibleHotTiles,
  selectedTiles,
  onSelectTile,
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
  vaultBalanceWei,
  standingClaimableWei,
  isVaultBusy,
  onClaimAndWithdrawVault,
}: BuildSidebarPropsOptions, stabilizers?: LineaOreClientSectionStabilizers): SidebarProps {
  const next: SidebarProps = {
    activeTab,
    currentEpoch: actualCurrentEpoch,
    isPageVisible,
    onTabChange: handleTabChange,
    hotTiles: stabilizers ? stabilizers.sidebarHotTiles(visibleHotTiles) : visibleHotTiles,
    selectedTiles: stabilizers ? stabilizers.sidebarSelectedTiles(selectedTiles) : selectedTiles,
    onSelectTile,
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
    vaultBalanceWei,
    standingClaimableWei,
    isVaultBusy,
    onClaimAndWithdrawVault,
  };
  return stabilizers ? stabilizers.sidebarProps(next) : next;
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
  jackpotHistory?: HeaderProps["jackpotHistory"];
  reducedMotion: HeaderProps["reducedMotion"];
  isPageVisible: HeaderProps["isPageVisible"];
  epochDurationChange: HeaderProps["epochDurationChange"];
  epochBlocksChange?: HeaderProps["epochBlocksChange"];
  demoRound?: HeaderProps["demoRound"];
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
  jackpotHistory = EMPTY_JACKPOT_HISTORY,
  reducedMotion,
  isPageVisible,
  epochDurationChange,
  epochBlocksChange = null,
  demoRound = null,
}: BuildHeaderPropsOptions, stabilizers?: LineaOreClientSectionStabilizers): Omit<HeaderProps, "initialNowMs" | "realTotalStaked" | "linePath"> {
  const next: Omit<HeaderProps, "initialNowMs" | "realTotalStaked" | "linePath"> = {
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
    showWinsTicker: false,
    reducedMotion,
    isPageVisible,
    epochDurationChange,
    epochBlocksChange,
    demoRound: stabilizers ? stabilizers.headerDemoRound(demoRound) : demoRound,
  };
  return stabilizers ? stabilizers.headerProps(next) : next;
}

type BuildWalletShellPropsOptions = {
  backupGateVersion: number;
  embeddedWalletAddress: string | null;
  exportEmbeddedWallet: WalletSettingsProps["onExportEmbeddedWallet"];
  handleBackupConfirm: WalletShellProps["backupProps"]["onConfirm"];
  onLogout?: WalletShellProps["backupProps"]["onLogout"];
  isWalletSettingsOpen: WalletShellProps["showWalletSettings"];
  closeWalletSettings: WalletSettingsProps["onClose"];
  address?: WalletSettingsProps["connectedWalletAddress"];
  externalWalletAddress: string | null;
  formattedPrivyBalance: WalletSettingsProps["formattedLineaBalance"];
  formattedPrivyEthBalance: WalletSettingsProps["formattedEthBalance"];
  createEmbeddedWallet: WalletSettingsProps["onCreateEmbeddedWallet"];
  walletSetupCreating: WalletSettingsProps["walletSetupCreating"];
  walletSetupError: WalletSettingsProps["walletSetupError"];
  handleCopyEmbeddedAddress: WalletSettingsProps["onCopyEmbeddedAddress"];
  embeddedAddressCopied: WalletSettingsProps["embeddedAddressCopied"];
  soundSettings: WalletSettingsProps["soundSettings"];
  setSoundEnabled: WalletSettingsProps["onSoundSettingChange"];
  reducedMotion: WalletSettingsProps["reducedMotion"];
  setReducedMotion: WalletSettingsProps["onReducedMotionChange"];
  exportKeyError?: string | null;
  lineaBalanceWei?: bigint | null;
  ethBalanceWei?: bigint | null;
  minEthWithdrawReserveWei: bigint;
  minEthForGas: number;
  externalWalletWrongNetwork?: WalletSettingsProps["externalWalletWrongNetwork"];
  isSwitchingNetwork?: WalletSettingsProps["isSwitchingNetwork"];
  targetChainName?: WalletSettingsProps["targetChainName"];
  onSwitchNetwork?: WalletSettingsProps["onSwitchNetwork"];
  embeddedTokenBalance: WalletSettingsProps["embeddedTokenBalance"];
  embeddedEthBalance: WalletSettingsProps["embeddedEthBalance"];
  writeContractAsync: WalletSettingsProps["writeContractAsync"];
  sendTransactionSilent?: WalletSettingsProps["sendTransactionSilent"];
  sendTransactionFromExternal: WalletSettingsProps["sendTransactionFromExternal"];
  publicClient?: WalletSettingsProps["publicClient"];
  refetchEmbeddedEthBalance: WalletSettingsProps["refetchEmbeddedEthBalance"];
  refetchEmbeddedTokenBalance: WalletSettingsProps["refetchEmbeddedTokenBalance"];
  notify: WalletSettingsProps["notify"];
  openWalletSettings: WalletSettingsProps["openWalletSettings"];
  isPageVisible: WalletSettingsProps["isPageVisible"];
  onRewardClaimed?: WalletSettingsProps["onRewardClaimed"];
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
}: BuildWalletShellPropsOptions, stabilizers?: LineaOreClientSectionStabilizers): WalletShellProps {
  const rawBackupProps: WalletShellProps["backupProps"] = {
    embeddedWalletAddress,
    onExportPrivateKey: exportEmbeddedWallet,
    onConfirm: handleBackupConfirm,
    onLogout,
    exportError: exportKeyError ?? null,
  };
  const backupProps = stabilizers ? stabilizers.walletBackupProps(rawBackupProps) : rawBackupProps;
  const rawWalletSettingsProps: WalletSettingsProps = {
    isOpen: isWalletSettingsOpen,
    onClose: closeWalletSettings,
    connectedWalletAddress: address,
    embeddedWalletAddress,
    externalWalletAddress,
    formattedLineaBalance: formattedPrivyBalance,
    formattedEthBalance: formattedPrivyEthBalance,
    onCreateEmbeddedWallet: createEmbeddedWallet,
    walletSetupCreating,
    walletSetupError,
    onCopyEmbeddedAddress: handleCopyEmbeddedAddress,
    embeddedAddressCopied,
    onExportEmbeddedWallet: exportEmbeddedWallet,
    soundSettings,
    onSoundSettingChange: setSoundEnabled,
    reducedMotion,
    onReducedMotionChange: setReducedMotion,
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
  };
  const walletSettingsProps = stabilizers
    ? stabilizers.walletSettingsProps(rawWalletSettingsProps)
    : rawWalletSettingsProps;

  const next: WalletShellProps = {
    backupGateVersion,
    backupProps,
    showBackupGate: shouldShowPrivyBackupGate(
      embeddedWalletAddress,
      formattedPrivyEthBalance,
      formattedPrivyBalance,
    ),
    showWalletSettings: isWalletSettingsOpen,
    walletSettingsProps,
  };
  return stabilizers ? stabilizers.walletShellProps(next) : next;
}

type BuildPageTabContentPropsOptions = {
  activeTab: PageTabContentProps["activeTab"];
  isPageVisible: boolean;
  address?: string | null;
  externalWalletAddress?: string | null;
  normalizedEmbeddedAddress?: `0x${string}`;
  historyViewData: PageTabContentProps["analyticsProps"]["historyViewData"];
  historyError: PageTabContentProps["analyticsProps"]["historyError"];
  historyLoading: PageTabContentProps["analyticsProps"]["historyLoading"];
  historyRefreshing: PageTabContentProps["analyticsProps"]["historyRefreshing"];
  autoMinePhase: PageTabContentProps["hubProps"]["autoMinePhase"];
  autoMineProgress: PageTabContentProps["hubProps"]["autoMineProgress"];
  readOnlyReason: PageTabContentProps["hubProps"]["readOnlyReason"];
  chatOpen: PageTabContentProps["hubProps"]["chatOpen"];
  formattedLineaBalance: PageTabContentProps["hubProps"]["formattedBalance"];
  tokenBalanceWei?: bigint | null;
  currentAllowance?: bigint | null;
  manualBetStage?: PageTabContentProps["hubProps"]["manualBetStage"];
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
  recentWins?: PageTabContentProps["hubProps"]["recentWins"];
  lowTokenBalance: boolean;
  balanceWarningDismissed: boolean;
  dismissBalanceWarning: PageTabContentProps["onDismissBalanceWarning"];
  rewardsProps?: PageTabContentProps["rewardsProps"];
  wrongNetwork?: PageTabContentProps["wrongNetwork"];
  targetChainName?: PageTabContentProps["targetChainName"];
  isSwitchingNetwork?: PageTabContentProps["isSwitchingNetwork"];
  onSwitchNetwork?: PageTabContentProps["onSwitchNetwork"];
  demoSimulation?: PageTabContentProps["hubProps"]["demoSimulation"];
  demoMode?: PageTabContentProps["demoMode"];
  actualCurrentEpoch?: PageTabContentProps["hubProps"]["actualCurrentEpoch"];
  vaultProps?: PageTabContentProps["hubProps"]["vaultProps"];
};

export function buildPageTabContentProps({
  activeTab,
  isPageVisible,
  address,
  externalWalletAddress = null,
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
  currentAllowance = null,
  manualBetStage = null,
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
  recentWins,
  lowTokenBalance,
  balanceWarningDismissed,
  dismissBalanceWarning,
  rewardsProps,
  wrongNetwork = false,
  targetChainName,
  isSwitchingNetwork = false,
  onSwitchNetwork,
  demoSimulation,
  demoMode = false,
  actualCurrentEpoch = null,
  vaultProps = null,
}: BuildPageTabContentPropsOptions, stabilizers?: LineaOreClientSectionStabilizers): PageTabContentProps {
  const stableRewardsProps = stabilizers ? stabilizers.rewardsProps(rewardsProps) : rewardsProps;
  const rawAnalyticsProps: PageTabContentProps["analyticsProps"] = {
    walletAddress: normalizedEmbeddedAddress,
    externalWalletAddress,
    isPageVisible,
    historyViewData,
    historyError,
    historyLoading,
    historyRefreshing,
  };
  const analyticsProps = stabilizers ? stabilizers.analyticsProps(rawAnalyticsProps) : rawAnalyticsProps;
  const rawHubProps: PageTabContentProps["hubProps"] = {
    autoMinePhase,
    autoMineProgress,
    readOnlyReason,
    alreadyBetInCurrentRound,
    chatOpen,
    formattedBalance: formattedLineaBalance,
    tokenBalanceWei,
    currentAllowance,
    manualBetStage,
    walletAuthenticated,
    walletConnected,
    embeddedWalletSyncing,
    walletSetupCreating,
    walletSetupError,
    onCreateEmbeddedWallet,
    onOpenWalletSettings,
    formattedEthBalance,
    gridDisplayEpoch,
    gridSelectedTiles: stabilizers ? stabilizers.hubGridSelectedTiles(gridSelectedTiles) : gridSelectedTiles,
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
    recentWins,
    demoSimulation,
    actualCurrentEpoch,
    vaultProps,
  };
  const hubProps = stabilizers ? stabilizers.hubProps(rawHubProps) : rawHubProps;
  const rawLeaderboardsProps: PageTabContentProps["leaderboardsProps"] = {
    activeTab,
    isPageVisible,
    walletAddress: address ?? normalizedEmbeddedAddress ?? null,
  };
  const leaderboardsProps = stabilizers ? stabilizers.leaderboardsProps(rawLeaderboardsProps) : rawLeaderboardsProps;

  const next: PageTabContentProps = {
    activeTab,
    demoMode,
    rewardsProps: stableRewardsProps,
    wrongNetwork,
    targetChainName,
    isSwitchingNetwork,
    onSwitchNetwork,
    analyticsProps,
    hubProps,
    leaderboardsProps,
    lowEthBalance,
    lowTokenBalance,
    balanceWarningDismissed,
    onDismissBalanceWarning: dismissBalanceWarning,
  };
  return stabilizers ? stabilizers.pageTabContentProps(next) : next;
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
}: BuildFloatingActionsPropsOptions, stabilizers?: LineaOreClientSectionStabilizers): FloatingActionsProps {
  const next: FloatingActionsProps = {
    walletAddress: chatWalletAddress ?? null,
    onChatOpenChange,
    chatOpen,
  };
  return stabilizers ? stabilizers.floatingActionsProps(next) : next;
}

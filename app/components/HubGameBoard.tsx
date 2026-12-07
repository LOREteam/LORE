"use client";

import React from "react";
import dynamic from "next/dynamic";
import { isBackupConfirmedFor } from "./BackupGate";
import { hasConfirmedFirstBet } from "../hooks/useMiningGuards";
import { formatLineaWeiAmountDisplay } from "../lib/tokenAmountMath";
import { MiningGrid } from "./MiningGrid";
import { deriveWalletCta } from "./BetPanel";
import { requestWalletLogin } from "../lib/walletLoginRequest";
import { UiButton } from "./ui/UiButton";
import type { RecentWin } from "../hooks/useRecentWins";
import type { RewardScanVerificationState } from "../lib/types";

const LazyJackpotBanner = dynamic(
  () => import("./JackpotBanner").then((mod) => mod.JackpotBanner),
  { ssr: false },
);

interface TileViewRow {
  tileId: number;
  users: number;
  poolDisplay: string;
  hasMyBet: boolean;
}

interface UnclaimedWin {
  epoch: string;
  amountWei: string;
}

interface HubGameBoardProps {
  gridDisplayEpoch: string | null;
  coldBootDefaults: boolean;
  liveStateReady: boolean;
  betPerTile?: number;
  rolloverAmount?: number;
  tileViewData: TileViewRow[];
  gridSelectedTiles: number[];
  winningTileId: number | null;
  isRevealing: boolean;
  isAnalyzing: boolean;
  reducedMotion: boolean;
  showSelectionOnGrid: boolean;
  onTileClick: (tileId: number) => void;
  walletAddress?: string | null;
  walletAuthenticated: boolean;
  walletConnected: boolean;
  embeddedWalletSyncing: boolean;
  walletSetupCreating: boolean;
  walletSetupError: string | null;
  onCreateEmbeddedWallet: () => Promise<void>;
  onOpenWalletSettings: () => void;
  formattedBalance: string | null;
  formattedEthBalance: string | null;
  lowEthBalance: boolean;
  isDailyJackpot: boolean;
  isWeeklyJackpot: boolean;
  jackpotAmount?: number;
  jackpotFallbackAmount?: number;
  dailyJackpotFallbackAmount?: number;
  weeklyJackpotFallbackAmount?: number;
  hasMyWinningBet: boolean;
  unclaimedWins: UnclaimedWin[];
  rewardScanState: RewardScanVerificationState;
  isScanning: boolean;
  isDeepScanning: boolean;
  isClaiming: boolean;
  onScan: () => void;
  onClaim: (epochId: string) => void;
  onClaimAll: () => void;
  vaultBalanceWei?: bigint;
  standingClaimableWei?: bigint;
  isVaultBusy?: boolean;
  onClaimAndWithdrawVault?: () => Promise<boolean | void> | void;
  recentWins?: RecentWin[];
  demoMode?: boolean;
  onToggleDemo?: () => void;
}

export function getMobileRewardsWalletPresentation({
  walletAuthenticated,
  walletConnected,
  embeddedWalletSyncing,
  walletSetupCreating = false,
}: Pick<HubGameBoardProps, "walletAuthenticated" | "walletConnected" | "embeddedWalletSyncing"> & { walletSetupCreating?: boolean }) {
  const walletCta = deriveWalletCta({ walletAuthenticated, walletConnected, embeddedWalletSyncing, walletSetupCreating });
  return {
    walletCta,
    message: walletCta === "login"
      ? "Log in to check rewards for your wallet"
      : walletCta === "syncing"
        ? "Your LORE wallet is still loading"
        : walletCta === "creating"
          ? "Creating your LORE wallet"
          : walletCta === "create"
          ? "Create your LORE wallet to check rewards"
          : null,
  };
}

export function getCurrentWalletMobileRewards({
  walletAddress,
  rewardScanState,
  unclaimedWins,
}: {
  walletAddress?: string | null;
  rewardScanState: RewardScanVerificationState;
  unclaimedWins: UnclaimedWin[];
}) {
  const currentWalletAddress = walletAddress?.toLowerCase() ?? null;
  const hasCurrentWalletData = Boolean(
    currentWalletAddress
      && rewardScanState.walletAddress
      && rewardScanState.walletAddress.toLowerCase() === currentWalletAddress,
  );
  return {
    hasCurrentWalletData,
    unclaimedWins: hasCurrentWalletData ? unclaimedWins : [],
    rewardScanState: hasCurrentWalletData
      ? rewardScanState
      : {
          status: "idle" as const,
          walletAddress: currentWalletAddress,
          lastVerifiedAt: null,
          incomplete: false,
          error: null,
        },
  };
}
export function canClaimCurrentMobileRewards(walletCta: ReturnType<typeof getMobileRewardsWalletPresentation>["walletCta"], hasCurrentWalletData: boolean) {
  return walletCta === "ready" && hasCurrentWalletData;
}

export function getMobileRewardScanPresentation({
  rewardScanState,
  isScanning,
  isDeepScanning,
  hasVisibleWins,
}: {
  rewardScanState: RewardScanVerificationState;
  isScanning: boolean;
  isDeepScanning: boolean;
  hasVisibleWins: boolean;
}) {
  const scanInProgress = isScanning || isDeepScanning || rewardScanState.status === "loading" || rewardScanState.status === "refreshing";
  if (rewardScanState.incomplete) {
    return {
      message: rewardScanState.status === "stale" && rewardScanState.error
        ? "Refresh failed. Results may be partial."
        : "Reward scan was incomplete. Results may be partial.",
      canRetry: true,
      scanInProgress,
    };
  }
  if (scanInProgress) {
    return { message: "Checking on-chain rewards…", canRetry: true, scanInProgress };
  }
  if (rewardScanState.status === "idle") {
    return { message: "Rewards have not been checked yet.", canRetry: true, scanInProgress };
  }
  if (rewardScanState.status === "stale") {
    return {
      message: rewardScanState.error
        ? hasVisibleWins ? "Refresh failed. Showing last verified rewards." : "Refresh failed. Rewards need verification."
        : hasVisibleWins ? "Showing last verified rewards." : "Rewards need verification.",
      canRetry: true,
      scanInProgress,
    };
  }
  if (rewardScanState.status === "error") {
    return { message: "Reward scan failed.", canRetry: true, scanInProgress };
  }
  if (rewardScanState.status === "verified" && !hasVisibleWins) {
    return { message: "No claimable rewards found", canRetry: false, scanInProgress };
  }
  return { message: hasVisibleWins ? "Rewards verified." : "Rewards need verification.", canRetry: !hasVisibleWins, scanInProgress };
}
export const HubGameBoard = React.memo(function HubGameBoard({
  gridDisplayEpoch,
  coldBootDefaults,
  liveStateReady,
  betPerTile = 10,
  rolloverAmount = 0,
  tileViewData,
  gridSelectedTiles,
  winningTileId,
  isRevealing,
  isAnalyzing,
  reducedMotion,
  showSelectionOnGrid,
  onTileClick,
  walletAddress,
  walletAuthenticated,
  walletConnected,
  embeddedWalletSyncing,
  walletSetupCreating,
  walletSetupError,
  onCreateEmbeddedWallet,
  isDailyJackpot,
  isWeeklyJackpot,
  jackpotAmount,
  jackpotFallbackAmount,
  dailyJackpotFallbackAmount,
  weeklyJackpotFallbackAmount,
  hasMyWinningBet,
  unclaimedWins,
  rewardScanState,
  isScanning,
  isDeepScanning,
  isClaiming,
  onScan,
  onClaim,
  onClaimAll,
  vaultBalanceWei = 0n,
  standingClaimableWei = 0n,
  isVaultBusy = false,
  onClaimAndWithdrawVault,
  recentWins = [],
  demoMode = false,
}: HubGameBoardProps) {
  const currentWalletRewards = getCurrentWalletMobileRewards({ walletAddress, rewardScanState, unclaimedWins });
  const currentWalletUnclaimedWins = currentWalletRewards.unclaimedWins;
  const totalUnclaimedWei = currentWalletUnclaimedWins.reduce((total, win) => {
    try {
      return total + BigInt(win.amountWei);
    } catch {
      return total;
    }
  }, 0n);
  const rewardsWalletPresentation = getMobileRewardsWalletPresentation({
    walletAuthenticated,
    walletConnected,
    embeddedWalletSyncing,
    walletSetupCreating,
  });
  const { walletCta: rewardsWalletCta } = rewardsWalletPresentation;
  const canClaimCurrentRewards = canClaimCurrentMobileRewards(rewardsWalletCta, currentWalletRewards.hasCurrentWalletData);
  const rewardSummary = currentWalletUnclaimedWins.length > 0
    ? `${formatLineaWeiAmountDisplay(totalUnclaimedWei)} LINEA across ${currentWalletUnclaimedWins.length} epoch${currentWalletUnclaimedWins.length === 1 ? "" : "s"}`
    : null;
  const rewardScanPresentation = getMobileRewardScanPresentation({
    rewardScanState: currentWalletRewards.rewardScanState,
    isScanning,
    isDeepScanning,
    hasVisibleWins: currentWalletUnclaimedWins.length > 0,
  });
  const mobileRewardsMessage = walletSetupError
    ?? rewardsWalletPresentation.message
    ?? (rewardSummary
      ? `${rewardScanPresentation.message} ${rewardSummary}`
      : rewardScanPresentation.message);
  const effectiveVaultWei = rewardsWalletCta === "ready" ? vaultBalanceWei : 0n;
  const effectiveStandingWei = rewardsWalletCta === "ready" ? standingClaimableWei : 0n;
  const totalVaultAndStandingWei = effectiveVaultWei + effectiveStandingWei;
  const hasVaultOrStandingFunds = totalVaultAndStandingWei > 0n;
  const shouldShowRewardScanAction = rewardsWalletCta === "ready"
    && Boolean(walletAddress)
    && (currentWalletUnclaimedWins.length === 0 || rewardScanPresentation.canRetry);

  return (
    <div className="gameplay-board-zone min-[900px]:col-span-8 flex min-w-0 flex-col gap-1.5 lg:min-h-0 lg:h-full">
      <MiningGrid
        coldBootDefaults={coldBootDefaults}
        liveStateReady={liveStateReady}
        betPerTile={betPerTile}
        rolloverAmount={rolloverAmount}
        tileViewData={tileViewData}
        selectedTiles={gridSelectedTiles}
        winningTileId={winningTileId}
        isRevealing={isRevealing}
        isAnalyzing={isAnalyzing}
        reducedMotion={reducedMotion}
        showSelection={showSelectionOnGrid}
        onTileClick={onTileClick}
        recentWins={recentWins}
        demoMode={demoMode}
      />

      {(isDailyJackpot || isWeeklyJackpot || winningTileId !== null) && (
        <LazyJackpotBanner
          winningTileId={winningTileId}
          isRevealing={isRevealing}
          tileViewData={tileViewData}
          epoch={gridDisplayEpoch}
          walletAddress={walletAddress}
          isDailyJackpot={isDailyJackpot}
          isWeeklyJackpot={isWeeklyJackpot}
          jackpotAmount={jackpotAmount}
          jackpotFallbackAmount={jackpotFallbackAmount}
          dailyJackpotFallbackAmount={dailyJackpotFallbackAmount}
          weeklyJackpotFallbackAmount={weeklyJackpotFallbackAmount}
          hasMyWinningBet={hasMyWinningBet}
          reducedMotion={reducedMotion}
        />
      )}

      <section
        aria-label="Unclaimed rewards"
        className="min-[900px]:hidden rounded-xl border border-amber-400/32 bg-[#16181c] p-3.5"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-amber-200">Unclaimed rewards</p>
            <p className="mt-1 text-sm font-semibold text-[#f3f1ee]">
              {mobileRewardsMessage}
            </p>
          </div>
          {rewardsWalletCta === "login" ? (
            <UiButton onClick={requestWalletLogin} variant="primary" size="sm" className="min-h-11 shrink-0 px-3">
              Log in
            </UiButton>
          ) : rewardsWalletCta === "create" ? (
            <UiButton onClick={onCreateEmbeddedWallet} variant="primary" size="sm" className="min-h-11 shrink-0 px-3">
              Create wallet
            </UiButton>
          ) : canClaimCurrentRewards && currentWalletUnclaimedWins.length > 1 && (
            <UiButton onClick={onClaimAll} disabled={isClaiming} loading={isClaiming} variant="warning" size="sm" className="min-h-11 shrink-0 px-3">
              Claim all
            </UiButton>
          )}
        </div>
        {canClaimCurrentRewards && currentWalletUnclaimedWins.length === 1 && (
          <UiButton onClick={() => onClaim(currentWalletUnclaimedWins[0]!.epoch)} disabled={isClaiming} loading={isClaiming} variant="warning" size="sm" fullWidth className="mt-3 min-h-11">
            Claim reward
          </UiButton>
        )}
        {rewardsWalletCta === "ready" && hasVaultOrStandingFunds && (
          <div className="mt-3 rounded-lg border border-emerald-400/28 bg-emerald-950/30 p-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-emerald-200">
                Vault{effectiveStandingWei > 0n ? " + Batch payouts" : " balance"}
              </span>
              <span className="lore-nums font-bold text-[#f5f0e8]">
                {formatLineaWeiAmountDisplay(totalVaultAndStandingWei)} LINEA
              </span>
            </div>
            {onClaimAndWithdrawVault && (
              <UiButton
                onClick={() => void onClaimAndWithdrawVault()}
                disabled={isVaultBusy || isClaiming}
                loading={isVaultBusy}
                variant="success"
                size="sm"
                fullWidth
                className="mt-2 min-h-11"
              >
                Claim &amp; Withdraw Vault
              </UiButton>
            )}
          </div>
        )}
        {shouldShowRewardScanAction && (
          <UiButton
            onClick={onScan}
            disabled={rewardScanPresentation.scanInProgress}
            variant="ghost"
            size="sm"
            fullWidth
            className="mt-3 min-h-11"
          >
            {rewardScanPresentation.scanInProgress ? "Checking rewards" : rewardScanPresentation.canRetry ? "Retry rewards" : "Check rewards"}
          </UiButton>
        )}
      </section>
    </div>
  );
});

export function getOnboardingState({
  walletAddress,
  walletConnected,
  formattedBalance,
  formattedEthBalance,
  lowEthBalance,
}: Pick<HubGameBoardProps, "walletAddress" | "walletConnected" | "formattedBalance" | "formattedEthBalance" | "lowEthBalance">) {
  return {
    wallet: Boolean(walletAddress && walletConnected),
    backup: Boolean(walletAddress && isBackupConfirmedFor(walletAddress)),
    eth: Boolean(walletAddress && hasKnownFormattedBalance(formattedEthBalance) && !lowEthBalance),
    linea: Boolean(walletAddress && hasPositiveFormattedBalance(formattedBalance)),
    firstBet: hasConfirmedFirstBet(walletAddress),
  };
}

function hasKnownFormattedBalance(value: string | null): boolean {
  return Boolean(value && /^\d+(?:\.\d+)?$/.test(value.trim()));
}

function hasPositiveFormattedBalance(value: string | null): boolean {
  if (!value || !/^\d+(?:\.\d+)?$/.test(value.trim())) return false;
  return /[1-9]/.test(value.replace(".", ""));
}

export function getOnboardingNextAction({
  onboarding,
  walletCta,
}: {
  onboarding: ReturnType<typeof getOnboardingState>;
  walletCta: ReturnType<typeof deriveWalletCta>;
}): { kind: "login" | "create" | "settings" | "bet"; label: string } | null {
  if (!onboarding.wallet) {
    if (walletCta === "login") return { kind: "login", label: "Log in to continue" };
    if (walletCta === "create") return { kind: "create", label: "Create wallet" };
    return null;
  }
  if (!onboarding.backup || !onboarding.eth || !onboarding.linea) {
    return { kind: "settings", label: "Open Wallet Settings" };
  }
  if (!onboarding.firstBet) return { kind: "bet", label: "Choose tiles and bet" };
  return null;
}

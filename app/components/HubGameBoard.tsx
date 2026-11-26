"use client";

import React from "react";
import { isBackupConfirmedFor } from "./BackupGate";
import { hasConfirmedFirstBet } from "../hooks/useMiningGuards";
import { formatLineaWeiAmountDisplay } from "../lib/tokenAmountMath";
import { JackpotBanner } from "./JackpotBanner";
import { MiningGrid } from "./MiningGrid";
import { deriveWalletCta } from "./BetPanel";
import { requestWalletLogin } from "../lib/walletLoginRequest";
import { UiButton } from "./ui/UiButton";
import type { RewardScanVerificationState } from "../lib/types";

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
  onOpenWalletSettings,
  formattedBalance,
  formattedEthBalance,
  lowEthBalance,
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
  const shouldShowRewardScanAction = rewardsWalletCta === "ready"
    && Boolean(walletAddress)
    && (currentWalletUnclaimedWins.length === 0 || rewardScanPresentation.canRetry);
  const onboarding = getOnboardingState({ walletAddress, walletConnected, formattedBalance, formattedEthBalance, lowEthBalance });
  const onboardingComplete = Object.values(onboarding).every(Boolean);
  const onboardingAction = getOnboardingNextAction({ onboarding, walletCta: rewardsWalletCta });

  return (
    <div className="gameplay-board-zone min-[900px]:col-span-9 flex min-w-0 flex-col gap-1.5">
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
        isDailyJackpot={isDailyJackpot}
        isWeeklyJackpot={isWeeklyJackpot}
        jackpotAmount={jackpotAmount}
      />

      <JackpotBanner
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

      {!onboardingComplete && (() => {
        const doneCount = Object.values(onboarding).filter(Boolean).length;
        const incompleteSteps = [
          { key: "wallet" as const, label: "Create wallet", detail: onboarding.wallet ? "Ready" : "Log in to create your LORE wallet" },
          { key: "backup" as const, label: "Back up key", detail: onboarding.backup ? "Saved" : "Export the private key before funding" },
          { key: "eth" as const, label: "Add ETH", detail: onboarding.eth ? "Gas ready" : !hasKnownFormattedBalance(formattedEthBalance) ? "ETH balance unavailable — check Wallet Settings" : "Fund ETH for gas" },
          { key: "linea" as const, label: "Add LINEA", detail: onboarding.linea ? "Balance detected" : "Fund LINEA for a stake" },
          { key: "firstBet" as const, label: "First bet", detail: onboarding.firstBet ? "Confirmed on-chain" : "Choose tiles and confirm a bet" },
        ].filter((s) => !onboarding[s.key]);
        return (
          <section aria-label="Getting started checklist" className="rounded-xl border border-sky-300/25 bg-[#090d1a]/82 px-3 py-1.5 backdrop-blur-md">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <h2 className="text-[11px] font-black uppercase tracking-[0.12em] text-sky-100 sm:text-xs">Getting started</h2>
                <span className="text-[10px] font-semibold text-sky-200/70">{doneCount}/5</span>
                <div className="hidden items-center gap-0.5 sm:flex">{Array.from({ length: 5 }, (_, i) => <span key={i} className={`h-1 w-3 rounded-full ${i < doneCount ? "bg-emerald-400/70" : "bg-white/12"}`} />)}</div>
              </div>
              {onboardingAction && (
                <UiButton
                  onClick={() => {
                    if (onboardingAction.kind === "login") {
                      requestWalletLogin();
                    } else if (onboardingAction.kind === "create") {
                      void onCreateEmbeddedWallet();
                    } else if (onboardingAction.kind === "settings") {
                      onOpenWalletSettings();
                    } else {
                      document.getElementById("bet-panel")?.scrollIntoView({ behavior: "smooth", block: "center" });
                    }
                  }}
                  variant="primary"
                  size="xs"
                  className="min-h-8 shrink-0 px-2.5 text-[11px] max-[899px]:min-h-11"
                >
                  {onboardingAction.label}
                </UiButton>
              )}
            </div>
            {incompleteSteps.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1.5">
                {incompleteSteps.map((s) => (
                  <span key={s.key} className="inline-flex items-center gap-1 rounded-md border border-white/12 bg-white/8 px-2 py-0.5 text-[10px] font-semibold text-slate-100">
                    <span className="text-sky-300">→</span> {s.label}
                  </span>
                ))}
              </div>
            )}
          </section>
        );
      })()}

      <section
        aria-label="Unclaimed rewards"
        className="min-[900px]:hidden rounded-xl border border-amber-400/24 bg-amber-500/8 p-3"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-black uppercase tracking-[0.12em] text-amber-200">Unclaimed rewards</p>
            <p className="mt-1 text-sm font-bold text-white">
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

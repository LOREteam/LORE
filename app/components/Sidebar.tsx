"use client";

import React, { useCallback, useMemo } from "react";
import Image from "next/image";
import type { RewardScanVerificationState, TabId, UnclaimedWin } from "../lib/types";
import { formatLineaWeiAmountDisplay } from "../lib/tokenAmountMath";
import { useGlobalStats } from "../hooks/useGlobalStats";
import { searchingQuotes } from "../lib/loreTexts";
import { LoreText } from "./LoreText";
import { cn } from "../lib/cn";
import { UiButton } from "./ui/UiButton";
import { UiPanel } from "./ui/UiPanel";
import { uiTokens } from "./ui/tokens";
import { useDialogFocusTrap } from "../hooks/useDialogFocusTrap";
import { requestWalletLogin } from "../lib/walletLoginRequest";

interface HotTile {
  tileId: number;
  wins: number;
}

type RewardsWalletCta = "create" | "creating" | "login" | "ready" | "syncing";

interface SidebarProps {
  activeTab: TabId;
  currentEpoch?: bigint | null;
  isPageVisible?: boolean;
  onTabChange: (tab: TabId) => void;
  hotTiles?: HotTile[];
  unclaimedWins: UnclaimedWin[];
  rewardScanState: RewardScanVerificationState;
  rewardsWalletCta: RewardsWalletCta;
  isScanning: boolean;
  isDeepScanning: boolean;
  isClaiming: boolean;
  onClaim: (epochId: string) => void;
  onClaimAll: () => void;
  onCreateWallet: () => Promise<void>;
  walletSetupError: string | null;
  onScan: () => void;
  /** Mobile drawer state */
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

const TILE_STYLES = [
  "border-amber-500/30 bg-amber-500/10 text-amber-400",
  "border-violet-500/20 bg-violet-500/6 text-violet-400",
  "border-white/10 bg-white/2 text-gray-400",
] as const;
const HOT_TILE_PLACEHOLDERS: HotTile[] = Array.from({ length: 5 }, (_, index) => ({
  tileId: index + 1,
  wins: 0,
}));

export const Sidebar = React.memo(function Sidebar({
  activeTab,
  currentEpoch,
  isPageVisible = true,
  onTabChange,
  hotTiles,
  unclaimedWins,
  rewardScanState,
  rewardsWalletCta,
  isScanning,
  isClaiming,
  onClaim,
  onClaimAll,
  onCreateWallet,
  walletSetupError,
  onScan,
  mobileOpen = false,
  onMobileClose,
}: SidebarProps) {
  const { stats, loading: statsLoading, status: statsStatus } = useGlobalStats(currentEpoch, isPageVisible);
  const renderedHotTiles = useMemo(
    () => (hotTiles && hotTiles.length > 0 ? hotTiles : HOT_TILE_PLACEHOLDERS),
    [hotTiles],
  );
  const hotTilesReady = Boolean(hotTiles && hotTiles.length > 0);
  const claimAllLabel = isClaiming ? "Reward claim is already pending" : `Claim all ${unclaimedWins.length} rewards`;
  const rewardsWalletMessage = getSidebarRewardsWalletMessage(rewardsWalletCta);
  const canConfirmEmptyRewards = rewardScanState.status === "verified" && !rewardScanState.incomplete;
  const rewardStatus = getRewardScanStatus(rewardScanState, isScanning, unclaimedWins.length > 0);
  const retryLabel = isScanning ? "Reward scan is already running" : "Retry reward scan";

  const handleMobileTabChange = useCallback(
    (tab: TabId) => {
      onTabChange(tab);
      onMobileClose?.();
    },
    [onTabChange, onMobileClose],
  );

  const createTabHandler = useCallback(
    (tab: TabId) => () => handleMobileTabChange(tab),
    [handleMobileTabChange],
  );
  const goHub = createTabHandler("hub");
  const goAnalytics = createTabHandler("analytics");
  const goRebate = createTabHandler("rebate");
  const goRewards = createTabHandler("rewards");
  const goLeaderboards = createTabHandler("leaderboards");
  const goWhitepaper = createTabHandler("whitepaper");
  const goFaq = createTabHandler("faq");
  const dialogRef = useDialogFocusTrap<HTMLElement>(mobileOpen, onMobileClose);

  return (
    <>
      {/* Mobile backdrop */}
      {mobileOpen && (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          className="fixed inset-0 z-[270] bg-black/60 backdrop-blur-sm lg:hidden animate-fade-in"
          onClick={onMobileClose}
        />
      )}
      <aside
        ref={dialogRef}
        id="lore-sidebar"
        role={mobileOpen ? "dialog" : undefined}
        aria-modal={mobileOpen ? "true" : undefined}
        aria-labelledby={mobileOpen ? "lore-sidebar-title" : undefined}
        aria-label={mobileOpen ? undefined : "LORE navigation"}
        tabIndex={mobileOpen ? -1 : undefined}
        className={cn(
          "fixed inset-y-0 left-0 z-[280] h-screen w-[calc(14rem+1cm)] flex-col overflow-hidden border-r border-violet-500/15 bg-[#0a0a18]/95 backdrop-blur-md transition-transform duration-300 lg:relative lg:z-auto lg:translate-x-0 lg:flex animate-slide-in-left",
          mobileOpen ? "flex translate-x-0" : "hidden lg:flex -translate-x-full lg:translate-x-0",
        )}
      >
      <h2 id="lore-sidebar-title" className="sr-only">LORE navigation menu</h2>
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        <div className="absolute left-[-22%] top-[-10%] h-52 w-52 rounded-full bg-violet-600/10 blur-3xl" />
        <div className="absolute bottom-[-12%] right-[-18%] h-48 w-48 rounded-full bg-sky-500/8 blur-3xl" />
        <div className="absolute left-[58%] top-[36%] h-32 w-32 rounded-full bg-fuchsia-500/6 blur-3xl" />
      </div>

      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-2 px-4 pb-1 pt-2">
          <div className="relative group">
            <div className="h-10 w-10 animate-crystal" style={{ transformStyle: "preserve-3d" }}>
              <Image
                src="/icon.png"
                alt="LORE"
                width={48}
                height={48}
                className="h-full w-full object-contain drop-shadow-[0_0_9px_rgba(139,92,246,0.28)]"
              />
            </div>
            <div className="absolute inset-0 -z-10 rounded-full bg-violet-500/16 blur-lg" />
          </div>

          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <span className="text-[22px] font-black leading-tight tracking-[0.08em] animate-text-glow">
              <span className="text-white">L</span>
              <span className="text-violet-400">ORE</span>
            </span>
            <div className="mt-0.5 flex flex-col items-center">
              <div className="flex w-full items-center justify-center gap-1.5">
                <span className="h-px w-4 shrink-0 bg-linear-to-r from-violet-500/50 to-transparent" aria-hidden />
                <span
                  className="whitespace-nowrap text-gray-500 font-bold uppercase tracking-[0.16em]"
                  style={{ fontSize: 9 }}
                >
                  MINE THE
                </span>
                <span className="h-px w-4 shrink-0 bg-linear-to-l from-violet-500/50 to-transparent" aria-hidden />
              </div>
              <span className="text-gray-500 font-bold uppercase tracking-[0.16em]" style={{ fontSize: 9 }}>
                CHAIN
              </span>
            </div>
          </div>
          {mobileOpen && (
            <button
              type="button"
              onClick={onMobileClose}
              className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/12 text-slate-200 transition hover:bg-white/8 focus-visible:ring-2 focus-visible:ring-violet-400 lg:hidden"
              aria-label="Close sidebar menu"
              title="Close menu"
            >
              <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="m6 6 12 12M18 6 6 18" />
              </svg>
            </button>
          )}
        </div>

        <div className="mx-3.5 h-px bg-linear-to-r from-transparent via-white/8 to-transparent" />

        <nav aria-label="Main navigation" className="mt-1 space-y-0.5 px-3 pb-1.5 pt-1">
          <NavItem
            active={activeTab === "hub"}
            onClick={goHub}
            icon="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012-2v2M7 7h10"
            label="Mining Hub"
            delay="0.1s"
          />
          <NavItem
            active={activeTab === "analytics"}
            onClick={goAnalytics}
            icon="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
            label="Analytics"
            delay="0.15s"
          />
          <NavItem
            active={activeTab === "rebate"}
            onClick={goRebate}
            icon="M12 3.75c2.25 1.65 4.75 2.45 7.5 2.45v5.35c0 4.35-2.9 8-7.5 9.2-4.6-1.2-7.5-4.85-7.5-9.2V6.2c2.75 0 5.25-.8 7.5-2.45zM9.25 12.35l1.85 1.85 3.9-4.45"
            label="Safety Pool"
            delay="0.2s"
          />
          <NavItem
            active={activeTab === "rewards"}
            onClick={goRewards}
            icon="M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.563.563 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.562.562 0 00-.182-.557l-4.204-3.602a.563.563 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z"
            label="Rewards & XP"
            delay="0.22s"
          />
          <NavItem
            active={activeTab === "leaderboards"}
            onClick={goLeaderboards}
            icon="M16.5 18.75h-9m9 0a3 3 0 013 3h-15a3 3 0 013-3m9 0v-3.375c0-.621-.503-1.125-1.125-1.125h-.871M7.5 18.75v-3.375c0-.621.504-1.125 1.125-1.125h.872m5.007 0H9.497m5.007 0a7.454 7.454 0 01-.982-3.172M9.497 14.25a7.454 7.454 0 00.981-3.172M5.25 4.236c-.982.143-1.954.317-2.916.52A6.003 6.003 0 007.73 9.728M5.25 4.236V4.5c0 2.108.966 3.99 2.48 5.228M5.25 4.236V2.721C7.456 2.41 9.71 2.25 12 2.25c2.291 0 4.545.16 6.75.47v1.516M7.73 9.728a6.726 6.726 0 002.748 1.35m8.272-6.842V4.5c0 2.108-.966 3.99-2.48 5.228m2.48-5.492a46.32 46.32 0 012.916.52 6.003 6.003 0 01-5.395 4.972m0 0a6.726 6.726 0 01-2.749 1.35m0 0a6.772 6.772 0 01-3.044 0"
            label="Leaderboards"
            delay="0.25s"
          />
          <NavItem
            active={activeTab === "whitepaper"}
            onClick={goWhitepaper}
            icon="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"
            label="White Paper"
            delay="0.3s"
          />
          <NavItem
            active={activeTab === "faq"}
            onClick={goFaq}
            icon="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9 5.25h.008v.008H12v-.008z"
            label="FAQ"
            delay="0.35s"
          />
        </nav>

        <div className="secondary-info-zone no-scrollbar mx-4 mt-1 flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto animate-fade-in" style={{ animationDelay: "0.6s" }}>
          <div className="h-px shrink-0 bg-linear-to-r from-transparent via-white/6 to-transparent" />
          <p className="px-1 pt-0.5 text-slate-500 font-bold uppercase tracking-[0.14em]" style={{ fontSize: "10px" }}>
            Protocol Stats
          </p>

          <UiPanel
            tone="subtle"
            padding="sm"
            className="shrink-0 space-y-2 border-violet-500/10 bg-linear-to-br from-violet-500/6 to-cyan-500/4"
          >
            <StatRow
              icon="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
              label="Total Volume"
              value={stats ? `${stats.totalVolume} LINEA` : statsStatus === "error" ? "Unavailable" : undefined}
              loading={statsLoading && !stats}
            />
            <div className="h-px bg-white/4" />
            <StatRow
              icon="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
              label="Resolved Rounds"
              value={stats ? stats.resolvedEpochs.toLocaleString() : statsStatus === "error" ? "Unavailable" : undefined}
              loading={statsLoading && !stats}
              accent="violet"
            />
            {statsStatus === "stale" && (
              <p role="status" aria-live="polite" className="text-[10px] font-medium leading-snug text-amber-300">
                Showing last known protocol totals.
              </p>
            )}
          </UiPanel>

          <p className="px-1 pt-0.5 text-slate-500 font-bold uppercase tracking-[0.14em]" style={{ fontSize: "10px" }}>
            Hot Tiles
          </p>
          <UiPanel
            tone="subtle"
            padding="sm"
            className="shrink-0 border-violet-500/10 bg-linear-to-br from-violet-500/6 to-cyan-500/4"
          >
            <div className="flex min-w-0 gap-1">
              {renderedHotTiles.map((tile, index) => {
                const isPlaceholder = tile.wins <= 0;
                return (
                  <div
                    key={isPlaceholder ? `placeholder-${index}` : tile.tileId}
                    className={cn(
                      "flex aspect-square min-w-0 flex-1 flex-col items-center justify-center rounded border text-center font-bold leading-tight transition-all duration-500 ease-out",
                      isPlaceholder
                        ? "border-white/10 bg-white/2 text-gray-400"
                        : TILE_STYLES[Math.min(index, TILE_STYLES.length - 1)],
                    )}
                    style={{ fontSize: 11 }}
                  >
                    <span>#{tile.tileId}</span>
                    <span className="text-gray-400">&times;{tile.wins}</span>
                  </div>
                );
              })}
            </div>
            <p
              className="mt-2 text-center font-medium text-gray-500 transition-opacity duration-300"
              style={{ fontSize: "10px", opacity: hotTilesReady ? 1 : 0.75 }}
            >
              Most wins - last 40 rounds
            </p>
          </UiPanel>

          <div className="mt-0.5 h-px shrink-0 bg-linear-to-r from-transparent via-white/6 to-transparent" />
          <UiPanel
            tone="warning"
            padding="sm"
            className="shrink-0 border-amber-500/10 bg-linear-to-br from-amber-500/4 to-violet-500/4 p-0"
          >
            <div className="px-1 py-0.5">
              <div className="mb-2.5 flex items-center justify-between gap-1">
                <p className="flex items-center gap-1 text-[#455073] text-[10px] font-bold uppercase tracking-widest">
                  <span className="h-2.5 w-1 rounded-sm bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.28)]" />
                  Rewards
                </p>
                {rewardsWalletCta === "ready" && unclaimedWins.length > 1 && (
                  <UiButton
                    aria-label={claimAllLabel}
                    title={claimAllLabel}
                    onClick={onClaimAll}
                    loading={isClaiming}
                    variant="warning"
                    size="xs"
                    className="h-[22px] min-w-[108px] shrink-0 rounded-full border-0 bg-linear-to-r from-amber-500 to-orange-500 px-2.5 text-[9px] font-bold tracking-[0.01em] text-black shadow-none hover:from-amber-400 hover:to-orange-400 hover:shadow-none"
                  >
                    {isClaiming ? "Wait..." : `Claim all (${unclaimedWins.length})`}
                  </UiButton>
                )}
              </div>
              {rewardsWalletCta !== "ready" ? (
                <RewardWalletAccess walletCta={rewardsWalletCta} message={rewardsWalletMessage} error={walletSetupError} onCreateWallet={onCreateWallet} />
              ) : unclaimedWins.length > 0 ? (
                <>
                  <RewardScanStatus status={rewardStatus} onScan={onScan} retryLabel={retryLabel} isScanning={isScanning} />
                  <div className="-mx-1 flex flex-col gap-1 pb-0.5">
                    {unclaimedWins.map((win, idx) => (
                      <RewardClaimRow
                        key={win.epoch}
                        epoch={win.epoch}
                        amountWei={win.amountWei}
                        delay={idx * 0.05}
                        isClaiming={isClaiming}
                        onClaim={onClaim}
                      />
                    ))}
                  </div>
                </>
              ) : isScanning || rewardScanState.status === "loading" ? (
                <>
                  <div role="status" aria-live="polite" aria-busy="true" className="flex items-center justify-center gap-1.5 py-1">
                    <svg className="h-2.5 w-2.5 animate-spin text-violet-400" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                    <span className="text-[8px] font-bold uppercase tracking-widest text-gray-500">
                      <LoreText items={searchingQuotes} />
                    </span>
                  </div>
                  <RewardScanStatus status={rewardStatus} onScan={onScan} retryLabel={retryLabel} isScanning={isScanning} />
                </>
              ) : canConfirmEmptyRewards ? (
                <div data-testid="rewards-empty-state" className="flex items-center justify-center gap-1.5 py-1">
                  <svg className="h-3 w-3 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7v10l8 4" />
                  </svg>
                  <span className="text-[9px] font-bold italic tracking-widest text-gray-400">
                    No claimable rewards
                  </span>
                </div>
              ) : (
                <RewardScanStatus status={rewardStatus} onScan={onScan} retryLabel={retryLabel} isScanning={isScanning} />
              )}
            </div>
          </UiPanel>
          <div className="mb-1 flex shrink-0 justify-center gap-1 pt-0.5">
            <a
              href="/privacy"
              className="inline-flex min-h-11 items-center rounded-full px-3 py-2 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-600 transition-colors hover:text-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/70"
            >
              Privacy
            </a>
            <a
              href="/terms"
              className="inline-flex min-h-11 items-center rounded-full px-3 py-2 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-600 transition-colors hover:text-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/70"
            >
              Terms
            </a>
          </div>
        </div>
      </div>
    </aside>
    </>
  );
});

function getSidebarRewardsWalletMessage(walletCta: RewardsWalletCta): string | null {
  if (walletCta === "login") return "Log in to check rewards for your wallet.";
  if (walletCta === "create") return "Create your LORE wallet to check rewards.";
  if (walletCta === "creating") return "Creating your LORE wallet.";
  if (walletCta === "syncing") return "Your LORE wallet is still loading.";
  return null;
}

const RewardWalletAccess = React.memo(function RewardWalletAccess({
  walletCta,
  message,
  error,
  onCreateWallet,
}: {
  walletCta: RewardsWalletCta;
  message: string | null;
  error: string | null;
  onCreateWallet: () => Promise<void>;
}) {
  return (
    <div role="status" aria-live="polite" className="flex items-center justify-center gap-1.5 py-1 text-center">
      <span className="text-[9px] font-medium text-amber-200/90">{message}</span>
      {error && <span role="alert" className="text-[9px] font-medium text-red-300">{error}</span>}
      {walletCta === "login" ? (
        <UiButton aria-label="Log in to check rewards" title="Log in to check rewards" onClick={requestWalletLogin} variant="ghost" size="xs" className="h-6 shrink-0 px-2 text-[9px]">
          Log in
        </UiButton>
      ) : walletCta === "create" ? (
        <UiButton aria-label="Create LORE wallet to check rewards" title="Create LORE wallet to check rewards" onClick={() => void onCreateWallet()} variant="ghost" size="xs" className="h-6 shrink-0 px-2 text-[9px]">
          Create wallet
        </UiButton>
      ) : null}
    </div>
  );
});
function getRewardScanStatus(
  rewardScanState: RewardScanVerificationState,
  isScanning: boolean,
  hasVisibleWins: boolean,
) {
  const lastVerified = rewardScanState.lastVerifiedAt
    ? ` Last verified ${new Date(rewardScanState.lastVerifiedAt).toLocaleString()}.`
    : "";
  if (rewardScanState.incomplete) {
    return `Reward scan was incomplete. Results may be partial.${lastVerified}`;
  }
  if (rewardScanState.status === "error") {
    return `Reward scan failed.${lastVerified}`;
  }
  if (rewardScanState.status === "stale") {
    return `${hasVisibleWins ? "Showing last verified rewards." : "Rewards need verification."}${lastVerified}`;
  }
  if (rewardScanState.status === "idle") {
    return "Rewards have not been checked yet.";
  }
  if (rewardScanState.status === "loading" || isScanning) {
    return "Checking reward history.";
  }
  if (rewardScanState.status === "refreshing") {
    return `Refreshing reward verification.${lastVerified}`;
  }
  if (rewardScanState.status === "verified" && hasVisibleWins) {
    return `Rewards verified.${lastVerified}`;
  }
  return null;
}

const RewardScanStatus = React.memo(function RewardScanStatus({
  status,
  onScan,
  retryLabel,
  isScanning,
}: {
  status: string | null;
  onScan: () => void;
  retryLabel: string;
  isScanning: boolean;
}) {
  if (!status) return null;
  return (
    <div role="status" aria-live="polite" className="flex items-center justify-center gap-1.5 py-1 text-center">
      <span className="text-[9px] font-medium text-amber-200/90">{status}</span>
      <UiButton
        aria-label={retryLabel}
        title={retryLabel}
        onClick={onScan}
        disabled={isScanning}
        variant="ghost"
        size="xs"
        className="h-6 shrink-0 px-2 text-[9px]"
      >
        {isScanning ? "Scanning" : "Retry"}
      </UiButton>
    </div>
  );
});
const RewardClaimRow = React.memo(function RewardClaimRow({
  epoch,
  amountWei,
  delay,
  isClaiming,
  onClaim,
}: {
  epoch: string;
  amountWei: string;
  delay: number;
  isClaiming: boolean;
  onClaim: (epochId: string) => void;
}) {
  const handleClaim = useCallback(() => {
    onClaim(epoch);
  }, [epoch, onClaim]);
  const claimLabel = isClaiming ? "Reward claim is already pending" : `Claim reward for epoch ${epoch}`;

  return (
    <div
      className="group flex items-center gap-1.5 rounded-md border border-amber-500/35 bg-amber-500/8 px-2.5 py-1.5 transition-colors hover:bg-amber-500/12 animate-slide-up"
      style={{ animationDelay: `${delay}s` }}
    >
      <div className="min-w-0 flex-1 pr-1">
        <span className="lore-nums block text-[8px] font-bold uppercase leading-none tracking-wide text-amber-500/70">
          #{epoch}
        </span>
        <span className="lore-nums mt-0.5 block truncate text-[9px] font-black leading-none tabular-nums text-emerald-400">
          {formatLineaWeiAmountDisplay(amountWei, 1)} LINEA
        </span>
      </div>
      <UiButton
        aria-label={claimLabel}
        title={claimLabel}
        onClick={handleClaim}
        disabled={isClaiming}
        variant="warning"
        size="xs"
        className="h-[22px] w-[104px] shrink-0 rounded-full border-0 bg-linear-to-r from-amber-500 to-orange-500 px-2.5 text-[9px] font-bold tracking-[0.01em] text-black shadow-none hover:from-amber-400 hover:to-orange-400 hover:shadow-none"
      >
        {isClaiming ? "..." : "Claim"}
      </UiButton>
    </div>
  );
});

const StatRow = React.memo(function StatRow({
  icon,
  label,
  value,
  loading,
  accent = "violet",
}: {
  icon: string;
  label: string;
  value?: string;
  loading?: boolean;
  accent?: "violet" | "orange";
}) {
  const accentColor = accent === "orange" ? "text-orange-400" : "text-violet-400";
  const glowColor = accent === "orange" ? "text-orange-400/60" : "text-violet-400/60";

  return (
    <div className="flex items-center gap-2">
      <div className={`shrink-0 ${glowColor}`}>
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d={icon} />
        </svg>
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-gray-500 font-semibold uppercase leading-none tracking-wider" style={{ fontSize: 9 }}>
          {label}
        </p>
        {loading ? (
          <div className="mt-1 h-3 w-20 animate-pulse rounded bg-white/10" />
        ) : (
          <p className={`lore-nums mt-0.5 truncate font-bold leading-tight ${accentColor}`} style={{ fontSize: 12 }}>
            {value ?? "—"}
          </p>
        )}
      </div>
    </div>
  );
});

const NavItem = React.memo(function NavItem({
  active,
  onClick,
  icon,
  label,
  delay,
}: {
  active: boolean;
  onClick: () => void;
  icon: string;
  label: string;
  delay: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group flex w-full items-center gap-3 px-3 py-1.5 font-semibold transition-all duration-200 animate-slide-up",
        uiTokens.radius.sm,
        uiTokens.focusRing,
        active
          ? "bg-violet-500/15 text-violet-400 shadow-sm shadow-violet-500/10"
          : "text-gray-500 hover:bg-white/4 hover:text-gray-300",
      )}
      style={{ animationDelay: delay, fontSize: 14 }}
    >
      <svg
        className={`h-[20px] w-[20px] shrink-0 transition-transform duration-200 ${active ? "" : "group-hover:scale-110"}`}
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={1.8}
      >
        <path strokeLinecap="round" strokeLinejoin="round" d={icon} />
      </svg>
      {label}
      {active && <div className="ml-auto h-1.5 w-1.5 rounded-full bg-violet-400 animate-synced-pulse" />}
    </button>
  );
});

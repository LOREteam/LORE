"use client";

import React, { useCallback, useContext, useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { m } from "motion/react";
import type { RewardScanVerificationState, TabId, UnclaimedWin } from "../lib/types";
import { formatCompactNumberString } from "../lib/compactNumber";
import { formatLineaWeiAmountDisplay, parseNonNegativeLineaWei } from "../lib/tokenAmountMath";
import { useGlobalStats } from "../hooks/useGlobalStats";
import { searchingQuotes } from "../lib/loreTexts";
import { LoreText } from "./LoreText";
import { cn } from "../lib/cn";
import { UiButton } from "./ui/UiButton";
import { uiTokens } from "./ui/tokens";
import { useDialogFocusTrap } from "../hooks/useDialogFocusTrap";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { requestWalletLogin } from "../lib/walletLoginRequest";
import { UI_ASSETS } from "../../config/uiAssets";
import { useSound } from "../hooks/useSound";
import { KaelLivingCrest } from "./KaelLivingCrest";
import { RasterIcon, RasterLayer } from "./ui/RasterAsset";
import { prefetchTabPanel } from "./PageTabPanels";
import { SidebarLatticePulse } from "./SidebarLatticePulse";

const SIDEBAR_LEGAL_LINK_CLASS =
  "lore-stone-text inline-flex min-h-11 lg:min-h-7 items-center rounded px-2 text-xs font-semibold text-[#e6dac6] transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80";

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
  selectedTiles?: readonly number[];
  onSelectTile?: (tileId: number) => void;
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
  vaultBalanceWei?: bigint;
  standingClaimableWei?: bigint;
  isVaultBusy?: boolean;
  onClaimAndWithdrawVault?: () => Promise<boolean | void> | void;
  /** Mobile drawer state */
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

function SidebarLegalRoutePrefetcher() {
  const router = useRouter();

  useEffect(() => {
    const warmLegalRoutes = () => {
      router.prefetch("/privacy");
      router.prefetch("/terms");
    };
    if (typeof window !== "undefined" && "requestIdleCallback" in window) {
      const idleId = window.requestIdleCallback(warmLegalRoutes, { timeout: 1500 });
      return () => window.cancelIdleCallback(idleId);
    }
    const timer = globalThis.setTimeout(warmLegalRoutes, 250);
    return () => globalThis.clearTimeout(timer);
  }, [router]);

  return null;
}

export const Sidebar = React.memo(function Sidebar({
  activeTab,
  currentEpoch,
  isPageVisible = true,
  onTabChange,
  hotTiles,
  selectedTiles,
  onSelectTile,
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
  vaultBalanceWei = 0n,
  standingClaimableWei = 0n,
  isVaultBusy = false,
  onClaimAndWithdrawVault,
  mobileOpen = false,
  onMobileClose,
}: SidebarProps) {
  const hasAppRouter = useContext(AppRouterContext) !== null;
  const { stats, loading: statsLoading, status: statsStatus } = useGlobalStats(currentEpoch, isPageVisible);
  const { reducedMotion } = useReducedMotion();
  const { playWaxTap } = useSound();
  const [redSealPop, setRedSealPop] = React.useState(0);
  const [goldSealPop, setGoldSealPop] = React.useState(0);
  const activeHotTiles = useMemo(
    () => (hotTiles ?? []).filter((tile) => tile.wins > 0).slice(0, 5),
    [hotTiles],
  );
  const hotTilesReady = activeHotTiles.length > 0;
  const selectedTileSet = useMemo(() => new Set(selectedTiles ?? []), [selectedTiles]);

  const totalVolumeFormatted = useMemo(
    () => (stats ? formatCompactNumberString(stats.totalVolume) : null),
    [stats],
  );
  const resolvedEpochsFormatted = useMemo(
    () => (stats ? formatCompactNumberString(stats.resolvedEpochs.toLocaleString("en-US")) : null),
    [stats],
  );
  const onChainHasResolvedHistory =
    (typeof currentEpoch === "bigint" && currentEpoch > 1n) || activeHotTiles.length > 0;
  const isFreshDbStatsSyncing = Boolean(
    stats && stats.resolvedEpochs === 0 && onChainHasResolvedHistory,
  );
  const [mobileLedgerExpanded, setMobileLedgerExpanded] = React.useState(false);

  const claimableCount = rewardsWalletCta === "ready" ? unclaimedWins.length : 0;
  const totalClaimableWei = useMemo(
    () =>
      rewardsWalletCta === "ready"
        ? unclaimedWins.reduce((sum, win) => sum + parseNonNegativeLineaWei(win.amountWei), 0n)
        : 0n,
    [rewardsWalletCta, unclaimedWins],
  );
  const totalClaimableFormatted = useMemo(
    () => formatCompactNumberString(formatLineaWeiAmountDisplay(totalClaimableWei, 2)),
    [totalClaimableWei],
  );
  const hasClaimableRewards = claimableCount > 0;
  const effectiveVaultWei = rewardsWalletCta === "ready" ? vaultBalanceWei : 0n;
  const effectiveStandingWei = rewardsWalletCta === "ready" ? standingClaimableWei : 0n;
  const totalVaultAndStandingWei = effectiveVaultWei + effectiveStandingWei;
  const hasVaultOrStandingFunds = totalVaultAndStandingWei > 0n;
  const totalVaultFormatted = useMemo(
    () => formatCompactNumberString(formatLineaWeiAmountDisplay(totalVaultAndStandingWei, 2)),
    [totalVaultAndStandingWei],
  );

  const claimAllLabel = isClaiming ? "Reward claim is already pending" : `Claim all ${unclaimedWins.length} rewards`;
  const claimAllTitle =
    !isClaiming && totalClaimableFormatted.isCompact
      ? `${claimAllLabel} (${totalClaimableFormatted.full} LINEA)`
      : claimAllLabel;
  const rewardsWalletMessage = getSidebarRewardsWalletMessage(rewardsWalletCta);
  const canConfirmEmptyRewards = rewardScanState.status === "verified" && !rewardScanState.incomplete;
  const rewardStatus = getRewardScanStatus(rewardScanState, isScanning, unclaimedWins.length > 0);
  const showRewardRetry = !(rewardScanState.status === "verified" && !rewardScanState.incomplete && !isScanning);
  const retryLabel = isScanning ? "Reward scan is already running" : "Retry reward scan";

  const handleHotTileClick = useCallback(
    (tileId: number) => {
      if (activeTab !== "hub") {
        onTabChange("hub");
      }
      onSelectTile?.(tileId);
      onMobileClose?.();
    },
    [activeTab, onMobileClose, onSelectTile, onTabChange],
  );

  const handleMobileTabChange = useCallback(
    (tab: TabId) => {
      onTabChange(tab);
      onMobileClose?.();
    },
    [onTabChange, onMobileClose],
  );

  const { goHub, goAnalytics, goRewards, goLeaderboards, goWhitepaper, goFaq } = useMemo(
    () => ({
      goHub: () => handleMobileTabChange("hub"),
      goAnalytics: () => handleMobileTabChange("analytics"),
      goRewards: () => handleMobileTabChange("rewards"),
      goLeaderboards: () => handleMobileTabChange("leaderboards"),
      goWhitepaper: () => handleMobileTabChange("whitepaper"),
      goFaq: () => handleMobileTabChange("faq"),
    }),
    [handleMobileTabChange],
  );
  const dialogRef = useDialogFocusTrap<HTMLElement>(mobileOpen, onMobileClose);

  return (
    <>
      {hasAppRouter && <SidebarLegalRoutePrefetcher />}

      {/* Mobile backdrop (zero full-viewport GPU blur) */}
      {mobileOpen && (
        <div
          tabIndex={-1}
          aria-hidden="true"
          className="fixed inset-0 z-[270] bg-black/74 lg:hidden animate-fade-in"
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
          "fixed inset-y-0 left-0 z-[280] h-dvh w-[19.75rem] lg:w-[20.25rem] xl:w-[21.25rem] shrink-0 flex-col overflow-y-auto overflow-x-hidden no-scrollbar bg-[#17100a] transition-transform duration-200 lg:relative lg:z-[30] lg:translate-x-0 lg:flex lg:bg-transparent lg:px-2 lg:py-1 animate-slide-in-left lg:animate-none",
          mobileOpen ? "flex translate-x-0" : "hidden lg:flex -translate-x-full lg:translate-x-0",
        )}
      >
        <span id="lore-sidebar-title" className="sr-only">
          LORE navigation menu
        </span>

        <div className="relative flex min-h-0 flex-1 flex-col">
          {/* Wide carved dark-grey stone & recessed dark-walnut shield frame docked seamlessly beneath Kael's LORE crest */}
          <div className="pointer-events-none absolute inset-x-0 lg:-inset-x-1.5 top-[3.75rem] bottom-7 z-0 overflow-visible">
            <RasterLayer
              src={UI_ASSETS.sidebar.panelBg}
              fit="fill"
            />
          </div>

          {/* KAEL & LORE Hero Crest — living interactive crest crowning the carved stone sidebar frame */}
          <div className="relative z-20 flex items-center justify-center px-3 pt-0.5 pb-1">
            <KaelLivingCrest reducedMotion={reducedMotion} isPageVisible={isPageVisible} />

            {mobileOpen && (
              <button
                type="button"
                onClick={onMobileClose}
                className="absolute right-2.5 top-2.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#454a54]/55 bg-[#1b1d21] text-[#f3ece1] transition-colors hover:bg-[#23262c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 lg:hidden"
                aria-label="Close sidebar menu"
                title="Close menu"
              >
                <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="m6 6 12 12M18 6 6 18" />
                </svg>
              </button>
            )}
          </div>

          {/* Carved Dark-Stone Navigation Plaques seated cleanly inside the recessed wood layer */}
          <nav aria-label="Main navigation" className="relative z-20 mt-0.5 space-y-1 px-5 xl:px-6 pb-1">
            <NavItem
              active={activeTab === "hub"}
              onClick={goHub}
              icon="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zm0 9l8-4.5M12 12v9M12 12L4 7.5"
              label="Mining Hub"
              reducedMotion={reducedMotion}
            />
            <NavItem
              active={activeTab === "analytics"}
              onClick={goAnalytics}
              onPrefetch={() => prefetchTabPanel("analytics")}
              icon="M4 19h16M7 16v-5m5 5V7m5 9v-8"
              label="Analytics"
              reducedMotion={reducedMotion}
            />
            <NavItem
              active={activeTab === "rewards"}
              onClick={goRewards}
              onPrefetch={() => prefetchTabPanel("rewards")}
              icon="M12 3l2.4 5.2 5.6.7-4.1 3.9 1 5.6L12 15.7 7.1 18.4l1-5.6L4 8.9l5.6-.7L12 3z"
              label="Rewards & XP"
              reducedMotion={reducedMotion}
            />
            <NavItem
              active={activeTab === "leaderboards"}
              onClick={goLeaderboards}
              onPrefetch={() => prefetchTabPanel("leaderboards")}
              icon="M8 21h8m-4-4v4m-5-14H4v3a3 3 0 003 3m10-6h3v3a3 3 0 01-3 3M7 4h10v6a5 5 0 01-10 0V4z"
              label="Leaderboards"
              reducedMotion={reducedMotion}
            />
            <NavItem
              active={activeTab === "whitepaper"}
              onClick={goWhitepaper}
              onPrefetch={() => prefetchTabPanel("whitepaper")}
              icon="M4 6a2 2 0 012-2h5a3 3 0 013 3v12a2 2 0 00-2-2H6a2 2 0 01-2-2V6zm16 0a2 2 0 00-2-2h-5a3 3 0 00-3 3v12a2 2 0 012-2h6a2 2 0 002-2V6z"
              label="White Paper"
              reducedMotion={reducedMotion}
            />
            <NavItem
              active={activeTab === "faq"}
              onClick={goFaq}
              onPrefetch={() => prefetchTabPanel("faq")}
              icon="M9.75 9.25a2.5 2.5 0 014.5 1.5c0 1.5-2.25 1.8-2.25 3.25m0 3h.01M12 21a9 9 0 100-18 9 9 0 000 18z"
              label="FAQ"
              reducedMotion={reducedMotion}
            />
          </nav>

          {/* Calm live telemetry plaque bridging the carved wood bay between FAQ and the parchment ledger */}
          <SidebarLatticePulse
            currentEpoch={currentEpoch}
            walletAddress={rewardScanState.walletAddress}
            isPageVisible={isPageVisible}
            selectedTiles={selectedTiles}
            onSelectTile={handleHotTileClick}
            onOpenRewards={goRewards}
            onOpenLeaderboards={goLeaderboards}
          />

          {/* 3D Tabletop Parchment Letters Collage — seated inside the recessed wood board, stationary outer hitboxes + spring hover */}
          <div className="relative z-20 mt-auto flex shrink-0 flex-col justify-end overflow-visible px-4 xl:px-4.5 pt-2 pb-4">
            <div className="mb-2 flex lg:hidden">
              <button
                type="button"
                aria-expanded={mobileLedgerExpanded}
                onClick={() => setMobileLedgerExpanded((prev) => !prev)}
                className="inline-flex min-h-11 w-full items-center justify-between rounded-xl border border-[#7c6143]/55 bg-[#19161e]/92 px-3 py-2 text-xs font-semibold text-[#efe5d5] transition-colors hover:border-amber-300/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              >
                <span>Protocol Stats &amp; Hot Tiles</span>
                <span className="text-[11px] font-bold text-amber-200">
                  {mobileLedgerExpanded ? "Hide" : "Show"}
                </span>
              </button>
            </div>
            <div className="relative flex flex-col">
              <div
                className={cn(
                  "grid grid-cols-[1.02fr_0.98fr] items-start gap-1.5",
                  !mobileLedgerExpanded && "max-lg:hidden",
                )}
              >
                {/* Letter 1: Tall Protocol stats */}
                <div className="sidebar-note-hit relative z-10 min-w-0 hover:z-40">
                  <m.div
                    initial={false}
                    animate={reducedMotion ? undefined : { rotate: -2.2 }}
                    whileHover={reducedMotion ? undefined : { rotate: 0, y: -3, scale: 1.03 }}
                    transition={{ type: "spring", stiffness: 360, damping: 24 }}
                    className={cn(
                      "ui-parchment-surface relative min-h-[10.1rem] px-3 pt-4 pb-8",
                      reducedMotion && "[transform:rotate(-2.2deg)]",
                    )}
                  >
                    <RasterLayer
                      src={UI_ASSETS.sidebar.noteClean}
                      fallbackSrc={UI_ASSETS.sidebar.parchmentNote}
                      fit="fill"
                    />
                    <div className="pointer-events-none absolute -top-2.5 left-1/2 z-30 -translate-x-1/2">
                      <RasterIcon src={UI_ASSETS.sidebar.pinAmethyst} alt="" className="h-6 w-5 object-contain" />
                    </div>
                    <m.button
                      type="button"
                      tabIndex={-1}
                      aria-label="Press crimson wax seal"
                      onClick={() => {
                        playWaxTap();
                        if (!reducedMotion) setRedSealPop((n) => n + 1);
                      }}
                      whileTap={reducedMotion ? undefined : { scale: 0.84, rotate: -6 }}
                      whileHover={reducedMotion ? undefined : { scale: 1.07 }}
                      transition={{ type: "spring", stiffness: 480, damping: 18 }}
                      className="absolute -bottom-3 -right-1.5 z-30 cursor-pointer border-0 bg-transparent p-0 focus:outline-none"
                    >
                      {redSealPop > 0 && !reducedMotion && (
                        <span
                          key={redSealPop}
                          aria-hidden="true"
                          className="lore-wax-ring pointer-events-none absolute inset-1 rounded-full border-2 border-red-400/75"
                        />
                      )}
                      <RasterIcon src={UI_ASSETS.sidebar.waxSealRed} alt="" className="h-10 w-9 object-contain pointer-events-none" />
                    </m.button>
                    <div className="relative z-10 min-w-0 lore-parchment-text">
                      <p className="lore-display text-[12px] font-bold leading-tight text-[#1e1610]">
                        Protocol stats
                      </p>
                      <div className="mt-1.5 space-y-1.5">
                        <StatRow
                          label="Total volume"
                          value={
                            isFreshDbStatsSyncing
                              ? "Syncing"
                              : totalVolumeFormatted
                                ? `${totalVolumeFormatted.compact} LINEA`
                                : statsStatus === "error"
                                  ? "Unavailable"
                                  : undefined
                          }
                          title={
                            isFreshDbStatsSyncing
                              ? "Historical indexer is syncing with on-chain rounds"
                              : totalVolumeFormatted
                                ? `${totalVolumeFormatted.full} LINEA`
                                : undefined
                          }
                          loading={statsLoading && !stats}
                        />
                        <StatRow
                          label="Resolved"
                          value={
                            isFreshDbStatsSyncing
                              ? "Syncing"
                              : resolvedEpochsFormatted
                                ? resolvedEpochsFormatted.compact
                                : statsStatus === "error"
                                  ? "Unavailable"
                                  : undefined
                          }
                          title={
                            isFreshDbStatsSyncing
                              ? "Historical indexer is syncing with on-chain rounds"
                              : resolvedEpochsFormatted
                                ? `${resolvedEpochsFormatted.full} rounds`
                                : undefined
                          }
                          loading={statsLoading && !stats}
                        />
                        {statsStatus === "stale" && (
                          <p role="status" aria-live="polite" className="text-[11px] font-semibold leading-tight text-[#5c3214]">
                            Last known totals
                          </p>
                        )}
                      </div>
                    </div>
                  </m.div>
                </div>

                {/* Letter 2: Clear Hot Tiles ledger */}
                <div
                  className="sidebar-note-hit relative z-20 mt-0.5 min-w-0 hover:z-40"
                  title="Top 5 winning tiles over the last 40 rounds — click a tile to select it on the grid"
                >
                  <m.div
                    initial={false}
                    animate={reducedMotion ? undefined : { rotate: 2 }}
                    whileHover={reducedMotion ? undefined : { rotate: 0, y: -3, scale: 1.03 }}
                    transition={{ type: "spring", stiffness: 360, damping: 24 }}
                    className={cn(
                      "ui-parchment-surface relative min-h-[10.1rem] px-2.5 pt-3.5 pb-2.5",
                      reducedMotion && "[transform:rotate(2deg)]",
                    )}
                  >
                    <RasterLayer
                      src={UI_ASSETS.sidebar.noteClean}
                      fallbackSrc={UI_ASSETS.sidebar.parchmentNote}
                      fit="fill"
                    />
                    <div className="pointer-events-none absolute -top-2.5 left-1/2 z-30 -translate-x-1/2">
                      <RasterIcon src={UI_ASSETS.sidebar.pinAmethyst} alt="" className="h-6 w-5 object-contain" />
                    </div>
                    <div className="relative z-10 min-w-0 lore-parchment-text">
                      <p className="lore-display text-center text-[12px] font-bold leading-tight text-[#1e1610]">
                        Hot Tiles
                      </p>
                      <p className="mt-0.5 text-center text-[11px] font-semibold leading-tight text-[#5a432f]">
                        Most wins - last 40 rounds
                      </p>
                      <div className="mt-1.5 flex flex-col gap-0.5">
                        {hotTilesReady ? (
                          activeHotTiles.map((tile, index) => {
                            const isSelected = selectedTileSet.has(tile.tileId);
                            const rowContent = (
                              <>
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <div className="relative flex h-[1.2rem] w-[1.2rem] shrink-0 items-center justify-center">
                                    <RasterLayer src={UI_ASSETS.sidebar.hotCoin} fit="contain" />
                                    <span className="lore-stone-text relative z-10 text-[11px] font-bold leading-none text-[#f6efe2]">
                                      {index + 1}
                                    </span>
                                  </div>
                                  <span className="whitespace-nowrap text-[12px] font-bold leading-none text-[#1e1610]">
                                    #{tile.tileId}
                                  </span>
                                </div>
                                <span className="shrink-0 whitespace-nowrap text-[11px] font-bold leading-none text-[#5c3214]">
                                  {tile.wins} {tile.wins === 1 ? "win" : "wins"}
                                </span>
                              </>
                            );
                            return onSelectTile ? (
                              <button
                                key={tile.tileId}
                                type="button"
                                aria-pressed={isSelected}
                                title={`Select tile #${tile.tileId} (${tile.wins} ${tile.wins === 1 ? "win" : "wins"})`}
                                onClick={() => handleHotTileClick(tile.tileId)}
                                className={cn(
                                  "lore-nums flex min-h-11 lg:min-h-6.5 w-full items-center justify-between gap-1 rounded px-1.5 py-0.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700/75",
                                  isSelected
                                    ? "bg-[#1e1610]/20 ring-1 ring-[#5c3214]/45"
                                    : "bg-[#1e1610]/[0.06] hover:bg-[#1e1610]/14",
                                )}
                              >
                                {rowContent}
                              </button>
                            ) : (
                              <div
                                key={tile.tileId}
                                className="lore-nums flex items-center justify-between gap-1 rounded bg-[#1e1610]/[0.06] px-1.5 py-0.5"
                              >
                                {rowContent}
                              </div>
                            );
                          })
                        ) : (
                          Array.from({ length: 5 }, (_, index) => (
                            <div
                              key={`hot-skeleton-${index}`}
                              data-testid={index === 0 ? "hot-tiles-skeleton" : undefined}
                              aria-hidden="true"
                              className="flex h-[1.35rem] items-center justify-between gap-2 rounded bg-[#1e1610]/[0.06] px-1.5"
                            >
                              <span className="h-2.5 w-9 animate-pulse rounded bg-[#1e1610]/16" />
                              <span className="h-2.5 w-10 animate-pulse rounded bg-[#1e1610]/14" />
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </m.div>
                </div>
              </div>

              {/* Letter 3: Interactive Rewards envelope — pinned with purple hexagonal amethyst crystal pin */}
              <div className={cn("sidebar-note-hit relative z-30 ml-auto mr-2 w-[12.6rem] hover:z-40", mobileLedgerExpanded ? "-mt-2" : "lg:-mt-2")}>
                <m.div
                  initial={false}
                  animate={reducedMotion ? undefined : { rotate: 1.4 }}
                  whileHover={reducedMotion ? undefined : { rotate: 0, y: -3, scale: 1.03 }}
                  transition={{ type: "spring", stiffness: 360, damping: 24 }}
                  className={cn(
                    "ui-parchment-surface relative min-h-[5.5rem] px-3 pt-3.5 pb-3",
                    reducedMotion && "[transform:rotate(1.4deg)]",
                  )}
                >
                  <RasterLayer
                    src={UI_ASSETS.sidebar.noteClean}
                    fallbackSrc={UI_ASSETS.sidebar.parchmentNote}
                    fit="fill"
                  />
                  <div className="pointer-events-none absolute -top-2.5 left-1/2 z-30 -translate-x-1/2">
                    <RasterIcon src={UI_ASSETS.sidebar.pinAmethyst} alt="" className="h-6 w-5 object-contain" />
                  </div>
                  <m.button
                    type="button"
                    tabIndex={-1}
                    aria-label="Press antique gold wax seal"
                    onClick={() => {
                      playWaxTap();
                      if (!reducedMotion) setGoldSealPop((n) => n + 1);
                    }}
                    whileTap={reducedMotion ? undefined : { scale: 0.84, rotate: 6 }}
                    whileHover={reducedMotion ? undefined : { scale: 1.07 }}
                    transition={{ type: "spring", stiffness: 480, damping: 18 }}
                    className="absolute -bottom-3 -right-1.5 z-30 cursor-pointer border-0 bg-transparent p-0 focus:outline-none"
                  >
                    {goldSealPop > 0 && !reducedMotion && (
                      <span
                        key={goldSealPop}
                        aria-hidden="true"
                        className="lore-wax-ring pointer-events-none absolute inset-1 rounded-full border-2 border-amber-300/80"
                      />
                    )}
                    <RasterIcon src={UI_ASSETS.sidebar.waxSealGold} alt="" className="h-10 w-9 object-contain pointer-events-none" />
                  </m.button>
                  <div className="relative z-10 min-w-0 space-y-1.5 pr-5 lore-parchment-text">
                    <div className="flex items-baseline justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={goRewards}
                        className="lore-display inline-flex min-h-11 lg:min-h-0 items-center text-left text-[12px] font-bold leading-tight text-[#1e1610] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600/70 rounded"
                        title="Open Rewards & XP"
                      >
                        Rewards &rarr;
                      </button>
                      {rewardsWalletCta === "ready" && (
                        <span className="lore-nums shrink-0 text-[11px] font-bold text-[#4b392a]">
                          {claimableCount} {claimableCount === 1 ? "rd" : "rds"}
                        </span>
                      )}
                    </div>

                    {rewardsWalletCta !== "ready" ? (
                      <RewardWalletAccess
                        walletCta={rewardsWalletCta}
                        message={rewardsWalletMessage}
                        error={walletSetupError}
                        onCreateWallet={onCreateWallet}
                      />
                    ) : hasClaimableRewards ? (
                      <>
                        <button
                          type="button"
                          aria-label={claimAllLabel}
                          title={claimAllTitle}
                          onClick={onClaimAll}
                          disabled={isClaiming}
                          className={cn(
                            "lore-pressable group relative flex min-h-11 lg:min-h-0 w-full min-w-0 flex-col items-center justify-center overflow-hidden rounded-lg border bg-transparent px-2.5 py-1.5 text-center transition-[opacity,transform] hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-65",
                            isClaiming
                              ? "border-[#454a54]/45"
                              : "border-amber-300/55 shadow-[0_0_12px_rgba(245,158,11,0.28)]",
                            uiTokens.focusRing,
                          )}
                        >
                          <RasterLayer
                            src={isClaiming ? UI_ASSETS.betPanel.btnStone : UI_ASSETS.betPanel.btnStoneGold}
                            fallbackSrc={UI_ASSETS.betPanel.btnStone}
                            fit="fill"
                          />
                          <span className="lore-display lore-stone-text relative z-10 max-w-full truncate text-[12px] font-bold leading-tight tracking-[0.03em]">
                            {isClaiming ? "Claiming..." : `Claim: ${totalClaimableFormatted.compact}`}
                          </span>
                          <span className="relative z-10 max-w-full truncate text-[11px] font-semibold text-emerald-100/95">
                            {isClaiming
                              ? "Confirming..."
                              : `${claimableCount} winning ${claimableCount === 1 ? "round" : "rounds"}`}
                          </span>
                        </button>

                        <RewardScanStatus
                          status={rewardStatus}
                          onScan={onScan}
                          retryLabel={retryLabel}
                          isScanning={isScanning}
                          showRetry={showRewardRetry}
                        />

                        <div className="no-scrollbar flex max-h-24 flex-col gap-1 overflow-y-auto pt-0.5">
                          {unclaimedWins.map((win, idx) => (
                            <RewardClaimRow
                              key={win.epoch}
                              epoch={win.epoch}
                              amountWei={win.amountWei}
                              delay={idx * 0.04}
                              isClaiming={isClaiming}
                              onClaim={onClaim}
                            />
                          ))}
                        </div>
                      </>
                    ) : isScanning || rewardScanState.status === "loading" ? (
                      <>
                        <div role="status" aria-live="polite" aria-busy="true" className="flex items-center gap-1.5 py-0.5">
                          <svg className="h-3.5 w-3.5 shrink-0 animate-spin text-[#4b392a]" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                          </svg>
                          <span className="text-[11px] font-semibold leading-tight text-[#1e1610]">
                            <LoreText items={searchingQuotes} />
                          </span>
                        </div>
                        <RewardScanStatus
                          status={rewardStatus}
                          onScan={onScan}
                          retryLabel={retryLabel}
                          isScanning={isScanning}
                        />
                      </>
                    ) : canConfirmEmptyRewards && !hasVaultOrStandingFunds ? (
                      <div data-testid="rewards-empty-state" className="py-0.5">
                        <span className="text-[11px] font-semibold leading-tight text-[#1e1610]">
                          No claimable rewards
                        </span>
                      </div>
                    ) : !hasVaultOrStandingFunds ? (
                      <RewardScanStatus
                        status={rewardStatus}
                        onScan={onScan}
                        retryLabel={retryLabel}
                        isScanning={isScanning}
                        showRetry={showRewardRetry}
                      />
                    ) : null}

                    {rewardsWalletCta === "ready" && hasVaultOrStandingFunds && (
                      <div
                        data-testid="sidebar-vault-rewards"
                        className="mt-1 space-y-1 border-t border-[#4b392a]/25 pt-1.5"
                      >
                        <div className="flex items-baseline justify-between gap-1 text-[11px] font-semibold text-[#2d2117]">
                          <span>Vault{effectiveStandingWei > 0n ? " + Batch" : ""}</span>
                          <span className="lore-nums font-bold text-[#1e1610]" title={`${totalVaultFormatted.full} LINEA`}>
                            {totalVaultFormatted.compact} LINEA
                          </span>
                        </div>
                        {onClaimAndWithdrawVault && (
                          <button
                            type="button"
                            onClick={() => void onClaimAndWithdrawVault()}
                            disabled={isVaultBusy || isClaiming}
                            className={cn(
                              "lore-pressable relative flex min-h-11 lg:min-h-0 w-full items-center justify-center overflow-hidden rounded-md border border-emerald-700/45 bg-[#1b2e26] px-2 py-1 text-[11px] font-bold text-emerald-100 transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60",
                              uiTokens.focusRing,
                            )}
                          >
                            {isVaultBusy ? "Settling..." : "Claim & Withdraw"}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </m.div>
              </div>
            </div>
          </div>

          {/* Legal Footer Links below shield — instant client navigation via Next.js Link + prefetch */}
          <div className="relative z-20 flex shrink-0 items-center justify-center gap-3 pl-8">
            {hasAppRouter ? (
              <>
                <Link href="/privacy" prefetch className={SIDEBAR_LEGAL_LINK_CLASS}>
                  Privacy
                </Link>
                <Link href="/terms" prefetch className={SIDEBAR_LEGAL_LINK_CLASS}>
                  Terms
                </Link>
              </>
            ) : (
              <>
                <a href="/privacy" className={SIDEBAR_LEGAL_LINK_CLASS}>
                  Privacy
                </a>
                <a href="/terms" className={SIDEBAR_LEGAL_LINK_CLASS}>
                  Terms
                </a>
              </>
            )}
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
    <div role="status" aria-live="polite" className="flex flex-col items-stretch gap-1 py-0.5 text-left">
      <span className="text-[11px] font-semibold leading-tight text-[#1e1610]">{message}</span>
      {error && (
        <span role="alert" className="text-[10.5px] font-semibold leading-tight text-[#8c1d18]">
          {error}
        </span>
      )}
      {walletCta === "login" ? (
        <UiButton
          aria-label="Log in to check rewards"
          title="Log in to check rewards"
          onClick={requestWalletLogin}
          variant="secondary"
          size="xs"
          fullWidth
          className="lore-display min-h-11 lg:min-h-0 lg:h-7 text-[11px]"
        >
          Log in
        </UiButton>
      ) : walletCta === "create" ? (
        <UiButton
          aria-label="Create LORE wallet to check rewards"
          title="Create LORE wallet to check rewards"
          onClick={() => void onCreateWallet()}
          variant="secondary"
          size="xs"
          fullWidth
          className="lore-display min-h-11 lg:min-h-0 lg:h-7 text-[11px]"
        >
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
  showRetry = true,
}: {
  status: string | null;
  onScan: () => void;
  retryLabel: string;
  isScanning: boolean;
  showRetry?: boolean;
}) {
  if (!status) return null;
  return (
    <div role="status" aria-live="polite" className="flex items-center justify-between gap-2 rounded-lg border border-[#1e1610]/20 bg-[#1e1610]/8 px-2.5 py-1.5">
      <span className="min-w-0 flex-1 text-xs font-semibold leading-snug text-[#3d291a]">{status}</span>
      {showRetry && (
        <UiButton
          aria-label={retryLabel}
          title={retryLabel}
          onClick={onScan}
          disabled={isScanning}
          variant="secondary"
          size="xs"
          className="lore-display h-7 max-lg:h-auto max-lg:min-h-11 max-lg:px-3 shrink-0 px-2 text-[11px] touch-manipulation"
        >
          {isScanning ? "Scanning" : "Retry"}
        </UiButton>
      )}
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
  const amountFormatted = useMemo(
    () => formatCompactNumberString(formatLineaWeiAmountDisplay(amountWei, 2)),
    [amountWei],
  );

  return (
    <div
      className="group flex items-center justify-between gap-2 rounded-lg border border-[#1e1610]/22 bg-[#1e1610]/8 px-2.5 py-1.5 transition-colors hover:bg-[#1e1610]/14 animate-slide-up"
      style={{ animationDelay: `${delay}s` }}
    >
      <div className="min-w-0 flex-1">
        <span className="lore-nums block truncate text-xs font-semibold leading-tight text-[#4b392a]">
          Round #{epoch}
        </span>
        <span
          className="lore-nums mt-0.5 block min-w-0 truncate text-[13px] font-bold leading-tight text-[#115e3b]"
          title={`${amountFormatted.full} LINEA`}
        >
          {amountFormatted.compact} LINEA
        </span>
      </div>
      <UiButton
        aria-label={claimLabel}
        title={claimLabel}
        onClick={handleClaim}
        disabled={isClaiming}
        variant="secondary"
        size="xs"
        className="lore-display h-7 max-lg:h-auto max-lg:min-h-11 max-lg:px-3 shrink-0 px-2.5 text-[11px] font-bold touch-manipulation"
      >
        {isClaiming ? "..." : "Claim"}
      </UiButton>
    </div>
  );
});

const StatRow = React.memo(function StatRow({
  label,
  value,
  title,
  loading,
}: {
  label: string;
  value?: string;
  title?: string;
  loading?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-semibold leading-tight text-[#4b392a]">
        {label}
      </p>
      {loading ? (
        <div className="mt-0.5 h-3.5 w-16 animate-pulse rounded bg-[#1e1610]/18" />
      ) : (
        <p
          className="lore-nums mt-0.5 min-w-0 truncate text-[12.5px] font-bold leading-tight text-[#1e1610]"
          title={title ?? value}
        >
          {value ?? "—"}
        </p>
      )}
    </div>
  );
});

const NavItem = React.memo(function NavItem({
  active,
  onClick,
  onPrefetch,
  icon,
  label,
  reducedMotion,
}: {
  active: boolean;
  onClick: () => void;
  onPrefetch?: () => void;
  icon: string;
  label: string;
  reducedMotion: boolean;
}) {
  return (
    <m.button
      type="button"
      onClick={onClick}
      onMouseEnter={onPrefetch}
      onFocus={onPrefetch}
      aria-current={active ? "page" : undefined}
      whileHover={reducedMotion ? undefined : { scale: 1.02, x: 2 }}
      whileTap={reducedMotion ? undefined : { scale: 0.98 }}
      transition={{ type: "spring", stiffness: 420, damping: 28 }}
      className={cn(
        "group relative flex h-11 lg:h-9.5 w-full shrink-0 items-center justify-center gap-2 overflow-hidden rounded-lg border-0 bg-transparent px-4 text-[13px] font-bold",
        uiTokens.focusRing,
        active ? "text-white" : "text-[#f2e8d7] hover:text-white",
      )}
    >
      <RasterLayer
        src={active ? UI_ASSETS.sidebar.navStoneActive : UI_ASSETS.sidebar.navStone}
        fallbackSrc={UI_ASSETS.sidebar.navStone}
        fit="fill"
      />
      <svg
        className={cn(
          "relative z-10 h-3.5 w-3.5 shrink-0 transition-colors duration-150",
          active ? "text-purple-200" : "text-amber-200/75 group-hover:text-amber-100",
        )}
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2}
        aria-hidden="true"
      >
        <path strokeLinecap="round" strokeLinejoin="round" d={icon} />
      </svg>
      <span className="lore-display lore-stone-text relative z-10 truncate tracking-[0.03em]">{label}</span>
    </m.button>
  );
});

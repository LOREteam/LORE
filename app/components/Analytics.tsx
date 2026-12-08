"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { DepositEntry, DepositReadState } from "../hooks/useDepositHistory";
import type { JackpotHistoryEntry } from "../hooks/useJackpotHistory";
import type { WalletTransfersSummary } from "../hooks/useWalletTransfers";
import { useAnalyticsRuntime } from "../hooks/useAnalyticsRuntime";
import { formatCompactNumberString, formatCompactTokenDisplay } from "../lib/compactNumber";
import { SecondaryPageHeader } from "./ui/SecondaryPageHeader";
import { UiButton } from "./ui/UiButton";
import { UiPanel } from "./ui/UiPanel";
import { UiTabs, type UiTabItem } from "./ui/UiTabs";
import { AnalyticsDepositsPanel } from "./analytics/AnalyticsDepositsPanel";
import { PanelErrorBoundary } from "./PanelErrorBoundary";

const AnalyticsPanelFallback = () => (
  <div
    role="status"
    aria-live="polite"
    aria-busy="true"
    className="animate-pulse rounded-2xl border border-[#8c6b4d]/30 bg-[#18141d]/80 p-6 text-sm font-semibold text-[#cbbda9]"
  >
    Loading panel...
  </div>
);

const AnalyticsAchievementsPanel = dynamic(
  () => import("./analytics/AnalyticsAchievementsPanel").then((mod) => mod.AnalyticsAchievementsPanel),
  { loading: AnalyticsPanelFallback },
);
const AnalyticsJackpotHistoryPanel = dynamic(
  () => import("./analytics/AnalyticsJackpotHistoryPanel").then((mod) => mod.AnalyticsJackpotHistoryPanel),
  { loading: AnalyticsPanelFallback },
);
const AnalyticsBlockchainHistoryPanel = dynamic(
  () => import("./analytics/AnalyticsBlockchainHistoryPanel").then((mod) => mod.AnalyticsBlockchainHistoryPanel),
  { loading: AnalyticsPanelFallback },
);
const AnalyticsActivityPanel = dynamic(
  () => import("./analytics/AnalyticsActivityPanel").then((mod) => mod.AnalyticsActivityPanel),
  { loading: AnalyticsPanelFallback },
);

type AnalyticsSubTab = "deposits" | "achievements" | "jackpots" | "activity" | "history";

interface AnalyticsProps {
  walletAddress?: string;
  historyViewData: Array<{
    roundId: string;
    poolDisplay: string;
    winningTile: string;
    isResolved: boolean;
    userWon: boolean;
    isDailyJackpot: boolean;
    isWeeklyJackpot: boolean;
  }>;
  historyError: string | null;
  historyLoading: boolean;
  historyRefreshing: boolean;
  onRefreshHistory?: () => void;
  deposits: DepositEntry[] | null;
  depositsLoading: boolean;
  depositsMetadataLoading: boolean;
  depositsLastLoadedAt: number | null;
  depositReadState: DepositReadState;
  depositsError: string | null;
  totalDeposited: number;
  onLoadDeposits: () => void;
  onRefreshDeposits: () => void;
  jackpotHistory: JackpotHistoryEntry[];
  jackpotHistoryLoading: boolean;
  jackpotHistoryError: string | null;
  onRefreshJackpotHistory: () => void;
  walletTransfers?: WalletTransfersSummary | null;
  walletTransfersLoading?: boolean;
  onLoadWalletTransfers?: () => void;
}

export const Analytics = React.memo(function Analytics({
  walletAddress,
  historyViewData,
  historyError,
  historyLoading,
  historyRefreshing,
  onRefreshHistory,
  deposits,
  depositsLoading,
  depositsMetadataLoading,
  depositsLastLoadedAt,
  depositReadState,
  depositsError,
  totalDeposited,
  onLoadDeposits,
  onRefreshDeposits,
  jackpotHistory,
  jackpotHistoryLoading,
  jackpotHistoryError,
  onRefreshJackpotHistory,
  walletTransfers = null,
  walletTransfersLoading = false,
  onLoadWalletTransfers,
}: AnalyticsProps) {
  const [activeTab, setActiveTab] = useState<AnalyticsSubTab>("deposits");
  const [visitedTabs, setVisitedTabs] = useState<Record<AnalyticsSubTab, boolean>>({
    deposits: true,
    achievements: false,
    jackpots: false,
    activity: false,
    history: false,
  });
  const handleSelectSubTab = React.useCallback((nextTab: AnalyticsSubTab) => {
    setActiveTab(nextTab);
    setVisitedTabs((prev) => (prev[nextTab] ? prev : { ...prev, [nextTab]: true }));
  }, []);

  const loadedWalletRef = useRef<string | null>(null);
  useEffect(() => {
    if (!walletAddress) {
      loadedWalletRef.current = null;
      return;
    }
    const normalizedWallet = walletAddress.toLowerCase();
    if (
      deposits === null &&
      !depositsLoading &&
      !depositsError &&
      loadedWalletRef.current !== normalizedWallet
    ) {
      loadedWalletRef.current = normalizedWallet;
      onLoadDeposits();
    }
  }, [deposits, depositsError, depositsLoading, onLoadDeposits, walletAddress]);

  // Cross-reference jackpot history with deposits so that jackpot badges
  // display correctly even when the /api/epochs cache has stale flags.
  const enrichedDeposits = useMemo<DepositEntry[] | null>(() => {
    if (!deposits) return deposits;
    if (jackpotHistory.length === 0) return deposits;

    const dailyEpochs = new Set<string>();
    const weeklyEpochs = new Set<string>();
    for (const entry of jackpotHistory) {
      if (entry.kind === "daily") dailyEpochs.add(entry.epoch);
      else if (entry.kind === "weekly") weeklyEpochs.add(entry.epoch);
    }

    let changed = false;
    const result = deposits.map((d) => {
      const shouldBeDaily = d.isDailyJackpot || dailyEpochs.has(d.epoch);
      const shouldBeWeekly = d.isWeeklyJackpot || weeklyEpochs.has(d.epoch);
      if (shouldBeDaily !== d.isDailyJackpot || shouldBeWeekly !== d.isWeeklyJackpot) {
        changed = true;
        return { ...d, isDailyJackpot: shouldBeDaily, isWeeklyJackpot: shouldBeWeekly };
      }
      return d;
    });
    return changed ? result : deposits;
  }, [deposits, jackpotHistory]);

  const {
    visibleCount,
    visibleDeposits,
    hasMore,
    showMore,
    newHistoryIds,
    newDepositIds,
    achievementCards,
    unlockedCount,
  } = useAnalyticsRuntime({
    walletAddress,
    historyViewData,
    deposits: enrichedDeposits,
    totalDeposited,
    serverFirstBetWon: depositReadState.firstBetWon === true,
  });

  const kpiSummary = useMemo(() => {
    const resolvedRounds = historyViewData.filter((row) => row.isResolved).length;
    let surgeHits = 0;
    let grandHits = 0;
    for (const entry of jackpotHistory) {
      if (entry.kind === "daily") surgeHits += 1;
      else if (entry.kind === "weekly") grandHits += 1;
    }
    const totalAchievements = achievementCards.length;
    const achievementPct = totalAchievements > 0 ? Math.round((unlockedCount / totalAchievements) * 100) : 0;
    const totalStaked = formatCompactTokenDisplay(totalDeposited, {
      decimals: 2,
      groupBelowThreshold: true,
    });
    const roundsTracked = formatCompactNumberString(historyViewData.length.toLocaleString("en-US"));
    const resolvedTracked = formatCompactNumberString(resolvedRounds.toLocaleString("en-US"));
    const jackpotHits = formatCompactNumberString(jackpotHistory.length.toLocaleString("en-US"));
    return {
      totalStaked,
      roundsTracked,
      resolvedTracked,
      jackpotHits,
      surgeHits,
      grandHits,
      achievementPct,
    };
  }, [achievementCards.length, historyViewData, jackpotHistory, totalDeposited, unlockedCount]);

  const tabItems = useMemo<UiTabItem<AnalyticsSubTab>[]>(
    () => [
      {
        id: "deposits",
        label: "Deposits",
        badge: enrichedDeposits && enrichedDeposits.length > 0 ? enrichedDeposits.length.toLocaleString("en-US") : undefined,
      },
      {
        id: "achievements",
        label: "Achievements",
        badge: `${unlockedCount}/${achievementCards.length}`,
      },
      {
        id: "jackpots",
        label: "Jackpots",
        badge: jackpotHistory.length > 0 ? jackpotHistory.length.toLocaleString("en-US") : undefined,
      },
      {
        id: "activity",
        label: "Activity",
      },
      {
        id: "history",
        label: "Chain History",
        badge: historyViewData.length > 0 ? historyViewData.length.toLocaleString("en-US") : undefined,
        dot: historyLoading || historyRefreshing,
        pulseDot: historyLoading || historyRefreshing,
      },
    ],
    [
      achievementCards.length,
      enrichedDeposits,
      historyLoading,
      historyRefreshing,
      historyViewData.length,
      jackpotHistory.length,
      unlockedCount,
    ],
  );

  const isInitialDepositsPending =
    enrichedDeposits === null || (depositsLastLoadedAt === null && depositsLoading);

  const isAnyRefreshing =
    depositsLoading ||
    depositReadState.freshness === "refreshing" ||
    historyLoading ||
    historyRefreshing ||
    jackpotHistoryLoading ||
    walletTransfersLoading;

  const handleRefreshAll = React.useCallback(() => {
    if (enrichedDeposits === null) {
      onLoadDeposits();
    } else {
      onRefreshDeposits();
    }
    onRefreshJackpotHistory();
    onRefreshHistory?.();
    if (walletTransfers !== null && onLoadWalletTransfers) {
      onLoadWalletTransfers();
    }
  }, [
    enrichedDeposits,
    onLoadDeposits,
    onLoadWalletTransfers,
    onRefreshDeposits,
    onRefreshHistory,
    onRefreshJackpotHistory,
    walletTransfers,
  ]);

  return (
    <div className="w-full flex-1 space-y-4 pb-28 pt-1 lg:pb-24 animate-fade-in">
      <SecondaryPageHeader
        title="Analytics"
        subtitle="Indexed deposits, round history, jackpot awards, wallet activity, and miner achievements."
        actions={
          <UiButton
            onClick={handleRefreshAll}
            loading={isAnyRefreshing}
            variant="secondary"
            size="sm"
            className="min-h-11 min-w-11 sm:min-h-9"
            aria-label="Refresh analytics"
          >
            {!isAnyRefreshing && (
              <svg
                aria-hidden="true"
                className="h-3.5 w-3.5 text-amber-200/90"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                />
              </svg>
            )}
            Refresh
          </UiButton>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <UiPanel tone="default" padding="sm" className="min-w-0 border-[#454a54]/60 bg-[#17191e]/96">
          <div className="text-[13px] font-semibold text-[#cbbda9]">
            Total staked
          </div>
          <div
            className="lore-nums mt-1 min-w-0 truncate text-xl font-black tabular-nums text-emerald-300"
            title={!isInitialDepositsPending ? `${kpiSummary.totalStaked.full} LINEA` : undefined}
          >
            {isInitialDepositsPending ? (
              <span className="text-[#cbbda9]">—</span>
            ) : (
              <>
                {kpiSummary.totalStaked.compact}{" "}
                <span className="text-xs font-semibold text-[#b4a390]">LINEA</span>
              </>
            )}
          </div>
          <div className="mt-1 truncate text-xs text-[#b4a390]">
            {isInitialDepositsPending
              ? depositsLoading
                ? "Loading deposit history..."
                : walletAddress
                  ? "Load deposits to track"
                  : "Connect wallet to track"
              : `${enrichedDeposits.length.toLocaleString("en-US")} indexed tx`}
          </div>
        </UiPanel>

        <UiPanel tone="default" padding="sm" className="min-w-0 border-[#454a54]/60 bg-[#17191e]/96">
          <div className="text-[13px] font-semibold text-[#cbbda9]">
            Rounds tracked
          </div>
          <div
            className="lore-nums mt-1 min-w-0 truncate text-xl font-black tabular-nums text-[#f3ece1]"
            title={`${kpiSummary.roundsTracked.full} rounds`}
          >
            {kpiSummary.roundsTracked.compact}
          </div>
          <div
            className="mt-1 truncate text-xs text-[#b4a390]"
            title={`${kpiSummary.resolvedTracked.full} resolved on-chain`}
          >
            {kpiSummary.resolvedTracked.compact} resolved on-chain
          </div>
        </UiPanel>

        <UiPanel tone="default" padding="sm" className="min-w-0 border-[#454a54]/60 bg-[#17191e]/96">
          <div className="text-[13px] font-semibold text-[#cbbda9]">
            Jackpot hits
          </div>
          <div
            className="lore-nums mt-1 min-w-0 truncate text-xl font-black tabular-nums text-amber-300"
            title={`${kpiSummary.jackpotHits.full} jackpot hits`}
          >
            {kpiSummary.jackpotHits.compact}
          </div>
          <div className="mt-1 truncate text-xs text-[#b4a390]">
            {kpiSummary.surgeHits} Surge · {kpiSummary.grandHits} Grand
          </div>
        </UiPanel>

        <UiPanel tone="default" padding="sm" className="min-w-0 border-[#454a54]/60 bg-[#17191e]/96">
          <div className="text-[13px] font-semibold text-[#cbbda9]">
            Achievements unlocked
          </div>
          <div className="lore-nums mt-1 min-w-0 truncate text-xl font-black tabular-nums text-amber-200">
            {unlockedCount}/{achievementCards.length}
          </div>
          <div className="mt-1 truncate text-xs text-[#b4a390]">
            {kpiSummary.achievementPct}% complete
          </div>
        </UiPanel>
      </div>

      <UiTabs
        idPrefix="analytics"
        items={tabItems}
        value={activeTab}
        onChange={handleSelectSubTab}
        size="sm"
        variant="stone"
        scrollable
        aria-label="Analytics sections"
        className="w-full rounded-xl border border-[#454a54]/60 bg-[#17191e]/96 p-1 [&_[role=tab]]:min-h-11 [&_[role=tab]]:min-w-11 sm:[&_[role=tab]]:min-h-9"
      />

      <div
        id="analytics-panel-deposits"
        role="tabpanel"
        aria-labelledby="analytics-tab-deposits"
        hidden={activeTab !== "deposits"}
      >
        <PanelErrorBoundary panelName="Deposits Analytics">
          <AnalyticsDepositsPanel
            deposits={enrichedDeposits}
            depositsError={depositsError}
            hasWallet={Boolean(walletAddress)}
            depositsLoading={depositsLoading}
            depositsRefreshing={depositReadState.freshness === "refreshing"}
            depositsMetadataLoading={depositsMetadataLoading}
            depositsLastLoadedAt={depositsLastLoadedAt}
            depositReadState={depositReadState}
            newDepositIds={newDepositIds}
            onLoadDeposits={onLoadDeposits}
            onRefreshDeposits={onRefreshDeposits}
            showMore={showMore}
            totalDeposited={totalDeposited}
            visibleCount={visibleCount}
            visibleDeposits={visibleDeposits ?? []}
            hasMore={hasMore}
          />
        </PanelErrorBoundary>
      </div>

      <div
        id="analytics-panel-achievements"
        role="tabpanel"
        aria-labelledby="analytics-tab-achievements"
        hidden={activeTab !== "achievements"}
      >
        {(activeTab === "achievements" || visitedTabs.achievements) && (
          <PanelErrorBoundary panelName="Achievements Analytics">
            <AnalyticsAchievementsPanel
              achievementCards={achievementCards}
              deposits={enrichedDeposits}
              depositsLoading={depositsLoading}
              unlockedCount={unlockedCount}
              onLoadDeposits={onLoadDeposits}
            />
          </PanelErrorBoundary>
        )}
      </div>

      <div
        id="analytics-panel-jackpots"
        role="tabpanel"
        aria-labelledby="analytics-tab-jackpots"
        hidden={activeTab !== "jackpots"}
      >
        {(activeTab === "jackpots" || visitedTabs.jackpots) && (
          <PanelErrorBoundary panelName="Jackpot History">
            <AnalyticsJackpotHistoryPanel
              jackpotHistory={jackpotHistory}
              jackpotHistoryError={jackpotHistoryError}
              jackpotHistoryLoading={jackpotHistoryLoading}
              onRefreshJackpotHistory={onRefreshJackpotHistory}
            />
          </PanelErrorBoundary>
        )}
      </div>

      <div
        id="analytics-panel-activity"
        role="tabpanel"
        aria-labelledby="analytics-tab-activity"
        hidden={activeTab !== "activity"}
      >
        {(activeTab === "activity" || visitedTabs.activity) && (
          <PanelErrorBoundary panelName="Wallet Activity">
            <AnalyticsActivityPanel
              walletAddress={walletAddress}
              walletTransfers={walletTransfers}
              walletTransfersLoading={walletTransfersLoading}
              onLoadWalletTransfers={onLoadWalletTransfers}
            />
          </PanelErrorBoundary>
        )}
      </div>

      <div
        id="analytics-panel-history"
        role="tabpanel"
        aria-labelledby="analytics-tab-history"
        hidden={activeTab !== "history"}
      >
        {(activeTab === "history" || visitedTabs.history) && (
          <PanelErrorBoundary panelName="Chain History">
            <AnalyticsBlockchainHistoryPanel
              historyViewData={historyViewData}
              historyError={historyError}
              historyLoading={historyLoading}
              historyRefreshing={historyRefreshing}
              newHistoryIds={newHistoryIds}
              onRefreshHistory={onRefreshHistory}
              deposits={enrichedDeposits}
            />
          </PanelErrorBoundary>
        )}
      </div>
    </div>
  );
});

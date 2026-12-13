"use client";

import React, { useMemo, useState } from "react";
import type { DepositEntry, DepositReadState } from "../../hooks/useDepositHistory";
import { formatDepositFreshnessLabel } from "../../lib/analyticsDepositsStatus";
import { GRID_SIZE } from "../../lib/constants";
import { getExplorerTxUrl } from "../../lib/explorerLinks";
import { loadingQuotes, emptyStates } from "../../lib/loreTexts";
import { requestWalletLogin } from "../../lib/walletLoginRequest";
import { LoreText } from "../LoreText";
import { SubPanelHeader } from "../ui/SecondaryPageHeader";
import { UiBadge } from "../ui/UiBadge";
import { UiButton } from "../ui/UiButton";
import { UiPanel } from "../ui/UiPanel";
import { UiSkeleton } from "../ui/UiSkeleton";
import { UiTable, UiTableBody, UiTableHead, UiTableRow } from "../ui/UiTable";
import { uiTokens } from "../ui/tokens";

interface AnalyticsDepositsPanelProps {
  hasWallet?: boolean;
  deposits: DepositEntry[] | null;
  depositsError: string | null;
  depositsLoading: boolean;
  depositsRefreshing: boolean;
  depositsMetadataLoading: boolean;
  depositsLastLoadedAt: number | null;
  depositReadState: DepositReadState;
  newDepositIds: Set<string>;
  onLoadDeposits: () => void;
  onRefreshDeposits: () => void;
  showMore: () => void;
  totalDeposited: number;
  visibleCount: number;
  visibleDeposits: DepositEntry[];
  hasMore: boolean;
}

type DepositOutcome = "won" | "near_miss" | "lost" | "pending";
type DepositOutcomeFilter = "all" | DepositOutcome;

function formatGroupedAmountString(raw: string): string {
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return raw;
  const [whole, fraction] = trimmed.split(".");
  const groupedWhole = (whole || "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? groupedWhole : `${groupedWhole}.${fraction}`;
}

function formatGroupedNumber(value: number, fractionDigits = 2): string {
  if (!Number.isFinite(value)) return fractionDigits > 0 ? `0.${"0".repeat(fractionDigits)}` : "0";
  return value.toLocaleString("en-US", {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

function deriveDepositOutcome(deposit: DepositEntry): {
  isResolved: boolean;
  winningTile: number | null;
  userWon: boolean;
  outcome: DepositOutcome;
} {
  const isResolved =
    deposit.winningTile !== null &&
    Number.isSafeInteger(deposit.winningTile) &&
    deposit.winningTile >= 1 &&
    deposit.winningTile <= GRID_SIZE;
  const winningTile = isResolved ? deposit.winningTile : null;
  const userWon = winningTile !== null && deposit.tileIds.includes(winningTile);
  const nearMissAmount = deposit.nearMissReward ?? (!userWon ? deposit.reward : null);
  const hasNearMissReward = !userWon && typeof nearMissAmount === "number" && nearMissAmount > 0;
  const outcome: DepositOutcome = !isResolved
    ? "pending"
    : userWon
      ? "won"
      : hasNearMissReward
        ? "near_miss"
        : "lost";
  return { isResolved, winningTile, userWon, outcome };
}

export const AnalyticsDepositsPanel = React.memo(function AnalyticsDepositsPanel({
  hasWallet = true,
  deposits,
  depositsError,
  depositsLoading,
  depositsMetadataLoading,
  depositsLastLoadedAt,
  depositReadState,
  newDepositIds,
  onLoadDeposits,
  onRefreshDeposits,
  showMore,
  totalDeposited,
  visibleCount,
  visibleDeposits,
  hasMore,
}: AnalyticsDepositsPanelProps) {
  const [outcomeFilter, setOutcomeFilter] = useState<DepositOutcomeFilter>("all");
  const [filteredLimit, setFilteredLimit] = useState<number>(30);

  const outcomeSummary = useMemo(() => {
    const list = deposits ?? [];
    let won = 0;
    let nearMiss = 0;
    let lost = 0;
    let pending = 0;
    for (const deposit of list) {
      const { outcome } = deriveDepositOutcome(deposit);
      if (outcome === "won") won += 1;
      else if (outcome === "near_miss") nearMiss += 1;
      else if (outcome === "lost") lost += 1;
      else pending += 1;
    }
    const resolved = won + nearMiss + lost;
    const winRatePct = resolved > 0 ? Math.round((won / resolved) * 100) : 0;
    return {
      total: list.length,
      won,
      nearMiss,
      lost,
      pending,
      resolved,
      winRatePct,
    };
  }, [deposits]);

  const filteredMatches = useMemo(() => {
    if (outcomeFilter === "all") return visibleDeposits;
    const base = deposits ?? visibleDeposits;
    return base.filter((deposit) => deriveDepositOutcome(deposit).outcome === outcomeFilter);
  }, [deposits, outcomeFilter, visibleDeposits]);

  const displayedSource = useMemo(() => {
    if (outcomeFilter === "all") return filteredMatches;
    return filteredMatches.slice(0, filteredLimit);
  }, [filteredLimit, filteredMatches, outcomeFilter]);

  const visibleRows = useMemo(
    () =>
      displayedSource.map((deposit, index) => {
        const { isResolved, winningTile, userWon, outcome } = deriveDepositOutcome(deposit);
        const depositKey = deposit.txHash ? `${deposit.epoch}:${deposit.txHash}` : `${deposit.epoch}:${index}`;
        const winReward = deposit.winReward ?? (userWon ? deposit.reward : null);
        const nearMissReward = deposit.nearMissReward ?? (!userWon ? deposit.reward : null);
        return {
          key: depositKey,
          epoch: deposit.epoch,
          sortedTileIds: deposit.tileIds.toSorted((left, right) => left - right),
          isResolved,
          winningTile,
          userWon,
          outcome,
          wonDailyJackpot: Boolean(deposit.isDailyJackpot) && userWon,
          wonWeeklyJackpot: Boolean(deposit.isWeeklyJackpot) && userWon,
          amountFormatted: formatGroupedAmountString(deposit.amount),
          reward: deposit.reward,
          winReward,
          nearMissReward,
          txHash: deposit.txHash,
          txUrl: getExplorerTxUrl(deposit.txHash),
          isNew: newDepositIds.has(depositKey),
        };
      }),
    [displayedSource, newDepositIds],
  );

  const isBeforeInitialLoad = deposits === null || (depositsLastLoadedAt === null && depositsLoading);
  const hasPartialCoverage = depositReadState.coverage === "partial";
  const indexedThroughBlock = depositReadState.indexedThroughBlock;
  const freshnessLabel = formatDepositFreshnessLabel(
    depositReadState.lastUpdatedAt ?? depositsLastLoadedAt,
  );
  const statusLabel = depositReadState.freshness === "error"
    ? "Unavailable"
    : depositReadState.freshness === "stale"
      ? "Stale"
      : depositReadState.freshness === "loading"
        ? "Loading"
        : depositReadState.freshness === "refreshing"
          ? "Refreshing"
          : depositsMetadataLoading
            ? "Syncing rewards"
            : hasPartialCoverage
              ? "Partial index"
              : "Idle";
  const statusActive = depositReadState.freshness === "loading"
    || depositReadState.freshness === "refreshing"
    || depositsMetadataLoading;
  const statusClassName = depositReadState.freshness === "error" || depositReadState.freshness === "stale"
    ? "text-amber-300"
    : statusActive
      ? "text-cyan-200"
      : hasPartialCoverage
        ? "text-amber-200"
        : "text-[#cbbda9]";
  const statusDotClassName = depositReadState.freshness === "error" || depositReadState.freshness === "stale"
    ? "bg-amber-400/90"
    : statusActive
      ? "bg-cyan-400 animate-synced-pulse"
      : hasPartialCoverage
        ? "bg-amber-400/90"
        : "bg-[#8c6b4d]";

  const filterOptions: Array<{ id: DepositOutcomeFilter; label: string; count: number }> = [
    { id: "all", label: "All", count: outcomeSummary.total },
    { id: "won", label: "Won", count: outcomeSummary.won },
    ...(outcomeSummary.nearMiss > 0 ? [{ id: "near_miss" as const, label: "Near-Miss", count: outcomeSummary.nearMiss }] : []),
    { id: "lost", label: "Lost", count: outcomeSummary.lost },
    { id: "pending", label: "Pending", count: outcomeSummary.pending },
  ];

  return (
    <UiPanel
      tone="default"
      padding="md"
      className={`${uiTokens.shadow.panelInset} border-[#454a54]/60 bg-[#17191e]/96 px-4 py-3.5`}
    >
      <SubPanelHeader
        title="My Deposits"
        subtitle="Indexed epoch bets, tile selections, winning blocks, and verified payouts."
        actions={
          <>
            {deposits !== null && (
              <div className="flex flex-col items-start gap-0.5 sm:items-end">
                <span
                  role="status"
                  aria-live="polite"
                  aria-busy={statusActive}
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold ${statusClassName}`}
                >
                  <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${statusDotClassName}`} />
                  {statusLabel}
                </span>
                {freshnessLabel && (
                  <span className="text-xs text-[#b4a390]">
                    {freshnessLabel}
                  </span>
                )}
              </div>
            )}
            <UiButton
              onClick={onRefreshDeposits}
              disabled={depositsLoading}
              variant="ghost"
              size="sm"
              className="min-h-11 min-w-11 px-2.5 text-[#dfd4c3] hover:border-amber-300/45 hover:bg-[#232730] hover:text-[#f3ece1] sm:min-h-9"
              title="Refresh"
              aria-label="Refresh deposits"
            >
              <svg aria-hidden="true" className={`h-4 w-4 ${depositsLoading ? "animate-spin" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </UiButton>
          </>
        }
      />

      <div className="mb-3 grid grid-cols-2 gap-2.5 rounded-xl border border-[#454a54]/55 bg-[#1b1e25]/95 px-3.5 py-2.5 sm:grid-cols-4">
        <div>
          <div className="text-xs font-semibold text-[#cbbda9]">Indexed total</div>
          <div className="lore-nums mt-0.5 text-sm font-bold tabular-nums text-emerald-300 sm:text-base">
            {isBeforeInitialLoad ? (
              <span className="text-[#cbbda9]">—</span>
            ) : (
              <>
                {formatGroupedNumber(totalDeposited, 2)}{" "}
                <span className="text-xs font-semibold text-[#b4a390]">LINEA</span>
              </>
            )}
          </div>
        </div>
        <div>
          <div className="text-xs font-semibold text-[#cbbda9]">Transactions</div>
          <div className="lore-nums mt-0.5 text-sm font-bold tabular-nums text-[#f3ece1] sm:text-base">
            {isBeforeInitialLoad ? (
              <span className="text-[#cbbda9]">—</span>
            ) : (
              `${deposits.length.toLocaleString("en-US")} indexed tx`
            )}
          </div>
        </div>
        <div>
          <div className="text-xs font-semibold text-[#cbbda9]">Win / Loss</div>
          <div className="lore-nums mt-0.5 text-sm font-bold tabular-nums text-[#f3ece1] sm:text-base">
            {isBeforeInitialLoad ? (
              <span className="text-[#cbbda9]">—</span>
            ) : (
              <>
                <span className="text-emerald-300">{outcomeSummary.won} won</span>
                {outcomeSummary.nearMiss > 0 && (
                  <>
                    <span className="mx-1 text-[#7e756b]">·</span>
                    <span className="text-violet-300">{outcomeSummary.nearMiss} near-miss</span>
                  </>
                )}
                <span className="mx-1 text-[#7e756b]">·</span>
                <span className="text-rose-200/90">{outcomeSummary.lost} lost</span>
                {outcomeSummary.resolved > 0 && (
                  <span className="ml-1.5 text-xs font-semibold text-[#b4a390]">
                    ({outcomeSummary.winRatePct}%)
                  </span>
                )}
              </>
            )}
          </div>
        </div>
        <div>
          <div className="text-xs font-semibold text-[#cbbda9]">Winning bets</div>
          <div className="lore-nums mt-0.5 text-sm font-bold tabular-nums text-amber-200 sm:text-base">
            {isBeforeInitialLoad ? (
              <span className="text-[#cbbda9]">—</span>
            ) : (
              outcomeSummary.won.toLocaleString("en-US")
            )}
          </div>
        </div>
      </div>

      {depositsError && deposits === null ? (
        <div role="alert" className="flex flex-col items-center justify-center gap-2 rounded-xl border border-amber-400/35 bg-[#1f2229]/95 px-4 py-5 text-center">
          <svg aria-hidden="true" className="h-5 w-5 text-amber-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
          </svg>
          <span className="text-[13px] font-semibold text-amber-200">Unable to load deposit history</span>
          <span className="text-xs text-[#cbbda9]">
            Please try refreshing in a moment. If the issue persists, the server may need attention.
          </span>
          <UiButton
            onClick={onRefreshDeposits}
            disabled={depositsLoading}
            variant="warning"
            size="sm"
            className="mt-1 min-h-11 min-w-11 px-3.5 sm:min-h-9"
          >
            Retry
          </UiButton>
        </div>
      ) : !hasWallet ? (
        <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-[#454a54]/55 bg-[#1b1e25]/92 px-4 py-5 text-center">
          <span className="text-[13px] font-medium text-[#dfd4c3]">
            Connect your wallet to track personal deposits, win rate, and payouts.
          </span>
          <span className="text-xs text-[#b4a390]">
            Chain History, Jackpots, and Achievements remain viewable across the tabs above.
          </span>
          <UiButton
            onClick={() => requestWalletLogin()}
            variant="primary"
            size="sm"
            className="min-h-11 min-w-11 px-5 sm:min-h-9"
          >
            Connect wallet
          </UiButton>
        </div>
      ) : deposits === null && !depositsLoading ? (
        <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-[#454a54]/55 bg-[#1b1e25]/92 px-4 py-5 text-center">
          <span className="text-[13px] text-[#dfd4c3]">Loads indexed deposit history; coverage may be partial.</span>
          <UiButton
            onClick={onLoadDeposits}
            disabled={depositsLoading}
            variant="secondary"
            size="sm"
            className="min-h-11 min-w-11 px-5 sm:min-h-9"
          >
            {depositsLoading ? <LoreText items={loadingQuotes} /> : "Load History"}
          </UiButton>
        </div>
      ) : deposits === null && depositsLoading ? (
        <div role="status" aria-live="polite" aria-busy="true" className="space-y-2 py-2">
          <div className="mb-2 flex items-center gap-2">
            <div aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-synced-pulse" />
            <span className="text-xs font-semibold text-[#cbbda9]">
              <LoreText items={loadingQuotes} />
            </span>
          </div>
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 rounded-lg border border-[#454a54]/45 bg-[#1b1e25]/90 px-3 py-2.5">
              <UiSkeleton className="h-4 w-12" />
              <div className="flex gap-1.5">
                <UiSkeleton className="h-6 w-6" />
                <UiSkeleton className="h-6 w-6" />
              </div>
              <UiSkeleton className="ml-auto h-4 w-20" />
              <UiSkeleton className="h-4 w-16" />
            </div>
          ))}
        </div>
      ) : deposits && deposits.length === 0 ? (
        <div className="flex flex-col items-center gap-2.5 py-5 text-center">
          {depositsError && (
            <div
              role="alert"
              className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/35 bg-[#241c13]/95 px-3 py-2 text-left text-xs text-amber-200"
            >
              <span>Refresh failed. Showing the last checked partial deposit history.</span>
              <UiButton
                onClick={onRefreshDeposits}
                disabled={depositsLoading}
                variant="warning"
                size="xs"
                className="min-h-11 min-w-11 px-3 sm:min-h-9"
              >
                Retry
              </UiButton>
            </div>
          )}
          {hasPartialCoverage ? (
            <>
              <span role="status" className="text-[13px] font-medium text-amber-200">
                No indexed deposits through block {indexedThroughBlock ?? "unknown"}.
              </span>
              <span className="text-xs text-[#cbbda9]">
                This is a partial indexed history. Newer or unavailable records may not be included; use{" "}
                <strong className="text-amber-200">Refresh</strong> to check again.
              </span>
            </>
          ) : (
            <>
              <span className="text-[13px] italic text-[#cbbda9]">
                <LoreText items={emptyStates.analytics} />
              </span>
              <span className="text-xs text-[#b4a390]">
                If you&apos;ve already placed bets, use <strong className="text-amber-200">Refresh</strong> above to load history.
              </span>
            </>
          )}
        </div>
      ) : (
        <>
          {hasPartialCoverage && (
            <div role="status" className="mb-2 rounded-lg border border-amber-400/30 bg-[#231d15]/92 px-3 py-2 text-xs text-amber-200">
              Showing partial indexed history through block {indexedThroughBlock ?? "unknown"}.
            </div>
          )}
          {depositsError && (
            <div
              role="alert"
              className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/35 bg-[#241c13]/95 px-3 py-2 text-xs text-amber-200"
            >
              <span>Refresh failed. Showing the last checked partial deposit history.</span>
              <UiButton
                onClick={onRefreshDeposits}
                disabled={depositsLoading}
                variant="warning"
                size="xs"
                className="min-h-11 min-w-11 px-3 sm:min-h-9"
              >
                Retry
              </UiButton>
            </div>
          )}

          {deposits && deposits.length > 0 && (
            <div className="mb-2.5 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter deposits by round outcome">
              {filterOptions.map((option) => {
                const active = outcomeFilter === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setOutcomeFilter(option.id);
                      setFilteredLimit(30);
                    }}
                    className={`inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-semibold transition-colors duration-150 sm:min-h-9 ${uiTokens.focusRing} ${
                      active
                        ? "border-amber-400/55 bg-[#29231c] text-amber-200 shadow-[inset_0_1px_0_rgba(251,191,36,0.18)]"
                        : "border-[#454a54]/60 bg-[#1c1f26] text-[#cbbda9] hover:border-[#8c6b4d]/60 hover:bg-[#242831] hover:text-[#f3ece1]"
                    }`}
                  >
                    <span>{option.label}</span>
                    <span
                      className={`lore-nums tabular-nums rounded px-1.5 py-0.5 text-xs font-bold leading-none ${
                        active ? "bg-amber-400/22 text-amber-100" : "bg-[#f3ece1]/10 text-[#dfd4c3]"
                      }`}
                    >
                      {option.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {visibleRows.length === 0 ? (
            <div className="rounded-xl border border-[#454a54]/55 bg-[#1b1e25]/92 px-4 py-6 text-center text-[13px] text-[#cbbda9]">
              No {outcomeFilter === "won" ? "winning" : outcomeFilter === "near_miss" ? "near-miss" : outcomeFilter === "lost" ? "missed" : "pending"} deposits in the loaded history.
            </div>
          ) : (
            <UiTable aria-label="Deposit history" tone="violet" maxHeightClass="max-h-[360px]" className="border-[#454a54]/60 bg-[#15181e]">
              <table className="w-full text-left">
                <UiTableHead className="border-[#454a54]/60 bg-[#20242c]">
                  <tr>
                    <th className="w-[80px] px-3 py-2.5">Round</th>
                    <th className="px-3 py-2.5">Your Blocks</th>
                    <th className="px-3 py-2.5">Winning Block / Result</th>
                    <th className="w-[125px] px-3 py-2.5 text-right">Staked</th>
                    <th className="w-[110px] px-3 py-2.5 text-right">Tx</th>
                  </tr>
                </UiTableHead>
                <UiTableBody className="divide-[#454a54]/35">
                  {visibleRows.map((row, index) => {
                    const hasJackpotBadge = row.wonDailyJackpot || row.wonWeeklyJackpot;
                    const isDualJackpot = row.wonDailyJackpot && row.wonWeeklyJackpot;
                    return (
                      <UiTableRow
                        key={row.key}
                        index={index}
                        isNew={row.isNew}
                        className={index % 2 === 0 ? "bg-[#191c23]" : "bg-[#15181e]"}
                      >
                        <td className="lore-nums whitespace-nowrap px-3 py-2.5">
                          <span className="lore-nums text-sm font-semibold tabular-nums text-[#f3ece1]">#{row.epoch}</span>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {row.sortedTileIds.map((tileId, tileIndex) => {
                              const isWinner = row.isResolved && row.winningTile !== null && tileId === row.winningTile;
                              const winnerClass = isDualJackpot
                                ? "border-violet-400/65 bg-violet-500/22 text-violet-100 shadow-[0_0_10px_rgba(139,92,246,0.3)]"
                                : row.wonDailyJackpot
                                  ? "border-amber-400/65 bg-amber-500/22 text-amber-100 shadow-[0_0_10px_rgba(245,158,11,0.3)]"
                                  : row.wonWeeklyJackpot
                                    ? "border-fuchsia-400/65 bg-fuchsia-500/22 text-fuchsia-100 shadow-[0_0_10px_rgba(217,70,239,0.28)]"
                                    : "border-emerald-400/65 bg-emerald-500/20 text-emerald-100 shadow-[0_0_10px_rgba(16,185,129,0.28)]";
                              const missedClass = "border-rose-400/25 bg-[#1f1719] text-[#a99e92]";
                              const pendingClass = "border-cyan-400/35 bg-[#162128] text-cyan-100";
                              const tileTitle = isWinner
                                ? `Tile #${tileId} — Winning block!`
                                : row.isResolved
                                  ? `Tile #${tileId} — Did not hit`
                                  : `Tile #${tileId} — Round in progress`;
                              return (
                                <span
                                  key={`${tileId}-${tileIndex}`}
                                  title={tileTitle}
                                  className={`lore-nums inline-flex h-7 min-w-7 items-center justify-center gap-0.5 rounded border px-1.5 text-xs font-bold tabular-nums ${
                                    isWinner ? winnerClass : row.isResolved ? missedClass : pendingClass
                                  }`}
                                >
                                  {isWinner && (
                                    <svg aria-hidden="true" className="h-3 w-3 shrink-0 text-amber-300" viewBox="0 0 20 20" fill="currentColor">
                                      <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                                    </svg>
                                  )}
                                  {tileId}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {row.outcome === "won" && row.winningTile !== null ? (
                              <>
                                <span className="lore-nums inline-flex items-center rounded border border-emerald-400/45 bg-emerald-500/15 px-2 py-0.5 text-xs font-bold tabular-nums text-emerald-200">
                                  Tile #{row.winningTile}
                                </span>
                                <UiBadge tone="emerald" size="xs" pill uppercase>
                                  Won
                                </UiBadge>
                                {hasJackpotBadge && (
                                  <UiBadge
                                    tone={isDualJackpot ? "violet" : row.wonDailyJackpot ? "amber" : "fuchsia"}
                                    size="xs"
                                    pill
                                    uppercase
                                  >
                                    {isDualJackpot ? "S+G" : row.wonDailyJackpot ? "Surge" : "Grand"}
                                  </UiBadge>
                                )}
                                {(typeof row.winReward === "number" && row.winReward > 0
                                  ? row.winReward
                                  : row.reward) !== null &&
                                  (typeof row.winReward === "number" && row.winReward > 0
                                    ? row.winReward
                                    : row.reward)! > 0 && (
                                    <UiBadge tone="emerald" size="xs" pill uppercase className="lore-nums tabular-nums">
                                      +
                                      {formatGroupedNumber(
                                        (typeof row.winReward === "number" && row.winReward > 0
                                          ? row.winReward
                                          : row.reward)!,
                                        2,
                                      )}{" "}
                                      LINEA
                                    </UiBadge>
                                  )}
                                {typeof row.nearMissReward === "number" && row.nearMissReward > 0 && (
                                  <UiBadge tone="violet" size="xs" pill uppercase className="lore-nums tabular-nums">
                                    +{formatGroupedNumber(row.nearMissReward, 2)} Near-Miss
                                  </UiBadge>
                                )}
                              </>
                            ) : row.outcome === "near_miss" && row.winningTile !== null ? (
                              <>
                                <span className="lore-nums inline-flex items-center rounded border border-violet-400/45 bg-violet-500/15 px-2 py-0.5 text-xs font-semibold tabular-nums text-violet-200">
                                  Tile #{row.winningTile}
                                </span>
                                <UiBadge tone="violet" size="xs" pill uppercase>
                                  Near-Miss
                                </UiBadge>
                                {typeof (row.nearMissReward ?? row.reward) === "number" &&
                                  (row.nearMissReward ?? row.reward)! > 0 && (
                                    <UiBadge tone="amber" size="xs" pill uppercase className="lore-nums tabular-nums">
                                      +{formatGroupedNumber((row.nearMissReward ?? row.reward)!, 2)} LINEA
                                    </UiBadge>
                                  )}
                              </>
                            ) : row.outcome === "lost" && row.winningTile !== null ? (
                              <>
                                <span className="lore-nums inline-flex items-center rounded border border-[#454a54]/60 bg-[#20242c] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#dfd4c3]">
                                  Tile #{row.winningTile}
                                </span>
                                <span className="inline-flex items-center rounded-full border border-rose-400/30 bg-rose-500/10 px-2 py-0.5 text-xs font-semibold uppercase tracking-[0.04em] text-rose-200/90">
                                  Missed
                                </span>
                              </>
                            ) : (
                              <>
                                <UiBadge tone="sky" size="xs" pill uppercase dot pulseDot>
                                  Pending
                                </UiBadge>
                                <span className="text-xs text-[#9fb2c2]">Live round</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <span className="lore-nums text-sm font-bold tabular-nums text-emerald-300">
                            {row.amountFormatted}
                          </span>
                          <span className="ml-1 text-xs text-[#b4a390]">LINEA</span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          {row.txUrl ? (
                            <a
                              href={row.txUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Open deposit transaction ${row.txHash.slice(0, 6)}...${row.txHash.slice(-4)} on Lineascan`}
                              title="Open deposit transaction on Lineascan"
                              className={`lore-nums inline-flex items-center rounded px-1.5 py-0.5 text-xs tabular-nums text-amber-200 transition-colors hover:text-amber-100 ${uiTokens.focusRing}`}
                            >
                              {row.txHash.slice(0, 6)}...{row.txHash.slice(-4)}
                            </a>
                          ) : (
                            <span className="text-[#b4a390]">-</span>
                          )}
                        </td>
                      </UiTableRow>
                    );
                  })}
                </UiTableBody>
              </table>
            </UiTable>
          )}
          {outcomeFilter === "all" && hasMore && deposits && (
            <UiButton
              onClick={showMore}
              variant="ghost"
              size="sm"
              fullWidth
              className="mt-2.5 min-h-11 min-w-11 text-[#dfd4c3] hover:text-[#f3ece1] sm:min-h-9"
            >
              Show more ({(deposits.length - visibleCount).toLocaleString("en-US")} remaining)
            </UiButton>
          )}
          {outcomeFilter !== "all" && filteredMatches.length > filteredLimit && (
            <UiButton
              onClick={() => setFilteredLimit((prev) => prev + 30)}
              variant="ghost"
              size="sm"
              fullWidth
              className="mt-2.5 min-h-11 min-w-11 text-[#dfd4c3] hover:text-[#f3ece1] sm:min-h-9"
            >
              Show more ({(filteredMatches.length - filteredLimit).toLocaleString("en-US")} remaining)
            </UiButton>
          )}
        </>
      )}
    </UiPanel>
  );
});

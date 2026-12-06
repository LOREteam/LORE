"use client";

import React, { useMemo, useState } from "react";
import type { DepositEntry } from "../../hooks/useDepositHistory";
import { GRID_SIZE } from "../../lib/constants";
import { SubPanelHeader } from "../ui/SecondaryPageHeader";
import { UiBadge } from "../ui/UiBadge";
import { UiButton } from "../ui/UiButton";
import { UiPanel } from "../ui/UiPanel";
import { UiSkeleton } from "../ui/UiSkeleton";
import { UiTable, UiTableBody, UiTableHead, UiTableRow } from "../ui/UiTable";
import { uiTokens } from "../ui/tokens";

interface HistoryViewRow {
  roundId: string;
  poolDisplay: string;
  winningTile: string;
  isResolved: boolean;
  userWon: boolean;
  isDailyJackpot: boolean;
  isWeeklyJackpot: boolean;
}

interface AnalyticsBlockchainHistoryPanelProps {
  historyViewData: HistoryViewRow[];
  historyError: string | null;
  historyLoading: boolean;
  historyRefreshing: boolean;
  newHistoryIds: Set<string>;
  onRefreshHistory?: () => void;
  deposits?: DepositEntry[] | null;
}

type HistoryRoundFilter = "all" | "played" | "won" | "lost";

interface UserEpochSummary {
  tileIds: number[];
  userWon: boolean;
}

function parseHistoryWinningTile(value: string) {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const tile = Number(value);
  return Number.isSafeInteger(tile) && tile >= 1 && tile <= GRID_SIZE ? tile : null;
}

export const AnalyticsBlockchainHistoryPanel = React.memo(function AnalyticsBlockchainHistoryPanel({
  historyViewData,
  historyError,
  historyLoading,
  historyRefreshing,
  newHistoryIds,
  onRefreshHistory,
  deposits = null,
}: AnalyticsBlockchainHistoryPanelProps) {
  const [roundFilter, setRoundFilter] = useState<HistoryRoundFilter>("all");

  const hasUserDeposits = Boolean(deposits && deposits.length > 0);

  const userEpochsByRound = useMemo(() => {
    const map = new Map<string, UserEpochSummary>();
    if (!deposits || deposits.length === 0) return map;
    const tileSets = new Map<string, Set<number>>();
    const wonEpochs = new Set<string>();
    for (const deposit of deposits) {
      let tileSet = tileSets.get(deposit.epoch);
      if (!tileSet) {
        tileSet = new Set<number>();
        tileSets.set(deposit.epoch, tileSet);
      }
      for (const tileId of deposit.tileIds) {
        if (Number.isSafeInteger(tileId) && tileId >= 1 && tileId <= GRID_SIZE) {
          tileSet.add(tileId);
        }
      }
      if (
        deposit.winningTile !== null &&
        Number.isSafeInteger(deposit.winningTile) &&
        deposit.winningTile >= 1 &&
        deposit.winningTile <= GRID_SIZE &&
        deposit.tileIds.includes(deposit.winningTile)
      ) {
        wonEpochs.add(deposit.epoch);
      }
    }
    for (const [epoch, tileSet] of tileSets) {
      map.set(epoch, {
        tileIds: [...tileSet].sort((a, b) => a - b),
        userWon: wonEpochs.has(epoch),
      });
    }
    return map;
  }, [deposits]);

  const { validResolvedCount, tileHitCounts, maxTileHits, filterCounts } = useMemo(() => {
    const counts = Array<number>(GRID_SIZE).fill(0);
    let resolvedCount = 0;
    let playedCount = 0;
    let wonCount = 0;
    let lostCount = 0;

    for (const row of historyViewData) {
      const winningTile = parseHistoryWinningTile(row.winningTile);
      const validResolved = row.isResolved && winningTile !== null;
      if (validResolved) {
        resolvedCount += 1;
        counts[winningTile - 1] += 1;
      }
      const userEpoch = userEpochsByRound.get(row.roundId);
      const userWonRound = validResolved && (row.userWon || Boolean(userEpoch?.userWon));
      const userPlayedRound = Boolean(userEpoch) || userWonRound;
      if (userPlayedRound) playedCount += 1;
      if (userWonRound) wonCount += 1;
      else if (validResolved && userEpoch) lostCount += 1;
    }

    let maxHits = 0;
    for (const hitCount of counts) {
      if (hitCount > maxHits) maxHits = hitCount;
    }

    return {
      validResolvedCount: resolvedCount,
      tileHitCounts: counts,
      maxTileHits: maxHits,
      filterCounts: {
        all: historyViewData.length,
        played: playedCount,
        won: wonCount,
        lost: lostCount,
      },
    };
  }, [historyViewData, userEpochsByRound]);

  const filteredRows = useMemo(() => {
    if (validResolvedCount === 0 || roundFilter === "all") return historyViewData;
    return historyViewData.filter((row) => {
      const winningTile = parseHistoryWinningTile(row.winningTile);
      const validResolved = row.isResolved && winningTile !== null;
      const userEpoch = userEpochsByRound.get(row.roundId);
      const userWonRound = validResolved && (row.userWon || Boolean(userEpoch?.userWon));
      const userPlayedRound = Boolean(userEpoch) || userWonRound;
      if (roundFilter === "played") return userPlayedRound;
      if (roundFilter === "won") return userWonRound;
      return validResolved && Boolean(userEpoch) && !userWonRound;
    });
  }, [historyViewData, roundFilter, userEpochsByRound, validResolvedCount]);

  const filterOptions: Array<{ id: HistoryRoundFilter; label: string; count: number }> = [
    { id: "all", label: "All", count: filterCounts.all },
    { id: "played", label: "Played", count: filterCounts.played },
    { id: "won", label: "Won", count: filterCounts.won },
    { id: "lost", label: "Lost", count: filterCounts.lost },
  ];

  return (
    <UiPanel
      tone="default"
      padding="md"
      className={`${uiTokens.shadow.panelInset} border-[#454a54]/60 bg-[#17191e]/96 px-4 py-3.5`}
    >
      <SubPanelHeader
        title="Blockchain History"
        subtitle="On-chain epoch outcomes, winning blocks, unhit tiles, and round pools."
        actions={
          <>
            {(historyError || historyLoading || historyViewData.length > 0) && (
              <span
                role="status"
                aria-live="polite"
                aria-busy={historyRefreshing || historyLoading}
                className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                  historyError
                    ? "text-amber-300"
                    : historyRefreshing || historyLoading
                      ? "text-cyan-200"
                      : "text-[#dfd4c3]"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    historyError
                      ? "bg-amber-400"
                      : historyRefreshing || historyLoading
                        ? "bg-cyan-400 animate-synced-pulse"
                        : "bg-emerald-400/85"
                  }`}
                />
                {historyError ? "Stale" : historyRefreshing || historyLoading ? "Refreshing" : "Ready"}
              </span>
            )}
            {onRefreshHistory && (
              <UiButton
                onClick={onRefreshHistory}
                disabled={historyLoading || historyRefreshing}
                variant="ghost"
                size="sm"
                className="min-h-11 min-w-11 px-2.5 text-[#dfd4c3] hover:border-amber-300/45 hover:bg-[#232730] hover:text-[#f3ece1] sm:min-h-9"
                title="Refresh blockchain history"
                aria-label="Refresh blockchain history"
              >
                <svg
                  aria-hidden="true"
                  className={`h-4 w-4 ${historyLoading || historyRefreshing ? "animate-spin" : ""}`}
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              </UiButton>
            )}
          </>
        }
      />

      {historyError && historyViewData.length === 0 ? (
        <div role="alert" className="flex flex-col items-center justify-center gap-2 rounded-xl border border-amber-400/35 bg-[#1f2229]/95 px-4 py-5 text-center">
          <svg aria-hidden="true" className="h-5 w-5 text-amber-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
          </svg>
          <span className="text-[13px] font-semibold text-amber-200">Unable to load blockchain history</span>
          <span className="text-xs text-[#cbbda9]">
            Please refresh in a moment. Previously verified rounds remain visible when available.
          </span>
          {onRefreshHistory && (
            <UiButton
              onClick={onRefreshHistory}
              disabled={historyLoading || historyRefreshing}
              variant="warning"
              size="sm"
              className="mt-1 min-h-11 min-w-11 px-3.5 sm:min-h-9"
            >
              Retry
            </UiButton>
          )}
        </div>
      ) : (
        <>
          {historyError && (
            <div
              role="alert"
              className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/35 bg-[#241c13]/95 px-3 py-2 text-xs text-amber-200"
            >
              <span>Refresh failed. Showing the last verified blockchain history.</span>
              {onRefreshHistory && (
                <UiButton
                  onClick={onRefreshHistory}
                  disabled={historyLoading || historyRefreshing}
                  variant="warning"
                  size="xs"
                  className="min-h-11 min-w-11 px-3 sm:min-h-9"
                >
                  Retry
                </UiButton>
              )}
            </div>
          )}
          {historyLoading && historyViewData.length === 0 ? (
            <div role="status" aria-live="polite" aria-busy="true" className="space-y-2 py-2">
              <div className="mb-2 flex items-center gap-2">
                <div aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-cyan-400 animate-synced-pulse" />
                <span className="text-xs font-semibold text-[#dfd4c3]">
                  Loading rounds...
                </span>
              </div>
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className="flex items-center gap-3 rounded-lg border border-[#454a54]/45 bg-[#1b1e25]/90 px-3 py-2.5">
                  <UiSkeleton className="h-4 w-12" />
                  <UiSkeleton rounded="full" className="h-5 w-14" />
                  <UiSkeleton className="h-4 w-20" />
                  <UiSkeleton rounded="full" className="h-5 w-12" />
                  <UiSkeleton className="ml-auto h-4 w-16" />
                </div>
              ))}
            </div>
          ) : historyViewData.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-[#454a54]/55 bg-[#1b1e25]/92 px-4 py-8 text-center">
              <svg aria-hidden="true" className="mb-2 h-8 w-8 text-amber-300/45" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9" />
              </svg>
              <p className="text-[13px] font-bold text-[#f3ece1]">No rounds yet</p>
              <p className="mt-1 text-xs text-[#cbbda9]">Place your first bet to start mining the Lattice</p>
            </div>
          ) : (
            <>
              {validResolvedCount > 0 && (
                <div className="mb-3 rounded-xl border border-[#454a54]/55 bg-[#1b1e25]/95 p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[#dfd4c3]">
                      Tiles #1–#25 Hit Map{" "}
                      <span className="font-normal text-[#b4a390]">
                        ({validResolvedCount} resolved rounds)
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-[#cbbda9]">
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm border border-amber-400/60 bg-amber-500/25" />
                        Winning tiles
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm border border-[#454a54]/60 bg-[#14161b]" />
                        0 hits (unhit)
                      </span>
                    </div>
                  </div>
                  <div
                    className="grid grid-cols-5 gap-1.5 lg:grid-cols-[repeat(25,minmax(0,1fr))]"
                    role="list"
                    aria-label="Tile win frequency summary"
                  >
                    {tileHitCounts.map((hits, index) => {
                      const tileNumber = index + 1;
                      const isHot = hits > 0 && maxTileHits > 0 && hits >= maxTileHits;
                      const cellClass = isHot
                        ? "border-amber-400/65 bg-amber-500/22 text-amber-100 shadow-[0_0_10px_rgba(245,158,11,0.22)]"
                        : hits > 0
                          ? "border-emerald-400/45 bg-emerald-500/14 text-emerald-100"
                          : "border-[#454a54]/55 bg-[#14161b] text-[#7c8494]";
                      const titleText = hits === 0
                        ? `Tile ${tileNumber}: 0 hits (non-winning)`
                        : `Tile ${tileNumber}: Won ${hits}x`;
                      return (
                        <div
                          key={tileNumber}
                          role="listitem"
                          title={titleText}
                          className={`flex flex-col items-center justify-center rounded border px-1 py-1 text-center ${cellClass}`}
                        >
                          <span className="lore-nums text-xs lg:text-[11px] font-bold leading-none tabular-nums">
                            #{tileNumber}
                          </span>
                          <span className="lore-nums mt-0.5 text-xs lg:text-[10px] leading-none tabular-nums opacity-85">
                            {hits > 0 ? `${hits}x` : "0"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {validResolvedCount > 0 && (
                <div className="mb-2.5 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter rounds">
                  {filterOptions.map((option) => {
                    const active = roundFilter === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setRoundFilter(option.id)}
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

              {filteredRows.length === 0 ? (
                <div className="rounded-xl border border-[#454a54]/55 bg-[#1b1e25]/92 px-4 py-6 text-center text-[13px] text-[#cbbda9]">
                  No rounds match the selected filter.
                </div>
              ) : (
                <UiTable aria-label="Blockchain history" tone="violet" maxHeightClass="max-h-[340px]" className="border-[#454a54]/60 bg-[#15181e]">
                  <table className="w-full text-left">
                    <UiTableHead className="border-[#454a54]/60 bg-[#20242c]">
                      <tr>
                        <th className="px-3 py-2.5">Round</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5">Winner</th>
                        {hasUserDeposits && <th className="px-3 py-2.5">Your Blocks</th>}
                        <th className="px-3 py-2.5">Bonus</th>
                        <th className="px-3 py-2.5 text-right">Pool</th>
                      </tr>
                    </UiTableHead>
                    <UiTableBody className="divide-[#454a54]/35">
                      {filteredRows.map((row, index) => {
                        const winningTile = parseHistoryWinningTile(row.winningTile);
                        const validResolved = row.isResolved && winningTile !== null;
                        const isAfkEmptyRound =
                          row.isResolved &&
                          winningTile === null &&
                          (row.poolDisplay === "0" || row.poolDisplay === "0.00");
                        const isNew = newHistoryIds.has(row.roundId);
                        const userEpoch = userEpochsByRound.get(row.roundId);
                        const userWonRound = validResolved && (row.userWon || Boolean(userEpoch?.userWon));
                        const hasDailyJackpot = validResolved && row.isDailyJackpot;
                        const hasWeeklyJackpot = validResolved && row.isWeeklyJackpot;
                        const hasDualJackpot = hasDailyJackpot && hasWeeklyJackpot;

                        return (
                          <UiTableRow
                            key={row.roundId}
                            index={index}
                            isNew={isNew}
                            className={index % 2 === 0 ? "bg-[#191c23]" : "bg-[#15181e]"}
                          >
                            <td className="lore-nums px-3 py-2.5 text-sm font-semibold tabular-nums text-[#f3ece1]">
                              #{row.roundId}
                            </td>
                            <td className="px-3 py-2.5">
                              {row.isResolved ? (
                                <UiBadge tone="success" size="xs" uppercase dot>
                                  Done
                                </UiBadge>
                              ) : (
                                <UiBadge tone="warning" size="xs" uppercase dot pulseDot>
                                  Pending
                                </UiBadge>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              {validResolved ? (
                                <span className="flex flex-wrap items-center gap-2">
                                  <span className="lore-nums font-bold tabular-nums text-[#f3ece1]">
                                    Block #{winningTile}
                                  </span>
                                  {userWonRound && (
                                    <UiBadge tone="amber" size="xs" pill uppercase>
                                      <svg aria-hidden="true" className="h-3 w-3 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                                        <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                                      </svg>
                                      You won
                                    </UiBadge>
                                  )}
                                </span>
                              ) : isAfkEmptyRound ? (
                                <span className="text-xs font-medium text-[#9e9488]">Empty (0 bets)</span>
                              ) : (
                                <span className="text-[#b4a390]">-</span>
                              )}
                            </td>
                            {hasUserDeposits && (
                              <td className="px-3 py-2.5">
                                {userEpoch ? (
                                  <div className="flex flex-wrap items-center gap-1">
                                    {userEpoch.tileIds.map((tileId) => {
                                      const isWinTile = validResolved && tileId === winningTile;
                                      return (
                                        <span
                                          key={tileId}
                                          title={
                                            isWinTile
                                              ? `Tile #${tileId} — Winning block!`
                                              : validResolved
                                                ? `Tile #${tileId} — Did not hit`
                                                : `Tile #${tileId} — Round in progress`
                                          }
                                          className={`lore-nums inline-flex h-6 min-w-6 items-center justify-center rounded border px-1 text-xs font-bold tabular-nums ${
                                            isWinTile
                                              ? "border-emerald-400/65 bg-emerald-500/20 text-emerald-100"
                                              : validResolved
                                                ? "border-rose-400/25 bg-[#1f1719] text-[#a99e92]"
                                                : "border-cyan-400/35 bg-[#162128] text-cyan-100"
                                          }`}
                                        >
                                          {tileId}
                                        </span>
                                      );
                                    })}
                                    {validResolved && (
                                      <span
                                        className={`ml-1 rounded-full border px-1.5 py-0.5 text-xs font-bold uppercase tracking-wide ${
                                          userWonRound
                                            ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                                            : "border-rose-400/28 bg-rose-500/10 text-rose-200/90"
                                        }`}
                                      >
                                        {userWonRound ? "Won" : "Lost"}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-[#7e756b]">—</span>
                                )}
                              </td>
                            )}
                            <td className="px-3 py-2.5">
                              {hasDualJackpot ? (
                                <UiBadge tone="violet" size="xs" pill uppercase>
                                  S+G
                                </UiBadge>
                              ) : hasDailyJackpot ? (
                                <UiBadge tone="amber" size="xs" pill uppercase>
                                  Surge
                                </UiBadge>
                              ) : hasWeeklyJackpot ? (
                                <UiBadge tone="fuchsia" size="xs" pill uppercase>
                                  Grand
                                </UiBadge>
                              ) : (
                                <span className="text-[#b4a390]">-</span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right">
                              <span className="lore-nums text-sm font-bold tabular-nums text-[#e6d5b8]">
                                {row.poolDisplay}
                              </span>
                              <span className="ml-1 text-xs text-[#b4a390]">LINEA</span>
                            </td>
                          </UiTableRow>
                        );
                      })}
                    </UiTableBody>
                  </table>
                </UiTable>
              )}
            </>
          )}
        </>
      )}
    </UiPanel>
  );
});

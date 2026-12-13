"use client";

import React, { useMemo } from "react";
import type { JackpotHistoryEntry } from "../../hooks/useJackpotHistory";
import { useDemoMode } from "../../hooks/useDemoMode";
import { getExplorerTxUrl } from "../../lib/explorerLinks";
import { loadingQuotes } from "../../lib/loreTexts";
import { LoreText } from "../LoreText";
import { UI_ASSETS } from "../../../config/uiAssets";
import { RasterIcon } from "../ui/RasterAsset";
import { SubPanelHeader } from "../ui/SecondaryPageHeader";
import { UiBadge } from "../ui/UiBadge";
import { UiButton } from "../ui/UiButton";
import { UiPanel } from "../ui/UiPanel";
import { UiSkeleton } from "../ui/UiSkeleton";
import { UiTable, UiTableBody, UiTableHead, UiTableRow } from "../ui/UiTable";
import { uiTokens } from "../ui/tokens";

interface AnalyticsJackpotHistoryPanelProps {
  jackpotHistory: JackpotHistoryEntry[];
  jackpotHistoryError: string | null;
  jackpotHistoryLoading: boolean;
  onRefreshJackpotHistory: () => void;
}

function formatAmountDisplay(amount: number, fallbackText?: string): string {
  const numeric = Number.isFinite(amount) ? amount : Number(fallbackText ?? 0);
  if (!Number.isFinite(numeric)) return fallbackText || "0.00";
  return numeric.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const AnalyticsJackpotHistoryPanel = React.memo(function AnalyticsJackpotHistoryPanel({
  jackpotHistory,
  jackpotHistoryError,
  jackpotHistoryLoading,
  onRefreshJackpotHistory,
}: AnalyticsJackpotHistoryPanelProps) {
  const { demoState } = useDemoMode();
  const rows = useMemo(
    () =>
      jackpotHistory.map((entry, index) => ({
        key: `${entry.kind}-${entry.epoch}-${entry.txHash}-${index}`,
        kind: entry.kind,
        formattedTimestamp: entry.timestamp ? new Date(entry.timestamp).toLocaleString() : null,
        epoch: entry.epoch,
        blockNumberText: entry.blockNumber > 0n ? entry.blockNumber.toString() : null,
        amountFormatted: formatAmountDisplay(entry.amountNum, entry.amount),
        txHash: entry.txHash,
        txUrl: getExplorerTxUrl(entry.txHash),
      })),
    [jackpotHistory],
  );

  return (
    <UiPanel
      tone="default"
      padding="md"
      className={`${uiTokens.shadow.panelInset} border-[#454a54]/60 bg-[#17191e]/96 px-4 py-3.5`}
    >
      <SubPanelHeader
        title="Jackpot History"
        subtitle="Recorded Surge and Grand jackpot awards with winning epochs and blocks."
        actions={
          onRefreshJackpotHistory ? (
            <UiButton
              onClick={onRefreshJackpotHistory}
              disabled={jackpotHistoryLoading}
              variant="ghost"
              size="sm"
              className="min-h-11 min-w-11 px-2.5 text-[#dfd4c3] hover:border-amber-300/45 hover:bg-[#232730] hover:text-[#f3ece1] sm:min-h-9"
              title="Refresh jackpot history"
              aria-label="Refresh jackpot history"
            >
              <svg aria-hidden="true" className={`h-4 w-4 ${jackpotHistoryLoading ? "animate-spin" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </UiButton>
          ) : undefined
        }
      />

      {demoState.enabled && jackpotHistory.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-amber-300/32 bg-[#1c1f26]/94 px-4 py-6 text-center">
          <UiBadge tone="amber" size="xs" dot>Demo Mode</UiBadge>
          <span className="text-[13px] font-semibold text-[#f3ece1]">
            Live on-chain jackpot history is paused in Demo Mode
          </span>
          <span className="max-w-md text-xs text-[#cbbda9]">
            Exit Demo Mode or connect to Linea to inspect verified Surge and Grand jackpot payouts on-chain.
          </span>
        </div>
      ) : jackpotHistoryError && jackpotHistory.length === 0 ? (
        <div role="alert" className="flex flex-col items-center gap-2 rounded-xl border border-amber-400/35 bg-[#1f2229]/95 px-4 py-5 text-center">
          <svg aria-hidden="true" className="h-5 w-5 text-amber-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
          </svg>
          <span className="text-[13px] font-semibold text-amber-200">Unable to load jackpot history</span>
          <span className="text-xs text-[#cbbda9]">Please try refreshing in a moment.</span>
          {onRefreshJackpotHistory && (
            <UiButton
              onClick={onRefreshJackpotHistory}
              disabled={jackpotHistoryLoading}
              variant="warning"
              size="sm"
              className="mt-1 min-h-11 min-w-11 px-3.5 sm:min-h-9"
            >
              Retry
            </UiButton>
          )}
        </div>
      ) : jackpotHistory.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-[#454a54]/55 bg-[#1b1e25]/92 px-4 py-6 text-center">
          {jackpotHistoryLoading ? (
            <div role="status" aria-live="polite" aria-busy="true" className="w-full space-y-2 py-1">
              <div className="mb-2 flex items-center justify-center gap-2">
                <div aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-synced-pulse" />
                <span className="text-xs font-semibold text-[#dfd4c3]">
                  <LoreText items={loadingQuotes} />
                </span>
              </div>
              {Array.from({ length: 3 }, (_, i) => (
                <UiSkeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : (
            <>
              <span className="text-[13px] italic text-[#dfd4c3]">No jackpot awards yet.</span>
              <span className="text-xs text-[#cbbda9]">
                If a jackpot was awarded, the indexer may still be syncing. Use Refresh above.
              </span>
            </>
          )}
        </div>
      ) : (
        <>
          {jackpotHistoryError && (
            <div
              role="alert"
              className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/35 bg-[#241c13]/95 px-3 py-2 text-xs text-amber-200"
            >
              <span>Unable to load jackpot history updates. Showing the last verified awards.</span>
              {onRefreshJackpotHistory && (
                <UiButton
                  onClick={onRefreshJackpotHistory}
                  disabled={jackpotHistoryLoading}
                  variant="warning"
                  size="xs"
                  className="min-h-11 min-w-11 px-3 sm:min-h-9"
                >
                  Retry
                </UiButton>
              )}
            </div>
          )}
          <UiTable aria-label="Jackpot history" tone="amber" maxHeightClass="max-h-[340px]" className="border-[#454a54]/60 bg-[#15181e]">
            <table className="w-full text-left">
              <UiTableHead className="border-[#454a54]/60 bg-[#20242c]">
                <tr>
                  <th className="w-[115px] px-3 py-2.5">Type</th>
                  <th className="w-[165px] px-3 py-2.5">Date</th>
                  <th className="px-3 py-2.5">Winning Epoch / Block</th>
                  <th className="px-3 py-2.5 text-right">Amount</th>
                  <th className="w-[110px] px-3 py-2.5 text-right">Tx</th>
                </tr>
              </UiTableHead>
              <UiTableBody className="divide-[#454a54]/35">
                {rows.map((entry, index) => (
                  <UiTableRow
                    key={entry.key}
                    index={index}
                    className={index % 2 === 0 ? "bg-[#191c23]" : "bg-[#15181e]"}
                  >
                    <td className="px-3 py-2.5">
                      {entry.kind === "daily" ? (
                        <UiBadge tone="amber" size="xs" uppercase>
                          <RasterIcon
                            src={UI_ASSETS.header.crestForge}
                            alt=""
                            className="h-3.5 w-3.5 shrink-0"
                          />
                          Surge
                        </UiBadge>
                      ) : (
                        <UiBadge tone="fuchsia" size="xs" uppercase>
                          <RasterIcon
                            src={UI_ASSETS.header.crestMoon}
                            alt=""
                            className="h-3.5 w-3.5 shrink-0"
                          />
                          Grand
                        </UiBadge>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      {entry.formattedTimestamp ? (
                        <span className="lore-nums inline-block max-w-[165px] truncate text-xs tabular-nums text-[#dfd4c3]" title={entry.formattedTimestamp}>
                          {entry.formattedTimestamp}
                        </span>
                      ) : (
                        <span className="text-[#b4a390]">-</span>
                      )}
                    </td>
                    <td className="lore-nums whitespace-nowrap px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold tabular-nums text-[#f3ece1]">
                          #{entry.epoch}
                        </span>
                        {entry.blockNumberText && (
                          <span className="rounded border border-[#454a54]/60 bg-[#20242c] px-1.5 py-0.5 text-xs font-medium tabular-nums text-[#b4a390]">
                            Block #{entry.blockNumberText}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      <span className="lore-nums text-sm font-bold tabular-nums text-amber-300">
                        {entry.amountFormatted}
                      </span>
                      <span className="ml-1 text-xs text-[#b4a390]">LINEA</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      {entry.txUrl ? (
                        <a
                          href={entry.txUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open jackpot transaction ${entry.txHash.slice(0, 6)}...${entry.txHash.slice(-4)} on Lineascan`}
                          title="Open jackpot transaction on Lineascan"
                          className={`lore-nums inline-flex items-center rounded px-1.5 py-0.5 text-xs tabular-nums text-amber-200 transition-colors hover:text-amber-100 ${uiTokens.focusRing}`}
                        >
                          {entry.txHash.slice(0, 6)}...{entry.txHash.slice(-4)}
                        </a>
                      ) : (
                        <span className="text-[#b4a390]">-</span>
                      )}
                    </td>
                  </UiTableRow>
                ))}
              </UiTableBody>
            </table>
          </UiTable>
        </>
      )}
    </UiPanel>
  );
});

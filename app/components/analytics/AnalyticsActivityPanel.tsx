"use client";

import React, { useMemo, useState } from "react";
import { useUserActivityHistory } from "../../hooks/useUserActivityHistory";
import type { WalletTransfersSummary } from "../../hooks/useWalletTransfers";
import { getExplorerTxUrl } from "../../lib/explorerLinks";
import { SubPanelHeader } from "../ui/SecondaryPageHeader";
import { UiButton } from "../ui/UiButton";
import { UiPanel } from "../ui/UiPanel";
import { UiSkeleton } from "../ui/UiSkeleton";
import { UiTable, UiTableBody, UiTableHead, UiTableRow } from "../ui/UiTable";
import { UiTabs, type UiTabItem } from "../ui/UiTabs";
import { uiTokens } from "../ui/tokens";
import { buildUnifiedActivityRows, type UnifiedActivityFilter } from "./unifiedActivity";

const FILTER_OPTIONS: Array<{ id: UnifiedActivityFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "indexer", label: "Bets & Claims" },
  { id: "transfer", label: "Transfers" },
];

export const AnalyticsActivityPanel = React.memo(function AnalyticsActivityPanel({
  walletAddress,
  walletTransfers = null,
  walletTransfersLoading = false,
  onLoadWalletTransfers,
}: {
  walletAddress?: string;
  walletTransfers?: WalletTransfersSummary | null;
  walletTransfersLoading?: boolean;
  onLoadWalletTransfers?: () => void;
}) {
  const activity = useUserActivityHistory(walletAddress);
  const [filter, setFilter] = useState<UnifiedActivityFilter>("all");
  const isStale = activity.error !== null && activity.items !== null;
  const transferCount = walletTransfers && walletTransfers.dataStatus !== "error" ? walletTransfers.transfers.length : 0;

  const tabItems = useMemo<UiTabItem<UnifiedActivityFilter>[]>(
    () =>
      FILTER_OPTIONS.map((option) => ({
        id: option.id,
        label: option.label,
        badge: option.id === "transfer" && transferCount > 0 ? transferCount : undefined,
      })),
    [transferCount],
  );

  const unifiedRows = useMemo(
    () =>
      buildUnifiedActivityRows({
        activityItems: activity.items,
        transfers: walletTransfers && walletTransfers.dataStatus !== "error" ? walletTransfers.transfers : null,
        filter,
      }),
    [activity.items, filter, walletTransfers],
  );

  const isInitialActivityLoading =
    activity.items === null &&
    activity.error === null &&
    filter !== "transfer" &&
    (filter === "indexer" || unifiedRows.length === 0);
  const isInitialTransferLoading = filter === "transfer" && walletTransfers === null && walletTransfersLoading;
  const isIndexedPartiallyLoading =
    filter === "all" && activity.items === null && activity.error === null && unifiedRows.length > 0;

  return (
    <UiPanel
      tone="default"
      padding="md"
      className={`${uiTokens.shadow.panelInset} border-[#454a54]/60 bg-[#17191e]/96 px-4 py-3.5`}
    >
      <SubPanelHeader
        title="Activity ledger"
        subtitle="Indexed bets & claims alongside on-chain wallet LINEA transfers."
        actions={
          activity.address ? (
            <>
              <span
                role="status"
                aria-live="polite"
                aria-busy={activity.loading}
                className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                  isStale ? "text-amber-300" : activity.loading ? "text-cyan-200" : "text-emerald-300"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    isStale ? "bg-amber-400" : activity.loading ? "bg-cyan-400 animate-synced-pulse" : "bg-emerald-400/90"
                  }`}
                />
                {isStale ? "Stale" : activity.loading ? "Loading" : "Indexed"}
              </span>
              <UiButton
                onClick={activity.refresh}
                disabled={activity.loading}
                variant="ghost"
                size="sm"
                className="min-h-11 min-w-11 px-3 sm:min-h-9"
                aria-label="Refresh indexed activity"
              >
                Refresh
              </UiButton>
            </>
          ) : undefined
        }
      />

      {!activity.address ? (
        <p className="rounded-xl border border-[#454a54]/55 bg-[#1b1e25]/92 px-4 py-5 text-center text-[13px] text-[#cbbda9]">
          Connect a play wallet to view its activity ledger.
        </p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <UiTabs
              idPrefix="activity-filter"
              sharedPanelId="activity-filter-panel"
              items={tabItems}
              value={filter}
              onChange={setFilter}
              size="sm"
              variant="stone"
              scrollable
              aria-label="Activity filter"
              className="max-w-full rounded-xl border border-[#454a54]/60 bg-[#1b1e25]/95 p-1 [&_[role=tab]]:min-h-11 [&_[role=tab]]:min-w-11 sm:[&_[role=tab]]:min-h-9"
            />
            {onLoadWalletTransfers && (
              <UiButton
                onClick={onLoadWalletTransfers}
                disabled={walletTransfersLoading}
                loading={walletTransfersLoading}
                variant="secondary"
                size="sm"
                className="min-h-11 min-w-11 px-3.5 sm:min-h-9"
                aria-label="Sync wallet transfer history"
              >
                {walletTransfers ? "Sync Transfers" : "Load Transfers"}
              </UiButton>
            )}
          </div>

          <div
            id="activity-filter-panel"
            role="tabpanel"
            aria-labelledby={`activity-filter-tab-${filter}`}
          >
            {activity.error && activity.items === null && filter !== "transfer" ? (
              <div
                role="alert"
                className="flex flex-col items-center justify-center gap-2 rounded-xl border border-amber-400/35 bg-[#1f2229]/95 px-4 py-4 text-center text-xs text-amber-200"
              >
                <span>
                  {activity.error} No indexed activity is shown until a verified response is available.
                </span>
                <UiButton
                  onClick={activity.refresh}
                  disabled={activity.loading}
                  variant="warning"
                  size="sm"
                  className="min-h-11 min-w-11 px-3.5 sm:min-h-9"
                >
                  Retry
                </UiButton>
              </div>
            ) : isInitialActivityLoading || isInitialTransferLoading ? (
              <div role="status" aria-live="polite" aria-busy="true" className="space-y-2 py-2">
                {Array.from({ length: 3 }, (_, index) => (
                  <UiSkeleton key={index} className="h-10 w-full" />
                ))}
              </div>
            ) : (
              <>
                <div className="mb-2.5 flex flex-col gap-1.5 text-xs">
                  <div className="rounded-lg border border-amber-400/30 bg-[#231d15]/92 px-3 py-1.5 text-amber-200">
                    Partial coverage: indexed history starts from indexer activation
                    {activity.indexedThroughBlock !== "0" ? ` (through block ${activity.indexedThroughBlock})` : ""}.
                  </div>
                  {walletTransfers?.dataStatus === "error" ? (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-400/38 bg-[#251316]/95 px-3 py-2 text-red-100"
                    >
                      <span>{walletTransfers.statusMessage ?? "Wallet transfer scan failed."}</span>
                      {onLoadWalletTransfers && (
                        <UiButton
                          onClick={onLoadWalletTransfers}
                          disabled={walletTransfersLoading}
                          loading={walletTransfersLoading}
                          variant="danger"
                          size="xs"
                          className="min-h-11 min-w-11 px-3 sm:min-h-9"
                        >
                          Retry
                        </UiButton>
                      )}
                    </div>
                  ) : walletTransfers ? (
                    <div className="rounded-lg border border-[#454a54]/55 bg-[#1b1e25]/92 px-3 py-1.5 text-[#dfd4c3]">
                      Transfers: {walletTransfers.scanCoverage === "full" ? "Full RPC scan" : "Partial RPC scan"}
                      {walletTransfers.historyRowsTruncated ? " (list capped)" : ""}.
                    </div>
                  ) : (
                    onLoadWalletTransfers && (
                      <div className="rounded-lg border border-[#454a54]/55 bg-[#1b1e25]/92 px-3 py-1.5 text-[#cbbda9]">
                        Wallet deposits &amp; withdrawals not loaded yet — click Load Transfers to include them here.
                      </div>
                    )
                  )}
                </div>

                {isIndexedPartiallyLoading && (
                  <div role="status" aria-live="polite" aria-busy="true" className="mb-2 text-xs text-[#cbbda9]">
                    Loading indexed bets &amp; claims...
                  </div>
                )}

                {isStale && (
                  <div
                    role="alert"
                    className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/35 bg-[#241c13]/95 px-3 py-2 text-xs text-amber-200"
                  >
                    <span>Refresh failed. Showing the last verified indexed activity.</span>
                    <UiButton
                      onClick={activity.refresh}
                      disabled={activity.loading}
                      variant="warning"
                      size="xs"
                      className="min-h-11 min-w-11 px-3 sm:min-h-9"
                    >
                      Retry
                    </UiButton>
                  </div>
                )}

                {unifiedRows.length === 0 ? (
                  <p className="rounded-xl border border-[#454a54]/55 bg-[#1b1e25]/92 px-4 py-5 text-center text-[13px] text-[#cbbda9]">
                    No matching activity found for this wallet yet.
                  </p>
                ) : (
                  <UiTable aria-label="Unified wallet activity ledger" tone="violet" maxHeightClass="max-h-[340px]" className="border-[#454a54]/60 bg-[#15181e]">
                    <table className="w-full text-left">
                      <UiTableHead className="border-[#454a54]/60 bg-[#20242c]">
                        <tr>
                          <th className="px-3 py-2.5">Type</th>
                          <th className="px-3 py-2.5">Epoch / Peer</th>
                          <th className="px-3 py-2.5">Block</th>
                          <th className="px-3 py-2.5 text-right">Amount</th>
                          <th className="px-3 py-2.5 text-right">Tx</th>
                        </tr>
                      </UiTableHead>
                      <UiTableBody className="divide-[#454a54]/35">
                        {unifiedRows.map((row, index) => {
                          const txUrl = getExplorerTxUrl(row.txHash);
                          const amountClass = row.amountTone === "positive"
                            ? "text-emerald-300"
                            : row.amountTone === "negative"
                              ? "text-rose-300"
                              : "text-[#dfd4c3]";
                          return (
                            <UiTableRow
                              key={row.id}
                              index={index}
                              className={index % 2 === 0 ? "bg-[#191c23]" : "bg-[#15181e]"}
                            >
                              <td className="px-3 py-2.5 text-[13px] font-medium text-[#f3ece1]">
                                <span>{row.label}</span>
                              </td>
                              <td className="lore-nums px-3 py-2.5 text-xs tabular-nums text-[#dfd4c3]">
                                {row.detail}
                              </td>
                              <td className="lore-nums whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-[#b4a390]">
                                {row.blockNumber > 0n ? `Block #${row.blockNumber.toString()}` : "—"}
                              </td>
                              <td className={`lore-nums px-3 py-2.5 text-right text-[13px] font-semibold tabular-nums ${amountClass}`}>
                                {row.amountText}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                {txUrl ? (
                                  <a
                                    href={txUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={`lore-nums inline-flex items-center rounded px-1.5 py-0.5 text-xs tabular-nums text-amber-200 transition-colors hover:text-amber-100 ${uiTokens.focusRing}`}
                                    aria-label={`Open transaction ${row.txHash} in explorer`}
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

                {activity.hasMore && filter !== "transfer" && (
                  <UiButton
                    onClick={activity.loadMore}
                    disabled={activity.loading}
                    variant="ghost"
                    size="sm"
                    fullWidth
                    className="mt-2.5 min-h-11 min-w-11 sm:min-h-9"
                  >
                    Load older indexed activity
                  </UiButton>
                )}
              </>
            )}
          </div>
        </>
      )}
    </UiPanel>
  );
});

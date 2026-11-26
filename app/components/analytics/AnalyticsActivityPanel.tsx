"use client";

import React, { useMemo, useState } from "react";
import { useUserActivityHistory } from "../../hooks/useUserActivityHistory";
import type { WalletTransfersSummary } from "../../hooks/useWalletTransfers";
import { getExplorerTxUrl } from "../../lib/explorerLinks";
import { UiButton } from "../ui/UiButton";
import { UiPanel } from "../ui/UiPanel";
import { UiTable, UiTableBody, UiTableHead, UiTableRow } from "../ui/UiTable";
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

  const unifiedRows = useMemo(
    () =>
      buildUnifiedActivityRows({
        activityItems: activity.items,
        transfers: walletTransfers && walletTransfers.dataStatus !== "error" ? walletTransfers.transfers : null,
        filter,
      }),
    [activity.items, filter, walletTransfers],
  );

  return (
    <UiPanel tone="default" padding="md" className="px-4 py-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-white">
            <span className="h-4 w-1 rounded-sm bg-emerald-500" /> Activity ledger
          </h2>
          <p className="mt-1 text-[11px] text-slate-400">
            Durable indexed bets/claims alongside on-chain wallet LINEA transfers.
          </p>
        </div>
        {activity.address && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span role="status" aria-live="polite" aria-busy={activity.loading}
              className={`text-[10px] font-bold uppercase tracking-wider ${isStale ? "text-amber-300" : activity.loading ? "text-violet-300" : "text-emerald-300"}`}>
              {isStale ? "Stale" : activity.loading ? "Loading" : "Indexed"}
            </span>
            <UiButton onClick={activity.refresh} disabled={activity.loading} variant="ghost" size="xs"
              className="h-11 min-w-11 px-2" aria-label="Refresh indexed activity">Refresh</UiButton>
            {onLoadWalletTransfers && (
              <UiButton
                onClick={onLoadWalletTransfers}
                disabled={walletTransfersLoading}
                loading={walletTransfersLoading}
                variant="secondary"
                size="xs"
                className="h-11 px-2.5"
                aria-label="Sync wallet transfer history"
              >
                {walletTransfers ? "Sync Transfers" : "Load Transfers"}
              </UiButton>
            )}
          </div>
        )}
      </div>

      {!activity.address ? (
        <p className="py-3 text-center text-[11px] text-slate-400">Connect a play wallet to view its activity ledger.</p>
      ) : (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Activity filter">
            {FILTER_OPTIONS.map((option) => {
              const active = filter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(option.id)}
                  className={`min-h-8 rounded-lg border px-2.5 text-[10px] font-bold uppercase tracking-wider transition-colors ${
                    active
                      ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                      : "border-white/10 bg-white/4 text-slate-300 hover:border-white/20 hover:text-white"
                  }`}
                >
                  {option.label}
                  {option.id === "transfer" && transferCount > 0 ? ` (${transferCount})` : ""}
                </button>
              );
            })}
          </div>

          {activity.error && activity.items === null && filter !== "transfer" ? (
            <div role="alert" className="py-3 text-center text-[11px] text-amber-200">
              {activity.error} No indexed activity is shown until a verified response is available.
            </div>
          ) : activity.items === null && filter === "indexer" ? (
            <div role="status" aria-live="polite" aria-busy="true" className="space-y-2 py-2">
              {Array.from({ length: 3 }, (_, index) => <div key={index} className="h-10 animate-pulse rounded bg-white/5" />)}
            </div>
          ) : (
            <>
              <div className="mb-2 space-y-1 text-[10px]">
                <div className="rounded border border-amber-400/20 bg-amber-500/8 px-3 py-1.5 text-amber-100">
                  Partial coverage: indexed bets/claims start when indexer support is enabled. Older chain activity is not backfilled.
                  {activity.indexedThroughBlock !== "0" && ` Indexed through block ${activity.indexedThroughBlock}.`}
                </div>
                {walletTransfers?.dataStatus === "error" ? (
                  <div role="alert" className="rounded border border-red-400/25 bg-red-500/10 px-3 py-1.5 text-red-100">
                    {walletTransfers.statusMessage ?? "Wallet transfer scan failed."}
                  </div>
                ) : walletTransfers ? (
                  <div className="rounded border border-sky-400/20 bg-sky-500/8 px-3 py-1.5 text-sky-100">
                    Transfers: {walletTransfers.scanCoverage === "full" ? "Full RPC Transfer scan" : "Partial RPC Transfer scan"}
                    {walletTransfers.historyRowsTruncated ? " (browser list capped)" : ""}.
                  </div>
                ) : onLoadWalletTransfers && (
                  <div className="rounded border border-white/10 bg-white/4 px-3 py-1.5 text-slate-300">
                    Wallet deposits &amp; withdrawals not loaded yet — click Load Transfers to include them here.
                  </div>
                )}
              </div>
              {isStale && <div role="alert" className="mb-2 text-[10px] text-amber-200">Refresh failed. Showing the last verified indexed activity.</div>}
              {unifiedRows.length === 0 ? (
                <p className="py-3 text-center text-[11px] text-slate-400">
                  No matching activity found for this wallet yet.
                </p>
              ) : (
                <UiTable aria-label="Unified wallet activity ledger" tone="violet" maxHeightClass="max-h-[260px]">
                  <table className="w-full text-left">
                    <UiTableHead><tr><th className="px-3 py-2">Type</th><th className="px-3 py-2">Epoch / Peer</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2 text-right">Tx</th></tr></UiTableHead>
                    <UiTableBody>{unifiedRows.map((row, index) => {
                      const txUrl = getExplorerTxUrl(row.txHash);
                      const amountClass = row.amountTone === "positive"
                        ? "text-emerald-300"
                        : row.amountTone === "negative"
                          ? "text-rose-300"
                          : "text-slate-200";
                      return <UiTableRow key={row.id} index={index}>
                        <td className="px-3 py-2 text-[11px] text-white">
                          <span>{row.label}</span>
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-300">{row.detail}</td>
                        <td className={`px-3 py-2 text-right font-mono text-[11px] ${amountClass}`}>{row.amountText}</td>
                        <td className="px-3 py-2 text-right">{txUrl ? <a href={txUrl} target="_blank" rel="noopener noreferrer" className="font-mono text-[11px] text-violet-300 hover:text-violet-200" aria-label={`Open transaction ${row.txHash} in explorer`}>{row.txHash.slice(0, 6)}...{row.txHash.slice(-4)}</a> : "-"}</td>
                      </UiTableRow>;
                    })}</UiTableBody>
                  </table>
                </UiTable>
              )}
              {activity.hasMore && filter !== "transfer" && (
                <UiButton onClick={activity.loadMore} disabled={activity.loading} variant="ghost" size="xs" fullWidth className="mt-2 min-h-11">
                  Load older indexed activity
                </UiButton>
              )}
            </>
          )}
        </>
      )}
    </UiPanel>
  );
});

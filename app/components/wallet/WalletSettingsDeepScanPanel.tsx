"use client";

import React, { useCallback } from "react";
import type { UnclaimedWin } from "../../lib/types";
import { formatLineaWeiAmountDisplay } from "../../lib/tokenAmountMath";
import { UiButton } from "../ui/UiButton";
import { UiPanel } from "../ui/UiPanel";

interface WalletSettingsDeepScanPanelProps {
  deepScanWins: UnclaimedWin[] | null;
  deepScanScanning: boolean;
  deepScanClaiming: boolean;
  deepScanProgress: string;
  onDeepScan: () => void;
  onDeepScanStop: () => void;
  onDeepClaimOne: (epochId: string) => void;
  onDeepClaimAll: () => void;
}

export const WalletSettingsDeepScanPanel = React.memo(function WalletSettingsDeepScanPanel({
  deepScanWins,
  deepScanScanning,
  deepScanClaiming,
  deepScanProgress,
  onDeepScan,
  onDeepScanStop,
  onDeepClaimOne,
  onDeepClaimAll,
}: WalletSettingsDeepScanPanelProps) {
  const hasWins = Boolean(deepScanWins && deepScanWins.length > 0 && !deepScanScanning);
  const panelTone = hasWins ? "success" : deepScanScanning ? "warning" : "default";
  const headerColorClass = hasWins
    ? "text-emerald-300"
    : deepScanScanning
      ? "text-amber-300"
      : "text-slate-200";

  return (
    <UiPanel tone={panelTone} className="animate-slide-up" style={{ animationDelay: "0.25s" }}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className={`text-[11px] ${headerColorClass} font-bold uppercase tracking-widest flex items-center gap-1.5`}>
          <svg aria-hidden="true" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          Deep Reward Scan
        </div>
        {deepScanWins && deepScanWins.length > 0 && !deepScanScanning && (
          <UiButton
            onClick={onDeepClaimAll}
            disabled={deepScanClaiming}
            variant="success"
            size="xs"
            uppercase
            loading={deepScanClaiming}
            className="min-h-8 font-bold text-[10px]"
          >
            {deepScanClaiming ? "Claiming..." : `Claim All (${deepScanWins.length})`}
          </UiButton>
        )}
      </div>
      <p className="text-[11px] text-slate-400 mb-3">
        Recovery scan for older rewards. It walks historical epochs in bounded batches and can be stopped any time.
      </p>

      {deepScanWins === null && !deepScanScanning ? (
        <UiButton onClick={onDeepScan} variant="secondary" size="md" uppercase fullWidth className="min-h-11 text-[11px]">
          Start Recovery Scan
        </UiButton>
      ) : deepScanScanning ? (
        <div role="status" aria-live="polite" aria-busy="true" className="space-y-2">
          <div className="flex items-center gap-2">
            <svg aria-hidden="true" className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            <span className="lore-nums tabular-nums text-[11px] text-slate-300 font-mono">{deepScanProgress}</span>
          </div>
          <UiButton onClick={onDeepScanStop} variant="danger" size="sm" uppercase fullWidth className="min-h-11 text-[11px]">
            Stop Scan
          </UiButton>
        </div>
      ) : deepScanWins && deepScanWins.length > 0 ? (
        <div className="space-y-2">
          <div className="lore-nums tabular-nums text-[11px] text-slate-400 font-mono">{deepScanProgress}</div>
          <div className="max-h-[160px] overflow-y-auto rounded-lg border border-emerald-500/20 divide-y divide-white/4">
            {deepScanWins.map((win) => (
              <DeepScanWinRow
                key={win.epoch}
                amountWei={win.amountWei}
                deepScanClaiming={deepScanClaiming}
                epoch={win.epoch}
                onDeepClaimOne={onDeepClaimOne}
              />
            ))}
          </div>
        </div>
      ) : deepScanWins !== null ? (
        <div className="space-y-2">
          <div className="lore-nums tabular-nums text-[11px] text-slate-400 font-mono">{deepScanProgress}</div>
          <div role="status" aria-live="polite" className="flex items-center justify-center gap-1.5 py-2 text-slate-300">
            <svg aria-hidden="true" className="w-3.5 h-3.5 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span className="text-[11px] uppercase font-bold tracking-widest">All rewards claimed</span>
          </div>
          <UiButton onClick={onDeepScan} variant="ghost" size="sm" uppercase fullWidth className="min-h-11 text-[11px]">
            Scan Again
          </UiButton>
        </div>
      ) : null}
    </UiPanel>
  );
});

const DeepScanWinRow = React.memo(function DeepScanWinRow({
  epoch,
  amountWei,
  deepScanClaiming,
  onDeepClaimOne,
}: {
  epoch: string;
  amountWei: string;
  deepScanClaiming: boolean;
  onDeepClaimOne: (epochId: string) => void;
}) {
  const handleClaim = useCallback(() => {
    onDeepClaimOne(epoch);
  }, [epoch, onDeepClaimOne]);

  return (
    <div className="flex items-center justify-between px-3 py-2 hover:bg-white/2">
      <div className="flex flex-col">
        <span className="lore-nums tabular-nums text-[10px] text-emerald-300/80 font-bold uppercase tracking-wider">Epoch #{epoch}</span>
        <span className="lore-nums tabular-nums text-xs font-bold text-emerald-400">{formatLineaWeiAmountDisplay(amountWei, 2)} LINEA</span>
      </div>
      <UiButton
        onClick={handleClaim}
        disabled={deepScanClaiming}
        variant="success"
        size="xs"
        uppercase
        className="min-h-9 text-[10px]"
      >
        Claim
      </UiButton>
    </div>
  );
});

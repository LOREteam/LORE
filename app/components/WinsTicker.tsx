"use client";

import { memo } from "react";
import type { RecentWin } from "../hooks/useRecentWins";
import { formatDecimalTextFixed, formatScaledUnitsFixed } from "../lib/balanceFormatting";

const MAX_VISIBLE_FEED_WINS = 10;

function shortenAddr(addr: string) {
  return addr.slice(0, 6) + "\u2026" + addr.slice(-4);
}

function jackpotLabel(kind: RecentWin["jackpotKind"]) {
  if (kind === "daily-weekly") return "S+G";
  if (kind === "daily") return "Surge";
  if (kind === "weekly") return "Grand";
  return null;
}

function trimFixedDecimalText(value: string): string {
  return value.replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}

function normalizeDecimalText(value: string): string | null {
  const trimmed = value.trim();
  return /^\d+(?:\.\d+)?$/.test(trimmed) ? trimmed : null;
}

function isDecimalAtLeast(value: string, threshold: number): boolean {
  const whole = value.split(".")[0]?.replace(/^0+(?=\d)/, "") || "0";
  const thresholdText = String(threshold);
  if (whole.length !== thresholdText.length) return whole.length > thresholdText.length;
  return whole >= thresholdText;
}

function divideDecimalTextFixed(value: string, divisor: number, fractionDigits: number): string {
  const [wholeRaw, fractionalRaw = ""] = value.split(".");
  const whole = wholeRaw.replace(/^0+(?=\d)/, "") || "0";
  const sourceScale = 10n ** BigInt(fractionalRaw.length);
  const scaledValue = BigInt(`${whole}${fractionalRaw}` || "0");
  const outputScale = 10n ** BigInt(fractionDigits);
  const denominator = sourceScale * BigInt(divisor);
  let scaledOutput = (scaledValue * outputScale) / denominator;
  const remainder = (scaledValue * outputScale) % denominator;
  if (remainder * 2n >= denominator) scaledOutput += 1n;
  return formatScaledUnitsFixed(scaledOutput, fractionDigits);
}

function compactAmount(amount: string) {
  const normalized = normalizeDecimalText(amount);
  if (normalized === null) return amount;
  if (isDecimalAtLeast(normalized, 1_000_000)) {
    return `${divideDecimalTextFixed(normalized, 1_000_000, isDecimalAtLeast(normalized, 10_000_000) ? 0 : 1)}M`;
  }
  if (isDecimalAtLeast(normalized, 1_000)) {
    return `${divideDecimalTextFixed(normalized, 1_000, isDecimalAtLeast(normalized, 100_000) ? 0 : 1)}K`;
  }
  return trimFixedDecimalText(formatDecimalTextFixed(normalized, 2) ?? amount);
}

function WinItem({ w }: { w: RecentWin }) {
  const jackpot = jackpotLabel(w.jackpotKind);
  const userLabel = shortenAddr(w.user);
  const chipClass = jackpot
    ? "border-amber-400/50 bg-[#2a2015]/94"
    : "border-[#454a54]/50 bg-[#1b1d21]/94";

  return (
    <span
      className={`chain-feed-chip flex h-6 max-w-[calc(100vw-3.5rem)] sm:max-w-[19.5rem] shrink-0 items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-lg border px-2 font-sans leading-none ${chipClass}`}
      title={`Epoch #${w.epoch}, +${w.amount} LINEA, ${userLabel}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${jackpot ? "bg-amber-300" : "bg-emerald-400"}`} />
      <span className="lore-nums min-w-0 max-w-[4.75rem] shrink truncate text-xs font-semibold text-[#f3ece1]">
        #{w.epoch}
      </span>
      {w.tileId && (
        <span className="lore-nums shrink-0 text-xs font-semibold text-amber-200">
          T{w.tileId}
        </span>
      )}
      <span className="lore-nums min-w-0 shrink truncate text-xs font-bold tabular-nums text-emerald-300">
        +{compactAmount(w.amount)}
      </span>
      <span className="shrink-0 text-xs font-medium text-[#dfd4c3]">LINEA</span>
      <span className="hidden shrink-0 lore-nums text-xs font-medium text-[#e5d8c5] sm:inline">{userLabel}</span>
      {jackpot && (
        <span className="shrink-0 rounded bg-amber-500/25 px-1.5 py-0.5 text-[11px] font-bold text-amber-100">
          {jackpot}
        </span>
      )}
    </span>
  );
}

export const WinsTicker = memo(function WinsTicker({
  wins,
  reducedMotion = false,
  emptyLabel,
}: {
  wins: RecentWin[];
  reducedMotion?: boolean;
  emptyLabel?: string;
}) {
  const visibleWins = wins.slice(0, MAX_VISIBLE_FEED_WINS);

  return (
    <div
      className={`chain-feed relative flex h-7 w-full items-center self-center leading-none ${
        reducedMotion
          ? "overflow-x-auto overflow-y-hidden no-scrollbar"
          : "overflow-x-auto overflow-y-hidden no-scrollbar sm:overflow-hidden"
      }`}
    >
      {visibleWins.length > 0 ? (
        reducedMotion ? (
          <div className="flex min-w-max items-center gap-1.5 whitespace-nowrap pl-2.5 pr-2">
            {visibleWins.map((w, i) => (
              <WinItem key={`ticker-static-${w.epoch}-${w.user}-${i}`} w={w} />
            ))}
          </div>
        ) : (
          <>
            <div className="flex min-w-max items-center gap-1.5 whitespace-nowrap pl-2.5 pr-2 sm:hidden">
              {visibleWins.map((w, i) => (
                <WinItem key={`ticker-mobile-${w.epoch}-${w.user}-${i}`} w={w} />
              ))}
            </div>
            <div className="hidden min-w-max items-center gap-1.5 whitespace-nowrap pl-1 pr-2 sm:flex animate-ticker">
              {[...visibleWins, ...visibleWins].map((w, i) => (
                <WinItem key={`ticker-${i < visibleWins.length ? "a" : "b"}-${w.epoch}-${w.user}-${i}`} w={w} />
              ))}
            </div>
          </>
        )
      ) : (
        <span className="lore-display lore-stone-text inline-flex items-center gap-2 pl-2.5 pr-2.5 leading-none whitespace-nowrap text-[11.5px] font-semibold tracking-[0.04em] text-[#e6d5b8]">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-300/85" aria-hidden="true" />
          {emptyLabel ?? <>Waiting for winners&hellip;</>}
        </span>
      )}
    </div>
  );
});

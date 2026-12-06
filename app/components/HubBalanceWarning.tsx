"use client";

import React from "react";

interface HubBalanceWarningProps {
  lowEthBalance: boolean;
  lowTokenBalance: boolean;
  onDismiss: () => void;
}

export function HubBalanceWarning({
  lowEthBalance,
  lowTokenBalance,
  onDismiss,
}: HubBalanceWarningProps) {
  if (!lowEthBalance && !lowTokenBalance) return null;

  return (
    <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-red-400/45 bg-[#261317]/95 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide text-red-100 shadow-[0_6px_16px_rgba(0,0,0,0.45)] sm:py-2 sm:text-xs sm:tracking-wider">
      <div className="flex min-w-0 items-center gap-2">
        <span aria-hidden="true" className="text-base leading-none text-amber-200">!</span>
        <span className="leading-tight wrap-break-word">
          {lowEthBalance && lowTokenBalance
            ? "Privy: low ETH (gas) & LINEA token"
            : lowEthBalance
              ? "Privy: low ETH - not enough for gas"
              : "Privy: low LINEA token balance"}
        </span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss warning"
        className="flex min-h-11 min-w-11 sm:min-h-8 sm:min-w-8 shrink-0 items-center justify-center rounded-md text-sm leading-none text-red-100 transition-colors hover:bg-red-400/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85"
      >
        x
      </button>
    </div>
  );
}

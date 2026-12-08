"use client";

import React from "react";
import { HubBalanceWarning } from "./HubBalanceWarning";
import { PageTabPanels } from "./PageTabPanels";
import type { AnalyticsContainerProps } from "./AnalyticsContainer";
import type { HubContent } from "./HubContent";
import type { Leaderboards } from "./Leaderboards";
import type { LeaderboardsContainerProps } from "./LeaderboardsContainer";
import type { SeasonXpClaimItem } from "./RewardsXpPanel";

interface PageTabContentProps {
  activeTab: string;
  analyticsProps: AnalyticsContainerProps;
  hubProps: React.ComponentProps<typeof HubContent>;
  leaderboardsProps: LeaderboardsContainerProps & Partial<React.ComponentProps<typeof Leaderboards>>;
  rewardsProps?: {
    walletAddress?: string | null;
    onClaimSeasonReward?: (claim: SeasonXpClaimItem) => Promise<`0x${string}` | void>;
  };
  lowEthBalance: boolean;
  lowTokenBalance: boolean;
  balanceWarningDismissed: boolean;
  onDismissBalanceWarning: () => void;
  wrongNetwork?: boolean;
  targetChainName?: string;
  isSwitchingNetwork?: boolean;
  onSwitchNetwork?: () => void;
  demoMode?: boolean;
}

export const PageTabContent = React.memo(function PageTabContent({
  activeTab,
  analyticsProps,
  hubProps,
  leaderboardsProps,
  rewardsProps,
  lowEthBalance,
  lowTokenBalance,
  balanceWarningDismissed,
  onDismissBalanceWarning,
  wrongNetwork = false,
  targetChainName = "Linea",
  isSwitchingNetwork = false,
  onSwitchNetwork,
  demoMode = false,
}: PageTabContentProps) {
  const showHubBalanceWarning =
    activeTab === "hub" && !demoMode && !balanceWarningDismissed && (lowEthBalance || lowTokenBalance);

  return (
    <>
      {wrongNetwork && (
        <div
          role="alert"
          data-testid="wrong-network-banner"
          className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/12 px-3 py-2 text-xs font-semibold text-amber-200"
        >
          <span className="leading-tight">
            Connected wallet is on the wrong network. Switch to <span className="font-bold text-amber-100">{targetChainName}</span> to place bets or claim rewards.
          </span>
          {onSwitchNetwork && (
            <button
              type="button"
              onClick={onSwitchNetwork}
              disabled={isSwitchingNetwork}
              className="inline-flex min-h-11 sm:min-h-8 shrink-0 items-center justify-center rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-amber-100 transition-colors hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              {isSwitchingNetwork ? "Switching..." : `Switch to ${targetChainName}`}
            </button>
          )}
        </div>
      )}
      {showHubBalanceWarning && (
        <HubBalanceWarning
          lowEthBalance={lowEthBalance}
          lowTokenBalance={lowTokenBalance}
          onDismiss={onDismissBalanceWarning}
        />
      )}

      <PageTabPanels
        activeTab={activeTab}
        analyticsProps={analyticsProps}
        hubProps={hubProps}
        leaderboardsProps={leaderboardsProps}
        rewardsProps={rewardsProps}
      />
    </>
  );
});

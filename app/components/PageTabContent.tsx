"use client";

import React from "react";
import { HubBalanceWarning } from "./HubBalanceWarning";
import { PageTabPanels } from "./PageTabPanels";
import type { Analytics } from "./Analytics";
import type { HubContent } from "./HubContent";
import type { Leaderboards } from "./Leaderboards";
import type { SeasonXpClaimItem } from "./RewardsXpPanel";

interface PageTabContentProps {
  activeTab: string;
  analyticsProps: React.ComponentProps<typeof Analytics>;
  hubProps: React.ComponentProps<typeof HubContent>;
  leaderboardsProps: React.ComponentProps<typeof Leaderboards>;
  rewardsProps?: {
    walletAddress?: string | null;
    onClaimSeasonReward?: (claim: SeasonXpClaimItem) => Promise<`0x${string}` | void>;
  };
  lowEthBalance: boolean;
  lowTokenBalance: boolean;
  balanceWarningDismissed: boolean;
  onDismissBalanceWarning: () => void;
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
}: PageTabContentProps) {
  const showHubBalanceWarning =
    activeTab === "hub" && !balanceWarningDismissed && (lowEthBalance || lowTokenBalance);

  return (
    <>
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

"use client";

import React from "react";
import { useLeaderboards } from "../hooks/useLeaderboards";
import { shouldEnableLeaderboards } from "../hooks/usePageAncillaryData";
import { Leaderboards } from "./Leaderboards";

export interface LeaderboardsContainerProps {
  activeTab?: string;
  isPageVisible?: boolean;
  walletAddress?: string | null;
}

export const LeaderboardsContainer = React.memo(function LeaderboardsContainer({
  activeTab = "leaderboards",
  isPageVisible = true,
  walletAddress,
}: LeaderboardsContainerProps) {
  const {
    data,
    loading,
    error,
    refetch,
  } = useLeaderboards(shouldEnableLeaderboards(activeTab, isPageVisible));

  return (
    <Leaderboards
      data={data}
      loading={loading}
      error={error}
      refetch={refetch}
      walletAddress={walletAddress}
    />
  );
});

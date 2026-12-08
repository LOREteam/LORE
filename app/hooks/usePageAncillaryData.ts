"use client";

import { useMemo } from "react";
import { useRecentWins } from "./useRecentWins";
import type { RecentWin } from "./useRecentWins";

interface UsePageAncillaryDataOptions {
  initialRecentWins?: RecentWin[];
}

export function shouldEnableLeaderboards(activeTab: string, isPageVisible: boolean) {
  return activeTab === "leaderboards" && isPageVisible;
}

export function usePageAncillaryData({
  initialRecentWins = [],
}: UsePageAncillaryDataOptions) {
  const recentWins = useRecentWins(initialRecentWins);

  return useMemo(
    () => ({
      recentWins,
    }),
    [recentWins],
  );
}

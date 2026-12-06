"use client";

import { useMemo } from "react";
import { createZeroTileUserCounts } from "./useGameData.helpers";

const ZERO_TILE_USER_COUNTS = Object.freeze(createZeroTileUserCounts()) as unknown as number[];

interface UseGameTileUserCountsOptions {
  gridDisplayEpochBigInt: bigint | null;
  liveGrid: boolean;
  serverStateMatchesGrid: boolean;
  fallbackTileUserCounts?: number[] | null;
}

export function useGameTileUserCounts({
  gridDisplayEpochBigInt,
  liveGrid,
  serverStateMatchesGrid,
  fallbackTileUserCounts,
}: UseGameTileUserCountsOptions) {
  const tileUserCounts = useMemo(() => {
    if (!gridDisplayEpochBigInt || !liveGrid || !serverStateMatchesGrid || !fallbackTileUserCounts) {
      return ZERO_TILE_USER_COUNTS;
    }
    return fallbackTileUserCounts;
  }, [fallbackTileUserCounts, gridDisplayEpochBigInt, liveGrid, serverStateMatchesGrid]);

  return {
    tileUserCounts,
  };
}

"use client";

import { useEffect, useMemo, useRef, useState } from "react";

interface UsePageEpochPresentationOptions {
  actualCurrentEpoch: bigint | null | undefined;
  gridDisplayEpoch: string | null | undefined;
  isRevealing: boolean;
  liveStateReady: boolean;
  selectedTiles: number[];
  selectedTilesEpoch: string | null;
  timeLeft: number;
  blocksLeft?: number | null;
  visualEpoch: unknown;
}

export function usePageEpochPresentation({
  actualCurrentEpoch,
  gridDisplayEpoch,
  isRevealing,
  liveStateReady,
  selectedTiles,
  selectedTilesEpoch,
  timeLeft,
  blocksLeft = null,
  visualEpoch,
}: UsePageEpochPresentationOptions) {
  const [revealJustEnded, setRevealJustEnded] = useState(false);
  const prevRevealRef = useRef(false);

  useEffect(() => {
    const wasRevealing = prevRevealRef.current;
    prevRevealRef.current = isRevealing;
    if (wasRevealing && !isRevealing) {
      setRevealJustEnded(true);
      const timeoutId = setTimeout(() => setRevealJustEnded(false), 2000);
      return () => clearTimeout(timeoutId);
    }
  }, [isRevealing]);

  const roundEnded = blocksLeft != null ? blocksLeft === 0 : timeLeft === 0;
  const isAnalyzing =
    liveStateReady && roundEnded && !isRevealing && Boolean(visualEpoch) && !revealJustEnded;

  const showSelectionOnGrid =
    !isRevealing &&
    actualCurrentEpoch != null &&
    gridDisplayEpoch != null &&
    gridDisplayEpoch === actualCurrentEpoch.toString();

  const gridSelectedTiles = useMemo(() => {
    if (!showSelectionOnGrid) return [];
    if (selectedTilesEpoch && gridDisplayEpoch !== selectedTilesEpoch) return [];
    return selectedTiles;
  }, [gridDisplayEpoch, selectedTiles, selectedTilesEpoch, showSelectionOnGrid]);

  return useMemo(
    () => ({
      gridSelectedTiles,
      isAnalyzing,
      showSelectionOnGrid,
    }),
    [gridSelectedTiles, isAnalyzing, showSelectionOnGrid],
  );
}

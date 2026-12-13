"use client";

import { useMemo } from "react";
import type { PollPhase } from "./useGameEpochPresentation";

interface UseGamePollingConfigOptions {
  isPageVisible: boolean;
  pollPhase: PollPhase;
  liveGrid: boolean;
  autoMineSessionActive: boolean;
  isRevealing: boolean;
}

export type PollingIntervalSetting = number | false;

export function getGamePollingIntervals({
  isPageVisible,
  pollPhase,
  liveGrid,
  autoMineSessionActive,
  isRevealing,
}: UseGamePollingConfigOptions): {
  epochInterval: PollingIntervalSetting;
  epochEndInterval: PollingIntervalSetting;
  liveGridInterval: PollingIntervalSetting;
  liveUserBetsInterval: PollingIntervalSetting;
  gridEpochInterval: PollingIntervalSetting;
} {
  // T-41: Disable background RPC polling completely on hidden tabs unless Auto-Miner is running.
  if (!isPageVisible && !autoMineSessionActive) {
    return {
      epochInterval: false,
      epochEndInterval: false,
      liveGridInterval: false,
      liveUserBetsInterval: false,
      gridEpochInterval: false,
    };
  }

  const epochInterval: PollingIntervalSetting = isPageVisible
    ? pollPhase === "fast"
      ? 1200
      : pollPhase === "medium"
        ? 2500
        : 5000
    : 20_000;
  const epochEndInterval: PollingIntervalSetting = isPageVisible
    ? (pollPhase === "fast" ? 1800 : 6000)
    : 20_000;
  // T-48: Pause Hub grid polling on non-Hub tabs when Auto-Miner is inactive (preserving SPA shell).
  const liveGridInterval: PollingIntervalSetting = liveGrid
    ? autoMineSessionActive
      ? 1000
      : 3000
    : autoMineSessionActive
      ? 30_000
      : false;
  const liveUserBetsInterval: PollingIntervalSetting = liveGrid
    ? autoMineSessionActive
      ? 1000
      : 3000
    : autoMineSessionActive
      ? 30_000
      : false;
  const gridEpochInterval: PollingIntervalSetting = !liveGrid && !autoMineSessionActive
    ? false
    : isPageVisible
      ? (isRevealing ? 1500 : autoMineSessionActive ? 1000 : pollPhase === "fast" ? 1500 : 5000)
      : 20_000;

  return {
    epochInterval,
    epochEndInterval,
    liveGridInterval,
    liveUserBetsInterval,
    gridEpochInterval,
  };
}

export function useGamePollingConfig({
  isPageVisible,
  pollPhase,
  liveGrid,
  autoMineSessionActive,
  isRevealing,
}: UseGamePollingConfigOptions) {
  return useMemo(() => getGamePollingIntervals({
    isPageVisible,
    pollPhase,
    liveGrid,
    autoMineSessionActive,
    isRevealing,
  }), [autoMineSessionActive, isPageVisible, isRevealing, liveGrid, pollPhase]);
}

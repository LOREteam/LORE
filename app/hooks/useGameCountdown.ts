"use client";

import { useEffect, useRef } from "react";
import { computePollPhase, type PollPhase } from "./useGameEpochPresentation";

interface UseGameCountdownOptions {
  effectiveEpochEndTime?: bigint;
  hasBlockCountdown?: boolean;
  liveContractReadsEnabled?: boolean;
  liveStateReady: boolean;
  isRevealing: boolean;
  visualEpoch: string | null;
  lockedGridEpoch: string | null;
  setLockedGridEpoch: (value: string | null) => void;
  refetchEpoch: () => void;
  refetchGridEpochData: () => void;
  refetchEpochEndTime: () => void;
  setTimeLeft: (value: number) => void;
  setPollPhase: (value: PollPhase) => void;
}

const MAX_SAFE_EPOCH_END_SECONDS = BigInt(Math.floor(Number.MAX_SAFE_INTEGER / 1000));

export function normalizeEpochEndMs(epochEndTime?: bigint): number | null {
  if (!epochEndTime || epochEndTime < 0n || epochEndTime > MAX_SAFE_EPOCH_END_SECONDS) return null;
  const endMs = Number(epochEndTime) * 1000;
  return Number.isSafeInteger(endMs) ? endMs : null;
}

export function shouldTriggerZeroCountdownRefetch({
  nextTimeLeft,
  liveContractReadsEnabled,
  isRevealing,
  isPageVisible,
  nowMs,
  lastRetryAtMs,
  retryIntervalMs = 5_000,
}: {
  nextTimeLeft: number;
  liveContractReadsEnabled: boolean;
  isRevealing: boolean;
  isPageVisible: boolean;
  nowMs: number;
  lastRetryAtMs: number;
  retryIntervalMs?: number;
}): boolean {
  return (
    nextTimeLeft === 0 &&
    liveContractReadsEnabled &&
    !isRevealing &&
    isPageVisible &&
    nowMs - lastRetryAtMs >= retryIntervalMs
  );
}

export function useGameCountdown({
  effectiveEpochEndTime,
  hasBlockCountdown = false,
  liveContractReadsEnabled = true,
  liveStateReady,
  isRevealing,
  visualEpoch,
  lockedGridEpoch,
  setLockedGridEpoch,
  refetchEpoch,
  refetchGridEpochData,
  refetchEpochEndTime,
  setTimeLeft,
  setPollPhase,
}: UseGameCountdownOptions) {
  const timeLeftRef = useRef(0);
  const lastPublishedTimeLeftRef = useRef<number | null>(null);
  const lastPublishedPollPhaseRef = useRef<PollPhase | null>(null);
  const didRefetchAtZeroRef = useRef(false);
  const lastZeroRetryAtRef = useRef(0);

  // Single ref container for props that change frequently, avoids stale closures
  // while keeping the code DRY and reducing individual ref bookkeeping.
  const latestRef = useRef({
    hasBlockCountdown,
    liveContractReadsEnabled,
    isRevealing,
    visualEpoch,
    lockedGridEpoch,
    refetchEpoch,
    refetchGridEpochData,
    refetchEpochEndTime,
  });
  latestRef.current = {
    hasBlockCountdown,
    liveContractReadsEnabled,
    isRevealing,
    visualEpoch,
    lockedGridEpoch,
    refetchEpoch,
    refetchGridEpochData,
    refetchEpochEndTime,
  };

  useEffect(() => {
    if (!liveStateReady || !effectiveEpochEndTime) {
      timeLeftRef.current = 0;
      if (lastPublishedTimeLeftRef.current !== 0) {
        lastPublishedTimeLeftRef.current = 0;
        setTimeLeft(0);
      }
      if (!latestRef.current.hasBlockCountdown && lastPublishedPollPhaseRef.current !== "slow") {
        lastPublishedPollPhaseRef.current = "slow";
        setPollPhase("slow");
      }
      return;
    }

    const updateTimeLeft = () => {
      const endMs = normalizeEpochEndMs(effectiveEpochEndTime);
      if (endMs === null) {
        timeLeftRef.current = 0;
        lastPublishedTimeLeftRef.current = 0;
        lastPublishedPollPhaseRef.current = "slow";
        setTimeLeft(0);
        setPollPhase("slow");
        return;
      }
      const now = Date.now();
      const nextTimeLeft = endMs > now ? Math.floor((endMs - now) / 1000) : 0;
      const previousTimeLeft = timeLeftRef.current;
      timeLeftRef.current = nextTimeLeft;
      // When live block countdown drives the UI, suppress redundant 1-Hz React state
      // churn above 10s while preserving initial round sync, final-10s tick audio, and 0s fallback.
      const blockCountdownActive = latestRef.current.hasBlockCountdown;
      const shouldPublishTimeLeft =
        !blockCountdownActive ||
        nextTimeLeft <= 10 ||
        lastPublishedTimeLeftRef.current === null ||
        lastPublishedTimeLeftRef.current <= 10;
      if (shouldPublishTimeLeft && lastPublishedTimeLeftRef.current !== nextTimeLeft) {
        lastPublishedTimeLeftRef.current = nextTimeLeft;
        setTimeLeft(nextTimeLeft);
      }

      if (!latestRef.current.hasBlockCountdown) {
        const previousPhase = computePollPhase(previousTimeLeft);
        const nextPhase = computePollPhase(nextTimeLeft);
        if (previousPhase !== nextPhase || lastPublishedPollPhaseRef.current !== nextPhase) {
          lastPublishedPollPhaseRef.current = nextPhase;
          setPollPhase(nextPhase);
        }
      }

      if (nextTimeLeft === 0 && previousTimeLeft > 0) {
        didRefetchAtZeroRef.current = false;
      }
      if (nextTimeLeft === 0 && !didRefetchAtZeroRef.current) {
        didRefetchAtZeroRef.current = true;
        lastZeroRetryAtRef.current = now;
        const {
          liveContractReadsEnabled: directReadsEnabled,
          isRevealing: rev,
          visualEpoch: ve,
          lockedGridEpoch: lge,
        } = latestRef.current;
        if (ve && !lge && !rev) {
          setLockedGridEpoch(ve);
        }
        // T-41: When block-based countdown drives the round, useGameData handles block-zero refetch
        // so we avoid firing duplicate zero-boundary RPC bursts from both timers.
        if (directReadsEnabled && !latestRef.current.hasBlockCountdown) {
          latestRef.current.refetchEpoch();
          latestRef.current.refetchGridEpochData();
          latestRef.current.refetchEpochEndTime();
        }
      } else if (
        !latestRef.current.hasBlockCountdown &&
        shouldTriggerZeroCountdownRefetch({
          nextTimeLeft,
          liveContractReadsEnabled: latestRef.current.liveContractReadsEnabled,
          isRevealing: latestRef.current.isRevealing,
          isPageVisible: typeof document === "undefined" || !document.hidden,
          nowMs: now,
          lastRetryAtMs: lastZeroRetryAtRef.current,
        })
      ) {
        lastZeroRetryAtRef.current = now;
        latestRef.current.refetchEpoch();
        latestRef.current.refetchGridEpochData();
        latestRef.current.refetchEpochEndTime();
      }
    };

    updateTimeLeft();
    const intervalId = setInterval(updateTimeLeft, 1000);
    return () => clearInterval(intervalId);
  }, [effectiveEpochEndTime, liveStateReady, setLockedGridEpoch, setPollPhase, setTimeLeft]);
}

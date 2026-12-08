"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import type { MutableRefObject } from "react";
import { log } from "../lib/logger";
import type { AutoMinePhase } from "./useMining.types";
import type { createAutoMineRuntimeController } from "../lib/mining/autoMineRuntimeController";

declare global {
  interface Window {
    __loreAutoMineRestoreAt?: number;
    __loreAutoMineRestoreFingerprint?: string;
  }
}

export interface RunAutoMiningParams {
  betStr: string;
  blocks: number;
  rounds: number;
  startRoundIndex?: number;
  lastPlacedEpoch?: bigint | null;
}

export function shouldSkipAutoMineRestore(explicitStartsInFlight: number, runtimeActive: boolean): boolean {
  return explicitStartsInFlight > 0 || runtimeActive;
}

interface UseMiningLifecycleOptions {
  autoMineRef: MutableRefObject<boolean>;
  autoResumeRequestedRef: MutableRefObject<boolean>;
  clearScheduledRefetch: () => void;
  autoMinePhase: AutoMinePhase;
  runtimeController: ReturnType<typeof createAutoMineRuntimeController>;
  getPreferredActorAddress: () => string | null;
  hasPreferredActor: boolean;
  isAutoMining: boolean;
  publicClientReady: boolean;
  readOnlyReason?: string | null;
  wrongNetwork?: boolean;
  restoreAttemptedRef: MutableRefObject<boolean>;
  runAutoMining: (params: RunAutoMiningParams) => Promise<void>;
  sessionExpiredErrorRef: MutableRefObject<boolean>;
  activateAutoMineUi: (options: {
    phase: Extract<AutoMinePhase, "starting" | "restoring" | "running">;
    params: { betStr: string; blocks: number; rounds: number };
    progress?: string | null;
  }) => void;
  deactivateAutoMineUi: (options?: {
    phase?: Extract<AutoMinePhase, "idle" | "retry-wait" | "session-expired">;
    progress?: string | null;
  }) => void;
}

export function useMiningLifecycle({
  autoMineRef,
  autoResumeRequestedRef,
  clearScheduledRefetch,
  autoMinePhase,
  runtimeController,
  getPreferredActorAddress,
  hasPreferredActor,
  isAutoMining,
  publicClientReady,
  readOnlyReason = null,
  wrongNetwork = false,
  restoreAttemptedRef,
  runAutoMining,
  sessionExpiredErrorRef,
  activateAutoMineUi,
  deactivateAutoMineUi,
}: UseMiningLifecycleOptions) {
  const runAutoMiningRef = useRef(runAutoMining);
  const explicitStartsInFlightRef = useRef(0);
  const resumeBlockersRef = useRef({ readOnlyReason, wrongNetwork });
  resumeBlockersRef.current = { readOnlyReason, wrongNetwork };
  const clearRestoreMarker = useCallback(() => {
    if (typeof window === "undefined") return;
    window.__loreAutoMineRestoreFingerprint = undefined;
    window.__loreAutoMineRestoreAt = undefined;
  }, []);

  useEffect(() => {
    runAutoMiningRef.current = runAutoMining;
  }, [runAutoMining]);

  const restoreSavedSession = useCallback(
    async () => {
      if (shouldSkipAutoMineRestore(explicitStartsInFlightRef.current, autoMineRef.current)) {
        log.info("AutoMine", "restore skipped - explicit run is already starting or active");
        return;
      }
      const restoreResult = runtimeController.readRestorableRun(getPreferredActorAddress());
      const saved = restoreResult.kind === "paused" ? restoreResult.session : null;
      log.info("AutoMine", "restore check", {
        hasSaved: !!saved,
        nextRound: saved?.nextRoundIndex,
        totalRounds: saved?.rounds,
      });

      if (restoreResult.kind !== "paused") {
        autoResumeRequestedRef.current = false;
        clearRestoreMarker();
        deactivateAutoMineUi();
        return;
      }
      autoResumeRequestedRef.current = false;
      clearRestoreMarker();
      deactivateAutoMineUi({
        phase: "idle",
        progress: "Saved Auto-Miner run is paused. Start Auto-Miner to authorize a fresh run.",
      });
    },
    [autoMineRef, autoResumeRequestedRef, clearRestoreMarker, deactivateAutoMineUi, getPreferredActorAddress, runtimeController],
  );

  const handleAutoMineToggle = useCallback(
    async (betStr: string, blocks: number, rounds: number) => {
      if (isAutoMining) {
        autoMineRef.current = false;
        autoResumeRequestedRef.current = false;
        clearRestoreMarker();
        deactivateAutoMineUi();
        runtimeController.stopByUser();
        return;
      }

      if (!publicClientReady) return;

      const actor = getPreferredActorAddress();
      if (!actor) {
        deactivateAutoMineUi({
          phase: "idle",
          progress: "Create an embedded wallet first, then start the bot.",
        });
        return;
      }

      sessionExpiredErrorRef.current = false;
      autoResumeRequestedRef.current = false;
      clearRestoreMarker();
      activateAutoMineUi({
        phase: "starting",
        params: { betStr, blocks, rounds },
      });

      explicitStartsInFlightRef.current += 1;
      try {
        await runAutoMiningRef.current({ betStr, blocks, rounds });
      } finally {
        explicitStartsInFlightRef.current = Math.max(0, explicitStartsInFlightRef.current - 1);
      }
    },
    [
      autoMineRef,
      autoResumeRequestedRef,
      clearRestoreMarker,
      getPreferredActorAddress,
      isAutoMining,
      publicClientReady,
      runtimeController,
      sessionExpiredErrorRef,
      activateAutoMineUi,
      deactivateAutoMineUi,
    ],
  );

  useEffect(() => {
    if (restoreAttemptedRef.current) return;
    if (!hasPreferredActor || !publicClientReady) return;

    const timeoutId = setTimeout(() => {
      restoreAttemptedRef.current = true;
      void restoreSavedSession();
    }, 1000);

    return () => clearTimeout(timeoutId);
  }, [
    hasPreferredActor,
    publicClientReady,
    restoreAttemptedRef,
    restoreSavedSession,
  ]);

  useEffect(() => {
    if (isAutoMining || autoMinePhase === "restoring") return;
    if (!autoResumeRequestedRef.current) return;
    if (!hasPreferredActor || !publicClientReady) return;
    if (readOnlyReason || wrongNetwork) {
      autoResumeRequestedRef.current = false;
      runtimeController.pauseAndRelease();
      deactivateAutoMineUi({
        phase: "idle",
        progress: readOnlyReason ?? "Switch to the configured network before resuming Auto-Miner.",
      });
      return;
    }

    const timeoutId = setTimeout(() => {
      if (shouldSkipAutoMineRestore(explicitStartsInFlightRef.current, autoMineRef.current)) {
        return;
      }
      if (resumeBlockersRef.current.readOnlyReason || resumeBlockersRef.current.wrongNetwork) {
        autoResumeRequestedRef.current = false;
        runtimeController.pauseAndRelease();
        deactivateAutoMineUi({
          phase: "idle",
          progress: resumeBlockersRef.current.readOnlyReason ?? "Switch to the configured network before resuming Auto-Miner.",
        });
        return;
      }
      const continuation = runtimeController.consumeRetryContinuation(getPreferredActorAddress());
      if (!continuation) {
        void restoreSavedSession();
        return;
      }
      autoResumeRequestedRef.current = false;
      explicitStartsInFlightRef.current += 1;
      void runAutoMiningRef.current(continuation).finally(() => {
        explicitStartsInFlightRef.current = Math.max(0, explicitStartsInFlightRef.current - 1);
      });
    }, 5000);

    return () => clearTimeout(timeoutId);
  }, [
    autoMinePhase,
    autoMineRef,
    autoResumeRequestedRef,
    deactivateAutoMineUi,
    getPreferredActorAddress,
    hasPreferredActor,
    isAutoMining,
    publicClientReady,
    readOnlyReason,
    restoreSavedSession,
    runtimeController,
    wrongNetwork,
  ]);

  useEffect(() => {
    const onBeforeUnload = () => {
      if (autoMineRef.current) {
        log.warn("AutoMine", "tab closing while mining - releasing lock");
      }
      runtimeController.releaseLock();
    };
    window.addEventListener("beforeunload", onBeforeUnload);

    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      clearScheduledRefetch();
      if (autoMineRef.current) {
        log.warn("AutoMine", "runtime unmounted while mining - pausing current loop");
        autoMineRef.current = false;
      }
    };
  }, [autoMineRef, clearScheduledRefetch, runtimeController]);

  return useMemo(
    () => ({ handleAutoMineToggle }),
    [handleAutoMineToggle],
  );
}

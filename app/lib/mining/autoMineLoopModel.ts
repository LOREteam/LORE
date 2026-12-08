import type { PublicClient } from "viem";
import type { AutoMineDiagnosticsStopReason } from "./autoMineDiagnostics";
import { formatRetryWaitSeconds, getNetworkRetryDelayMs } from "./networkRetry";

export type AutoMineLoopStopReason =
  | "unknown"
  | "user-stopped"
  | "completed"
  | "insufficient-balance"
  | "no-client";

export interface AutoMineLoopSelection {
  tiles: number[];
  epoch: string | null;
}

export interface AutoMineLoopSessionCheckpoint {
  nextRoundIndex: number;
  lastPlacedEpoch: string | null;
}

export interface AutoMineLoopState {
  roundIndex: number;
  rounds: number;
  lastPlacedEpoch: bigint | null;
  networkRetries: number;
  progressMessage: string | null;
  selection: AutoMineLoopSelection;
  stopReason: AutoMineLoopStopReason;
  sessionCheckpoint: AutoMineLoopSessionCheckpoint | null;
}

function formatCyclesLeft(count: number): string {
  return `${count} ${count === 1 ? "cycle" : "cycles"} left`;
}

export type AutoMineLoopEvent =
  | { type: "round-betting-started"; liveEpoch: bigint; tiles: number[]; selectionEpoch: string }
  | { type: "round-skipped-existing"; liveEpoch?: bigint; placedEpoch?: bigint }
  | { type: "round-epoch-ended"; liveEpoch: bigint }
  | { type: "round-confirmed"; placedEpoch: bigint; tiles: number[] }
  | { type: "round-detected-on-chain"; placedEpoch: bigint; tiles: number[] }
  | { type: "round-recovered-after-network-error"; placedEpoch: bigint; tiles: number[] }
  | { type: "network-error"; retryCount: number; waitMs: number }
  | { type: "stop-user" }
  | { type: "stop-no-client" }
  | { type: "stop-insufficient-balance"; neededAmount: string; currentAmount: string }
  | { type: "loop-completed" };

export function createAutoMineLoopState(params: {
  rounds: number;
  startRoundIndex: number;
  restoredLastEpoch: bigint | null;
}): AutoMineLoopState {
  return {
    roundIndex: params.startRoundIndex,
    rounds: params.rounds,
    lastPlacedEpoch: params.restoredLastEpoch,
    networkRetries: 0,
    progressMessage: null,
    selection: { tiles: [], epoch: null },
    stopReason: "unknown",
    sessionCheckpoint: null,
  };
}

export function reduceAutoMineLoopEvent(
  state: AutoMineLoopState,
  event: AutoMineLoopEvent,
): AutoMineLoopState {
  switch (event.type) {
    case "round-betting-started":
      return {
        ...state,
        progressMessage: `${state.roundIndex + 1} / ${state.rounds} - epoch #${event.liveEpoch}: placing bet (${event.tiles.length} tiles)...`,
        selection: { tiles: event.tiles, epoch: event.selectionEpoch },
        sessionCheckpoint: {
          nextRoundIndex: state.roundIndex,
          lastPlacedEpoch: event.liveEpoch.toString(),
        },
      };

    case "round-skipped-existing":
      if (event.placedEpoch == null && event.liveEpoch == null) {
        return state;
      }
      const skippedEpoch = event.placedEpoch ?? event.liveEpoch!;
      return {
        ...state,
        roundIndex: state.roundIndex + 1,
        lastPlacedEpoch: skippedEpoch,
        networkRetries: 0,
        progressMessage: `${state.roundIndex + 1} / ${state.rounds} - epoch #${skippedEpoch} already confirmed; ${formatCyclesLeft(Math.max(0, state.rounds - state.roundIndex - 1))}`,
        selection: { tiles: [], epoch: null },
        sessionCheckpoint: {
          nextRoundIndex: state.roundIndex + 1,
          lastPlacedEpoch: skippedEpoch.toString(),
        },
      };

    case "round-epoch-ended":
      return {
        ...state,
        roundIndex: state.roundIndex + 1,
        lastPlacedEpoch: event.liveEpoch,
        networkRetries: 0,
        progressMessage: `${state.roundIndex + 1} / ${state.rounds} - epoch #${event.liveEpoch} skipped (ended); ${formatCyclesLeft(Math.max(0, state.rounds - state.roundIndex - 1))}`,
        selection: { tiles: [], epoch: null },
        sessionCheckpoint: {
          nextRoundIndex: state.roundIndex + 1,
          lastPlacedEpoch: event.liveEpoch.toString(),
        },
      };

    case "round-confirmed":
      return {
        ...state,
        roundIndex: state.roundIndex + 1,
        lastPlacedEpoch: event.placedEpoch,
        networkRetries: 0,
        progressMessage: `${state.roundIndex + 1} / ${state.rounds} - epoch #${event.placedEpoch} confirmed; ${formatCyclesLeft(Math.max(0, state.rounds - state.roundIndex - 1))}`,
        selection: { tiles: event.tiles, epoch: event.placedEpoch.toString() },
        sessionCheckpoint: null,
      };

    case "round-detected-on-chain":
      return {
        ...state,
        roundIndex: state.roundIndex + 1,
        lastPlacedEpoch: event.placedEpoch,
        networkRetries: 0,
        progressMessage: `${state.roundIndex + 1} / ${state.rounds} - epoch #${event.placedEpoch} confirmed on-chain; ${formatCyclesLeft(Math.max(0, state.rounds - state.roundIndex - 1))}`,
        selection: { tiles: event.tiles, epoch: event.placedEpoch.toString() },
        sessionCheckpoint: null,
      };

    case "round-recovered-after-network-error":
      return {
        ...state,
        roundIndex: state.roundIndex + 1,
        lastPlacedEpoch: event.placedEpoch,
        networkRetries: 0,
        progressMessage: `${state.roundIndex + 1} / ${state.rounds} - epoch #${event.placedEpoch} confirmed after RPC recovery; ${formatCyclesLeft(Math.max(0, state.rounds - state.roundIndex - 1))}`,
        selection: { tiles: event.tiles, epoch: event.placedEpoch.toString() },
        sessionCheckpoint: null,
      };

    case "network-error":
      return {
        ...state,
        networkRetries: event.retryCount,
        progressMessage: `RPC offline - retry ${event.retryCount} in ${formatRetryWaitSeconds(event.waitMs)}s...`,
        sessionCheckpoint: null,
      };

    case "stop-user":
      return {
        ...state,
        stopReason: "user-stopped",
        sessionCheckpoint: null,
      };

    case "stop-no-client":
      return {
        ...state,
        stopReason: "no-client",
        sessionCheckpoint: null,
      };

    case "stop-insufficient-balance":
      return {
        ...state,
        stopReason: "insufficient-balance",
        progressMessage: `Stopped: need ${event.neededAmount} LINEA, have ${event.currentAmount} LINEA`,
        sessionCheckpoint: null,
      };

    case "loop-completed":
      return {
        ...state,
        stopReason: "completed",
        progressMessage: `Completed ${state.rounds}/${state.rounds} rounds`,
        sessionCheckpoint: null,
      };
  }
}

// ---------------------------------------------------------------------------
// Consolidated Auto-Miner loop planners, commands, outcomes & stop reasons
// ---------------------------------------------------------------------------

export type AutoMineLoopPreludeOperation = "refresh-session" | "await-epoch-ready";

export interface AutoMineLoopPreludeDecision {
  operations: AutoMineLoopPreludeOperation[];
}

export function planAutoMineLoopPrelude(params: {
  hasRefreshSession: boolean;
  lastPlacedEpoch: bigint | null;
  lastSessionRefresh: number;
  now: number;
  sessionRefreshIntervalMs: number;
}): AutoMineLoopPreludeDecision {
  const operations: AutoMineLoopPreludeOperation[] = [];

  if (
    params.hasRefreshSession &&
    params.now - params.lastSessionRefresh > params.sessionRefreshIntervalMs
  ) {
    operations.push("refresh-session");
  }

  if (params.lastPlacedEpoch !== null) {
    operations.push("await-epoch-ready");
  }

  return { operations };
}

export type AutoMineLoopNetworkRetryDecision =
  | {
      kind: "retry";
      retryCount: number;
      waitMs: number;
    }
  | {
      kind: "give-up";
      retryCount: number;
    };

function normalizeNonNegativeSafeInteger(value: number): number | null {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function normalizePositiveSafeInteger(value: number): number | null {
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function planAutoMineLoopNetworkRetry(params: {
  currentRetryCount: number;
  initialMs: number;
  maxExponent?: number;
  maxMs: number;
  retryMax: number;
}): AutoMineLoopNetworkRetryDecision {
  const currentRetryCount = normalizeNonNegativeSafeInteger(params.currentRetryCount);
  const retryMax = normalizeNonNegativeSafeInteger(params.retryMax);
  const initialMs = normalizePositiveSafeInteger(params.initialMs);
  const maxMs = normalizePositiveSafeInteger(params.maxMs);
  const maxExponent = params.maxExponent === undefined
    ? undefined
    : normalizeNonNegativeSafeInteger(params.maxExponent);

  if (
    currentRetryCount === null ||
    retryMax === null ||
    initialMs === null ||
    maxMs === null ||
    maxMs < initialMs ||
    maxExponent === null
  ) {
    return {
      kind: "give-up",
      retryCount: currentRetryCount ?? 0,
    };
  }

  const nextRetryCount = currentRetryCount + 1;
  if (nextRetryCount > retryMax) {
    return {
      kind: "give-up",
      retryCount: nextRetryCount,
    };
  }

  return {
    kind: "retry",
    retryCount: nextRetryCount,
    waitMs: getNetworkRetryDelayMs(
      nextRetryCount - 1,
      initialMs,
      maxMs,
      maxExponent,
    ),
  };
}

export interface AutoMineLoopReadyRoundCommand {
  client: PublicClient;
  effectiveBlocks: number;
  epochNeedsResolve: boolean;
  liveEpoch: bigint;
  roundCandidateEpochs: bigint[];
  selectionEpoch: string;
  tilesToBet: number[];
}

export type AutoMineLoopPrepareRoundCommandResult =
  | { kind: "stop-no-client" }
  | { kind: "skip-existing"; liveEpoch?: bigint; placedEpoch?: bigint; alreadyBetTiles: number[]; effectiveBlocks: number }
  | { kind: "stop-insufficient-balance"; neededAmount: string; currentAmount: string }
  | { kind: "ready"; command: AutoMineLoopReadyRoundCommand; alreadyBetTiles: number[] };

export type AutoMineLoopConfirmedRoundSource =
  | "finalized"
  | "detected-on-chain"
  | "recovered-after-network-error";

export interface AutoMineLoopConfirmedRoundOutcome {
  kind: "confirmed";
  source: AutoMineLoopConfirmedRoundSource;
  placedEpoch: bigint;
}

export type AutoMineLoopRoundAttemptOutcome =
  | { kind: "submitted" }
  | { kind: "stopped" }
  | { kind: "epoch-ended"; liveEpoch: bigint }
  | AutoMineLoopConfirmedRoundOutcome;

export type AutoMineLoopRoundRecoveryOutcome =
  | { kind: "retry" }
  | AutoMineLoopConfirmedRoundOutcome;

export function toAutoMineLoopConfirmedEvent(params: {
  outcome: AutoMineLoopConfirmedRoundOutcome;
  tiles: number[];
}): AutoMineLoopEvent {
  const { outcome, tiles } = params;

  switch (outcome.source) {
    case "finalized":
      return {
        type: "round-confirmed",
        placedEpoch: outcome.placedEpoch,
        tiles,
      };

    case "detected-on-chain":
      return {
        type: "round-detected-on-chain",
        placedEpoch: outcome.placedEpoch,
        tiles,
      };

    case "recovered-after-network-error":
      return {
        type: "round-recovered-after-network-error",
        placedEpoch: outcome.placedEpoch,
        tiles,
      };
  }
}

export type AutoMineLoopRuntimeCommand =
  | { type: "clear-pending-bet" }
  | { type: "sleep"; ms: number }
  | {
      type: "confirmation-start";
      clearSelection?: boolean;
      progressMessage: string;
      refetchEpoch?: boolean;
    };

export function clearPendingBetCommand(): AutoMineLoopRuntimeCommand {
  return { type: "clear-pending-bet" };
}

export function sleepCommand(ms: number): AutoMineLoopRuntimeCommand {
  return { type: "sleep", ms };
}

export function confirmationStartCommand(params: {
  clearSelection?: boolean;
  progressMessage: string;
  refetchEpoch?: boolean;
}): AutoMineLoopRuntimeCommand {
  return {
    type: "confirmation-start",
    clearSelection: params.clearSelection,
    progressMessage: params.progressMessage,
    refetchEpoch: params.refetchEpoch,
  };
}

export interface AutoMineLoopTransitionSyncEffects {
  progress?: boolean;
  selection?: boolean;
  session?: boolean;
}

export interface AutoMineLoopTransitionAction {
  commandsAfter?: AutoMineLoopRuntimeCommand[];
  commandsBefore?: AutoMineLoopRuntimeCommand[];
  event: AutoMineLoopEvent;
  syncEffects?: AutoMineLoopTransitionSyncEffects;
}

export type AutoMinePreparedRoundTransitionDecision =
  | { kind: "ready"; alreadyBetTiles: number[]; command: AutoMineLoopReadyRoundCommand }
  | { kind: "stop"; action: AutoMineLoopTransitionAction }
  | { kind: "continue"; action: AutoMineLoopTransitionAction };

export type AutoMineAttemptTransitionDecision =
  | { kind: "stop"; action: AutoMineLoopTransitionAction }
  | { kind: "continue"; action: AutoMineLoopTransitionAction }
  | { kind: "confirmed"; commandsBefore?: AutoMineLoopRuntimeCommand[]; outcome: AutoMineLoopConfirmedRoundOutcome }
  | { kind: "finalize"; commandsBefore: AutoMineLoopRuntimeCommand[] };

export type AutoMineRecoveryTransitionDecision =
  | { kind: "retry" }
  | { kind: "confirmed"; commandsBefore?: AutoMineLoopRuntimeCommand[]; outcome: AutoMineLoopConfirmedRoundOutcome };

export interface AutoMineNetworkErrorTransitionDecision {
  action: AutoMineLoopTransitionAction;
  kind: "continue";
}

export interface AutoMineLoopCompletionTransitionDecision {
  action: AutoMineLoopTransitionAction;
}

export function planAutoMinePreparedRoundTransition(
  preparedRound: AutoMineLoopPrepareRoundCommandResult,
): AutoMinePreparedRoundTransitionDecision {
  switch (preparedRound.kind) {
    case "stop-no-client":
      return {
        kind: "stop",
        action: {
          event: { type: "stop-no-client" },
        },
      };

    case "skip-existing":
      return {
        kind: "continue",
        action: {
          event: preparedRound.placedEpoch != null
            ? {
                type: "round-skipped-existing",
                liveEpoch: preparedRound.liveEpoch,
                placedEpoch: preparedRound.placedEpoch,
              }
            : {
                type: "round-skipped-existing",
                liveEpoch: preparedRound.liveEpoch,
              },
          syncEffects: { session: true, selection: true, progress: false },
        },
      };

    case "stop-insufficient-balance":
      return {
        kind: "stop",
        action: {
          commandsAfter: [sleepCommand(3500)],
          event: {
            type: "stop-insufficient-balance",
            neededAmount: preparedRound.neededAmount,
            currentAmount: preparedRound.currentAmount,
          },
          syncEffects: { progress: true, selection: false, session: false },
        },
      };

    case "ready":
      return {
        kind: "ready",
        alreadyBetTiles: preparedRound.alreadyBetTiles,
        command: preparedRound.command,
      };
  }
}

export function planAutoMineAttemptTransition(params: {
  epochNeedsResolve: boolean;
  outcome: AutoMineLoopRoundAttemptOutcome;
  roundIndex: number;
  rounds: number;
}): AutoMineAttemptTransitionDecision {
  const { epochNeedsResolve, outcome, roundIndex, rounds } = params;

  switch (outcome.kind) {
    case "stopped":
      return {
        kind: "stop",
        action: {
          event: { type: "stop-user" },
        },
      };

    case "epoch-ended":
      return {
        kind: "continue",
        action: {
          commandsAfter: [sleepCommand(250)],
          commandsBefore: [clearPendingBetCommand()],
          event: { type: "round-epoch-ended", liveEpoch: outcome.liveEpoch },
        },
      };

    case "confirmed":
      return {
        kind: "confirmed",
        commandsBefore: [clearPendingBetCommand()],
        outcome,
      };

    case "submitted":
      return {
        kind: "finalize",
        commandsBefore: [
          clearPendingBetCommand(),
          confirmationStartCommand({
            clearSelection: true,
            progressMessage: `${roundIndex + 1} / ${rounds} - confirmed`,
            refetchEpoch: epochNeedsResolve,
          }),
        ],
      };
  }
}

export function planAutoMineRecoveryTransition(
  outcome: AutoMineLoopRoundRecoveryOutcome,
): AutoMineRecoveryTransitionDecision {
  if (outcome.kind === "confirmed") {
    return {
      kind: "confirmed",
      commandsBefore: [clearPendingBetCommand()],
      outcome,
    };
  }

  return { kind: "retry" };
}

export function planAutoMineNetworkErrorTransition(params: {
  retryCount: number;
  waitMs: number;
}): AutoMineNetworkErrorTransitionDecision {
  return {
    kind: "continue",
    action: {
      commandsAfter: [sleepCommand(params.waitMs)],
      event: {
        type: "network-error",
        retryCount: params.retryCount,
        waitMs: params.waitMs,
      },
      syncEffects: { progress: true, selection: false, session: false },
    },
  };
}

export function planAutoMineLoopCompletionTransition(): AutoMineLoopCompletionTransitionDecision {
  return {
    action: {
      commandsAfter: [sleepCommand(1500)],
      event: { type: "loop-completed" },
      syncEffects: { progress: true, selection: false, session: false },
    },
  };
}

export function getAutoMineRunnerCatchStopReason(params: {
  insufficientFunds: boolean;
  pendingNonceBlocked: boolean;
  sessionExpired: boolean;
  shouldAutoResume: boolean;
}): AutoMineDiagnosticsStopReason {
  if (params.insufficientFunds) return "insufficient-balance";
  if (params.sessionExpired) return "session-expired";
  if (params.pendingNonceBlocked) return "pending-nonce-blocked";
  if (params.shouldAutoResume) return "retry-wait";
  return "error";
}

"use client";

import { useCallback, useMemo } from "react";
import { encodeFunctionData } from "viem";
import type { PublicClient } from "viem";
import {
  APP_CHAIN_ID,
  CONTRACT_ADDRESS,
  GAME_ABI,
  LINEA_TOKEN_ADDRESS,
  TOKEN_ABI,
} from "../lib/constants";
import { resolvePreferredApprovalAmount } from "../lib/approvalPolicy";
import {
  buildApproveAndCallEip5792Calls,
  getInjectedProvider,
  resolveConfiguredEip5792PaymasterService,
  trySendEip5792AtomicBatch,
  type Eip1193LikeProvider,
} from "../lib/eip5792Batch";
import { acquireEoaNonceLockLease } from "../lib/eoaNonceLock";
import {
  assertNormalFeeBudget,
  hasCompleteFeeOverrides,
  mergeFeeOverrides,
} from "../lib/lineaFees";
import {
  resolveSessionExecutionTransport,
  type SessionExecutionTransport,
} from "../lib/sessionExecutionTransport";
import { log } from "../lib/logger";
import {
  attachPendingMiningTxHash,
  clearVerifiedPendingMiningTxState,
  PendingMiningTxSafetyError,
  readPendingMiningTxState,
  recoverAndClearPendingMiningTx,
  releasePendingMiningActorLock,
  reservePendingMiningTxIntent,
  writeMiningTxPathState,
  type PendingMiningTxRecovery,
  type PendingMiningTxState,
} from "../lib/miningTxPath";
import {
  resolveActiveBlockhashWindow,
  type BlockhashWindowProbeClient,
} from "../lib/eip2935BlockhashWindow";
import { getSharedPendingMiningAgreementClients } from "../lib/sharedAgreementClients";
import { tileIdsToMask, tryEncodePackedBetWord } from "../lib/tileMask";
import { ensureExpiredEpochReadyForBet } from "../lib/mining/dormantEpochWakeup";
import { isUserRejection } from "../lib/utils";
import type { GasOverrides, SilentSendFn } from "./useMining.types";
import type { ReceiptState } from "./useMining.stateTypes";
import {
  isAmbiguousPendingTxError,
  isDeterministicBetExecutionError,
  isNetworkError,
  normalizeTiles,
  withMiningRpcTimeout,
} from "./useMining.shared";

export function shouldRecoverSilentSendAsPending(error: unknown): boolean {
  return isAmbiguousPendingTxError(error) || isNetworkError(error);
}

export function shouldClearDefinitelyUnsentMiningReservation(error: unknown): boolean {
  if (shouldRecoverSilentSendAsPending(error)) return false;
  return isUserRejection(error) || isDeterministicBetExecutionError(error);
}

const RESERVED_BET_NONCE_BY_ACTOR = new Map<string, number>();

export function recordReservedBetNonce(actor: string | null | undefined, nonce: number | undefined): void {
  if (!actor || typeof nonce !== "number" || !Number.isSafeInteger(nonce) || nonce < 0) return;
  RESERVED_BET_NONCE_BY_ACTOR.set(actor.toLowerCase(), nonce);
}

export function consumeReservedBetNonce(actor: string | null | undefined): number | null {
  if (!actor) return null;
  const key = actor.toLowerCase();
  const nonce = RESERVED_BET_NONCE_BY_ACTOR.get(key);
  if (nonce === undefined) return null;
  RESERVED_BET_NONCE_BY_ACTOR.delete(key);
  return nonce;
}

export function clearReservedBetNonce(actor: string | null | undefined): void {
  if (!actor) return;
  RESERVED_BET_NONCE_BY_ACTOR.delete(actor.toLowerCase());
}

type ReservedMiningWalletSinkResult =
  | `0x${string}`
  | { hash: `0x${string}` | null };

function getReservedMiningWalletSinkHash(result: ReservedMiningWalletSinkResult) {
  return typeof result === "string" ? result : result.hash;
}

export async function executeReservedMiningWalletSink<T extends ReservedMiningWalletSinkResult>(
  pendingState: PendingMiningTxState,
  assertBeforeWalletSink: () => Promise<void> | void,
  invokeWalletSink: () => Promise<T>,
): Promise<T> {
  let walletSinkInvoked = false;
  let walletSinkReturned = false;
  try {
    await assertBeforeWalletSink();
    walletSinkInvoked = true;
    const result = await invokeWalletSink();
    walletSinkReturned = true;
    const hash = getReservedMiningWalletSinkHash(result);
    if (hash) {
      const attached = attachPendingMiningTxHash(pendingState, hash);
      const submittedState = attached
        ? readPendingMiningTxState(pendingState.chainId, pendingState.contract, pendingState.actor)
        : null;
      if (!submittedState?.hash || submittedState.hash !== hash.toLowerCase()) {
        throw new PendingMiningTxSafetyError(
          "Submitted mining transaction hash could not be persisted and verified; manual reconciliation is required.",
        );
      }
    }
    return result;
  } catch (error) {
    const definitelyUnsent = !walletSinkInvoked || (
      !walletSinkReturned && shouldClearDefinitelyUnsentMiningReservation(error)
    );
    if (definitelyUnsent) {
      clearReservedBetNonce(pendingState.actor);
      if (!clearVerifiedPendingMiningTxState(pendingState)) {
        throw new PendingMiningTxSafetyError(
          "Unsubmitted mining reservation could not be cleared; manual reconciliation is required.",
        );
      }
    }
    throw error;
  }
}

export function settleRecoveredMiningAttempt(
  recovery: PendingMiningTxRecovery,
  clear: () => void,
): ReceiptState | null {
  if (recovery === "pending" || recovery === "manual-reconciliation-required") return "pending";
  clear();
  return recovery === "confirmed" ? "confirmed" : null;
}

interface CreateMiningEpochWriteGuardOptions {
  expectedEpoch?: bigint;
  initialObservedEpoch?: bigint;
  readCurrentEpoch: () => Promise<unknown>;
  readCanSettleExpiredToExpectedEpoch?: (expected: bigint, observedCurrent: bigint) => Promise<boolean>;
  assertBeforeSend?: () => Promise<void> | void;
}

export function createMiningEpochWriteGuard({
  expectedEpoch,
  initialObservedEpoch,
  readCurrentEpoch,
  readCanSettleExpiredToExpectedEpoch,
  assertBeforeSend,
}: CreateMiningEpochWriteGuardOptions) {
  let targetEpoch: bigint | null = null;
  let piggybackSettlement = false;

  const readAndAssertCurrent = async (expected: bigint | undefined, prefetchedEpoch?: bigint) => {
    if (typeof expected !== "bigint" || expected < 1n) {
      throw new Error("Expected epoch is unavailable or unsafe. Refresh chain state before retrying.");
    }
    const currentEpoch = prefetchedEpoch !== undefined ? prefetchedEpoch : await readCurrentEpoch();
    if (typeof currentEpoch !== "bigint" || currentEpoch < 1n) {
      throw new Error("Live epoch is unavailable or unsafe. Refresh chain state before retrying.");
    }
    if (currentEpoch !== expected) {
      const canRoll =
        currentEpoch + 1n === expected &&
        readCanSettleExpiredToExpectedEpoch !== undefined &&
        (await readCanSettleExpiredToExpectedEpoch(expected, currentEpoch));
      if (!canRoll) {
        throw new Error(
          `Epoch changed before wallet write: expected ${expected.toString()}, current ${currentEpoch.toString()}. Refresh and retry.`,
        );
      }
      piggybackSettlement = true;
    } else {
      piggybackSettlement = false;
    }
    return expected;
  };

  return {
    establish: async () => {
      targetEpoch = await readAndAssertCurrent(expectedEpoch, initialObservedEpoch);
      return targetEpoch;
    },
    wasPiggyback: () => piggybackSettlement,
    assertBeforeWalletWrite: async () => {
      if (targetEpoch === null) {
        throw new Error("Epoch write guard was not established before wallet submission.");
      }
      await readAndAssertCurrent(targetEpoch);
      await assertBeforeSend?.();
    },
  };
}

const MAX_UINT64 = 0xffff_ffff_ffff_ffffn;

function buildMiningBetInvocation(
  targetEpoch: bigint,
  tileMask: number,
  singleAmountRaw: bigint,
  standingReinvestEpoch: bigint | null,
) {
  const packedWord = tryEncodePackedBetWord(targetEpoch, tileMask, singleAmountRaw);
  if (standingReinvestEpoch !== null) {
    if (packedWord !== null && standingReinvestEpoch >= 0n && standingReinvestEpoch <= MAX_UINT64) {
      return {
        functionName: "reinvestPacked" as const,
        args: [packedWord, standingReinvestEpoch] as const,
      };
    }
    return {
      functionName: "reinvestBetsBitmapForEpoch" as const,
      args: [targetEpoch, tileMask, singleAmountRaw, [standingReinvestEpoch]] as const,
    };
  }
  if (packedWord !== null) {
    return {
      functionName: "betPacked" as const,
      args: [packedWord] as const,
    };
  }
  return {
    functionName: "placeBatchBetsBitmapForEpoch" as const,
    args: [targetEpoch, tileMask, singleAmountRaw] as const,
  };
}

interface UseMiningStandardBetPathOptions {
  assertNativeGasBalance: (gas: bigint, gasOverrides?: GasOverrides, prefetchedBalance?: bigint) => Promise<void>;
  assertSufficientAllowance: (requiredRaw: bigint) => Promise<void>;
  ensureAllowance: (
    requiredRaw: bigint,
    assertBeforeSend?: () => Promise<void> | void,
    approvalAmount?: bigint,
  ) => Promise<void>;
  ensureContractPreflight: () => Promise<void>;
  estimateGas: (
    functionName: "betPacked" | "reinvestPacked" | "placeBatchBetsBitmapForEpoch" | "reinvestBetsBitmapForEpoch",
    args: readonly unknown[],
    extraBuffer: bigint,
    isPiggyback?: boolean,
  ) => Promise<bigint>;
  getBumpedFees: (bumpBps?: bigint) => Promise<GasOverrides | undefined>;
  waitReceipt: (
    hash: `0x${string}`,
    client?: PublicClient,
    pendingState?: PendingMiningTxState,
  ) => Promise<ReceiptState>;
  readPublicClient: () => PublicClient | undefined;
  readSilentSend: () => SilentSendFn | undefined;
  readSessionTransport?: () => SessionExecutionTransport | null | undefined;
  readWriteContractAsync: () => (args: unknown) => Promise<`0x${string}`>;
  ensurePreferredWallet: () => Promise<void> | void;
  getActorAddress: () => string | null;
  getExternalWalletProvider?: () => Promise<Eip1193LikeProvider | null>;
  onBetStageChange?: (stage: "preparing" | "settling" | "signing" | "confirming", txHash: `0x${string}` | null) => void;
}

export function useMiningStandardBetPath({
  assertNativeGasBalance,
  assertSufficientAllowance,
  ensureAllowance,
  ensureContractPreflight,
  estimateGas,
  getBumpedFees,
  waitReceipt,
  readPublicClient,
  readSilentSend,
  readSessionTransport,
  readWriteContractAsync,
  ensurePreferredWallet,
  getActorAddress,
  getExternalWalletProvider,
  onBetStageChange,
}: UseMiningStandardBetPathOptions) {
  // Retained in options for caller compatibility; `ensureAllowance` already enforces two-RPC allowance agreement.
  void assertSufficientAllowance;
  const agreementClients = useMemo(() => getSharedPendingMiningAgreementClients(), []);

  // T-34: Read Vault + auto-settled active-bet + standing-order liquidity via `getTotalClaimable`
  // (falling back cleanly to `vaultBalance` on mock/legacy clients).
  const readVaultLiquiditySafe = useCallback(
    async (actor: string | null) => {
      const client = readPublicClient();
      if (!client || !actor) {
        return { vaultBal: 0n, activeBetRewards: 0n, standingRewards: 0n };
      }
      try {
        const claimable = await withMiningRpcTimeout(
          client.readContract({
            address: CONTRACT_ADDRESS,
            abi: GAME_ABI,
            functionName: "getTotalClaimable",
            args: [actor as `0x${string}`],
          }),
          "bet.totalClaimableBeforeApprove",
          4_000,
        );
        if (
          Array.isArray(claimable) &&
          claimable.length >= 5 &&
          typeof claimable[0] === "bigint" &&
          typeof claimable[1] === "bigint" &&
          typeof claimable[2] === "bigint" &&
          typeof claimable[3] === "bigint" &&
          typeof claimable[4] === "bigint"
        ) {
          return {
            vaultBal: claimable[0] > 0n ? claimable[0] : 0n,
            activeBetRewards:
              (claimable[1] > 0n ? claimable[1] : 0n) + (claimable[2] > 0n ? claimable[2] : 0n),
            standingRewards:
              (claimable[3] > 0n ? claimable[3] : 0n) + (claimable[4] > 0n ? claimable[4] : 0n),
          };
        }
      } catch {
        // Fallback to vaultBalance below.
      }
      try {
        const bal = await withMiningRpcTimeout(
          client.readContract({
            address: CONTRACT_ADDRESS,
            abi: GAME_ABI,
            functionName: "vaultBalance",
            args: [actor as `0x${string}`],
          }),
          "bet.vaultBalanceBeforeApprove",
          4_000,
        );
        return {
          vaultBal: typeof bal === "bigint" && bal > 0n ? bal : 0n,
          activeBetRewards: 0n,
          standingRewards: 0n,
        };
      } catch {
        return { vaultBal: 0n, activeBetRewards: 0n, standingRewards: 0n };
      }
    },
    [readPublicClient],
  );

  // T-34: When wallet + vault + active-bet auto-settle cannot cover `totalAmountRaw` on their own,
  // check whether an unsettled standing order can fund the bet atomically via `reinvestBetsBitmapForEpoch`.
  const resolveStandingOrderReinvestEpoch = useCallback(
    async (
      actor: string | null,
      targetEpoch: bigint,
      totalAmountRaw: bigint,
      autoFundedWei: bigint,
      standingRewardsWei: bigint,
    ): Promise<bigint | null> => {
      const client = readPublicClient();
      if (!client || !actor || standingRewardsWei <= 0n || targetEpoch <= 1n) return null;
      if (autoFundedWei >= totalAmountRaw) return null;
      try {
        const [walletBalRaw, soRaw] = await Promise.all([
          withMiningRpcTimeout(
            client.readContract({
              address: LINEA_TOKEN_ADDRESS,
              abi: TOKEN_ABI,
              functionName: "balanceOf",
              args: [actor as `0x${string}`],
            }),
            "bet.balanceBeforeStandingReinvest",
            4_000,
          ),
          withMiningRpcTimeout(
            client.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "getStandingOrder",
              args: [actor as `0x${string}`],
            }),
            "bet.standingOrderBeforeReinvest",
            4_000,
          ),
        ]);
        const walletBal = typeof walletBalRaw === "bigint" && walletBalRaw > 0n ? walletBalRaw : 0n;
        if (autoFundedWei + walletBal >= totalAmountRaw) return null;
        if (autoFundedWei + walletBal + standingRewardsWei < totalAmountRaw) return null;
        if (!Array.isArray(soRaw) || soRaw.length < 4) return null;
        const soEnd = BigInt(soRaw[1] as bigint | number);
        const soSettled = BigInt(soRaw[2] as bigint | number);
        const soMask = Number(soRaw[3] ?? 0);
        if (soMask === 0) return null;
        const maxStandingEpoch = soEnd < targetEpoch - 1n ? soEnd : targetEpoch - 1n;
        return maxStandingEpoch > soSettled ? maxStandingEpoch : null;
      } catch {
        return null;
      }
    },
    [readPublicClient],
  );

  const readCurrentEpoch = useCallback(
    async () => {
      const client = readPublicClient();
      if (!client) throw new Error("Public client not ready for epoch-bound bet.");
      return withMiningRpcTimeout(
        client.readContract({
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI,
          functionName: "currentEpoch",
        }),
        "bet.currentEpochBeforeSend",
        8_000,
      );
    },
    [readPublicClient],
  );

  const readCanSettleExpiredToExpectedEpoch = useCallback(
    async (expected: bigint, observedCurrent: bigint) => {
      if (observedCurrent + 1n !== expected) return false;
      const client = readPublicClient();
      if (!client) return false;
      let endBlockRaw: bigint | number;
      let epochData: readonly unknown[];
      let soloPaused = false;
      let headBlock: bigint;
      if (typeof client.multicall === "function") {
        const [mcResults, blockNum] = await Promise.all([
          withMiningRpcTimeout(
            client.multicall({
              allowFailure: true,
              contracts: [
                { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "epochEndBlock" },
                { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "epochs", args: [observedCurrent] },
                { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "isSoloStandingPaused" },
              ],
            }),
            "bet.canSettleMulticall",
            8_000,
          ),
          withMiningRpcTimeout(
            client.getBlockNumber(),
            "bet.blockNumberBeforeSend",
            8_000,
          ),
        ]);
        if (mcResults[0]?.status !== "success" || mcResults[1]?.status !== "success") {
          return false;
        }
        endBlockRaw = mcResults[0].result as bigint | number;
        epochData = mcResults[1].result as readonly unknown[];
        soloPaused = mcResults[2]?.status === "success" ? Boolean(mcResults[2].result) : false;
        headBlock = blockNum;
      } else {
        const [endBlockRes, epochDataRes, soloRes, blockNum] = await Promise.all([
          withMiningRpcTimeout(
            client.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "epochEndBlock",
            }),
            "bet.epochEndBlockBeforeSend",
            8_000,
          ) as Promise<bigint | number>,
          withMiningRpcTimeout(
            client.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "epochs",
              args: [observedCurrent],
            }),
            "bet.epochStateBeforeSend",
            8_000,
          ) as Promise<readonly unknown[]>,
          withMiningRpcTimeout(
            client.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "isSoloStandingPaused",
            }),
            "bet.soloPausedBeforeSend",
            8_000,
          )
            .then((v) => Boolean(v))
            .catch(() => false),
          withMiningRpcTimeout(
            client.getBlockNumber(),
            "bet.blockNumberBeforeSend",
            8_000,
          ),
        ]);
        endBlockRaw = endBlockRes;
        epochData = epochDataRes;
        soloPaused = soloRes;
        headBlock = blockNum;
      }
      // T-33: Solo-standing paused epochs cannot roll to observedCurrent + 1; bet must land in observedCurrent.
      if (soloPaused) return false;
      const epochEndBlock = BigInt(endBlockRaw);
      const totalPool = typeof epochData?.[0] === "bigint" ? epochData[0] : 0n;
      const revealBlock = BigInt((epochData?.[4] as bigint | number | undefined) ?? 0);
      const resolveCommitted = Boolean(epochData?.[6]);
      const resolved = Boolean(epochData?.[7]);
      if (resolved || headBlock < epochEndBlock) return false;
      // Empty epochs wake in 1 tx (AFK mode).
      if (totalPool === 0n) return true;
      // Block-anchored 1-tx settlement: entropy block is epochEndBlock + 1 (or committed revealBlock in fallback).
      const targetBlock = resolveCommitted ? revealBlock : epochEndBlock + 1n;
      if (headBlock <= targetBlock) return false;
      const activeBlockhashWindow = await resolveActiveBlockhashWindow(
        client as unknown as BlockhashWindowProbeClient,
        { chainId: APP_CHAIN_ID, targetBlock },
      );
      return headBlock <= targetBlock + activeBlockhashWindow;
    },
    [readPublicClient],
  );

  const recoverTrackedPending = useCallback(
    async (): Promise<ReceiptState | null> => {
      const actor = getActorAddress();
      if (!actor) return null;
      const state = readPendingMiningTxState(APP_CHAIN_ID, CONTRACT_ADDRESS, actor);
      if (!state) return null;
      if (!agreementClients) return "pending";
      const recovery = await recoverAndClearPendingMiningTx(agreementClients, state);
      return settleRecoveredMiningAttempt(recovery, () => undefined);
    },
    [agreementClients, getActorAddress],
  );

  const shouldShortCircuitRecoveredBet = useCallback(
    async (
      priorState: PendingMiningTxState | null,
      recoveredPending: ReceiptState | null,
      normalizedTiles: number[],
      singleAmountRaw: bigint,
      expectedEpoch?: bigint,
    ): Promise<ReceiptState | null> => {
      if (!recoveredPending) return null;
      if (recoveredPending === "pending") return "pending";
      if (!priorState || !Array.isArray(priorState.tileIds) || !priorState.expectedEpoch) return null;
      const priorTileIds = priorState.tileIds;
      const priorExpectedEpoch = priorState.expectedEpoch;
      const sameTiles =
        priorTileIds.length === normalizedTiles.length &&
        priorTileIds.every((id, index) => id === normalizedTiles[index]);
      const sameAmount = priorState.amountRawPerTile === singleAmountRaw.toString();
      if (!sameTiles || !sameAmount) return null;
      if (expectedEpoch !== undefined) {
        return BigInt(priorExpectedEpoch) === expectedEpoch ? "confirmed" : null;
      }
      try {
        const liveEpoch = await readCurrentEpoch();
        if (typeof liveEpoch === "bigint" && BigInt(priorExpectedEpoch) !== liveEpoch) {
          return null;
        }
      } catch {
        // Fall through and treat matching tiles/amount on unknown live epoch safely as confirmed
      }
      return "confirmed";
    },
    [readCurrentEpoch],
  );

  const waitTrackedReceipt = useCallback(
    async (
      hash: `0x${string}`,
      client?: PublicClient,
      pendingState?: PendingMiningTxState,
    ): Promise<ReceiptState> => {
      log.info("Mine", "bet transaction submitted", {
        hash,
        nonce: pendingState?.nonce ?? null,
      });
      onBetStageChange?.("confirming", hash);
      if (!pendingState) {
        log.warn("Mine", "submitted mining transaction requires manual reconciliation", { hash });
        return "pending";
      }
      const submittedState = readPendingMiningTxState(
        pendingState.chainId,
        pendingState.contract,
        pendingState.actor,
      );
      if (!submittedState?.hash || submittedState.hash !== hash.toLowerCase()) {
        log.warn("Mine", "submitted mining transaction state changed before receipt verification", { hash });
        return "pending";
      }
      const state = await waitReceipt(hash, client, submittedState);
      if (state === "confirmed") {
        if (!agreementClients) return "pending";
        const recovery = await recoverAndClearPendingMiningTx(agreementClients, submittedState);
        if (recovery !== "confirmed") return "pending";
      }
      return state;
    },
    [agreementClients, onBetStageChange, waitReceipt],
  );

  const reserveSubmission = useCallback(
    async (
      actor: `0x${string}`,
      calldata: `0x${string}`,
      targetEpoch: bigint,
      normalizedTiles: number[],
      singleAmountRaw: bigint,
      requestedNonce?: number,
    ) => {
      if (!agreementClients) {
        throw new Error("Two independent public clients are required before mining submission.");
      }
      const pendingState = await reservePendingMiningTxIntent(agreementClients, {
        chainId: APP_CHAIN_ID,
        contract: CONTRACT_ADDRESS,
        actor,
        calldata,
        expectedEpoch: targetEpoch,
        tileIds: normalizedTiles,
        amountRawPerTile: singleAmountRaw,
      });
      if (pendingState.nonce === undefined || (requestedNonce !== undefined && requestedNonce !== pendingState.nonce)) {
        if (!clearVerifiedPendingMiningTxState(pendingState)) {
          throw new Error("Mismatched mining nonce reservation requires manual reconciliation.");
        }
        throw new Error("Requested mining nonce does not match verified pending nonce evidence.");
      }
      return pendingState;
    },
    [agreementClients],
  );

  const placeBets = useCallback(
    async (
      tiles: number[],
      singleAmountRaw: bigint,
      gasOverrides?: GasOverrides,
      txNonce?: number,
      expectedEpoch?: bigint,
      assertBeforeSend?: () => Promise<void> | void,
      onSubmissionNonce?: (nonce: number) => void,
    ): Promise<ReceiptState> => {
      const normalizedTiles = normalizeTiles(tiles);
      if (normalizedTiles.length === 0) throw new Error("No valid tiles selected");
      onBetStageChange?.("preparing", null);
      await ensurePreferredWallet();
      await ensureContractPreflight();
      const actorForPending = getActorAddress();
      const priorPendingState = actorForPending
        ? readPendingMiningTxState(APP_CHAIN_ID, CONTRACT_ADDRESS, actorForPending)
        : null;
      const recoveredPending = await recoverTrackedPending();
      const recoveredResult = await shouldShortCircuitRecoveredBet(
        priorPendingState,
        recoveredPending,
        normalizedTiles,
        singleAmountRaw,
        expectedEpoch,
      );
      if (recoveredResult) {
        if (recoveredResult === "pending" && typeof priorPendingState?.nonce === "number") {
          recordReservedBetNonce(actorForPending, priorPendingState.nonce);
          onSubmissionNonce?.(priorPendingState.nonce);
        }
        return recoveredResult;
      }
      const observedCurrentEpoch = await ensureExpiredEpochReadyForBet({
        mode: "wallet",
        expectedEpoch,
        client: readPublicClient(),
        agreementClients,
        getActorAddress,
        gasOverrides,
        getBumpedFees,
        assertNativeGasBalance,
        waitReceipt,
        writeContractAsync: (args) => readWriteContractAsync()(args),
        onStageChange: onBetStageChange,
      });
      const epochWriteGuard = createMiningEpochWriteGuard({
        expectedEpoch,
        initialObservedEpoch: observedCurrentEpoch,
        readCurrentEpoch,
        readCanSettleExpiredToExpectedEpoch,
        assertBeforeSend,
      });
      const [targetEpoch, liquidity] = await Promise.all([
        epochWriteGuard.establish(),
        readVaultLiquiditySafe(getActorAddress()),
      ]);
      const totalAmountRaw = singleAmountRaw * BigInt(normalizedTiles.length);
      const autoFundedWei = liquidity.vaultBal + liquidity.activeBetRewards;
      const standingReinvestEpoch = await resolveStandingOrderReinvestEpoch(
        getActorAddress(),
        targetEpoch,
        totalAmountRaw,
        autoFundedWei,
        liquidity.standingRewards,
      );
      const effectiveSelfFundedWei =
        standingReinvestEpoch !== null
          ? autoFundedWei + liquidity.standingRewards
          : autoFundedWei;
      const walletPullNeeded =
        totalAmountRaw > effectiveSelfFundedWei ? totalAmountRaw - effectiveSelfFundedWei : 0n;
      const tileMask = tileIdsToMask(normalizedTiles);
      const betInvocation = buildMiningBetInvocation(
        targetEpoch,
        tileMask,
        singleAmountRaw,
        standingReinvestEpoch,
      );
      const calldata = encodeFunctionData({
        abi: GAME_ABI,
        functionName: betInvocation.functionName,
        args: betInvocation.args,
      });

      // T-55: For external wallets requiring approval, opportunistically try EIP-5792 atomic
      // batching (`approve + betPacked/placeBatchBetsBitmapForEpoch/reinvestBetsBitmapForEpoch`)
      // with optional opt-in `paymasterService` before falling back to 2-step `ensureAllowance` + tx.
      const activeSessionTransport = resolveSessionExecutionTransport({
        readSessionTransport,
        readSilentSend,
      });
      if (walletPullNeeded > 0n && !activeSessionTransport?.isReady() && txNonce === undefined) {
        const actor = getActorAddress();
        const client = readPublicClient();
        if (actor && client) {
          let currentAllowance: bigint | null = null;
          try {
            const rawAllowance = await withMiningRpcTimeout(
              client.readContract({
                address: LINEA_TOKEN_ADDRESS,
                abi: TOKEN_ABI,
                functionName: "allowance",
                args: [actor as `0x${string}`, CONTRACT_ADDRESS],
              }),
              "bet.allowanceBeforeBatch",
              4_000,
            );
            if (typeof rawAllowance === "bigint") currentAllowance = rawAllowance;
          } catch {
            // Fall through to standard flow if allowance pre-check fails.
          }

          if (currentAllowance !== null && currentAllowance < walletPullNeeded) {
            const externalProvider = getExternalWalletProvider
              ? await getExternalWalletProvider()
              : getInjectedProvider();
            if (externalProvider) {
              const preferredApprovalWei = resolvePreferredApprovalAmount(walletPullNeeded);
              const approveData = encodeFunctionData({
                abi: TOKEN_ABI,
                functionName: "approve",
                args: [CONTRACT_ADDRESS, preferredApprovalWei],
              });
              await epochWriteGuard.assertBeforeWalletWrite();
              onBetStageChange?.("signing", null);
              let batchLease: { release: () => void } | null = null;
              let batchResult: Awaited<ReturnType<typeof trySendEip5792AtomicBatch>>;
              try {
                batchLease = await acquireEoaNonceLockLease({
                  chainId: APP_CHAIN_ID,
                  actor: actor.toLowerCase(),
                });
                batchResult = await trySendEip5792AtomicBatch({
                  chainId: APP_CHAIN_ID,
                  from: actor as `0x${string}`,
                  calls: buildApproveAndCallEip5792Calls({
                    tokenAddress: LINEA_TOKEN_ADDRESS,
                    approveData,
                    targetAddress: CONTRACT_ADDRESS,
                    actionData: calldata,
                  }),
                  provider: externalProvider,
                  paymasterService: resolveConfiguredEip5792PaymasterService(),
                });
              } finally {
                batchLease?.release();
              }
              if (batchResult.supported) {
                writeMiningTxPathState(
                  "wallet-write",
                  batchResult.paymasterUsed ? "eip5792-paymaster" : "eip5792-atomic",
                );
                if (batchResult.status !== "confirmed" || !batchResult.hash) {
                  return "pending";
                }
                onBetStageChange?.("confirming", batchResult.hash);
                return waitReceipt(batchResult.hash, client);
              }
            }
          }
        }
      }

      if (walletPullNeeded > 0n) {
        await ensureAllowance(
          walletPullNeeded,
          epochWriteGuard.assertBeforeWalletWrite,
          resolvePreferredApprovalAmount(walletPullNeeded),
        );
      }
      onBetStageChange?.("signing", null);
      const walletActor = getActorAddress();
      const walletClient = readPublicClient();
      const [gas, prefetchedWalletBalance] = await Promise.all([
        estimateGas(
          betInvocation.functionName,
          betInvocation.args,
          25_000n,
          epochWriteGuard.wasPiggyback(),
        ),
        walletClient && walletActor
          ? withMiningRpcTimeout(
              walletClient.getBalance({ address: walletActor as `0x${string}` }),
              "bet.nativeBalance",
            ).catch(() => undefined)
          : Promise.resolve(undefined),
      ]);
      const resolvedFees = hasCompleteFeeOverrides(gasOverrides)
        ? undefined
        : await getBumpedFees();
      const overrides = mergeFeeOverrides(resolvedFees, gasOverrides);
      const writeContractAsync = readWriteContractAsync();
      const writeAuthorizedContract = async (
        args: Record<string, unknown>,
        calldata: `0x${string}`,
        gas: bigint,
      ) => {
        assertNormalFeeBudget(overrides, gas, APP_CHAIN_ID);
        await epochWriteGuard.assertBeforeWalletWrite();
        const actor = getActorAddress();
        if (!actor) throw new Error("Wallet actor is unavailable before mining submission.");
        const pendingState = await reserveSubmission(
          actor as `0x${string}`,
          calldata,
          targetEpoch,
          normalizedTiles,
          singleAmountRaw,
          txNonce,
        );
        const hash = await executeReservedMiningWalletSink(
          pendingState,
          epochWriteGuard.assertBeforeWalletWrite,
          () => {
            if (typeof pendingState.nonce === "number") {
              recordReservedBetNonce(actor, pendingState.nonce);
              onSubmissionNonce?.(pendingState.nonce);
            }
            return writeContractAsync({
              ...args,
              nonce: pendingState.nonce,
            });
          },
        );
        return { hash, pendingState };
      };
      await assertNativeGasBalance(gas, overrides, prefetchedWalletBalance);
      const submission = await writeAuthorizedContract({
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI,
        functionName: betInvocation.functionName,
        args: betInvocation.args,
        chainId: APP_CHAIN_ID,
        gas,
        ...(overrides ?? {}),
      }, calldata, gas);
      writeMiningTxPathState("wallet-write", "direct-wallet");
      return waitTrackedReceipt(submission.hash, undefined, submission.pendingState);
    },
    [
      agreementClients,
      assertNativeGasBalance,
      ensureAllowance,
      ensureContractPreflight,
      ensurePreferredWallet,
      estimateGas,
      getActorAddress,
      getBumpedFees,
      getExternalWalletProvider,
      recoverTrackedPending,
      readPublicClient,
      readSessionTransport,
      readSilentSend,
      readWriteContractAsync,
      readCanSettleExpiredToExpectedEpoch,
      readCurrentEpoch,
      readVaultLiquiditySafe,
      resolveStandingOrderReinvestEpoch,
      reserveSubmission,
      shouldShortCircuitRecoveredBet,
      waitReceipt,
      waitTrackedReceipt,
      onBetStageChange,
    ],
  );

  const placeBetsSilent = useCallback(
    async (
      tiles: number[],
      singleAmountRaw: bigint,
      gasOverrides?: GasOverrides,
      txNonce?: number,
      expectedEpoch?: bigint,
      assertBeforeSend?: () => Promise<void> | void,
      onSubmissionNonce?: (nonce: number) => void,
    ): Promise<ReceiptState> => {
      const normalizedTiles = normalizeTiles(tiles);
      if (normalizedTiles.length === 0) throw new Error("No valid tiles selected");
      onBetStageChange?.("preparing", null);
      await ensurePreferredWallet();
      await ensureContractPreflight();

      const client = readPublicClient();
      const sessionTransport = resolveSessionExecutionTransport({
        readSessionTransport,
        readSilentSend,
      });
      const silentSend: SilentSendFn | undefined = sessionTransport?.isReady()
        ? (tx, overridesArg) => sessionTransport.sendTransaction(tx, overridesArg)
        : undefined;
      if (!client || !silentSend) throw new Error("Privy wallet not ready");
      const actorForPending = getActorAddress();
      const priorPendingState = actorForPending
        ? readPendingMiningTxState(APP_CHAIN_ID, CONTRACT_ADDRESS, actorForPending)
        : null;
      const recoveredPending = await recoverTrackedPending();
      const recoveredResult = await shouldShortCircuitRecoveredBet(
        priorPendingState,
        recoveredPending,
        normalizedTiles,
        singleAmountRaw,
        expectedEpoch,
      );
      if (recoveredResult) {
        if (recoveredResult === "pending" && typeof priorPendingState?.nonce === "number") {
          recordReservedBetNonce(actorForPending, priorPendingState.nonce);
          onSubmissionNonce?.(priorPendingState.nonce);
        }
        return recoveredResult;
      }

      const observedCurrentEpoch = await ensureExpiredEpochReadyForBet({
        mode: "silent",
        expectedEpoch,
        client,
        agreementClients,
        getActorAddress,
        gasOverrides,
        getBumpedFees,
        assertNativeGasBalance,
        waitReceipt,
        silentSend,
        onStageChange: onBetStageChange,
      });

      const epochWriteGuard = createMiningEpochWriteGuard({
        expectedEpoch,
        initialObservedEpoch: observedCurrentEpoch,
        readCurrentEpoch,
        readCanSettleExpiredToExpectedEpoch,
        assertBeforeSend,
      });
      const [targetEpoch, liquidity] = await Promise.all([
        epochWriteGuard.establish(),
        readVaultLiquiditySafe(getActorAddress()),
      ]);
      const totalAmountRaw = singleAmountRaw * BigInt(normalizedTiles.length);
      const autoFundedWei = liquidity.vaultBal + liquidity.activeBetRewards;
      const standingReinvestEpoch = await resolveStandingOrderReinvestEpoch(
        getActorAddress(),
        targetEpoch,
        totalAmountRaw,
        autoFundedWei,
        liquidity.standingRewards,
      );
      const effectiveSelfFundedWei =
        standingReinvestEpoch !== null
          ? autoFundedWei + liquidity.standingRewards
          : autoFundedWei;
      const walletPullNeeded =
        totalAmountRaw > effectiveSelfFundedWei ? totalAmountRaw - effectiveSelfFundedWei : 0n;
      if (walletPullNeeded > 0n) {
        await ensureAllowance(
          walletPullNeeded,
          epochWriteGuard.assertBeforeWalletWrite,
          resolvePreferredApprovalAmount(walletPullNeeded),
        );
      }
      onBetStageChange?.("signing", null);

      const tileMask = tileIdsToMask(normalizedTiles);
      const silentBetInvocation = buildMiningBetInvocation(
        targetEpoch,
        tileMask,
        singleAmountRaw,
        standingReinvestEpoch,
      );
      const actor = getActorAddress();
      const [gas, prefetchedSilentBalance] = await Promise.all([
        estimateGas(
          silentBetInvocation.functionName,
          silentBetInvocation.args,
          35_000n,
          epochWriteGuard.wasPiggyback(),
        ),
        actor
          ? withMiningRpcTimeout(
              client.getBalance({ address: actor as `0x${string}` }),
              "bet.silentNativeBalance",
            ).catch(() => undefined)
          : Promise.resolve(undefined),
      ]);
      const resolvedSilentFees = hasCompleteFeeOverrides(gasOverrides)
        ? undefined
        : await getBumpedFees();
      const effectiveSilentOverrides = mergeFeeOverrides(resolvedSilentFees, gasOverrides);
      const data = encodeFunctionData({
        abi: GAME_ABI,
        functionName: silentBetInvocation.functionName,
        args: silentBetInvocation.args,
      });

      await assertNativeGasBalance(gas, effectiveSilentOverrides, prefetchedSilentBalance);

      if (!actor) throw new Error("Wallet actor is unavailable before mining submission.");
      const pendingState = await reserveSubmission(
        actor as `0x${string}`,
        data,
        targetEpoch,
        normalizedTiles,
        singleAmountRaw,
        txNonce,
      );
      const submission = await executeReservedMiningWalletSink(
        pendingState,
        async () => {
          await epochWriteGuard.assertBeforeWalletWrite();
          if (typeof pendingState.nonce === "number") {
            recordReservedBetNonce(actor, pendingState.nonce);
            onSubmissionNonce?.(pendingState.nonce);
          }
        },
        async () => {
          try {
            return {
              hash: await silentSend(
                {
                  to: CONTRACT_ADDRESS,
                  data,
                  gas,
                  nonce: pendingState.nonce,
                },
                effectiveSilentOverrides,
              ),
            };
          } catch (error) {
            if (shouldRecoverSilentSendAsPending(error)) {
              log.warn("Mine", "silent send may already be pending, avoiding duplicate wallet fallback", error);
              return { hash: null };
            }
            throw error;
          }
        },
      );
      if (!submission.hash) {
        releasePendingMiningActorLock(APP_CHAIN_ID, actor);
        return "pending";
      }
      const hash = submission.hash;
      try {
        writeMiningTxPathState("standard-silent", "legacy-silent");
        log.info("Mine", "using standard silent bet path", {
          tileCount: normalizedTiles.length,
          totalAmountRaw,
          hash,
        });
      } catch (error) {
        log.warn("Mine", "submitted silent mining transaction could not update local path diagnostics", error);
      }

      return waitTrackedReceipt(hash, client, pendingState);
    },
    [
      agreementClients,
      assertNativeGasBalance,
      ensureAllowance,
      ensureContractPreflight,
      ensurePreferredWallet,
      estimateGas,
      getActorAddress,
      getBumpedFees,
      readPublicClient,
      readCanSettleExpiredToExpectedEpoch,
      readCurrentEpoch,
      readSessionTransport,
      readSilentSend,
      readVaultLiquiditySafe,
      resolveStandingOrderReinvestEpoch,
      recoverTrackedPending,
      reserveSubmission,
      shouldShortCircuitRecoveredBet,
      waitReceipt,
      waitTrackedReceipt,
      onBetStageChange,
    ],
  );

  return useMemo(
    () => ({
      placeBets,
      placeBetsSilent,
    }),
    [placeBets, placeBetsSilent],
  );
}

"use client";

import { useCallback, useMemo } from "react";
import { encodeFunctionData } from "viem";
import type { PublicClient } from "viem";
import {
  APP_CHAIN_ID,
  CONTRACT_ADDRESS,
  GAME_ABI,
} from "../lib/constants";
import { resolvePreferredApprovalAmount } from "../lib/approvalPolicy";
import {
  assertNormalFeeBudget,
  hasCompleteFeeOverrides,
  mergeFeeOverrides,
} from "../lib/lineaFees";
import { log } from "../lib/logger";
import {
  attachPendingMiningTxHash,
  clearVerifiedPendingMiningTxState,
  PendingMiningTxSafetyError,
  readPendingMiningTxState,
  recoverAndClearPendingMiningTx,
  reservePendingMiningTxIntent,
  writeMiningTxPathState,
  type PendingMiningTxRecovery,
  type PendingMiningTxState,
} from "../lib/miningTxPath";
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
  readCurrentEpoch: () => Promise<unknown>;
  readCanSettleExpiredToExpectedEpoch?: (expected: bigint, observedCurrent: bigint) => Promise<boolean>;
  assertBeforeSend?: () => Promise<void> | void;
}

export function createMiningEpochWriteGuard({
  expectedEpoch,
  readCurrentEpoch,
  readCanSettleExpiredToExpectedEpoch,
  assertBeforeSend,
}: CreateMiningEpochWriteGuardOptions) {
  let targetEpoch: bigint | null = null;
  let piggybackSettlement = false;

  const readAndAssertCurrent = async (expected: bigint | undefined) => {
    if (typeof expected !== "bigint" || expected < 1n) {
      throw new Error("Expected epoch is unavailable or unsafe. Refresh chain state before retrying.");
    }
    const currentEpoch = await readCurrentEpoch();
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
      targetEpoch = await readAndAssertCurrent(expectedEpoch);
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

interface UseMiningStandardBetPathOptions {
  assertNativeGasBalance: (gas: bigint, gasOverrides?: GasOverrides) => Promise<void>;
  assertSufficientAllowance: (requiredRaw: bigint) => Promise<void>;
  ensureAllowance: (
    requiredRaw: bigint,
    assertBeforeSend?: () => Promise<void> | void,
    approvalAmount?: bigint,
  ) => Promise<void>;
  ensureContractPreflight: () => Promise<void>;
  estimateGas: (
    functionName: "betPacked" | "placeBatchBetsBitmapForEpoch",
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
  readWriteContractAsync: () => (args: unknown) => Promise<`0x${string}`>;
  ensurePreferredWallet: () => Promise<void> | void;
  getActorAddress: () => string | null;
  onBetStageChange?: (stage: "settling" | "signing" | "confirming", txHash: `0x${string}` | null) => void;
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
  readWriteContractAsync,
  ensurePreferredWallet,
  getActorAddress,
  onBetStageChange,
}: UseMiningStandardBetPathOptions) {
  const agreementClients = useMemo(() => getSharedPendingMiningAgreementClients(), []);

  const readVaultBalanceSafe = useCallback(
    async (actor: string | null) => {
      const client = readPublicClient();
      if (!client || !actor) return 0n;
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
        return typeof bal === "bigint" && bal > 0n ? bal : 0n;
      } catch {
        return 0n;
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
      const [endBlockRaw, epochData, headBlock] = await Promise.all([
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
          client.getBlockNumber(),
          "bet.blockNumberBeforeSend",
          8_000,
        ),
      ]);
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
      return headBlock > targetBlock && headBlock <= targetBlock + 255n;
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
      await ensureExpiredEpochReadyForBet({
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
        readCurrentEpoch,
        readCanSettleExpiredToExpectedEpoch,
        assertBeforeSend,
      });
      const targetEpoch = await epochWriteGuard.establish();
      const totalAmountRaw = singleAmountRaw * BigInt(normalizedTiles.length);
      const vaultBalanceWei = await readVaultBalanceSafe(getActorAddress());
      const walletPullNeeded = totalAmountRaw > vaultBalanceWei ? totalAmountRaw - vaultBalanceWei : 0n;
      if (walletPullNeeded > 0n) {
        await ensureAllowance(
          walletPullNeeded,
          epochWriteGuard.assertBeforeWalletWrite,
          resolvePreferredApprovalAmount(walletPullNeeded),
        );
        await assertSufficientAllowance(walletPullNeeded);
      }
      onBetStageChange?.("signing", null);
      const tileMask = tileIdsToMask(normalizedTiles);
      const packedBetWord = tryEncodePackedBetWord(targetEpoch, tileMask, singleAmountRaw);
      const betInvocation =
        packedBetWord !== null
          ? {
              functionName: "betPacked" as const,
              args: [packedBetWord] as const,
            }
          : {
              functionName: "placeBatchBetsBitmapForEpoch" as const,
              args: [targetEpoch, tileMask, singleAmountRaw] as const,
            };
      const gas = await estimateGas(
        betInvocation.functionName,
        betInvocation.args,
        25_000n,
        epochWriteGuard.wasPiggyback(),
      );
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
      await assertNativeGasBalance(gas, overrides);
      const calldata = encodeFunctionData({
        abi: GAME_ABI,
        functionName: betInvocation.functionName,
        args: betInvocation.args,
      });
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
      assertSufficientAllowance,
      ensureAllowance,
      ensureContractPreflight,
      ensurePreferredWallet,
      estimateGas,
      getActorAddress,
      getBumpedFees,
      recoverTrackedPending,
      readPublicClient,
      readWriteContractAsync,
      readCanSettleExpiredToExpectedEpoch,
      readCurrentEpoch,
      readVaultBalanceSafe,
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
      await ensurePreferredWallet();
      await ensureContractPreflight();

      const client = readPublicClient();
      const silentSend = readSilentSend();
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

      await ensureExpiredEpochReadyForBet({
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
        readCurrentEpoch,
        readCanSettleExpiredToExpectedEpoch,
        assertBeforeSend,
      });
      const targetEpoch = await epochWriteGuard.establish();
      const totalAmountRaw = singleAmountRaw * BigInt(normalizedTiles.length);
      const vaultBalanceWei = await readVaultBalanceSafe(getActorAddress());
      const walletPullNeeded = totalAmountRaw > vaultBalanceWei ? totalAmountRaw - vaultBalanceWei : 0n;
      if (walletPullNeeded > 0n) {
        await ensureAllowance(
          walletPullNeeded,
          epochWriteGuard.assertBeforeWalletWrite,
          resolvePreferredApprovalAmount(walletPullNeeded),
        );
        await assertSufficientAllowance(walletPullNeeded);
      }
      onBetStageChange?.("signing", null);

      const tileMask = tileIdsToMask(normalizedTiles);
      const packedSilentBetWord = tryEncodePackedBetWord(targetEpoch, tileMask, singleAmountRaw);
      const silentBetInvocation =
        packedSilentBetWord !== null
          ? {
              functionName: "betPacked" as const,
              args: [packedSilentBetWord] as const,
            }
          : {
              functionName: "placeBatchBetsBitmapForEpoch" as const,
              args: [targetEpoch, tileMask, singleAmountRaw] as const,
            };
      const gas = await estimateGas(
        silentBetInvocation.functionName,
        silentBetInvocation.args,
        35_000n,
        epochWriteGuard.wasPiggyback(),
      );
      const resolvedSilentFees = hasCompleteFeeOverrides(gasOverrides)
        ? undefined
        : await getBumpedFees();
      const effectiveSilentOverrides = mergeFeeOverrides(resolvedSilentFees, gasOverrides);
      const data = encodeFunctionData({
        abi: GAME_ABI,
        functionName: silentBetInvocation.functionName,
        args: silentBetInvocation.args,
      });

      await assertNativeGasBalance(gas, effectiveSilentOverrides);

      const actor = getActorAddress();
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
      if (!submission.hash) return "pending";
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
      assertSufficientAllowance,
      ensureAllowance,
      ensureContractPreflight,
      ensurePreferredWallet,
      estimateGas,
      getActorAddress,
      getBumpedFees,
      readPublicClient,
      readCanSettleExpiredToExpectedEpoch,
      readCurrentEpoch,
      readSilentSend,
      readVaultBalanceSafe,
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

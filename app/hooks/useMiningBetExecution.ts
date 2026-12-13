"use client";

import { useCallback, useMemo } from "react";
import type { PublicClient } from "viem";
import { log } from "../lib/logger";
import type { GasOverrides, SilentSendFn } from "./useMining.types";
import type { ReceiptState } from "./useMining.stateTypes";
import {
  isAmbiguousPendingTxError,
  isDeterministicBetExecutionError,
  shouldAbortSilentFallback,
} from "./useMining.shared";
import { useMiningStandardBetPath } from "./useMiningStandardBetPath";

interface UseMiningBetExecutionOptions {
  assertNativeGasBalance: (gas: bigint, gasOverrides?: GasOverrides) => Promise<void>;
  assertSufficientAllowance: (requiredRaw: bigint) => Promise<void>;
  ensureAllowance: (
    requiredRaw: bigint,
    assertBeforeSend?: () => Promise<void> | void,
    approvalAmount?: bigint,
  ) => Promise<void>;
  ensureContractPreflight: () => Promise<void>;
  estimateGas: (
    functionName: "betPacked" | "placeBatchBetsBitmapForEpoch" | "reinvestBetsBitmapForEpoch",
    args: readonly unknown[],
    extraBuffer: bigint,
    isPiggyback?: boolean,
  ) => Promise<bigint>;
  getBumpedFees: (bumpBps?: bigint) => Promise<GasOverrides | undefined>;
  getActorAddress: () => string | null;
  waitReceipt: (hash: `0x${string}`, client?: PublicClient) => Promise<ReceiptState>;
  readPublicClient: () => PublicClient | undefined;
  readSilentSend: () => SilentSendFn | undefined;
  readWriteContractAsync: () => (args: unknown) => Promise<`0x${string}`>;
  ensurePreferredWallet: () => Promise<void> | void;
  onBetStageChange?: (stage: "settling" | "signing" | "confirming", txHash: `0x${string}` | null) => void;
}

export function useMiningBetExecution({
  assertNativeGasBalance,
  assertSufficientAllowance,
  ensureAllowance,
  ensureContractPreflight,
  estimateGas,
  getBumpedFees,
  getActorAddress,
  waitReceipt,
  readPublicClient,
  readSilentSend,
  readWriteContractAsync,
  ensurePreferredWallet,
  onBetStageChange,
}: UseMiningBetExecutionOptions) {
  const { placeBets, placeBetsSilent } = useMiningStandardBetPath({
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
  });

  /** Try silent, then wallet-write, in order of preference. */
  const placeBetsPreferSilent = useCallback(
    async (
      tiles: number[],
      singleAmountRaw: bigint,
      gasOverrides?: GasOverrides,
      txNonce?: number,
      expectedEpoch?: bigint,
    ): Promise<ReceiptState> => {
      // --- Standard silent path ---
      const silentSend = readSilentSend();
      if (silentSend) {
        try {
          return await placeBetsSilent(tiles, singleAmountRaw, gasOverrides, txNonce, expectedEpoch);
        } catch (error) {
          if (isAmbiguousPendingTxError(error)) {
            throw error;
          }
          if (isDeterministicBetExecutionError(error)) {
            throw error;
          }
          if (shouldAbortSilentFallback(error)) {
            throw error;
          }
          log.warn("Mine", "silent send failed, fallback to wallet write", error);
        }
      }

      // --- Wallet write fallback ---
      return placeBets(tiles, singleAmountRaw, gasOverrides, txNonce, expectedEpoch);
    },
    [placeBets, placeBetsSilent, readSilentSend],
  );

  return useMemo(
    () => ({
      placeBets,
      placeBetsSilent,
      placeBetsPreferSilent,
    }),
    [placeBets, placeBetsPreferSilent, placeBetsSilent],
  );
}

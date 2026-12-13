"use client";

import { useCallback, useMemo } from "react";
import type { PublicClient } from "viem";
import type { Eip1193LikeProvider } from "../lib/eip5792Batch";
import { log } from "../lib/logger";
import {
  createErc7715SessionTransport,
  createPrivySilentSessionTransport,
  Erc7715SessionExpiredError,
  isErc7715SessionExpiredError,
  isPrivySessionExpiredError,
  resolveSessionExecutionTransport,
  type Erc7715SessionPermissionContext,
  type SessionExecutionTransport,
  type SessionExecutionTransportKind,
  type SessionExecutionTxRequest,
} from "../lib/sessionExecutionTransport";
import type { GasOverrides, SilentSendFn } from "./useMining.types";
import type { ReceiptState } from "./useMining.stateTypes";
import {
  isAmbiguousPendingTxError,
  isDeterministicBetExecutionError,
  shouldAbortSilentFallback,
} from "./useMining.shared";
import { useMiningStandardBetPath } from "./useMiningStandardBetPath";

export {
  createErc7715SessionTransport,
  createPrivySilentSessionTransport,
  Erc7715SessionExpiredError,
  isErc7715SessionExpiredError,
  isPrivySessionExpiredError,
  resolveSessionExecutionTransport,
  type Erc7715SessionPermissionContext,
  type SessionExecutionTransport,
  type SessionExecutionTransportKind,
  type SessionExecutionTxRequest,
};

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
    functionName: "betPacked" | "reinvestPacked" | "placeBatchBetsBitmapForEpoch" | "reinvestBetsBitmapForEpoch",
    args: readonly unknown[],
    extraBuffer: bigint,
    isPiggyback?: boolean,
  ) => Promise<bigint>;
  getBumpedFees: (bumpBps?: bigint) => Promise<GasOverrides | undefined>;
  getActorAddress: () => string | null;
  getExternalWalletProvider?: () => Promise<Eip1193LikeProvider | null>;
  waitReceipt: (hash: `0x${string}`, client?: PublicClient) => Promise<ReceiptState>;
  readPublicClient: () => PublicClient | undefined;
  readSilentSend: () => SilentSendFn | undefined;
  readSessionTransport?: () => SessionExecutionTransport | null | undefined;
  readWriteContractAsync: () => (args: unknown) => Promise<`0x${string}`>;
  ensurePreferredWallet: () => Promise<void> | void;
  onBetStageChange?: (stage: "preparing" | "settling" | "signing" | "confirming", txHash: `0x${string}` | null) => void;
}

export function useMiningBetExecution({
  assertNativeGasBalance,
  assertSufficientAllowance,
  ensureAllowance,
  ensureContractPreflight,
  estimateGas,
  getBumpedFees,
  getActorAddress,
  getExternalWalletProvider,
  waitReceipt,
  readPublicClient,
  readSilentSend,
  readSessionTransport,
  readWriteContractAsync,
  ensurePreferredWallet,
  onBetStageChange,
}: UseMiningBetExecutionOptions) {
  const resolveActiveSessionTransport = useCallback(
    () =>
      resolveSessionExecutionTransport({
        readSessionTransport,
        readSilentSend,
      }),
    [readSessionTransport, readSilentSend],
  );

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
    readSessionTransport: resolveActiveSessionTransport,
    readWriteContractAsync,
    ensurePreferredWallet,
    getActorAddress,
    getExternalWalletProvider,
    onBetStageChange,
  });

  /** Try active session execution transport (Privy embedded / future ERC-7715), then wallet-write. */
  const placeBetsPreferSilent = useCallback(
    async (
      tiles: number[],
      singleAmountRaw: bigint,
      gasOverrides?: GasOverrides,
      txNonce?: number,
      expectedEpoch?: bigint,
    ): Promise<ReceiptState> => {
      // --- Session execution path (Privy embedded or ERC-7715 session transport) ---
      const sessionTransport = resolveActiveSessionTransport();
      if (sessionTransport?.isReady()) {
        try {
          return await placeBetsSilent(tiles, singleAmountRaw, gasOverrides, txNonce, expectedEpoch);
        } catch (error) {
          if (isAmbiguousPendingTxError(error)) {
            throw error;
          }
          if (isDeterministicBetExecutionError(error)) {
            throw error;
          }
          if (shouldAbortSilentFallback(error) || sessionTransport.isSessionExpiredError?.(error)) {
            throw error;
          }
          log.warn("Mine", `session transport (${sessionTransport.kind}) failed, fallback to wallet write`, error);
        }
      }

      // --- Wallet write fallback ---
      return placeBets(tiles, singleAmountRaw, gasOverrides, txNonce, expectedEpoch);
    },
    [placeBets, placeBetsSilent, resolveActiveSessionTransport],
  );

  return useMemo(
    () => ({
      placeBets,
      placeBetsSilent,
      placeBetsPreferSilent,
      readSessionTransport: resolveActiveSessionTransport,
    }),
    [placeBets, placeBetsPreferSilent, placeBetsSilent, resolveActiveSessionTransport],
  );
}

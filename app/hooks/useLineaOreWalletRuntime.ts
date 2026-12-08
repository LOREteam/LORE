"use client";

import { useMemo } from "react";
import type { PublicClient } from "viem";
import type { useWriteContract } from "wagmi";
import type { WagmiBalanceLike } from "../lib/balanceFormatting";
import type { WalletBalanceDataStatus } from "../lib/walletBalanceDataStatus";
import { useEmbeddedWalletUi } from "./useEmbeddedWalletUi";
import { usePageWalletOverview } from "./usePageWalletOverview";

type NotifyFn = (message: string, tone?: "info" | "success" | "warning" | "danger") => void;
type WriteContractAsyncFn = ReturnType<typeof useWriteContract>["writeContractAsync"];
type SilentSendFn = (
  tx: { to: `0x${string}`; data?: `0x${string}`; value?: bigint; gas?: bigint; nonce?: number; feeMode?: "normal" | "keeper" },
  gasOverrides?: { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint; gasPrice?: bigint },
) => Promise<`0x${string}`>;
type ExternalSendFn = (tx: { to: `0x${string}`; data?: `0x${string}`; value?: bigint; gas?: bigint }) => Promise<`0x${string}`>;

interface UseLineaOreWalletRuntimeOptions {
  address?: `0x${string}`;
  normalizedEmbeddedAddress?: `0x${string}`;
  formattedLineaBalance: string | null;
  embeddedTokenBalance: WagmiBalanceLike;
  embeddedTokenPending: boolean;
  embeddedTokenStatus: WalletBalanceDataStatus;
  refetchEmbeddedTokenBalance: () => Promise<unknown> | unknown;
  isPageVisible: boolean;
  embeddedWalletAddress: string | null;
  externalWalletAddress: string | null;
  writeContractAsync: WriteContractAsyncFn;
  sendTransactionSilent?: SilentSendFn;
  sendTransactionFromExternal: ExternalSendFn;
  publicClient?: PublicClient;
  notify: NotifyFn;
  openWalletSettings: () => void;
  minEthForGas: number;
  minEthWithdrawReserveWei: bigint;
  onRewardClaimed?: () => void;
}

export function useLineaOreWalletRuntime({
  address,
  normalizedEmbeddedAddress,
  formattedLineaBalance,
  embeddedTokenBalance,
  embeddedTokenPending,
  embeddedTokenStatus,
  refetchEmbeddedTokenBalance,
  isPageVisible,
  embeddedWalletAddress,
  writeContractAsync,
  sendTransactionSilent,
  sendTransactionFromExternal,
  publicClient,
  notify,
  openWalletSettings,
  minEthForGas,
  minEthWithdrawReserveWei,
  onRewardClaimed,
}: UseLineaOreWalletRuntimeOptions) {
  const walletOverview = usePageWalletOverview({
    address,
    normalizedEmbeddedAddress,
    formattedLineaBalance,
    embeddedTokenBalance,
    embeddedTokenPending,
    embeddedTokenStatus,
    refetchEmbeddedTokenBalance,
    isPageVisible,
  });

  const walletUi = useEmbeddedWalletUi(embeddedWalletAddress);

  return useMemo(
    () => ({
      ...walletOverview,
      ...walletUi,
      writeContractAsync,
      sendTransactionSilent,
      sendTransactionFromExternal,
      publicClient,
      notify,
      openWalletSettings,
      isPageVisible,
      minEthForGas,
      minEthWithdrawReserveWei,
      onRewardClaimed,
    }),
    [
      isPageVisible,
      minEthForGas,
      minEthWithdrawReserveWei,
      notify,
      onRewardClaimed,
      openWalletSettings,
      publicClient,
      sendTransactionFromExternal,
      sendTransactionSilent,
      walletOverview,
      walletUi,
      writeContractAsync,
    ],
  );
}

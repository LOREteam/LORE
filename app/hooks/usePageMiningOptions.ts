"use client";

import { useCallback, useMemo } from "react";

type NotifyTone = "info" | "success" | "warning" | "danger";
type NotifyFn = (message: string, tone?: NotifyTone) => void;
type SilentSendFn = (
  tx: { to: `0x${string}`; data?: `0x${string}`; value?: bigint; gas?: bigint; nonce?: number },
  gasOverrides?: { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint } | { gasPrice?: bigint },
) => Promise<`0x${string}`>;
type RefreshSessionFn = () => Promise<void>;
type PlaySoundFn = (name: "autoBet") => void;

interface UsePageMiningOptions {
  embeddedWalletAddress?: string | null;
  ensureEmbeddedWallet?: () => Promise<void> | void;
  getExternalWalletProvider?: () => Promise<{ request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } | null>;
  getAccessToken: () => Promise<string | null>;
  notify: NotifyFn;
  playSound: PlaySoundFn;
  refetchAllowance: () => void;
  refetchEpoch?: () => void;
  refetchGridEpochData?: () => void;
  refetchTileData: () => void;
  refetchUserBets: () => void;
  sendTransactionSilent?: SilentSendFn;
  writeContractAsync?: (args: unknown) => Promise<`0x${string}`>;
  readOnlyReason?: string | null;
  wrongNetwork?: boolean;
}

export function createChainSwitchingWriteForwarder({
  hasEmbeddedWallet,
  activeExternalChainId,
  appChainId,
  ensureExternalWalletOnAppChain,
  writeContractAsync,
}: {
  hasEmbeddedWallet: boolean;
  activeExternalChainId: number | null;
  appChainId: number;
  ensureExternalWalletOnAppChain: () => Promise<void>;
  writeContractAsync: (args: unknown) => Promise<`0x${string}`>;
}) {
  return async (args: unknown) => {
    if (!hasEmbeddedWallet && activeExternalChainId !== null && activeExternalChainId !== appChainId) {
      await ensureExternalWalletOnAppChain();
    }
    return writeContractAsync(args);
  };
}

export function usePageMiningOptions({
  embeddedWalletAddress,
  ensureEmbeddedWallet,
  getExternalWalletProvider,
  getAccessToken,
  notify,
  playSound,
  refetchAllowance,
  refetchEpoch,
  refetchGridEpochData,
  refetchTileData,
  refetchUserBets,
  sendTransactionSilent,
  writeContractAsync,
  readOnlyReason = null,
  wrongNetwork = false,
}: UsePageMiningOptions) {
  const refreshSession = useCallback<RefreshSessionFn>(async () => {
    await getAccessToken();
  }, [getAccessToken]);

  return useMemo(() => ({
    refetchAllowance,
    refetchTileData,
    refetchUserBets,
    refetchEpoch,
    refetchGridEpochData,
    preferredAddress: embeddedWalletAddress || undefined,
    ensurePreferredWallet: embeddedWalletAddress ? ensureEmbeddedWallet : undefined,
    getExternalWalletProvider,
    sendTransactionSilent,
    writeContractAsync,
    refreshSession,
    onAutoMineBetConfirmed: () => playSound("autoBet"),
    onNotify: notify,
    readOnlyReason,
    wrongNetwork,
  }), [
    refetchAllowance,
    refetchTileData,
    refetchUserBets,
    refetchEpoch,
    refetchGridEpochData,
    embeddedWalletAddress,
    ensureEmbeddedWallet,
    getExternalWalletProvider,
    sendTransactionSilent,
    writeContractAsync,
    refreshSession,
    playSound,
    notify,
    readOnlyReason,
    wrongNetwork,
  ]);
}

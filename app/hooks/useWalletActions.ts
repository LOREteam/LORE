"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPublicClient, encodeFunctionData, getAddress, http, isAddress } from "viem";
import type { PublicClient } from "viem";
import { useReadContract } from "wagmi";
import type { useWriteContract } from "wagmi";
import { getStableLineaReadRpcs } from "../../config/publicConfig";
import { formatBalanceFixed } from "../lib/balanceFormatting";
import {
  APP_CHAIN,
  APP_CHAIN_ID,
  APP_CHAIN_NAME,
  APP_NETWORK,
  CONTRACT_ADDRESS,
  GAME_ABI,
  LINEA_TOKEN_ADDRESS,
  TOKEN_ABI,
  TX_RECEIPT_TIMEOUT_MS,
} from "../lib/constants";
import { getFallbackFeeOverrides, getKeeperFeeOverrides } from "../lib/lineaFees";
import { log } from "../lib/logger";
import { isUserRejection, normalizeDecimalInput } from "../lib/utils";
import { parsePositiveLineaAmountWei } from "../lib/tokenAmountMath";
import { getExplorerTxUrl } from "../lib/explorerLinks";
import { acquireEoaNonceLockLease, withEoaNonceLock } from "../lib/eoaNonceLock";
import {
  createWalletTransferIntent,
  getWalletTransferIntentErrorHash,
  isWalletTransferIntentError,
  reconcileWalletTransferReplacementCandidate,
  resolveWalletTransferIntent,
  selectWalletTransferAgreementRpcUrls,
  waitForStableWalletTransferReceipt,
  waitForWalletTransferIntentReceipt,
  WalletTransferIntentError,
  WalletTransactionRevertedError,
  type WalletTransferIntent,
  type WalletTransferIntentDetails,
  type WalletTransferReceiptClients,
  hasTrackedWalletTransferNonce,
} from "../lib/walletTransferIntent";
import { isSafeExternalWalletProviderContextError } from "../lib/externalWalletProviderContext";
import {
  clearVerifiedPendingMiningApprovalState,
  clearVerifiedPendingMiningTxState,
  hasTrackedMiningNonce,
  readPendingMiningApprovalState,
  readPendingMiningTxState,
  recoverAndClearPendingMiningTx,
  recoverPendingMiningApproval,
} from "../lib/miningTxPath";
import { getSharedPendingMiningAgreementClients } from "../lib/sharedAgreementClients";
import {
  isAmbiguousPendingTxError,
  isSessionExpiredError,
  isWalletUnavailableError,
  isWrongNetworkError,
  withMiningRpcTimeout,
} from "./useMining.shared";

type NotifyFn = (message: string, tone?: "info" | "success" | "warning" | "danger") => void;
type SilentSendFn = (
  tx: { to: `0x${string}`; data?: `0x${string}`; value?: bigint; gas?: bigint; nonce?: number; feeMode?: "normal" | "keeper"; transferIntent?: WalletTransferIntentDetails },
  gasOverrides?: { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint; gasPrice?: bigint },
) => Promise<`0x${string}`>;
type ExternalSendFn = (tx: { to: `0x${string}`; data?: `0x${string}`; value?: bigint; gas?: bigint; expectedActor?: `0x${string}`; transferIntent?: WalletTransferIntentDetails }) => Promise<`0x${string}`>;
type WriteContractAsyncFn = ReturnType<typeof useWriteContract>["writeContractAsync"];
type BalanceData = { value: bigint } | null | undefined;
type ReceiptState = "confirmed" | "pending";

export interface WalletTransferFeedback {
  tone: "info" | "success" | "warning" | "danger";
  message: string;
  txHash?: `0x${string}`;
}

const FEEDBACK_TX_URL_RE = /https:\/\/(?:sepolia\.)?lineascan\.build\/tx\/(0x[0-9a-fA-F]{64})/;

function buildTransferFeedback(message: string, tone: WalletTransferFeedback["tone"]): WalletTransferFeedback {
  const match = message.match(FEEDBACK_TX_URL_RE);
  if (!match) return { tone, message };
  const cleaned = message
    .replace(match[0], "")
    .replace(/\s*\(\s*\)\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return { tone, message: cleaned, txHash: match[1] as `0x${string}` };
}

const RESOLVER_REWARD_LARGE_DISPLAY_WEI = 100n * 10n ** 18n;
const TOKEN_TRANSFER_GAS_LIMIT = 120_000n;

function createWalletTransferReceiptClients(): WalletTransferReceiptClients | null {
  const configuredRpcs = APP_NETWORK === "mainnet"
    ? process.env.NEXT_PUBLIC_LINEA_RPCS
    : process.env.NEXT_PUBLIC_LINEA_SEPOLIA_RPCS;
  try {
    const urls = selectWalletTransferAgreementRpcUrls(
      getStableLineaReadRpcs(configuredRpcs, APP_NETWORK),
    );
    return [
      createPublicClient({ chain: APP_CHAIN, transport: http(urls[0]) }),
      createPublicClient({ chain: APP_CHAIN, transport: http(urls[1]) }),
    ];
  } catch {
    return null;
  }
}

const WALLET_TRANSFER_RECEIPT_CLIENTS = createWalletTransferReceiptClients();

function formatWalletTransferFailure(error: unknown, asset: "ETH" | "LINEA") {
  const message = error instanceof Error ? error.message : "";
  if (isSafeExternalWalletProviderContextError(error)) {
    if (error.code === "wallet_transfer_intent_external_chain_changed") {
      return `${asset} transfer was not submitted because the external wallet changed networks. Switch to ${APP_CHAIN_NAME} and retry.`;
    }
    if (error.code === "wallet_transfer_intent_external_account_unavailable") {
      return `${asset} transfer was not submitted because no external wallet account is selected. Select an account and retry.`;
    }
  }
  if (message.includes("wallet_transfer_intent_actor_changed")) {
    return `${asset} transfer was not submitted because the selected external account changed. Review the account and retry.`;
  }
  if (message.includes("wallet_transfer_transaction_missing_manual_reconciliation")) {
    return `${asset} transfer hash is missing from both RPCs. Do not retry automatically; manual nonce reconciliation is required.`;
  }
  if (message.includes("wallet_transfer_transaction_")) {
    return `${asset} transfer transaction details do not match the approved request across both RPCs. Do not retry automatically; manual transaction reconciliation is required.`;
  }
  if (message.includes("wallet_transfer_replacement_")) {
    return `${asset} transfer was replaced, but both RPCs did not prove an exact gas-only reprice. Do not retry automatically; manual transaction reconciliation is required.`;
  }
  if (message.includes("wallet_transfer_intent_resolution_mismatch")) {
    return `${asset} transfer receipt was verified, but its local safety intent could not be cleared. Do not retry until storage reconciliation succeeds.`;
  }
  if (isWalletTransferIntentError(error)) {
    return `${asset} transfer is still unresolved. Check wallet activity and the latest/pending nonce status before retrying.`;
  }
  if (/\btimed out\b|\btimeout\b/i.test(message)) {
    return `${asset} transfer status is unknown after a wallet timeout. Check wallet activity before retrying.`;
  }
  if (isAmbiguousPendingTxError(error)) {
    return `${asset} transfer may already be pending. Check wallet activity before retrying.`;
  }
  if (isWrongNetworkError(error)) {
    return `${asset} transfer failed: wallet is on the wrong network. Switch to ${APP_CHAIN_NAME} and retry.`;
  }
  if (isSessionExpiredError(error)) {
    return `${asset} transfer failed: wallet session expired. Log in again and retry.`;
  }
  if (isWalletUnavailableError(error)) {
    return `${asset} transfer failed: wallet is not ready. Reconnect the wallet and retry.`;
  }
  if (/\brevert(?:ed)?\b|execution reverted/i.test(message)) {
    return `${asset} transfer reverted on-chain. Funds were not moved.`;
  }
  if (/transaction gas limit cap exceeded/i.test(message)) {
    return `${asset} transfer was rejected before submission. Check the amount and try again.`;
  }
  if (/insufficient funds|not enough (?:eth|funds)|exceeds balance/i.test(message)) {
    return `${asset} transfer failed: not enough balance or ETH for gas.`;
  }
  if (/rpc|provider|infura|alchemy|sendrawtransaction|sendtransaction|json-rpc/i.test(message)) {
    return `${asset} transfer could not be submitted through the wallet provider. Check wallet activity before retrying.`;
  }
  return `${asset} transfer failed. Check wallet balance and try again.`;
}

function formatWalletActionFailure(error: unknown, action: string, fallback: string) {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("pending_tx_repair_tracked_nonce")) {
    return "This nonce belongs to a tracked transfer, bet, or approval. Reconcile that transaction instead of replacing it.";
  }
  if (/\btimed out\b|\btimeout\b/i.test(message)) {
    return `${action} status is unknown after a wallet timeout. Check wallet activity before retrying.`;
  }
  if (isAmbiguousPendingTxError(error)) {
    return `${action} may already be pending. Check wallet activity before retrying.`;
  }
  if (isWrongNetworkError(error)) {
    return `${action} failed: wallet is on the wrong network. Switch to ${APP_CHAIN_NAME} and retry.`;
  }
  if (isSessionExpiredError(error)) {
    return `${action} failed: wallet session expired. Log in again and retry.`;
  }
  if (isWalletUnavailableError(error)) {
    return `${action} failed: wallet is not ready. Reconnect the wallet and retry.`;
  }
  if (/\brevert(?:ed)?\b|execution reverted/i.test(message)) {
    return `${action} reverted on-chain. No funds were moved by this action.`;
  }
  if (/insufficient funds|not enough (?:eth|funds)|exceeds balance/i.test(message)) {
    return `${action} failed: not enough balance or ETH for gas.`;
  }
  if (/rpc|provider|infura|alchemy|sendrawtransaction|sendtransaction|json-rpc/i.test(message)) {
    return `${action} could not be submitted through the wallet provider. Check wallet activity before retrying.`;
  }
  return fallback;
}

function normalizePendingTransactionNonce(value: unknown): number | null {
  if (typeof value === "bigint") {
    if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(value);
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value;
}

export function assertPendingTxRepairNonceIsUntracked(
  chainId: number,
  actor: string,
  nonce: number,
) {
  if (
    hasTrackedWalletTransferNonce(chainId, actor, nonce) ||
    hasTrackedMiningNonce(chainId, actor, nonce)
  ) {
    throw new Error("pending_tx_repair_tracked_nonce");
  }
}

export function resolveVaultAndClaimableTotalWei(
  vaultBalanceRaw: unknown,
  totalClaimableRaw: unknown,
): { totalWei: bigint; vaultWei: bigint; pendingPayoutsWei: bigint } {
  const vaultFromRead = typeof vaultBalanceRaw === "bigint" && vaultBalanceRaw >= 0n ? vaultBalanceRaw : 0n;
  if (Array.isArray(totalClaimableRaw) && totalClaimableRaw.length >= 5) {
    const vaultBal =
      typeof totalClaimableRaw[0] === "bigint" && totalClaimableRaw[0] >= 0n ? totalClaimableRaw[0] : vaultFromRead;
    const activeBetWin =
      typeof totalClaimableRaw[1] === "bigint" && totalClaimableRaw[1] >= 0n ? totalClaimableRaw[1] : 0n;
    const activeBetNearMiss =
      typeof totalClaimableRaw[2] === "bigint" && totalClaimableRaw[2] >= 0n ? totalClaimableRaw[2] : 0n;
    const standingWin =
      typeof totalClaimableRaw[3] === "bigint" && totalClaimableRaw[3] >= 0n ? totalClaimableRaw[3] : 0n;
    const standingNearMiss =
      typeof totalClaimableRaw[4] === "bigint" && totalClaimableRaw[4] >= 0n ? totalClaimableRaw[4] : 0n;
    const pendingPayoutsWei = activeBetWin + activeBetNearMiss + standingWin + standingNearMiss;
    return {
      totalWei: vaultBal + pendingPayoutsWei,
      vaultWei: vaultBal,
      pendingPayoutsWei,
    };
  }
  return {
    totalWei: vaultFromRead,
    vaultWei: vaultFromRead,
    pendingPayoutsWei: 0n,
  };
}

export function hasSufficientEthForTokenWithdraw(
  ethBalanceWei: bigint | undefined | null,
  minEthWithdrawReserveWei: bigint,
): boolean {
  if (ethBalanceWei === undefined || ethBalanceWei === null) return true;
  if (ethBalanceWei <= 0n) return false;
  if (minEthWithdrawReserveWei > 0n && ethBalanceWei < minEthWithdrawReserveWei) return false;
  return true;
}

export interface PendingTransactionStatus {
  latestNonce: number;
  pendingNonce: number;
  nonceGap: number;
  blockedNonce: number | null;
  updatedAt: number;
}

interface UseWalletActionsOptions {
  connectedWalletAddress?: string | null;
  embeddedWalletAddress: string | null;
  externalWalletAddress: string | null;
  embeddedTokenBalance: BalanceData;
  embeddedEthBalance: BalanceData;
  writeContractAsync: WriteContractAsyncFn;
  sendTransactionSilent?: SilentSendFn;
  sendTransactionFromExternal: ExternalSendFn;
  publicClient?: PublicClient;
  refetchEmbeddedEthBalance: () => Promise<unknown> | unknown;
  refetchEmbeddedTokenBalance: () => Promise<unknown> | unknown;
  walletTransfersEnabled: boolean;
  fetchWalletTransfers?: () => Promise<void> | void;
  notify: NotifyFn;
  onOpenWalletSettings: () => void;
  isPageVisible?: boolean;
  minEthForGas: number;
  minEthWithdrawReserveWei: bigint;
  walletTransferReceiptClients?: WalletTransferReceiptClients;
}

export function useWalletActions({
  connectedWalletAddress,
  embeddedWalletAddress,
  externalWalletAddress,
  embeddedTokenBalance,
  embeddedEthBalance,
  writeContractAsync,
  sendTransactionSilent,
  sendTransactionFromExternal,
  publicClient,
  refetchEmbeddedEthBalance,
  refetchEmbeddedTokenBalance,
  walletTransfersEnabled,
  fetchWalletTransfers,
  notify,
  onOpenWalletSettings,
  isPageVisible = true,
  minEthForGas,
  minEthWithdrawReserveWei,
  walletTransferReceiptClients = WALLET_TRANSFER_RECEIPT_CLIENTS ?? undefined,
}: UseWalletActionsOptions) {
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawEthAmount, setWithdrawEthAmount] = useState("");
  const [depositEthAmount, setDepositEthAmount] = useState("0.001");
  const [depositTokenAmount, setDepositTokenAmount] = useState("10");
  const [isWithdrawing, setIsWithdrawing] = useState(false);
  const [isWithdrawingEth, setIsWithdrawingEth] = useState(false);
  const [isDepositingEth, setIsDepositingEth] = useState(false);
  const [isDepositingToken, setIsDepositingToken] = useState(false);
  const [withdrawFeedback, setWithdrawFeedback] = useState<WalletTransferFeedback | null>(null);
  const [depositFeedback, setDepositFeedback] = useState<WalletTransferFeedback | null>(null);
  const notifyWithdraw = useCallback<NotifyFn>((message, tone = "info") => {
    setWithdrawFeedback(buildTransferFeedback(message, tone));
    notify(message, tone);
  }, [notify]);
  const notifyDeposit = useCallback<NotifyFn>((message, tone = "info") => {
    setDepositFeedback(buildTransferFeedback(message, tone));
    notify(message, tone);
  }, [notify]);
  const walletTransferInFlightRef = useRef(false);
  const pendingTxRepairInFlightRef = useRef(false);
  const resolverClaimInFlightRef = useRef(false);
  const [pendingTransactionStatus, setPendingTransactionStatus] = useState<PendingTransactionStatus | null>(null);
  const [isRefreshingPendingTx, setIsRefreshingPendingTx] = useState(false);
  const [isCancellingPendingTx, setIsCancellingPendingTx] = useState(false);
  const [isReconcilingPendingTx, setIsReconcilingPendingTx] = useState(false);
  const [hasPendingMiningApproval, setHasPendingMiningApproval] = useState(false);
  const [isClaimingConnectedResolverRewards, setIsClaimingConnectedResolverRewards] = useState(false);
  const [isClaimingEmbeddedResolverRewards, setIsClaimingEmbeddedResolverRewards] = useState(false);
  const miningAgreementClients = useMemo(() => getSharedPendingMiningAgreementClients(), []);

  const normalizedConnectedWalletAddress = useMemo(() => {
    if (!connectedWalletAddress) return null;
    try {
      return getAddress(connectedWalletAddress);
    } catch {
      return null;
    }
  }, [connectedWalletAddress]);

  const normalizedEmbeddedWalletAddress = useMemo(() => {
    if (!embeddedWalletAddress) return null;
    try {
      return getAddress(embeddedWalletAddress);
    } catch {
      return null;
    }
  }, [embeddedWalletAddress]);
  const activeConnectedResolverAddressRef = useRef<string | null>(
    normalizedConnectedWalletAddress?.toLowerCase() ?? null,
  );
  activeConnectedResolverAddressRef.current = normalizedConnectedWalletAddress?.toLowerCase() ?? null;
  const activeEmbeddedResolverAddressRef = useRef<string | null>(
    normalizedEmbeddedWalletAddress?.toLowerCase() ?? null,
  );
  activeEmbeddedResolverAddressRef.current = normalizedEmbeddedWalletAddress?.toLowerCase() ?? null;
  const activePendingRepairAddressRef = useRef<string | null>(
    normalizedEmbeddedWalletAddress?.toLowerCase() ?? null,
  );
  activePendingRepairAddressRef.current = normalizedEmbeddedWalletAddress?.toLowerCase() ?? null;

  const syncPendingMiningApprovalFlag = useCallback((actor: string | null) => {
    if (!actor || typeof window === "undefined") {
      setHasPendingMiningApproval(false);
      return;
    }
    try {
      const state = readPendingMiningApprovalState(
        APP_CHAIN_ID,
        LINEA_TOKEN_ADDRESS,
        CONTRACT_ADDRESS,
        actor,
      );
      setHasPendingMiningApproval(Boolean(state));
    } catch {
      // Corrupt or wedged pending approval entry requires user reconciliation.
      setHasPendingMiningApproval(true);
    }
  }, []);

  useEffect(() => {
    syncPendingMiningApprovalFlag(normalizedEmbeddedWalletAddress ?? normalizedConnectedWalletAddress);
  }, [normalizedConnectedWalletAddress, normalizedEmbeddedWalletAddress, syncPendingMiningApprovalFlag]);

  const sameConnectedAndEmbeddedWallet = Boolean(
    normalizedConnectedWalletAddress &&
    normalizedEmbeddedWalletAddress &&
    normalizedConnectedWalletAddress.toLowerCase() === normalizedEmbeddedWalletAddress.toLowerCase(),
  );

  // T-41: `getTotalClaimable` already includes `vaultBalance[user]` at index 0.
  // Only poll the legacy `vaultBalance` fallback when `getTotalClaimable` hasn't returned a tuple,
  // and disable background polling completely when the tab is hidden.
  const {
    data: connectedTotalClaimableRaw,
    refetch: refetchConnectedTotalClaimable,
  } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "getTotalClaimable",
    args: normalizedConnectedWalletAddress ? [normalizedConnectedWalletAddress] : undefined,
    chainId: APP_CHAIN_ID,
    query: {
      enabled: Boolean(normalizedConnectedWalletAddress),
      refetchInterval: isPageVisible ? 60_000 : false,
    },
  });

  const {
    data: connectedResolverRewardsRaw,
    refetch: refetchConnectedResolverRewards,
  } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "vaultBalance",
    args: normalizedConnectedWalletAddress ? [normalizedConnectedWalletAddress] : undefined,
    chainId: APP_CHAIN_ID,
    query: {
      enabled: Boolean(normalizedConnectedWalletAddress) && !Array.isArray(connectedTotalClaimableRaw),
      refetchInterval: isPageVisible ? 60_000 : false,
    },
  });

  const {
    data: embeddedTotalClaimableRaw,
    refetch: refetchEmbeddedTotalClaimable,
  } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "getTotalClaimable",
    args: normalizedEmbeddedWalletAddress ? [normalizedEmbeddedWalletAddress] : undefined,
    chainId: APP_CHAIN_ID,
    query: {
      enabled: Boolean(normalizedEmbeddedWalletAddress) && !sameConnectedAndEmbeddedWallet,
      refetchInterval: isPageVisible ? 60_000 : false,
    },
  });

  const {
    data: embeddedResolverRewardsRaw,
    refetch: refetchEmbeddedResolverRewards,
  } = useReadContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "vaultBalance",
    args: normalizedEmbeddedWalletAddress ? [normalizedEmbeddedWalletAddress] : undefined,
    chainId: APP_CHAIN_ID,
    query: {
      enabled:
        Boolean(normalizedEmbeddedWalletAddress) &&
        !sameConnectedAndEmbeddedWallet &&
        !Array.isArray(embeddedTotalClaimableRaw),
      refetchInterval: isPageVisible ? 60_000 : false,
    },
  });

  const connectedTotals = resolveVaultAndClaimableTotalWei(
    connectedResolverRewardsRaw,
    connectedTotalClaimableRaw,
  );
  const embeddedTotals = sameConnectedAndEmbeddedWallet
    ? connectedTotals
    : resolveVaultAndClaimableTotalWei(embeddedResolverRewardsRaw, embeddedTotalClaimableRaw);
  const connectedResolverRewardsWei = connectedTotals.totalWei;
  const embeddedResolverRewardsWei = embeddedTotals.totalWei;

  const formatResolverRewards = useCallback((value: bigint) => {
    if (value < 0n) return "0.0000";
    return formatBalanceFixed({ value, decimals: 18 }, value >= RESOLVER_REWARD_LARGE_DISPLAY_WEI ? 2 : 4) ?? "0.0000";
  }, []);

  const connectedResolverRewards = useMemo(
    () => formatResolverRewards(connectedResolverRewardsWei),
    [connectedResolverRewardsWei, formatResolverRewards],
  );

  const embeddedResolverRewards = useMemo(
    () => formatResolverRewards(embeddedResolverRewardsWei),
    [embeddedResolverRewardsWei, formatResolverRewards],
  );

  const formatTxStatusMessage = useCallback((message: string, hash: `0x${string}`) => {
    const txUrl = getExplorerTxUrl(hash);
    return txUrl ? `${message} ${txUrl}` : message;
  }, []);

  const waitForReceipt = useCallback(
    async (hash: `0x${string}`): Promise<ReceiptState> => {
      if (!publicClient) throw new Error("Transaction receipt verification is unavailable.");
      const receiptClients: WalletTransferReceiptClients =
        walletTransferReceiptClients === WALLET_TRANSFER_RECEIPT_CLIENTS && WALLET_TRANSFER_RECEIPT_CLIENTS
          ? WALLET_TRANSFER_RECEIPT_CLIENTS
          : [publicClient, publicClient];
      return waitForStableWalletTransferReceipt(
        receiptClients,
        hash,
        TX_RECEIPT_TIMEOUT_MS,
      );
    },
    [publicClient, walletTransferReceiptClients],
  );

  const waitForTransferReceipt = useCallback(
    async (intent: WalletTransferIntent, hash: `0x${string}`) => {
      if (!walletTransferReceiptClients) {
        throw new WalletTransferIntentError(
          "wallet_transfer_receipt_independent_rpc_required",
          hash,
        );
      }
      return waitForWalletTransferIntentReceipt(
        walletTransferReceiptClients,
        intent,
        hash,
        TX_RECEIPT_TIMEOUT_MS,
      );
    },
    [walletTransferReceiptClients],
  );

  const resolveTransferIntent = useCallback(
    async (
      intent: WalletTransferIntent,
      hash: `0x${string}`,
      resolution: "confirmed" | "reverted",
    ) => {
      if (!walletTransferReceiptClients) {
        throw new WalletTransferIntentError(
          "wallet_transfer_receipt_independent_rpc_required",
          hash,
        );
      }
      return resolveWalletTransferIntent(
        intent,
        hash,
        resolution,
        walletTransferReceiptClients,
      );
    },
    [walletTransferReceiptClients],
  );

  const refreshPendingTransactionStatus = useCallback(async (replacementHash?: string) => {
    const candidateHash = replacementHash?.trim();
    if (candidateHash) {
      const allowedActors = [embeddedWalletAddress, externalWalletAddress]
        .filter((value): value is string => Boolean(value));
      if (!walletTransferReceiptClients || allowedActors.length === 0) {
        notify("Replacement verification requires the current wallet and two independent RPCs.", "warning");
        return null;
      }
      setIsRefreshingPendingTx(true);
      try {
        const recovery = await reconcileWalletTransferReplacementCandidate(
          walletTransferReceiptClients,
          allowedActors,
          candidateHash,
          TX_RECEIPT_TIMEOUT_MS,
        );
        if (recovery.status === "pending") {
          notify(
            formatTxStatusMessage(
              "The exact gas-only replacement was verified across both RPCs and remains pending finality.",
              recovery.hash,
            ),
            "warning",
          );
        } else {
          notify(
            formatTxStatusMessage(
              recovery.status === "confirmed"
                ? "The exact gas-only replacement was finalized and the blocked transfer was reconciled."
                : "The exact gas-only replacement reverted with finality; the blocked transfer was released for retry.",
              recovery.hash,
            ),
            recovery.status === "confirmed" ? "success" : "warning",
          );
        }
        return null;
      } catch (err) {
        log.warn("PendingTx", "replacement candidate reconciliation failed closed", err);
        notify(
          "Replacement hash was not accepted by both RPCs as the exact saved transfer. The original transfer remains blocked for manual review.",
          "warning",
        );
        return null;
      } finally {
        setIsRefreshingPendingTx(false);
      }
    }
    if (!embeddedWalletAddress || !publicClient) {
      setPendingTransactionStatus(null);
      notify("Pending transaction status is unavailable until the Privy wallet is ready.", "warning");
      return null;
    }

    setIsRefreshingPendingTx(true);
    try {
      const walletAddress = getAddress(embeddedWalletAddress);
      const [latestNonceRaw, pendingNonceRaw] = await Promise.all([
        withMiningRpcTimeout(
          publicClient.getTransactionCount({ address: walletAddress, blockTag: "latest" }),
          "settings.getTransactionCount.latest",
        ),
        withMiningRpcTimeout(
          publicClient.getTransactionCount({ address: walletAddress, blockTag: "pending" }),
          "settings.getTransactionCount.pending",
        ),
      ]);
      const latestNonce = normalizePendingTransactionNonce(latestNonceRaw);
      const pendingNonce = normalizePendingTransactionNonce(pendingNonceRaw);
      if (latestNonce === null || pendingNonce === null || pendingNonce < latestNonce) {
        setPendingTransactionStatus(null);
        notify("Pending transaction nonce evidence is unavailable or unsafe. Wait for wallet/RPC recovery, then retry.", "warning");
        return null;
      }
      const nonceGap = Math.max(0, pendingNonce - latestNonce);
      const nextStatus: PendingTransactionStatus = {
        latestNonce,
        pendingNonce,
        nonceGap,
        blockedNonce: nonceGap > 0 ? latestNonce : null,
        updatedAt: Date.now(),
      };
      setPendingTransactionStatus(nextStatus);
      syncPendingMiningApprovalFlag(walletAddress);
      if (nonceGap > 0) {
        notify(`Detected ${nonceGap} pending transaction(s) blocking nonce ${latestNonce}.`, "warning");
      } else {
        notify("No stuck pending transactions detected for the Privy wallet.", "success");
      }
      return nextStatus;
    } catch (err) {
      log.error("PendingTx", "status refresh failed", err);
      if (isWrongNetworkError(err)) {
        notify(`Could not inspect pending transactions: wallet is on the wrong network. Switch to ${APP_CHAIN_NAME} and retry.`, "warning");
      } else {
        notify("Could not inspect pending transactions right now.", "danger");
      }
      return null;
    } finally {
      setIsRefreshingPendingTx(false);
    }
  }, [embeddedWalletAddress, externalWalletAddress, formatTxStatusMessage, notify, publicClient, syncPendingMiningApprovalFlag, walletTransferReceiptClients]);

  const cancelPendingTransaction = useCallback(async () => {
    if (!embeddedWalletAddress) {
      notify("Create a Privy wallet first.", "warning");
      onOpenWalletSettings();
      return;
    }
    if (!sendTransactionSilent || !publicClient) {
      notify("Privy wallet is not ready yet.", "warning");
      return;
    }
    if (pendingTxRepairInFlightRef.current) {
      notify("Pending transaction repair is already in progress.", "info");
      return;
    }
    const repairActor = getAddress(embeddedWalletAddress).toLowerCase();
    const assertPendingRepairActorActive = () => {
      if (activePendingRepairAddressRef.current !== repairActor) {
        notify("Pending transaction repair stopped because the Privy wallet changed.", "warning");
        return false;
      }
      return true;
    };

    pendingTxRepairInFlightRef.current = true;
    setIsCancellingPendingTx(true);
    let repairTxHash: `0x${string}` | null = null;
    try {
      await withEoaNonceLock(
        { chainId: APP_CHAIN_ID, actor: repairActor },
        { ifAvailable: true },
        async () => {
          const status = await refreshPendingTransactionStatus();
          if (!assertPendingRepairActorActive()) return;
          if (!status || status.nonceGap <= 0 || status.blockedNonce === null) {
            notify("No stuck pending transaction was found to cancel.", "info");
            return;
          }

          try {
            assertPendingTxRepairNonceIsUntracked(APP_CHAIN_ID, repairActor, status.blockedNonce);
          } catch {
            notify(
              "This nonce belongs to a tracked transfer, bet, or approval. Reconcile that transaction instead of replacing it.",
              "warning",
            );
            return;
          }

          const sendCancel = async (nonce: number) => {
            assertPendingTxRepairNonceIsUntracked(APP_CHAIN_ID, repairActor, nonce);
            let feeOverrides:
              | { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint; gasPrice?: bigint }
              | undefined;
            try {
              const fees = await withMiningRpcTimeout(publicClient.estimateFeesPerGas(), "settings.estimateFeesPerGas");
              feeOverrides = getKeeperFeeOverrides(fees, APP_CHAIN_ID, 145n, 145n);
            } catch {
              feeOverrides = getFallbackFeeOverrides(APP_CHAIN_ID, "keeper");
            }

            return sendTransactionSilent(
              {
                to: getAddress(embeddedWalletAddress),
                value: 0n,
                gas: 21_000n,
                nonce,
                feeMode: "keeper",
              },
              feeOverrides,
            );
          };

          let targetNonce = status.blockedNonce;
          let hash: `0x${string}`;
          try {
            hash = await sendCancel(targetNonce);
            repairTxHash = hash;
          } catch (err) {
            const message = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
            if (!message.includes("nonce too low")) throw err;
            const refreshed = await refreshPendingTransactionStatus();
            if (!assertPendingRepairActorActive()) return;
            if (!refreshed || refreshed.nonceGap <= 0 || refreshed.blockedNonce === null) {
              notify("The blocked nonce already advanced. No stuck pending transaction remains to clear.", "success");
              return;
            }
            if (refreshed.blockedNonce === targetNonce) throw err;
            targetNonce = refreshed.blockedNonce;
            hash = await sendCancel(targetNonce);
            repairTxHash = hash;
          }

          const receiptState = await waitForReceipt(hash);
          if (!assertPendingRepairActorActive()) return;
          if (receiptState === "pending") {
            void refreshPendingTransactionStatus();
            notify(
              formatTxStatusMessage(
                `Pending transaction repair submitted for nonce ${targetNonce} and is still pending confirmation.`,
                hash,
              ),
              "warning",
            );
            return;
          }

          const refreshed = await refreshPendingTransactionStatus();
          if (!assertPendingRepairActorActive()) return;
          if (refreshed && refreshed.nonceGap > 0) {
            notify(formatTxStatusMessage(`Replaced blocked nonce ${targetNonce}. If more are queued, run clear again.`, hash), "warning");
          } else {
            notify(formatTxStatusMessage(`Stuck pending transaction cleared at nonce ${targetNonce}.`, hash), "success");
          }
        },
      );
    } catch (err) {
      if (!isUserRejection(err)) {
        log.error("PendingTx", "cancel failed", err);
        if (isAmbiguousPendingTxError(err) && repairTxHash) {
          notify(
            formatTxStatusMessage(
              "Pending transaction repair submitted and is still pending confirmation.",
              repairTxHash,
            ),
            "warning",
          );
        } else {
          notify(formatWalletActionFailure(err, "Pending transaction repair", "Could not clear pending transaction."), "danger");
        }
      } else {
        notify("Pending transaction repair rejected in wallet.", "info");
      }
    } finally {
      pendingTxRepairInFlightRef.current = false;
      setIsCancellingPendingTx(false);
    }
  }, [
    embeddedWalletAddress,
    notify,
    onOpenWalletSettings,
    publicClient,
    formatTxStatusMessage,
    refreshPendingTransactionStatus,
    sendTransactionSilent,
    waitForReceipt,
  ]);

  const refreshResolverRewardReads = useCallback(() => {
    void refetchConnectedResolverRewards();
    void refetchEmbeddedResolverRewards();
    if (Array.isArray(connectedTotalClaimableRaw)) {
      void refetchConnectedTotalClaimable();
    }
    if (!sameConnectedAndEmbeddedWallet && Array.isArray(embeddedTotalClaimableRaw)) {
      void refetchEmbeddedTotalClaimable();
    }
  }, [
    connectedTotalClaimableRaw,
    embeddedTotalClaimableRaw,
    refetchConnectedResolverRewards,
    refetchConnectedTotalClaimable,
    refetchEmbeddedResolverRewards,
    refetchEmbeddedTotalClaimable,
    sameConnectedAndEmbeddedWallet,
  ]);

  const reconcilePendingMiningTx = useCallback(async () => {
    const actor = normalizedEmbeddedWalletAddress ?? normalizedConnectedWalletAddress;
    if (!actor) {
      notify("Connect a wallet first before reconciling local mining state.", "warning");
      return;
    }
    if (isReconcilingPendingTx) return;
    setIsReconcilingPendingTx(true);
    try {
      const nonceStatus = await refreshPendingTransactionStatus();
      const nonceGapIsZero = Boolean(nonceStatus && nonceStatus.nonceGap === 0);

      let trackedState: ReturnType<typeof readPendingMiningTxState> = null;
      let txCorruption = false;
      try {
        trackedState = readPendingMiningTxState(APP_CHAIN_ID, CONTRACT_ADDRESS, actor);
      } catch {
        txCorruption = true;
      }

      let trackedApprovalState: ReturnType<typeof readPendingMiningApprovalState> = null;
      let approvalCorruption = false;
      try {
        trackedApprovalState = readPendingMiningApprovalState(
          APP_CHAIN_ID,
          LINEA_TOKEN_ADDRESS,
          CONTRACT_ADDRESS,
          actor,
        );
      } catch {
        approvalCorruption = true;
      }

      if (!txCorruption && !trackedState && !approvalCorruption && !trackedApprovalState) {
        syncPendingMiningApprovalFlag(actor);
        notify("No stuck local mining transaction or approval state found.", "info");
        return;
      }

      let clearedCount = 0;
      let stillPending = false;
      let blockedCount = 0;

      if (txCorruption) {
        if (typeof window !== "undefined" && nonceGapIsZero) {
          const storageKey = `lineaore:pending-mining-tx:v2:${APP_CHAIN_ID}:${CONTRACT_ADDRESS.toLowerCase()}:${actor.toLowerCase()}`;
          window.localStorage?.removeItem(storageKey);
          clearedCount += 1;
        } else {
          blockedCount += 1;
        }
      } else if (trackedState) {
        let txCleared = false;
        if (miningAgreementClients) {
          const recovery = await recoverAndClearPendingMiningTx(miningAgreementClients, trackedState);
          if (recovery === "confirmed" || recovery === "clear") {
            txCleared = true;
            clearedCount += 1;
          } else if (recovery === "pending") {
            stillPending = true;
          }
        }
        if (!txCleared && !stillPending) {
          if (nonceGapIsZero && clearVerifiedPendingMiningTxState(trackedState)) {
            clearedCount += 1;
          } else {
            blockedCount += 1;
          }
        }
      }

      if (approvalCorruption) {
        if (typeof window !== "undefined" && nonceGapIsZero) {
          const approvalKey = `lineaore:pending-mining-approval:v1:${APP_CHAIN_ID}:${LINEA_TOKEN_ADDRESS.toLowerCase()}:${CONTRACT_ADDRESS.toLowerCase()}:${actor.toLowerCase()}`;
          window.localStorage?.removeItem(approvalKey);
          clearedCount += 1;
        } else {
          blockedCount += 1;
        }
      } else if (trackedApprovalState) {
        let approvalCleared = false;
        let approvalPending = false;
        if (miningAgreementClients) {
          const recovery = await recoverPendingMiningApproval(miningAgreementClients, trackedApprovalState);
          if (recovery === "confirmed" || recovery === "reverted") {
            if (clearVerifiedPendingMiningApprovalState(trackedApprovalState)) {
              approvalCleared = true;
              clearedCount += 1;
            }
          } else if (recovery === "pending") {
            approvalPending = true;
            stillPending = true;
          }
        }
        if (!approvalCleared && !approvalPending) {
          if (nonceGapIsZero && clearVerifiedPendingMiningApprovalState(trackedApprovalState)) {
            clearedCount += 1;
          } else {
            blockedCount += 1;
          }
        }
      }

      syncPendingMiningApprovalFlag(actor);

      if (clearedCount > 0 && !stillPending && blockedCount === 0) {
        notify("Pending local mining/approval state reconciled against chain state and cleared.", "success");
        return;
      }
      if (stillPending) {
        notify("Transaction or approval is still pending confirmation on-chain. Wait for finality before clearing.", "info");
        return;
      }
      if (clearedCount > 0) {
        notify("Partially reconciled local mining state. Remaining entries require 0 nonce gap or Clear Stuck Tx.", "warning");
        return;
      }
      notify("Local mining or approval state could not be cleared while on-chain nonce gap > 0. Use Clear Stuck Tx if needed.", "warning");
    } catch (err) {
      log.warn("PendingTx", "reconcilePendingMiningTx failed", err);
      notify("Could not reconcile local mining transaction state.", "danger");
    } finally {
      setIsReconcilingPendingTx(false);
    }
  }, [
    isReconcilingPendingTx,
    miningAgreementClients,
    normalizedConnectedWalletAddress,
    normalizedEmbeddedWalletAddress,
    notify,
    refreshPendingTransactionStatus,
    syncPendingMiningApprovalFlag,
  ]);

  const estimateResolverRewardClaimGas = useCallback(
    async (account: `0x${string}`) => {
      if (!publicClient) throw new Error("Resolver reward claim simulation is unavailable.");
      await publicClient.simulateContract({
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI,
        functionName: "claimAndWithdraw",
        account,
      });
      const data = encodeFunctionData({
        abi: GAME_ABI,
        functionName: "claimAndWithdraw",
      });
      try {
        const estimatedGas = await publicClient.estimateGas({
          account,
          to: CONTRACT_ADDRESS,
          data,
        });
        return estimatedGas + 20_000n;
      } catch {
        return 160_000n;
      }
    },
    [publicClient],
  );

  const handleClaimConnectedResolverRewards = useCallback(async () => {
    if (!normalizedConnectedWalletAddress) {
      notify("Connect the resolver wallet first.", "warning");
      return;
    }
    if (connectedResolverRewardsWei <= 0n) {
      notify("No resolver rewards are pending for the connected wallet.", "info");
      return;
    }
    if (resolverClaimInFlightRef.current) return;
    resolverClaimInFlightRef.current = true;
    const claimActor = normalizedConnectedWalletAddress.toLowerCase();
    let claimTxHash: `0x${string}` | null = null;

    setIsClaimingConnectedResolverRewards(true);
    try {
      let hash: `0x${string}`;
      let claimLease: { release: () => void } | null = null;
      try {
        claimLease = await acquireEoaNonceLockLease({ chainId: APP_CHAIN_ID, actor: claimActor });
        notify("Preparing resolver reward claim. Confirm the wallet prompt if it appears.", "info");
        const gas = await estimateResolverRewardClaimGas(normalizedConnectedWalletAddress);
        if (activeConnectedResolverAddressRef.current !== claimActor) return;
        const useExternalSender = Boolean(
          !sameConnectedAndEmbeddedWallet &&
          externalWalletAddress &&
          externalWalletAddress.toLowerCase() === claimActor,
        );
        const data = encodeFunctionData({
          abi: GAME_ABI,
          functionName: "claimAndWithdraw",
        });
        hash = useExternalSender
          ? await sendTransactionFromExternal({
              to: CONTRACT_ADDRESS,
              data,
              gas,
              expectedActor: normalizedConnectedWalletAddress,
            })
          : await writeContractAsync({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "claimAndWithdraw",
              chainId: APP_CHAIN_ID,
              gas,
            });
        claimTxHash = hash;
      } finally {
        claimLease?.release();
      }
      const receiptState = await waitForReceipt(hash);
      if (activeConnectedResolverAddressRef.current !== claimActor) return;
      if (receiptState === "pending") {
        notify(formatTxStatusMessage("Resolver reward claim submitted and is still pending confirmation.", hash), "info");
        refreshResolverRewardReads();
        return;
      }
      refreshResolverRewardReads();
      if (sameConnectedAndEmbeddedWallet) {
        void refetchEmbeddedTokenBalance();
      }
      notify(formatTxStatusMessage("Resolver rewards claimed to the connected wallet.", hash), "success");
    } catch (err) {
      if (activeConnectedResolverAddressRef.current !== claimActor) return;
      if (isAmbiguousPendingTxError(err)) {
        notify(
          claimTxHash
            ? formatTxStatusMessage("Resolver reward claim submitted and is still pending confirmation.", claimTxHash)
            : "Resolver reward claim may already be pending. Check wallet activity before retrying.",
          "warning",
        );
      } else if (!isUserRejection(err)) {
        log.error("ResolverRewards", "connected claim failed", err);
        notify(
          formatWalletActionFailure(err, "Resolver reward claim", "Resolver reward claim failed."),
          "danger",
        );
      } else {
        notify("Resolver reward claim rejected in wallet.", "info");
      }
    } finally {
      resolverClaimInFlightRef.current = false;
      setIsClaimingConnectedResolverRewards(false);
    }
  }, [
    connectedResolverRewardsWei,
    estimateResolverRewardClaimGas,
    externalWalletAddress,
    formatTxStatusMessage,
    normalizedConnectedWalletAddress,
    notify,
    refetchEmbeddedTokenBalance,
    refreshResolverRewardReads,
    sameConnectedAndEmbeddedWallet,
    sendTransactionFromExternal,
    waitForReceipt,
    writeContractAsync,
  ]);

  const handleClaimEmbeddedResolverRewards = useCallback(async () => {
    if (!normalizedEmbeddedWalletAddress) {
      notify("Create the Privy wallet first.", "warning");
      onOpenWalletSettings();
      return;
    }
    if (!sendTransactionSilent) {
      notify("Privy wallet is not ready yet.", "warning");
      return;
    }
    if (embeddedResolverRewardsWei <= 0n) {
      notify("No resolver rewards are pending for the Privy wallet.", "info");
      return;
    }
    if (resolverClaimInFlightRef.current) return;
    resolverClaimInFlightRef.current = true;
    const claimActor = normalizedEmbeddedWalletAddress.toLowerCase();
    let claimTxHash: `0x${string}` | null = null;

    setIsClaimingEmbeddedResolverRewards(true);
    try {
      let hash: `0x${string}`;
      let claimLease: { release: () => void } | null = null;
      try {
        claimLease = await acquireEoaNonceLockLease({ chainId: APP_CHAIN_ID, actor: claimActor });
        notify("Preparing resolver reward claim.", "info");
        const data = encodeFunctionData({
          abi: GAME_ABI,
          functionName: "claimAndWithdraw",
        });
        const gas = await estimateResolverRewardClaimGas(normalizedEmbeddedWalletAddress);
        if (activeEmbeddedResolverAddressRef.current !== claimActor) return;
        hash = await sendTransactionSilent({
          to: CONTRACT_ADDRESS,
          data,
          gas,
        });
        claimTxHash = hash;
      } finally {
        claimLease?.release();
      }
      const receiptState = await waitForReceipt(hash);
      if (activeEmbeddedResolverAddressRef.current !== claimActor) return;
      if (receiptState === "pending") {
        notify(formatTxStatusMessage("Resolver reward claim submitted and is still pending confirmation.", hash), "info");
        refreshResolverRewardReads();
        return;
      }
      refreshResolverRewardReads();
      void refetchEmbeddedTokenBalance();
      notify(formatTxStatusMessage("Resolver rewards claimed to the Privy wallet.", hash), "success");
    } catch (err) {
      if (activeEmbeddedResolverAddressRef.current !== claimActor) return;
      if (isAmbiguousPendingTxError(err)) {
        notify(
          claimTxHash
            ? formatTxStatusMessage("Resolver reward claim submitted and is still pending confirmation.", claimTxHash)
            : "Resolver reward claim may already be pending. Check wallet activity before retrying.",
          "warning",
        );
      } else if (!isUserRejection(err)) {
        log.error("ResolverRewards", "embedded claim failed", err);
        notify(
          formatWalletActionFailure(err, "Resolver reward claim", "Resolver reward claim failed."),
          "danger",
        );
      } else {
        notify("Resolver reward claim rejected in wallet.", "info");
      }
    } finally {
      resolverClaimInFlightRef.current = false;
      setIsClaimingEmbeddedResolverRewards(false);
    }
  }, [
    embeddedResolverRewardsWei,
    estimateResolverRewardClaimGas,
    formatTxStatusMessage,
    normalizedEmbeddedWalletAddress,
    notify,
    onOpenWalletSettings,
    refetchEmbeddedTokenBalance,
    refreshResolverRewardReads,
    sendTransactionSilent,
    waitForReceipt,
  ]);

  const handleWithdrawToExternal = useCallback(async (recipientOverride?: string) => {
    if (!embeddedWalletAddress) {
      notifyWithdraw("Create the Privy wallet first.", "warning");
      onOpenWalletSettings();
      return;
    }
    const rawDestination = recipientOverride?.trim() || externalWalletAddress || "";
    if (!rawDestination) {
      notifyWithdraw("Connect an external wallet or enter a valid Linea recipient address.", "warning");
      return;
    }
    if (!isAddress(rawDestination)) {
      notifyWithdraw("Invalid recipient address. Enter a valid 0x Linea address.", "warning");
      return;
    }
    const destinationAddress = getAddress(rawDestination);
    if (destinationAddress.toLowerCase() === getAddress(embeddedWalletAddress).toLowerCase()) {
      notifyWithdraw("Recipient address must differ from your Privy wallet.", "warning");
      return;
    }
    if (!sendTransactionSilent) {
      notifyWithdraw("Privy wallet is not ready yet.", "warning");
      return;
    }
    const normalized = normalizeDecimalInput(withdrawAmount);
    const amountWei = parsePositiveLineaAmountWei(normalized);
    if (!amountWei) {
      notifyWithdraw("Invalid withdraw amount.", "warning");
      return;
    }
    if (embeddedTokenBalance?.value != null && amountWei > embeddedTokenBalance.value) {
      notifyWithdraw("Insufficient LINEA balance.", "warning");
      return;
    }
    if (!hasSufficientEthForTokenWithdraw(embeddedEthBalance?.value, minEthWithdrawReserveWei)) {
      notifyWithdraw(
        minEthForGas > 0
          ? `Keep at least ${minEthForGas} ETH in the Privy wallet for gas.`
          : "Insufficient ETH in the Privy wallet for gas.",
        "warning",
      );
      return;
    }
    if (walletTransferInFlightRef.current) return;
    walletTransferInFlightRef.current = true;
    let transferTxHash: `0x${string}` | null = null;
    let transferIntent: WalletTransferIntent | null = null;

    setIsWithdrawing(true);
    try {
      transferIntent = createWalletTransferIntent({
        actor: embeddedWalletAddress,
        chainId: APP_CHAIN_ID,
        asset: LINEA_TOKEN_ADDRESS,
        destination: destinationAddress,
        amountWei,
      });
      const data = encodeFunctionData({
        abi: TOKEN_ABI,
        functionName: "transfer",
        args: [destinationAddress, amountWei],
      });
      notifyWithdraw("Preparing LINEA withdraw.", "info");
      const hash = await sendTransactionSilent({
        to: LINEA_TOKEN_ADDRESS,
        data,
        gas: TOKEN_TRANSFER_GAS_LIMIT,
        transferIntent: {
          asset: LINEA_TOKEN_ADDRESS,
          destination: destinationAddress,
          amountWei,
        },
      });
      transferTxHash = hash;
      const receiptState = await waitForTransferReceipt(transferIntent, hash);
      transferTxHash = receiptState.hash;
      if (receiptState.status === "pending") {
        notifyWithdraw(formatTxStatusMessage("LINEA withdraw submitted and is still pending confirmation.", receiptState.hash), "info");
        return;
      }
      if (!await resolveTransferIntent(transferIntent, receiptState.hash, "confirmed")) {
        throw new WalletTransferIntentError(
          "wallet_transfer_intent_resolution_mismatch",
          receiptState.hash,
        );
      }
      setWithdrawAmount("");
      void refetchEmbeddedTokenBalance();
      if (walletTransfersEnabled && fetchWalletTransfers) {
        void fetchWalletTransfers();
      }
      notifyWithdraw(
        formatTxStatusMessage(
          recipientOverride?.trim() ? "LINEA sent to recipient address." : "LINEA sent to your external wallet.",
          receiptState.hash,
        ),
        "success",
      );
    } catch (err) {
      const knownHash = err instanceof WalletTransactionRevertedError
        ? err.transactionHash
        : transferTxHash ?? getWalletTransferIntentErrorHash(err);
      if (
        transferIntent &&
        knownHash &&
        err instanceof WalletTransactionRevertedError &&
        err.transactionHash === knownHash
      ) {
        try {
          if (!await resolveTransferIntent(transferIntent, knownHash, "reverted")) {
            throw new WalletTransferIntentError(
              "wallet_transfer_intent_resolution_mismatch",
              knownHash,
            );
          }
        } catch (resolutionError) {
          log.warn("Withdraw", "reverted LINEA transfer intent remains conservatively blocked", resolutionError);
          notifyWithdraw(formatWalletTransferFailure(resolutionError, "LINEA"), "warning");
          return;
        }
      }
      if (!isUserRejection(err)) {
        log.error("Withdraw", "failed", err);
        if (knownHash && isWalletTransferIntentError(err)) {
          notifyWithdraw(formatTxStatusMessage(formatWalletTransferFailure(err, "LINEA"), knownHash), "warning");
        } else if (knownHash && isAmbiguousPendingTxError(err)) {
          notifyWithdraw(formatTxStatusMessage("LINEA withdraw submitted and is still pending confirmation.", knownHash), "warning");
        } else {
          notifyWithdraw(formatWalletTransferFailure(err, "LINEA"), isWalletTransferIntentError(err) ? "warning" : "danger");
        }
      } else {
        notifyWithdraw("LINEA withdraw rejected in wallet.", "info");
      }
    } finally {
      walletTransferInFlightRef.current = false;
      setIsWithdrawing(false);
    }
  }, [embeddedEthBalance, embeddedTokenBalance, embeddedWalletAddress, externalWalletAddress, fetchWalletTransfers, formatTxStatusMessage, minEthForGas, minEthWithdrawReserveWei, notifyWithdraw, onOpenWalletSettings, refetchEmbeddedTokenBalance, resolveTransferIntent, sendTransactionSilent, waitForTransferReceipt, walletTransfersEnabled, withdrawAmount]);

  const handleWithdrawEthToExternal = useCallback(async (recipientOverride?: string) => {
    if (!embeddedWalletAddress) {
      notifyWithdraw("Create a Privy wallet first.", "warning");
      onOpenWalletSettings();
      return;
    }
    const rawDestination = recipientOverride?.trim() || externalWalletAddress || "";
    if (!rawDestination) {
      notifyWithdraw("Connect an external wallet or enter a valid Linea recipient address.", "warning");
      return;
    }
    if (!isAddress(rawDestination)) {
      notifyWithdraw("Invalid recipient address. Enter a valid 0x Linea address.", "warning");
      return;
    }
    const destinationAddress = getAddress(rawDestination);
    if (destinationAddress.toLowerCase() === getAddress(embeddedWalletAddress).toLowerCase()) {
      notifyWithdraw("Recipient address must differ from your Privy wallet.", "warning");
      return;
    }
    if (!sendTransactionSilent) {
      notifyWithdraw("Privy wallet is not ready yet.", "warning");
      return;
    }
    const normalized = normalizeDecimalInput(withdrawEthAmount);
    const amountWei = parsePositiveLineaAmountWei(normalized);
    if (!amountWei) {
      notifyWithdraw("Invalid ETH withdraw amount.", "warning");
      return;
    }
    if (embeddedEthBalance?.value != null) {
      if (amountWei > embeddedEthBalance.value) {
        notifyWithdraw("Insufficient ETH balance.", "warning");
        return;
      }
      const spendableWei =
        embeddedEthBalance.value > minEthWithdrawReserveWei
          ? embeddedEthBalance.value - minEthWithdrawReserveWei
          : 0n;
      if (amountWei > spendableWei) {
        notifyWithdraw(`Keep at least ${minEthForGas} ETH in the Privy wallet for gas.`, "warning");
        return;
      }
    }
    if (walletTransferInFlightRef.current) return;
    walletTransferInFlightRef.current = true;
    let transferTxHash: `0x${string}` | null = null;
    let transferIntent: WalletTransferIntent | null = null;

    setIsWithdrawingEth(true);
    try {
      transferIntent = createWalletTransferIntent({
        actor: embeddedWalletAddress,
        chainId: APP_CHAIN_ID,
        asset: "native",
        destination: destinationAddress,
        amountWei,
      });
      notifyWithdraw("Preparing ETH withdraw.", "info");
      const hash = await sendTransactionSilent({
        to: destinationAddress,
        value: amountWei,
      });
      transferTxHash = hash;
      const receiptState = await waitForTransferReceipt(transferIntent, hash);
      transferTxHash = receiptState.hash;
      if (receiptState.status === "pending") {
        notifyWithdraw(formatTxStatusMessage("ETH withdraw submitted and is still pending confirmation.", receiptState.hash), "info");
        return;
      }
      if (!await resolveTransferIntent(transferIntent, receiptState.hash, "confirmed")) {
        throw new WalletTransferIntentError(
          "wallet_transfer_intent_resolution_mismatch",
          receiptState.hash,
        );
      }
      setWithdrawEthAmount("");
      void refetchEmbeddedEthBalance();
      notifyWithdraw(
        formatTxStatusMessage(
          recipientOverride?.trim() ? "ETH sent to recipient address." : "ETH sent to your external wallet.",
          receiptState.hash,
        ),
        "success",
      );
    } catch (err) {
      const knownHash = err instanceof WalletTransactionRevertedError
        ? err.transactionHash
        : transferTxHash ?? getWalletTransferIntentErrorHash(err);
      if (
        transferIntent &&
        knownHash &&
        err instanceof WalletTransactionRevertedError &&
        err.transactionHash === knownHash
      ) {
        try {
          if (!await resolveTransferIntent(transferIntent, knownHash, "reverted")) {
            throw new WalletTransferIntentError(
              "wallet_transfer_intent_resolution_mismatch",
              knownHash,
            );
          }
        } catch (resolutionError) {
          log.warn("Withdraw", "reverted ETH transfer intent remains conservatively blocked", resolutionError);
          notifyWithdraw(formatWalletTransferFailure(resolutionError, "ETH"), "warning");
          return;
        }
      }
      if (!isUserRejection(err)) {
        log.error("Withdraw", "ETH withdraw failed", err);
        if (knownHash && isWalletTransferIntentError(err)) {
          notifyWithdraw(formatTxStatusMessage(formatWalletTransferFailure(err, "ETH"), knownHash), "warning");
        } else if (knownHash && isAmbiguousPendingTxError(err)) {
          notifyWithdraw(formatTxStatusMessage("ETH withdraw submitted and is still pending confirmation.", knownHash), "warning");
        } else {
          notifyWithdraw(formatWalletTransferFailure(err, "ETH"), isWalletTransferIntentError(err) ? "warning" : "danger");
        }
      } else {
        notifyWithdraw("ETH withdraw rejected in wallet.", "info");
      }
    } finally {
      walletTransferInFlightRef.current = false;
      setIsWithdrawingEth(false);
    }
  }, [
    embeddedEthBalance,
    embeddedWalletAddress,
    externalWalletAddress,
    formatTxStatusMessage,
    minEthForGas,
    minEthWithdrawReserveWei,
    notifyWithdraw,
    onOpenWalletSettings,
    refetchEmbeddedEthBalance,
    resolveTransferIntent,
    sendTransactionSilent,
    waitForTransferReceipt,
    withdrawEthAmount,
  ]);

  const handleDepositEthToEmbedded = useCallback(async () => {
    if (!embeddedWalletAddress) {
      notifyDeposit("Create a Privy wallet first.", "warning");
      onOpenWalletSettings();
      return;
    }
    if (!externalWalletAddress) {
      notifyDeposit("Connect an external wallet first.", "warning");
      return;
    }
    const normalized = normalizeDecimalInput(depositEthAmount);
    const value = parsePositiveLineaAmountWei(normalized);
    if (!value) {
      notifyDeposit("Invalid ETH amount.", "warning");
      return;
    }
    if (walletTransferInFlightRef.current) return;
    walletTransferInFlightRef.current = true;
    let transferTxHash: `0x${string}` | null = null;
    let transferIntent: WalletTransferIntent | null = null;

    try {
      transferIntent = createWalletTransferIntent({
        actor: externalWalletAddress,
        chainId: APP_CHAIN_ID,
        asset: "native",
        destination: embeddedWalletAddress,
        amountWei: value,
      });
      setIsDepositingEth(true);
      notifyDeposit("Preparing ETH top-up. Confirm the wallet prompt if it appears.", "info");
      const hash = await sendTransactionFromExternal({
        to: getAddress(embeddedWalletAddress),
        value,
        expectedActor: getAddress(externalWalletAddress),
      });
      transferTxHash = hash;
      const receiptState = await waitForTransferReceipt(transferIntent, hash);
      transferTxHash = receiptState.hash;
      if (receiptState.status === "pending") {
        notifyDeposit(formatTxStatusMessage("ETH transfer submitted and is still pending confirmation.", receiptState.hash), "info");
        return;
      }
      if (!await resolveTransferIntent(transferIntent, receiptState.hash, "confirmed")) {
        throw new WalletTransferIntentError(
          "wallet_transfer_intent_resolution_mismatch",
          receiptState.hash,
        );
      }
      void refetchEmbeddedEthBalance();
      notifyDeposit(formatTxStatusMessage("ETH transfer to the Privy wallet was sent.", receiptState.hash), "success");
    } catch (err) {
      const knownHash = err instanceof WalletTransactionRevertedError
        ? err.transactionHash
        : transferTxHash ?? getWalletTransferIntentErrorHash(err);
      if (
        transferIntent &&
        knownHash &&
        err instanceof WalletTransactionRevertedError &&
        err.transactionHash === knownHash
      ) {
        try {
          if (!await resolveTransferIntent(transferIntent, knownHash, "reverted")) {
            throw new WalletTransferIntentError(
              "wallet_transfer_intent_resolution_mismatch",
              knownHash,
            );
          }
        } catch (resolutionError) {
          log.warn("Deposit", "reverted ETH transfer intent remains conservatively blocked", resolutionError);
          notifyDeposit(formatWalletTransferFailure(resolutionError, "ETH"), "warning");
          return;
        }
      }
      if (!isUserRejection(err)) {
        log.error("Deposit", "ETH transfer to Privy failed", err);
        if (knownHash && isWalletTransferIntentError(err)) {
          notifyDeposit(formatTxStatusMessage(formatWalletTransferFailure(err, "ETH"), knownHash), "warning");
        } else if (knownHash && isAmbiguousPendingTxError(err)) {
          notifyDeposit(formatTxStatusMessage("ETH transfer submitted and is still pending confirmation.", knownHash), "warning");
        } else {
          notifyDeposit(formatWalletTransferFailure(err, "ETH"), isWalletTransferIntentError(err) ? "warning" : "danger");
        }
      } else {
        notifyDeposit("ETH top-up rejected in wallet.", "info");
      }
    } finally {
      walletTransferInFlightRef.current = false;
      setIsDepositingEth(false);
    }
  }, [
    depositEthAmount,
    embeddedWalletAddress,
    externalWalletAddress,
    formatTxStatusMessage,
    notifyDeposit,
    onOpenWalletSettings,
    refetchEmbeddedEthBalance,
    resolveTransferIntent,
    sendTransactionFromExternal,
    waitForTransferReceipt,
  ]);

  const handleDepositTokenToEmbedded = useCallback(async () => {
    if (!embeddedWalletAddress) {
      notifyDeposit("Create a Privy wallet first.", "warning");
      onOpenWalletSettings();
      return;
    }
    if (!externalWalletAddress) {
      notifyDeposit("Connect an external wallet first.", "warning");
      return;
    }
    const normalized = normalizeDecimalInput(depositTokenAmount);
    const amountWei = parsePositiveLineaAmountWei(normalized);
    if (!amountWei) {
      notifyDeposit("Invalid LINEA amount.", "warning");
      return;
    }
    if (walletTransferInFlightRef.current) return;
    walletTransferInFlightRef.current = true;
    setIsDepositingToken(true);
    let transferTxHash: `0x${string}` | null = null;
    let transferIntent: WalletTransferIntent | null = null;

    try {
      if (publicClient) {
        const externalTokenBalance = await publicClient.readContract({
          address: LINEA_TOKEN_ADDRESS,
          abi: TOKEN_ABI,
          functionName: "balanceOf",
          args: [getAddress(externalWalletAddress)],
        });
        if (amountWei > externalTokenBalance) {
          notifyDeposit("Insufficient LINEA balance in external wallet.", "warning");
          return;
        }
      }
      const data = encodeFunctionData({
        abi: TOKEN_ABI,
        functionName: "transfer",
        args: [getAddress(embeddedWalletAddress), amountWei],
      });
      transferIntent = createWalletTransferIntent({
        actor: externalWalletAddress,
        chainId: APP_CHAIN_ID,
        asset: LINEA_TOKEN_ADDRESS,
        destination: embeddedWalletAddress,
        amountWei,
      });
      notifyDeposit("Preparing LINEA deposit. Confirm the wallet prompt if it appears.", "info");
      const hash = await sendTransactionFromExternal({
        to: LINEA_TOKEN_ADDRESS,
        data,
        expectedActor: getAddress(externalWalletAddress),
        transferIntent: {
          asset: LINEA_TOKEN_ADDRESS,
          destination: getAddress(embeddedWalletAddress),
          amountWei,
        },
      });
      transferTxHash = hash;
      const receiptState = await waitForTransferReceipt(transferIntent, hash);
      transferTxHash = receiptState.hash;
      if (receiptState.status === "pending") {
        notifyDeposit(formatTxStatusMessage("LINEA transfer submitted and is still pending confirmation.", receiptState.hash), "info");
        return;
      }
      if (!await resolveTransferIntent(transferIntent, receiptState.hash, "confirmed")) {
        throw new WalletTransferIntentError(
          "wallet_transfer_intent_resolution_mismatch",
          receiptState.hash,
        );
      }
      void refetchEmbeddedTokenBalance();
      if (walletTransfersEnabled && fetchWalletTransfers) {
        void fetchWalletTransfers();
      }
      notifyDeposit(formatTxStatusMessage("LINEA transfer to the Privy wallet was sent.", receiptState.hash), "success");
    } catch (err) {
      const knownHash = err instanceof WalletTransactionRevertedError
        ? err.transactionHash
        : transferTxHash ?? getWalletTransferIntentErrorHash(err);
      if (
        transferIntent &&
        knownHash &&
        err instanceof WalletTransactionRevertedError &&
        err.transactionHash === knownHash
      ) {
        try {
          if (!await resolveTransferIntent(transferIntent, knownHash, "reverted")) {
            throw new WalletTransferIntentError(
              "wallet_transfer_intent_resolution_mismatch",
              knownHash,
            );
          }
        } catch (resolutionError) {
          log.warn("Deposit", "reverted LINEA transfer intent remains conservatively blocked", resolutionError);
          notifyDeposit(formatWalletTransferFailure(resolutionError, "LINEA"), "warning");
          return;
        }
      }
      if (!isUserRejection(err)) {
        log.error("Deposit", "LINEA transfer to Privy failed", err);
        if (knownHash && isWalletTransferIntentError(err)) {
          notifyDeposit(formatTxStatusMessage(formatWalletTransferFailure(err, "LINEA"), knownHash), "warning");
        } else if (knownHash && isAmbiguousPendingTxError(err)) {
          notifyDeposit(formatTxStatusMessage("LINEA transfer submitted and is still pending confirmation.", knownHash), "warning");
        } else {
          notifyDeposit(formatWalletTransferFailure(err, "LINEA"), isWalletTransferIntentError(err) ? "warning" : "danger");
        }
      } else {
        notifyDeposit("LINEA deposit rejected in wallet.", "info");
      }
    } finally {
      walletTransferInFlightRef.current = false;
      setIsDepositingToken(false);
    }
  }, [
    depositTokenAmount,
    embeddedWalletAddress,
    externalWalletAddress,
    fetchWalletTransfers,
    formatTxStatusMessage,
    notifyDeposit,
    onOpenWalletSettings,
    publicClient,
    refetchEmbeddedTokenBalance,
    resolveTransferIntent,
    sendTransactionFromExternal,
    waitForTransferReceipt,
    walletTransfersEnabled,
  ]);

  return useMemo(
    () => ({
      withdrawAmount,
      setWithdrawAmount,
      withdrawEthAmount,
      setWithdrawEthAmount,
      depositEthAmount,
      setDepositEthAmount,
      depositTokenAmount,
      setDepositTokenAmount,
      isWithdrawing,
      isWithdrawingEth,
      isDepositingEth,
      isDepositingToken,
      withdrawFeedback,
      depositFeedback,
      pendingTransactionStatus,
      isRefreshingPendingTx,
      isCancellingPendingTx,
      isReconcilingPendingTx,
      hasPendingMiningApproval,
      connectedResolverRewards,
      connectedResolverRewardsWei,
      connectedVaultBalanceWei: connectedTotals.vaultWei,
      connectedPendingRewardsWei: connectedTotals.pendingPayoutsWei,
      embeddedResolverRewards,
      embeddedResolverRewardsWei,
      embeddedVaultBalanceWei: embeddedTotals.vaultWei,
      embeddedPendingRewardsWei: embeddedTotals.pendingPayoutsWei,
      isClaimingConnectedResolverRewards,
      isClaimingEmbeddedResolverRewards,
      handleWithdrawToExternal,
      handleWithdrawEthToExternal,
      handleDepositEthToEmbedded,
      handleDepositTokenToEmbedded,
      refreshPendingTransactionStatus,
      cancelPendingTransaction,
      reconcilePendingMiningTx,
      handleClaimConnectedResolverRewards,
      handleClaimEmbeddedResolverRewards,
    }),
    [
      withdrawAmount,
      withdrawEthAmount,
      depositEthAmount,
      depositTokenAmount,
      isWithdrawing,
      isWithdrawingEth,
      isDepositingEth,
      isDepositingToken,
      withdrawFeedback,
      depositFeedback,
      pendingTransactionStatus,
      isRefreshingPendingTx,
      isCancellingPendingTx,
      isReconcilingPendingTx,
      hasPendingMiningApproval,
      connectedResolverRewards,
      connectedResolverRewardsWei,
      connectedTotals.vaultWei,
      connectedTotals.pendingPayoutsWei,
      embeddedResolverRewards,
      embeddedResolverRewardsWei,
      embeddedTotals.vaultWei,
      embeddedTotals.pendingPayoutsWei,
      isClaimingConnectedResolverRewards,
      isClaimingEmbeddedResolverRewards,
      handleWithdrawToExternal,
      handleWithdrawEthToExternal,
      handleDepositEthToEmbedded,
      handleDepositTokenToEmbedded,
      refreshPendingTransactionStatus,
      cancelPendingTransaction,
      reconcilePendingMiningTx,
      handleClaimConnectedResolverRewards,
      handleClaimEmbeddedResolverRewards,
    ],
  );
}

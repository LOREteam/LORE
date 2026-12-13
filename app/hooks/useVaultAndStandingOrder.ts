"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { encodeFunctionData, formatUnits, type Abi, type PublicClient } from "viem";
import { APP_CHAIN_ID, CONTRACT_ADDRESS, GAME_ABI, LINEA_TOKEN_ADDRESS, TOKEN_ABI, TX_RECEIPT_TIMEOUT_MS } from "../lib/constants";
import { readTokenApprovalMode, resolvePreferredApprovalAmount } from "../lib/approvalPolicy";
import {
  buildApproveAndCallEip5792Calls,
  resolveConfiguredEip5792PaymasterService,
  trySendEip5792AtomicBatch,
} from "../lib/eip5792Batch";
import { trySignEip2612Permit } from "../lib/eip2612Permit";
import type { ExternalWalletEip1193Provider } from "../lib/externalWalletProviderContext";
import { ensureExpiredEpochReadyForBet } from "../lib/mining/dormantEpochWakeup";
import { estimateLineaGasAndFees } from "../lib/lineaEstimateGasShadow";
import {
  assertNormalFeeBudget,
  getFallbackFeeOverrides,
  getLineaFeeOverrides,
  isLineaFeePolicyError,
  isUserExitContractFunction,
} from "../lib/lineaFees";
import { log } from "../lib/logger";
import { assertSufficientNativeGasBalance, getBufferedMiningGasLimit } from "../lib/miningGasPolicy";
import { acquireEoaNonceLockLease } from "../lib/eoaNonceLock";
import { tileIdsToMask, tryEncodePackedStandingOrderWord } from "../lib/tileMask";
import { waitForPendingMiningReceiptAgreement } from "../lib/miningTxPath";
import { getSharedPendingMiningAgreementClients } from "../lib/sharedAgreementClients";
import type { GasOverrides, MiningNotifyFn, SilentSendFn } from "./useMining.types";
import { isUserRejection } from "../lib/utils";
import { flattenErrorMessage, withMiningRpcTimeout } from "./useMining.shared";

const parsedEnvMaxStandingEpochs = Number.parseInt(process.env.NEXT_PUBLIC_MAX_STANDING_EPOCHS ?? "", 10);
export const MAX_STANDING_EPOCHS =
  Number.isSafeInteger(parsedEnvMaxStandingEpochs) &&
  parsedEnvMaxStandingEpochs >= 2 &&
  parsedEnvMaxStandingEpochs <= 10_000
    ? parsedEnvMaxStandingEpochs
    : 1000;

export function formatVaultActionError(error: unknown): string {
  const flat = flattenErrorMessage(error);
  if (flat.includes("solostandingepochcannotresolve")) {
    return "Round paused by Solo Guard (waiting for a 2nd player).";
  }
  if (flat.includes("unsettledstandingorder")) {
    return "Previous Batch order has >250 unsettled rounds. Click 'Settle' first, then place a new order.";
  }
  if (flat.includes("standingorderalreadyactive")) {
    return "An active Batch order already exists. Cancel or wait for it to finish first.";
  }
  if (flat.includes("nothingtocancel") || flat.includes("nostandingorder")) {
    return "No active Batch order to cancel.";
  }
  if (flat.includes("alreadybetinepoch")) {
    return "You already placed a bet in this epoch. Enable 'Start from next round' instead.";
  }
  if (flat.includes("invalidstandingepochs") || flat.includes("invalidnumepochs")) {
    return `Batch length must be between 2 and ${MAX_STANDING_EPOCHS} rounds.`;
  }
  if (flat.includes("insufficientvaultbalance")) {
    return "Insufficient Vault balance for this withdrawal.";
  }
  if (
    flat.includes("erc20insufficientbalance") ||
    flat.includes("erc20insufficientallowance") ||
    flat.includes("insufficient allowance") ||
    flat.includes("safeerc20failedoperation")
  ) {
    return "Insufficient LINEA balance or token approval.";
  }
  if (
    flat.includes("epochended") ||
    flat.includes("epoch ended") ||
    flat.includes("epochalreadyended") ||
    flat.includes("unexpectedepoch")
  ) {
    return "Round already advanced — please retry for the new epoch.";
  }
  if (flat.includes("bettingclosed")) {
    return "Betting is closed while this round settles — please retry in a moment.";
  }
  if (flat.includes("revealblocknotreached")) {
    return "Previous round is finalizing (~2-4s block delay). Retry in a moment.";
  }
  if (flat.includes("resolvenotcommitted")) {
    return "Round settlement commit is pending. Retry in a moment.";
  }
  if (flat.includes("revealwindowexpired")) {
    return "Reveal window expired — round needs recommit before continuing.";
  }
  if (flat.includes("revealwindowstillactive")) {
    return "Previous round reveal window is still active. Wait a moment and retry.";
  }
  if (flat.includes("invalidtilemask")) {
    return "Select at least 1 valid tile.";
  }
  if (flat.includes("zeroamount")) {
    return "Amount must be greater than zero.";
  }
  if (flat.includes("betbelowminimum")) {
    return "Bet amount is below the minimum per tile.";
  }
  if (flat.includes("amountoverflow")) {
    return "Amount exceeds contract maximum.";
  }
  if (flat.includes("nothingtoclaim")) {
    return "No claimable Vault rewards available yet.";
  }
  if (flat.includes("eoanoncelockerror") || flat.includes("another tab is already reserving")) {
    return "Another transaction is already being submitted for this wallet. Retry in a moment.";
  }
  const withShort = error as { shortMessage?: unknown } | null;
  if (withShort && typeof withShort.shortMessage === "string" && withShort.shortMessage.trim()) {
    const shortMsg = withShort.shortMessage.trim();
    if (!/^The contract function ".+" reverted\.?$/i.test(shortMsg)) {
      return shortMsg.slice(0, 140);
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 140);
}

export async function resolveVaultTxGasAndFees({
  publicClient,
  account,
  functionName,
  args,
  fallbackMinGas,
  estimateLineaFn = estimateLineaGasAndFees,
}: {
  publicClient: PublicClient;
  account: `0x${string}`;
  functionName:
    | "deposit"
    | "depositWithPermit"
    | "withdraw"
    | "claimAndWithdraw"
    | "placeStandingOrder"
    | "standingOrderPacked"
    | "cancelStandingOrder"
    | "settleStandingOrder";
  args: readonly unknown[];
  fallbackMinGas: bigint;
  estimateLineaFn?: typeof estimateLineaGasAndFees;
}): Promise<{ gas: bigint; overrides: GasOverrides | undefined }> {
  let gas: bigint | null = null;
  let overrides: GasOverrides | undefined;

  const lineaEst = await estimateLineaFn({
    publicClient,
    account,
    to: CONTRACT_ADDRESS,
    abi: GAME_ABI as Abi,
    functionName,
    args,
  });
  if (lineaEst && lineaEst.gasLimit > 0n) {
    gas = getBufferedMiningGasLimit(lineaEst.gasLimit, fallbackMinGas, 25_000n);
    if (lineaEst.baseFeePerGas !== undefined && lineaEst.priorityFeePerGas !== undefined) {
      overrides = getLineaFeeOverrides(
        {
          maxFeePerGas: lineaEst.baseFeePerGas + lineaEst.priorityFeePerGas,
          maxPriorityFeePerGas: lineaEst.priorityFeePerGas,
        },
        APP_CHAIN_ID,
        105n,
        100n,
        isUserExitContractFunction(functionName) ? { preserveQuotedPriority: true } : undefined,
      );
    }
  } else {
    const est = await withMiningRpcTimeout(
      publicClient.estimateContractGas({
        account,
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI as Abi,
        functionName,
        args,
      } as never),
      `estimate:${functionName}`,
    );
    gas = getBufferedMiningGasLimit(est, fallbackMinGas, 25_000n);
  }

  if (!overrides) {
    try {
      const fees = await withMiningRpcTimeout(publicClient.estimateFeesPerGas(), `fees:${functionName}`);
      overrides = getLineaFeeOverrides(
        fees,
        APP_CHAIN_ID,
        105n,
        100n,
        isUserExitContractFunction(functionName) ? { preserveQuotedPriority: true } : undefined,
      );
    } catch {
      overrides = getFallbackFeeOverrides(APP_CHAIN_ID, "normal");
    }
  }

  return { gas, overrides };
}

export interface StandingOrderSnapshot {
  startEpoch: bigint;
  endEpoch: bigint;
  settledThroughEpoch: bigint;
  tileMask: number;
  amountPerTileWei: bigint;
}

export interface TotalClaimableSnapshot {
  vaultBal: bigint;
  activeBetWin: bigint;
  activeBetNearMiss: bigint;
  standingWin: bigint;
  standingNearMiss: bigint;
  unsettledStandingEpochs: number;
}

export type VaultActionKind =
  | "deposit"
  | "withdraw"
  | "claim"
  | "place-order"
  | "cancel-order"
  | "settle-order";

interface UseVaultAndStandingOrderOptions {
  actorAddress: string | null;
  publicClient: PublicClient | undefined;
  actualCurrentEpoch: bigint | null | undefined;
  isPageVisible: boolean;
  roundEnded?: boolean;
  getExternalWalletProvider?: () => Promise<ExternalWalletEip1193Provider | null>;
  getEmbeddedWalletProvider?: () => Promise<ExternalWalletEip1193Provider | null>;
  sendTransactionSilent?: SilentSendFn;
  writeContractAsync?: (args: unknown) => Promise<`0x${string}`>;
  ensureAllowance?: (
    requiredAmount: bigint,
    assertBeforeSend?: () => Promise<void> | void,
    approvalAmount?: bigint,
  ) => Promise<void>;
  notify?: MiningNotifyFn;
  onStateMutated?: (action: VaultActionKind) => void;
}

function formatLineaShort(wei: bigint): string {
  const num = Number.parseFloat(formatUnits(wei, 18));
  if (!Number.isFinite(num)) return "0";
  return num >= 100 ? num.toFixed(2) : num >= 1 ? num.toFixed(3) : num.toFixed(4);
}

export function useVaultAndStandingOrder({
  actorAddress,
  publicClient,
  actualCurrentEpoch,
  isPageVisible,
  roundEnded = false,
  getExternalWalletProvider,
  getEmbeddedWalletProvider,
  sendTransactionSilent,
  writeContractAsync,
  ensureAllowance,
  notify,
  onStateMutated,
}: UseVaultAndStandingOrderOptions) {
  const [vaultBalanceWei, setVaultBalanceWei] = useState<bigint | null>(null);
  const [standingOrder, setStandingOrder] = useState<StandingOrderSnapshot | null>(null);
  const [totalClaimable, setTotalClaimable] = useState<TotalClaimableSnapshot | null>(null);
  const [isSoloStandingPaused, setIsSoloStandingPaused] = useState(false);
  const [activeAction, setActiveAction] = useState<VaultActionKind | null>(null);

  const agreementClients = useMemo(() => getSharedPendingMiningAgreementClients(), []);
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshVaultState = useCallback(async () => {
    if (!publicClient) return;
    try {
      const soloPromise = withMiningRpcTimeout(
        publicClient.readContract({
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI,
          functionName: "isSoloStandingPaused",
        }),
        "vault.isSoloStandingPaused",
      )
        .then((v) => Boolean(v))
        .catch(() => false);

      if (!actorAddress) {
        const solo = await soloPromise;
        if (mountedRef.current) {
          setIsSoloStandingPaused(solo);
          setVaultBalanceWei(null);
          setStandingOrder(null);
          setTotalClaimable(null);
        }
        return;
      }

      const actor = actorAddress as `0x${string}`;
      let solo = false;
      let vaultRaw: unknown = null;
      let soRaw: unknown = null;
      let claimableRaw: unknown = null;

      try {
        const mcResults = await withMiningRpcTimeout(
          publicClient.multicall({
            allowFailure: true,
            contracts: [
              { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "isSoloStandingPaused" },
              { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "vaultBalance", args: [actor] },
              { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "getStandingOrder", args: [actor] },
              { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "getTotalClaimable", args: [actor] },
            ],
          }),
          "vault.multicall",
        );
        solo = mcResults[0]?.status === "success" ? Boolean(mcResults[0].result) : false;
        vaultRaw = mcResults[1]?.status === "success" ? mcResults[1].result : null;
        soRaw = mcResults[2]?.status === "success" ? mcResults[2].result : null;
        claimableRaw = mcResults[3]?.status === "success" ? mcResults[3].result : null;
      } catch {
        [solo, vaultRaw, soRaw, claimableRaw] = await Promise.all([
          soloPromise,
          withMiningRpcTimeout(
            publicClient.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "vaultBalance",
              args: [actor],
            }),
            "vault.vaultBalance",
          ).catch(() => null),
          withMiningRpcTimeout(
            publicClient.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "getStandingOrder",
              args: [actor],
            }),
            "vault.getStandingOrder",
          ).catch(() => null),
          withMiningRpcTimeout(
            publicClient.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "getTotalClaimable",
              args: [actor],
            }),
            "vault.getTotalClaimable",
          ).catch(() => null),
        ]);
      }

      if (!mountedRef.current) return;
      setIsSoloStandingPaused(solo);
      if (typeof vaultRaw === "bigint") {
        setVaultBalanceWei(vaultRaw);
      }
      if (Array.isArray(soRaw) && soRaw.length >= 5) {
        const tileMask = Number(soRaw[3] ?? 0);
        if (tileMask > 0) {
          setStandingOrder({
            startEpoch: BigInt(soRaw[0] as bigint | number),
            endEpoch: BigInt(soRaw[1] as bigint | number),
            settledThroughEpoch: BigInt(soRaw[2] as bigint | number),
            tileMask,
            amountPerTileWei: BigInt(soRaw[4] as bigint | number),
          });
        } else {
          setStandingOrder(null);
        }
      }
      if (Array.isArray(claimableRaw) && claimableRaw.length >= 6) {
        setTotalClaimable({
          vaultBal: BigInt(claimableRaw[0] as bigint | number),
          activeBetWin: BigInt(claimableRaw[1] as bigint | number),
          activeBetNearMiss: BigInt(claimableRaw[2] as bigint | number),
          standingWin: BigInt(claimableRaw[3] as bigint | number),
          standingNearMiss: BigInt(claimableRaw[4] as bigint | number),
          unsettledStandingEpochs: Number(claimableRaw[5] ?? 0),
        });
      }
    } catch (error) {
      log.warn("Vault", "refreshVaultState failed", error);
    }
  }, [actorAddress, publicClient]);

  useEffect(() => {
    if (!isPageVisible) return;
    void refreshVaultState();
  }, [actualCurrentEpoch, actorAddress, isPageVisible, refreshVaultState]);

  const sendContractTx = useCallback(
    async (
      action: VaultActionKind,
      functionName:
        | "deposit"
        | "depositWithPermit"
        | "withdraw"
        | "claimAndWithdraw"
        | "placeStandingOrder"
        | "standingOrderPacked"
        | "cancelStandingOrder"
        | "settleStandingOrder",
      args: readonly unknown[],
      fallbackMinGas: bigint,
      successMessage: string,
      requiredApprovalWei = 0n,
      wakeupExpectedEpoch?: bigint,
    ): Promise<boolean> => {
      if (!actorAddress || !publicClient) {
        notify?.("Wallet not ready yet.", "warning");
        return false;
      }
      if (!sendTransactionSilent && !writeContractAsync) {
        notify?.("Wallet signing transport unavailable.", "warning");
        return false;
      }
      if (inFlightRef.current) {
        notify?.("A Vault or Batch transaction is already in progress.", "info");
        return false;
      }
      inFlightRef.current = true;
      setActiveAction(action);
      try {
        const actor = actorAddress as `0x${string}`;
        const approvalMode = readTokenApprovalMode();
        const preferredApprovalWei =
          requiredApprovalWei > 0n ? resolvePreferredApprovalAmount(requiredApprovalWei, approvalMode) : 0n;
        let effectiveFunctionName = functionName;
        let effectiveArgs = args;
        let effectiveFallbackMinGas = fallbackMinGas;
        let effectiveRequiredApprovalWei = requiredApprovalWei;

        if (wakeupExpectedEpoch !== undefined && wakeupExpectedEpoch > 1n) {
          await ensureExpiredEpochReadyForBet({
            mode: sendTransactionSilent ? "silent" : "wallet",
            expectedEpoch: wakeupExpectedEpoch,
            client: publicClient,
            agreementClients,
            getActorAddress: () => actor,
            getBumpedFees: async () => {
              try {
                const fees = await withMiningRpcTimeout(publicClient.estimateFeesPerGas(), "vault:wakeupFees");
                return getLineaFeeOverrides(fees, APP_CHAIN_ID, 105n, 100n);
              } catch {
                return getFallbackFeeOverrides(APP_CHAIN_ID, "normal");
              }
            },
            assertNativeGasBalance: async (gasLimit, gasOverrides) => {
              const feePerGas =
                (gasOverrides &&
                  ("gasPrice" in gasOverrides
                    ? gasOverrides.gasPrice
                    : "maxFeePerGas" in gasOverrides
                      ? gasOverrides.maxFeePerGas
                      : undefined)) ?? 0n;
              const nativeBalance = await withMiningRpcTimeout(
                publicClient.getBalance({ address: actor }),
                "vault:wakeupBalance",
              );
              assertSufficientNativeGasBalance(nativeBalance, gasLimit * feePerGas);
            },
            waitReceipt: async (txHash) => {
              if (agreementClients) {
                return waitForPendingMiningReceiptAgreement(agreementClients, txHash, TX_RECEIPT_TIMEOUT_MS);
              }
              const receipt = await publicClient.waitForTransactionReceipt({
                hash: txHash,
                timeout: TX_RECEIPT_TIMEOUT_MS,
              });
              if (receipt.status !== "success") {
                throw new Error("Dormant round wakeup transaction reverted on-chain.");
              }
              return "confirmed";
            },
            silentSend: sendTransactionSilent,
            writeContractAsync,
          });
        }

        // When allowance is insufficient:
        // 1) In exact-approval mode or embedded-wallet silent mode, try EIP-2612 off-chain Permit
        //    (`depositWithPermit`) first for a 1-tx Vault deposit.
        // 2) For external wallets, try EIP-5792 atomic batch (`approve + action`) so unlimited-mode
        //    wallets with batch support can grant reusable allowance in 1 click.
        // 3) If EIP-5792 did not run (e.g. standard MetaMask/Rabby EOA), fall back to EIP-2612
        //    `depositWithPermit` for Vault deposits rather than forcing a 2-tx approve + deposit.
        // 4) Otherwise fall back to standard 2-step `ensureAllowance` + action.
        const canTryDepositPermit =
          effectiveFunctionName === "deposit" &&
          typeof effectiveArgs[0] === "bigint";
        if (effectiveRequiredApprovalWei > 0n && (!sendTransactionSilent || canTryDepositPermit)) {
          let currentAllowance = 0n;
          try {
            const rawAllowance = await withMiningRpcTimeout(
              publicClient.readContract({
                address: LINEA_TOKEN_ADDRESS,
                abi: TOKEN_ABI,
                functionName: "allowance",
                args: [actor, CONTRACT_ADDRESS],
              }),
              "vault.allowanceBeforeBatch",
              4_000,
            );
            if (typeof rawAllowance === "bigint") currentAllowance = rawAllowance;
          } catch {
            // Fall through to standard flow if allowance read fails.
          }
          if (currentAllowance < effectiveRequiredApprovalWei) {
            const externalProvider = !sendTransactionSilent && getExternalWalletProvider
              ? await getExternalWalletProvider()
              : undefined;

            const tryDepositPermitOnce = async () => {
              if (!canTryDepositPermit || effectiveRequiredApprovalWei <= 0n) return;
              const depositAmountWei = effectiveArgs[0] as bigint;
              const permitProvider = sendTransactionSilent
                ? (getEmbeddedWalletProvider ? await getEmbeddedWalletProvider() : null)
                : externalProvider;
              // Never fall back to window.ethereum when acting with an embedded wallet.
              if (sendTransactionSilent && !permitProvider) return;
              const permitResult = await trySignEip2612Permit({
                publicClient,
                tokenAddress: LINEA_TOKEN_ADDRESS,
                owner: actor,
                spender: CONTRACT_ADDRESS,
                value: depositAmountWei,
                chainId: APP_CHAIN_ID,
                provider: permitProvider,
              });
              if (permitResult.supported) {
                effectiveFunctionName = "depositWithPermit";
                effectiveArgs = [
                  depositAmountWei,
                  permitResult.deadline,
                  permitResult.v,
                  permitResult.r,
                  permitResult.s,
                ];
                effectiveFallbackMinGas = 135_000n;
                effectiveRequiredApprovalWei = 0n;
              }
            };

            if (canTryDepositPermit && (approvalMode === "exact" || sendTransactionSilent)) {
              await tryDepositPermitOnce();
            }

            if (!sendTransactionSilent && effectiveRequiredApprovalWei > 0n) {
              const approveData = encodeFunctionData({
                abi: TOKEN_ABI,
                functionName: "approve",
                args: [CONTRACT_ADDRESS, preferredApprovalWei],
              });
              const actionData = encodeFunctionData({
                abi: GAME_ABI,
                functionName: effectiveFunctionName,
                args: effectiveArgs as never,
              });
              let batchLease: { release: () => void } | null = null;
              let batchResult: Awaited<ReturnType<typeof trySendEip5792AtomicBatch>>;
              try {
                batchLease = await acquireEoaNonceLockLease({
                  chainId: APP_CHAIN_ID,
                  actor: actor.toLowerCase(),
                });
                batchResult = await trySendEip5792AtomicBatch({
                  chainId: APP_CHAIN_ID,
                  from: actor,
                  calls: buildApproveAndCallEip5792Calls({
                    tokenAddress: LINEA_TOKEN_ADDRESS,
                    approveData,
                    targetAddress: CONTRACT_ADDRESS,
                    actionData,
                  }),
                  provider: externalProvider,
                  paymasterService: resolveConfiguredEip5792PaymasterService(),
                });
              } finally {
                batchLease?.release();
              }
              if (batchResult.supported) {
                if (batchResult.status !== "confirmed" || !batchResult.hash) {
                  notify?.(
                    "Batched transaction submitted and is still pending confirmation. Vault balances will refresh once confirmed.",
                    "info",
                  );
                  await refreshVaultState();
                  return false;
                }
                if (agreementClients) {
                  const batchReceiptState = await waitForPendingMiningReceiptAgreement(
                    agreementClients,
                    batchResult.hash,
                    TX_RECEIPT_TIMEOUT_MS,
                  );
                  if (batchReceiptState === "pending") {
                    notify?.(
                      "Batched transaction submitted and is still pending confirmation. Vault balances will refresh once confirmed.",
                      "info",
                    );
                    await refreshVaultState();
                    return false;
                  }
                } else {
                  const batchReceipt = await publicClient.waitForTransactionReceipt({
                    hash: batchResult.hash,
                    timeout: TX_RECEIPT_TIMEOUT_MS,
                  });
                  if (batchReceipt.status !== "success") {
                    throw new Error("Batched wallet transaction reverted on-chain.");
                  }
                }
                notify?.(successMessage, "success");
                await refreshVaultState();
                onStateMutated?.(action);
                return true;
              }
            }

            if (canTryDepositPermit && effectiveRequiredApprovalWei > 0n) {
              await tryDepositPermitOnce();
            }
          }
        }

        // Run ensureAllowance before acquiring EOA nonce lease to prevent Web Lock self-contention.
        if (effectiveRequiredApprovalWei > 0n && ensureAllowance) {
          await ensureAllowance(effectiveRequiredApprovalWei, undefined, preferredApprovalWei);
        }
        let hash: `0x${string}`;
        let lease: { release: () => void } | null = null;
        try {
          lease = await acquireEoaNonceLockLease({
            chainId: APP_CHAIN_ID,
            actor: actor.toLowerCase(),
          });
          const { gas, overrides } = await resolveVaultTxGasAndFees({
            publicClient,
            account: actor,
            functionName: effectiveFunctionName,
            args: effectiveArgs,
            fallbackMinGas: effectiveFallbackMinGas,
          });

          assertNormalFeeBudget(overrides, gas, APP_CHAIN_ID, {
            mode: isUserExitContractFunction(effectiveFunctionName) ? "exit" : "bet",
            functionName: effectiveFunctionName,
          });
          const feePerGas =
            (overrides &&
              ("gasPrice" in overrides
                ? overrides.gasPrice
                : "maxFeePerGas" in overrides
                  ? overrides.maxFeePerGas
                  : undefined)) ?? 0n;
          const nativeBalance = await withMiningRpcTimeout(
            publicClient.getBalance({ address: actor }),
            `balance:${effectiveFunctionName}`,
          );
          assertSufficientNativeGasBalance(nativeBalance, gas * feePerGas);

          if (sendTransactionSilent) {
            const data = encodeFunctionData({
              abi: GAME_ABI,
              functionName: effectiveFunctionName,
              args: effectiveArgs as never,
            });
            hash = await sendTransactionSilent({ to: CONTRACT_ADDRESS, data, gas }, overrides);
          } else {
            hash = await writeContractAsync!({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: effectiveFunctionName,
              args: effectiveArgs,
              chainId: APP_CHAIN_ID,
              gas,
              ...(overrides ?? {}),
            });
          }
        } finally {
          lease?.release();
        }

        if (agreementClients) {
          const receiptState = await waitForPendingMiningReceiptAgreement(
            agreementClients,
            hash,
            TX_RECEIPT_TIMEOUT_MS,
          );
          if (receiptState === "pending") {
            notify?.(
              "Transaction submitted and is still pending confirmation. Vault balances will refresh once confirmed.",
              "info",
            );
            await refreshVaultState();
            return false;
          }
        } else {
          const receipt = await publicClient.waitForTransactionReceipt({
            hash,
            timeout: TX_RECEIPT_TIMEOUT_MS,
          });
          if (receipt.status !== "success") {
            throw new Error("Transaction reverted on-chain.");
          }
        }

        notify?.(successMessage, "success");
        await refreshVaultState();
        onStateMutated?.(action);
        return true;
      } catch (error) {
        if (isUserRejection(error)) {
          notify?.("Transaction cancelled.", "info");
        } else if (isLineaFeePolicyError(error)) {
          notify?.("Network gas fee exceeds configured safety limit.", "danger");
        } else {
          notify?.(formatVaultActionError(error), "danger");
        }
        return false;
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current) setActiveAction(null);
      }
    },
    [
      actorAddress,
      agreementClients,
      ensureAllowance,
      getEmbeddedWalletProvider,
      getExternalWalletProvider,
      notify,
      onStateMutated,
      publicClient,
      refreshVaultState,
      sendTransactionSilent,
      writeContractAsync,
    ],
  );

  const depositToVault = useCallback(
    async (amountWei: bigint) => {
      if (amountWei <= 0n) return false;
      return sendContractTx(
        "deposit",
        "deposit",
        [amountWei],
        95_000n,
        `Deposited ${formatLineaShort(amountWei)} LINEA into Vault.`,
        amountWei,
      );
    },
    [sendContractTx],
  );

  const withdrawFromVault = useCallback(
    async (amountWei: bigint) => {
      if (amountWei <= 0n) return false;
      return sendContractTx(
        "withdraw",
        "withdraw",
        [amountWei],
        85_000n,
        `Withdrew ${formatLineaShort(amountWei)} LINEA from Vault.`,
      );
    },
    [sendContractTx],
  );

  const claimAndWithdrawAll = useCallback(async () => {
    const rawUnsettled = totalClaimable?.unsettledStandingEpochs ?? 0;
    const boundedUnsettled = Math.min(250, Math.max(0, rawUnsettled));
    const dynamicFallbackGas =
      boundedUnsettled > 0
        ? 120_000n + BigInt(boundedUnsettled) * 9_000n
        : 180_000n;
    if (rawUnsettled > 250) {
      notify?.(
        `You have ${rawUnsettled} unsettled batch rounds; this claim settles the first 250 rounds. Settle remaining rounds afterward.`,
        "info",
      );
    }
    return sendContractTx(
      "claim",
      "claimAndWithdraw",
      [],
      dynamicFallbackGas,
      "Claimed and withdrew Vault rewards to wallet.",
    );
  }, [notify, sendContractTx, totalClaimable]);

  const placeStandingOrder = useCallback(
    async (tileIds: number[], amountPerTileWei: bigint, numEpochs: number, expectedEpoch?: bigint) => {
      // T-37: Guard against UnsettledStandingOrder() revert before prompting wallet.
      const unsettledStandingEpochs = totalClaimable?.unsettledStandingEpochs ?? 0;
      if (unsettledStandingEpochs > 250) {
        notify?.(
          `Previous Batch order has ${unsettledStandingEpochs} unsettled rounds (>250). Click 'Settle' first before starting a new Batch order.`,
          "warning",
        );
        return false;
      }
      // T-33: During Solo Guard pause, expired current epoch cannot roll to current + 1;
      // route into actualCurrentEpoch so the 2nd player joins and resets the round window.
      const defaultTargetEpoch =
        roundEnded && actualCurrentEpoch != null && !isSoloStandingPaused
          ? actualCurrentEpoch + 1n
          : actualCurrentEpoch;
      const targetEpoch =
        isSoloStandingPaused &&
        roundEnded &&
        actualCurrentEpoch != null &&
        expectedEpoch === actualCurrentEpoch + 1n
          ? actualCurrentEpoch
          : (expectedEpoch ?? defaultTargetEpoch);
      if (!targetEpoch || targetEpoch <= 0n) {
        notify?.("Current round is still syncing.", "warning");
        return false;
      }
      const tileMask = tileIdsToMask(tileIds);
      if (tileMask === 0) {
        notify?.("Select at least 1 tile.", "warning");
        return false;
      }
      const count = BigInt(tileIds.length);
      const totalCost = count * amountPerTileWei * BigInt(numEpochs);
      const vaultAvail = vaultBalanceWei ?? 0n;
      const walletPullNeeded = totalCost > vaultAvail ? totalCost - vaultAvail : 0n;

      const packedStandingWord = tryEncodePackedStandingOrderWord(
        targetEpoch,
        tileMask,
        numEpochs,
        amountPerTileWei,
      );
      // T-37: Scale fallback gas linearly with tile count (25 tiles needs ~800k gas, not flat 340k).
      const dynamicFallbackGas = 300_000n + count * 20_000n;

      return sendContractTx(
        "place-order",
        packedStandingWord !== null ? "standingOrderPacked" : "placeStandingOrder",
        packedStandingWord !== null
          ? [packedStandingWord]
          : [targetEpoch, tileMask, amountPerTileWei, numEpochs],
        dynamicFallbackGas,
        `Batch order activated for ${numEpochs} rounds.`,
        walletPullNeeded,
        isSoloStandingPaused ? undefined : targetEpoch,
      );
    },
    [actualCurrentEpoch, isSoloStandingPaused, notify, roundEnded, sendContractTx, totalClaimable, vaultBalanceWei],
  );

  const cancelStandingOrder = useCallback(
    async (withdrawToWallet: boolean) => {
      return sendContractTx(
        "cancel-order",
        "cancelStandingOrder",
        [withdrawToWallet],
        220_000n,
        withdrawToWallet
          ? "Batch order stopped and 100% of unused funds withdrawn to wallet."
          : "Batch order stopped and 100% of unused funds refunded to Vault.",
      );
    },
    [sendContractTx],
  );

  const settleStandingOrder = useCallback(
    async (maxEpochs = 250) => {
      const boundedMaxEpochs = Math.max(1, Math.min(MAX_STANDING_EPOCHS, Math.trunc(maxEpochs)));
      const settleEpochsEstimate =
        totalClaimable && totalClaimable.unsettledStandingEpochs > 0
          ? Math.min(boundedMaxEpochs, totalClaimable.unsettledStandingEpochs)
          : boundedMaxEpochs;
      const dynamicFallbackMinGas = 120_000n + BigInt(settleEpochsEstimate) * 9_000n;
      return sendContractTx(
        "settle-order",
        "settleStandingOrder",
        [boundedMaxEpochs],
        dynamicFallbackMinGas,
        "Settled Batch order winnings into Vault.",
      );
    },
    [sendContractTx, totalClaimable],
  );

  return useMemo(
    () => ({
      vaultBalanceWei,
      standingOrder,
      totalClaimable,
      isSoloStandingPaused,
      maxStandingEpochs: MAX_STANDING_EPOCHS,
      activeAction,
      isBusy: activeAction !== null,
      refreshVaultState,
      depositToVault,
      withdrawFromVault,
      claimAndWithdrawAll,
      placeStandingOrder,
      cancelStandingOrder,
      settleStandingOrder,
    }),
    [
      activeAction,
      cancelStandingOrder,
      claimAndWithdrawAll,
      depositToVault,
      isSoloStandingPaused,
      placeStandingOrder,
      refreshVaultState,
      settleStandingOrder,
      standingOrder,
      totalClaimable,
      vaultBalanceWei,
      withdrawFromVault,
    ],
  );
}

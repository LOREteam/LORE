"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { encodeFunctionData, type Abi, type PublicClient } from "viem";
import { resolvePreferredApprovalAmount } from "../lib/approvalPolicy";
import {
  APP_CHAIN_ID,
  CONTRACT_ADDRESS,
  GAME_ABI,
  LINEA_TOKEN_ADDRESS,
  MIN_BET_PER_TILE_LINEA,
  MIN_BET_PER_TILE_WEI,
  TOKEN_ABI,
  TX_RECEIPT_TIMEOUT_MS,
} from "../lib/constants";
import { acquireEoaNonceLockLease } from "../lib/eoaNonceLock";
import { estimateLineaGasAndFees } from "../lib/lineaEstimateGasShadow";
import {
  assertNormalFeeBudget,
  getFallbackFeeOverrides,
  getLineaFeeOverrides,
} from "../lib/lineaFees";
import { log } from "../lib/logger";
import { assertSufficientNativeGasBalance, getBufferedMiningGasLimit } from "../lib/miningGasPolicy";
import {
  readPendingMiningTxState,
  recoverAndClearPendingMiningTx,
  reservePendingMiningTxIntent,
  waitForPendingMiningReceiptAgreement,
} from "../lib/miningTxPath";
import { getSharedPendingMiningAgreementClients } from "../lib/sharedAgreementClients";
import { executeReservedMiningWalletSink } from "./useMiningStandardBetPath";
import {
  ensureExpiredEpochReadyForBet,
  parseEpochWakeupState,
} from "../lib/mining/dormantEpochWakeup";
import { tileIdsToMask } from "../lib/tileMask";
import { parsePositiveLineaAmountWei } from "../lib/tokenAmountMath";
import { isUserRejection } from "../lib/utils";
import {
  getBetErrorMessage,
  normalizeTiles,
  withMiningRpcTimeout,
} from "./useMining.shared";
import type { GasOverrides, SilentSendFn } from "./useMining.types";
import type { UnclaimedWin } from "../lib/types";

export const MAX_REINVEST_CLAIM_EPOCHS = 128;
const MIN_GAS_REINVEST = 260_000n;

type NotifyFn = (message: string, tone?: "info" | "success" | "warning" | "danger") => void;

export function selectReinvestWins(
  unclaimedWins: readonly UnclaimedWin[],
  maxEpochs = MAX_REINVEST_CLAIM_EPOCHS,
) {
  const selectedWins = unclaimedWins.slice(0, maxEpochs);
  return {
    selectedWins,
    claimEpochs: selectedWins.map((entry) => BigInt(entry.epoch)),
    selectedEpochIds: selectedWins.map((entry) => entry.epoch),
  };
}

export function computeReinvestNetPullWei({
  totalCostWei,
  claimableWinWei,
  claimableNearMissWei,
  vaultBalanceWei,
}: {
  totalCostWei: bigint;
  claimableWinWei: bigint;
  claimableNearMissWei: bigint;
  vaultBalanceWei: bigint;
}): bigint {
  const safeWin = claimableWinWei > 0n ? claimableWinWei : 0n;
  const safeNearMiss = claimableNearMissWei > 0n ? claimableNearMissWei : 0n;
  const safeVault = vaultBalanceWei > 0n ? vaultBalanceWei : 0n;
  const totalCredit = safeWin + safeNearMiss + safeVault;
  return totalCostWei > totalCredit ? totalCostWei - totalCredit : 0n;
}

// Dormant epoch resolution is shared via ensureExpiredEpochReadyForBet in dormantEpochWakeup.ts.

interface UseMiningReinvestOptions {
  address?: `0x${string}`;
  embeddedWalletAddress?: string | null;
  embeddedWalletReady: boolean;
  publicClient?: PublicClient;
  sendTransactionSilent?: SilentSendFn;
  writeContractAsync?: (args: unknown) => Promise<`0x${string}`>;
  ensureAllowance?: (
    requiredAmount: bigint,
    assertBeforeSend?: () => Promise<void> | void,
    approvalAmount?: bigint,
  ) => Promise<void>;
  actualCurrentEpoch: bigint | null | undefined;
  timeLeft?: number;
  blocksLeft?: number | null;
  alreadyBetThisEpoch?: boolean;
  selectedTiles: number[];
  unclaimedWins: readonly UnclaimedWin[];
  isPending: boolean;
  isAutoMining: boolean;
  liveStateReady: boolean;
  readOnlyReason?: string | null;
  onOpenWalletSettings: () => void;
  notify: NotifyFn;
  onReinvestSuccess: (claimedEpochIds: string[]) => void;
}

export function useMiningReinvest({
  address,
  embeddedWalletAddress,
  embeddedWalletReady,
  publicClient,
  sendTransactionSilent,
  writeContractAsync,
  ensureAllowance,
  actualCurrentEpoch,
  timeLeft = 1,
  blocksLeft = null,
  alreadyBetThisEpoch = false,
  selectedTiles,
  unclaimedWins,
  isPending,
  isAutoMining,
  liveStateReady,
  readOnlyReason = null,
  onOpenWalletSettings,
  notify,
  onReinvestSuccess,
}: UseMiningReinvestOptions) {
  const [isReinvesting, setIsReinvesting] = useState(false);
  const agreementClients = useMemo(() => getSharedPendingMiningAgreementClients(), []);
  const inFlightRef = useRef(false);
  const roundStateRef = useRef({ timeLeft, blocksLeft });
  roundStateRef.current = { timeLeft, blocksLeft };

  const handleReinvestWithGuard = useCallback(
    async (betAmountStr: string) => {
      const actor = (embeddedWalletReady ? embeddedWalletAddress : null) ?? address ?? embeddedWalletAddress ?? null;
      if (!actor) {
        notify("Connect a wallet first.", "warning");
        onOpenWalletSettings();
        return;
      }
      const readOnlyBlockReason = readOnlyReason?.trim() ? readOnlyReason.trim() : null;
      if (readOnlyBlockReason) {
        notify(readOnlyBlockReason, "warning");
        return;
      }
      if (!liveStateReady || actualCurrentEpoch == null) {
        notify("Live epoch is still syncing.", "warning");
        return;
      }
      if (isAutoMining || isPending || inFlightRef.current) {
        notify("Wait for the current mining transaction to finish.", "info");
        return;
      }
      if (alreadyBetThisEpoch) {
        notify("You already placed a bet in this round. Wait for the next round to reinvest.", "info");
        return;
      }
      const normalizedTiles = normalizeTiles(selectedTiles);
      if (normalizedTiles.length === 0) {
        notify("Select at least one tile to reinvest into.", "warning");
        return;
      }
      if (unclaimedWins.length === 0) {
        notify("No unclaimed rewards available to reinvest.", "info");
        return;
      }
      const amountWei = parsePositiveLineaAmountWei(betAmountStr);
      if (!amountWei) {
        notify("Enter a valid positive bet amount.", "warning");
        return;
      }
      if (amountWei < MIN_BET_PER_TILE_WEI) {
        notify(`Minimum bet is ${MIN_BET_PER_TILE_LINEA} LINEA per tile.`, "warning");
        return;
      }
      if (!publicClient) {
        notify("Blockchain RPC client is not ready yet.", "warning");
        return;
      }

      const useSilent = Boolean(embeddedWalletReady && sendTransactionSilent);
      if (!useSilent && !writeContractAsync) {
        notify("Wallet signer is unavailable. Reconnect and retry.", "warning");
        return;
      }

      const actorAddr = actor as `0x${string}`;
      const tileMask = tileIdsToMask(normalizedTiles);
      const { selectedWins, claimEpochs, selectedEpochIds } = selectReinvestWins(unclaimedWins);
      const totalCostWei = amountWei * BigInt(normalizedTiles.length);
      const selectedFallbackClaimableWei = selectedWins.reduce((sum, entry) => {
        try {
          return sum + BigInt(entry.amountWei || "0");
        } catch {
          return sum;
        }
      }, 0n);

      inFlightRef.current = true;
      setIsReinvesting(true);
      try {
        const existingPending = readPendingMiningTxState(APP_CHAIN_ID, CONTRACT_ADDRESS, actorAddr);
        if (existingPending) {
          if (!agreementClients) {
            notify("Another mining transaction is pending confirmation.", "info");
            return;
          }
          const pendingRecovery = await recoverAndClearPendingMiningTx(agreementClients, existingPending);
          if (pendingRecovery === "pending" || pendingRecovery === "manual-reconciliation-required") {
            notify("Wait for the pending mining transaction to finalize before reinvesting.", "info");
            return;
          }
        }

        const getNormalFees = async (bump = 0n): Promise<GasOverrides | undefined> => {
          try {
            const fees = await withMiningRpcTimeout(publicClient.estimateFeesPerGas(), "reinvest.fees");
            return getLineaFeeOverrides(fees, APP_CHAIN_ID, 105n + bump, 100n + bump);
          } catch {
            return getFallbackFeeOverrides(APP_CHAIN_ID, "normal");
          }
        };

        const assertGasBalance = async (gas: bigint, overrides?: GasOverrides) => {
          const feePerGas =
            (overrides &&
              ("gasPrice" in overrides
                ? overrides.gasPrice
                : "maxFeePerGas" in overrides
                  ? overrides.maxFeePerGas
                  : undefined)) ?? 0n;
          const nativeBal = await withMiningRpcTimeout(
            publicClient.getBalance({ address: actorAddr }),
            "reinvest.nativeBalance",
          );
          assertSufficientNativeGasBalance(nativeBal, gas * feePerGas);
        };

        let claimableWinWei = selectedFallbackClaimableWei;
        let claimableNearMissWei = 0n;
        let vaultBalWei = 0n;
        let summaryVerifiedOnChain = false;
        try {
          let summaryRes: unknown = null;
          let vaultRes: unknown = null;
          try {
            const mcResults = await withMiningRpcTimeout(
              publicClient.multicall({
                allowFailure: true,
                contracts: [
                  {
                    address: CONTRACT_ADDRESS,
                    abi: GAME_ABI,
                    functionName: "getClaimableSummary",
                    args: [actorAddr, claimEpochs],
                  },
                  {
                    address: CONTRACT_ADDRESS,
                    abi: GAME_ABI,
                    functionName: "vaultBalance",
                    args: [actorAddr],
                  },
                ],
              }),
              "reinvest.creditSummary",
            );
            summaryRes = mcResults[0]?.status === "success" ? mcResults[0].result : null;
            vaultRes = mcResults[1]?.status === "success" ? mcResults[1].result : null;
          } catch {
            [summaryRes, vaultRes] = await Promise.all([
              withMiningRpcTimeout(
                publicClient.readContract({
                  address: CONTRACT_ADDRESS,
                  abi: GAME_ABI,
                  functionName: "getClaimableSummary",
                  args: [actorAddr, claimEpochs],
                }),
                "reinvest.getClaimableSummary",
              ).catch(() => null),
              withMiningRpcTimeout(
                publicClient.readContract({
                  address: CONTRACT_ADDRESS,
                  abi: GAME_ABI,
                  functionName: "vaultBalance",
                  args: [actorAddr],
                }),
                "reinvest.vaultBalance",
              ).catch(() => null),
            ]);
          }
          if (typeof vaultRes === "bigint" && vaultRes >= 0n) {
            vaultBalWei = vaultRes;
          }
          if (Array.isArray(summaryRes) && summaryRes.length >= 2) {
            claimableWinWei = BigInt((summaryRes[0] as bigint | number | undefined) ?? 0);
            claimableNearMissWei = BigInt((summaryRes[1] as bigint | number | undefined) ?? 0);
            summaryVerifiedOnChain = true;
          }
        } catch {
          // Keep selectedWins off-chain sum fallback when view reads are unavailable
        }
        if (summaryVerifiedOnChain && claimableWinWei + claimableNearMissWei === 0n) {
          notify("Selected reward epochs are no longer claimable on-chain.", "info");
          return;
        }
        const netPullWei = computeReinvestNetPullWei({
          totalCostWei,
          claimableWinWei: summaryVerifiedOnChain ? claimableWinWei : 0n,
          claimableNearMissWei: summaryVerifiedOnChain ? claimableNearMissWei : 0n,
          vaultBalanceWei: vaultBalWei,
        });

        // Run ensureAllowance before acquiring EOA nonce lease to avoid Web Lock self-contention.
        if (netPullWei > 0n) {
          if (ensureAllowance) {
            await ensureAllowance(netPullWei, undefined, resolvePreferredApprovalAmount(netPullWei));
          } else {
            const currentAllowance = (await withMiningRpcTimeout(
              publicClient.readContract({
                address: LINEA_TOKEN_ADDRESS,
                abi: TOKEN_ABI,
                functionName: "allowance",
                args: [actorAddr, CONTRACT_ADDRESS],
              }),
              "reinvest.allowance",
            )) as bigint;
            if (currentAllowance < netPullWei) {
              notify("Approve LINEA allowance before reinvesting.", "warning");
              return;
            }
          }
        }

        let targetEpoch = actualCurrentEpoch;
        const { timeLeft: currentTimeLeft, blocksLeft: currentBlocksLeft } = roundStateRef.current;
        const roundEnded =
          currentBlocksLeft !== null && currentBlocksLeft !== undefined
            ? currentBlocksLeft <= 0
            : currentTimeLeft === 0;
        if (roundEnded) {
          const waitSimpleReceipt = async (receiptHash: `0x${string}`) => {
            if (agreementClients) {
              return waitForPendingMiningReceiptAgreement(agreementClients, receiptHash, TX_RECEIPT_TIMEOUT_MS);
            }
            const r = await publicClient.waitForTransactionReceipt({ hash: receiptHash, timeout: TX_RECEIPT_TIMEOUT_MS });
            if (r.status !== "success") throw new Error(`Dormant wakeup reverted (tx: ${receiptHash})`);
            return "confirmed" as const;
          };
          const [epTuple, liveEp, soloPaused] = await Promise.all([
            publicClient.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "epochs",
              args: [actualCurrentEpoch],
            }) as Promise<readonly unknown[]>,
            publicClient.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "currentEpoch",
            }) as Promise<bigint>,
            publicClient.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "isSoloStandingPaused",
            }).catch(() => false) as Promise<boolean>,
          ]);
          const parsedCurrent = parseEpochWakeupState(epTuple);
          if (liveEp > actualCurrentEpoch) {
            targetEpoch = liveEp;
          } else if (parsedCurrent.totalPool === 0n || Boolean(soloPaused)) {
            // T-33: when isSoloStandingPaused() is true, reinvest into currentEpoch to unlock resolution.
            targetEpoch = actualCurrentEpoch;
          } else {
            const nextCandidate = actualCurrentEpoch + 1n;
            await ensureExpiredEpochReadyForBet({
              mode: useSilent ? "silent" : "wallet",
              expectedEpoch: nextCandidate,
              client: publicClient,
              agreementClients,
              getActorAddress: () => actorAddr,
              getBumpedFees: getNormalFees,
              assertNativeGasBalance: assertGasBalance,
              waitReceipt: waitSimpleReceipt,
              silentSend: sendTransactionSilent,
              writeContractAsync,
            });
            targetEpoch = nextCandidate;
          }
        }
        const data = encodeFunctionData({
          abi: GAME_ABI,
          functionName: "reinvestBetsBitmapForEpoch",
          args: [targetEpoch, tileMask, amountWei, claimEpochs],
        });

        const [_, lineaEst] = await Promise.all([
          publicClient.simulateContract({
            address: CONTRACT_ADDRESS,
            abi: GAME_ABI,
            functionName: "reinvestBetsBitmapForEpoch",
            args: [targetEpoch, tileMask, amountWei, claimEpochs],
            account: actorAddr,
          }),
          estimateLineaGasAndFees({
            publicClient,
            account: actorAddr,
            to: CONTRACT_ADDRESS,
            abi: GAME_ABI as Abi,
            functionName: "reinvestBetsBitmapForEpoch",
            args: [targetEpoch, tileMask, amountWei, claimEpochs],
          }),
        ]);
        void _;

        let gas = MIN_GAS_REINVEST;
        let overrides: GasOverrides | undefined;
        if (lineaEst && lineaEst.gasLimit > 0n) {
          gas = getBufferedMiningGasLimit(lineaEst.gasLimit, MIN_GAS_REINVEST, 25_000n);
          if (lineaEst.baseFeePerGas !== undefined && lineaEst.priorityFeePerGas !== undefined) {
            const bufferedBaseFee = (lineaEst.baseFeePerGas * 130n + 99n) / 100n;
            // T-32: reinvest is a bet (not a user exit), so do NOT bypass normal priority cap.
            overrides = getLineaFeeOverrides(
              {
                maxFeePerGas: bufferedBaseFee + lineaEst.priorityFeePerGas,
                maxPriorityFeePerGas: lineaEst.priorityFeePerGas,
              },
              APP_CHAIN_ID,
              105n,
              100n,
              { trustQuotedPriority: true },
            );
          }
        } else {
          try {
            const estimated = await publicClient.estimateGas({
              account: actorAddr,
              to: CONTRACT_ADDRESS,
              data,
            });
            gas = getBufferedMiningGasLimit(estimated, MIN_GAS_REINVEST, 25_000n);
          } catch {
            // Keep conservative fallback gas limit after simulation succeeds
          }
        }

        if (!overrides) overrides = await getNormalFees();
        assertNormalFeeBudget(overrides, gas, APP_CHAIN_ID);
        await assertGasBalance(gas, overrides);

        let hash: `0x${string}`;
        if (agreementClients) {
          const pendingState = await reservePendingMiningTxIntent(agreementClients, {
            chainId: APP_CHAIN_ID,
            contract: CONTRACT_ADDRESS,
            actor: actorAddr,
            calldata: data,
            expectedEpoch: targetEpoch,
            tileIds: normalizedTiles,
            amountRawPerTile: amountWei,
          });
          notify("Submitting reinvest & bet transaction...", "info");
          hash = await executeReservedMiningWalletSink(
            pendingState,
            () => undefined,
            () =>
              useSilent && sendTransactionSilent
                ? sendTransactionSilent({ to: CONTRACT_ADDRESS, data, gas, nonce: pendingState.nonce }, overrides)
                : writeContractAsync!({
                    ...(overrides ?? {}),
                    address: CONTRACT_ADDRESS,
                    abi: GAME_ABI,
                    functionName: "reinvestBetsBitmapForEpoch",
                    args: [targetEpoch, tileMask, amountWei, claimEpochs],
                    chainId: APP_CHAIN_ID,
                    gas,
                    nonce: pendingState.nonce,
                  }),
          );
        } else {
          let lease: { release: () => void } | null = null;
          try {
            lease = await acquireEoaNonceLockLease({
              chainId: APP_CHAIN_ID,
              actor: actorAddr.toLowerCase(),
            });
            notify("Submitting reinvest & bet transaction...", "info");
            hash = useSilent && sendTransactionSilent
              ? await sendTransactionSilent({ to: CONTRACT_ADDRESS, data, gas }, overrides)
              : await writeContractAsync!({
                  ...(overrides ?? {}),
                  address: CONTRACT_ADDRESS,
                  abi: GAME_ABI,
                  functionName: "reinvestBetsBitmapForEpoch",
                  args: [targetEpoch, tileMask, amountWei, claimEpochs],
                  chainId: APP_CHAIN_ID,
                  gas,
                });
          } finally {
            lease?.release();
          }
        }

        if (agreementClients) {
          const receiptState = await waitForPendingMiningReceiptAgreement(
            agreementClients,
            hash,
            TX_RECEIPT_TIMEOUT_MS,
          );
          if (receiptState === "pending") {
            notify(`Reinvest transaction submitted and awaiting finality (tx: ${hash}).`, "info");
            return;
          }
          const submittedState = readPendingMiningTxState(APP_CHAIN_ID, CONTRACT_ADDRESS, actorAddr);
          if (submittedState) {
            const recovery = await recoverAndClearPendingMiningTx(agreementClients, submittedState);
            if (recovery !== "confirmed") {
              notify(`Reinvest transaction submitted and awaiting finality (tx: ${hash}).`, "info");
              return;
            }
          }
        } else {
          const receipt = await publicClient.waitForTransactionReceipt({
            hash,
            timeout: TX_RECEIPT_TIMEOUT_MS,
          });
          if (receipt.status !== "success") {
            throw new Error(`Reinvest transaction reverted on-chain (tx: ${hash})`);
          }
        }
        notify(
          `Reinvested ${claimEpochs.length} reward epoch(s) into ${normalizedTiles.length} tile(s) (tx: ${hash}).`,
          "success",
        );
        onReinvestSuccess(selectedEpochIds);
      } catch (err) {
        if (isUserRejection(err)) {
          notify("Reinvest transaction rejected in wallet.", "info");
        } else {
          log.warn("Reinvest", "reinvestBetsBitmapForEpoch failed", err);
          notify(getBetErrorMessage(err), "danger");
        }
      } finally {
        inFlightRef.current = false;
        setIsReinvesting(false);
      }
    },
    [
      actualCurrentEpoch,
      address,
      agreementClients,
      alreadyBetThisEpoch,
      embeddedWalletAddress,
      embeddedWalletReady,
      ensureAllowance,
      isAutoMining,
      isPending,
      liveStateReady,
      notify,
      onOpenWalletSettings,
      onReinvestSuccess,
      publicClient,
      readOnlyReason,
      selectedTiles,
      sendTransactionSilent,
      unclaimedWins,
      writeContractAsync,
    ],
  );

  return useMemo(
    () => ({
      isReinvesting,
      handleReinvestWithGuard,
    }),
    [isReinvesting, handleReinvestWithGuard],
  );
}

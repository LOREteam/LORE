import { encodeFunctionData, maxUint256 } from "viem";
import type { PublicClient } from "viem";
import { APP_CHAIN_ID, CONTRACT_ADDRESS, GAME_ABI, LINEA_TOKEN_ADDRESS, TOKEN_ABI } from "../constants";
import { log } from "../logger";
import {
  clearVerifiedPendingMiningApprovalState,
  executeReservedMiningApprovalWalletSink,
  readAgreedPendingMiningAllowance,
  readAgreedPendingMiningApprovalNonce,
  readPendingMiningApprovalState,
  recoverPendingMiningApproval,
  withPendingMiningApprovalLock,
  writePendingMiningApprovalState,
} from "../miningTxPath";
import { getSharedPendingMiningAgreementClients } from "../sharedAgreementClients";
import { delay, isUserRejection } from "../utils";
import type { GasOverrides, SilentSendFn } from "../../hooks/useMining.types";
import type { PendingApproveState, ReceiptState } from "../../hooks/useMining.stateTypes";
import { isNetworkError, isRetryableError, withMiningRpcTimeout } from "../../hooks/useMining.shared";
import { readWithNetworkRetry } from "./networkRetry";

const APPROVE_ALLOWANCE_POLL_MS = 1_000;
const APPROVE_ALLOWANCE_SYNC_TIMEOUT_MS = 8_000;

function computeBootstrapAllowancePollDeadline(now: number, timeoutMs: number): number | null {
  if (
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(timeoutMs) ||
    now < 0 ||
    timeoutMs <= 0 ||
    timeoutMs > Number.MAX_SAFE_INTEGER - now
  ) {
    return null;
  }
  return now + timeoutMs;
}

function normalizeBootstrapApprovalNonce(value: unknown): number | null {
  if (typeof value === "bigint") {
    if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(value);
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value;
}

export function selectBootstrapApprovalSubmissionNonce(
  trackedNonce: unknown,
  freshPendingNonce: unknown,
): number | null {
  if (trackedNonce !== undefined && trackedNonce !== null) return null;
  return normalizeBootstrapApprovalNonce(freshPendingNonce);
}

function formatLineaWeiOneDecimal(rawValue: bigint): string {
  const value = rawValue < 0n ? 0n : rawValue;
  const weiPerLinea = 10n ** 18n;
  const whole = value / weiPerLinea;
  const remainder = value % weiPerLinea;
  const roundedTenths = (remainder * 10n + weiPerLinea / 2n) / weiPerLinea;
  if (roundedTenths >= 10n) {
    return `${whole + 1n}.0`;
  }
  return `${whole}.${roundedTenths}`;
}

interface PrepareAutoMineBootstrapOptions {
  absoluteTotal: bigint;
  actorAddress: `0x${string}`;
  approveRetryMax: number;
  assertNativeGasBalance: (gas: bigint, gasOverrides?: GasOverrides) => Promise<void>;
  autoMineActive: () => boolean;
  clearPendingApprove: () => void;
  ensurePreferredWallet: () => Promise<void> | void;
  getUrgentFees: () => Promise<GasOverrides | undefined>;
  maxNetworkAttempts: number;
  maxNetworkMs: number;
  minGasApprove: bigint;
  networkInitialMs: number;
  onCannotStart: (message: string) => Promise<void> | void;
  onProgress: (message: string) => void;
  pendingApproveRef: { current: PendingApproveState | null };
  publicClient: PublicClient;
  readSilentSend: () => SilentSendFn | undefined;
  refetchAllowance: () => void;
  roundCost: bigint;
  waitReceipt: (hash: `0x${string}`, client?: PublicClient) => Promise<ReceiptState>;
  writeApprove: (args: unknown) => Promise<`0x${string}`>;
}

export async function prepareAutoMineBootstrap({
  absoluteTotal,
  actorAddress,
  approveRetryMax,
  assertNativeGasBalance,
  autoMineActive,
  clearPendingApprove,
  ensurePreferredWallet,
  getUrgentFees,
  maxNetworkAttempts,
  maxNetworkMs,
  minGasApprove,
  networkInitialMs,
  onCannotStart,
  onProgress,
  pendingApproveRef,
  publicClient,
  readSilentSend,
  refetchAllowance,
  roundCost,
  waitReceipt,
  writeApprove,
}: PrepareAutoMineBootstrapOptions) {
  const [initBalance, vaultBal, activeBetRewards, standingRewards] = await readWithNetworkRetry({
    actionLabel: "reading initial balance",
    initialMs: networkInitialMs,
    isActive: autoMineActive,
    maxAttempts: maxNetworkAttempts,
    maxMs: maxNetworkMs,
    onProgress,
    read: async (): Promise<[bigint, bigint, bigint, bigint]> => {
      const [bal, rawVault] = await Promise.all([
        withMiningRpcTimeout(publicClient.readContract({
          address: LINEA_TOKEN_ADDRESS,
          abi: TOKEN_ABI,
          functionName: "balanceOf",
          args: [actorAddress],
        }), "bootstrap.balanceOf") as Promise<bigint>,
        withMiningRpcTimeout(publicClient.readContract({
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI,
          functionName: "vaultBalance",
          args: [actorAddress],
        }), "bootstrap.vaultBalance").catch(() => 0n) as Promise<bigint>,
      ]);
      const safeVault = rawVault > 0n ? rawVault : 0n;
      // T-34: Only fetch `getTotalClaimable` when wallet + vault alone does not already cover
      // the full run, saving an RPC call in the common case while including unsettled rewards
      // whenever Auto-Miner needs them to start or avoid redundant approval.
      if (bal + safeVault >= absoluteTotal && bal + safeVault >= roundCost) {
        return [bal, safeVault, 0n, 0n];
      }
      const claimableRaw = await withMiningRpcTimeout(publicClient.readContract({
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI,
        functionName: "getTotalClaimable",
        args: [actorAddress],
      }), "bootstrap.getTotalClaimable").catch(() => null);
      if (
        Array.isArray(claimableRaw) &&
        claimableRaw.length >= 5 &&
        typeof claimableRaw[0] === "bigint" &&
        typeof claimableRaw[1] === "bigint" &&
        typeof claimableRaw[2] === "bigint" &&
        typeof claimableRaw[3] === "bigint" &&
        typeof claimableRaw[4] === "bigint"
      ) {
        return [
          bal,
          claimableRaw[0] > 0n ? claimableRaw[0] : safeVault,
          (claimableRaw[1] > 0n ? claimableRaw[1] : 0n) + (claimableRaw[2] > 0n ? claimableRaw[2] : 0n),
          (claimableRaw[3] > 0n ? claimableRaw[3] : 0n) + (claimableRaw[4] > 0n ? claimableRaw[4] : 0n),
        ];
      }
      return [bal, safeVault, 0n, 0n];
    },
    shouldRetry: isNetworkError,
  });

  // T-34: Include Vault + unsettled active-bet & standing-order rewards in 1-round start check.
  const effectiveBalance = initBalance + vaultBal + activeBetRewards + standingRewards;
  if (effectiveBalance < roundCost) {
    const have = formatLineaWeiOneDecimal(effectiveBalance);
    const need = formatLineaWeiOneDecimal(roundCost);
    await onCannotStart(`Cannot start: need ${need} LINEA per round, have ${have} LINEA`);
    return false;
  }

  // Vault + auto-settled active-bet rewards are consumed first on-chain before pulling wallet tokens.
  const autoFundedAvail = vaultBal + activeBetRewards;
  const walletShortfall = absoluteTotal > autoFundedAvail ? absoluteTotal - autoFundedAvail : 0n;
  // If wallet has 0 LINEA and user is running purely on Vault + rewards, skip upfront wallet approval.
  const requiredAllowance = initBalance > 0n ? walletShortfall : 0n;
  if (requiredAllowance === 0n) {
    return true;
  }

  const approvalAgreementClients = getSharedPendingMiningAgreementClients();

  return withPendingMiningApprovalLock({
    chainId: APP_CHAIN_ID,
    token: LINEA_TOKEN_ADDRESS,
    spender: CONTRACT_ADDRESS,
    actor: actorAddress,
  }, async () => {
  const readAllowance = async () => {
    if (!approvalAgreementClients) {
      throw new Error("Two independent RPC origins are required for approval allowance verification.");
    }
    return readAgreedPendingMiningAllowance(
      approvalAgreementClients,
      LINEA_TOKEN_ADDRESS,
      CONTRACT_ADDRESS,
      actorAddress,
    );
  };

  const pollAllowanceUntil = async (timeoutMs: number) => {
    const deadline = computeBootstrapAllowancePollDeadline(Date.now(), timeoutMs);
    if (deadline === null) return false;
    while (autoMineActive() && Date.now() < deadline) {
      try {
        if ((await readAllowance()) >= requiredAllowance) {
          clearApprovalState();
          refetchAllowance();
          return true;
        }
      } catch (error) {
        if (!isNetworkError(error)) throw error;
      }
      await delay(APPROVE_ALLOWANCE_POLL_MS);
    }
    return false;
  };

  const clearApprovalState = () => {
    const current = readPendingMiningApprovalState(
      APP_CHAIN_ID,
      LINEA_TOKEN_ADDRESS,
      CONTRACT_ADDRESS,
      actorAddress,
    );
    if (current && !clearVerifiedPendingMiningApprovalState(current)) {
      throw new Error("Approval safety state could not be cleared. Restore browser storage before retrying.");
    }
    clearPendingApprove();
  };

  let pendingApprovalState = readPendingMiningApprovalState(
    APP_CHAIN_ID,
    LINEA_TOKEN_ADDRESS,
    CONTRACT_ADDRESS,
    actorAddress,
  );
  if (pendingApprovalState) {
    pendingApproveRef.current = {
      ...(pendingApprovalState.hash ? { hash: pendingApprovalState.hash } : {}),
      ...(pendingApprovalState.approvedAmount ? { approvedAmount: pendingApprovalState.approvedAmount } : {}),
      submittedAt: pendingApprovalState.ts,
      nonce: pendingApprovalState.nonce,
    };
  } else if (pendingApproveRef.current) {
    const migrated = writePendingMiningApprovalState({
      chainId: APP_CHAIN_ID,
      token: LINEA_TOKEN_ADDRESS,
      spender: CONTRACT_ADDRESS,
      actor: actorAddress,
      nonce: pendingApproveRef.current.nonce,
      approvedAmount: pendingApproveRef.current.approvedAmount ?? maxUint256.toString(),
      ...(pendingApproveRef.current.hash ? { hash: pendingApproveRef.current.hash } : {}),
    });
    if (!migrated) {
      throw new Error("Approval pending state could not be persisted; Auto-Miner approval is blocked.");
    }
    pendingApprovalState = migrated;
  }

  if (await readAllowance() >= requiredAllowance) {
    clearApprovalState();
    refetchAllowance();
    return true;
  }

  if (pendingApprovalState) {
    if (!approvalAgreementClients) {
      throw new Error("Two independent RPC origins are required to reconcile the pending approval.");
    }
    const recovery = await recoverPendingMiningApproval(approvalAgreementClients, pendingApprovalState);
    if (recovery === "confirmed") {
      const allowanceUpdated = await pollAllowanceUntil(APPROVE_ALLOWANCE_SYNC_TIMEOUT_MS);
      if (allowanceUpdated) return true;
      throw new Error("Finalized approval is not reflected in live allowance; manual reconciliation is required.");
    }
    if (recovery === "reverted") {
      clearApprovalState();
      pendingApprovalState = null;
    } else if (recovery === "pending") {
      throw new Error("Approval transaction is still pending. Wait for finalized two-RPC confirmation.");
    } else {
      throw new Error("Pending approval identity cannot be proven; manual reconciliation is required.");
    }
  }

  if (!approvalAgreementClients) {
    throw new Error("Two independent RPC origins are required before approval submission.");
  }

  for (let attempt = 0; attempt < approveRetryMax; attempt += 1) {
    let approvalNonce: number | null = null;
    let approveHash: `0x${string}` | null = null;
    try {
      const approvalNonceRaw = await readAgreedPendingMiningApprovalNonce(
        approvalAgreementClients,
        actorAddress,
      );
      approvalNonce = selectBootstrapApprovalSubmissionNonce(undefined, approvalNonceRaw);
      if (approvalNonce === null) {
        throw new Error("Approval nonce is unavailable or unsafe. Wait for wallet nonce recovery, then retry.");
      }
      const silentSend = readSilentSend();
      const approveOverrides = await getUrgentFees();
      const writeApproveOverrides =
        approveOverrides && "maxFeePerGas" in approveOverrides
          ? {
              maxFeePerGas: approveOverrides.maxFeePerGas,
              maxPriorityFeePerGas: approveOverrides.maxPriorityFeePerGas,
            }
          : {};

      if (silentSend) {
        const data = encodeFunctionData({
          abi: TOKEN_ABI,
          functionName: "approve",
          args: [CONTRACT_ADDRESS, maxUint256],
        });
        await assertNativeGasBalance(minGasApprove, approveOverrides);
        const approvalReservation = writePendingMiningApprovalState({
          chainId: APP_CHAIN_ID,
          token: LINEA_TOKEN_ADDRESS,
          spender: CONTRACT_ADDRESS,
          actor: actorAddress,
          nonce: approvalNonce,
          approvedAmount: maxUint256.toString(),
        });
        if (!approvalReservation) {
          throw new Error("Approval intent could not be persisted and verified; Auto-Miner approval is blocked.");
        }
        pendingApproveRef.current = {
          submittedAt: approvalReservation.ts,
          nonce: approvalNonce,
          approvedAmount: maxUint256.toString(),
        };
        approveHash = await executeReservedMiningApprovalWalletSink(
          approvalReservation,
          () => undefined,
          () => silentSend(
            { to: LINEA_TOKEN_ADDRESS, data, gas: minGasApprove, nonce: approvalNonce! },
            approveOverrides,
          ),
        );
        const submitted = writePendingMiningApprovalState({ ...approvalReservation, hash: approveHash });
        if (!submitted) {
          throw new Error("Submitted approval could not be persisted; manual reconciliation is required.");
        }
        pendingApproveRef.current = {
          hash: approveHash,
          submittedAt: submitted.ts,
          nonce: approvalNonce,
          approvedAmount: maxUint256.toString(),
        };
        await waitReceipt(approveHash, publicClient);
      } else {
        await ensurePreferredWallet();
        await assertNativeGasBalance(minGasApprove, approveOverrides);
        const approvalReservation = writePendingMiningApprovalState({
          chainId: APP_CHAIN_ID,
          token: LINEA_TOKEN_ADDRESS,
          spender: CONTRACT_ADDRESS,
          actor: actorAddress,
          nonce: approvalNonce,
          approvedAmount: maxUint256.toString(),
        });
        if (!approvalReservation) {
          throw new Error("Approval intent could not be persisted and verified; Auto-Miner approval is blocked.");
        }
        pendingApproveRef.current = {
          submittedAt: approvalReservation.ts,
          nonce: approvalNonce,
          approvedAmount: maxUint256.toString(),
        };
        approveHash = await executeReservedMiningApprovalWalletSink(
          approvalReservation,
          () => undefined,
          () => writeApprove({
            address: LINEA_TOKEN_ADDRESS,
            abi: TOKEN_ABI,
            functionName: "approve",
            args: [CONTRACT_ADDRESS, maxUint256],
            chainId: APP_CHAIN_ID,
            nonce: approvalNonce,
            ...writeApproveOverrides,
          }),
        );
        const submitted = writePendingMiningApprovalState({ ...approvalReservation, hash: approveHash });
        if (!submitted) {
          throw new Error("Submitted approval could not be persisted; manual reconciliation is required.");
        }
        pendingApproveRef.current = {
          hash: approveHash,
          submittedAt: submitted.ts,
          nonce: approvalNonce,
          approvedAmount: maxUint256.toString(),
        };
        await waitReceipt(approveHash, publicClient);
      }

      if (!approveHash) {
        throw new Error("Submitted approval hash is unavailable; manual reconciliation is required.");
      }
      const submittedState = readPendingMiningApprovalState(
        APP_CHAIN_ID,
        LINEA_TOKEN_ADDRESS,
        CONTRACT_ADDRESS,
        actorAddress,
      );
      if (!submittedState?.hash || submittedState.hash !== approveHash.toLowerCase()) {
        throw new Error("Submitted approval state is unavailable; manual reconciliation is required.");
      }
      const recovery = await recoverPendingMiningApproval(approvalAgreementClients, submittedState);
      if (recovery === "confirmed") {
        const allowanceUpdated = await pollAllowanceUntil(APPROVE_ALLOWANCE_SYNC_TIMEOUT_MS);
        if (!allowanceUpdated) {
          throw new Error("Finalized approval is not reflected in live allowance; manual reconciliation is required.");
        }
        return true;
      }
      if (recovery === "reverted") {
        clearApprovalState();
        if (attempt < approveRetryMax - 1) continue;
        throw new Error("Approval transaction reverted after finality.");
      }
      if (recovery === "pending") {
        throw new Error("Approval transaction is still pending. Wait for finalized two-RPC confirmation.");
      }
      throw new Error("Submitted approval identity cannot be proven; manual reconciliation is required.");
    } catch (error) {
      const pendingAfterError = readPendingMiningApprovalState(
        APP_CHAIN_ID,
        LINEA_TOKEN_ADDRESS,
        CONTRACT_ADDRESS,
        actorAddress,
      );
      if (pendingAfterError) {
        throw error;
      }
      clearApprovalState();
      if (isUserRejection(error)) {
        throw error;
      }
      if (!isRetryableError(error) && !isNetworkError(error)) {
        throw error;
      }
      log.warn("AutoMine", `pre-submit approval retry ${attempt + 1}/${approveRetryMax}`, error);
      if (attempt < approveRetryMax - 1) {
        await delay(Math.min(2_000 * (attempt + 1), 5_000));
      } else {
        throw error;
      }
    }
  }

  throw new Error("Approval not confirmed after safe pre-submit retries");
  });
}

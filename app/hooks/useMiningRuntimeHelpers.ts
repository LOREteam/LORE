"use client";

import { useCallback, useMemo, useRef } from "react";
import type { MutableRefObject } from "react";
import type { Abi, PublicClient } from "viem";
import {
  APP_CHAIN_ID,
  CONTRACT_ADDRESS,
  CONTRACT_HAS_TOKEN_GETTER,
  GAME_ABI,
  LINEA_TOKEN_ADDRESS,
} from "../lib/constants";
import {
  assertNormalFeeBudget,
  getFallbackFeeOverrides,
  getKeeperFeeOverrides,
  getLineaFeeOverrides,
  isLineaFeePolicyError,
} from "../lib/lineaFees";
import { estimateLineaGasAndFees, recordLineaEstimateGasShadow } from "../lib/lineaEstimateGasShadow";
import { log } from "../lib/logger";
import {
  assertSufficientNativeGasBalance,
  getBufferedMiningGasLimit,
  getDynamicPlaceBatchMinGas,
} from "../lib/miningGasPolicy";
import type { GasOverrides } from "./useMining.types";
import { isEstimateGasOutOfGasError, isMissingTokenGetterError, isNetworkError, withMiningRpcTimeout } from "./useMining.shared";

type FeeEstimate = Awaited<ReturnType<PublicClient["estimateFeesPerGas"]>>;
const FEE_ESTIMATE_CACHE_TTL_MS = 3_000;
const APPROVAL_GAS_LIMIT = 65_000n;

function popcountMask(maskValue: unknown): number {
  let x = typeof maskValue === "bigint" ? Number(maskValue & 0x1ffffffn) : Number(maskValue ?? 0) & 0x1ffffff;
  let count = 0;
  while (x > 0) {
    count += x & 1;
    x >>= 1;
  }
  return count;
}

interface UseMiningRuntimeHelpersOptions {
  getActorAddress: () => string | null;
  publicClientRef: MutableRefObject<PublicClient | undefined>;
  tokenGetterWarningShownRef: MutableRefObject<boolean>;
  gasBumpBase: bigint;
  minGasPlaceBet: bigint;
  minGasPlaceBatch: bigint;
  gasCostBufferBps: bigint;
  bpsDenominator: bigint;
  recordEstimateGasShadow?: typeof recordLineaEstimateGasShadow;
}

export function useMiningRuntimeHelpers({
  getActorAddress,
  publicClientRef,
  tokenGetterWarningShownRef,
  gasBumpBase,
  minGasPlaceBet,
  minGasPlaceBatch,
  gasCostBufferBps,
  bpsDenominator,
  recordEstimateGasShadow = recordLineaEstimateGasShadow,
}: UseMiningRuntimeHelpersOptions) {
  const feeEstimateCacheRef = useRef<{
    expiresAt: number;
    promise: Promise<FeeEstimate> | null;
    value: FeeEstimate | null;
    fromLineaEstimateGas?: boolean;
  }>({
    expiresAt: 0,
    promise: null,
    value: null,
    fromLineaEstimateGas: false,
  });

  const readFeeEstimate = useCallback(async (label: string) => {
    const pc = publicClientRef.current;
    if (!pc) return null;

    const cache = feeEstimateCacheRef.current;
    const now = Date.now();
    if (cache.value && cache.expiresAt > now) {
      return { fees: cache.value, fromLineaEstimateGas: Boolean(cache.fromLineaEstimateGas) };
    }
    if (cache.promise) {
      const fees = await cache.promise;
      return { fees, fromLineaEstimateGas: false };
    }

    const pending = withMiningRpcTimeout(pc.estimateFeesPerGas(), label)
      .then((fees) => {
        feeEstimateCacheRef.current = {
          expiresAt: Date.now() + FEE_ESTIMATE_CACHE_TTL_MS,
          promise: null,
          value: fees,
          fromLineaEstimateGas: false,
        };
        return fees;
      })
      .catch((error) => {
        feeEstimateCacheRef.current.promise = null;
        throw error;
      });

    feeEstimateCacheRef.current.promise = pending;
    const fees = await pending;
    return { fees, fromLineaEstimateGas: false };
  }, [publicClientRef]);

  const getBumpedFees = useCallback(async (percent: bigint = gasBumpBase, attempt = 0) => {
    if (!publicClientRef.current) return getFallbackFeeOverrides(APP_CHAIN_ID, "normal");
    try {
      const resolved = await readFeeEstimate("estimateFeesPerGas");
      if (!resolved?.fees) return getFallbackFeeOverrides(APP_CHAIN_ID, "normal");
      const priorityBump = attempt > 0 || percent > gasBumpBase ? percent : 100n;
      return getLineaFeeOverrides(
        resolved.fees,
        APP_CHAIN_ID,
        percent,
        priorityBump,
        resolved.fromLineaEstimateGas ? { trustQuotedPriority: true } : undefined,
      );
    } catch (err) {
      log.warn("AutoMine", "fee estimation failed, letting wallet decide", err);
    }
    return getFallbackFeeOverrides(APP_CHAIN_ID, "normal");
  }, [gasBumpBase, publicClientRef, readFeeEstimate]);

  const getUrgentFees = useCallback(async () => {
    if (!publicClientRef.current) return getFallbackFeeOverrides(APP_CHAIN_ID, "keeper");
    try {
      const resolved = await readFeeEstimate("estimateUrgentFeesPerGas");
      if (!resolved?.fees) return getFallbackFeeOverrides(APP_CHAIN_ID, "keeper");
      return getKeeperFeeOverrides(resolved.fees, APP_CHAIN_ID);
    } catch (err) {
      log.warn("AutoMine", "urgent fee estimation failed, falling back", err);
    }
    return getFallbackFeeOverrides(APP_CHAIN_ID, "keeper");
  }, [publicClientRef, readFeeEstimate]);

  const getApproveFees = useCallback(async (attempt = 0) => {
    if (!publicClientRef.current) return getFallbackFeeOverrides(APP_CHAIN_ID, "normal");
    try {
      const resolved = await readFeeEstimate("estimateApproveFeesPerGas");
      if (!resolved?.fees) return getFallbackFeeOverrides(APP_CHAIN_ID, "normal");
      const maxFeeBump = 105n + BigInt(attempt) * 15n;
      const priorityBump = attempt > 0 ? 105n + BigInt(attempt) * 10n : 100n;
      const feeOverrides = getLineaFeeOverrides(resolved.fees, APP_CHAIN_ID, maxFeeBump, priorityBump);
      assertNormalFeeBudget(feeOverrides, APPROVAL_GAS_LIMIT, APP_CHAIN_ID);
      return feeOverrides;
    } catch (err) {
      if (isLineaFeePolicyError(err)) throw err;
      log.warn("Approve", "approve fee estimation failed, falling back", err);
    }
    return getFallbackFeeOverrides(APP_CHAIN_ID, "normal");
  }, [publicClientRef, readFeeEstimate]);

  const verifiedContractTokenKeyRef = useRef<string | null>(null);

  const assertContractTokenMatches = useCallback(async () => {
    const pc = publicClientRef.current;
    if (!pc) return;

    if (!CONTRACT_HAS_TOKEN_GETTER) {
      if (!tokenGetterWarningShownRef.current) {
        tokenGetterWarningShownRef.current = true;
        log.warn("AutoMine", "token preflight disabled for configured contract profile");
      }
      return;
    }

    const tokenVerificationKey = `${APP_CHAIN_ID}:${CONTRACT_ADDRESS.toLowerCase()}:${LINEA_TOKEN_ADDRESS.toLowerCase()}`;
    if (verifiedContractTokenKeyRef.current === tokenVerificationKey) {
      return;
    }

    let deployedToken: `0x${string}`;
    try {
      deployedToken = (await withMiningRpcTimeout(pc.readContract({
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI,
        functionName: "lineaToken",
      }), "contract.lineaToken()")) as `0x${string}`;
    } catch (err) {
      if (isMissingTokenGetterError(err)) {
        throw new Error(
          "Contract lineaToken() getter is required by this deployment profile but returned no data. Check NEXT_PUBLIC_CONTRACT_ADDRESS and NEXT_PUBLIC_CONTRACT_HAS_TOKEN_GETTER.",
        );
      }
      throw err;
    }

    if (deployedToken.toLowerCase() !== LINEA_TOKEN_ADDRESS.toLowerCase()) {
      throw new Error(`Contract token mismatch: expected ${LINEA_TOKEN_ADDRESS}, got ${deployedToken}`);
    }
    verifiedContractTokenKeyRef.current = tokenVerificationKey;
  }, [publicClientRef, tokenGetterWarningShownRef]);

  const getRequiredNativeCost = useCallback(
    async (gas: bigint, gasOverrides?: GasOverrides) => {
      const pc = publicClientRef.current;
      if (!pc) return 0n;

      let feePerGas: bigint | undefined;
      if (gasOverrides) {
        if ("gasPrice" in gasOverrides) feePerGas = gasOverrides.gasPrice;
        else if ("maxFeePerGas" in gasOverrides) feePerGas = gasOverrides.maxFeePerGas;
      }

      if (!feePerGas) {
        const resolved = await readFeeEstimate("estimateGasCostFeesPerGas");
        if (!resolved?.fees) return 0n;
        feePerGas = resolved.fees.maxFeePerGas ?? resolved.fees.gasPrice ?? 0n;
      }

      // `gas` is already buffered by `getBufferedMiningGasLimit`; avoid double 1.25x * 1.25x inflation.
      void gasCostBufferBps;
      void bpsDenominator;
      return gas * feePerGas;
    },
    [bpsDenominator, gasCostBufferBps, publicClientRef, readFeeEstimate],
  );

  const assertNativeGasBalance = useCallback(
    async (gas: bigint, gasOverrides?: GasOverrides, prefetchedBalance?: bigint) => {
      const pc = publicClientRef.current;
      const actorAddress = getActorAddress();
      if (!pc || !actorAddress) return;

      const [balance, requiredCost] = await Promise.all([
        prefetchedBalance !== undefined
          ? Promise.resolve(prefetchedBalance)
          : withMiningRpcTimeout(pc.getBalance({ address: actorAddress as `0x${string}` }), "getBalance"),
        getRequiredNativeCost(gas, gasOverrides),
      ]);

      assertSufficientNativeGasBalance(balance, requiredCost);
    },
    [getActorAddress, getRequiredNativeCost, publicClientRef],
  );

  const estimateGas = useCallback(
    async (functionName: string, args: readonly unknown[], bufferExtra: bigint, isPiggyback = false) => {
      const isBatchBet =
        functionName === "betPacked" ||
        functionName === "reinvestPacked" ||
        functionName === "placeBatchBetsBitmapForEpoch" ||
        functionName === "reinvestBetsBitmapForEpoch";
      const batchTileMask =
        (functionName === "betPacked" || functionName === "reinvestPacked") && typeof args[0] === "bigint"
          ? Number((args[0] >> 64n) & 0xffffffffn)
          : args[1];
      const dynamicBatchMin = isBatchBet
        ? getDynamicPlaceBatchMinGas(popcountMask(batchTileMask), isPiggyback)
        : minGasPlaceBet;
      const minGas = isBatchBet
        ? (dynamicBatchMin > minGasPlaceBatch ? dynamicBatchMin : minGasPlaceBatch)
        : minGasPlaceBet;
      const pc = publicClientRef.current;
      const actorAddress = getActorAddress();
      if (!pc || !actorAddress) return minGas;

      let lineaEstimateAttempted = false;
      if (typeof (pc as unknown as { request?: unknown }).request === "function") {
        lineaEstimateAttempted = true;
        const lineaEst = await withMiningRpcTimeout(
          estimateLineaGasAndFees({
            publicClient: pc,
            account: actorAddress as `0x${string}`,
            to: CONTRACT_ADDRESS,
            abi: GAME_ABI as Abi,
            functionName,
            args,
          }),
          `linea_estimateGas:${functionName}`,
        ).catch(() => null);
        if (lineaEst && lineaEst.gasLimit > 0n) {
          if (lineaEst.baseFeePerGas !== undefined && lineaEst.priorityFeePerGas !== undefined) {
            const bufferedBaseFee = (lineaEst.baseFeePerGas * 130n + 99n) / 100n;
            feeEstimateCacheRef.current = {
              expiresAt: Date.now() + FEE_ESTIMATE_CACHE_TTL_MS,
              promise: null,
              value: {
                maxFeePerGas: bufferedBaseFee + lineaEst.priorityFeePerGas,
                maxPriorityFeePerGas: lineaEst.priorityFeePerGas,
              } as FeeEstimate,
              fromLineaEstimateGas: true,
            };
          }
          // Trust accurate Linea node simulations with a sane 95k EVM floor instead of
          // clamping up to the conservative V10-era fallback floor.
          const simulationFloor = minGas < 95_000n ? minGas : 95_000n;
          return getBufferedMiningGasLimit(lineaEst.gasLimit, simulationFloor, bufferExtra);
        }
      }

      try {
        const est = await withMiningRpcTimeout(pc.estimateContractGas({
          account: actorAddress as `0x${string}`,
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI as Abi,
          functionName,
          args,
        }), `estimateContractGas:${functionName}`);
        // T-39: skip redundant recordEstimateGasShadow when linea_estimateGas was already attempted and failed.
        if (!lineaEstimateAttempted) {
          recordEstimateGasShadow({
            publicClient: pc,
            account: actorAddress as `0x${string}`,
            to: CONTRACT_ADDRESS,
            abi: GAME_ABI,
            functionName,
            args,
            baselineGas: est,
            tag: "wallet-mining",
          });
        }
        return getBufferedMiningGasLimit(est, minGas, bufferExtra);
      } catch (err) {
        if (isNetworkError(err) || isEstimateGasOutOfGasError(err)) return minGas;
        throw err;
      }
    },
    [getActorAddress, minGasPlaceBatch, minGasPlaceBet, publicClientRef, recordEstimateGasShadow],
  );

  const preflightVerifiedContractRef = useRef<string | null>(null);
  const ensureContractPreflight = useCallback(async () => {
    const pc = publicClientRef.current;
    if (!pc) return;
    const normalizedContract = CONTRACT_ADDRESS.toLowerCase();
    if (preflightVerifiedContractRef.current === normalizedContract) return;
    await assertContractTokenMatches();
    preflightVerifiedContractRef.current = normalizedContract;
  }, [assertContractTokenMatches, publicClientRef]);

  return useMemo(
    () => ({
      getBumpedFees,
      getUrgentFees,
      getApproveFees,
      assertNativeGasBalance,
      estimateGas,
      ensureContractPreflight,
    }),
    [
      assertNativeGasBalance,
      ensureContractPreflight,
      estimateGas,
      getApproveFees,
      getBumpedFees,
      getUrgentFees,
    ],
  );
}

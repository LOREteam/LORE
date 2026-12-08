import type { Abi, Address, Hex, PublicClient } from "viem";
import { encodeFunctionData, toHex } from "viem";
import { log } from "./logger";

const DEFAULT_SHADOW_SUCCESS_TTL_MS = 5 * 60_000;
const DEFAULT_SHADOW_TRANSIENT_FAILURE_TTL_MS = 60_000;

function isEnabled() {
  return process.env.NEXT_PUBLIC_LINEA_ESTIMATE_GAS_SHADOW === "1" || process.env.LINEA_ESTIMATE_GAS_SHADOW === "1";
}

function isDeterministicContractRevertError(error: unknown): boolean {
  const candidate = error as {
    code?: unknown;
    name?: unknown;
    message?: unknown;
    shortMessage?: unknown;
    data?: unknown;
    cause?: unknown;
  };
  const cause = candidate?.cause as { code?: unknown; message?: unknown; shortMessage?: unknown; data?: unknown } | undefined;
  const code = candidate?.code ?? cause?.code;
  const text = [
    typeof candidate?.name === "string" ? candidate.name : "",
    typeof candidate?.shortMessage === "string" ? candidate.shortMessage : "",
    typeof candidate?.message === "string" ? candidate.message : "",
    typeof cause?.shortMessage === "string" ? cause.shortMessage : "",
    typeof cause?.message === "string" ? cause.message : "",
  ].join(" ").toLowerCase();

  if (
    text.includes("method not found") ||
    text.includes("unsupported") ||
    code === -32601 ||
    text.includes("timeout") ||
    text.includes("timed out") ||
    text.includes("rate limit") ||
    text.includes("too many request") ||
    text.includes("429") ||
    text.includes("econn") ||
    text.includes("fetch failed")
  ) {
    return false;
  }

  if (code === 3) return true;
  if (
    text.includes("execution reverted") ||
    text.includes("reverted with") ||
    text.includes("contractfunctionexecutionerror") ||
    text.includes("custom error")
  ) {
    return true;
  }
  const revertData = typeof candidate?.data === "string" ? candidate.data : typeof cause?.data === "string" ? cause.data : "";
  return /^0x[0-9a-fA-F]{8,}$/.test(revertData);
}

function ratioBps(lineaEstimate: bigint, baselineEstimate: bigint) {
  if (baselineEstimate <= 0n) return null;
  return Number((lineaEstimate * 10_000n) / baselineEstimate);
}

function classifyShadowUnavailableReason(error: unknown) {
  const candidate = error as { code?: unknown; name?: unknown; message?: unknown; shortMessage?: unknown };
  const text = [
    typeof candidate?.code === "string" || typeof candidate?.code === "number" ? String(candidate.code) : "",
    typeof candidate?.name === "string" ? candidate.name : "",
    typeof candidate?.shortMessage === "string" ? candidate.shortMessage : "",
    typeof candidate?.message === "string" ? candidate.message : "",
  ].join(" ").toLowerCase();
  if (text.includes("timeout") || text.includes("timed out")) return "timeout";
  if (text.includes("unsupported") || text.includes("method not found") || text.includes("-32601")) return "method-unsupported";
  if (text.includes("rate limit") || text.includes("too many request") || text.includes("429")) return "rate-limited";
  if (text.includes("revert") || text.includes("execution reverted")) return "revert";
  if (text.includes("network") || text.includes("fetch") || text.includes("socket") || text.includes("econn")) return "network";
  return "unknown";
}

export interface LineaEstimateGasShadowOptions {
  publicClient: PublicClient;
  account: Address;
  to: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
  baselineGas: bigint;
  tag: string;
}

interface LineaEstimateGasShadowDependencies {
  enabled?: () => boolean;
  logInfo?: (tag: string, message: string, data?: unknown) => void;
  now?: () => number;
  successTtlMs?: number;
  transientFailureTtlMs?: number;
}

export function createLineaEstimateGasShadowRecorder(
  dependencies: LineaEstimateGasShadowDependencies = {},
) {
  const shadowedUntilByKey = new Map<string, number>();
  const enabled = dependencies.enabled ?? isEnabled;
  const logInfo = dependencies.logInfo ?? ((tag, message, data) => log.info(tag, message, data));
  const now = dependencies.now ?? (() => Date.now());
  const successTtlMs = dependencies.successTtlMs ?? DEFAULT_SHADOW_SUCCESS_TTL_MS;
  const transientFailureTtlMs = dependencies.transientFailureTtlMs ?? DEFAULT_SHADOW_TRANSIENT_FAILURE_TTL_MS;

  return function record(options: LineaEstimateGasShadowOptions) {
    if (!enabled()) return;
    const key = `${options.tag}:${options.functionName}`;
    const currentMs = now();
    const suppressUntil = shadowedUntilByKey.get(key);
    if (suppressUntil !== undefined && currentMs < suppressUntil) return;
    shadowedUntilByKey.set(key, currentMs + successTtlMs);

    return (async () => {
      try {
        const data = encodeFunctionData({
          abi: options.abi,
          functionName: options.functionName,
          args: options.args,
        });
        const request = options.publicClient.request as unknown as (args: {
          method: string;
          params: [{ from: Address; to: Address; data: Hex }];
        }) => Promise<bigint | Hex | number | string | { gasLimit?: bigint | Hex | number | string }>;
        const raw = await request({
          method: "linea_estimateGas",
          params: [{ from: options.account, to: options.to, data }],
        });
        const rawGasLimit =
          raw !== null && typeof raw === "object" && "gasLimit" in raw
            ? raw.gasLimit
            : raw;
        if (
          typeof rawGasLimit !== "bigint" &&
          typeof rawGasLimit !== "number" &&
          typeof rawGasLimit !== "string"
        ) {
          throw new Error("linea_estimateGas returned malformed gasLimit");
        }
        const lineaGas = typeof rawGasLimit === "bigint" ? rawGasLimit : BigInt(rawGasLimit);
        logInfo("GasShadow", "linea_estimateGas shadow", {
          tag: options.tag,
          functionName: options.functionName,
          baselineGas: options.baselineGas,
          lineaGas,
          ratioBps: ratioBps(lineaGas, options.baselineGas),
        });
      } catch (error) {
        const reason = classifyShadowUnavailableReason(error);
        if (reason === "timeout" || reason === "rate-limited" || reason === "network") {
          shadowedUntilByKey.set(key, now() + transientFailureTtlMs);
        }
        logInfo("GasShadow", "linea_estimateGas shadow unavailable", {
          tag: options.tag,
          functionName: options.functionName,
          reason,
        });
      }
    })();
  };
}

export interface LineaGasAndFeeEstimate {
  gasLimit: bigint;
  baseFeePerGas?: bigint;
  priorityFeePerGas?: bigint;
}

function parseOptionalBigIntHexOrDec(value: unknown): bigint | undefined {
  if (typeof value === "bigint") return value >= 0n ? value : undefined;
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : undefined;
  if (typeof value === "string" && value.trim().length > 0) {
    try {
      const parsed = BigInt(value.trim());
      return parsed >= 0n ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Primary Linea RPC gas & fee estimator (`linea_estimateGas`) with safe null fallback
 * when the RPC node does not implement `linea_estimateGas` or returns malformed data.
 */
export async function estimateLineaGasAndFees(options: {
  publicClient: PublicClient;
  account: Address;
  to: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
  value?: bigint;
}): Promise<LineaGasAndFeeEstimate | null> {
  const reqFn = (options.publicClient as unknown as { request?: unknown }).request;
  if (typeof reqFn !== "function") return null;
  try {
    const data = encodeFunctionData({
      abi: options.abi,
      functionName: options.functionName,
      args: options.args,
    });
    const callParams: { from: Address; to: Address; data: Hex; value?: Hex } = {
      from: options.account,
      to: options.to,
      data,
      ...(options.value !== undefined && options.value > 0n ? { value: toHex(options.value) } : {}),
    };
    const raw = await (reqFn as (args: {
      method: string;
      params: [{ from: Address; to: Address; data: Hex; value?: Hex }];
    }) => Promise<unknown>)({
      method: "linea_estimateGas",
      params: [callParams],
    });
    if (raw !== null && typeof raw === "object") {
      const obj = raw as Record<string, unknown>;
      const gasLimit = parseOptionalBigIntHexOrDec(obj.gasLimit);
      if (!gasLimit || gasLimit <= 0n) return null;
      return {
        gasLimit,
        baseFeePerGas: parseOptionalBigIntHexOrDec(obj.baseFeePerGas),
        priorityFeePerGas: parseOptionalBigIntHexOrDec(obj.priorityFeePerGas),
      };
    }
    const gasLimit = parseOptionalBigIntHexOrDec(raw);
    if (!gasLimit || gasLimit <= 0n) return null;
    return { gasLimit };
  } catch (error) {
    if (isDeterministicContractRevertError(error)) {
      throw error;
    }
    return null;
  }
}

export const recordLineaEstimateGasShadow = createLineaEstimateGasShadowRecorder();

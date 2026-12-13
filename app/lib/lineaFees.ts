import { parseEther, parseGwei } from "viem";

type FeeEstimate = {
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  gasPrice?: bigint;
};

export type FeeOverrides = {
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  gasPrice?: bigint;
};

export function hasCompleteFeeOverrides(overrides: FeeOverrides | undefined) {
  if (!overrides) return false;
  return overrides.gasPrice !== undefined || (
    overrides.maxFeePerGas !== undefined && overrides.maxPriorityFeePerGas !== undefined
  );
}

export function mergeFeeOverrides(
  base: FeeOverrides | undefined,
  overrides: FeeOverrides | undefined,
): FeeOverrides | undefined {
  if (!overrides) return base;
  if (hasCompleteFeeOverrides(overrides)) return { ...overrides };
  return { ...base, ...overrides };
}

export type KeeperFeeBudgetKind = "approval" | "keeper";

export type KeeperDailyBudgetPolicy = {
  maxSignatures: number;
  maxReservedCostWei: bigint;
};

export type LineaTransactionFeePolicyCaps = {
  maxApprovalCostPerTransactionWei: bigint;
  maxKeeperCostPerTransactionWei: bigint;
  maxNormalCostPerTransactionWei: bigint;
};

type FeeFieldPolicy = {
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  maxGasPrice: bigint;
};

type KeeperFeePolicy = FeeFieldPolicy & {
  maxApprovalCostWei: bigint;
  maxKeeperCostWei: bigint;
  maxDailyReservedCostWei: bigint;
};

type NormalFeePolicy = FeeFieldPolicy & {
  maxCostWei: bigint;
};

const ONE_HUNDRED = 100n;
const MIN_PRIORITY_FEE_WEI = 1n;
export const MAX_EIP7825_TX_GAS = 16_000_000n;

/** Ceiling division for bigint: rounds up so fee bumps never under-pay. */
function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}
const LINEA_MAINNET_PRIORITY_FLOOR = parseGwei("0.01");
const LINEA_SEPOLIA_PRIORITY_FLOOR = parseGwei("0.01");
const LINEA_QUOTED_PRIORITY_FLOOR = parseGwei("0.001");
// Linea folds L1 DA (blob) costs into priorityFeePerGas while baseFee stays ~7 wei.
// 1.0 gwei priority cap accommodates real L1 blob spikes while maxCostWei keeps total ETH bounded.
const LINEA_MAINNET_PRIORITY_CAP = parseGwei("1");
const LINEA_SEPOLIA_PRIORITY_CAP = parseGwei("1");
const LINEA_MAINNET_KEEPER_PRIORITY_FLOOR = parseGwei("0.001");
const LINEA_MAINNET_CHAIN_ID = 59144;
const LINEA_SEPOLIA_CHAIN_ID = 59141;
// Sepolia keeper must stay operable even with a very small faucet balance.
// Public fee estimators often return tiny values here, so a high hard floor
// can block epoch resolution entirely despite the network accepting the tx.
const LINEA_SEPOLIA_KEEPER_PRIORITY_FLOOR = parseGwei("0.001");
const LINEA_MAINNET_KEEPER_GAS_PRICE_FLOOR = parseGwei("0.25");
const LINEA_SEPOLIA_KEEPER_GAS_PRICE_FLOOR = parseGwei("0.001");
// 1-minute rounds = 1,440 epochs/day; default 1,500 signatures covers 24/7 fallback + occasional bumps,
// while operators may tighten downward via KEEPER_DAILY_MAX_SIGNATURES.
export const DEFAULT_KEEPER_DAILY_MAX_SIGNATURES = 1500;
// These are absolute safety ceilings, not target fees. Single-tx maxKeeperCostWei remains
// strictly separated from the cumulative daily ETH circuit breaker (maxDailyReservedCostWei).
const LINEA_MAINNET_KEEPER_FEE_POLICY: KeeperFeePolicy = {
  maxFeePerGas: parseGwei("2"),
  maxPriorityFeePerGas: parseGwei("1"),
  maxGasPrice: parseGwei("2"),
  maxApprovalCostWei: parseEther("0.0001"),
  maxKeeperCostWei: parseEther("0.001"),
  maxDailyReservedCostWei: parseEther("0.02"),
};
const LINEA_SEPOLIA_KEEPER_FEE_POLICY: KeeperFeePolicy = {
  maxFeePerGas: parseGwei("4"),
  maxPriorityFeePerGas: parseGwei("1"),
  maxGasPrice: parseGwei("4"),
  maxApprovalCostWei: parseEther("0.0002"),
  maxKeeperCostWei: parseEther("0.002"),
  maxDailyReservedCostWei: parseEther("0.04"),
};
const LINEA_MAINNET_NORMAL_FEE_POLICY: NormalFeePolicy = {
  maxFeePerGas: parseGwei("2"),
  maxPriorityFeePerGas: LINEA_MAINNET_PRIORITY_CAP,
  maxGasPrice: parseGwei("2"),
  maxCostWei: parseEther("0.002"),
};
const LINEA_SEPOLIA_NORMAL_FEE_POLICY: NormalFeePolicy = {
  maxFeePerGas: parseGwei("4"),
  maxPriorityFeePerGas: LINEA_SEPOLIA_PRIORITY_CAP,
  maxGasPrice: parseGwei("4"),
  maxCostWei: parseEther("0.004"),
};
// Generous safety ceilings for user fund-exit actions (withdraw, claim, cancel, settle)
// so players can ALWAYS exit funds during Linea L1-DA fee spikes without hitting bet caps.
const LINEA_MAINNET_USER_EXIT_FEE_POLICY: NormalFeePolicy = {
  maxFeePerGas: parseGwei("25"),
  maxPriorityFeePerGas: parseGwei("5"),
  maxGasPrice: parseGwei("25"),
  maxCostWei: parseEther("0.05"),
};
const LINEA_SEPOLIA_USER_EXIT_FEE_POLICY: NormalFeePolicy = {
  maxFeePerGas: parseGwei("50"),
  maxPriorityFeePerGas: parseGwei("10"),
  maxGasPrice: parseGwei("50"),
  maxCostWei: parseEther("0.1"),
};

export const USER_EXIT_CONTRACT_FUNCTIONS = new Set([
  "withdraw",
  "claim",
  "claimAll",
  "claimAndWithdraw",
  "claimSeasonReward",
  "cancelStandingOrder",
  "settleStandingOrder",
]);

export function isUserExitContractFunction(functionName?: string | null): boolean {
  return typeof functionName === "string" && USER_EXIT_CONTRACT_FUNCTIONS.has(functionName);
}

function feePolicyError(message: string) {
  const error = new Error(message);
  error.name = "LineaFeePolicyError";
  return error;
}

export function isLineaFeePolicyError(error: unknown): error is Error {
  return error instanceof Error && error.name === "LineaFeePolicyError";
}

function supportsEip1559Fallback(chainId?: number) {
  return chainId === LINEA_MAINNET_CHAIN_ID || chainId === LINEA_SEPOLIA_CHAIN_ID;
}

function getPriorityCap(chainId?: number) {
  if (chainId === LINEA_MAINNET_CHAIN_ID) return LINEA_MAINNET_PRIORITY_CAP;
  if (chainId === LINEA_SEPOLIA_CHAIN_ID) return LINEA_SEPOLIA_PRIORITY_CAP;
  return undefined;
}
function getPriorityFloor(chainId?: number) {
  if (chainId === LINEA_MAINNET_CHAIN_ID) return LINEA_MAINNET_PRIORITY_FLOOR;
  if (chainId === LINEA_SEPOLIA_CHAIN_ID) return LINEA_SEPOLIA_PRIORITY_FLOOR;
  return MIN_PRIORITY_FEE_WEI;
}

function getKeeperPriorityFloor(chainId?: number) {
  if (chainId === LINEA_MAINNET_CHAIN_ID) return LINEA_MAINNET_KEEPER_PRIORITY_FLOOR;
  if (chainId === LINEA_SEPOLIA_CHAIN_ID) return LINEA_SEPOLIA_KEEPER_PRIORITY_FLOOR;
  return MIN_PRIORITY_FEE_WEI;
}

function getKeeperGasPriceFloor(chainId?: number) {
  if (chainId === LINEA_MAINNET_CHAIN_ID) return LINEA_MAINNET_KEEPER_GAS_PRICE_FLOOR;
  if (chainId === LINEA_SEPOLIA_CHAIN_ID) return LINEA_SEPOLIA_KEEPER_GAS_PRICE_FLOOR;
  return MIN_PRIORITY_FEE_WEI;
}

function getKeeperFeePolicy(chainId?: number): KeeperFeePolicy {
  if (chainId === LINEA_MAINNET_CHAIN_ID) return LINEA_MAINNET_KEEPER_FEE_POLICY;
  if (chainId === LINEA_SEPOLIA_CHAIN_ID) return LINEA_SEPOLIA_KEEPER_FEE_POLICY;
  throw feePolicyError(`linea_fee_policy_unsupported_chain chainId=${String(chainId ?? "missing")}`);
}

function parseTightenedPositiveInteger(
  field: string,
  raw: string | undefined,
  maximum: number,
) {
  if (raw === undefined) return maximum;
  if (!/^[1-9]\d*$/.test(raw)) {
    throw feePolicyError(
      `linea_fee_policy_invalid_daily_limit field=${field} expected=positive canonical integer`,
    );
  }
  const value = BigInt(raw);
  if (value > BigInt(maximum)) {
    throw feePolicyError(
      `linea_fee_policy_daily_limit_cannot_exceed_default field=${field}; limit cannot exceed repository default`,
    );
  }
  return Number(value);
}

function parseTightenedPositiveBigInt(
  field: string,
  raw: string | undefined,
  maximum: bigint,
) {
  if (raw === undefined) return maximum;
  if (!/^[1-9]\d*$/.test(raw)) {
    throw feePolicyError(
      `linea_fee_policy_invalid_daily_limit field=${field} expected=positive canonical integer`,
    );
  }
  const value = BigInt(raw);
  if (value > maximum) {
    throw feePolicyError(
      `linea_fee_policy_daily_limit_cannot_exceed_default field=${field}; limit cannot exceed repository default`,
    );
  }
  return value;
}

export function getKeeperDailyBudgetPolicy(
  chainId: number | undefined,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): KeeperDailyBudgetPolicy {
  const perTransactionPolicy = getKeeperFeePolicy(chainId);
  return {
    maxSignatures: parseTightenedPositiveInteger(
      "KEEPER_DAILY_MAX_SIGNATURES",
      environment.KEEPER_DAILY_MAX_SIGNATURES,
      DEFAULT_KEEPER_DAILY_MAX_SIGNATURES,
    ),
    maxReservedCostWei: parseTightenedPositiveBigInt(
      "KEEPER_DAILY_MAX_RESERVED_COST_WEI",
      environment.KEEPER_DAILY_MAX_RESERVED_COST_WEI,
      perTransactionPolicy.maxDailyReservedCostWei,
    ),
  };
}

function getNormalFeePolicy(chainId?: number): NormalFeePolicy {
  if (chainId === LINEA_MAINNET_CHAIN_ID) return LINEA_MAINNET_NORMAL_FEE_POLICY;
  if (chainId === LINEA_SEPOLIA_CHAIN_ID) return LINEA_SEPOLIA_NORMAL_FEE_POLICY;
  throw feePolicyError(`linea_fee_policy_unsupported_chain chainId=${String(chainId ?? "missing")}`);
}

function getUserExitFeePolicy(chainId?: number): NormalFeePolicy {
  if (chainId === LINEA_MAINNET_CHAIN_ID) return LINEA_MAINNET_USER_EXIT_FEE_POLICY;
  if (chainId === LINEA_SEPOLIA_CHAIN_ID) return LINEA_SEPOLIA_USER_EXIT_FEE_POLICY;
  throw feePolicyError(`linea_fee_policy_unsupported_chain chainId=${String(chainId ?? "missing")}`);
}

export function getLineaTransactionFeePolicyCaps(
  chainId?: number,
): LineaTransactionFeePolicyCaps {
  const keeperPolicy = getKeeperFeePolicy(chainId);
  const normalPolicy = getNormalFeePolicy(chainId);
  return {
    maxApprovalCostPerTransactionWei: keeperPolicy.maxApprovalCostWei,
    maxKeeperCostPerTransactionWei: keeperPolicy.maxKeeperCostWei,
    maxNormalCostPerTransactionWei: normalPolicy.maxCostWei,
  };
}

function assertFeeFieldsWithinPolicy(
  feeOverrides: FeeOverrides | undefined,
  chainId: number | undefined,
  policy: FeeFieldPolicy,
): asserts feeOverrides is FeeOverrides {
  if (!feeOverrides) {
    throw feePolicyError("linea_fee_policy_missing_overrides");
  }

  const hasLegacyFee = feeOverrides.gasPrice !== undefined;
  const hasEip1559Fee =
    feeOverrides.maxFeePerGas !== undefined || feeOverrides.maxPriorityFeePerGas !== undefined;
  if (hasLegacyFee && hasEip1559Fee) {
    throw feePolicyError("linea_fee_policy_mixed_fee_fields");
  }

  if (feeOverrides.gasPrice !== undefined) {
    if (feeOverrides.gasPrice <= 0n || feeOverrides.gasPrice > policy.maxGasPrice) {
      throw feePolicyError(`linea_fee_field_cap_exceeded field=gasPrice chainId=${String(chainId)}`);
    }
    return;
  }

  const maxFeePerGas = feeOverrides.maxFeePerGas;
  const maxPriorityFeePerGas = feeOverrides.maxPriorityFeePerGas;
  if (maxFeePerGas === undefined || maxPriorityFeePerGas === undefined) {
    throw feePolicyError("linea_fee_policy_incomplete_eip1559_fields");
  }
  if (maxFeePerGas <= 0n || maxFeePerGas > policy.maxFeePerGas) {
    throw feePolicyError(`linea_fee_field_cap_exceeded field=maxFeePerGas chainId=${String(chainId)}`);
  }
  if (
    maxPriorityFeePerGas <= 0n ||
    maxPriorityFeePerGas > policy.maxPriorityFeePerGas
  ) {
    throw feePolicyError(`linea_fee_field_cap_exceeded field=maxPriorityFeePerGas chainId=${String(chainId)}`);
  }
  if (maxPriorityFeePerGas > maxFeePerGas) {
    throw feePolicyError("linea_fee_policy_priority_exceeds_max_fee");
  }
}

function assertKeeperFeeFieldsWithinPolicy(
  feeOverrides: FeeOverrides | undefined,
  chainId?: number,
): asserts feeOverrides is FeeOverrides {
  assertFeeFieldsWithinPolicy(feeOverrides, chainId, getKeeperFeePolicy(chainId));
}

export type NormalFeeBudgetOptions = {
  mode?: "bet" | "exit";
  functionName?: string | null;
};

export function assertUserExitFeeBudget(
  feeOverrides: FeeOverrides | undefined,
  gasLimit: bigint | undefined,
  chainId?: number,
): bigint {
  return assertNormalFeeBudget(feeOverrides, gasLimit, chainId, { mode: "exit" });
}

export function assertNormalFeeBudget(
  feeOverrides: FeeOverrides | undefined,
  gasLimit: bigint | undefined,
  chainId?: number,
  options?: NormalFeeBudgetOptions,
): bigint {
  const isExit = options?.mode === "exit" || isUserExitContractFunction(options?.functionName);
  const policy = isExit ? getUserExitFeePolicy(chainId) : getNormalFeePolicy(chainId);
  assertFeeFieldsWithinPolicy(feeOverrides, chainId, policy);
  if (gasLimit === undefined) {
    throw feePolicyError("linea_fee_policy_missing_gas_limit");
  }
  if (gasLimit <= 0n) {
    throw feePolicyError("linea_fee_policy_invalid_gas_limit");
  }
  if (gasLimit > MAX_EIP7825_TX_GAS) {
    throw feePolicyError("linea_fee_policy_eip7825_gas_limit_exceeded");
  }

  const feePerGas = feeOverrides.gasPrice ?? feeOverrides.maxFeePerGas;
  if (feePerGas === undefined) {
    throw feePolicyError("linea_fee_policy_missing_effective_fee");
  }
  const maximumCostWei = gasLimit * feePerGas;
  if (maximumCostWei > policy.maxCostWei) {
    throw feePolicyError(`linea_fee_total_cap_exceeded kind=${isExit ? "exit" : "normal"} chainId=${String(chainId)}`);
  }
  return maximumCostWei;
}

export function assertKeeperFeeBudget(
  feeOverrides: FeeOverrides | undefined,
  gasLimit: bigint,
  chainId: number | undefined,
  kind: KeeperFeeBudgetKind,
): bigint {
  assertKeeperFeeFieldsWithinPolicy(feeOverrides, chainId);
  if (gasLimit <= 0n) {
    throw feePolicyError("linea_fee_policy_invalid_gas_limit");
  }
  if (gasLimit > MAX_EIP7825_TX_GAS) {
    throw feePolicyError("linea_fee_policy_eip7825_gas_limit_exceeded");
  }

  const policy = getKeeperFeePolicy(chainId);
  const feePerGas = feeOverrides.gasPrice ?? feeOverrides.maxFeePerGas;
  if (feePerGas === undefined) {
    throw feePolicyError("linea_fee_policy_missing_effective_fee");
  }
  const maximumCostWei = gasLimit * feePerGas;
  const maximumBudgetWei =
    kind === "approval" ? policy.maxApprovalCostWei : policy.maxKeeperCostWei;
  if (maximumCostWei > maximumBudgetWei) {
    throw feePolicyError(`linea_fee_total_cap_exceeded kind=${kind} chainId=${String(chainId)}`);
  }
  return maximumCostWei;
}

export function getFallbackFeeOverrides(
  chainId?: number,
  mode: "normal" | "keeper" = "normal",
): FeeOverrides {
  if (mode === "keeper") {
    const floor = getKeeperGasPriceFloor(chainId);
    const priority = getKeeperPriorityFloor(chainId);
    if (supportsEip1559Fallback(chainId)) {
      return {
        maxFeePerGas: floor,
        maxPriorityFeePerGas: priority,
      };
    }
    return {
      gasPrice: floor,
    };
  }

  const priority = getPriorityFloor(chainId);
  const maxFee =
    chainId === LINEA_MAINNET_CHAIN_ID
      ? parseGwei("0.25")
      : chainId === LINEA_SEPOLIA_CHAIN_ID
        ? parseGwei("0.5")
        : priority;
  if (supportsEip1559Fallback(chainId)) {
    return {
      maxFeePerGas: maxFee,
      maxPriorityFeePerGas: priority,
    };
  }
  return {
    gasPrice: maxFee,
  };
}

export function getLineaFeeOverrides(
  fees: FeeEstimate | null | undefined,
  chainId?: number,
  baseBumpPercent = 102n,
  priorityBumpPercent = 100n,
  options?: { preserveQuotedPriority?: boolean; trustQuotedPriority?: boolean },
): FeeOverrides | undefined {
  if (!fees) return undefined;

  const priorityCap = options?.preserveQuotedPriority ? undefined : getPriorityCap(chainId);
  const priorityFloor = options?.trustQuotedPriority && (fees.maxPriorityFeePerGas ?? 0n) > 0n
    ? LINEA_QUOTED_PRIORITY_FLOOR
    : getPriorityFloor(chainId);
  if (fees.maxFeePerGas !== undefined) {
    const rawPriority = fees.maxPriorityFeePerGas ?? 0n;
    let priority = rawPriority > 0n
      ? ceilDiv(rawPriority * priorityBumpPercent, ONE_HUNDRED)
      : priorityFloor;

    if (priority < priorityFloor) {
      priority = priorityFloor;
    }
    if (priorityCap !== undefined && priority > priorityCap) {
      priority = priorityCap;
    }

    const baseComponent = fees.maxFeePerGas > rawPriority ? fees.maxFeePerGas - rawPriority : 0n;
    const effectiveRawMaxFee =
      priorityCap !== undefined && rawPriority > priority
        ? baseComponent + priority
        : fees.maxFeePerGas;

    let maxFee = ceilDiv(effectiveRawMaxFee * baseBumpPercent, ONE_HUNDRED);
    if (maxFee < MIN_PRIORITY_FEE_WEI) {
      maxFee = MIN_PRIORITY_FEE_WEI;
    }
    if (priority > maxFee) {
      priority = maxFee;
    }
    return {
      maxFeePerGas: maxFee,
      maxPriorityFeePerGas: priority,
    };
  }

  if (fees.gasPrice !== undefined) {
    return {
      gasPrice: ceilDiv(fees.gasPrice * baseBumpPercent, ONE_HUNDRED),
    };
  }

  return undefined;
}
export function getKeeperFeeOverrides(
  fees: FeeEstimate | null | undefined,
  chainId?: number,
  maxFeeBumpPercent = 130n,
  priorityBumpPercent = 125n,
): FeeOverrides | undefined {
  if (!fees) return undefined;
  if (maxFeeBumpPercent <= 0n || priorityBumpPercent <= 0n) {
    throw feePolicyError("linea_fee_policy_invalid_bump");
  }

  const keeperPolicy = getKeeperFeePolicy(chainId);
  const priorityFloor = getKeeperPriorityFloor(chainId);
  if (fees.maxFeePerGas !== undefined) {
    const rawPriority = fees.maxPriorityFeePerGas ?? 0n;
    // Reject adversarial RPC priority quotes above the chain ceiling,
    // but clamp legitimate quotes whose bump alone would slightly cross the ceiling.
    if (rawPriority > keeperPolicy.maxPriorityFeePerGas) {
      throw feePolicyError(`linea_fee_field_cap_exceeded field=maxPriorityFeePerGas chainId=${String(chainId)}`);
    }
    let priority = rawPriority > 0n
      ? ceilDiv(rawPriority * priorityBumpPercent, ONE_HUNDRED)
      : priorityFloor;

    if (priority < priorityFloor) {
      priority = priorityFloor;
    }
    if (priority > keeperPolicy.maxPriorityFeePerGas) {
      priority = keeperPolicy.maxPriorityFeePerGas;
    }

    let maxFee = ceilDiv(fees.maxFeePerGas * maxFeeBumpPercent, ONE_HUNDRED);
    // Clamp bump overshoot when raw maxFeePerGas was within policy.
    if (fees.maxFeePerGas <= keeperPolicy.maxFeePerGas && maxFee > keeperPolicy.maxFeePerGas) {
      maxFee = keeperPolicy.maxFeePerGas;
    }
    if (maxFee < priority) {
      maxFee = priority;
    }

    const feeOverrides = {
      maxFeePerGas: maxFee,
      maxPriorityFeePerGas: priority,
    };
    assertKeeperFeeFieldsWithinPolicy(feeOverrides, chainId);
    return feeOverrides;
  }

  if (fees.gasPrice !== undefined) {
    let gasPrice = ceilDiv(fees.gasPrice * maxFeeBumpPercent, ONE_HUNDRED);
    const floor = getKeeperGasPriceFloor(chainId);
    if (gasPrice < floor) {
      gasPrice = floor;
    }
    if (fees.gasPrice <= keeperPolicy.maxGasPrice && gasPrice > keeperPolicy.maxGasPrice) {
      gasPrice = keeperPolicy.maxGasPrice;
    }
    const feeOverrides = { gasPrice };
    assertKeeperFeeFieldsWithinPolicy(feeOverrides, chainId);
    return feeOverrides;
  }

  return undefined;
}

export function getKeeperFeeFieldCaps(chainId?: number): {
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  maxGasPrice: bigint;
} {
  const policy = getKeeperFeePolicy(chainId);
  return {
    maxFeePerGas: policy.maxFeePerGas,
    maxPriorityFeePerGas: policy.maxPriorityFeePerGas,
    maxGasPrice: policy.maxGasPrice,
  };
}

/**
 * Formats an adaptive L1/L2 gas & fee telemetry summary from a confirmed receipt
 * or `linea_estimateGas` sample for operator observability (T-58).
 */
export function summarizeLineaGasTelemetry(sample: {
  gasUsed?: bigint;
  effectiveGasPrice?: bigint;
  estimatedGas?: bigint;
  baseFeePerGas?: bigint;
  priorityFeePerGas?: bigint;
}): {
  totalCostWei: bigint | null;
  gasUsed: string | null;
  effectiveGasPriceWei: string | null;
  baseFeeWei: string | null;
  priorityFeeWei: string | null;
} {
  const totalCostWei =
    sample.gasUsed !== undefined && sample.effectiveGasPrice !== undefined
      ? sample.gasUsed * sample.effectiveGasPrice
      : null;
  return {
    totalCostWei,
    gasUsed: sample.gasUsed !== undefined ? sample.gasUsed.toString() : null,
    effectiveGasPriceWei:
      sample.effectiveGasPrice !== undefined ? sample.effectiveGasPrice.toString() : null,
    baseFeeWei: sample.baseFeePerGas !== undefined ? sample.baseFeePerGas.toString() : null,
    priorityFeeWei:
      sample.priorityFeePerGas !== undefined ? sample.priorityFeePerGas.toString() : null,
  };
}

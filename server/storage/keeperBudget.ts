import { getMetaValue, runInTransaction, setMetaValue } from "./core";

const KEEPER_DAILY_BUDGET_META_PREFIX = "keeper:daily-budget:v1";
const UTC_DAY_MS = 86_400_000;

type KeeperDailyBudgetReservation = {
  epoch: string;
  signingIntentHash: string;
  reservedMaxCostWei: string;
  reservedAt: number;
};

type KeeperDailyBudgetState = {
  version: 1;
  chainId: number;
  contractAddress: string;
  utcDay: number;
  reservedSignatureCount: number;
  reservedMaxCostWei: string;
  reservations: Record<string, KeeperDailyBudgetReservation>;
};

export type KeeperDailyBudgetReservationInput = {
  chainId: number;
  contractAddress: string;
  signerAddress: string;
  nonce: number;
  bumpCount?: number;
  epoch: bigint;
  signingIntentHash: string;
  reservedMaxCostWei: bigint;
  nowMs?: number;
  policy: {
    maxSignatures: number;
    maxReservedCostWei: bigint;
  };
};

export type KeeperDailyBudgetReservationResult = {
  status: "reserved" | "already_reserved";
  utcDay: number;
  reservedSignatureCount: number;
  reservedMaxCostWei: bigint;
};

function keeperDailyBudgetError(message: string) {
  const error = new Error(`keeper daily budget ${message}`);
  error.name = "KeeperDailyBudgetError";
  return error;
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeKeeperBudgetAddress(value: string, label: string) {
  const normalized = value.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(normalized)) {
    throw keeperDailyBudgetError(`input invalid field=${label}`);
  }
  return normalized;
}

function parseCanonicalStoredBigInt(
  value: unknown,
  options: { positive: boolean },
) {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)$/.test(value)) return null;
  const parsed = BigInt(value);
  if (options.positive && parsed <= 0n) return null;
  return parsed;
}

function parseKeeperDailyBudgetState(
  raw: string,
  expected: { chainId: number; contractAddress: string; utcDay: number },
): KeeperDailyBudgetState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw keeperDailyBudgetError("state invalid; manual reconciliation required");
  }
  if (!isJsonRecord(parsed) || !isJsonRecord(parsed.reservations)) {
    throw keeperDailyBudgetError("state invalid; manual reconciliation required");
  }
  if (
    parsed.version !== 1 ||
    parsed.chainId !== expected.chainId ||
    parsed.contractAddress !== expected.contractAddress ||
    parsed.utcDay !== expected.utcDay ||
    !Number.isSafeInteger(parsed.reservedSignatureCount) ||
    Number(parsed.reservedSignatureCount) < 0
  ) {
    throw keeperDailyBudgetError("state invalid; manual reconciliation required");
  }

  const storedTotal = parseCanonicalStoredBigInt(parsed.reservedMaxCostWei, {
    positive: false,
  });
  if (storedTotal === null) {
    throw keeperDailyBudgetError("state invalid; manual reconciliation required");
  }

  const reservations: Record<string, KeeperDailyBudgetReservation> = {};
  let computedTotal = 0n;
  for (const [reservationKey, rawReservation] of Object.entries(parsed.reservations)) {
    const keyMatch = /^(0x[0-9a-f]{40}):(0|[1-9]\d*)(?::b([1-9]\d*))?$/.exec(reservationKey);
    if (!keyMatch || !isJsonRecord(rawReservation)) {
      throw keeperDailyBudgetError("state invalid; manual reconciliation required");
    }
    const nonce = Number(keyMatch[2]);
    const bumpCount = keyMatch[3] === undefined ? 0 : Number(keyMatch[3]);
    const cost = parseCanonicalStoredBigInt(rawReservation.reservedMaxCostWei, {
      positive: bumpCount === 0,
    });
    if (
      !Number.isSafeInteger(nonce) ||
      nonce < 0 ||
      !Number.isSafeInteger(bumpCount) ||
      bumpCount < 0 ||
      typeof rawReservation.epoch !== "string" ||
      !/^(?:0|[1-9]\d*)$/.test(rawReservation.epoch) ||
      typeof rawReservation.signingIntentHash !== "string" ||
      !/^0x[0-9a-f]{64}$/.test(rawReservation.signingIntentHash) ||
      cost === null ||
      !Number.isSafeInteger(rawReservation.reservedAt) ||
      Number(rawReservation.reservedAt) < 0 ||
      Math.floor(Number(rawReservation.reservedAt) / UTC_DAY_MS) !== expected.utcDay
    ) {
      throw keeperDailyBudgetError("state invalid; manual reconciliation required");
    }
    reservations[reservationKey] = {
      epoch: rawReservation.epoch,
      signingIntentHash: rawReservation.signingIntentHash,
      reservedMaxCostWei: cost.toString(),
      reservedAt: Number(rawReservation.reservedAt),
    };
    computedTotal += cost;
  }

  const reservationCount = Object.keys(reservations).length;
  if (
    reservationCount !== Number(parsed.reservedSignatureCount) ||
    computedTotal !== storedTotal
  ) {
    throw keeperDailyBudgetError("state invalid; manual reconciliation required");
  }

  return {
    version: 1,
    chainId: expected.chainId,
    contractAddress: expected.contractAddress,
    utcDay: expected.utcDay,
    reservedSignatureCount: reservationCount,
    reservedMaxCostWei: storedTotal.toString(),
    reservations,
  };
}

/**
 * Atomically reserves one keeper signing intent in the current contract scope.
 * Reservations are never released within their UTC window: a signed,
 * broadcast-unknown, reverted, or confirmed transaction all consumed keeper
 * authority and retain their maximum possible cost conservatively.
 */
export function reserveKeeperDailyBudget(
  input: KeeperDailyBudgetReservationInput,
): KeeperDailyBudgetReservationResult {
  const contractAddress = normalizeKeeperBudgetAddress(
    input.contractAddress,
    "contractAddress",
  );
  const signerAddress = normalizeKeeperBudgetAddress(
    input.signerAddress,
    "signerAddress",
  );
  const nowMs = input.nowMs ?? Date.now();
  const bumpCount = input.bumpCount ?? 0;
  if (
    !Number.isSafeInteger(input.chainId) ||
    input.chainId <= 0 ||
    !Number.isSafeInteger(input.nonce) ||
    input.nonce < 0 ||
    !Number.isSafeInteger(bumpCount) ||
    bumpCount < 0 ||
    input.epoch < 0n ||
    typeof input.signingIntentHash !== "string" ||
    !/^0x[0-9a-f]{64}$/.test(input.signingIntentHash) ||
    input.reservedMaxCostWei <= 0n ||
    !Number.isSafeInteger(nowMs) ||
    nowMs < 0 ||
    !Number.isSafeInteger(input.policy.maxSignatures) ||
    input.policy.maxSignatures <= 0 ||
    input.policy.maxReservedCostWei <= 0n ||
    input.reservedMaxCostWei > input.policy.maxReservedCostWei
  ) {
    throw keeperDailyBudgetError("input invalid");
  }

  const utcDay = Math.floor(nowMs / UTC_DAY_MS);
  const metaKey = [
    KEEPER_DAILY_BUDGET_META_PREFIX,
    input.chainId,
    contractAddress,
    utcDay,
  ].join(":");
  const reservationKey =
    bumpCount > 0 ? `${signerAddress}:${input.nonce}:b${bumpCount}` : `${signerAddress}:${input.nonce}`;
  const expectedState = { chainId: input.chainId, contractAddress, utcDay };

  return runInTransaction(() => {
    const rawState = getMetaValue(metaKey);
    const state = rawState === null
      ? {
          version: 1 as const,
          ...expectedState,
          reservedSignatureCount: 0,
          reservedMaxCostWei: "0",
          reservations: {},
        }
      : parseKeeperDailyBudgetState(rawState, expectedState);
    const storedCost = BigInt(state.reservedMaxCostWei);
    if (
      state.reservedSignatureCount > input.policy.maxSignatures ||
      storedCost > input.policy.maxReservedCostWei
    ) {
      throw keeperDailyBudgetError("stored usage exceeds active policy");
    }

    // Fee bumps replace the SAME signer+nonce (at most one tx can ever confirm),
    // so charge only the incremental delta above prior reservations for this nonce.
    let priorReservedForNonce = 0n;
    if (bumpCount > 0) {
      const baseKey = `${signerAddress}:${input.nonce}`;
      const baseRes = state.reservations[baseKey];
      if (baseRes) {
        priorReservedForNonce += BigInt(baseRes.reservedMaxCostWei);
      }
      for (let prevBump = 1; prevBump < bumpCount; prevBump += 1) {
        const prevBumpRes = state.reservations[`${baseKey}:b${prevBump}`];
        if (prevBumpRes) {
          priorReservedForNonce += BigInt(prevBumpRes.reservedMaxCostWei);
        }
      }
    }
    const effectiveChargeWei =
      bumpCount > 0
        ? input.reservedMaxCostWei > priorReservedForNonce
          ? input.reservedMaxCostWei - priorReservedForNonce
          : 0n
        : input.reservedMaxCostWei;

    const existing = state.reservations[reservationKey];
    if (existing) {
      if (
        existing.epoch !== input.epoch.toString() ||
        existing.signingIntentHash !== input.signingIntentHash ||
        existing.reservedMaxCostWei !== effectiveChargeWei.toString()
      ) {
        throw keeperDailyBudgetError("reservation conflict");
      }
      return {
        status: "already_reserved",
        utcDay,
        reservedSignatureCount: state.reservedSignatureCount,
        reservedMaxCostWei: storedCost,
      };
    }

    const nextSignatureCount = state.reservedSignatureCount + 1;
    if (nextSignatureCount > input.policy.maxSignatures) {
      throw keeperDailyBudgetError("signature count exhausted");
    }
    const nextReservedCost = storedCost + effectiveChargeWei;
    if (nextReservedCost > input.policy.maxReservedCostWei) {
      throw keeperDailyBudgetError("reserved cost exhausted");
    }

    const nextState: KeeperDailyBudgetState = {
      ...state,
      reservedSignatureCount: nextSignatureCount,
      reservedMaxCostWei: nextReservedCost.toString(),
      reservations: {
        ...state.reservations,
        [reservationKey]: {
          epoch: input.epoch.toString(),
          signingIntentHash: input.signingIntentHash,
          reservedMaxCostWei: effectiveChargeWei.toString(),
          reservedAt: nowMs,
        },
      },
    };
    setMetaValue(metaKey, JSON.stringify(nextState));
    return {
      status: "reserved",
      utcDay,
      reservedSignatureCount: nextSignatureCount,
      reservedMaxCostWei: nextReservedCost,
    };
  }, "keeper_daily_budget_reserve");
}

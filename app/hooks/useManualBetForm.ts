"use client";

import { useEffect, useMemo, useState } from "react";
import { APP_CHAIN_ID, CONTRACT_ADDRESS, MIN_BET_PER_TILE_LINEA } from "../lib/constants";
import { formatDecimalTextFixed } from "../lib/balanceFormatting";
import { normalizeDecimalInput, safeParseFloat, validateBetAmount } from "../lib/utils";
import {
  formatLineaAmountFixed,
  formatLineaWeiDisplayNumber,
  parseLineaAmountWei,
} from "../lib/tokenAmountMath";

const LEGACY_MANUAL_BET_AMOUNT_KEY = "lineaore:manual-bet-amount:v1";
const MANUAL_BET_AMOUNT_KEY = `lineaore:manual-bet-amount:v2:${APP_CHAIN_ID}:${CONTRACT_ADDRESS.toLowerCase()}`;
export const DEMO_MANUAL_BET_AMOUNT_KEY = "lineaore:demo-manual-bet-amount:v1";

type ManualBetAmountStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

interface ManualBetStorageOptions {
  demoMode?: boolean;
}

function clearManualBetAmountStorage(
  storage: Pick<ManualBetAmountStorage, "removeItem">,
  demoMode = false,
) {
  try {
    if (demoMode) {
      storage.removeItem(DEMO_MANUAL_BET_AMOUNT_KEY);
      return;
    }
    storage.removeItem(MANUAL_BET_AMOUNT_KEY);
    storage.removeItem(LEGACY_MANUAL_BET_AMOUNT_KEY);
  } catch {
    // ignore storage failures
  }
}

export function restoreManualBetAmount(
  storage: Pick<ManualBetAmountStorage, "getItem" | "removeItem">,
  options?: ManualBetStorageOptions,
) {
  const demoMode = options?.demoMode === true;
  try {
    if (demoMode) {
      const rawDemo = storage.getItem(DEMO_MANUAL_BET_AMOUNT_KEY);
      if (rawDemo == null) return null;
      const value = rawDemo.trim();
      if (validateBetAmount(value, MIN_BET_PER_TILE_LINEA) === null) return value;
      storage.removeItem(DEMO_MANUAL_BET_AMOUNT_KEY);
      return null;
    }

    const raw = storage.getItem(MANUAL_BET_AMOUNT_KEY);
    if (raw != null) {
      const value = raw.trim();
      if (validateBetAmount(value, MIN_BET_PER_TILE_LINEA) === null) return value;
      storage.removeItem(MANUAL_BET_AMOUNT_KEY);
      return null;
    }

    const legacyRaw = storage.getItem(LEGACY_MANUAL_BET_AMOUNT_KEY);
    if (legacyRaw == null) return null;

    const value = legacyRaw.trim();
    const restored = validateBetAmount(value, MIN_BET_PER_TILE_LINEA) === null ? value : null;
    try {
      storage.removeItem(LEGACY_MANUAL_BET_AMOUNT_KEY);
    } catch {
      clearManualBetAmountStorage(storage, false);
    }
    return restored;
  } catch {
    clearManualBetAmountStorage(storage, demoMode);
    return null;
  }
}

export function persistManualBetAmount(
  storage: Pick<ManualBetAmountStorage, "setItem" | "removeItem">,
  value: string,
  options?: ManualBetStorageOptions,
) {
  const targetKey = options?.demoMode ? DEMO_MANUAL_BET_AMOUNT_KEY : MANUAL_BET_AMOUNT_KEY;
  try {
    if (validateBetAmount(value, MIN_BET_PER_TILE_LINEA) !== null) {
      storage.removeItem(targetKey);
      return;
    }
    storage.setItem(targetKey, value);
  } catch {
    // ignore storage failures
  }
}

export function persistManualBetAmountAfterRestore(
  storage: Pick<ManualBetAmountStorage, "setItem" | "removeItem">,
  storageReady: boolean,
  value: string,
  options?: ManualBetStorageOptions,
) {
  if (!storageReady) return;
  persistManualBetAmount(storage, value, options);
}

function formatManualNumberDisplay(value: number | null | undefined, fractionDigits = 2) {
  const safeDigits = Math.max(0, Math.min(18, Math.trunc(fractionDigits)));
  const zeroFallback = safeDigits > 0 ? `0.${"0".repeat(safeDigits)}` : "0";
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return zeroFallback;
  const plainText = Math.abs(value) < 1e20
    ? value.toFixed(Math.min(20, Math.max(safeDigits + 4, 8)))
    : BigInt(Math.trunc(value)).toString();
  return formatDecimalTextFixed(plainText, safeDigits) ?? zeroFallback;
}

interface UseManualBetFormOptions {
  formattedBalance: string | null;
  balanceWei?: bigint | null;
  walletConnected: boolean;
  liveStateReady?: boolean;
  readOnlyReason?: string | null;
  alreadyBetInCurrentRound?: boolean;
  selectedTilesCount: number;
  isPending: boolean;
  isRevealing?: boolean;
  isAutoMining: boolean;
  demoMode?: boolean;
}

export function useManualBetForm({
  formattedBalance,
  balanceWei = null,
  walletConnected,
  liveStateReady = true,
  readOnlyReason = null,
  alreadyBetInCurrentRound = false,
  selectedTilesCount,
  isPending,
  isAutoMining,
  demoMode = false,
}: UseManualBetFormOptions) {
  const [betAmount, setBetAmount] = useState("10.0");
  const [restoredMode, setRestoredMode] = useState<boolean | null>(null);

  useEffect(() => {
    try {
      if (typeof window !== "undefined") {
        const restored = restoreManualBetAmount(window.localStorage, { demoMode });
        setBetAmount(restored ?? "10.0");
      }
    } catch {
      // ignore unavailable browser storage
    } finally {
      setRestoredMode(demoMode);
    }
  }, [demoMode]);

  useEffect(() => {
    try {
      if (typeof window !== "undefined") {
        persistManualBetAmountAfterRestore(
          window.localStorage,
          restoredMode === demoMode,
          betAmount,
          { demoMode },
        );
      }
    } catch {
      // ignore unavailable browser storage
    }
  }, [betAmount, demoMode, restoredMode]);
  const totalBet = useMemo(() => safeParseFloat(betAmount) * selectedTilesCount, [betAmount, selectedTilesCount]);
  const betAmountError = useMemo(() => validateBetAmount(betAmount, MIN_BET_PER_TILE_LINEA), [betAmount]);
  const balance = formattedBalance ? safeParseFloat(formattedBalance) : null;
  const exactTotalWei = typeof balanceWei === "bigint" && betAmountError === null && selectedTilesCount > 0
    ? parseLineaAmountWei(normalizeDecimalInput(betAmount.trim())) * BigInt(selectedTilesCount)
    : null;
  const manualInsufficient = exactTotalWei !== null && typeof balanceWei === "bigint"
    ? exactTotalWei > balanceWei
    : balance !== null && totalBet > 0 && totalBet > balance;
  const lineaDeficitWei =
    manualInsufficient && exactTotalWei !== null && typeof balanceWei === "bigint" && exactTotalWei > balanceWei
      ? exactTotalWei - balanceWei
      : null;
  const lineaDeficit = lineaDeficitWei !== null
    ? formatLineaWeiDisplayNumber(lineaDeficitWei)
    : manualInsufficient && balance !== null
      ? Math.max(0, totalBet - balance)
      : 0;
  const totalBetDisplay = exactTotalWei !== null
    ? formatLineaAmountFixed(exactTotalWei, 2)
    : formatManualNumberDisplay(totalBet, 2);
  const balanceDisplay = typeof balanceWei === "bigint"
    ? formatLineaAmountFixed(balanceWei, 2)
    : formatManualNumberDisplay(balance, 2);
  const lineaDeficitDisplay = lineaDeficitWei !== null
    ? formatLineaAmountFixed(lineaDeficitWei, 2)
    : formatManualNumberDisplay(lineaDeficit, 2);
  const disabledReason =
    readOnlyReason
      ? readOnlyReason
      : !walletConnected
      ? null
      : !liveStateReady
      ? "Waiting for live epoch sync"
      : betAmountError
        ? betAmountError
        : alreadyBetInCurrentRound
          ? "Already bet in this round"
          : isAutoMining
            ? "Auto-Miner is running"
            : manualInsufficient
              ? "Insufficient LINEA balance"
              : null;
  const isDisabled =
    !walletConnected ||
    Boolean(readOnlyReason) ||
    !liveStateReady ||
    Boolean(betAmountError) ||
    isPending ||
    selectedTilesCount === 0 ||
    alreadyBetInCurrentRound ||
    isAutoMining ||
    manualInsufficient;

  return useMemo(
    () => ({
      betAmount,
      setBetAmount,
      totalBet,
      totalBetDisplay,
      betAmountError,
      balance,
      balanceWei,
      balanceDisplay,
      lineaDeficit,
      lineaDeficitDisplay,
      manualInsufficient,
      disabledReason,
      isDisabled,
    }),
    [
      betAmount,
      setBetAmount,
      totalBet,
      totalBetDisplay,
      betAmountError,
      balance,
      balanceWei,
      balanceDisplay,
      lineaDeficit,
      lineaDeficitDisplay,
      manualInsufficient,
      disabledReason,
      isDisabled,
    ],
  );
}

type ManualBetFormResult = ReturnType<typeof useManualBetForm>;
export type ManualBetFormState = Omit<ManualBetFormResult, "balanceWei"> & { balanceWei?: bigint | null };

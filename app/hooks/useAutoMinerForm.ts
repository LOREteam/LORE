"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { APP_CHAIN_ID, CONTRACT_ADDRESS, GRID_SIZE, MIN_BET_PER_TILE_LINEA } from "../lib/constants";
import { parsePositiveLineaAmountWei } from "../lib/tokenAmountMath";
import { safeParseFloat, validateBetAmount } from "../lib/utils";
import { MAX_AUTO_MINER_CYCLES } from "./useMining.shared";

const LEGACY_AUTOMINER_INPUTS_KEY = "lineaore:auto-miner-inputs:v1";
const AUTOMINER_INPUTS_KEY = `lineaore:auto-miner-inputs:v2:${APP_CHAIN_ID}:${CONTRACT_ADDRESS.toLowerCase()}`;
export const AUTO_MINER_MAX_UI_ROUNDS = 1000;
const DEFAULT_AUTO_MINER_INPUTS = {
  betSize: "1.0",
  targets: 3,
  cycles: 5,
  autoReinvest: true,
};

type AutoMinerInputsStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

interface AutoMinerInputs {
  betSize: string;
  targets: number;
  cycles: number;
  autoReinvest?: boolean;
}

interface RunningParams {
  betStr: string;
  blocks: number;
  rounds: number;
}

interface UseAutoMinerFormOptions {
  isAutoMining: boolean;
  isPending: boolean;
  isRevealing: boolean;
  isAnalyzing?: boolean;
  demoMode?: boolean;
  liveStateReady?: boolean;
  readOnlyReason?: string | null;
  formattedBalance?: string | null;
  balanceWei?: bigint | null;
  vaultBalanceWei?: bigint | null;
  claimableRewardsWei?: bigint | null;
  walletConnected?: boolean;
  runningParams?: RunningParams | null;
  lowEthForGas?: boolean;
}

export function computeAutoMinerCostAndBalance({
  displayBetSize,
  resolvedTargets,
  resolvedCycles,
  formattedBalance,
  balanceWei,
  vaultBalanceWei,
  claimableRewardsWei,
  autoReinvest = false,
}: {
  displayBetSize: string;
  resolvedTargets: number;
  resolvedCycles: number;
  formattedBalance?: string | null;
  balanceWei?: bigint | null;
  vaultBalanceWei?: bigint | null;
  claimableRewardsWei?: bigint | null;
  autoReinvest?: boolean;
}) {
  const safeTargets = Number.isFinite(resolvedTargets) ? Math.max(1, Math.floor(resolvedTargets)) : 1;
  const safeCycles = Number.isFinite(resolvedCycles) ? Math.max(1, Math.floor(resolvedCycles)) : 1;
  const singleBetNum = safeParseFloat(displayBetSize);
  const roundCost = singleBetNum * safeTargets;
  const totalCost = roundCost * safeCycles;
  const balance = formattedBalance ? safeParseFloat(formattedBalance) : null;
  const singleBetWei = parsePositiveLineaAmountWei(displayBetSize);
  const roundCostWei = singleBetWei !== null ? singleBetWei * BigInt(safeTargets) : null;
  const totalCostWei = roundCostWei !== null ? roundCostWei * BigInt(safeCycles) : null;
  const cleanedFormatted = formattedBalance ? formattedBalance.replace(/,/g, "").trim() : "";
  const parsedFormattedWei =
    cleanedFormatted.length > 0
      ? parsePositiveLineaAmountWei(cleanedFormatted) ?? (/^0(?:\.0+)?$/.test(cleanedFormatted) ? 0n : null)
      : null;
  const parsedWalletWei = balanceWei !== undefined ? balanceWei : parsedFormattedWei;
  const safeVaultWei = typeof vaultBalanceWei === "bigint" && vaultBalanceWei > 0n ? vaultBalanceWei : 0n;
  const safeClaimableWei =
    autoReinvest && typeof claimableRewardsWei === "bigint" && claimableRewardsWei > 0n
      ? claimableRewardsWei
      : 0n;
  const effectiveBalanceWei =
    parsedWalletWei !== null
      ? (parsedWalletWei > 0n ? parsedWalletWei : 0n) + safeVaultWei + safeClaimableWei
      : safeVaultWei + safeClaimableWei > 0n
        ? safeVaultWei + safeClaimableWei
        : null;
  // T-34: When auto-reinvest is ON, require liquidity >= 1 round (not 100% * rounds upfront)
  // while keeping the full `totalCost` safety budget cap enforced in autoMineRuntimeController.
  const requiredStartCostWei = autoReinvest ? roundCostWei : totalCostWei;
  const requiredStartCost = autoReinvest ? roundCost : totalCost;
  const insufficientBalance =
    requiredStartCostWei !== null && effectiveBalanceWei !== null
      ? requiredStartCostWei > effectiveBalanceWei
      : balance !== null && requiredStartCost > balance;
  return {
    roundCost,
    roundCostWei,
    totalCost,
    totalCostWei,
    requiredStartCost,
    balance,
    effectiveBalanceWei,
    insufficientBalance,
  };
}

function sanitizePositiveInteger(value: unknown, fallback: number, min: number, max: number): number {
  const next = typeof value === "number" || typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(next)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(next)));
}

export function sanitizeDraftPositiveIntegerInput(raw: string, maxDigits: number): string {
  return String(raw).replace(/\D/g, "").slice(0, maxDigits);
}

export function commitAutoMinerIntegerDraft(raw: string, min: number, max: number): number {
  if (String(raw).trim() === "") return min;
  const next = Math.floor(Number(raw));
  if (!Number.isFinite(next)) return min;
  return Math.min(max, Math.max(min, next));
}

export function sanitizeAutoMinerInputs(value: unknown): AutoMinerInputs {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const betSize = typeof raw.betSize === "string" && validateBetAmount(raw.betSize, MIN_BET_PER_TILE_LINEA) === null
    ? raw.betSize
    : DEFAULT_AUTO_MINER_INPUTS.betSize;
  const sanitized: AutoMinerInputs = {
    betSize,
    targets: sanitizePositiveInteger(raw.targets, DEFAULT_AUTO_MINER_INPUTS.targets, 1, GRID_SIZE),
    cycles: sanitizePositiveInteger(raw.cycles, DEFAULT_AUTO_MINER_INPUTS.cycles, 1, MAX_AUTO_MINER_CYCLES),
  };
  if (typeof raw.autoReinvest === "boolean") {
    sanitized.autoReinvest = raw.autoReinvest;
  }
  return sanitized;
}

export function restoreAutoMinerInputs(storage: Pick<AutoMinerInputsStorage, "getItem" | "removeItem">) {
  try {
    const raw = storage.getItem(AUTOMINER_INPUTS_KEY);
    const legacyRaw = raw == null ? storage.getItem(LEGACY_AUTOMINER_INPUTS_KEY) : null;
    const selectedRaw = raw ?? legacyRaw;
    if (selectedRaw == null) return null;
    const inputs = sanitizeAutoMinerInputs(JSON.parse(selectedRaw));
    if (raw == null && legacyRaw != null) storage.removeItem(LEGACY_AUTOMINER_INPUTS_KEY);
    return inputs;
  } catch {
    try {
      storage.removeItem(AUTOMINER_INPUTS_KEY);
      storage.removeItem(LEGACY_AUTOMINER_INPUTS_KEY);
    } catch {
      // ignore storage failures
    }
    return null;
  }
}

export function persistAutoMinerInputs(
  storage: Pick<AutoMinerInputsStorage, "setItem" | "removeItem">,
  inputs: AutoMinerInputs,
) {
  try {
    if (validateBetAmount(inputs.betSize, MIN_BET_PER_TILE_LINEA) !== null) {
      storage.removeItem(AUTOMINER_INPUTS_KEY);
      return;
    }
    storage.setItem(AUTOMINER_INPUTS_KEY, JSON.stringify(inputs));
  } catch {
    // ignore storage failures
  }
}

export function persistAutoMinerInputsFromWindow(
  browserWindow: Pick<Window, "localStorage">,
  inputs: AutoMinerInputs,
) {
  try {
    persistAutoMinerInputs(browserWindow.localStorage, inputs);
  } catch {
    // ignore unavailable browser storage
  }
}

export function persistAutoMinerInputsAfterRestore(
  storage: Pick<AutoMinerInputsStorage, "setItem" | "removeItem">,
  ready: boolean,
  inputs: AutoMinerInputs,
) {
  if (!ready) return;
  persistAutoMinerInputs(storage, inputs);
}

export function useAutoMinerForm({
  isAutoMining,
  isPending,
  demoMode = false,
  liveStateReady = true,
  readOnlyReason = null,
  formattedBalance,
  balanceWei,
  vaultBalanceWei,
  claimableRewardsWei,
  walletConnected = true,
  runningParams,
  lowEthForGas,
}: UseAutoMinerFormOptions) {
  const [betSize, setBetSize] = useState(DEFAULT_AUTO_MINER_INPUTS.betSize);
  const [targets, setTargets] = useState(DEFAULT_AUTO_MINER_INPUTS.targets);
  const [cycles, setCycles] = useState(DEFAULT_AUTO_MINER_INPUTS.cycles);
  const [autoReinvest, setAutoReinvest] = useState(DEFAULT_AUTO_MINER_INPUTS.autoReinvest);
  const [targetsInput, setTargetsInput] = useState(String(DEFAULT_AUTO_MINER_INPUTS.targets));
  const [cyclesInput, setCyclesInput] = useState(String(DEFAULT_AUTO_MINER_INPUTS.cycles));
  const [autoMinerStorageReady, setAutoMinerStorageReady] = useState(false);

  useEffect(() => {
    try {
      if (typeof window !== "undefined") {
        const data = restoreAutoMinerInputs(window.localStorage);
        if (data) {
          const clampedCycles = Math.min(AUTO_MINER_MAX_UI_ROUNDS, Math.max(1, data.cycles));
          setBetSize(data.betSize);
          setTargets(data.targets);
          setCycles(clampedCycles);
          setAutoReinvest(data.autoReinvest ?? DEFAULT_AUTO_MINER_INPUTS.autoReinvest);
          setTargetsInput(String(data.targets));
          setCyclesInput(String(clampedCycles));
        }
      }
    } catch {
      // ignore unavailable browser storage
    } finally {
      setAutoMinerStorageReady(true);
    }
  }, []);

  useEffect(() => {
    try {
      if (typeof window !== "undefined") {
        persistAutoMinerInputsAfterRestore(window.localStorage, autoMinerStorageReady, {
          betSize,
          targets,
          cycles,
          autoReinvest,
        });
      }
    } catch {
      // ignore unavailable browser storage
    }
  }, [autoMinerStorageReady, autoReinvest, betSize, targets, cycles]);

  useEffect(() => {
    if (isAutoMining && runningParams) {
      setBetSize(runningParams.betStr);
      setTargets(runningParams.blocks);
      setCycles(runningParams.rounds);
      setTargetsInput(String(runningParams.blocks));
      setCyclesInput(String(runningParams.rounds));
    }
  }, [isAutoMining, runningParams]);

  const displayBetSize = isAutoMining && runningParams ? runningParams.betStr : betSize;
  const displayTargets = isAutoMining && runningParams ? runningParams.blocks : targets;
  const displayCycles = isAutoMining && runningParams ? runningParams.rounds : cycles;

  const handleTargetsChange = useCallback((value: string) => {
    const digits = sanitizeDraftPositiveIntegerInput(value, 2);
    setTargetsInput(digits);
    if (digits !== "") setTargets(commitAutoMinerIntegerDraft(digits, 1, GRID_SIZE));
  }, []);

  const handleCyclesChange = useCallback((value: string) => {
    const digits = sanitizeDraftPositiveIntegerInput(value, 4);
    setCyclesInput(digits);
    if (digits !== "") {
      const clamped = commitAutoMinerIntegerDraft(digits, 1, AUTO_MINER_MAX_UI_ROUNDS);
      setCycles(clamped);
      if (Number(digits) > AUTO_MINER_MAX_UI_ROUNDS) {
        setCyclesInput(String(clamped));
      }
    }
  }, []);

  const handleTargetsBlur = useCallback(() => {
    const next = commitAutoMinerIntegerDraft(targetsInput, 1, GRID_SIZE);
    setTargets(next);
    setTargetsInput(String(next));
  }, [targetsInput]);

  const handleCyclesBlur = useCallback(() => {
    const next = commitAutoMinerIntegerDraft(cyclesInput, 1, AUTO_MINER_MAX_UI_ROUNDS);
    setCycles(next);
    setCyclesInput(String(next));
  }, [cyclesInput]);

  const setTargetsValue = useCallback((value: number) => {
    const next = commitAutoMinerIntegerDraft(String(value), 1, GRID_SIZE);
    setTargets(next);
    setTargetsInput(String(next));
  }, []);

  const setCyclesValue = useCallback((value: number) => {
    const next = commitAutoMinerIntegerDraft(String(value), 1, AUTO_MINER_MAX_UI_ROUNDS);
    setCycles(next);
    setCyclesInput(String(next));
  }, []);

  const { roundCost, totalCost, requiredStartCost, balance, effectiveBalanceWei, insufficientBalance } = useMemo(
    () =>
      computeAutoMinerCostAndBalance({
        displayBetSize,
        resolvedTargets: displayTargets,
        resolvedCycles: displayCycles,
        formattedBalance,
        balanceWei,
        vaultBalanceWei,
        claimableRewardsWei,
        autoReinvest,
      }),
    [autoReinvest, balanceWei, claimableRewardsWei, displayBetSize, displayCycles, displayTargets, formattedBalance, vaultBalanceWei],
  );

  const betSizeError = useMemo(
    () => validateBetAmount(displayBetSize, MIN_BET_PER_TILE_LINEA),
    [displayBetSize],
  );
  const disabledReason = isAutoMining
    ? null
    : demoMode
      ? "Auto-Miner is disabled in Demo Mode"
      : readOnlyReason
        ? readOnlyReason
        : !walletConnected
          ? null
          : !liveStateReady
            ? "Waiting for live epoch sync"
            : betSizeError
              ? betSizeError
              : insufficientBalance
                ? "Insufficient LINEA balance"
                : lowEthForGas
                  ? "Top up ETH for gas"
                  : null;
  const isDisabled =
    (Boolean(demoMode) && !isAutoMining) ||
    (!walletConnected && !isAutoMining) ||
    (Boolean(readOnlyReason) && !isAutoMining) ||
    (isPending && !isAutoMining) ||
    (!liveStateReady && !isAutoMining) ||
    (Boolean(betSizeError) && !isAutoMining) ||
    (insufficientBalance && !isAutoMining) ||
    (Boolean(lowEthForGas) && !isAutoMining);

  const effectiveTargetsInput = isAutoMining && runningParams ? String(runningParams.blocks) : targetsInput;
  const effectiveCyclesInput = isAutoMining && runningParams ? String(runningParams.rounds) : cyclesInput;

  return useMemo(
    () => ({
      betSize,
      setBetSize,
      targets,
      cycles,
      autoReinvest,
      setAutoReinvest,
      displayBetSize,
      displayTargets,
      displayCycles,
      roundCost,
      totalCost,
      requiredStartCost,
      betSizeError,
      balance,
      effectiveBalanceWei,
      insufficientBalance,
      disabledReason,
      isDisabled,
      handleTargetsChange,
      handleCyclesChange,
      targetsInput: effectiveTargetsInput,
      cyclesInput: effectiveCyclesInput,
      handleTargetsBlur,
      handleCyclesBlur,
      setTargetsValue,
      setCyclesValue,
    }),
    [
      autoReinvest,
      betSize,
      setBetSize,
      targets,
      cycles,
      displayBetSize,
      displayTargets,
      displayCycles,
      roundCost,
      totalCost,
      requiredStartCost,
      betSizeError,
      balance,
      effectiveBalanceWei,
      insufficientBalance,
      disabledReason,
      isDisabled,
      handleTargetsChange,
      handleCyclesChange,
      effectiveTargetsInput,
      effectiveCyclesInput,
      handleTargetsBlur,
      handleCyclesBlur,
      setTargetsValue,
      setCyclesValue,
    ],
  );
}

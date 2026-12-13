"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GRID_SIZE, MIN_BET_PER_TILE_LINEA } from "../lib/constants";
import type { RecentWin } from "./useRecentWins";

export const DEMO_MODE_STORAGE_KEY = "lore:demo-mode:v1";
export const DEMO_MODE_UPDATED_EVENT = "lore:demo-mode-updated";
export const DEMO_REOPEN_TUTORIAL_EVENT = "lore:open-tutorial";
export const DEFAULT_DEMO_BALANCE = 1000;
export const DEMO_ROUND_DURATION_SEC = 15;
const DEMO_WINNER_SHARE = 0.94;

export interface DemoState {
  enabled: boolean;
  balance: number;
  round: number;
  totalWins: number;
  totalRounds: number;
}

export interface DemoTilePool {
  pool: number;
  users: number;
}

export interface DemoRoundResult {
  round: number;
  winningTileId: number;
  totalPool: number;
  winningTilePool: number;
  userWinningStake: number;
  totalStaked: number;
  payout: number;
  netProfit: number;
  won: boolean;
}

export function createDefaultDemoState(enabled = false): DemoState {
  return {
    enabled,
    balance: DEFAULT_DEMO_BALANCE,
    round: 1,
    totalWins: 0,
    totalRounds: 0,
  };
}

export function readDemoState(storage: Pick<Storage, "getItem" | "removeItem">): DemoState {
  try {
    const raw = storage.getItem(DEMO_MODE_STORAGE_KEY);
    if (!raw) return createDefaultDemoState(false);
    const parsed = JSON.parse(raw) as Partial<DemoState> | null;
    if (!parsed || typeof parsed !== "object") {
      storage.removeItem(DEMO_MODE_STORAGE_KEY);
      return createDefaultDemoState(false);
    }
    const balance =
      typeof parsed.balance === "number" && Number.isFinite(parsed.balance) && parsed.balance >= 0
        ? Number(parsed.balance.toFixed(4))
        : DEFAULT_DEMO_BALANCE;
    const round =
      typeof parsed.round === "number" && Number.isInteger(parsed.round) && parsed.round >= 1
        ? parsed.round
        : 1;
    const totalWins =
      typeof parsed.totalWins === "number" && Number.isInteger(parsed.totalWins) && parsed.totalWins >= 0
        ? parsed.totalWins
        : 0;
    const totalRounds =
      typeof parsed.totalRounds === "number" && Number.isInteger(parsed.totalRounds) && parsed.totalRounds >= 0
        ? parsed.totalRounds
        : 0;
    return {
      enabled: parsed.enabled === true,
      balance,
      round,
      totalWins,
      totalRounds,
    };
  } catch {
    try {
      storage.removeItem(DEMO_MODE_STORAGE_KEY);
    } catch {
      // ignore storage cleanup errors
    }
    return createDefaultDemoState(false);
  }
}

export function saveDemoState(
  storage: Pick<Storage, "setItem">,
  state: DemoState,
): void {
  try {
    storage.setItem(DEMO_MODE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

export function createDemoTilePools(roundSeed = 1): DemoTilePool[] {
  const safeSeed = Number.isFinite(roundSeed) ? Math.max(1, Math.floor(roundSeed)) : 1;
  return Array.from({ length: GRID_SIZE }, (_, idx) => {
    const wave = ((idx * 17 + safeSeed * 31) % 23) + 1;
    const accent = ((idx * 7 + safeSeed * 13) % 9) + 1;
    const pool = Number((8 + wave * 4.5 + accent * 2.25).toFixed(2));
    const users = 1 + ((idx + safeSeed + accent) % 7);
    return { pool, users };
  });
}

export function resolveDemoRoundOutcome(
  bets: Record<number, number>,
  winningTileId: number,
  baseTilePools: DemoTilePool[],
  round = 1,
): DemoRoundResult {
  let totalPool = 0;
  let totalStaked = 0;
  let winningTilePool = 0;
  let userWinningStake = 0;

  for (let i = 0; i < baseTilePools.length; i += 1) {
    const base = baseTilePools[i]?.pool ?? 0;
    const userBet = Number.isFinite(bets[i]) && bets[i] > 0 ? bets[i] : 0;
    const tileTotal = base + userBet;
    totalPool += tileTotal;
    totalStaked += userBet;
    if (i === winningTileId) {
      winningTilePool = tileTotal;
      userWinningStake = userBet;
    }
  }

  const distributablePool = totalPool * DEMO_WINNER_SHARE;
  const payout =
    userWinningStake > 0 && winningTilePool > 0
      ? Number(((distributablePool * userWinningStake) / winningTilePool).toFixed(4))
      : 0;
  const netProfit = Number((payout - totalStaked).toFixed(4));

  return {
    round,
    winningTileId,
    totalPool: Number(totalPool.toFixed(4)),
    winningTilePool: Number(winningTilePool.toFixed(4)),
    userWinningStake: Number(userWinningStake.toFixed(4)),
    totalStaked: Number(totalStaked.toFixed(4)),
    payout,
    netProfit,
    won: userWinningStake > 0,
  };
}

function broadcastDemoStateUpdate() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(DEMO_MODE_UPDATED_EVENT));
}

export function useDemoMode() {
  const [demoState, setDemoState] = useState<DemoState>(() => createDefaultDemoState(false));
  const demoStateRef = useRef(demoState);
  demoStateRef.current = demoState;

  const syncFromStorage = useCallback(() => {
    if (typeof window === "undefined") return;
    const synced = readDemoState(window.localStorage);
    demoStateRef.current = synced;
    setDemoState(synced);
  }, []);

  useEffect(() => {
    syncFromStorage();
    const handleSync = () => syncFromStorage();
    window.addEventListener(DEMO_MODE_UPDATED_EVENT, handleSync);
    window.addEventListener("storage", handleSync);
    return () => {
      window.removeEventListener(DEMO_MODE_UPDATED_EVENT, handleSync);
      window.removeEventListener("storage", handleSync);
    };
  }, [syncFromStorage]);

  const commitState = useCallback((updater: (prev: DemoState) => DemoState) => {
    const next = updater(demoStateRef.current);
    demoStateRef.current = next;
    setDemoState(next);
    if (typeof window !== "undefined") {
      saveDemoState(window.localStorage, next);
      broadcastDemoStateUpdate();
    }
  }, []);

  const setDemoEnabled = useCallback(
    (enabled: boolean) => {
      commitState((prev) => ({
        ...prev,
        enabled,
        balance: enabled && prev.balance <= 0 ? DEFAULT_DEMO_BALANCE : prev.balance,
      }));
    },
    [commitState],
  );

  const resetDemoBalance = useCallback(() => {
    commitState((prev) => ({
      ...prev,
      balance: DEFAULT_DEMO_BALANCE,
    }));
  }, [commitState]);

  const advanceIdleDemoRound = useCallback(() => {
    setDemoState((prev) => {
      const next = { ...prev, round: prev.round + 1 };
      demoStateRef.current = next;
      return next;
    });
  }, []);

  return {
    demoState,
    commitDemoState: commitState,
    advanceIdleDemoRound,
    setDemoEnabled,
    resetDemoBalance,
  };
}

export function useDemoHubSimulation(options?: { passive?: boolean }) {
  const passive = options?.passive === true;
  const { demoState, commitDemoState, advanceIdleDemoRound, setDemoEnabled, resetDemoBalance } = useDemoMode();
  const [selectedTiles, setSelectedTiles] = useState<number[]>([]);
  const [bets, setBets] = useState<Record<number, number>>({});
  const [timeLeft, setTimeLeft] = useState<number>(DEMO_ROUND_DURATION_SEC);
  const [isRevealing, setIsRevealing] = useState(false);
  const [winningTileId, setWinningTileId] = useState<number | null>(null);
  const [lastResult, setLastResult] = useState<DemoRoundResult | null>(null);
  const [recentWins, setRecentWins] = useState<RecentWin[]>([]);
  const [demoNotice, setDemoNotice] = useState<string | null>(null);
  const revealTimeoutRef = useRef<number | null>(null);

  const basePools = useMemo(() => createDemoTilePools(demoState.round), [demoState.round]);

  const betsRef = useRef(bets);
  betsRef.current = bets;
  const selectedTilesRef = useRef(selectedTiles);
  selectedTilesRef.current = selectedTiles;
  const demoBalanceRef = useRef(demoState.balance);
  demoBalanceRef.current = demoState.balance;
  const basePoolsRef = useRef(basePools);
  basePoolsRef.current = basePools;
  const roundRef = useRef(demoState.round);
  roundRef.current = demoState.round;
  const isRevealingRef = useRef(isRevealing);
  isRevealingRef.current = isRevealing;
  const timeLeftRef = useRef(timeLeft);
  timeLeftRef.current = timeLeft;

  const triggerReveal = useCallback(() => {
    if (isRevealingRef.current) return;
    isRevealingRef.current = true;
    setIsRevealing(true);
    const chosenWinningTile = Math.floor(Math.random() * GRID_SIZE);
    setWinningTileId(chosenWinningTile);

    const activeBets = betsRef.current;
    const poolsSnapshot = basePoolsRef.current;
    const resolvedRound = roundRef.current;

    if (revealTimeoutRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(revealTimeoutRef.current);
    }

    revealTimeoutRef.current = window.setTimeout(() => {
      revealTimeoutRef.current = null;
      const outcome = resolveDemoRoundOutcome(
        activeBets,
        chosenWinningTile,
        poolsSnapshot,
        resolvedRound,
      );
      if (outcome.totalStaked > 0 || demoState.enabled) {
        setLastResult(outcome);
        const displayPayout =
          outcome.won && outcome.payout > 0
            ? outcome.payout.toFixed(2)
            : (outcome.totalPool * DEMO_WINNER_SHARE).toFixed(2);
        setRecentWins((prev) =>
          [
            {
              epoch: `D${resolvedRound}`,
              user: outcome.won ? "0xDE0000000000000000000000000000000000CAFE" : "0xDE0000000000000000000000000000000000BEEF",
              amount: displayPayout,
              amountRaw: "0",
              tileId: chosenWinningTile + 1,
            },
            ...prev,
          ].slice(0, 10),
        );
      }
      if (outcome.totalStaked > 0) {
        commitDemoState((prev) => ({
          ...prev,
          balance: Number((prev.balance + outcome.payout).toFixed(4)),
          round: prev.round + 1,
          totalRounds: prev.totalRounds + 1,
          totalWins: prev.totalWins + (outcome.won ? 1 : 0),
        }));
      } else {
        // Avoid writing localStorage every 15s when demo mode is idle with zero bets.
        advanceIdleDemoRound();
      }
      setBets({});
      setWinningTileId(null);
      setIsRevealing(false);
      isRevealingRef.current = false;
      timeLeftRef.current = DEMO_ROUND_DURATION_SEC;
      setTimeLeft(DEMO_ROUND_DURATION_SEC);
    }, 4600);
  }, [advanceIdleDemoRound, commitDemoState, demoState.enabled]);

  useEffect(() => {
    if (passive || !demoState.enabled) {
      if (revealTimeoutRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(revealTimeoutRef.current);
        revealTimeoutRef.current = null;
      }
      isRevealingRef.current = false;
      setIsRevealing(false);
      setWinningTileId(null);
      setSelectedTiles([]);
      setBets({});
      setLastResult(null);
      setDemoNotice(null);
      if (!demoState.enabled) {
        setRecentWins([]);
      }
      timeLeftRef.current = DEMO_ROUND_DURATION_SEC;
      setTimeLeft(DEMO_ROUND_DURATION_SEC);
      return;
    }

    const interval = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (isRevealingRef.current) return;
      if (timeLeftRef.current <= 0) {
        triggerReveal();
        return;
      }
      const nextTimeLeft = timeLeftRef.current - 1;
      timeLeftRef.current = nextTimeLeft;
      setTimeLeft(nextTimeLeft);
    }, 1000);

    return () => window.clearInterval(interval);
  }, [demoState.enabled, passive, triggerReveal]);

  useEffect(() => {
    return () => {
      if (revealTimeoutRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(revealTimeoutRef.current);
      }
    };
  }, []);

  const toggleTile = useCallback((tileId: number) => {
    if (isRevealingRef.current) return;
    setDemoNotice(null);
    setSelectedTiles((prev) =>
      prev.includes(tileId) ? prev.filter((id) => id !== tileId) : [...prev, tileId],
    );
  }, []);

  const quickPickTiles = useCallback((tileIds: number[]) => {
    if (isRevealingRef.current) return;
    setDemoNotice(null);
    setSelectedTiles(tileIds.filter((id) => Number.isInteger(id) && id >= 1 && id <= GRID_SIZE));
  }, []);

  const handleResetDemoBalance = useCallback(() => {
    setDemoNotice(null);
    demoBalanceRef.current = DEFAULT_DEMO_BALANCE;
    resetDemoBalance();
  }, [resetDemoBalance]);

  const placeDemoBet = useCallback(
    async (betAmountStr: string): Promise<boolean> => {
      if (!demoState.enabled) return false;
      if (isRevealingRef.current) {
        setDemoNotice("Round is revealing — wait for the next demo round.");
        return false;
      }
      const tilesToBet = selectedTilesRef.current;
      if (tilesToBet.length === 0) {
        setDemoNotice("Select at least 1 tile on the grid first.");
        return false;
      }
      const amount = Number.parseFloat(betAmountStr.replace(",", "."));
      if (!Number.isFinite(amount) || amount < MIN_BET_PER_TILE_LINEA) {
        setDemoNotice(`Minimum demo bet is ${MIN_BET_PER_TILE_LINEA} LINEA per tile.`);
        return false;
      }
      const totalCost = Number((amount * tilesToBet.length).toFixed(4));
      const availableBalance = demoBalanceRef.current;
      if (totalCost > availableBalance) {
        setDemoNotice(
          `Not enough demo balance (${availableBalance.toFixed(2)} LINEA). Click Reset 1,000 to refill.`,
        );
        return false;
      }

      demoBalanceRef.current = Number(Math.max(0, availableBalance - totalCost).toFixed(4));
      selectedTilesRef.current = [];
      setDemoNotice(null);
      commitDemoState((prev) => ({
        ...prev,
        balance: Number(Math.max(0, prev.balance - totalCost).toFixed(4)),
      }));
      setBets((prev) => {
        const next = { ...prev };
        for (const tileId of tilesToBet) {
          const index = tileId - 1;
          next[index] = Number(((next[index] ?? 0) + amount).toFixed(4));
        }
        return next;
      });
      setSelectedTiles([]);
      return true;
    },
    [commitDemoState, demoState.enabled],
  );

  const tileViewData = useMemo(
    () =>
      basePools.map((base, idx) => {
        const userBet = bets[idx] ?? 0;
        const poolTotal = base.pool + userBet;
        return {
          tileId: idx + 1,
          users: base.users + (userBet > 0 ? 1 : 0),
          poolDisplay: poolTotal.toFixed(2),
          hasMyBet: userBet > 0,
        };
      }),
    [basePools, bets],
  );

  const totalPool = useMemo(
    () =>
      Number(
        tileViewData
          .reduce((sum, row) => sum + (Number.parseFloat(row.poolDisplay) || 0), 0)
          .toFixed(2),
      ),
    [tileViewData],
  );

  const hasMyWinningBet =
    winningTileId !== null && Number.isFinite(bets[winningTileId]) && bets[winningTileId] > 0;

  const resolvedWinningTileId = winningTileId !== null ? winningTileId + 1 : null;

  return useMemo(
    () => ({
      demoState,
      setDemoEnabled,
      resetDemoBalance: handleResetDemoBalance,
      selectedTiles,
      bets,
      timeLeft,
      isRevealing,
      winningTileId: resolvedWinningTileId,
      hasMyWinningBet,
      lastResult,
      demoNotice,
      recentWins,
      totalPool,
      tileViewData,
      toggleTile,
      quickPickTiles,
      placeDemoBet,
      triggerReveal,
    }),
    [
      demoState,
      setDemoEnabled,
      handleResetDemoBalance,
      selectedTiles,
      bets,
      timeLeft,
      isRevealing,
      resolvedWinningTileId,
      hasMyWinningBet,
      lastResult,
      demoNotice,
      recentWins,
      totalPool,
      tileViewData,
      toggleTile,
      quickPickTiles,
      placeDemoBet,
      triggerReveal,
    ],
  );
}

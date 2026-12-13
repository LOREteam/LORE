"use client";

import React, { useCallback, useMemo, useRef, useState, useEffect } from "react";
import { m } from "motion/react";
import { formatDecimalTextFixed } from "../lib/balanceFormatting";
import { GRID_SIZE } from "../lib/constants";
import { formatHubCompactAmount } from "../lib/hubNumbers";
import { safeParseFloat } from "../lib/utils";
import type { RecentWin } from "../hooks/useRecentWins";
import { UI_ASSETS } from "../../config/uiAssets";
import { useSound } from "../hooks/useSound";
import { dispatchKaelReaction } from "../lib/kaelPreferences";
import { Confetti } from "./Confetti";
import {
  preloadShatterVfxAssets,
  SHATTER_IGNITION_MS,
  TileShatterCanvas,
  type TileShatterEvent,
} from "./TileShatterCanvas";
import { preloadRasterAssets, RasterLayer } from "./ui/RasterAsset";
import { WinsTicker } from "./WinsTicker";

const TILE_INDICES = Array.from({ length: GRID_SIZE }, (_, i) => i);

export const TILE_VEIN_VARIANTS = UI_ASSETS.tiles.veinVariants;
const TILE_VEIN_MASKS = UI_ASSETS.tiles.veinMasks;
/**
 * 5x5 permutation across 15 unique natural V7 fracture designs:
 * - Any 3 consecutive rows (15 tiles) contain ALL 15 unique variants with ZERO duplicates.
 * - Any 10-tile bet across 2 rows has 10/10 completely unique stones.
 * - Even on a full 25-tile board, repeated indices sit >= 3 rows & >= 2 columns apart.
 */
const VEIN_GRID_MAP = [
  12, 3, 0, 8, 5,
  1, 7, 11, 9, 2,
  6, 13, 4, 14, 10,
  0, 8, 5, 12, 3,
  9, 2, 1, 7, 11,
] as const;
const TILE_RESONANT_VARIANTS = UI_ASSETS.tiles.resonantVariants;
const TILE_RESONANT_MASKS = UI_ASSETS.tiles.resonantMasks;
const TILE_RESONANT_PERSONAL_VARIANTS = UI_ASSETS.tiles.resonantPersonalVariants;
const TILE_RESONANT_PERSONAL_MASKS = UI_ASSETS.tiles.resonantPersonalMasks;

/** Zero per-tile live filter blur across 15–25 active bet tiles (keeps locked 60fps on GPU!) */
const MY_BET_TILE_SHADOW = "";

const TILE_MOTION_IDLE = { scale: 1, x: 0, y: 0, rotate: 0 } as const;
const TILE_MOTION_MY_BET = { scale: 1.02, x: 0, y: -2, rotate: 0 } as const;
/** Juicy explosive detonation recoil -> crisp settled elevation for Any Win (A5) & Your Win (D2 King's Crown) */
const TILE_MOTION_WINNER = {
  scale: [0.89, 1.13, 1.045],
  x: 0,
  y: [2, -7, -3],
  rotate: 0,
};
const TILE_MOTION_MY_WIN = {
  scale: [0.85, 1.17, 1.06],
  x: 0,
  y: [3, -10, -3.5],
  rotate: 0,
};
/** Row 1 (#1..#5) keeps the top King's Crown cleanly clear of the ticker plaque text above */
const TILE_MOTION_MY_WIN_TOP_ROW = {
  scale: [0.85, 1.11, 1.03],
  x: 0,
  y: [5, 0, 5.5],
  rotate: 0,
};
const TILE_MOTION_IGNITING = {
  scale: [1, 1.025, 1.01, 1.045, 1.025, 1.065, 1.04, 1.075, 0.94],
  x: [0, -1.5, 1.5, -2.5, 2.5, -3.5, 3.5, -3, 0],
  y: [0, -1, -2, -1, -3, -2, -4, -2.5, 1],
  rotate: [0, -0.45, 0.45, -0.9, 0.9, -1.3, 1.2, -0.9, 0],
};
const TILE_IGNITION_TRANSITION = { duration: SHATTER_IGNITION_MS / 1000, ease: "easeIn" as const };
const TILE_WIN_POP_TRANSITION = { duration: 0.42, times: [0, 0.36, 1], ease: [0.16, 1, 0.3, 1] as const };
const TILE_WHILE_TAP = { scale: 0.96, y: 1 } as const;
const TILE_DEFAULT_SPRING = { type: "spring" as const, stiffness: 420, damping: 24, mass: 0.78 };

/**
 * Pixel-locked overhang bounds for `tile-resonant-personal-v4-1..5.webp` (416x310 over 384x240 cell):
 * - 58px top headroom (24.167%) for the proud straight forged King's Crown + 3 diamonds (~21% lift)
 * - 380x236 solid stone body mapped 100% edge-for-edge inside the 384x240 cell (matches A5 & V7 1:1!)
 * - 16px left/right (4.167%) & 12px bottom (5%) preserve painterly rim bloom cleanly.
 */
const GEODE_CROWN_BOUNDS_STYLE: React.CSSProperties = {
  top: "-24.167%",
  bottom: "-5%",
  left: "-4.167%",
  right: "-4.167%",
  width: "108.333%",
  height: "129.167%",
};

const PLAQUE_CHAMFER_CLIP =
  "polygon(9% 0%, 91% 0%, 100% 50%, 91% 100%, 9% 100%, 0% 50%)";

const VEIN_CORNER_TEXT_CONTRAST =
  "text-[#f4feff] [text-shadow:0_1px_2px_rgba(0,0,0,1),0_0_4px_rgba(0,0,0,0.98),0_0_9px_rgba(4,8,12,0.96),0_0_14px_rgba(4,8,12,0.9)]";

const WIN_MOTES = [
  { id: 0, left: "16%", bottom: "26%", mx: "-8px", delay: "0s", color: "#67e8f9" },
  { id: 1, left: "34%", bottom: "18%", mx: "6px", delay: "0.35s", color: "#fef08a" },
  { id: 2, left: "52%", bottom: "22%", mx: "-5px", delay: "0.7s", color: "#67e8f9" },
  { id: 3, left: "70%", bottom: "18%", mx: "9px", delay: "0.2s", color: "#fbbf24" },
  { id: 4, left: "84%", bottom: "28%", mx: "-6px", delay: "0.95s", color: "#67e8f9" },
  { id: 5, left: "44%", bottom: "32%", mx: "7px", delay: "1.15s", color: "#fef08a" },
] as const;

const ANY_WIN_MOTES = [
  { id: 0, left: "20%", bottom: "22%", mx: "-7px", delay: "0.1s", color: "#fbbf24" },
  { id: 1, left: "46%", bottom: "18%", mx: "6px", delay: "0.55s", color: "#fb923c" },
  { id: 2, left: "68%", bottom: "24%", mx: "-5px", delay: "0.95s", color: "#fef08a" },
  { id: 3, left: "82%", bottom: "20%", mx: "7px", delay: "0.3s", color: "#f97316" },
] as const;

const RUNIC_SWEEP_RING_ORDER = [
  1, 2, 3, 4, 5, 10, 15, 20, 25, 24, 23, 22, 21, 16, 11, 6, 7, 8, 9, 14, 19, 18, 17, 12, 13,
] as const;

function buildRunicSweepCandidates(winningTileId: number): number[] {
  const candidates: number[] = [];
  const startIdx = (winningTileId * 7 + 3) % RUNIC_SWEEP_RING_ORDER.length;
  for (let step = 0; candidates.length < 4 && step < RUNIC_SWEEP_RING_ORDER.length; step += 1) {
    const candidate = RUNIC_SWEEP_RING_ORDER[(startIdx + step * 5) % RUNIC_SWEEP_RING_ORDER.length];
    if (candidate !== winningTileId && !candidates.includes(candidate)) {
      candidates.push(candidate);
    }
  }
  const winIdx = winningTileId - 1;
  const winCol = winIdx % 5;
  const nearNeighbor = winCol > 0 ? winningTileId - 1 : winningTileId + 1;
  if (
    nearNeighbor >= 1 &&
    nearNeighbor <= 25 &&
    nearNeighbor !== winningTileId &&
    !candidates.includes(nearNeighbor)
  ) {
    candidates.push(nearNeighbor);
  }
  return candidates.slice(0, 5);
}

function trimFixedDecimalText(value: string): string {
  return value.replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}

function formatTileAmountFixed(value: string): string | null {
  return formatDecimalTextFixed(value.trim(), 2);
}

function isPositiveFixedDecimalText(value: string | null): boolean {
  return value !== null && !/^0(?:\.0+)?$/.test(value);
}

function compactTileAmount(value: string): string {
  const fixed = formatTileAmountFixed(value);
  return fixed === null ? value : trimFixedDecimalText(fixed);
}

export function deriveMiningGridTilePresentation({
  displayAmount,
  users,
  hasMyBet,
  liveStateReady,
  coldBootDefaults,
}: {
  displayAmount: string;
  users: number;
  hasMyBet: boolean;
  liveStateReady: boolean;
  coldBootDefaults: boolean;
}) {
  const isLiveDisplayReady = liveStateReady || coldBootDefaults;
  const hasDisplayedStake =
    isPositiveFixedDecimalText(formatTileAmountFixed(displayAmount)) ||
    users > 0 ||
    hasMyBet;

  return {
    isLiveDisplayReady,
    compactAmount: isLiveDisplayReady ? compactTileAmount(displayAmount) : "...",
    hasDisplayedStake,
    showUserBadge: !isLiveDisplayReady || hasDisplayedStake,
    displayedUsers: isLiveDisplayReady
      ? hasDisplayedStake
        ? Math.max(users, 1)
        : 0
      : users,
  };
}

export function isMiningGridTileSelectable({
  liveStateReady,
  isRevealing,
  isAnalyzing,
}: {
  liveStateReady: boolean;
  isRevealing: boolean;
  isAnalyzing: boolean;
}) {
  // A quiet expired epoch is resolved atomically by the next bet, so analysis
  // state is deliberately not a selection blocker.
  void isAnalyzing;
  return liveStateReady && !isRevealing;
}

export function parseMiningGridTileId(value: string | undefined): number | null {
  const tileId = Number(value);
  return Number.isSafeInteger(tileId) && tileId >= 1 && tileId <= GRID_SIZE ? tileId : null;
}

function clampMiningGridTileId(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  return Math.min(GRID_SIZE, Math.max(1, Math.trunc(value)));
}

export type TileHeatTier = "neutral" | "cold" | "cool" | "warm" | "hot";

function computeNumericTileMultiplier({
  tilePool,
  totalFreshPool,
  rolloverAmount = 0,
  betPerTile = 10,
  hasMyBet = false,
  rewardShare = 0.94,
}: {
  tilePool: number;
  totalFreshPool: number;
  rolloverAmount?: number;
  betPerTile?: number;
  hasMyBet?: boolean;
  rewardShare?: number;
}): number | null {
  if (!Number.isFinite(totalFreshPool) || !Number.isFinite(rolloverAmount)) return null;
  if (totalFreshPool <= 0 && rolloverAmount <= 0) return null;
  const stake = Number.isFinite(betPerTile) && betPerTile > 0 ? betPerTile : 10;
  const incrementalStake = hasMyBet && tilePool > 0 ? 0 : stake;
  const projectedRewardPool = (totalFreshPool + incrementalStake) * rewardShare + Math.max(0, rolloverAmount);
  const projectedTilePool = Math.max(0, tilePool) + incrementalStake;
  if (projectedTilePool <= 0) return null;
  const multiplier = projectedRewardPool / projectedTilePool;
  if (!Number.isFinite(multiplier) || multiplier <= 0) return null;
  return multiplier;
}

function formatTileMultiplierDisplay(multiplier: number | null): string | null {
  if (multiplier === null) return null;
  if (multiplier >= 100) return "99+\u00d7";
  if (multiplier >= 10) return `${multiplier.toFixed(0)}\u00d7`;
  return `${multiplier.toFixed(1)}\u00d7`;
}

export function deriveTileMultiplierDisplay({
  tilePool,
  totalFreshPool,
  rolloverAmount = 0,
  betPerTile = 10,
  hasMyBet = false,
  rewardShare = 0.94,
}: {
  tilePool: number;
  totalFreshPool: number;
  rolloverAmount?: number;
  betPerTile?: number;
  hasMyBet?: boolean;
  rewardShare?: number;
}): string | null {
  const multiplier = computeNumericTileMultiplier({
    tilePool,
    totalFreshPool,
    rolloverAmount,
    betPerTile,
    hasMyBet,
    rewardShare,
  });
  return formatTileMultiplierDisplay(multiplier);
}

export function deriveTileHeatTier(
  tilePool: number,
  maxTilePool: number,
  hasPoolActivity: boolean,
): TileHeatTier {
  if (!hasPoolActivity || maxTilePool <= 0) return "neutral";
  if (tilePool <= 0) return "cold";
  const ratio = tilePool / maxTilePool;
  if (ratio <= 0.25) return "cool";
  if (ratio <= 0.6) return "warm";
  return "hot";
}

function buildTileAriaLabel({
  tileId,
  users,
  compactAmount,
  multiplierLabel,
  betPerTile,
  isSelected,
  hasMyBet,
  isWinner,
  isMyWin,
  isNearMiss,
  liveStateReady,
}: {
  tileId: number;
  users: number;
  compactAmount: string;
  multiplierLabel?: string | null;
  betPerTile?: number;
  isSelected: boolean;
  hasMyBet: boolean;
  isWinner: boolean;
  isMyWin: boolean;
  isNearMiss?: boolean;
  liveStateReady: boolean;
}) {
  const fragments = [`Tile ${tileId}`];

  if (liveStateReady) {
    fragments.push(`${users} players`, `${compactAmount} LINEA pooled`);
    if (multiplierLabel) {
      fragments.push(`${multiplierLabel} est. payout`);
    }
  } else {
    fragments.push("live state syncing");
  }

  if (isMyWin) fragments.push("your winning tile");
  else if (isWinner) fragments.push("winning tile");
  else if (isNearMiss) {
    fragments.push(hasMyBet ? "near-miss adjacent tile with your bet" : "near-miss adjacent tile");
  } else if (hasMyBet) {
    fragments.push("your bet is here");
  }

  if (isSelected && !isWinner) {
    fragments.push(
      typeof betPerTile === "number" && Number.isFinite(betPerTile) && betPerTile > 0
        ? `selected (${betPerTile} LINEA stake)`
        : "selected",
    );
  }
  return fragments.join(", ");
}

export function computeNextMiningGridTileId(tileId: number, key: string): number | null {
  const clamped = clampMiningGridTileId(tileId);
  const zeroIdx = clamped - 1;
  const row = Math.floor(zeroIdx / 5);
  const col = zeroIdx % 5;
  switch (key) {
    case "ArrowRight":
      return col < 4 ? clamped + 1 : clamped;
    case "ArrowLeft":
      return col > 0 ? clamped - 1 : clamped;
    case "ArrowDown":
      return row < 4 ? clamped + 5 : clamped;
    case "ArrowUp":
      return row > 0 ? clamped - 5 : clamped;
    case "Home":
      return 1;
    case "End":
      return GRID_SIZE;
    default:
      return null;
  }
}

interface MiningGridProps {
  tileViewData: Array<{
    tileId: number;
    users: number;
    poolDisplay: string;
    hasMyBet: boolean;
  }>;
  betPerTile?: number;
  rolloverAmount?: number;
  coldBootDefaults?: boolean;
  liveStateReady?: boolean;
  selectedTiles: number[];
  winningTileId: number | null;
  isRevealing: boolean;
  isAnalyzing: boolean;
  reducedMotion?: boolean;
  showSelection: boolean;
  onTileClick: (tileId: number) => void;
  recentWins?: RecentWin[];
  demoMode?: boolean;
}

function selectedTilesEqual(a: number[], b: number[]) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function tileRowsEqual(a: MiningGridProps["tileViewData"], b: MiningGridProps["tileViewData"]) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (
      left.tileId !== right.tileId ||
      left.users !== right.users ||
      left.poolDisplay !== right.poolDisplay ||
      left.hasMyBet !== right.hasMyBet
    ) {
      return false;
    }
  }
  return true;
}

function miningGridPropsEqual(prev: MiningGridProps, next: MiningGridProps) {
  return (
    prev.betPerTile === next.betPerTile &&
    prev.rolloverAmount === next.rolloverAmount &&
    prev.coldBootDefaults === next.coldBootDefaults &&
    prev.liveStateReady === next.liveStateReady &&
    prev.winningTileId === next.winningTileId &&
    prev.isRevealing === next.isRevealing &&
    prev.isAnalyzing === next.isAnalyzing &&
    prev.reducedMotion === next.reducedMotion &&
    prev.showSelection === next.showSelection &&
    prev.onTileClick === next.onTileClick &&
    prev.recentWins === next.recentWins &&
    prev.demoMode === next.demoMode &&
    selectedTilesEqual(prev.selectedTiles, next.selectedTiles) &&
    tileRowsEqual(prev.tileViewData, next.tileViewData)
  );
}

function MiningGridView({
  tileViewData,
  betPerTile = 10,
  rolloverAmount = 0,
  coldBootDefaults = false,
  liveStateReady = true,
  selectedTiles,
  winningTileId,
  isRevealing,
  isAnalyzing,
  reducedMotion = false,
  showSelection,
  onTileClick,
  recentWins = [],
  demoMode = false,
}: MiningGridProps) {
  const selectionSet = useMemo(
    () => (showSelection ? new Set(selectedTiles) : new Set<number>()),
    [showSelection, selectedTiles],
  );
  const gridRef = useRef<HTMLDivElement | null>(null);
  const tileButtonRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const gridHadFocusRef = useRef(false);
  const roundTransitionActive = isRevealing || isAnalyzing;
  const isGridSelectable = isMiningGridTileSelectable({ liveStateReady, isRevealing, isAnalyzing });

  const [focusedTileId, setFocusedTileId] = useState<number>(() =>
    selectedTiles.length > 0 ? clampMiningGridTileId(selectedTiles[0]) : 1,
  );
  const activeFocusedTileId = clampMiningGridTileId(focusedTileId);
  const { playTileNote, playRunicSweepStep, playStoneCrackCharge, playStoneShatter } = useSound();
  const [heatmapEnabled, setHeatmapEnabled] = useState(false);
  const [showConfetti, setShowConfetti] = useState(false);
  const [confettiIsMyWin, setConfettiIsMyWin] = useState(false);
  const [activeSweepTileId, setActiveSweepTileId] = useState<number | null>(null);
  const [trailSweepTileId, setTrailSweepTileId] = useState<number | null>(null);
  const [ignitingWinnerId, setIgnitingWinnerId] = useState<number | null>(null);
  const [lockedWinnerId, setLockedWinnerId] = useState<number | null>(null);
  const [shatterEvent, setShatterEvent] = useState<TileShatterEvent | null>(null);
  const [boardImpacting, setBoardImpacting] = useState(false);
  const shatterKeyRef = useRef(0);
  const selectionSetRef = useRef(selectionSet);
  selectionSetRef.current = selectionSet;
  const onTileClickRef = useRef(onTileClick);
  onTileClickRef.current = onTileClick;
  const isGridSelectableRef = useRef(isGridSelectable);
  isGridSelectableRef.current = isGridSelectable;
  const playTileNoteRef = useRef(playTileNote);
  playTileNoteRef.current = playTileNote;
  const paintDragRef = useRef<{
    active: boolean;
    dragging: boolean;
    mode: "add" | "remove";
    startTileId: number | null;
    visited: Set<number>;
    step: number;
    suppressClickUntil: number;
  }>({
    active: false,
    dragging: false,
    mode: "add",
    startTileId: null,
    visited: new Set(),
    step: 0,
    suppressClickUntil: 0,
  });

  const handleTileButtonRef = useCallback((tileId: number, node: HTMLButtonElement | null) => {
    if (node) {
      tileButtonRefs.current.set(tileId, node);
    } else {
      tileButtonRefs.current.delete(tileId);
    }
  }, []);

  const focusTileById = useCallback((targetTileId: number) => {
    const clamped = clampMiningGridTileId(targetTileId);
    setFocusedTileId(clamped);
    const button = tileButtonRefs.current.get(clamped);
    if (button && !button.disabled) {
      button.focus();
    } else {
      gridRef.current?.focus({ preventScroll: true });
    }
  }, []);

  const handleTileFocus = useCallback((tileId: number) => {
    gridHadFocusRef.current = true;
    setFocusedTileId(clampMiningGridTileId(tileId));
  }, []);

  const handleTileKeyDown = useCallback(
    (tileId: number, event: React.KeyboardEvent<HTMLButtonElement>) => {
      const nextTileId = computeNextMiningGridTileId(tileId, event.key);
      if (nextTileId === null) return;
      event.preventDefault();
      event.stopPropagation();
      focusTileById(nextTileId);
    },
    [focusTileById],
  );

  const handleGridGroupKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.target !== gridRef.current) return;
      const nextTileId = computeNextMiningGridTileId(activeFocusedTileId, event.key);
      if (nextTileId === null) return;
      event.preventDefault();
      focusTileById(nextTileId);
    },
    [activeFocusedTileId, focusTileById],
  );

  React.useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    const gridEl = gridRef.current;
    if (!gridEl) return;
    if (!isGridSelectable) {
      if (gridHadFocusRef.current && document.activeElement !== gridEl) {
        gridEl.focus({ preventScroll: true });
      }
      return;
    }
    if (gridHadFocusRef.current && document.activeElement === gridEl) {
      const targetBtn = tileButtonRefs.current.get(activeFocusedTileId);
      if (targetBtn && !targetBtn.disabled) {
        targetBtn.focus({ preventScroll: true });
      }
    }
  }, [activeFocusedTileId, isGridSelectable]);
  const { totalFreshPool, maxTilePool, minTilePool, tilePools } = useMemo(() => {
    const pools = TILE_INDICES.map((i) => safeParseFloat(tileViewData[i]?.poolDisplay ?? "0"));
    let total = 0;
    let maxPool = 0;
    let minPool = Number.POSITIVE_INFINITY;
    for (const value of pools) {
      total += value;
      if (value > maxPool) maxPool = value;
      if (value < minPool) minPool = value;
    }
    return {
      totalFreshPool: total,
      maxTilePool: maxPool,
      minTilePool: Number.isFinite(minPool) ? minPool : 0,
      tilePools: pools,
    };
  }, [tileViewData]);
  const hasPoolActivity = totalFreshPool > 0;
  const winningTileHasMyBet = useMemo(
    () => winningTileId !== null && Boolean(tileViewData.find((t) => t.tileId === winningTileId)?.hasMyBet),
    [tileViewData, winningTileId],
  );
  const nearMissTileSet = useMemo(() => {
    const set = new Set<number>();
    if (!isRevealing || winningTileId === null || winningTileId < 1 || winningTileId > 25) return set;
    const idx = winningTileId - 1;
    const row = Math.floor(idx / 5);
    const col = idx % 5;
    if (row > 0) set.add(winningTileId - 5);
    if (row < 4) set.add(winningTileId + 5);
    if (col > 0) set.add(winningTileId - 1);
    if (col < 4) set.add(winningTileId + 1);
    return set;
  }, [isRevealing, winningTileId]);
  const epochNumericSeed = useMemo(() => {
    const rawEpoch = recentWins[0]?.epoch;
    if (!rawEpoch) return 0;
    const parsed = Number.parseInt(String(rawEpoch), 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }, [recentWins]);

  useEffect(() => {
    if (!isRevealing || winningTileId === null) {
      setShowConfetti(false);
      setActiveSweepTileId(null);
      setTrailSweepTileId(null);
      setIgnitingWinnerId(null);
      setLockedWinnerId(null);
      setShatterEvent(null);
      setBoardImpacting(false);
      return;
    }

    if (reducedMotion) {
      setActiveSweepTileId(null);
      setTrailSweepTileId(null);
      setIgnitingWinnerId(null);
      setShatterEvent(null);
      setLockedWinnerId(winningTileId);
      setShowConfetti(winningTileHasMyBet);
      setConfettiIsMyWin(winningTileHasMyBet);
      if (winningTileHasMyBet) {
        dispatchKaelReaction({ kind: "win" });
      }
      return;
    }

    // Cinematic 3-act fracture choreography:
    // Act 1 (0..415ms): 5 sleek, soft golden focus highlights glide over intact stones (zero fake cracks!)
    // Act 2 (580..1140ms = 560ms): Spotlight dims the other 24 tiles; real winner illuminates with glowing fracture
    //   seams, escalates seismic shudder, spits rim sparks, and plays 560ms stone-crackle audio
    // Act 3 (1140..2460ms): Full dual-layer 3D rock & crystal explosion for BOTH Any Win (molten) & Your Win (geode),
    //   settling cleanly into one of 3 distinct molten or 3 symmetrical geode designs!
    setIgnitingWinnerId(null);
    setLockedWinnerId(null);
    setShatterEvent(null);
    setTrailSweepTileId(null);
    setShowConfetti(false);
    setBoardImpacting(false);

    const candidates = buildRunicSweepCandidates(winningTileId);
    const timers: number[] = [];
    const stepDelays = [0, 85, 180, 290, 415];

    candidates.forEach((tileId, idx) => {
      const delay = stepDelays[idx] ?? idx * 100;
      const timerId = window.setTimeout(() => {
        setTrailSweepTileId(idx > 0 ? candidates[idx - 1] ?? null : null);
        setActiveSweepTileId(tileId);
        playRunicSweepStep(idx, candidates.length + 1);
      }, delay);
      timers.push(timerId);
    });

    const lockDelay = (stepDelays[candidates.length - 1] ?? 415) + 165;
    const lockTimer = window.setTimeout(() => {
      setActiveSweepTileId(null);
      setTrailSweepTileId(null);
      setIgnitingWinnerId(winningTileId);
      playStoneCrackCharge();

      // Snapshot exact winning tile bounds in grid-local coordinates for dual-layer 3D debris shatter
      const gridEl = gridRef.current;
      const tileEl = tileButtonRefs.current.get(winningTileId);
      if (gridEl && tileEl) {
        const gRect = gridEl.getBoundingClientRect();
        const tRect = tileEl.getBoundingClientRect();
        shatterKeyRef.current += 1;
        setShatterEvent({
          key: shatterKeyRef.current,
          tileId: winningTileId,
          isMyWin: winningTileHasMyBet,
          rect: {
            x: tRect.left - gRect.left,
            y: tRect.top - gRect.top,
            width: tRect.width,
            height: tRect.height,
          },
        });
      }

      // Reveal winning painted stone right as the painted 3D rocks, crystals & smoke burst outward
      const revealTimer = window.setTimeout(() => {
        setIgnitingWinnerId(null);
        setLockedWinnerId(winningTileId);
        setBoardImpacting(true);
        setShowConfetti(winningTileHasMyBet);
        setConfettiIsMyWin(winningTileHasMyBet);
        playStoneShatter(winningTileHasMyBet);
        if (winningTileHasMyBet) {
          dispatchKaelReaction({ kind: "win" });
        }
        const calmTimer = window.setTimeout(() => setBoardImpacting(false), winningTileHasMyBet ? 420 : 340);
        const cleanupShatterTimer = window.setTimeout(() => setShatterEvent(null), 1600);
        timers.push(calmTimer, cleanupShatterTimer);
      }, SHATTER_IGNITION_MS);
      timers.push(revealTimer);
    }, lockDelay);
    timers.push(lockTimer);

    return () => {
      for (const id of timers) window.clearTimeout(id);
      setActiveSweepTileId(null);
      setTrailSweepTileId(null);
      setIgnitingWinnerId(null);
      setBoardImpacting(false);
    };
  }, [
    isRevealing,
    winningTileId,
    winningTileHasMyBet,
    reducedMotion,
    playRunicSweepStep,
    playStoneCrackCharge,
    playStoneShatter,
  ]);

  const revealVfxPreloadedRef = useRef(false);
  const veinVariantsPreloadedRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    // Eagerly preload only core above-the-fold tile states (~8 assets) so we stay well below
    // MAX_DECODED_SPRITES (96) on mount and avoid decoding 61 variants + shatter VFX upfront.
    const runCorePreload = () => {
      preloadRasterAssets([
        UI_ASSETS.tiles.base,
        UI_ASSETS.tiles.selected,
        UI_ASSETS.tiles.sweep,
        UI_ASSETS.tiles.veins,
        TILE_VEIN_MASKS[0],
        UI_ASSETS.tiles.resonant,
        UI_ASSETS.tiles.resonantPersonal,
      ]);
    };
    const idleApi = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof idleApi.requestIdleCallback === "function") {
      const idleId = idleApi.requestIdleCallback(runCorePreload, { timeout: 2000 });
      return () => idleApi.cancelIdleCallback?.(idleId);
    }
    const timerId = window.setTimeout(runCorePreload, 1200);
    return () => window.clearTimeout(timerId);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || veinVariantsPreloadedRef.current) return;
    if (!hasPoolActivity && selectedTiles.length === 0) return;
    veinVariantsPreloadedRef.current = true;
    preloadRasterAssets([
      ...TILE_VEIN_VARIANTS,
      ...TILE_VEIN_MASKS,
    ]);
  }, [hasPoolActivity, selectedTiles.length]);

  useEffect(() => {
    if (typeof window === "undefined" || revealVfxPreloadedRef.current) return;
    if (!isRevealing) return;
    revealVfxPreloadedRef.current = true;
    preloadRasterAssets([
      ...TILE_RESONANT_VARIANTS,
      ...TILE_RESONANT_MASKS,
      ...TILE_RESONANT_PERSONAL_VARIANTS,
      ...TILE_RESONANT_PERSONAL_MASKS,
      UI_ASSETS.tiles.vfxShatterAmber,
      UI_ASSETS.tiles.vfxShatterGeode,
      UI_ASSETS.tiles.vfxDustSmoke,
      ...UI_ASSETS.tiles.vfxRocks,
      UI_ASSETS.tiles.vfxCrystals.cyan1,
      UI_ASSETS.tiles.vfxCrystals.cyan2,
      UI_ASSETS.tiles.vfxCrystals.gold,
      UI_ASSETS.tiles.vfxCrystals.amber,
    ]);
    preloadShatterVfxAssets();
  }, [isRevealing]);

  useEffect(() => {
    const gridElement = gridRef.current;
    if (!gridElement) return;

    const applyPaintToTile = (tileId: number, mode: "add" | "remove") => {
      const currentlySelected = selectionSetRef.current.has(tileId);
      const shouldToggle =
        (mode === "add" && !currentlySelected) || (mode === "remove" && currentlySelected);
      if (!shouldToggle) return;
      onTileClickRef.current(tileId);
      playTileNoteRef.current(paintDragRef.current.step, mode === "remove");
      paintDragRef.current.step += 1;
    };

    const resolveTileButtonFromPoint = (clientX: number, clientY: number): HTMLButtonElement | null => {
      if (typeof document === "undefined" || typeof document.elementFromPoint !== "function") return null;
      const el = document.elementFromPoint(clientX, clientY);
      if (!(el instanceof Element)) return null;
      const btn = el.closest<HTMLButtonElement>("button[data-tile-id]");
      if (!btn || !gridElement.contains(btn) || btn.disabled) return null;
      return btn;
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (!isGridSelectableRef.current) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const tileButton = target.closest<HTMLButtonElement>("button[data-tile-id]");
      if (!tileButton || !gridElement.contains(tileButton) || tileButton.disabled) return;
      const tileId = parseMiningGridTileId(tileButton.dataset.tileId);
      if (tileId === null) return;

      paintDragRef.current.active = true;
      paintDragRef.current.dragging = false;
      paintDragRef.current.mode = selectionSetRef.current.has(tileId) ? "remove" : "add";
      paintDragRef.current.startTileId = tileId;
      paintDragRef.current.visited.clear();
      paintDragRef.current.step = 0;
    };

    let paintRafId = 0;
    let pendingPointerX = 0;
    let pendingPointerY = 0;

    const flushPendingPaint = () => {
      paintRafId = 0;
      const paint = paintDragRef.current;
      if (!paint.active || !isGridSelectableRef.current) return;

      const tileButton = resolveTileButtonFromPoint(pendingPointerX, pendingPointerY);
      if (!tileButton) return;
      const tileId = parseMiningGridTileId(tileButton.dataset.tileId);
      if (tileId === null) return;

      if (!paint.dragging) {
        if (tileId === paint.startTileId) return;
        paint.dragging = true;
        if (paint.startTileId !== null && !paint.visited.has(paint.startTileId)) {
          paint.visited.add(paint.startTileId);
          applyPaintToTile(paint.startTileId, paint.mode);
        }
      }

      if (!paint.visited.has(tileId)) {
        paint.visited.add(tileId);
        applyPaintToTile(tileId, paint.mode);
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      const paint = paintDragRef.current;
      if (!paint.active || !isGridSelectableRef.current) return;
      if (event.pointerType === "mouse" && (event.buttons & 1) === 0) {
        if (paintRafId !== 0) {
          window.cancelAnimationFrame(paintRafId);
          paintRafId = 0;
        }
        paint.active = false;
        paint.dragging = false;
        return;
      }

      pendingPointerX = event.clientX;
      pendingPointerY = event.clientY;
      if (paintRafId === 0) {
        paintRafId = window.requestAnimationFrame(flushPendingPaint);
      }
    };

    const endPaint = () => {
      if (paintRafId !== 0) {
        window.cancelAnimationFrame(paintRafId);
        paintRafId = 0;
      }
      const paint = paintDragRef.current;
      if (!paint.active) return;
      if (paint.dragging) {
        paint.suppressClickUntil = Date.now() + 280;
      }
      paint.active = false;
      paint.dragging = false;
      paint.startTileId = null;
      paint.visited.clear();
      paint.step = 0;
    };

    const handleGridClick = (event: MouseEvent) => {
      if (Date.now() < paintDragRef.current.suppressClickUntil) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) return;
      const tileButton = target.closest<HTMLButtonElement>("button[data-tile-id]");
      if (!tileButton || !gridElement.contains(tileButton) || tileButton.disabled) return;

      const tileId = parseMiningGridTileId(tileButton.dataset.tileId);
      if (tileId === null) return;
      const removing = selectionSetRef.current.has(tileId);
      const stepIdx = removing ? 0 : selectionSetRef.current.size;
      onTileClick(tileId);
      playTileNoteRef.current(stepIdx, removing);
    };

    gridElement.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("pointerup", endPaint);
    window.addEventListener("pointercancel", endPaint);
    gridElement.addEventListener("click", handleGridClick);
    return () => {
      if (paintRafId !== 0) window.cancelAnimationFrame(paintRafId);
      gridElement.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", endPaint);
      window.removeEventListener("pointercancel", endPaint);
      gridElement.removeEventListener("click", handleGridClick);
    };
  }, [onTileClick]);

  return (
    <div className="ore-board-shell relative mx-auto flex max-[639px]:aspect-[1/1.12] min-h-[23.5rem] flex-col overflow-visible sm:aspect-square sm:min-h-88 min-[900px]:aspect-auto min-[900px]:max-lg:h-[clamp(24rem,calc(100dvh-12.75rem),40rem)] lg:aspect-auto lg:h-full lg:w-full lg:max-w-none lg:min-h-[19.5rem] lg:max-h-[calc(100dvh-12.75rem)] w-full lg:pb-1">
      {/* Carved warm walnut & bronze ticker plaque replacing the old black bar */}
      <div className="relative z-10 mb-3.5 sm:mb-4 flex min-h-12 sm:h-9 shrink-0 items-center justify-between gap-1.5 sm:gap-2 overflow-hidden rounded-full pl-4 sm:pl-9 pr-2 sm:pr-4 py-1 drop-shadow-[0_4px_8px_rgba(0,0,0,0.52)]">
        <RasterLayer src={UI_ASSETS.header.panelTicker} fit="fill" />
        <div
          className="relative z-10 min-w-0 flex-1 rounded-full overflow-hidden"
          style={{
            maskImage: "linear-gradient(90deg, black 0%, black 88%, transparent 100%)",
            WebkitMaskImage: "linear-gradient(90deg, black 0%, black 88%, transparent 100%)",
          }}
        >
          <WinsTicker
            wins={recentWins}
            reducedMotion={reducedMotion}
            emptyLabel={demoMode ? "Demo Mode · Practice risk-free with 1,000 virtual LINEA" : undefined}
          />
        </div>
        {heatmapEnabled && (
          <div
            aria-label="Heatmap scale from low pool to high pool"
            className="relative z-10 hidden sm:inline-flex shrink-0 items-center gap-1.5 rounded-full border border-amber-200/20 bg-[#1a110b]/80 px-2.5 py-0.5 text-[11px] font-bold tracking-[0.03em] text-[#e6d5b8]"
          >
            <span className="text-cyan-300">Cold</span>
            <span
              aria-hidden="true"
              className="h-1.5 w-12 rounded-full"
              style={{ background: "linear-gradient(90deg, #22d3ee 0%, #818cf8 36%, #f59e0b 70%, #ef4444 100%)" }}
            />
            <span className="text-orange-300">Hot</span>
          </div>
        )}
        <button
          type="button"
          data-testid="mining-grid-heatmap-toggle"
          aria-pressed={heatmapEnabled}
          onClick={() => setHeatmapEnabled((current) => !current)}
          className={`lore-display lore-pressable group relative z-10 inline-flex shrink-0 items-center gap-2 max-[899px]:gap-1.5 rounded-full border px-2.5 py-0.5 max-[899px]:min-h-11 max-[899px]:px-2.5 text-[11px] font-bold uppercase tracking-[0.05em] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 ${
            heatmapEnabled
              ? "border-cyan-300/70 bg-cyan-950/80 text-cyan-100"
              : "border-amber-200/30 bg-[#2b1a10]/85 text-[#f3e6d0] hover:border-amber-200/55 hover:bg-[#3a2416]"
          }`}
        >
          <span>Heatmap</span>
          <span
            aria-hidden="true"
            className={`relative inline-flex h-3.5 w-6.5 items-center rounded-full border transition-colors duration-150 ${
              heatmapEnabled
                ? "border-cyan-300/70 bg-cyan-500/40"
                : "border-amber-200/35 bg-[#160d07]"
            }`}
          >
            <span
              className={`block h-2 w-2 rounded-full transition-transform duration-150 ${
                heatmapEnabled
                  ? "translate-x-3.5 bg-cyan-200"
                  : "translate-x-0.5 bg-[#d6be96] group-hover:bg-[#fff3db]"
              }`}
            />
          </span>
        </button>
      </div>
      <div
        ref={gridRef}
        role="group"
        aria-label="5 by 5 mining tile grid"
        tabIndex={-1}
        onFocusCapture={() => {
          gridHadFocusRef.current = true;
        }}
        onBlurCapture={(event) => {
          if (!isGridSelectable) return;
          const nextTarget = event.relatedTarget as Node | null;
          if (!nextTarget || !event.currentTarget.contains(nextTarget)) {
            gridHadFocusRef.current = false;
          }
        }}
        onKeyDown={handleGridGroupKeyDown}
        data-round-transition={roundTransitionActive ? "true" : undefined}
        className={`ore-grid relative z-10 grid min-h-0 flex-1 grid-cols-5 grid-rows-5 gap-2 sm:gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/75 rounded-xl select-none ${
          boardImpacting && !reducedMotion
            ? winningTileHasMyBet
              ? "lore-board-impact-epic"
              : "lore-board-impact"
            : ""
        }`}
      >
        {TILE_INDICES.map((i) => {
          const tile = tileViewData[i] ?? { tileId: i + 1, users: 0, poolDisplay: "0.00", hasMyBet: false };
          const tileId = tile.tileId;
          const tilePool = tilePools[i] ?? 0;
          const numericMultiplier = computeNumericTileMultiplier({
            tilePool,
            totalFreshPool,
            rolloverAmount,
            betPerTile,
            hasMyBet: tile.hasMyBet,
          });
          const multiplierLabel = formatTileMultiplierDisplay(numericMultiplier);

          // Relative normalization ensures a smooth, clear Cold -> Cool -> Warm -> Hot spread in both Live and Demo modes
          let heatTier: TileHeatTier = "neutral";
          let heatIntensity = 0;
          if (heatmapEnabled && hasPoolActivity && maxTilePool > 0) {
            if (minTilePool > 0 && maxTilePool > minTilePool) {
              const norm = (tilePool - minTilePool) / (maxTilePool - minTilePool);
              heatIntensity = norm;
              heatTier = norm <= 0.25 ? "cold" : norm <= 0.52 ? "cool" : norm <= 0.78 ? "warm" : "hot";
            } else {
              heatTier = deriveTileHeatTier(tilePool, maxTilePool, hasPoolActivity);
              heatIntensity = tilePool / maxTilePool;
            }
          }

          const effectiveLockedWinnerId =
            isRevealing && reducedMotion && winningTileId !== null ? winningTileId : lockedWinnerId;
          const isTileSelected = selectionSet.has(tileId);
          const isTileWinner = effectiveLockedWinnerId === tileId;
          return (
            <Tile
              key={tileId}
              tileId={tileId}
              epochNumericSeed={epochNumericSeed}
              isTabStop={tileId === activeFocusedTileId}
              onTileButtonRef={handleTileButtonRef}
              onTileFocus={handleTileFocus}
              onTileKeyDown={handleTileKeyDown}
              coldBootDefaults={coldBootDefaults}
              users={tile.users}
              displayAmount={liveStateReady || coldBootDefaults ? tile.poolDisplay : "..."}
              liveStateReady={liveStateReady}
              multiplierLabel={multiplierLabel}
              selectedStakeAmount={isTileSelected && !isTileWinner ? betPerTile : undefined}
              heatTier={heatTier}
              heatIntensity={heatIntensity}
              isWinner={isTileWinner}
              isIgnitingWinner={ignitingWinnerId === tileId}
              isNearMiss={effectiveLockedWinnerId !== null && nearMissTileSet.has(tileId)}
              isWinnerLocked={effectiveLockedWinnerId !== null || ignitingWinnerId !== null}
              isRunicSwept={activeSweepTileId === tileId}
              isSweepTrail={trailSweepTileId === tileId}
              isSelected={isTileSelected}
              hasMyBet={tile.hasMyBet}
              isRevealing={isRevealing}
              isAnalyzing={isAnalyzing}
              reducedMotion={reducedMotion}
            />
          );
        })}

        {/* 60fps Canvas2D Hand-Painted 3D Basalt Debris, Faceted Crystals & Volumetric Smoke Shatter */}
        <TileShatterCanvas event={shatterEvent} reducedMotion={reducedMotion} />
      </div>

      <Confetti active={showConfetti} isMyWin={confettiIsMyWin} reducedMotion={reducedMotion} />
    </div>
  );
}

export const MiningGrid = React.memo(MiningGridView, miningGridPropsEqual);

type TileVisualVariant = "resonant" | "sweep" | "veins" | "selected" | "base";

const TILE_VARIANT_ASSET: Record<TileVisualVariant, string> = {
  resonant: UI_ASSETS.tiles.resonant,
  sweep: UI_ASSETS.tiles.sweep,
  veins: UI_ASSETS.tiles.veins,
  selected: UI_ASSETS.tiles.selected,
  base: UI_ASSETS.tiles.base,
};

// Restrained perimeter thermal rim + bottom meter preserving bare carved basalt texture
const HEAT_TIER_STYLE: Record<
  TileHeatTier,
  { rimColor: string; innerGlow: string; barColor: string; barScale: number }
> = {
  neutral: { rimColor: "", innerGlow: "", barColor: "", barScale: 0 },
  cold: {
    rimColor: "rgba(56,189,248,0.52)",
    innerGlow: "rgba(14,116,144,0.22)",
    barColor: "#38bdf8",
    barScale: 0.24,
  },
  cool: {
    rimColor: "rgba(129,140,248,0.52)",
    innerGlow: "rgba(79,70,229,0.2)",
    barColor: "#818cf8",
    barScale: 0.48,
  },
  warm: {
    rimColor: "rgba(251,191,36,0.62)",
    innerGlow: "rgba(217,119,6,0.24)",
    barColor: "#f59e0b",
    barScale: 0.74,
  },
  hot: {
    rimColor: "rgba(249,115,22,0.78)",
    innerGlow: "rgba(234,88,12,0.34)",
    barColor: "#f97316",
    barScale: 0.96,
  },
};

const Tile = React.memo(function Tile({
  tileId,
  epochNumericSeed,
  isTabStop,
  onTileButtonRef,
  onTileFocus,
  onTileKeyDown,
  coldBootDefaults,
  users,
  displayAmount,
  liveStateReady,
  multiplierLabel,
  selectedStakeAmount,
  heatTier,
  heatIntensity,
  isWinner,
  isIgnitingWinner,
  isNearMiss,
  isWinnerLocked,
  isRunicSwept,
  isSweepTrail,
  isSelected,
  hasMyBet,
  isRevealing,
  isAnalyzing,
  reducedMotion,
}: {
  tileId: number;
  epochNumericSeed: number;
  isTabStop: boolean;
  onTileButtonRef: (tileId: number, node: HTMLButtonElement | null) => void;
  onTileFocus: (tileId: number) => void;
  onTileKeyDown: (tileId: number, event: React.KeyboardEvent<HTMLButtonElement>) => void;
  coldBootDefaults: boolean;
  users: number;
  displayAmount: string;
  liveStateReady: boolean;
  multiplierLabel: string | null;
  selectedStakeAmount?: number;
  heatTier: TileHeatTier;
  heatIntensity: number;
  isWinner: boolean;
  isIgnitingWinner: boolean;
  isNearMiss: boolean;
  isWinnerLocked: boolean;
  isRunicSwept: boolean;
  isSweepTrail: boolean;
  isSelected: boolean;
  hasMyBet: boolean;
  isRevealing: boolean;
  isAnalyzing: boolean;
  reducedMotion: boolean;
}) {
  const handleButtonRef = useCallback(
    (node: HTMLButtonElement | null) => {
      onTileButtonRef(tileId, node);
    },
    [onTileButtonRef, tileId],
  );
  const handleFocus = useCallback(() => {
    onTileFocus(tileId);
  }, [onTileFocus, tileId]);
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      onTileKeyDown(tileId, event);
    },
    [onTileKeyDown, tileId],
  );
  const isMyWin = isWinner && hasMyBet;
  const isNeutralWinner = isWinner && !hasMyBet;
  const { isLiveDisplayReady, compactAmount, hasDisplayedStake, showUserBadge, displayedUsers } = deriveMiningGridTilePresentation({
    displayAmount,
    users,
    hasMyBet,
    liveStateReady,
    coldBootDefaults,
  });
  const tileStakeFormatted = formatHubCompactAmount(compactAmount);
  const isDimEmptyTile =
    isLiveDisplayReady &&
    compactAmount === "0" &&
    !hasMyBet &&
    !isSelected &&
    !isWinner;
  const isActiveStakeTile = hasDisplayedStake && !isSelected && !hasMyBet && !isWinner;
  const ariaLabel = buildTileAriaLabel({
    tileId,
    users: displayedUsers,
    compactAmount,
    multiplierLabel,
    betPerTile: selectedStakeAmount,
    isSelected,
    hasMyBet,
    isWinner,
    isMyWin,
    isNearMiss,
    liveStateReady,
  });

  // Unified hand-painted stone lifecycle:
  // 1) Winner -> 1 of 3 molten fracture designs (`Any Win`) or 1 of 3 symmetrical crowned geodes (`Your Win`)
  // 2) Fracture buildup (`isIgnitingWinner`) -> glowing crack seams strictly on the REAL winning stone
  // 3) My placed bet -> 1 of 6 unified HUD-safe carved blue-fissure basalt stones (0 adjacent/diagonal repeats on 5x5)
  // 4) Selected -> pure raw cobalt-sapphire stone (`selected`)
  // 5) Default -> pure raw matte chiseled basalt (`base`) — search candidates stay intact with a sleek light halo!
  const visualVariant: TileVisualVariant = isWinner
    ? "resonant"
    : isIgnitingWinner && !reducedMotion
      ? "sweep"
      : hasMyBet
        ? "veins"
        : isSelected
          ? "selected"
          : "base";

  const baseGridVariant = VEIN_GRID_MAP[tileId - 1] ?? 0;
  const veinIdx =
    (baseGridVariant + epochNumericSeed * 4) % TILE_VEIN_VARIANTS.length;
  const veinMaskSrc = TILE_VEIN_MASKS[veinIdx] ?? TILE_VEIN_MASKS[0];
  const winVariantIdx = (tileId + epochNumericSeed) % TILE_RESONANT_PERSONAL_VARIANTS.length;
  const anyWinVariantIdx = (tileId + epochNumericSeed) % TILE_RESONANT_VARIANTS.length;
  const winMaskSrc = isMyWin
    ? (TILE_RESONANT_PERSONAL_MASKS[winVariantIdx] ?? TILE_RESONANT_PERSONAL_MASKS[0])
    : (TILE_RESONANT_MASKS[anyWinVariantIdx] ?? TILE_RESONANT_MASKS[0]);

  const tileAssetSrc = visualVariant === "veins"
    ? (TILE_VEIN_VARIANTS[veinIdx] ?? UI_ASSETS.tiles.veins)
    : visualVariant === "resonant"
      ? isMyWin
        ? (TILE_RESONANT_PERSONAL_VARIANTS[winVariantIdx] ?? UI_ASSETS.tiles.resonantPersonal)
        : (TILE_RESONANT_VARIANTS[anyWinVariantIdx] ?? UI_ASSETS.tiles.resonant)
      : TILE_VARIANT_ASSET[visualVariant];
  const tileFallbackSrc = visualVariant === "veins"
    ? UI_ASSETS.tiles.veins
    : visualVariant === "resonant" && isMyWin
      ? UI_ASSETS.tiles.resonant
      : visualVariant !== "base"
        ? UI_ASSETS.tiles.base
        : undefined;
  const isSelectable = isMiningGridTileSelectable({ liveStateReady, isRevealing, isAnalyzing });
  const selectedTiltDeg = tileId % 2 === 0 ? 2.4 : -2.4;
  const hoverTiltDeg = tileId % 2 === 0 ? 1.4 : -1.4;
  const showHeatmapOverlay =
    heatTier !== "neutral" && !isWinner && !isIgnitingWinner && !isRunicSwept && !isSelected && !hasMyBet;

  const stage3dRef = useRef<HTMLDivElement | null>(null);
  const hoverRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const enable3dHover = !reducedMotion && (hasMyBet || isSelected || isWinner);
  const handleTilePointerEnter = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (!enable3dHover || event.pointerType !== "mouse") return;
      const r = event.currentTarget.getBoundingClientRect();
      hoverRectRef.current = { left: r.left, top: r.top, width: r.width, height: r.height };
    },
    [enable3dHover],
  );
  const handleTilePointerMove = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (!enable3dHover || event.pointerType !== "mouse") return;
      const stage = stage3dRef.current;
      if (!stage) return;
      let rect = hoverRectRef.current;
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        const r = event.currentTarget.getBoundingClientRect();
        rect = { left: r.left, top: r.top, width: r.width, height: r.height };
        hoverRectRef.current = rect;
      }
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = (event.clientX - rect.left) / rect.width - 0.5;
      const ny = (event.clientY - rect.top) / rect.height - 0.5;
      // Write transform directly on stage (ZERO inherited CSS variables -> zero child style recalc!)
      stage.style.transform = `perspective(680px) rotateX(${(-ny * 12).toFixed(2)}deg) rotateY(${(nx * 16).toFixed(2)}deg)`;
    },
    [enable3dHover],
  );
  const handleTilePointerLeave = useCallback(() => {
    hoverRectRef.current = null;
    const stage = stage3dRef.current;
    if (!stage) return;
    stage.style.transform = "";
  }, []);

  const isDimmedLoser = isRevealing && isWinnerLocked && !isWinner && !isIgnitingWinner;
  const isLivingMyBet = hasMyBet && !isWinner && !isIgnitingWinner && !isDimmedLoser && !reducedMotion;
  const isStaticVeinMyBet = hasMyBet && !isWinner && !isIgnitingWinner && !isDimmedLoser && reducedMotion;
  const veinFlowADur = `${(2.5 + (tileId % 4) * 0.32).toFixed(2)}s`;
  const veinFlowADelay = `${-((tileId * 0.67) % 3.1).toFixed(2)}s`;

  let elevationClass = "z-0";
  let spriteShadowClass = "";
  if (isWinner) {
    elevationClass = "z-30";
    spriteShadowClass = isMyWin
      ? "drop-shadow-[0_10px_18px_rgba(251,191,36,0.44)]"
      : "drop-shadow-[0_8px_16px_rgba(245,158,11,0.44)]";
  } else if (isIgnitingWinner && !reducedMotion) {
    elevationClass = "z-30";
    spriteShadowClass = hasMyBet
      ? "drop-shadow-[0_0_20px_rgba(103,232,249,0.78)]"
      : "drop-shadow-[0_0_20px_rgba(249,115,22,0.8)]";
  } else if (isDimmedLoser) {
    elevationClass = isNearMiss ? "z-10" : "z-0";
    spriteShadowClass = "";
  } else if (isRunicSwept && !reducedMotion) {
    elevationClass = "z-20";
    spriteShadowClass = "drop-shadow-[0_6px_14px_rgba(254,240,138,0.4)]";
  } else if (isSweepTrail && !reducedMotion) {
    elevationClass = "z-10";
    spriteShadowClass = "";
  } else if (hasMyBet) {
    elevationClass = "z-20";
    spriteShadowClass = MY_BET_TILE_SHADOW;
  } else if (isSelected) {
    elevationClass = "z-20";
    spriteShadowClass = "";
  } else if (isSelectable) {
    elevationClass = "z-0 hover:z-20";
  }

  const faded = isDimmedLoser
    ? isNearMiss
      ? "brightness-[0.50] saturate-[0.52] pointer-events-none transition-[filter] duration-200"
      : "ore-tile-resolving-dim pointer-events-none"
    : "";
  const disabledClass = !isSelectable ? "cursor-not-allowed" : "cursor-pointer";

  const motionTarget = useMemo(() => {
    if (reducedMotion) return undefined;
    if (isWinner) {
      return isMyWin
        ? tileId <= 5
          ? TILE_MOTION_MY_WIN_TOP_ROW
          : TILE_MOTION_MY_WIN
        : TILE_MOTION_WINNER;
    }
    if (isIgnitingWinner) return TILE_MOTION_IGNITING;
    if (isRunicSwept) return { scale: 1.03, x: 0, y: -2.5, rotate: 0 };
    if (isSweepTrail) return { scale: 1.012, x: 0, y: -1, rotate: 0 };
    if (isSelected && !hasMyBet) return { scale: 1.035, x: 0, y: -3, rotate: selectedTiltDeg };
    if (hasMyBet) return TILE_MOTION_MY_BET;
    return TILE_MOTION_IDLE;
  }, [reducedMotion, isWinner, isMyWin, tileId, isIgnitingWinner, isRunicSwept, isSweepTrail, isSelected, hasMyBet, selectedTiltDeg]);

  const whileHoverTarget = useMemo(() => {
    if (reducedMotion || !isSelectable || isWinner || isIgnitingWinner) return undefined;
    return { scale: 1.05, y: -4, rotate: isSelected && !hasMyBet ? selectedTiltDeg * 1.15 : hoverTiltDeg };
  }, [reducedMotion, isSelectable, isWinner, isIgnitingWinner, isSelected, hasMyBet, selectedTiltDeg, hoverTiltDeg]);

  const springTransition = isIgnitingWinner && !reducedMotion
    ? TILE_IGNITION_TRANSITION
    : isWinner && !reducedMotion
      ? TILE_WIN_POP_TRANSITION
      : TILE_DEFAULT_SPRING;

  const spriteStyle: React.CSSProperties | undefined = useMemo(() => {
    if (isMyWin) return GEODE_CROWN_BOUNDS_STYLE;
    return undefined;
  }, [isMyWin]);

  return (
    <m.button
      ref={handleButtonRef}
      type="button"
      data-tile-id={tileId}
      data-tile-state={visualVariant}
      data-vein-variant={visualVariant === "veins" ? veinIdx + 1 : undefined}
      data-win-variant={isWinner ? (isMyWin ? winVariantIdx + 1 : anyWinVariantIdx + 1) : undefined}
      data-heat-tier={showHeatmapOverlay ? heatTier : undefined}
      disabled={!isSelectable}
      aria-disabled={!isSelectable || undefined}
      tabIndex={isSelectable ? (isTabStop ? 0 : -1) : undefined}
      onFocus={handleFocus}
      onKeyDown={handleKeyDown}
      onPointerEnter={handleTilePointerEnter}
      onPointerMove={handleTilePointerMove}
      onPointerLeave={handleTilePointerLeave}
      aria-label={ariaLabel}
      aria-pressed={isSelected && !isWinner}
      animate={motionTarget}
      whileHover={whileHoverTarget}
      whileTap={!reducedMotion && isSelectable ? TILE_WHILE_TAP : undefined}
      transition={springTransition}
      className={`ore-tile relative h-full w-full min-h-11 sm:min-h-0 overflow-visible border-0 bg-transparent group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 focus-visible:ring-offset-1 focus-visible:ring-offset-[#0d0c10] ${elevationClass} ${faded} ${disabledClass}`}
    >
      <div
        ref={stage3dRef}
        className={`relative h-full w-full overflow-visible ${enable3dHover ? "lore-tile-3d-stage" : ""} ${
          !isWinner && !hasMyBet ? "max-sm:rounded-[7px] max-sm:ring-1 max-sm:ring-amber-100/14 max-sm:shadow-[0_2px_6px_rgba(0,0,0,0.78)]" : ""
        }`}
      >
        {/* Subtle rotating warm golden sunburst rays strictly behind YOUR winning crown (0 filter blur!) */}
        {isMyWin && !reducedMotion && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-6 z-[-1] overflow-visible"
            style={{
              maskImage: "radial-gradient(circle, rgba(0,0,0,1) 24%, rgba(0,0,0,0) 70%)",
              WebkitMaskImage: "radial-gradient(circle, rgba(0,0,0,1) 24%, rgba(0,0,0,0) 70%)",
            }}
          >
            <div
              className="lore-geode-rays h-full w-full opacity-45"
              style={{
                background:
                  "repeating-conic-gradient(from 0deg, rgba(254,240,138,0.52) 0deg 8deg, transparent 10deg 22deg, rgba(251,191,36,0.4) 24deg 30deg, transparent 32deg 45deg)",
              }}
            />
          </div>
        )}

        {/* Living breathing soft radial backlight aura (zero blur-md filter cost!) */}
        {(isWinner || isIgnitingWinner) && !reducedMotion && (
          <div
            aria-hidden="true"
            className="lore-win-breathe pointer-events-none absolute -inset-3 z-0 rounded-2xl"
            style={{
              background: isMyWin || (isIgnitingWinner && hasMyBet)
                ? "radial-gradient(circle, rgba(251,191,36,0.42) 0%, rgba(34,211,238,0.24) 44%, rgba(0,0,0,0) 74%)"
                : "radial-gradient(circle, rgba(249,115,22,0.4) 0%, rgba(245,158,11,0.2) 48%, rgba(0,0,0,0) 72%)",
            }}
          />
        )}

        <RasterLayer
          src={tileAssetSrc}
          fallbackSrc={tileFallbackSrc}
          fit="fill"
          style={spriteStyle}
          className={spriteShadowClass}
        />

        {/* Sleek, restrained pale-gold focus halo on pre-win search candidates (NO fake cracks!) */}
        {(isRunicSwept || isSweepTrail) && !isWinner && !isIgnitingWinner && !reducedMotion && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-[2%] z-[7] rounded-[10px] transition-opacity duration-150 ${
              isRunicSwept
                ? "border border-amber-200/80 shadow-[inset_0_0_16px_rgba(254,240,138,0.24),0_0_16px_rgba(251,191,36,0.34)]"
                : "border border-amber-200/35 shadow-[inset_0_0_8px_rgba(254,240,138,0.1)]"
            }`}
            style={{
              background: isRunicSwept
                ? "radial-gradient(circle at 50% 45%, rgba(254,249,195,0.14) 0%, rgba(251,191,36,0.06) 58%, transparent 100%)"
                : "transparent",
            }}
          />
        )}

        {/* Static radiant cyan core fill strictly inside cracks when reducedMotion is enabled */}
        {isStaticVeinMyBet && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-[6]"
            style={{
              maskImage: `url(${veinMaskSrc})`,
              WebkitMaskImage: `url(${veinMaskSrc})`,
              maskSize: "100% 100%",
              WebkitMaskSize: "100% 100%",
              maskRepeat: "no-repeat",
              WebkitMaskRepeat: "no-repeat",
              background: "linear-gradient(135deg, rgba(34,211,238,0.82), rgba(103,243,255,0.92))",
              mixBlendMode: "screen",
            }}
          />
        )}

        {/* High-FPS single-layer flowing electric-aqua energy masked strictly inside carved fissures (0 live drop-shadow!) */}
        {isLivingMyBet && (
          <div
            aria-hidden="true"
            data-testid="tile-vein-flow"
            className="pointer-events-none absolute inset-0 z-[6] overflow-hidden"
            style={{
              maskImage: `url(${veinMaskSrc})`,
              WebkitMaskImage: `url(${veinMaskSrc})`,
              maskSize: "100% 100%",
              WebkitMaskSize: "100% 100%",
              maskRepeat: "no-repeat",
              WebkitMaskRepeat: "no-repeat",
            }}
          >
            <div
              className="lore-vein-flow-a absolute left-0 top-0 h-[200%] w-[200%]"
              style={
                {
                  "--vein-flow-a-dur": veinFlowADur,
                  animationDelay: veinFlowADelay,
                  backgroundImage:
                    "repeating-linear-gradient(122deg, rgba(2,132,199,0.22) 0%, rgba(14,165,233,0.62) 10%, rgba(56,224,255,0.96) 18%, rgba(236,254,255,1) 21.5%, rgba(34,211,238,0.72) 27.5%, rgba(2,132,199,0.18) 38%, rgba(2,132,199,0.22) 50%)",
                  mixBlendMode: "screen",
                } as React.CSSProperties
              }
            />
          </div>
        )}

        {/* Living emissive molten-gold (Any Win A5) or gold+cyan diamond-crown (Your Win D2) energy strictly inside carved fissures */}
        {isWinner && reducedMotion && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-[6]"
            style={{
              ...(isMyWin ? GEODE_CROWN_BOUNDS_STYLE : undefined),
              maskImage: `url(${winMaskSrc})`,
              WebkitMaskImage: `url(${winMaskSrc})`,
              maskSize: "100% 100%",
              WebkitMaskSize: "100% 100%",
              maskRepeat: "no-repeat",
              WebkitMaskRepeat: "no-repeat",
              background: isMyWin
                ? "linear-gradient(135deg, rgba(56,224,255,0.88), rgba(254,240,138,0.88))"
                : "linear-gradient(135deg, rgba(249,115,22,0.86), rgba(254,240,138,0.92))",
              mixBlendMode: "screen",
            }}
          />
        )}

        {isWinner && !reducedMotion && (
          <div
            aria-hidden="true"
            data-testid="tile-win-fissure-flow"
            className="lore-vein-core-pulse pointer-events-none absolute inset-0 z-[6] overflow-hidden"
            style={
              {
                ...(isMyWin ? GEODE_CROWN_BOUNDS_STYLE : undefined),
                "--vein-pulse-dur": isMyWin ? "2.1s" : "2.35s",
                maskImage: `url(${winMaskSrc})`,
                WebkitMaskImage: `url(${winMaskSrc})`,
                maskSize: "100% 100%",
                WebkitMaskSize: "100% 100%",
                maskRepeat: "no-repeat",
                WebkitMaskRepeat: "no-repeat",
              } as React.CSSProperties
            }
          >
            {/* Primary blazing surge traveling through carved winning fissures (200% seamless loop) */}
            <div
              className="lore-vein-flow-a absolute left-0 top-0 h-[200%] w-[200%]"
              style={
                {
                  "--vein-flow-a-dur": isMyWin ? "2.2s" : "2.45s",
                  backgroundImage: isMyWin
                    ? "repeating-linear-gradient(122deg, rgba(6,182,212,0.2) 0%, rgba(34,211,238,0.72) 10%, rgba(165,243,252,0.98) 18%, rgba(255,255,255,1) 21.5%, rgba(251,191,36,0.85) 28%, rgba(6,182,212,0.16) 38%, rgba(6,182,212,0.2) 50%)"
                    : "repeating-linear-gradient(122deg, rgba(194,65,12,0.22) 0%, rgba(249,115,22,0.72) 10%, rgba(251,191,36,0.98) 18%, rgba(255,253,228,1) 21.5%, rgba(245,158,11,0.78) 28%, rgba(194,65,12,0.16) 38%, rgba(194,65,12,0.22) 50%)",
                  mixBlendMode: "screen",
                } as React.CSSProperties
              }
            />
            {/* Opposing harmonic cross-wave illuminating horizontal, vertical & diagonal fractures + crown diamonds */}
            <div
              className="lore-vein-flow-b absolute left-0 top-0 h-[200%] w-[200%]"
              style={
                {
                  "--vein-flow-b-dur": isMyWin ? "3.2s" : "3.6s",
                  opacity: 0.84,
                  backgroundImage: isMyWin
                    ? "repeating-linear-gradient(35deg, rgba(245,158,11,0) 0%, rgba(251,191,36,0.68) 17%, rgba(254,249,195,0.95) 24%, rgba(56,224,255,0.42) 32%, rgba(245,158,11,0) 50%)"
                    : "repeating-linear-gradient(35deg, rgba(234,88,12,0) 0%, rgba(251,146,60,0.65) 17%, rgba(254,240,138,0.95) 24%, rgba(217,119,6,0.34) 32%, rgba(234,88,12,0) 50%)",
                  mixBlendMode: "screen",
                } as React.CSSProperties
              }
            />
          </div>
        )}

        {/* Silhouette-masked live metallic glint gliding across forged crown & bronze clasps */}
        {isWinner && !reducedMotion && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-[7] overflow-hidden"
            style={{
              ...(isMyWin ? GEODE_CROWN_BOUNDS_STYLE : undefined),
              maskImage: `url(${tileAssetSrc})`,
              WebkitMaskImage: `url(${tileAssetSrc})`,
              maskSize: "100% 100%",
              WebkitMaskSize: "100% 100%",
              maskRepeat: "no-repeat",
              WebkitMaskRepeat: "no-repeat",
            }}
          >
            <div
              className="lore-win-sheen-sweep absolute -inset-y-4 left-0 w-[40%]"
              style={{
                background: isMyWin
                  ? "linear-gradient(90deg, transparent 0%, rgba(255,252,224,0.28) 38%, rgba(165,243,252,0.34) 55%, rgba(251,191,36,0.26) 72%, transparent 100%)"
                  : "linear-gradient(90deg, transparent 0%, rgba(254,240,138,0.22) 45%, rgba(251,146,60,0.2) 65%, transparent 100%)",
                mixBlendMode: "screen",
              }}
            />
          </div>
        )}

      {/* Continuously rising embers (Any Win) or diamond-gold stardust motes (Your Win) */}
      {isWinner && !reducedMotion && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 overflow-visible">
          {(isMyWin ? WIN_MOTES : ANY_WIN_MOTES).map((mote) => (
            <span
              key={mote.id}
              className="lore-mote-rise absolute h-1.5 w-1.5 rounded-full"
              style={
                {
                  left: mote.left,
                  bottom: mote.bottom,
                  animationDelay: mote.delay,
                  background: `radial-gradient(circle, #ffffff 0%, ${mote.color} 60%, transparent 100%)`,
                  boxShadow: `0 0 8px ${mote.color}`,
                  "--mx": mote.mx,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      )}

      {/* Sleek perimeter thermal rim + bottom heat bar (keeps carved dark basalt clearly visible!) */}
      {showHeatmapOverlay && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-[4%] z-[5] overflow-hidden rounded-[9px] transition-opacity duration-200"
          style={{
            boxShadow: `inset 0 0 0 1.5px ${HEAT_TIER_STYLE[heatTier].rimColor}, inset 0 -10px 16px -6px ${HEAT_TIER_STYLE[heatTier].innerGlow}`,
            opacity: 0.82 + Math.min(0.18, heatIntensity * 0.18),
          }}
        >
          <span
            className="absolute bottom-0 left-0 h-[3px] w-full origin-left rounded-r-full transition-transform duration-200"
            style={{
              transform: `scaleX(${HEAT_TIER_STYLE[heatTier].barScale})`,
              backgroundColor: HEAT_TIER_STYLE[heatTier].barColor,
              boxShadow: `0 0 8px ${HEAT_TIER_STYLE[heatTier].barColor}`,
            }}
          />
        </div>
      )}

      <div
        className={`pointer-events-none absolute z-20 flex items-center justify-between gap-0.5 sm:gap-1 ${
          isWinner
            ? "inset-x-2.5 top-2.5 sm:inset-x-3 sm:top-3"
            : "inset-x-2 top-2 sm:inset-x-3.5 sm:top-3"
        }`}
      >
        <span className={`lore-nums lore-stone-text flex min-w-0 items-center gap-0.5 text-[10.5px] font-semibold leading-none sm:text-xs ${
          isMyWin
            ? "rounded-full bg-[#070b10]/78 px-1.5 py-[2px] text-[#fffef7] ring-1 ring-amber-200/30 shadow-[0_2px_6px_rgba(0,0,0,0.85)]"
            : isNeutralWinner
              ? "rounded-full bg-[#0d0906]/72 px-1.5 py-[2px] text-[#fffef7] ring-1 ring-amber-300/25 shadow-[0_2px_6px_rgba(0,0,0,0.85)]"
              : hasMyBet
                ? VEIN_CORNER_TEXT_CONTRAST
                : isSelected
                  ? "text-sky-100"
                  : isNearMiss
                    ? "text-[#d6c9b8]"
                    : isDimEmptyTile
                      ? "text-[#bfb4a8] group-hover:text-[#f3ece1]"
                      : "text-[#f3ece1]"
        }`}>
          #{tileId}
        </span>

        {showUserBadge && (
          <span
            className={`lore-nums lore-stone-text flex items-center gap-0.5 text-[10.5px] font-semibold leading-none sm:text-xs ${
              hasMyBet || isWinner ? "mr-1.5 mt-0.5 sm:mr-2 sm:mt-0.5" : ""
            } ${
              isMyWin
                ? "rounded-full bg-[#070b10]/78 px-1.5 py-[2px] text-[#fffef7] ring-1 ring-amber-200/30 shadow-[0_2px_6px_rgba(0,0,0,0.85)]"
                : isNeutralWinner
                  ? "rounded-full bg-[#0d0906]/72 px-1.5 py-[2px] text-[#fffef7] ring-1 ring-amber-300/25 shadow-[0_2px_6px_rgba(0,0,0,0.85)]"
                  : hasMyBet
                    ? VEIN_CORNER_TEXT_CONTRAST
                    : isSelected
                      ? "text-sky-100"
                      : isNearMiss
                        ? "text-[#cbbda9]"
                        : "text-[#d5c6b0]"
            }`}
          >
            <span>{isLiveDisplayReady ? displayedUsers : "-"}</span>
            <svg
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
              className={`h-2.5 w-2.5 sm:h-3 sm:w-3 ${isWinner || hasMyBet ? "drop-shadow-[0_1px_2px_rgba(0,0,0,0.96)]" : ""}`}
            >
              <path
                d="M8 8.167A2.417 2.417 0 1 0 8 3.333a2.417 2.417 0 0 0 0 4.834ZM3.833 12.667c0-1.61 1.94-2.917 4.167-2.917s4.167 1.306 4.167 2.917"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        )}
      </div>

      <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center px-1.5">
        <span
          title={tileStakeFormatted.isCompact ? tileStakeFormatted.exactWithUnit : undefined}
          className={`lore-hud-number lore-stone-text block max-w-full truncate text-center font-bold leading-none transition-colors duration-150 ${
            tileStakeFormatted.isCompact
              ? "text-[15.5px] sm:text-[1.45rem] lg:text-[1.58rem]"
              : "text-[17px] sm:text-[1.68rem] lg:text-[1.82rem]"
          } ${
          isMyWin
            ? "text-[#fffef7] [text-shadow:0_2px_6px_rgba(0,0,0,0.96),0_0_14px_rgba(8,6,4,0.92)]"
            : isNeutralWinner
              ? "text-[#fffef7] [text-shadow:0_2px_6px_rgba(0,0,0,0.96),0_0_14px_rgba(8,6,4,0.92)]"
              : hasMyBet
                ? "text-[#f6feff] [text-shadow:0_2px_5px_rgba(0,0,0,0.94),0_0_12px_rgba(45,212,191,0.22)]"
                : isSelected
                  ? "text-white"
                  : isNearMiss
                    ? "text-[#dfd4c4]"
                    : isDimEmptyTile
                      ? "text-[#9b9084] group-hover:text-[#dfd2be]"
                      : "text-[#f8f2e7] group-hover:text-white"
        }`}
        >
          {tileStakeFormatted.display}
        </span>
      </div>

      {isWinner ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-1 z-20 flex justify-center sm:bottom-1.5">
          <span
            className={`inline-flex max-w-[92%] p-[1.5px] ${
              isMyWin
                ? "-ml-[2px] bg-linear-to-b from-[#fef08a] via-[#d99b38] to-[#8a5514]"
                : "bg-linear-to-b from-[#fde68a] via-[#d99738] to-[#7c4a14]"
            }`}
            style={{ clipPath: PLAQUE_CHAMFER_CLIP }}
          >
            <span
              data-testid="tile-winner-badge"
              style={{ clipPath: PLAQUE_CHAMFER_CLIP }}
              className={`lore-display inline-flex items-center justify-center whitespace-nowrap pl-[calc(0.78rem+0.045em)] pr-[0.78rem] py-[3px] text-[9.5px] font-bold uppercase leading-none tracking-[0.045em] sm:pl-[calc(0.92rem+0.045em)] sm:pr-[0.92rem] sm:text-[10.5px] ${
                isMyWin
                  ? "bg-linear-to-b from-[#175e56] via-[#0d3a3a] to-[#082024] text-[#fff8dc]"
                  : "bg-linear-to-b from-[#2f1d0e] via-[#1c1108] to-[#120a04] text-[#fff6dc] [text-shadow:0_1px_2px_rgba(0,0,0,0.95)]"
              }`}
            >
              {isMyWin ? "You won" : "Win"}
            </span>
          </span>
        </div>
      ) : isRevealing && isNearMiss ? (
        <div className="pointer-events-none absolute inset-x-1 bottom-1.5 z-10 flex justify-center sm:inset-x-1.5 sm:bottom-2">
          <span
            data-testid="tile-near-miss-badge"
            className="lore-display inline-flex max-w-full items-center justify-center truncate whitespace-nowrap rounded-sm border border-[#6e5c45]/40 bg-[#14110e]/82 px-1.5 py-0.5 text-[9.5px] font-semibold leading-none tracking-[0.03em] text-[#bfb09b] sm:text-[10px]"
          >
            Near-miss
          </span>
        </div>
      ) : isLiveDisplayReady && multiplierLabel && !isWinner ? (
        <span
          data-testid="tile-multiplier"
          className={`pointer-events-none absolute bottom-3 right-3.5 z-10 lore-nums lore-stone-text text-[10.5px] font-semibold leading-none sm:bottom-3.5 sm:right-4 sm:text-xs ${
            showHeatmapOverlay && heatTier === "cold"
              ? "text-cyan-200"
              : showHeatmapOverlay && heatTier === "warm"
                ? "text-amber-200"
                : showHeatmapOverlay && heatTier === "hot"
                  ? "text-orange-200"
                  : hasMyBet
                    ? VEIN_CORNER_TEXT_CONTRAST
                    : isSelected
                      ? "text-sky-200"
                      : isActiveStakeTile
                        ? "text-[#e7dccb]"
                        : "text-[#cbbda9] group-hover:text-[#f3ece1]"
          }`}
        >
          {multiplierLabel}
        </span>
      ) : null}
      </div>
    </m.button>
  );
});

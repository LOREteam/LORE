"use client";

import React, { useCallback, useMemo, useRef, useState, useEffect } from "react";
import { m } from "motion/react";
import { formatDecimalTextFixed } from "../lib/balanceFormatting";
import { GRID_SIZE } from "../lib/constants";
import { formatHubCompactAmount } from "../lib/hubNumbers";
import { safeParseFloat } from "../lib/utils";
import type { RecentWin } from "../hooks/useRecentWins";
import { UI_ASSETS } from "../../config/uiAssets";
import { Confetti } from "./Confetti";
import { preloadRasterAssets, RasterLayer } from "./ui/RasterAsset";
import { WinsTicker } from "./WinsTicker";

const TILE_INDICES = Array.from({ length: GRID_SIZE }, (_, i) => i);

export const TILE_VEIN_VARIANTS = UI_ASSETS.tiles.veinVariants;

const VEIN_VARIANT_SHADOWS: readonly string[] = [
  "drop-shadow-[0_4px_10px_rgba(245,197,94,0.42)]",
  "drop-shadow-[0_4px_10px_rgba(56,217,228,0.40)]",
  "drop-shadow-[0_4px_10px_rgba(240,190,86,0.40)]",
  "drop-shadow-[0_4px_10px_rgba(45,212,191,0.40)]",
  "drop-shadow-[0_4px_10px_rgba(245,197,94,0.42)]",
  "drop-shadow-[0_4px_10px_rgba(56,217,228,0.40)]",
  "drop-shadow-[0_4px_10px_rgba(236,184,82,0.40)]",
  "drop-shadow-[0_4px_10px_rgba(56,217,228,0.40)]",
  "drop-shadow-[0_4px_10px_rgba(245,197,94,0.40)]",
  "drop-shadow-[0_4px_10px_rgba(45,212,191,0.40)]",
];

const TILE_MOTION_IDLE = { scale: 1, y: 0, rotate: 0 } as const;
const TILE_MOTION_WINNER = { scale: 1.05, y: -3, rotate: 0 } as const;
const TILE_WHILE_TAP = { scale: 0.96, y: 1 } as const;
const TILE_DEFAULT_SPRING = { type: "spring" as const, stiffness: 420, damping: 24, mass: 0.78 };
const TILE_VEIN_SPRINGS = Array.from({ length: 10 }, (_, idx) => ({
  type: "spring" as const,
  stiffness: 390 + (idx % 5) * 18,
  damping: 21 + (idx % 4) * 1.5,
  mass: 0.78,
}));

const VEIN_CORNER_TEXT_CONTRAST =
  "text-[#f4feff] [text-shadow:0_1px_2px_rgba(0,0,0,0.98),0_0_5px_rgba(6,10,14,0.96),0_0_10px_rgba(6,10,14,0.84)]";

const SHATTER_EMBERS: ReadonlyArray<{ tx: string; ty: string; delay: string; size: string }> = [
  { tx: "-44px", ty: "-38px", delay: "0ms", size: "h-2 w-2" },
  { tx: "46px", ty: "-34px", delay: "25ms", size: "h-2 w-2" },
  { tx: "-50px", ty: "12px", delay: "40ms", size: "h-1.5 w-1.5" },
  { tx: "52px", ty: "16px", delay: "15ms", size: "h-1.5 w-1.5" },
  { tx: "-32px", ty: "44px", delay: "55ms", size: "h-2 w-2" },
  { tx: "36px", ty: "42px", delay: "30ms", size: "h-2 w-2" },
  { tx: "4px", ty: "-50px", delay: "10ms", size: "h-1.5 w-1.5" },
  { tx: "-6px", ty: "48px", delay: "45ms", size: "h-1.5 w-1.5" },
];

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
  const [heatmapEnabled, setHeatmapEnabled] = useState(false);
  const [showConfetti, setShowConfetti] = useState(false);
  const [confettiIsMyWin, setConfettiIsMyWin] = useState(false);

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
  useEffect(() => {
    if (!isRevealing || winningTileId === null) {
      setShowConfetti(false);
      return;
    }
    setShowConfetti(winningTileHasMyBet);
    setConfettiIsMyWin(winningTileHasMyBet);
  }, [isRevealing, winningTileId, winningTileHasMyBet]);

  useEffect(() => {
    preloadRasterAssets([
      UI_ASSETS.tiles.base,
      UI_ASSETS.tiles.selected,
      UI_ASSETS.tiles.veins,
      UI_ASSETS.tiles.resonant,
      UI_ASSETS.tiles.resonantPersonal,
      ...TILE_VEIN_VARIANTS,
    ]);
  }, []);

  const epochNumericSeed = useMemo(() => {
    const rawEpoch = recentWins[0]?.epoch;
    if (!rawEpoch) return 0;
    const parsed = Number.parseInt(String(rawEpoch), 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }, [recentWins]);

  useEffect(() => {
    const gridElement = gridRef.current;
    if (!gridElement) return;

    const handleGridClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const tileButton = target.closest<HTMLButtonElement>("button[data-tile-id]");
      if (!tileButton || !gridElement.contains(tileButton) || tileButton.disabled) return;

      const tileId = parseMiningGridTileId(tileButton.dataset.tileId);
      if (tileId === null) return;
      onTileClick(tileId);
    };

    gridElement.addEventListener("click", handleGridClick);
    return () => {
      gridElement.removeEventListener("click", handleGridClick);
    };
  }, [onTileClick]);

  return (
    <div className="ore-board-shell relative mx-auto flex max-[639px]:aspect-[1/1.12] min-h-[23.5rem] flex-col overflow-visible sm:aspect-square sm:min-h-88 min-[900px]:aspect-auto min-[900px]:max-lg:h-[clamp(24rem,calc(100dvh-12.75rem),40rem)] lg:aspect-auto lg:h-full lg:w-full lg:max-w-none lg:min-h-[19.5rem] lg:max-h-[calc(100dvh-12.75rem)] w-full lg:pb-1">
      {/* Carved warm walnut & bronze ticker plaque replacing the old black bar */}
      <div className="relative z-10 mb-1.5 flex min-h-12 sm:h-9 shrink-0 items-center justify-between gap-1.5 sm:gap-2 overflow-hidden rounded-full pl-4 sm:pl-9 pr-2 sm:pr-4 py-1 drop-shadow-[0_4px_8px_rgba(0,0,0,0.52)]">
        <RasterLayer src={UI_ASSETS.header.panelTicker} fit="fill" />
        <div className="relative z-10 min-w-0 flex-1 rounded-full overflow-hidden">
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
        className="ore-grid relative z-10 grid min-h-0 flex-1 grid-cols-5 grid-rows-5 gap-2 sm:gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/75 rounded-xl"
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
              betPerTile={betPerTile}
              heatTier={heatTier}
              heatIntensity={heatIntensity}
              isWinner={winningTileId === tileId}
              isNearMiss={nearMissTileSet.has(tileId)}
              isSelected={selectionSet.has(tileId)}
              hasMyBet={tile.hasMyBet}
              isRevealing={isRevealing}
              isAnalyzing={isAnalyzing}
              reducedMotion={reducedMotion}
            />
          );
        })}
      </div>

      <Confetti active={showConfetti} isMyWin={confettiIsMyWin} reducedMotion={reducedMotion} />
    </div>
  );
}

export const MiningGrid = React.memo(MiningGridView, miningGridPropsEqual);

type TileVisualVariant = "resonant" | "veins" | "selected" | "base";

const TILE_VARIANT_ASSET: Record<TileVisualVariant, string> = {
  resonant: UI_ASSETS.tiles.resonant,
  veins: UI_ASSETS.tiles.veins,
  selected: UI_ASSETS.tiles.selected,
  base: UI_ASSETS.tiles.base,
};

// Restrained, single-axis thermal scale rendered cleanly on bare dark stone (zero rainbow clutter)
const HEAT_TIER_STYLE: Record<TileHeatTier, { wash: string; barColor: string; barScale: number }> = {
  neutral: { wash: "", barColor: "", barScale: 0 },
  cold: {
    wash: "linear-gradient(180deg, rgba(56,189,248,0.14) 0%, rgba(14,116,144,0.22) 100%)",
    barColor: "#38bdf8",
    barScale: 0.24,
  },
  cool: {
    wash: "linear-gradient(180deg, rgba(129,140,248,0.10) 0%, rgba(79,70,229,0.16) 100%)",
    barColor: "#818cf8",
    barScale: 0.48,
  },
  warm: {
    wash: "linear-gradient(180deg, rgba(251,191,36,0.14) 0%, rgba(217,119,6,0.24) 100%)",
    barColor: "#f59e0b",
    barScale: 0.74,
  },
  hot: {
    wash: "linear-gradient(180deg, rgba(249,115,22,0.22) 0%, rgba(194,65,12,0.34) 100%)",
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
  betPerTile,
  heatTier,
  heatIntensity,
  isWinner,
  isNearMiss,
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
  betPerTile?: number;
  heatTier: TileHeatTier;
  heatIntensity: number;
  isWinner: boolean;
  isNearMiss: boolean;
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
    betPerTile,
    isSelected,
    hasMyBet,
    isWinner,
    isMyWin,
    isNearMiss,
    liveStateReady,
  });

  // Strict 4-state identical-silhouette runestone lifecycle:
  // 1) Winner -> wide rectangular dark stone cracking with molten yellow-orange magma (`resonant`)
  // 2) My placed bet (`hasMyBet`) -> identical rectangular stone with electric blue-cyan cracks (`veins`)
  // 3) Selected before placing bet (`isSelected`) -> identical rectangular stone shifted to deep cool steel-blue + slight tilt (`selected`)
  // 4) Default -> calm solid dark grey/charcoal carved rectangular stone (`base`)
  const visualVariant: TileVisualVariant = isWinner
    ? "resonant"
    : hasMyBet
      ? "veins"
      : isSelected
        ? "selected"
        : "base";

  const veinIdx = ((tileId * 7 + epochNumericSeed) % 10);
  const tileAssetSrc = visualVariant === "veins"
    ? (TILE_VEIN_VARIANTS[veinIdx] ?? UI_ASSETS.tiles.veins)
    : visualVariant === "resonant" && isMyWin
      ? UI_ASSETS.tiles.resonantPersonal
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
  const veinRotateDeg = ((veinIdx % 5) - 2) * 0.45;
  const veinScale = 1.022 + (veinIdx % 3) * 0.004;
  const veinLiftY = -2 - (veinIdx % 2) * 0.5;
  const showHeatmapOverlay = heatTier !== "neutral" && !isWinner && !isSelected && !hasMyBet;

  let elevationClass = "z-0";
  let spriteShadowClass = "drop-shadow-[0_6px_8px_rgba(0,0,0,0.72)]";
  if (isWinner) {
    elevationClass = "z-30";
    spriteShadowClass = isMyWin
      ? "drop-shadow-[0_10px_18px_rgba(245,158,11,0.68)]"
      : "drop-shadow-[0_10px_18px_rgba(249,115,22,0.68)]";
  } else if (hasMyBet) {
    elevationClass = "z-20";
    spriteShadowClass =
      VEIN_VARIANT_SHADOWS[veinIdx] ??
      "drop-shadow-[0_8px_12px_rgba(0,0,0,0.72)]";
  } else if (isSelected) {
    elevationClass = "z-20";
    spriteShadowClass = "drop-shadow-[0_10px_16px_rgba(96,165,250,0.42)]";
  } else if (isNearMiss) {
    elevationClass = "z-10";
    spriteShadowClass = "drop-shadow-[0_8px_14px_rgba(251,191,36,0.35)]";
  } else if (isSelectable) {
    elevationClass = "z-0 hover:z-20";
  }

  const faded = isRevealing && !isWinner && !isNearMiss
    ? "ore-tile-resolving-dim pointer-events-none"
    : "";
  const disabledClass = !isSelectable ? "cursor-not-allowed" : "cursor-pointer";

  const motionTarget = useMemo(() => {
    if (reducedMotion) return undefined;
    if (isWinner) return TILE_MOTION_WINNER;
    if (isSelected && !hasMyBet) return { scale: 1.035, y: -3, rotate: selectedTiltDeg };
    if (hasMyBet) return { scale: veinScale, y: veinLiftY, rotate: veinRotateDeg };
    return TILE_MOTION_IDLE;
  }, [reducedMotion, isWinner, isSelected, hasMyBet, selectedTiltDeg, veinScale, veinLiftY, veinRotateDeg]);

  const whileHoverTarget = useMemo(() => {
    if (reducedMotion || !isSelectable || isWinner) return undefined;
    return { scale: 1.05, y: -4, rotate: isSelected && !hasMyBet ? selectedTiltDeg * 1.15 : hoverTiltDeg };
  }, [reducedMotion, isSelectable, isWinner, isSelected, hasMyBet, selectedTiltDeg, hoverTiltDeg]);

  const springTransition = hasMyBet && !reducedMotion
    ? (TILE_VEIN_SPRINGS[veinIdx] ?? TILE_DEFAULT_SPRING)
    : TILE_DEFAULT_SPRING;

  return (
    <m.button
      ref={handleButtonRef}
      type="button"
      data-tile-id={tileId}
      data-tile-state={visualVariant}
      data-vein-variant={visualVariant === "veins" ? veinIdx + 1 : undefined}
      data-heat-tier={showHeatmapOverlay ? heatTier : undefined}
      disabled={!isSelectable}
      aria-disabled={!isSelectable || undefined}
      tabIndex={isSelectable ? (isTabStop ? 0 : -1) : undefined}
      onFocus={handleFocus}
      onKeyDown={handleKeyDown}
      aria-label={ariaLabel}
      aria-pressed={isSelected && !isWinner}
      animate={motionTarget}
      whileHover={whileHoverTarget}
      whileTap={!reducedMotion && isSelectable ? TILE_WHILE_TAP : undefined}
      transition={springTransition}
      className={`ore-tile relative h-full w-full min-h-0 overflow-visible border-0 bg-transparent group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 focus-visible:ring-offset-1 focus-visible:ring-offset-[#0d0c10] ${elevationClass} ${faded} ${disabledClass}`}
    >
      {/* Crisp molten amber / imperial gold pulse ring & embers on rectangular winning stone */}
      {isWinner && !reducedMotion && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 overflow-visible">
          <span
            className={`animate-shatter-ring absolute inset-1 rounded-xl border-2 ${
              isMyWin
                ? "border-yellow-200/90 shadow-[0_0_22px_rgba(250,204,21,0.78)]"
                : "border-amber-300/85 shadow-[0_0_20px_rgba(249,115,22,0.75)]"
            }`}
          />
          {SHATTER_EMBERS.map((ember, idx) => (
            <span
              key={idx}
              className={`animate-shatter-ember absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ${
                isMyWin
                  ? "bg-yellow-200 shadow-[0_0_8px_#facc15]"
                  : "bg-amber-300 shadow-[0_0_8px_#f59e0b]"
              } ${ember.size}`}
              style={
                {
                  "--tx": ember.tx,
                  "--ty": ember.ty,
                  animationDelay: ember.delay,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      )}

      <RasterLayer
        src={tileAssetSrc}
        fallbackSrc={tileFallbackSrc}
        fit="fill"
        className={spriteShadowClass}
      />

      {/* Clean, calm inside-stone Heatmap tint + sleek thin bottom intensity bar */}
      {showHeatmapOverlay && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-[5%] z-[5] overflow-hidden rounded-[9px] transition-opacity duration-200"
          style={{
            background: HEAT_TIER_STYLE[heatTier].wash,
            opacity: 0.78 + Math.min(0.22, heatIntensity * 0.22),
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
        className={`pointer-events-none absolute z-10 flex items-center justify-between gap-0.5 sm:gap-1 ${
          isWinner
            ? "inset-x-2.5 top-2.5 sm:inset-x-5 sm:top-4"
            : "inset-x-1.5 top-1.5 sm:inset-x-4 sm:top-3.5"
        }`}
      >
        <span className={`lore-nums lore-stone-text flex min-w-0 items-center gap-0.5 text-[10.5px] font-semibold leading-none sm:text-xs ${
          isMyWin
            ? "text-amber-50 [text-shadow:0_1px_2px_rgba(0,0,0,0.98),0_0_6px_rgba(6,10,14,0.96)]"
            : isNeutralWinner
              ? "text-amber-50 [text-shadow:0_1px_2px_rgba(0,0,0,0.98),0_0_6px_rgba(6,10,14,0.96)]"
              : hasMyBet
                ? VEIN_CORNER_TEXT_CONTRAST
                : isSelected
                  ? "text-sky-100"
                  : isNearMiss
                    ? "text-amber-100"
                    : isDimEmptyTile
                      ? "text-[#bfb4a8] group-hover:text-[#f3ece1]"
                      : "text-[#f3ece1]"
        }`}>
          #{tileId}
        </span>

        {showUserBadge && (
          <span
            className={`lore-nums lore-stone-text flex items-center gap-0.5 text-[10.5px] font-semibold leading-none sm:text-xs ${
              isMyWin
                ? "text-amber-50 [text-shadow:0_1px_2px_rgba(0,0,0,0.98),0_0_6px_rgba(6,10,14,0.96)]"
                : isNeutralWinner
                  ? "text-amber-100 [text-shadow:0_1px_2px_rgba(0,0,0,0.98),0_0_6px_rgba(6,10,14,0.96)]"
                  : hasMyBet
                    ? VEIN_CORNER_TEXT_CONTRAST
                    : isSelected
                      ? "text-sky-100"
                      : isNearMiss
                        ? "text-amber-200"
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
                    ? "text-amber-100"
                    : isDimEmptyTile
                      ? "text-[#9b9084] group-hover:text-[#dfd2be]"
                      : "text-[#f8f2e7] group-hover:text-white"
        }`}
        >
          {tileStakeFormatted.display}
        </span>
      </div>

      {isWinner ? (
        <div className="pointer-events-none absolute inset-x-1 bottom-2 z-10 flex justify-center sm:inset-x-1.5 sm:bottom-2.5">
          <span
            data-testid="tile-winner-badge"
            className={`lore-display inline-flex max-w-full items-center justify-center truncate whitespace-nowrap rounded-md border px-2 py-0.5 text-[10.5px] font-bold uppercase leading-none tracking-[0.05em] shadow-[0_2px_8px_rgba(0,0,0,0.85)] sm:text-[11px] ${
              isMyWin
                ? "border-emerald-300/80 bg-[#082419]/92 text-emerald-100"
                : "border-amber-200/80 bg-[#1a1007]/92 text-amber-100"
            }`}
          >
            {isMyWin ? "You won" : "Win"}
          </span>
        </div>
      ) : isRevealing && isNearMiss ? (
        <div className="pointer-events-none absolute inset-x-1 bottom-2 z-10 flex justify-center sm:inset-x-1.5 sm:bottom-2.5">
          <span
            data-testid="tile-near-miss-badge"
            className="lore-display inline-flex max-w-full items-center justify-center truncate whitespace-nowrap rounded-md border border-amber-300/45 bg-amber-950/75 px-1.5 py-0.5 text-[10.5px] font-semibold leading-none tracking-[0.02em] text-amber-100 sm:text-[11px]"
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
    </m.button>
  );
});

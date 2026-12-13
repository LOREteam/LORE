"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { getAddress } from "viem";
import {
  getDepositLifetimeStatsSnapshot,
  subscribeDepositLifetimeStats,
  type DepositEntry,
  type DepositLifetimeStats,
} from "./useDepositHistory";
import { APP_CHAIN_ID, CONTRACT_ADDRESS } from "../lib/constants";
import {
  getAchievementIconSrc,
  getHighestAchievementTitle,
  saveWalletChatBadge,
} from "../components/analytics/analyticsAchievements";

export const ACHIEVEMENT_UNLOCKED_EVENT = "lore:achievement-unlocked";

const ACHIEVEMENTS_VERSION = "v3";
const ACHIEVEMENTS_CLEANUP_FLAG = "lore:achievements:cleanup:v3:done";

export interface AchievementStats {
  depositsCount: number;
  totalDeposited: number;
  maxSingleBet: number;
  maxEpochSpend: number;
  totalTilesPicked: number;
  uniqueTilesCount: number;
  multiTileBets: number;
  uniqueEpochsCount: number;
  winsCount: number;
  maxReward: number;
  lossesCount: number;
  maxWinStreak: number;
  firstBetWon: boolean;
  maxRewardToEpochBetRatio: number;
}

interface PersistedAchievements {
  unlockedAt: Record<string, string>;
}

interface AchievementDefinition {
  id: string;
  title: string;
  description: string;
  icon: string;
  iconSrc?: string;
  progress: (stats: AchievementStats) => string;
  unlocked: (stats: AchievementStats) => boolean;
}

export type AchievementCard<TRarity extends string = string> = Omit<AchievementDefinition, "unlocked" | "iconSrc"> & {
  iconSrc: string;
  rarity: TRarity;
  unlocked: boolean;
  unlockedAt: string | null;
  progressLabel: string;
  progressCurrent: number;
  progressTarget: number;
  progressPct: number;
};

interface UseAnalyticsAchievementsOptions<TRarity extends string> {
  walletAddress?: string;
  deposits: DepositEntry[] | null;
  totalDeposited: number;
  serverFirstBetWon?: boolean;
  lifetimeStats?: DepositLifetimeStats | null;
  isHistoryTruncated?: boolean;
  definitions: AchievementDefinition[];
  rarityById: Record<string, TRarity>;
  defaultRarity: TRarity;
}

const DEPOSIT_WINDOW_TRUNCATION_THRESHOLD = 5000;

function countTileMaskBits(mask: number): number {
  let bits = 0;
  let value = mask >>> 0;
  while (value !== 0) {
    bits += value & 1;
    value >>>= 1;
  }
  return Math.min(25, bits);
}

export function computeAchievementStats({
  deposits,
  totalDeposited,
  serverFirstBetWon = false,
  lifetimeStats = null,
  isHistoryTruncated,
}: {
  deposits: DepositEntry[] | null;
  totalDeposited: number;
  serverFirstBetWon?: boolean;
  lifetimeStats?: DepositLifetimeStats | null;
  isHistoryTruncated?: boolean;
}): AchievementStats {
  const list = deposits ?? [];
  const tileSet = new Set<number>();
  let windowTilesMask = 0;
  const epochSet = new Set<string>();
  const resolvedEpochSet = new Set<string>();
  const epochUniqueTiles = new Map<string, Set<number>>();
  const epochSpend = new Map<string, number>();
  const epochWon = new Set<string>();
  const epochReward = new Map<string, number>();
  let maxSingleBet = 0;
  let maxEpochSpend = 0;
  let totalTilesPicked = 0;
  let multiTileBets = 0;

  for (const deposit of list) {
    epochSet.add(deposit.epoch);
    if (deposit.winningTile !== null) {
      resolvedEpochSet.add(deposit.epoch);
    }

    const depositAmounts =
      Array.isArray(deposit.amounts) && deposit.amounts.length > 0
        ? deposit.amounts
        : deposit.tileIds.length > 0
          ? deposit.tileIds.map(() => deposit.amountNum / deposit.tileIds.length)
          : [];

    for (const amount of depositAmounts) {
      if (Number.isFinite(amount) && amount > 0) {
        maxSingleBet = Math.max(maxSingleBet, amount);
      }
    }

    const nextEpochAmount = (epochSpend.get(deposit.epoch) ?? 0) + deposit.amountNum;
    epochSpend.set(deposit.epoch, nextEpochAmount);
    maxEpochSpend = Math.max(maxEpochSpend, nextEpochAmount);
    totalTilesPicked += deposit.tileIds.length;
    if (deposit.tileIds.length > 1) multiTileBets += 1;
    for (const tileId of deposit.tileIds) {
      tileSet.add(tileId);
      if (Number.isInteger(tileId) && tileId >= 1 && tileId <= 25) {
        windowTilesMask |= 1 << (tileId - 1);
      }
    }
    const epochTiles = epochUniqueTiles.get(deposit.epoch) ?? new Set<number>();
    for (const tileId of deposit.tileIds) epochTiles.add(tileId);
    epochUniqueTiles.set(deposit.epoch, epochTiles);

    const isWinningDeposit = deposit.winningTile !== null && deposit.tileIds.includes(deposit.winningTile);
    if (isWinningDeposit) {
      epochWon.add(deposit.epoch);
    }
    // Attribute only pure winning-tile payouts (never Near-Miss rebates), summing across multiple txs in an epoch.
    const pureWinPayout =
      deposit.winReward !== undefined
        ? deposit.winReward
        : isWinningDeposit
          ? deposit.reward
          : null;
    if (pureWinPayout !== null && pureWinPayout > 0) {
      epochReward.set(deposit.epoch, (epochReward.get(deposit.epoch) ?? 0) + pureWinPayout);
    }
  }

  let maxReward = 0;
  let maxRewardToEpochBetRatio = 0;
  for (const [epoch, reward] of epochReward) {
    maxReward = Math.max(maxReward, reward);
    const epochBet = epochSpend.get(epoch) ?? 1;
    if (epochBet > 0) {
      maxRewardToEpochBetRatio = Math.max(maxRewardToEpochBetRatio, reward / epochBet);
    }
  }

  const winsCount = epochWon.size;
  let lossesCount = 0;
  for (const epoch of resolvedEpochSet) {
    if (!epochWon.has(epoch)) lossesCount += 1;
  }

  const sortedEpochs = [...epochSet].sort(compareAchievementEpochs);
  let maxWinStreak = 0;
  let currentStreak = 0;
  for (const epoch of sortedEpochs) {
    // Skip unresolved/live epochs so an in-progress round does not break an active win streak.
    if (!resolvedEpochSet.has(epoch)) continue;
    const uniqueTilesInEpoch = epochUniqueTiles.get(epoch)?.size ?? 0;
    const isPrecisionRound = uniqueTilesInEpoch > 0 && uniqueTilesInEpoch <= 4;
    if (isPrecisionRound && epochWon.has(epoch)) {
      currentStreak += 1;
      maxWinStreak = Math.max(maxWinStreak, currentStreak);
    } else {
      currentStreak = 0;
    }
  }

  const truncated = isHistoryTruncated ?? list.length >= DEPOSIT_WINDOW_TRUNCATION_THRESHOLD;
  const earliestDeposit = list.toSorted(compareAchievementDepositOrder)[0];
  let firstBetWon: boolean;
  if (lifetimeStats && lifetimeStats.firstBetWon !== null) {
    firstBetWon = lifetimeStats.firstBetWon;
  } else if (serverFirstBetWon) {
    firstBetWon = true;
  } else if (!truncated && earliestDeposit) {
    firstBetWon =
      earliestDeposit.winningTile !== null &&
      earliestDeposit.tileIds.includes(earliestDeposit.winningTile);
  } else {
    firstBetWon = false;
  }

  if (lifetimeStats) {
    const mergedTotalTiles = Math.max(lifetimeStats.totalTilesPicked, totalTilesPicked);
    return {
      depositsCount: mergedTotalTiles,
      totalDeposited: Math.max(lifetimeStats.totalDeposited, totalDeposited),
      maxSingleBet: Math.max(lifetimeStats.maxSingleBet, maxSingleBet),
      maxEpochSpend: Math.max(lifetimeStats.maxEpochSpend, maxEpochSpend),
      totalTilesPicked: mergedTotalTiles,
      uniqueTilesCount: Math.max(
        tileSet.size,
        countTileMaskBits(lifetimeStats.uniqueTilesMask | windowTilesMask),
      ),
      multiTileBets: Math.max(lifetimeStats.multiTileBets, multiTileBets),
      uniqueEpochsCount: Math.max(lifetimeStats.uniqueEpochsCount, epochSet.size),
      winsCount: Math.max(lifetimeStats.winsCount, winsCount),
      maxReward: Math.max(lifetimeStats.maxReward, maxReward),
      lossesCount: Math.max(lifetimeStats.lossesCount, lossesCount),
      maxWinStreak: Math.max(lifetimeStats.maxWinStreak, maxWinStreak),
      firstBetWon,
      maxRewardToEpochBetRatio: Math.max(
        lifetimeStats.maxRewardToEpochBetRatio,
        maxRewardToEpochBetRatio,
      ),
    };
  }

  return {
    depositsCount: totalTilesPicked,
    totalDeposited,
    maxSingleBet,
    maxEpochSpend,
    totalTilesPicked,
    uniqueTilesCount: tileSet.size,
    multiTileBets,
    uniqueEpochsCount: epochSet.size,
    winsCount,
    maxReward,
    lossesCount,
    maxWinStreak,
    firstBetWon,
    maxRewardToEpochBetRatio,
  };
}

function parseProgressPart(value: string): number {
  const match = value.match(/^([0-9]+(?:\.[0-9]+)?)\s*(k|M)?$/i);
  if (!match) return 0;
  let amount = Number(match[1]);
  if (match[2] === "k" || match[2] === "K") amount *= 1000;
  else if (match[2] === "m" || match[2] === "M") amount *= 1_000_000;
  return Number.isFinite(amount) ? amount : 0;
}

function parseProgress(label: string) {
  const parts = label.split("/").map((part) => part.trim());
  if (parts.length !== 2) return { current: 0, target: 1, percent: 0 };
  const current = parseProgressPart(parts[0]);
  const target = parseProgressPart(parts[1]);
  if (!Number.isFinite(current) || !Number.isFinite(target) || target <= 0) {
    return { current: 0, target: 1, percent: 0 };
  }
  return {
    current,
    target,
    percent: Math.max(0, Math.min(100, (current / target) * 100)),
  };
}

function parseAchievementEpoch(value: string): bigint | null {
  return /^\d+$/.test(value) ? BigInt(value) : null;
}

function parseAchievementEpochNumber(value: string): number {
  if (!/^\d+$/.test(value)) return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
}

export function compareAchievementEpochs(left: string, right: string): number {
  const leftEpoch = parseAchievementEpoch(left);
  const rightEpoch = parseAchievementEpoch(right);
  if (leftEpoch === null && rightEpoch === null) return left.localeCompare(right);
  if (leftEpoch === null) return -1;
  if (rightEpoch === null) return 1;
  return leftEpoch === rightEpoch ? 0 : leftEpoch < rightEpoch ? -1 : 1;
}

export function compareAchievementDepositOrder(
  left: Pick<DepositEntry, "blockNumberNum" | "epoch" | "txHash">,
  right: Pick<DepositEntry, "blockNumberNum" | "epoch" | "txHash">,
): number {
  const leftOrder = left.blockNumberNum > 0 ? left.blockNumberNum : parseAchievementEpochNumber(left.epoch);
  const rightOrder = right.blockNumberNum > 0 ? right.blockNumberNum : parseAchievementEpochNumber(right.epoch);
  if (leftOrder !== rightOrder) return leftOrder - rightOrder;
  const leftEpoch = parseAchievementEpochNumber(left.epoch);
  const rightEpoch = parseAchievementEpochNumber(right.epoch);
  if (leftEpoch !== rightEpoch) return leftEpoch - rightEpoch;
  return left.txHash.localeCompare(right.txHash);
}

function getAchievementStorageKey(walletAddress: string | undefined) {
  if (!walletAddress) return null;
  try {
    return `lore:achievements:${ACHIEVEMENTS_VERSION}:${APP_CHAIN_ID}:${CONTRACT_ADDRESS.toLowerCase()}:${getAddress(walletAddress).toLowerCase()}`;
  } catch {
    return null;
  }
}

function loadPersistedAchievements(walletAddress: string | undefined): PersistedAchievements {
  if (typeof localStorage === "undefined") return { unlockedAt: {} };
  try {
    const storageKey = getAchievementStorageKey(walletAddress);
    if (!storageKey) return { unlockedAt: {} };
    const raw = localStorage.getItem(storageKey);
    if (!raw) return { unlockedAt: {} };
    const parsed = JSON.parse(raw) as PersistedAchievements;
    if (!parsed || typeof parsed !== "object" || !parsed.unlockedAt || typeof parsed.unlockedAt !== "object") {
      localStorage.removeItem(storageKey);
      return { unlockedAt: {} };
    }
    return parsed;
  } catch {
    try {
      const storageKey = getAchievementStorageKey(walletAddress);
      if (storageKey) localStorage.removeItem(storageKey);
    } catch {
      // ignore storage failures
    }
    return { unlockedAt: {} };
  }
}

function savePersistedAchievements(walletAddress: string | undefined, payload: PersistedAchievements) {
  if (typeof localStorage === "undefined") return;
  try {
    const storageKey = getAchievementStorageKey(walletAddress);
    if (!storageKey) return;
    localStorage.setItem(storageKey, JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

function cleanupLegacyAchievementStorage() {
  if (typeof localStorage === "undefined") return;
  try {
    if (localStorage.getItem(ACHIEVEMENTS_CLEANUP_FLAG) === "1") return;
    const toRemove: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key) continue;
      if (key.startsWith("lore:achievements:v1:") || key.startsWith("lore:achievements:v2:")) {
        toRemove.push(key);
      }
    }
    for (const key of toRemove) localStorage.removeItem(key);
    localStorage.setItem(ACHIEVEMENTS_CLEANUP_FLAG, "1");
  } catch {
    // ignore storage errors
  }
}

export function useAnalyticsAchievements<TRarity extends string>({
  walletAddress,
  deposits,
  totalDeposited,
  serverFirstBetWon = false,
  lifetimeStats: lifetimeStatsProp = null,
  isHistoryTruncated,
  definitions,
  rarityById,
  defaultRarity,
}: UseAnalyticsAchievementsOptions<TRarity>) {
  useEffect(() => {
    cleanupLegacyAchievementStorage();
  }, []);

  const storeLifetimeStats = useSyncExternalStore(
    subscribeDepositLifetimeStats,
    () => getDepositLifetimeStatsSnapshot(walletAddress),
    () => null,
  );
  const effectiveLifetimeStats = lifetimeStatsProp ?? storeLifetimeStats;

  const stats = useMemo<AchievementStats>(
    () =>
      computeAchievementStats({
        deposits,
        totalDeposited,
        serverFirstBetWon,
        lifetimeStats: effectiveLifetimeStats,
        isHistoryTruncated,
      }),
    [deposits, effectiveLifetimeStats, isHistoryTruncated, serverFirstBetWon, totalDeposited],
  );

  const persisted = useMemo(
    () => loadPersistedAchievements(walletAddress),
    [walletAddress],
  );

  const achievementCards = useMemo<AchievementCard<TRarity>[]>(() => {
    const nowIso = new Date().toISOString();
    const cards = definitions.map((definition) => {
      const unlockedNow = definition.unlocked(stats);
      const isAuthoritativeFirstBloodMiss =
        definition.id === "first_blood" && effectiveLifetimeStats?.firstBetWon === false;
      const persistedAt = isAuthoritativeFirstBloodMiss ? undefined : persisted.unlockedAt[definition.id];
      const unlockedAt = persistedAt ?? (unlockedNow ? nowIso : null);
      const progressLabel = definition.progress(stats);
      const progress = parseProgress(progressLabel);
      const rarity = rarityById[definition.id] ?? defaultRarity;
      const unlocked = unlockedNow || Boolean(persistedAt);
      return {
        ...definition,
        iconSrc: definition.iconSrc ?? getAchievementIconSrc(definition.id),
        rarity,
        unlocked,
        unlockedAt,
        progressLabel,
        progressCurrent: progress.current,
        progressTarget: progress.target,
        progressPct: unlocked ? 100 : Math.min(99, progress.percent),
      };
    });

    return cards.toSorted((left, right) => (left.unlocked === right.unlocked ? 0 : left.unlocked ? -1 : 1));
  }, [defaultRarity, definitions, effectiveLifetimeStats?.firstBetWon, persisted, rarityById, stats]);

  const unlockedCount = useMemo(
    () => achievementCards.filter((card) => card.unlocked).length,
    [achievementCards],
  );

  useEffect(() => {
    const existing = loadPersistedAchievements(walletAddress);
    let changed = false;
    const newlyUnlocked: Array<{ id: string; title: string; icon: string; iconSrc: string; rarity: TRarity }> = [];
    const nextUnlocked = { ...existing.unlockedAt };
    for (const card of achievementCards) {
      if (card.unlocked && !nextUnlocked[card.id]) {
        nextUnlocked[card.id] = card.unlockedAt ?? new Date().toISOString();
        newlyUnlocked.push({ id: card.id, title: card.title, icon: card.icon, iconSrc: card.iconSrc, rarity: card.rarity });
        changed = true;
      }
    }
    if (changed) {
      savePersistedAchievements(walletAddress, { unlockedAt: nextUnlocked });
      const bestBadge = getHighestAchievementTitle(Object.keys(nextUnlocked));
      if (bestBadge) {
        saveWalletChatBadge(walletAddress, bestBadge);
      }
      if (typeof window !== "undefined" && newlyUnlocked.length > 0) {
        if (newlyUnlocked.length <= 3) {
          for (const unlockedItem of newlyUnlocked) {
            window.dispatchEvent(new CustomEvent(ACHIEVEMENT_UNLOCKED_EVENT, { detail: unlockedItem }));
          }
        } else {
          const topItem = newlyUnlocked[newlyUnlocked.length - 1]!;
          window.dispatchEvent(
            new CustomEvent(ACHIEVEMENT_UNLOCKED_EVENT, {
              detail: {
                ...topItem,
                title: `${newlyUnlocked.length} Achievements Unlocked!`,
              },
            }),
          );
        }
      }
    }
  }, [walletAddress, achievementCards]);

  return {
    stats,
    achievementCards,
    unlockedCount,
  };
}

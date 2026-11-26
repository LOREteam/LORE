"use client";

import type { AchievementStats } from "../../hooks/useAnalyticsAchievements";

export interface AchievementDef {
  id: string;
  title: string;
  description: string;
  icon: string;
  progress: (stats: AchievementStats) => string;
  unlocked: (stats: AchievementStats) => boolean;
}

export type AchievementRarity = "common" | "uncommon" | "rare" | "epic" | "legendary" | "exotic" | "divine";

export function fmtK(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000) % 1 === 0 ? `${n / 1e6}M` : `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1000) return (n / 1000) % 1 === 0 ? `${n / 1000}k` : `${(n / 1000).toFixed(1)}k`;
  return n.toFixed(0);
}

export const achievementDefs: AchievementDef[] = [
  { id: "first_pickaxe", title: "First Pickaxe", description: "Play your first round", icon: "⛏️", progress: (s) => `${Math.min(s.uniqueEpochsCount, 1)}/1`, unlocked: (s) => s.uniqueEpochsCount >= 1 },
  { id: "first_blood", title: "First Blood", description: "Win your first recorded bet", icon: "🎯", progress: (s) => (s.firstBetWon ? "1/1" : "0/1"), unlocked: (s) => s.firstBetWon },
  { id: "wins_1", title: "First Spark", description: "Win 1 round", icon: "✨", progress: (s) => `${Math.min(s.winsCount, 1)}/1`, unlocked: (s) => s.winsCount >= 1 },
  { id: "epochs_5", title: "Warming Up", description: "Participate in 5 epochs", icon: "🔥", progress: (s) => `${Math.min(s.uniqueEpochsCount, 5)}/5`, unlocked: (s) => s.uniqueEpochsCount >= 5 },
  { id: "multi_tile_10", title: "Grid Explorer", description: "Place 10 multi-tile bets", icon: "🧩", progress: (s) => `${Math.min(s.multiTileBets, 10)}/10`, unlocked: (s) => s.multiTileBets >= 10 },
  { id: "wins_5", title: "Lucky Strike", description: "Win 5 rounds", icon: "🍀", progress: (s) => `${Math.min(s.winsCount, 5)}/5`, unlocked: (s) => s.winsCount >= 5 },
  { id: "epochs_25", title: "Regular Miner", description: "Participate in 25 epochs", icon: "⚒️", progress: (s) => `${Math.min(s.uniqueEpochsCount, 25)}/25`, unlocked: (s) => s.uniqueEpochsCount >= 25 },
  { id: "single_100", title: "Spark", description: "Place 100 LINEA on a single tile in one bet", icon: "🔥", progress: (s) => `${fmtK(Math.min(s.maxSingleBet, 100))}/${fmtK(100)}`, unlocked: (s) => s.maxSingleBet >= 100 },
  { id: "single_1k", title: "Arc Flash", description: "Place 1k LINEA on a single tile in one bet", icon: "⚡", progress: (s) => `${fmtK(Math.min(s.maxSingleBet, 1000))}/${fmtK(1000)}`, unlocked: (s) => s.maxSingleBet >= 1000 },
  { id: "single_10k", title: "High Roller", description: "Place 10k LINEA on a single tile in one bet", icon: "🎲", progress: (s) => `${fmtK(Math.min(s.maxSingleBet, 10000))}/${fmtK(10000)}`, unlocked: (s) => s.maxSingleBet >= 10000 },
  { id: "single_50k", title: "Whale Strike", description: "Place 50k LINEA on a single tile in one bet", icon: "🐋", progress: (s) => `${fmtK(Math.min(s.maxSingleBet, 50000))}/${fmtK(50000)}`, unlocked: (s) => s.maxSingleBet >= 50000 },
  { id: "single_300k", title: "Leviathan", description: "Place 300k LINEA on a single tile in one bet", icon: "🔱", progress: (s) => `${fmtK(Math.min(s.maxSingleBet, 300000))}/${fmtK(300000)}`, unlocked: (s) => s.maxSingleBet >= 300000 },
  { id: "round_300k", title: "Epoch Breaker", description: "Wager 300k LINEA in a single epoch", icon: "☄️", progress: (s) => `${fmtK(Math.min(s.maxEpochSpend, 300000))}/${fmtK(300000)}`, unlocked: (s) => s.maxEpochSpend >= 300000 },
  { id: "bankroll_1k", title: "Capital I", description: "Wager 1k LINEA total", icon: "🪙", progress: (s) => `${fmtK(Math.min(s.totalDeposited, 1000))}/${fmtK(1000)}`, unlocked: (s) => s.totalDeposited >= 1000 },
  { id: "bankroll_10k", title: "Capital II", description: "Wager 10k LINEA total", icon: "🏦", progress: (s) => `${fmtK(Math.min(s.totalDeposited, 10000))}/${fmtK(10000)}`, unlocked: (s) => s.totalDeposited >= 10000 },
  { id: "bankroll_100k", title: "Capital III", description: "Wager 100k LINEA total", icon: "🏛️", progress: (s) => `${fmtK(Math.min(s.totalDeposited, 100000))}/${fmtK(100000)}`, unlocked: (s) => s.totalDeposited >= 100000 },
  { id: "bankroll_1m", title: "Capital IV", description: "Wager 1M LINEA total", icon: "💎", progress: (s) => `${fmtK(Math.min(s.totalDeposited, 1000000))}/${fmtK(1000000)}`, unlocked: (s) => s.totalDeposited >= 1000000 },
  { id: "wins_25", title: "Vein Finder", description: "Win 25 rounds", icon: "🧭", progress: (s) => `${Math.min(s.winsCount, 25)}/25`, unlocked: (s) => s.winsCount >= 25 },
  { id: "wins_100", title: "Century Crown", description: "Win 100 rounds", icon: "🌪️", progress: (s) => `${Math.min(s.winsCount, 100)}/100`, unlocked: (s) => s.winsCount >= 100 },
  { id: "wins_250", title: "Quarter Crown", description: "Win 250 rounds", icon: "⚔️", progress: (s) => `${Math.min(s.winsCount, 250)}/250`, unlocked: (s) => s.winsCount >= 250 },
  { id: "wins_500", title: "Storm Banner", description: "Win 500 rounds", icon: "🌩️", progress: (s) => `${Math.min(s.winsCount, 500)}/500`, unlocked: (s) => s.winsCount >= 500 },
  { id: "wins_1000", title: "Thousand Crown", description: "Win 1k rounds", icon: "👑", progress: (s) => `${fmtK(Math.min(s.winsCount, 1000))}/${fmtK(1000)}`, unlocked: (s) => s.winsCount >= 1000 },
  { id: "wins_1500", title: "Victory Lord", description: "Win 1.5k rounds", icon: "🏆", progress: (s) => `${fmtK(Math.min(s.winsCount, 1500))}/${fmtK(1500)}`, unlocked: (s) => s.winsCount >= 1500 },
  { id: "jackpot_5k", title: "Lucky Vein", description: "Win 5k LINEA from one epoch", icon: "💰", progress: (s) => `${fmtK(Math.min(s.maxReward, 5000))}/${fmtK(5000)}`, unlocked: (s) => s.maxReward >= 5000 },
  { id: "jackpot_10k", title: "Gold Rush", description: "Win 10k LINEA from one epoch", icon: "💸", progress: (s) => `${fmtK(Math.min(s.maxReward, 10000))}/${fmtK(10000)}`, unlocked: (s) => s.maxReward >= 10000 },
  { id: "jackpot_50k", title: "Deep Vein", description: "Win 50k LINEA from one epoch", icon: "🪙", progress: (s) => `${fmtK(Math.min(s.maxReward, 50000))}/${fmtK(50000)}`, unlocked: (s) => s.maxReward >= 50000 },
  { id: "jackpot_100k", title: "Motherlode", description: "Win 100k LINEA from one epoch", icon: "👑", progress: (s) => `${fmtK(Math.min(s.maxReward, 100000))}/${fmtK(100000)}`, unlocked: (s) => s.maxReward >= 100000 },
  { id: "epochs_100", title: "Epoch Centurion", description: "Participate in 100 epochs", icon: "⌛", progress: (s) => `${Math.min(s.uniqueEpochsCount, 100)}/100`, unlocked: (s) => s.uniqueEpochsCount >= 100 },
  { id: "epochs_1000", title: "Epoch Veteran", description: "Participate in 1k epochs", icon: "⏳", progress: (s) => `${fmtK(Math.min(s.uniqueEpochsCount, 1000))}/${fmtK(1000)}`, unlocked: (s) => s.uniqueEpochsCount >= 1000 },
  { id: "epochs_10k", title: "Time Lord", description: "Participate in 10k epochs", icon: "🕰️", progress: (s) => `${fmtK(Math.min(s.uniqueEpochsCount, 10000))}/${fmtK(10000)}`, unlocked: (s) => s.uniqueEpochsCount >= 10000 },
  { id: "deposits_100", title: "Steady Hand", description: "Place 100 tile bets total", icon: "📊", progress: (s) => `${Math.min(s.depositsCount, 100)}/100`, unlocked: (s) => s.depositsCount >= 100 },
  { id: "deposits_1000", title: "Bet Master", description: "Place 1k tile bets total", icon: "📈", progress: (s) => `${fmtK(Math.min(s.depositsCount, 1000))}/${fmtK(1000)}`, unlocked: (s) => s.depositsCount >= 1000 },
  { id: "deposits_3000", title: "Legendary Grinder", description: "Place 3k tile bets total", icon: "🏅", progress: (s) => `${fmtK(Math.min(s.depositsCount, 3000))}/${fmtK(3000)}`, unlocked: (s) => s.depositsCount >= 3000 },
  { id: "winstreak_2", title: "Double Hit", description: "Win 2 rounds in a row (max 4 unique tiles per round)", icon: "✨", progress: (s) => `${Math.min(s.maxWinStreak, 2)}/2`, unlocked: (s) => s.maxWinStreak >= 2 },
  { id: "winstreak_3", title: "On Fire", description: "Win 3 rounds in a row (max 4 unique tiles per round)", icon: "🔥", progress: (s) => `${Math.min(s.maxWinStreak, 3)}/3`, unlocked: (s) => s.maxWinStreak >= 3 },
  { id: "winstreak_4", title: "Triple Crown", description: "Win 4 rounds in a row (max 4 unique tiles per round)", icon: "👑", progress: (s) => `${Math.min(s.maxWinStreak, 4)}/4`, unlocked: (s) => s.maxWinStreak >= 4 },
  { id: "winstreak_5", title: "Unstoppable", description: "Win 5 rounds in a row (max 4 unique tiles per round)", icon: "⚡", progress: (s) => `${Math.min(s.maxWinStreak, 5)}/5`, unlocked: (s) => s.maxWinStreak >= 5 },
  { id: "multiplier_5x", title: "5x Multiplier", description: "Win an epoch with reward >= 5x your bet in that epoch", icon: "📈", progress: (s) => `${Math.min(s.maxRewardToEpochBetRatio, 5).toFixed(1)}/5`, unlocked: (s) => s.maxRewardToEpochBetRatio >= 5 },
  { id: "multiplier_10x", title: "10x Multiplier", description: "Win an epoch with reward >= 10x your bet in that epoch", icon: "🚀", progress: (s) => `${Math.min(s.maxRewardToEpochBetRatio, 10).toFixed(1)}/10`, unlocked: (s) => s.maxRewardToEpochBetRatio >= 10 },
  { id: "life_changer", title: "Life Changer", description: "Get a reward bigger than your total wagered", icon: "💫", progress: (s) => (s.totalDeposited > 0 ? `${fmtK(Math.min(s.maxReward, s.totalDeposited * 2))}/${fmtK(s.totalDeposited)}` : "0/1"), unlocked: (s) => s.totalDeposited > 0 && s.maxReward > s.totalDeposited },
  { id: "snowball", title: "Snowball", description: "Get a reward bigger than your largest single bet", icon: "❄️", progress: (s) => (s.maxSingleBet > 0 ? `${fmtK(s.maxReward)}/${fmtK(s.maxSingleBet)}` : "0/1"), unlocked: (s) => s.maxSingleBet > 0 && s.maxReward > s.maxSingleBet },
  { id: "grid_master", title: "Grid Master", description: "Bet on all 25 tiles at least once", icon: "🗺️", progress: (s) => `${Math.min(s.uniqueTilesCount, 25)}/25`, unlocked: (s) => s.uniqueTilesCount >= 25 },
  { id: "never_give_up", title: "Iron Nerves", description: "Play through 100 losing rounds and keep mining", icon: "🛡️", progress: (s) => `${Math.min(s.lossesCount, 100)}/100`, unlocked: (s) => s.lossesCount >= 100 },
];

export const achievementRarity: Record<string, AchievementRarity> = {
  first_pickaxe: "common",
  first_blood: "common",
  wins_1: "common",
  epochs_5: "common",
  multi_tile_10: "common",
  wins_5: "uncommon",
  epochs_25: "uncommon",
  single_100: "common",
  single_1k: "uncommon",
  single_10k: "rare",
  single_50k: "epic",
  single_300k: "legendary",
  round_300k: "epic",
  bankroll_1k: "common",
  bankroll_10k: "uncommon",
  bankroll_100k: "rare",
  bankroll_1m: "legendary",
  wins_25: "rare",
  wins_100: "rare",
  wins_250: "epic",
  wins_500: "epic",
  wins_1000: "legendary",
  wins_1500: "exotic",
  jackpot_5k: "uncommon",
  jackpot_10k: "rare",
  jackpot_50k: "epic",
  jackpot_100k: "legendary",
  epochs_100: "rare",
  epochs_1000: "epic",
  epochs_10k: "legendary",
  deposits_100: "common",
  deposits_1000: "rare",
  deposits_3000: "epic",
  winstreak_2: "uncommon",
  winstreak_3: "rare",
  winstreak_4: "epic",
  winstreak_5: "exotic",
  multiplier_5x: "rare",
  multiplier_10x: "legendary",
  life_changer: "divine",
  snowball: "uncommon",
  grid_master: "uncommon",
  never_give_up: "rare",
};

const RARITY_RANK: Record<AchievementRarity, number> = {
  common: 1,
  uncommon: 2,
  rare: 3,
  epic: 4,
  legendary: 5,
  exotic: 6,
  divine: 7,
};

export interface ChatAchievementBadge {
  id: string;
  title: string;
  icon: string;
  rarity: AchievementRarity;
}

const CHAT_BADGE_KEY_PREFIX = "lore:chat-badge:v1:";

export function getHighestAchievementTitle(unlockedIds: Iterable<string>): ChatAchievementBadge | null {
  const unlockedSet = new Set(unlockedIds);
  let best: ChatAchievementBadge | null = null;
  let bestRank = 0;
  for (const def of achievementDefs) {
    if (!unlockedSet.has(def.id)) continue;
    const rarity = achievementRarity[def.id] ?? "common";
    const rank = RARITY_RANK[rarity];
    if (rank >= bestRank) {
      bestRank = rank;
      best = { id: def.id, title: def.title, icon: def.icon, rarity };
    }
  }
  return best;
}

export function saveWalletChatBadge(walletAddress: string | undefined, badge: ChatAchievementBadge | null) {
  if (!walletAddress || typeof localStorage === "undefined") return;
  try {
    const key = `${CHAT_BADGE_KEY_PREFIX}${walletAddress.toLowerCase()}`;
    if (!badge) {
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(key, JSON.stringify(badge));
  } catch {
    // ignore storage errors
  }
}

export function readWalletChatBadge(walletAddress: string | undefined): ChatAchievementBadge | null {
  if (!walletAddress || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(`${CHAT_BADGE_KEY_PREFIX}${walletAddress.toLowerCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ChatAchievementBadge>;
    if (
      typeof parsed.id === "string" &&
      typeof parsed.title === "string" &&
      typeof parsed.icon === "string" &&
      typeof parsed.rarity === "string" &&
      parsed.rarity in RARITY_RANK
    ) {
      return parsed as ChatAchievementBadge;
    }
    return null;
  } catch {
    return null;
  }
}

export const rarityLabel: Record<AchievementRarity, string> = {
  common: "Common",
  uncommon: "Uncommon",
  rare: "Rare",
  epic: "Epic",
  legendary: "Legendary",
  exotic: "Exotic",
  divine: "Divine",
};

export const rarityTextColor: Record<AchievementRarity, string> = {
  common: "text-slate-400",
  uncommon: "text-emerald-400",
  rare: "text-sky-400",
  epic: "text-fuchsia-400",
  legendary: "text-amber-400",
  exotic: "text-orange-400",
  divine: "text-cyan-400",
};

import { GRID_SIZE } from "./constants";

export const BOT_SENDER_ADDRESS = "0x000000000000000000000000000000000000b070";
export const BOT_SENDER_NAME = "LORE Bot";
export const COPY_BET_EVENT = "lore:copy-bet";

const COPY_TAG_RE = /\[copy:([0-9,\s]+)\]/i;

export interface BotAnnouncementEpochInput {
  winningTile: number;
  totalPool: string;
  rewardPool: string;
  isDailyJackpot?: boolean;
  isWeeklyJackpot?: boolean;
}

export interface BotAnnouncementBetInput {
  epoch: string;
  user: string;
  tileIds: number[];
  amounts?: string[];
  totalAmount: string;
}

export interface BotAnnouncementCandidate {
  epoch: number;
  text: string;
  timestamp: number;
}

export function isBotSender(sender: string | null | undefined): boolean {
  return typeof sender === "string" && sender.trim().toLowerCase() === BOT_SENDER_ADDRESS;
}

export function formatBotShortAddress(addr: string): string {
  const trimmed = addr.trim();
  if (trimmed.length < 10) return trimmed;
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

export function normalizeCopyBetTiles(tileIds: readonly number[]): number[] {
  const unique = new Set<number>();
  for (const id of tileIds) {
    if (Number.isInteger(id) && id >= 1 && id <= GRID_SIZE) {
      unique.add(id);
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
}

export function formatCopyBetTag(tileIds: readonly number[]): string {
  const normalized = normalizeCopyBetTiles(tileIds);
  if (normalized.length === 0) return "";
  return `[copy:${normalized.join(",")}]`;
}

export function parseCopyBetTiles(text: string): number[] {
  if (typeof text !== "string" || !text) return [];
  const match = text.match(COPY_TAG_RE);
  if (!match?.[1]) return [];
  const parsed = match[1]
    .split(",")
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= GRID_SIZE);
  return normalizeCopyBetTiles(parsed);
}

export function stripCopyBetTag(text: string): string {
  if (typeof text !== "string") return "";
  return text.replace(/\s*\[copy:[0-9,\s]+\]/gi, "").trim();
}

export function dispatchCopyBet(tileIds: readonly number[]): void {
  const tiles = normalizeCopyBetTiles(tileIds);
  if (tiles.length === 0 || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(COPY_BET_EVENT, { detail: { tiles } }));
}

function parseWeiBigInt(raw: string | undefined): bigint {
  if (!raw || !/^\d+$/.test(raw)) return 0n;
  try {
    return BigInt(raw);
  } catch {
    return 0n;
  }
}

function weiToDisplayNumber(wei: bigint): number {
  return Number(wei) / 1e18;
}

export function evaluateBotEpochAnnouncements({
  epochs,
  bets,
  alreadyAnnouncedEpoch,
  now = Date.now(),
}: {
  epochs: Record<string, BotAnnouncementEpochInput>;
  bets: BotAnnouncementBetInput[];
  alreadyAnnouncedEpoch: number;
  now?: number;
}): {
  messages: BotAnnouncementCandidate[];
  latestEpoch: number;
} {
  const sortedEpochs = Object.entries(epochs)
    .map(([key, row]) => ({ epochNum: Number.parseInt(key, 10), epochKey: key, row }))
    .filter(
      (item) =>
        Number.isSafeInteger(item.epochNum) &&
        item.epochNum > 0 &&
        Number.isInteger(item.row.winningTile) &&
        item.row.winningTile >= 1 &&
        item.row.winningTile <= GRID_SIZE,
    )
    .sort((a, b) => a.epochNum - b.epochNum);

  if (sortedEpochs.length === 0) {
    return { messages: [], latestEpoch: alreadyAnnouncedEpoch };
  }

  const latestEpoch = sortedEpochs[sortedEpochs.length - 1]!.epochNum;
  const betsByEpoch = new Map<number, BotAnnouncementBetInput[]>();
  for (const bet of bets) {
    const epochNum = Number.parseInt(bet.epoch, 10);
    if (!Number.isSafeInteger(epochNum) || epochNum <= 0) continue;
    const list = betsByEpoch.get(epochNum) ?? [];
    list.push(bet);
    betsByEpoch.set(epochNum, list);
  }

  const streakByUser = new Map<string, number>();
  const messages: BotAnnouncementCandidate[] = [];

  for (const { epochNum, row } of sortedEpochs) {
    const epochBets = betsByEpoch.get(epochNum) ?? [];
    const rewardPoolWei = parseWeiBigInt(row.rewardPool);
    const winningTile = row.winningTile;

    let winningTileTotalStakeWei = 0n;
    const userStakes = new Map<string, { totalStakeWei: bigint; winningStakeWei: bigint; tiles: number[] }>();

    for (const bet of epochBets) {
      const userKey = bet.user.toLowerCase();
      const entry = userStakes.get(userKey) ?? { totalStakeWei: 0n, winningStakeWei: 0n, tiles: [] };
      const totalWei = parseWeiBigInt(bet.totalAmount);
      entry.totalStakeWei += totalWei;
      for (const tid of bet.tileIds) {
        if (tid >= 1 && tid <= GRID_SIZE && !entry.tiles.includes(tid)) {
          entry.tiles.push(tid);
        }
      }
      if (bet.tileIds.includes(winningTile)) {
        let winPartWei = 0n;
        if (Array.isArray(bet.amounts) && bet.amounts.length === bet.tileIds.length) {
          for (let idx = 0; idx < bet.tileIds.length; idx += 1) {
            if (bet.tileIds[idx] === winningTile) {
              winPartWei += parseWeiBigInt(bet.amounts[idx]);
            }
          }
        } else if (bet.tileIds.length > 0) {
          winPartWei = totalWei / BigInt(bet.tileIds.length);
        }
        entry.winningStakeWei += winPartWei;
        winningTileTotalStakeWei += winPartWei;
      }
      userStakes.set(userKey, entry);
    }

    const winnersInEpoch = new Set<string>();
    for (const [userKey, stake] of userStakes.entries()) {
      if (stake.winningStakeWei > 0n) {
        winnersInEpoch.add(userKey);
        streakByUser.set(userKey, (streakByUser.get(userKey) ?? 0) + 1);
      } else {
        streakByUser.set(userKey, 0);
      }
    }
    for (const userKey of streakByUser.keys()) {
      if (!userStakes.has(userKey)) {
        // Only reset if another epoch resolved while user didn't win? Keep streak strictly consecutive played epochs:
        // No-op when absent so multi-round gaps don't erase streak unless they lost.
      }
    }

    if (epochNum <= alreadyAnnouncedEpoch) continue;

    let bestMessage: string | null = null;
    for (const userKey of winnersInEpoch) {
      const stake = userStakes.get(userKey)!;
      const payoutWei =
        winningTileTotalStakeWei > 0n
          ? (rewardPoolWei * stake.winningStakeWei) / winningTileTotalStakeWei
          : 0n;
      const payoutNum = weiToDisplayNumber(payoutWei);
      const totalStakeNum = weiToDisplayNumber(stake.totalStakeWei);
      const multiplier = totalStakeNum > 0 ? payoutNum / totalStakeNum : 0;
      const streak = streakByUser.get(userKey) ?? 1;
      const copyTag = formatCopyBetTag(stake.tiles.length > 0 ? stake.tiles : [winningTile]);
      const shortUser = formatBotShortAddress(userKey);

      if (row.isWeeklyJackpot || row.isDailyJackpot) {
        const jackpotKind = row.isWeeklyJackpot ? "Grand Jackpot" : "Surge Jackpot";
        bestMessage = `${jackpotKind} HIT! ${shortUser} struck Tile #${winningTile} in Epoch #${epochNum} for +${payoutNum.toFixed(1)} LINEA! ${copyTag}`;
        break;
      }
      if (multiplier >= 10) {
        bestMessage = `${multiplier.toFixed(1)}x SNIPE! ${shortUser} hit Tile #${winningTile} in Epoch #${epochNum} (+${payoutNum.toFixed(1)} LINEA)! ${copyTag}`;
        break;
      }
      if (streak >= 3) {
        bestMessage = `HOT STREAK x${streak}! ${shortUser} won again on Tile #${winningTile} in Epoch #${epochNum} (+${payoutNum.toFixed(1)} LINEA)! ${copyTag}`;
      }
    }

    if (bestMessage) {
      messages.push({
        epoch: epochNum,
        text: bestMessage,
        timestamp: now + messages.length,
      });
    }
  }

  return { messages: messages.slice(-3), latestEpoch };
}

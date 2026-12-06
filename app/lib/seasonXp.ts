import { concatHex, encodeAbiParameters, getAddress, keccak256 } from "viem";
import type { BetStorageRow, EpochStorageRow } from "../../server/storage";
import { computeWinningAmountWei, parseLineaAmountWei } from "./tokenAmountMath";

export const SEASON_MERKLE_META_KEY = "season:merkle:latest:v1";
export const SEASON_MERKLE_HISTORY_META_KEY = "season:merkle:history:v1";
export const SEASON_MERKLE_RETENTION_MS = 30 * 86_400_000;
export const SEASON_XP_STAKE_UNIT_LINEA = 100;
export const SEASON_XP_MAX_STAKE_BONUS_PER_EPOCH = 250;
const WEI_FIXTURE_INTEGER_RE = /^\d+$/;

export interface SeasonXpMinerSummary {
  rank: number;
  address: string;
  xp: number;
  roundsPlayed: number;
  wins: number;
  rareHits: number;
  streakDays: number;
  streakMultiplier: number;
  estSharePct: number;
}

export interface SeasonXpUserSummary {
  address: string;
  xp: number;
  rank: number | null;
  roundsPlayed: number;
  wins: number;
  rareHits: number;
  streakDays: number;
  streakMultiplier: number;
  estSharePct: number;
}

export interface SeasonMerkleAllocation {
  address: string;
  amountWei: string;
  proof: `0x${string}`[];
}

export interface SeasonMerkleSnapshot {
  week: number;
  merkleRoot: `0x${string}`;
  totalBudgetWei: string;
  generatedAt: number;
  allocations: Record<string, SeasonMerkleAllocation>;
}

export function getStreakMultiplier(streakDays: number): number {
  if (!Number.isFinite(streakDays) || streakDays <= 1) return 1.0;
  if (streakDays === 2) return 1.15;
  if (streakDays === 3) return 1.3;
  if (streakDays <= 5) return 1.5;
  if (streakDays === 6) return 1.75;
  return 2.0;
}

export function computeSeasonXpDoubleLeaf(
  week: bigint,
  userAddress: `0x${string}`,
  amountWei: bigint,
): `0x${string}` {
  const checksummed = getAddress(userAddress);
  const inner = keccak256(
    encodeAbiParameters(
      [{ type: "uint256" }, { type: "address" }, { type: "uint256" }],
      [week, checksummed, amountWei],
    ),
  );
  return keccak256(concatHex([inner]));
}

function hashSortedPair(left: `0x${string}`, right: `0x${string}`): `0x${string}` {
  return BigInt(left) <= BigInt(right)
    ? keccak256(concatHex([left, right]))
    : keccak256(concatHex([right, left]));
}

export function buildSeasonMerkleSnapshot({
  week,
  miners,
  totalBudgetWei,
  now = Date.now(),
}: {
  week: number;
  miners: readonly Pick<SeasonXpMinerSummary, "address" | "xp">[];
  totalBudgetWei: bigint;
  now?: number;
}): SeasonMerkleSnapshot | null {
  if (!Number.isSafeInteger(week) || week < 1 || totalBudgetWei <= 0n) return null;

  const eligible = miners
    .filter((entry) => entry.xp > 0)
    .map((entry) => {
      try {
        return { address: getAddress(entry.address), xp: BigInt(Math.floor(entry.xp)) };
      } catch {
        return null;
      }
    })
    .filter((entry): entry is { address: `0x${string}`; xp: bigint } => entry !== null);

  if (eligible.length === 0) return null;
  const totalXp = eligible.reduce((acc, item) => acc + item.xp, 0n);
  if (totalXp <= 0n) return null;

  const leavesWithAddr = eligible.map((item, idx) => {
    const amountWei = idx === 0 ? 0n : (totalBudgetWei * item.xp) / totalXp;
    return { address: item.address, xp: item.xp, amountWei };
  });

  let allocatedOthersSum = 0n;
  for (let i = 1; i < leavesWithAddr.length; i += 1) {
    allocatedOthersSum += leavesWithAddr[i]!.amountWei;
  }
  leavesWithAddr[0]!.amountWei = totalBudgetWei - allocatedOthersSum;

  const nonZero = leavesWithAddr
    .filter((item) => item.amountWei > 0n)
    .map((item) => ({
      address: item.address,
      amountWei: item.amountWei,
      leaf: computeSeasonXpDoubleLeaf(BigInt(week), item.address, item.amountWei),
    }))
    .sort((a, b) => (BigInt(a.leaf) <= BigInt(b.leaf) ? -1 : 1));

  if (nonZero.length === 0) return null;

  const proofByAddress = new Map<string, `0x${string}`[]>();
  for (const item of nonZero) {
    proofByAddress.set(item.address.toLowerCase(), []);
  }

  let layer: Array<{ hash: `0x${string}`; members: string[] }> = nonZero.map((item) => ({
    hash: item.leaf,
    members: [item.address.toLowerCase()],
  }));

  while (layer.length > 1) {
    const nextLayer: Array<{ hash: `0x${string}`; members: string[] }> = [];
    for (let i = 0; i < layer.length; i += 2) {
      const left = layer[i]!;
      const right = layer[i + 1];
      if (!right) {
        nextLayer.push(left);
        continue;
      }
      for (const addr of left.members) {
        proofByAddress.get(addr)!.push(right.hash);
      }
      for (const addr of right.members) {
        proofByAddress.get(addr)!.push(left.hash);
      }
      nextLayer.push({
        hash: hashSortedPair(left.hash, right.hash),
        members: [...left.members, ...right.members],
      });
    }
    layer = nextLayer;
  }

  const allocations: Record<string, SeasonMerkleAllocation> = {};
  for (const item of nonZero) {
    allocations[item.address.toLowerCase()] = {
      address: item.address,
      amountWei: item.amountWei.toString(),
      proof: proofByAddress.get(item.address.toLowerCase()) ?? [],
    };
  }

  return {
    week,
    merkleRoot: layer[0]!.hash,
    totalBudgetWei: totalBudgetWei.toString(),
    generatedAt: now,
    allocations,
  };
}

export function pruneSeasonMerkleHistory(
  input: unknown,
  now = Date.now(),
  retentionMs = SEASON_MERKLE_RETENTION_MS,
): SeasonMerkleSnapshot[] {
  if (!Array.isArray(input)) return [];
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const byWeek = new Map<number, SeasonMerkleSnapshot>();
  for (const entry of input) {
    if (!entry || typeof entry !== "object") continue;
    const snap = entry as Partial<SeasonMerkleSnapshot>;
    if (
      !Number.isSafeInteger(snap.week) ||
      (snap.week ?? 0) < 1 ||
      typeof snap.merkleRoot !== "string" ||
      typeof snap.totalBudgetWei !== "string" ||
      typeof snap.generatedAt !== "number" ||
      !Number.isFinite(snap.generatedAt) ||
      snap.generatedAt <= 0 ||
      !snap.allocations ||
      typeof snap.allocations !== "object"
    ) {
      continue;
    }
    const ageMs = safeNow - snap.generatedAt;
    if (ageMs > retentionMs) continue;
    const prev = byWeek.get(snap.week!);
    if (!prev || snap.generatedAt >= prev.generatedAt) {
      byWeek.set(snap.week!, snap as SeasonMerkleSnapshot);
    }
  }
  return Array.from(byWeek.values()).sort((a, b) => b.week - a.week || b.generatedAt - a.generatedAt);
}

export function upsertSeasonMerkleSnapshotHistory(
  existing: unknown,
  snapshot: SeasonMerkleSnapshot,
  now = Date.now(),
  retentionMs = SEASON_MERKLE_RETENTION_MS,
): SeasonMerkleSnapshot[] {
  const list = Array.isArray(existing) ? existing : [];
  return pruneSeasonMerkleHistory([...list, snapshot], now, retentionMs);
}

function isWeiFixtureBet(bet: BetStorageRow): boolean {
  const trimmed = bet.totalAmount.trim();
  if (!WEI_FIXTURE_INTEGER_RE.test(trimmed)) return false;
  if (!Number.isFinite(bet.totalAmountNum) || bet.totalAmountNum <= 0) return false;
  try {
    const rawWeiNum = Number(BigInt(trimmed)) / 1e18;
    const diff = Math.abs(rawWeiNum - bet.totalAmountNum);
    return diff <= Math.max(0.01, bet.totalAmountNum * 0.01);
  } catch {
    return false;
  }
}

function parseBetTotalWei(bet: BetStorageRow, weiFixture: boolean): bigint {
  if (weiFixture && WEI_FIXTURE_INTEGER_RE.test(bet.totalAmount.trim())) {
    try {
      return BigInt(bet.totalAmount.trim());
    } catch {
      return 0n;
    }
  }
  const parsed = parseLineaAmountWei(bet.totalAmount);
  if (parsed > 0n) return parsed;
  if (Number.isFinite(bet.totalAmountNum) && bet.totalAmountNum > 0) {
    return parseLineaAmountWei(bet.totalAmountNum.toFixed(18));
  }
  return 0n;
}

function parseBetWinningTileWei(bet: BetStorageRow, winningTile: number, weiFixture: boolean): bigint {
  if (!Number.isInteger(winningTile) || winningTile <= 0 || bet.tileIds.length === 0) return 0n;
  if (weiFixture) {
    const hitCount = bet.tileIds.reduce((count, id) => count + (Number(id) === winningTile ? 1 : 0), 0);
    if (hitCount <= 0) return 0n;
    const totalWei = parseBetTotalWei(bet, true);
    return (totalWei * BigInt(hitCount)) / BigInt(bet.tileIds.length);
  }
  return computeWinningAmountWei(bet.tileIds, bet.amounts, winningTile, bet.totalAmount);
}

function parseEpochPoolWei(rawValue: string | undefined, weiFixture: boolean): bigint {
  if (!rawValue) return 0n;
  const trimmed = rawValue.trim();
  if (weiFixture && WEI_FIXTURE_INTEGER_RE.test(trimmed)) {
    try {
      return BigInt(trimmed);
    } catch {
      return 0n;
    }
  }
  return parseLineaAmountWei(trimmed);
}

export function computeSeasonXpBoard({
  epochs,
  bets,
  targetAddress,
  miningHourEpochSet,
}: {
  epochs: Record<string, EpochStorageRow>;
  bets: readonly BetStorageRow[];
  targetAddress?: string | null;
  miningHourEpochSet?: ReadonlySet<string>;
}): {
  leaderboard: SeasonXpMinerSummary[];
  allMiners: SeasonXpMinerSummary[];
  totalXp: number;
  activeMiners: number;
  userSummary: SeasonXpUserSummary | null;
} {
  const weiFixtureEpochs = new Set<string>();
  const winningTileTotalByEpoch = new Map<string, bigint>();
  const byUserEpochs = new Map<
    string,
    {
      address: string;
      epochs: Map<
        string,
        {
          epochNum: number;
          totalStakeNum: number;
          totalStakeWei: bigint;
          winningTileStakeWei: bigint;
          hasWinningTileBet: boolean;
        }
      >;
    }
  >();

  const addressCache = new Map<string, string | null>();
  for (const bet of bets) {
    let normalizedAddr = addressCache.get(bet.user);
    if (normalizedAddr === undefined) {
      try {
        normalizedAddr = getAddress(bet.user);
      } catch {
        normalizedAddr = null;
      }
      addressCache.set(bet.user, normalizedAddr);
    }
    if (!normalizedAddr) continue;
    const weiFixture = isWeiFixtureBet(bet);
    if (weiFixture) weiFixtureEpochs.add(bet.epoch);

    const epochRow = epochs[bet.epoch];
    const winningTile = epochRow && Number.isSafeInteger(epochRow.winningTile) && epochRow.winningTile >= 1
      ? epochRow.winningTile
      : 0;
    const betTotalWei = parseBetTotalWei(bet, weiFixture);
    const betWinWei = winningTile > 0 ? parseBetWinningTileWei(bet, winningTile, weiFixture) : 0n;
    if (winningTile > 0 && betWinWei > 0n) {
      winningTileTotalByEpoch.set(bet.epoch, (winningTileTotalByEpoch.get(bet.epoch) ?? 0n) + betWinWei);
    }

    const userKey = normalizedAddr.toLowerCase();
    let userRecord = byUserEpochs.get(userKey);
    if (!userRecord) {
      userRecord = { address: normalizedAddr, epochs: new Map() };
      byUserEpochs.set(userKey, userRecord);
    }

    const epochNum = Number.parseInt(bet.epoch, 10);
    const safeEpochNum = Number.isSafeInteger(epochNum) ? epochNum : 0;
    const betStakeNum =
      Number.isFinite(bet.totalAmountNum) && bet.totalAmountNum > 0
        ? bet.totalAmountNum
        : Number(betTotalWei) / 1e18;

    const existingEpoch = userRecord.epochs.get(bet.epoch) ?? {
      epochNum: safeEpochNum,
      totalStakeNum: 0,
      totalStakeWei: 0n,
      winningTileStakeWei: 0n,
      hasWinningTileBet: false,
    };

    existingEpoch.totalStakeNum += betStakeNum;
    existingEpoch.totalStakeWei += betTotalWei;
    existingEpoch.winningTileStakeWei += betWinWei;
    existingEpoch.hasWinningTileBet ||= Boolean(winningTile > 0 && bet.tileIds.includes(winningTile));
    userRecord.epochs.set(bet.epoch, existingEpoch);
  }

  const scored: Array<Omit<SeasonXpMinerSummary, "rank" | "estSharePct">> = [];
  for (const userRecord of byUserEpochs.values()) {
    const orderedEpochs = Array.from(userRecord.epochs.entries()).sort((a, b) => {
      if (a[1].epochNum !== b[1].epochNum) return a[1].epochNum - b[1].epochNum;
      return a[0].localeCompare(b[0]);
    });

    let rawXp = 0;
    let wins = 0;
    let rareHits = 0;
    let consecutiveWins = 0;
    let maxStreakRounds = 0;

    for (const [epochKey, epochAgg] of orderedEpochs) {
      let epochXp =
        10 +
        Math.min(
          SEASON_XP_MAX_STAKE_BONUS_PER_EPOCH,
          Math.max(0, Math.floor(epochAgg.totalStakeNum / SEASON_XP_STAKE_UNIT_LINEA)),
        );
      if (miningHourEpochSet?.has(epochKey)) {
        epochXp += 50;
      }

      const epochRow = epochs[epochKey];
      const wonEpoch = Boolean(epochRow && (epochAgg.winningTileStakeWei > 0n || epochAgg.hasWinningTileBet));
      if (wonEpoch && epochRow) {
        wins += 1;
        consecutiveWins += 1;
        maxStreakRounds = Math.max(maxStreakRounds, consecutiveWins);
        epochXp += 30;

        const poolStr = epochRow.rewardPool && epochRow.rewardPool !== "0" ? epochRow.rewardPool : epochRow.totalPool;
        const rewardPoolWei = parseEpochPoolWei(poolStr, weiFixtureEpochs.has(epochKey));
        const winningTileTotalWei = winningTileTotalByEpoch.get(epochKey) ?? 0n;
        if (
          rewardPoolWei > 0n &&
          winningTileTotalWei > 0n &&
          epochAgg.winningTileStakeWei > 0n &&
          epochAgg.totalStakeWei > 0n
        ) {
          const estimatedPayoutWei = (rewardPoolWei * epochAgg.winningTileStakeWei) / winningTileTotalWei;
          if (estimatedPayoutWei >= epochAgg.totalStakeWei * 5n) {
            rareHits += 1;
            epochXp += 150;
          }
        }
      } else if (epochRow) {
        consecutiveWins = 0;
      }

      rawXp += epochXp;
    }

    const roundsPlayed = orderedEpochs.length;
    const streakDays = Math.max(1, Math.min(7, Math.floor(roundsPlayed / 12) + (maxStreakRounds >= 3 ? 2 : 0)));
    const streakMultiplier = getStreakMultiplier(streakDays);
    const xp = Math.round(rawXp * streakMultiplier);
    scored.push({
      address: userRecord.address,
      xp,
      roundsPlayed,
      wins,
      rareHits,
      streakDays,
      streakMultiplier,
    });
  }

  scored.sort((a, b) => {
    if (b.xp !== a.xp) return b.xp - a.xp;
    return b.roundsPlayed - a.roundsPlayed;
  });

  const totalXp = scored.reduce((sum, row) => sum + row.xp, 0);
  const ranked: SeasonXpMinerSummary[] = scored.map((row, idx) => ({
    rank: idx + 1,
    ...row,
    estSharePct: totalXp > 0 ? Number(((row.xp / totalXp) * 100).toFixed(2)) : 0,
  }));

  let normalizedTarget: string | null = null;
  if (targetAddress) {
    try {
      normalizedTarget = getAddress(targetAddress).toLowerCase();
    } catch {
      normalizedTarget = null;
    }
  }

  const userHit = normalizedTarget
    ? ranked.find((row) => row.address.toLowerCase() === normalizedTarget)
    : undefined;

  const userSummary: SeasonXpUserSummary | null = normalizedTarget
    ? userHit
      ? { ...userHit, rank: userHit.rank }
      : {
          address: normalizedTarget,
          xp: 0,
          rank: null,
          roundsPlayed: 0,
          wins: 0,
          rareHits: 0,
          streakDays: 0,
          streakMultiplier: 1.0,
          estSharePct: 0,
        }
    : null;

  return {
    leaderboard: ranked.slice(0, 25),
    allMiners: ranked,
    totalXp,
    activeMiners: ranked.length,
    userSummary,
  };
}

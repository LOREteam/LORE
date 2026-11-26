import { concatHex, encodeAbiParameters, getAddress, keccak256 } from "viem";
import type { BetStorageRow, EpochStorageRow } from "../../server/storage";

export const SEASON_MERKLE_META_KEY = "season:merkle:latest:v1";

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

  const leavesWithAddr = eligible
    .map((item, idx) => {
      const amountWei =
        idx === eligible.length - 1
          ? 0n // computed below after remainder check
          : (totalBudgetWei * item.xp) / totalXp;
      return { address: item.address, xp: item.xp, amountWei };
    });

  let allocatedSum = 0n;
  for (let i = 0; i < leavesWithAddr.length - 1; i += 1) {
    allocatedSum += leavesWithAddr[i]!.amountWei;
  }
  leavesWithAddr[leavesWithAddr.length - 1]!.amountWei = totalBudgetWei - allocatedSum;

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
  totalXp: number;
  activeMiners: number;
  userSummary: SeasonXpUserSummary | null;
} {
  const byUser = new Map<
    string,
    {
      address: string;
      rawXp: number;
      rounds: Set<string>;
      wins: number;
      rareHits: number;
      consecutiveWins: number;
      maxStreakRounds: number;
    }
  >();

  const sortedBets = [...bets].sort((a, b) => Number(a.epoch) - Number(b.epoch));

  for (const bet of sortedBets) {
    let normalizedAddr: string;
    try {
      normalizedAddr = getAddress(bet.user);
    } catch {
      continue;
    }
    const key = normalizedAddr.toLowerCase();
    const record = byUser.get(key) ?? {
      address: normalizedAddr,
      rawXp: 0,
      rounds: new Set<string>(),
      wins: 0,
      rareHits: 0,
      consecutiveWins: 0,
      maxStreakRounds: 0,
    };

    const firstTimeInEpoch = !record.rounds.has(bet.epoch);
    record.rounds.add(bet.epoch);

    const stakeCap = Math.min(250, Math.max(0, Math.floor(bet.totalAmountNum || 0)));
    let earnedXp = (firstTimeInEpoch ? 10 : 0) + stakeCap;

    if (firstTimeInEpoch && miningHourEpochSet?.has(bet.epoch)) {
      earnedXp += 50;
    }

    const epochRow = epochs[bet.epoch];
    if (epochRow && bet.tileIds.includes(epochRow.winningTile)) {
      record.wins += 1;
      record.consecutiveWins += 1;
      record.maxStreakRounds = Math.max(record.maxStreakRounds, record.consecutiveWins);
      earnedXp += 30;
      const totalPoolNum = Number(epochRow.totalPool) / 1e18;
      if (bet.totalAmountNum > 0 && totalPoolNum / Math.max(1, bet.totalAmountNum) >= 5) {
        record.rareHits += 1;
        earnedXp += 150;
      }
    } else if (firstTimeInEpoch) {
      record.consecutiveWins = 0;
    }

    record.rawXp += earnedXp;
    byUser.set(key, record);
  }

  const scored = Array.from(byUser.values()).map((rec) => {
    const streakDays = Math.max(1, Math.min(7, Math.floor(rec.rounds.size / 12) + (rec.maxStreakRounds >= 3 ? 2 : 0)));
    const streakMultiplier = getStreakMultiplier(streakDays);
    const xp = Math.round(rec.rawXp * streakMultiplier);
    return {
      address: rec.address,
      xp,
      roundsPlayed: rec.rounds.size,
      wins: rec.wins,
      rareHits: rec.rareHits,
      streakDays,
      streakMultiplier,
    };
  });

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
    totalXp,
    activeMiners: ranked.length,
    userSummary,
  };
}

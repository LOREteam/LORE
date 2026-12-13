import { concatHex, encodeAbiParameters, getAddress, keccak256 } from "viem";
import type { BetStorageRow, EpochStorageRow } from "../../server/storage";
import { APP_CHAIN_ID, CONTRACT_ADDRESS } from "./constants";
import { computeWinningAmountWei, parseLineaAmountWei } from "./tokenAmountMath";

export const SEASON_MERKLE_META_KEY = "season:merkle:latest:v1";
export const SEASON_MERKLE_HISTORY_META_KEY = "season:merkle:history:v1";
export const SEASON_MERKLE_RETENTION_MS = 30 * 86_400_000;
export const SEASON_XP_STAKE_UNIT_LINEA = 100;
export const SEASON_XP_MAX_STAKE_BONUS_PER_EPOCH = 250;
// Linea produces ~1 block every 2 seconds (~43,200 blocks per UTC calendar day).
export const SEASON_XP_BLOCKS_PER_DAY = 43_200;
export const SEASON_XP_SECONDS_PER_DAY = 86_400;
const WEI_FIXTURE_INTEGER_RE = /^\d+$/;

export interface BlockTimestampSample {
  blockNumber: number;
  timestampSec: number;
}

export interface SeasonXpMinerSummary {
  rank: number;
  address: string;
  name?: string;
  xp: number;
  roundsPlayed: number;
  wins: number;
  rareHits: number;
  streakDays: number;
  streakMultiplier: number;
  estSharePct: number;
  verifiedHuman?: boolean;
  pohMultiplier?: number;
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
  verifiedHuman?: boolean;
  pohMultiplier?: number;
}

export interface SeasonXpPohMetrics {
  enabled: boolean;
  xpMultiplier: number;
  verifiedMiners: number;
  totalMiners: number;
  verifiedUserTransactions: number;
  totalUserTransactions: number;
  verifiedTxSharePct: number;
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

export interface SeasonMerkleDomain {
  chainId?: bigint | number;
  contractAddress?: `0x${string}`;
}

export function computeSeasonXpDoubleLeaf(
  week: bigint,
  userAddress: `0x${string}`,
  amountWei: bigint,
  domain?: SeasonMerkleDomain,
): `0x${string}` {
  const chainId = BigInt(domain?.chainId ?? APP_CHAIN_ID);
  const contractAddress = getAddress(domain?.contractAddress ?? CONTRACT_ADDRESS);
  const checksummed = getAddress(userAddress);
  const inner = keccak256(
    encodeAbiParameters(
      [
        { type: "uint256" },
        { type: "address" },
        { type: "uint256" },
        { type: "address" },
        { type: "uint256" },
      ],
      [chainId, contractAddress, week, checksummed, amountWei],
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
  chainId = APP_CHAIN_ID,
  contractAddress = CONTRACT_ADDRESS,
}: {
  week: number;
  miners: readonly Pick<SeasonXpMinerSummary, "address" | "xp">[];
  totalBudgetWei: bigint;
  now?: number;
  chainId?: bigint | number;
  contractAddress?: `0x${string}`;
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
      leaf: computeSeasonXpDoubleLeaf(BigInt(week), item.address, item.amountWei, {
        chainId,
        contractAddress,
      }),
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

export interface SeasonXpUserEpochContribution {
  address: string;
  totalStakeNum: number;
  totalStakeWei: bigint;
  winningTileStakeWei: bigint;
  hasWinningTileBet: boolean;
  minBlockNumber: number | null;
  txCount?: number;
}

export interface SeasonXpEpochSummary {
  epochKey: string;
  epochNum: number;
  weiFixture: boolean;
  winningTileTotalWei: bigint;
  resolvedBlockNumber: number | null;
  users: Map<string, SeasonXpUserEpochContribution>;
}

function parsePositiveBlockNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function computeMaxConsecutiveActiveDays(dayBuckets: ReadonlySet<number>): number {
  if (dayBuckets.size === 0) return 1;
  const sorted = [...dayBuckets].sort((a, b) => a - b);
  let longest = 1;
  let current = 1;
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] === sorted[i - 1]! + 1) {
      current += 1;
      if (current > longest) longest = current;
    } else {
      current = 1;
    }
  }
  return Math.max(1, Math.min(7, longest));
}

export function computeEpochActiveDayBucket(
  anchorBlock: number | null,
  blockTimestamps?: ReadonlyMap<number, number>,
  sortedTimestampSamples?: readonly BlockTimestampSample[],
): number | null {
  if (anchorBlock === null || !Number.isFinite(anchorBlock) || anchorBlock <= 0) return null;

  const directTimestamp = blockTimestamps?.get(anchorBlock);
  if (typeof directTimestamp === "number" && Number.isFinite(directTimestamp) && directTimestamp > 0) {
    return Math.floor(directTimestamp / SEASON_XP_SECONDS_PER_DAY);
  }

  if (sortedTimestampSamples && sortedTimestampSamples.length > 0) {
    let low = 0;
    let high = sortedTimestampSamples.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const sample = sortedTimestampSamples[mid]!;
      if (sample.blockNumber === anchorBlock) {
        return Math.floor(sample.timestampSec / SEASON_XP_SECONDS_PER_DAY);
      }
      if (sample.blockNumber < anchorBlock) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    const left = high >= 0 ? sortedTimestampSamples[high] : undefined;
    const right = low < sortedTimestampSamples.length ? sortedTimestampSamples[low] : undefined;
    if (left && right && right.blockNumber > left.blockNumber) {
      const ratio = (anchorBlock - left.blockNumber) / (right.blockNumber - left.blockNumber);
      const interpolatedSec = left.timestampSec + ratio * (right.timestampSec - left.timestampSec);
      return Math.floor(interpolatedSec / SEASON_XP_SECONDS_PER_DAY);
    }
    const fallbackSecondsPerBlock = SEASON_XP_SECONDS_PER_DAY / SEASON_XP_BLOCKS_PER_DAY;
    const anchor = left ?? right;
    if (anchor) {
      const estimatedSec = anchor.timestampSec + (anchorBlock - anchor.blockNumber) * fallbackSecondsPerBlock;
      if (estimatedSec > 0) {
        return Math.floor(estimatedSec / SEASON_XP_SECONDS_PER_DAY);
      }
    }
  }

  return Math.floor(anchorBlock / SEASON_XP_BLOCKS_PER_DAY);
}

export function summarizeSeasonXpEpoch(
  epochKey: string,
  epochRow: EpochStorageRow | undefined,
  bets: readonly BetStorageRow[],
): SeasonXpEpochSummary {
  const epochNum = Number.parseInt(epochKey, 10);
  const safeEpochNum = Number.isSafeInteger(epochNum) ? epochNum : 0;
  const winningTile = epochRow && Number.isSafeInteger(epochRow.winningTile) && epochRow.winningTile >= 1
    ? epochRow.winningTile
    : 0;

  let weiFixture = false;
  let winningTileTotalWei = 0n;
  const users = new Map<string, SeasonXpUserEpochContribution>();
  const txKeysByUser = new Map<string, Set<string>>();
  const addressCache = new Map<string, string | null>();

  for (let betIndex = 0; betIndex < bets.length; betIndex += 1) {
    const bet = bets[betIndex]!;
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

    const betIsWeiFixture = isWeiFixtureBet(bet);
    if (betIsWeiFixture) weiFixture = true;

    const betTotalWei = parseBetTotalWei(bet, betIsWeiFixture);
    const betWinWei = winningTile > 0 ? parseBetWinningTileWei(bet, winningTile, betIsWeiFixture) : 0n;
    if (winningTile > 0 && betWinWei > 0n) {
      winningTileTotalWei += betWinWei;
    }

    const betStakeNum =
      Number.isFinite(bet.totalAmountNum) && bet.totalAmountNum > 0
        ? bet.totalAmountNum
        : Number(betTotalWei) / 1e18;

    const userKey = normalizedAddr.toLowerCase();
    let userTxKeys = txKeysByUser.get(userKey);
    if (!userTxKeys) {
      userTxKeys = new Set<string>();
      txKeysByUser.set(userKey, userTxKeys);
    }
    const normalizedTxKey = bet.txHash?.trim() ? bet.txHash.trim().toLowerCase() : `row:${betIndex}`;
    userTxKeys.add(normalizedTxKey);

    const existing = users.get(userKey);
    const hasWinTile = Boolean(winningTile > 0 && bet.tileIds.includes(winningTile));
    const betBlockNumber = parsePositiveBlockNumber(bet.blockNumber);
    if (existing) {
      existing.totalStakeNum += betStakeNum;
      existing.totalStakeWei += betTotalWei;
      existing.winningTileStakeWei += betWinWei;
      existing.hasWinningTileBet ||= hasWinTile;
      existing.txCount = userTxKeys.size;
      if (betBlockNumber !== null && (existing.minBlockNumber === null || betBlockNumber < existing.minBlockNumber)) {
        existing.minBlockNumber = betBlockNumber;
      }
    } else {
      users.set(userKey, {
        address: normalizedAddr,
        totalStakeNum: betStakeNum,
        totalStakeWei: betTotalWei,
        winningTileStakeWei: betWinWei,
        hasWinningTileBet: hasWinTile,
        minBlockNumber: betBlockNumber,
        txCount: userTxKeys.size,
      });
    }
  }

  return {
    epochKey,
    epochNum: safeEpochNum,
    weiFixture,
    winningTileTotalWei,
    resolvedBlockNumber: parsePositiveBlockNumber(epochRow?.resolvedBlock),
    users,
  };
}

export function scoreSeasonXpFromEpochSummaries({
  epochs,
  epochSummaries,
  targetAddress,
  miningHourEpochSet,
  verifiedHumanAddresses,
  pohEnabled = false,
  pohXpMultiplier = 1.25,
  blockTimestamps,
  timestampSamples,
}: {
  epochs: Record<string, EpochStorageRow>;
  epochSummaries: Iterable<SeasonXpEpochSummary>;
  targetAddress?: string | null;
  miningHourEpochSet?: ReadonlySet<string>;
  verifiedHumanAddresses?: ReadonlySet<string>;
  pohEnabled?: boolean;
  pohXpMultiplier?: number;
  blockTimestamps?: ReadonlyMap<number, number>;
  timestampSamples?: readonly BlockTimestampSample[];
}): {
  leaderboard: SeasonXpMinerSummary[];
  allMiners: SeasonXpMinerSummary[];
  totalXp: number;
  activeMiners: number;
  userSummary: SeasonXpUserSummary | null;
  pohMetrics: SeasonXpPohMetrics;
} {
  const sortedTimestampSamples = timestampSamples && timestampSamples.length > 0
    ? [...timestampSamples]
        .filter((s) => Number.isFinite(s.blockNumber) && s.blockNumber > 0 && Number.isFinite(s.timestampSec) && s.timestampSec > 0)
        .sort((a, b) => a.blockNumber - b.blockNumber)
    : undefined;
  const effectivePohActive = Boolean(pohEnabled || (verifiedHumanAddresses && verifiedHumanAddresses.size > 0));
  const boundedPohMultiplier =
    Number.isFinite(pohXpMultiplier) && pohXpMultiplier >= 1.0 && pohXpMultiplier <= 2.0
      ? Number(pohXpMultiplier.toFixed(2))
      : 1.25;
  const byUserEpochs = new Map<
    string,
    {
      address: string;
      entries: Array<{
        epochKey: string;
        epochNum: number;
        weiFixture: boolean;
        winningTileTotalWei: bigint;
        resolvedBlockNumber: number | null;
        contribution: SeasonXpUserEpochContribution;
      }>;
    }
  >();

  for (const summary of epochSummaries) {
    for (const [userKey, contribution] of summary.users) {
      let userRecord = byUserEpochs.get(userKey);
      if (!userRecord) {
        userRecord = { address: contribution.address, entries: [] };
        byUserEpochs.set(userKey, userRecord);
      }
      userRecord.entries.push({
        epochKey: summary.epochKey,
        epochNum: summary.epochNum,
        weiFixture: summary.weiFixture,
        winningTileTotalWei: summary.winningTileTotalWei,
        resolvedBlockNumber: summary.resolvedBlockNumber,
        contribution,
      });
    }
  }

  let verifiedMiners = 0;
  let verifiedUserTransactions = 0;
  let totalUserTransactions = 0;

  const scored: Array<Omit<SeasonXpMinerSummary, "rank" | "estSharePct">> = [];
  for (const [userKey, userRecord] of byUserEpochs.entries()) {
    const orderedEpochs = userRecord.entries.sort((a, b) => {
      if (a.epochNum !== b.epochNum) return a.epochNum - b.epochNum;
      return a.epochKey.localeCompare(b.epochKey);
    });

    let rawXp = 0;
    let wins = 0;
    let rareHits = 0;
    let userTxCount = 0;
    const activeDayBuckets = new Set<number>();

    for (const { epochKey, weiFixture, winningTileTotalWei, resolvedBlockNumber, contribution: epochAgg } of orderedEpochs) {
      userTxCount += Math.max(1, epochAgg.txCount ?? 1);
      const anchorBlock = epochAgg.minBlockNumber ?? resolvedBlockNumber;
      const dayBucket = computeEpochActiveDayBucket(anchorBlock, blockTimestamps, sortedTimestampSamples);
      if (dayBucket !== null) {
        activeDayBuckets.add(dayBucket);
      }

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
        epochXp += 30;

        const poolStr =
          epochRow.rewardPool !== undefined && epochRow.rewardPool !== ""
            ? epochRow.rewardPool
            : epochRow.totalPool;
        const rewardPoolWei = parseEpochPoolWei(poolStr, weiFixture);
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
      }

      rawXp += epochXp;
    }

    totalUserTransactions += userTxCount;
    const isVerifiedHuman = Boolean(verifiedHumanAddresses?.has(userKey));
    if (isVerifiedHuman) {
      verifiedMiners += 1;
      verifiedUserTransactions += userTxCount;
    }

    const roundsPlayed = orderedEpochs.length;
    const streakDays = computeMaxConsecutiveActiveDays(activeDayBuckets);
    const streakMultiplier = getStreakMultiplier(streakDays);
    const appliedPohMultiplier = isVerifiedHuman ? boundedPohMultiplier : 1.0;
    const xp = Math.round(rawXp * streakMultiplier * appliedPohMultiplier);
    scored.push({
      address: userRecord.address,
      xp,
      roundsPlayed,
      wins,
      rareHits,
      streakDays,
      streakMultiplier,
      ...(isVerifiedHuman ? { verifiedHuman: true, pohMultiplier: appliedPohMultiplier } : {}),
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
  const targetIsVerified = Boolean(normalizedTarget && verifiedHumanAddresses?.has(normalizedTarget));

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
          ...(targetIsVerified ? { verifiedHuman: true, pohMultiplier: boundedPohMultiplier } : {}),
        }
    : null;

  const pohMetrics: SeasonXpPohMetrics = {
    enabled: effectivePohActive,
    xpMultiplier: effectivePohActive ? boundedPohMultiplier : 1.0,
    verifiedMiners,
    totalMiners: ranked.length,
    verifiedUserTransactions,
    totalUserTransactions,
    verifiedTxSharePct:
      totalUserTransactions > 0
        ? Number(((verifiedUserTransactions / totalUserTransactions) * 100).toFixed(2))
        : 0,
  };

  return {
    leaderboard: ranked.slice(0, 25),
    allMiners: ranked,
    totalXp,
    activeMiners: ranked.length,
    userSummary,
    pohMetrics,
  };
}

export function computeSeasonXpBoard({
  epochs,
  bets,
  targetAddress,
  miningHourEpochSet,
  verifiedHumanAddresses,
  pohEnabled = false,
  pohXpMultiplier = 1.25,
  blockTimestamps,
  timestampSamples,
}: {
  epochs: Record<string, EpochStorageRow>;
  bets: readonly BetStorageRow[];
  targetAddress?: string | null;
  miningHourEpochSet?: ReadonlySet<string>;
  verifiedHumanAddresses?: ReadonlySet<string>;
  pohEnabled?: boolean;
  pohXpMultiplier?: number;
  blockTimestamps?: ReadonlyMap<number, number>;
  timestampSamples?: readonly BlockTimestampSample[];
}): {
  leaderboard: SeasonXpMinerSummary[];
  allMiners: SeasonXpMinerSummary[];
  totalXp: number;
  activeMiners: number;
  userSummary: SeasonXpUserSummary | null;
  pohMetrics: SeasonXpPohMetrics;
} {
  const betsByEpoch = new Map<string, BetStorageRow[]>();
  for (const bet of bets) {
    let list = betsByEpoch.get(bet.epoch);
    if (!list) {
      list = [];
      betsByEpoch.set(bet.epoch, list);
    }
    list.push(bet);
  }

  const epochSummaries: SeasonXpEpochSummary[] = [];
  for (const [epochKey, epochBets] of betsByEpoch) {
    epochSummaries.push(summarizeSeasonXpEpoch(epochKey, epochs[epochKey], epochBets));
  }

  return scoreSeasonXpFromEpochSummaries({
    epochs,
    epochSummaries,
    targetAddress,
    miningHourEpochSet,
    verifiedHumanAddresses,
    pohEnabled,
    pohXpMultiplier,
    blockTimestamps,
    timestampSamples,
  });
}

import { formatUnits, getAddress } from "viem";
import { LEADERBOARD_TOP_N } from "../../app/lib/constants";
import {
  computeWinningAmountWei,
  formatLineaAmountFixed,
  formatLineaWeiDisplayNumber,
  parseLineaAmountWei,
} from "../../app/lib/tokenAmountMath";
import { prepareCached } from "../db";
import {
  CURRENT_STORAGE_SCOPE,
  type EpochStorageRow,
  LEADERBOARD_READ_MODEL_VERSION,
  SCOPED_BETS_TABLE,
  SCOPED_EPOCHS_TABLE,
  SCOPED_LEADERBOARD_DIRTY_TABLE,
  SCOPED_LEADERBOARD_READ_MODEL_TABLE,
  SCOPED_REWARD_CLAIMS_TABLE,
  SEASON_XP_READ_MODEL_REVISION_META_KEY,
  bumpPublicReadModelRevision,
  getDeferLeaderboardRebuildDepth,
  getEpochMap,
  getMetaBigInt,
  intToBool,
  parseJsonArray,
  parseSafeNonNegativeCount,
  parseSafePositiveIntegerString,
  readRawPublicReadModelRevision,
  readSqliteDataVersion,
  registerPublicRevisionBumpSync,
  registerRollbackLeaderboardReset,
  runInTransaction,
  setDeferredLeaderboardRebuildNeeded,
} from "./core";
import { isGlobalStatsAggregateDirty } from "./globalStats";

type LeaderboardReadModelEntry = {
  address: string;
  value: string;
  valueNum: number;
  extra?: string;
};

export type LeaderboardReadModel = {
  biggestSingleWin: LeaderboardReadModelEntry[];
  luckiest: LeaderboardReadModelEntry[];
  oneTileWonder: LeaderboardReadModelEntry[];
  mostWins: LeaderboardReadModelEntry[];
  whales: LeaderboardReadModelEntry[];
  underdog: LeaderboardReadModelEntry[];
  luckyTile: Array<{ tileId: number; wins: number; pct: number }>;
};

type LeaderboardReadModelRecord = Record<string, unknown>;

export type LeaderboardUserRankEntry = LeaderboardReadModelEntry & { rank: number };

export type LeaderboardUserRanks = {
  biggestSingleWin: LeaderboardUserRankEntry | null;
  luckiest: LeaderboardUserRankEntry | null;
  oneTileWonder: LeaderboardUserRankEntry | null;
  mostWins: LeaderboardUserRankEntry | null;
  whales: LeaderboardUserRankEntry | null;
  underdog: LeaderboardUserRankEntry | null;
};

function normalizeLeaderboardAddress(value: string): `0x${string}` | null {
  try {
    return getAddress(value).toLowerCase() as `0x${string}`;
  } catch {
    return null;
  }
}

function compareLeaderboardBigIntDesc(left: bigint, right: bigint) {
  if (left === right) return 0;
  return left > right ? -1 : 1;
}

function getLeaderboardWinningTile(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= 25
    ? value
    : null;
}

function formatLeaderboardAmount(wei: bigint) {
  return formatLineaAmountFixed(wei, 2);
}

function toLeaderboardDisplayNumber(wei: bigint) {
  return formatLineaWeiDisplayNumber(wei);
}

type RawLeaderboardBetRow = {
  user?: unknown;
  epoch?: unknown;
  tile_ids_json?: unknown;
  amounts_json?: unknown;
  total_amount?: unknown;
};

type RawLeaderboardClaimRow = {
  epoch?: unknown;
  user?: unknown;
  reward?: unknown;
  win_amount?: unknown;
};

type LeaderboardUnderdogCandidate = {
  address: string;
  rewardWei: bigint;
  tile: number;
  tilePoolWei: bigint;
};

type EpochLeaderboardContribution = {
  winningTile: number | null;
  wageredByUser: Map<string, bigint>;
  claimsByUser: Map<string, { totalWon: bigint; winCount: number; maxSingleWin: bigint }>;
  maxSingleTileWinByUser: Map<string, bigint>;
  underdogCandidates: LeaderboardUnderdogCandidate[];
};

type UserLeaderboardAggregate = {
  totalWagered: bigint;
  totalWon: bigint;
  winCount: number;
  maxClaimByEpoch: Map<number, bigint>;
  maxTileWinByEpoch: Map<number, bigint>;
  cachedMaxSingleWin: bigint | null;
  cachedMaxSingleTileWin: bigint | null;
};

type LeaderboardEpochIndex = {
  scope: string;
  revision: string;
  epochs: Map<number, EpochLeaderboardContribution>;
  luckyTileWins: Map<number, number>;
  resolvedCount: number;
  users: Map<string, UserLeaderboardAggregate>;
  addressCache: Map<string, `0x${string}` | null>;
};

let leaderboardEpochIndex: LeaderboardEpochIndex | null = null;
let leaderboardUserRankIndexCache: {
  scope: string;
  revision: string;
  byAddress: Map<string, LeaderboardUserRanks>;
} | null = null;
const pendingLeaderboardDirtyEpochs = new Set<number>();
let forceFullLeaderboardRebuild = false;

export function resetLeaderboardEpochIndexCache() {
  leaderboardEpochIndex = null;
  leaderboardUserRankIndexCache = null;
  pendingLeaderboardDirtyEpochs.clear();
  forceFullLeaderboardRebuild = false;
}

export function markLeaderboardEpochDirtyInTransaction(epochNumber: number) {
  if (Number.isSafeInteger(epochNumber) && epochNumber > 0) {
    pendingLeaderboardDirtyEpochs.add(epochNumber);
  }
}

function compareUnderdogCandidate(left: LeaderboardUnderdogCandidate, right: LeaderboardUnderdogCandidate) {
  if (left.tilePoolWei !== right.tilePoolWei) return left.tilePoolWei < right.tilePoolWei ? -1 : 1;
  return compareLeaderboardBigIntDesc(left.rewardWei, right.rewardWei) || left.address.localeCompare(right.address);
}

function resolveLeaderboardAddressWithCache(
  rawUser: unknown,
  addressCache: Map<string, `0x${string}` | null>,
): `0x${string}` | null {
  if (typeof rawUser !== "string" || !rawUser) return null;
  const cached = addressCache.get(rawUser);
  if (cached !== undefined) return cached;
  const normalized = normalizeLeaderboardAddress(rawUser);
  addressCache.set(rawUser, normalized);
  return normalized;
}

function buildEpochLeaderboardContribution(
  epochRow: EpochStorageRow | undefined,
  epochBets: readonly RawLeaderboardBetRow[],
  epochClaims: readonly RawLeaderboardClaimRow[],
  addressCache: Map<string, `0x${string}` | null>,
): EpochLeaderboardContribution | null {
  const winningTile = epochRow ? getLeaderboardWinningTile(epochRow.winningTile) : null;
  if (winningTile === null && epochBets.length === 0 && epochClaims.length === 0) {
    return null;
  }

  const wageredByUser = new Map<string, bigint>();
  const userWinningAmounts = new Map<string, bigint>();
  const winningBetRecords: Array<{ address: `0x${string}`; winningAmountWei: bigint }> = [];
  for (const bet of epochBets) {
    const address = resolveLeaderboardAddressWithCache(bet.user, addressCache);
    if (!address) continue;
    const totalAmountStr = String(bet.total_amount ?? "0");
    wageredByUser.set(address, (wageredByUser.get(address) ?? 0n) + parseLineaAmountWei(totalAmountStr));
    if (winningTile === null) continue;
    const tileIds = parseJsonArray<number>(bet.tile_ids_json);
    if (!tileIds.includes(winningTile)) continue;
    const amounts = bet.amounts_json ? parseJsonArray<string>(bet.amounts_json) : undefined;
    const winningAmountWei = computeWinningAmountWei(tileIds, amounts, winningTile, totalAmountStr);
    if (winningAmountWei <= 0n) continue;
    userWinningAmounts.set(address, (userWinningAmounts.get(address) ?? 0n) + winningAmountWei);
    winningBetRecords.push({ address, winningAmountWei });
  }

  const claimsByUser = new Map<string, { totalWon: bigint; winCount: number; maxSingleWin: bigint }>();
  const rewardByUser = new Map<string, bigint>();
  const underdogCandidates: LeaderboardUnderdogCandidate[] = [];
  const rewardPoolWei = winningTile !== null && epochRow ? parseLineaAmountWei(epochRow.rewardPool) : 0n;
  for (const claim of epochClaims) {
    const address = resolveLeaderboardAddressWithCache(claim.user, addressCache);
    if (!address) continue;
    const totalRewardWei = parseLineaAmountWei(String(claim.reward ?? "0"));
    const hasExplicitWinAmount = claim.win_amount !== undefined && claim.win_amount !== null && String(claim.win_amount).trim() !== "";
    const rewardWei = hasExplicitWinAmount
      ? parseLineaAmountWei(String(claim.win_amount))
      : totalRewardWei;
    // Exclude pure Near-Miss rebates (win_amount == 0) from winCount, biggestSingleWin, and Underdog pool calculations.
    if (rewardWei <= 0n) continue;
    rewardByUser.set(address, (rewardByUser.get(address) ?? 0n) + rewardWei);
    const prevClaimStats = claimsByUser.get(address);
    if (prevClaimStats) {
      prevClaimStats.totalWon += rewardWei;
      prevClaimStats.winCount += 1;
      if (rewardWei > prevClaimStats.maxSingleWin) prevClaimStats.maxSingleWin = rewardWei;
    } else {
      claimsByUser.set(address, { totalWon: rewardWei, winCount: 1, maxSingleWin: rewardWei });
    }
    if (winningTile === null || rewardPoolWei <= 0n) continue;
    const userWinningWei = userWinningAmounts.get(address) ?? 0n;
    if (userWinningWei <= 0n) continue;
    const tilePoolWei = (rewardPoolWei * userWinningWei) / rewardWei;
    if (tilePoolWei <= 0n) continue;
    underdogCandidates.push({ address, rewardWei, tile: winningTile, tilePoolWei });
  }
  if (underdogCandidates.length > LEADERBOARD_TOP_N) {
    underdogCandidates.sort(compareUnderdogCandidate);
    underdogCandidates.length = LEADERBOARD_TOP_N;
  }

  const maxSingleTileWinByUser = new Map<string, bigint>();
  for (const winBet of winningBetRecords) {
    const userWinningWei = userWinningAmounts.get(winBet.address) ?? 0n;
    const rewardWei = rewardByUser.get(winBet.address) ?? 0n;
    if (userWinningWei <= 0n || rewardWei <= 0n) continue;
    const singleTileRewardWei = (rewardWei * winBet.winningAmountWei) / userWinningWei;
    if (singleTileRewardWei > (maxSingleTileWinByUser.get(winBet.address) ?? 0n)) {
      maxSingleTileWinByUser.set(winBet.address, singleTileRewardWei);
    }
  }

  return {
    winningTile,
    wageredByUser,
    claimsByUser,
    maxSingleTileWinByUser,
    underdogCandidates,
  };
}

function getOrCreateUserAggregate(index: LeaderboardEpochIndex, address: string): UserLeaderboardAggregate {
  let entry = index.users.get(address);
  if (!entry) {
    entry = {
      totalWagered: 0n,
      totalWon: 0n,
      winCount: 0,
      maxClaimByEpoch: new Map(),
      maxTileWinByEpoch: new Map(),
      cachedMaxSingleWin: 0n,
      cachedMaxSingleTileWin: 0n,
    };
    index.users.set(address, entry);
  }
  return entry;
}

function replaceEpochInLeaderboardIndex(
  index: LeaderboardEpochIndex,
  epochNumber: number,
  nextContribution: EpochLeaderboardContribution | null,
) {
  const prev = index.epochs.get(epochNumber);
  if (prev) {
    if (prev.winningTile !== null) {
      const nextCount = (index.luckyTileWins.get(prev.winningTile) ?? 0) - 1;
      if (nextCount > 0) {
        index.luckyTileWins.set(prev.winningTile, nextCount);
      } else {
        index.luckyTileWins.delete(prev.winningTile);
      }
      index.resolvedCount = Math.max(0, index.resolvedCount - 1);
    }
    for (const [address, wagerWei] of prev.wageredByUser) {
      const user = index.users.get(address);
      if (user) user.totalWagered -= wagerWei;
    }
    for (const [address, claimStats] of prev.claimsByUser) {
      const user = index.users.get(address);
      if (!user) continue;
      user.totalWon -= claimStats.totalWon;
      user.winCount -= claimStats.winCount;
      const removedMax = user.maxClaimByEpoch.get(epochNumber);
      user.maxClaimByEpoch.delete(epochNumber);
      if (removedMax !== undefined && user.cachedMaxSingleWin !== null && removedMax >= user.cachedMaxSingleWin) {
        user.cachedMaxSingleWin = null;
      }
    }
    for (const [address] of prev.maxSingleTileWinByUser) {
      const user = index.users.get(address);
      if (!user) continue;
      const removedMax = user.maxTileWinByEpoch.get(epochNumber);
      user.maxTileWinByEpoch.delete(epochNumber);
      if (removedMax !== undefined && user.cachedMaxSingleTileWin !== null && removedMax >= user.cachedMaxSingleTileWin) {
        user.cachedMaxSingleTileWin = null;
      }
    }
    index.epochs.delete(epochNumber);
  }

  if (nextContribution) {
    index.epochs.set(epochNumber, nextContribution);
    if (nextContribution.winningTile !== null) {
      index.luckyTileWins.set(
        nextContribution.winningTile,
        (index.luckyTileWins.get(nextContribution.winningTile) ?? 0) + 1,
      );
      index.resolvedCount += 1;
    }
    for (const [address, wagerWei] of nextContribution.wageredByUser) {
      const user = getOrCreateUserAggregate(index, address);
      user.totalWagered += wagerWei;
    }
    for (const [address, claimStats] of nextContribution.claimsByUser) {
      const user = getOrCreateUserAggregate(index, address);
      user.totalWon += claimStats.totalWon;
      user.winCount += claimStats.winCount;
      if (claimStats.maxSingleWin > 0n) {
        user.maxClaimByEpoch.set(epochNumber, claimStats.maxSingleWin);
        if (user.cachedMaxSingleWin !== null && claimStats.maxSingleWin > user.cachedMaxSingleWin) {
          user.cachedMaxSingleWin = claimStats.maxSingleWin;
        }
      }
    }
    for (const [address, tileWinWei] of nextContribution.maxSingleTileWinByUser) {
      if (tileWinWei <= 0n) continue;
      const user = getOrCreateUserAggregate(index, address);
      user.maxTileWinByEpoch.set(epochNumber, tileWinWei);
      if (user.cachedMaxSingleTileWin !== null && tileWinWei > user.cachedMaxSingleTileWin) {
        user.cachedMaxSingleTileWin = tileWinWei;
      }
    }
  }
}

function getUserMaxSingleWin(user: UserLeaderboardAggregate): bigint {
  if (user.cachedMaxSingleWin !== null) return user.cachedMaxSingleWin;
  let max = 0n;
  for (const val of user.maxClaimByEpoch.values()) {
    if (val > max) max = val;
  }
  user.cachedMaxSingleWin = max;
  return max;
}

function getUserMaxSingleTileWin(user: UserLeaderboardAggregate): bigint {
  if (user.cachedMaxSingleTileWin !== null) return user.cachedMaxSingleTileWin;
  let max = 0n;
  for (const val of user.maxTileWinByEpoch.values()) {
    if (val > max) max = val;
  }
  user.cachedMaxSingleTileWin = max;
  return max;
}

function materializeLeaderboardFromIndex(index: LeaderboardEpochIndex): LeaderboardReadModel {
  const userRows: Array<{
    address: string;
    totalWagered: bigint;
    totalWon: bigint;
    maxSingleWin: bigint;
    winCount: number;
  }> = [];
  const oneTileCandidates: Array<[string, bigint]> = [];
  for (const [address, row] of index.users) {
    const maxSingleWin = getUserMaxSingleWin(row);
    const maxTileWin = getUserMaxSingleTileWin(row);
    if (row.totalWagered <= 0n && row.totalWon <= 0n && row.winCount <= 0 && maxSingleWin <= 0n && maxTileWin <= 0n) {
      index.users.delete(address);
      continue;
    }
    userRows.push({
      address,
      totalWagered: row.totalWagered,
      totalWon: row.totalWon,
      maxSingleWin,
      winCount: row.winCount,
    });
    if (maxTileWin > 0n) {
      oneTileCandidates.push([address, maxTileWin]);
    }
  }

  const underdogCandidates: LeaderboardUnderdogCandidate[] = [];
  for (const contribution of index.epochs.values()) {
    if (contribution.underdogCandidates.length > 0) {
      underdogCandidates.push(...contribution.underdogCandidates);
    }
  }

  const biggestSingleWin = userRows
    .filter((row) => row.maxSingleWin > 0n)
    .sort((left, right) => compareLeaderboardBigIntDesc(left.maxSingleWin, right.maxSingleWin) || left.address.localeCompare(right.address))
    .slice(0, LEADERBOARD_TOP_N)
    .map((row) => ({ address: row.address, value: formatLeaderboardAmount(row.maxSingleWin), valueNum: toLeaderboardDisplayNumber(row.maxSingleWin) }));
  const luckiest = userRows
    .filter((row) => row.totalWagered > 0n && row.totalWon > 0n)
    .map((row) => {
      const roiBasisPoints = (row.totalWon * 10_000n) / row.totalWagered;
      const roundedTenths = (roiBasisPoints + 5n) / 10n;
      return {
        address: row.address,
        value: `${roundedTenths / 10n}.${roundedTenths % 10n}%`,
        valueNum: Number(roiBasisPoints > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : roiBasisPoints) / 100,
        roiBasisPoints,
        extra: `won ${formatUnits(row.totalWon, 18)} / wagered ${formatUnits(row.totalWagered, 18)}`,
      };
    })
    .sort((left, right) => compareLeaderboardBigIntDesc(left.roiBasisPoints, right.roiBasisPoints) || left.address.localeCompare(right.address))
    .slice(0, LEADERBOARD_TOP_N)
    .map(({ address, value, valueNum, extra }) => ({ address, value, valueNum, extra }));
  const mostWins = userRows
    .filter((row) => row.winCount > 0)
    .sort((left, right) => right.winCount - left.winCount || left.address.localeCompare(right.address))
    .slice(0, LEADERBOARD_TOP_N)
    .map((row) => ({ address: row.address, value: String(row.winCount), valueNum: row.winCount }));
  const whales = userRows
    .filter((row) => row.totalWagered > 0n)
    .sort((left, right) => compareLeaderboardBigIntDesc(left.totalWagered, right.totalWagered) || left.address.localeCompare(right.address))
    .slice(0, LEADERBOARD_TOP_N)
    .map((row) => ({ address: row.address, value: formatLeaderboardAmount(row.totalWagered), valueNum: toLeaderboardDisplayNumber(row.totalWagered) }));
  const underdog = underdogCandidates
    .sort(compareUnderdogCandidate)
    .slice(0, LEADERBOARD_TOP_N)
    .map((row) => ({
      address: row.address,
      value: formatLeaderboardAmount(row.rewardWei),
      valueNum: toLeaderboardDisplayNumber(row.rewardWei),
      extra: `pool on tile ${row.tile} was ${formatLeaderboardAmount(row.tilePoolWei)} LINEA`,
    }));
  const oneTileWonder = oneTileCandidates
    .sort((left, right) => compareLeaderboardBigIntDesc(left[1], right[1]) || left[0].localeCompare(right[0]))
    .slice(0, LEADERBOARD_TOP_N)
    .map(([address, rewardWei]) => ({ address, value: formatLeaderboardAmount(rewardWei), valueNum: toLeaderboardDisplayNumber(rewardWei) }));
  const luckyTile = [...index.luckyTileWins.entries()]
    .map(([tileId, wins]) => ({ tileId, wins, pct: index.resolvedCount > 0 ? (wins / index.resolvedCount) * 100 : 0 }))
    .sort((left, right) => right.wins - left.wins || left.tileId - right.tileId);

  return { biggestSingleWin, luckiest, oneTileWonder, mostWins, whales, underdog, luckyTile };
}

function buildLeaderboardEpochIndexFromRaw(): LeaderboardEpochIndex {
  const epochs = getEpochMap();
  const rawBets = prepareCached(`
    SELECT user, epoch, tile_ids_json, amounts_json, total_amount
    FROM ${SCOPED_BETS_TABLE}
    WHERE scope = ?
  `).all(CURRENT_STORAGE_SCOPE) as RawLeaderboardBetRow[];
  const rawClaims = prepareCached(`
    SELECT epoch, user, reward, win_amount
    FROM ${SCOPED_REWARD_CLAIMS_TABLE}
    WHERE scope = ?
  `).all(CURRENT_STORAGE_SCOPE) as RawLeaderboardClaimRow[];

  const betsByEpoch = new Map<number, RawLeaderboardBetRow[]>();
  const allEpochNumbers = new Set<number>();
  for (const epochKey of Object.keys(epochs)) {
    const num = parseSafePositiveIntegerString(epochKey);
    if (num !== null) allEpochNumbers.add(num);
  }
  for (const bet of rawBets) {
    const num = parseSafePositiveIntegerString(String(bet.epoch ?? ""));
    if (num === null) continue;
    allEpochNumbers.add(num);
    let bucket = betsByEpoch.get(num);
    if (!bucket) {
      bucket = [];
      betsByEpoch.set(num, bucket);
    }
    bucket.push(bet);
  }
  const claimsByEpoch = new Map<number, RawLeaderboardClaimRow[]>();
  for (const claim of rawClaims) {
    const num = parseSafePositiveIntegerString(String(claim.epoch ?? ""));
    if (num === null) continue;
    allEpochNumbers.add(num);
    let bucket = claimsByEpoch.get(num);
    if (!bucket) {
      bucket = [];
      claimsByEpoch.set(num, bucket);
    }
    bucket.push(claim);
  }

  const index: LeaderboardEpochIndex = {
    scope: CURRENT_STORAGE_SCOPE,
    revision: readRawPublicReadModelRevision(),
    epochs: new Map(),
    luckyTileWins: new Map(),
    resolvedCount: 0,
    users: new Map(),
    addressCache: new Map(),
  };

  for (const epochNumber of allEpochNumbers) {
    const contribution = buildEpochLeaderboardContribution(
      epochs[String(epochNumber)],
      betsByEpoch.get(epochNumber) ?? [],
      claimsByEpoch.get(epochNumber) ?? [],
      index.addressCache,
    );
    replaceEpochInLeaderboardIndex(index, epochNumber, contribution);
  }
  return index;
}

function updateLeaderboardEpochIndexForEpochs(
  index: LeaderboardEpochIndex,
  dirtyEpochs: ReadonlySet<number>,
) {
  const dirtyList = [...dirtyEpochs].filter((ep) => Number.isSafeInteger(ep) && ep > 0);
  if (dirtyList.length === 0) return;

  const selectEpochsBatchStmt = prepareCached(`
    SELECT epoch, winning_tile, total_pool, reward_pool, fee, jackpot_bonus,
           is_daily_jackpot, is_weekly_jackpot, resolved_block
    FROM ${SCOPED_EPOCHS_TABLE}
    WHERE scope = ? AND epoch IN (SELECT value FROM json_each(?))
  `);
  const selectBetsBatchStmt = prepareCached(`
    SELECT user, epoch, tile_ids_json, amounts_json, total_amount
    FROM ${SCOPED_BETS_TABLE}
    WHERE scope = ? AND epoch IN (SELECT value FROM json_each(?))
  `);
  const selectClaimsBatchStmt = prepareCached(`
    SELECT epoch, user, reward, win_amount
    FROM ${SCOPED_REWARD_CLAIMS_TABLE}
    WHERE scope = ? AND epoch IN (SELECT value FROM json_each(?))
  `);

  const chunkSize = 400;
  for (let offset = 0; offset < dirtyList.length; offset += chunkSize) {
    const slice = dirtyList.slice(offset, offset + chunkSize);
    const sliceJson = JSON.stringify(slice);

    const epochRows = selectEpochsBatchStmt.all(
      CURRENT_STORAGE_SCOPE,
      sliceJson,
    ) as Array<Record<string, unknown>>;
    const epochByNumber = new Map<number, EpochStorageRow>();
    for (const rawEpoch of epochRows) {
      const epNum = Number(rawEpoch.epoch ?? 0);
      if (!Number.isSafeInteger(epNum) || epNum <= 0) continue;
      epochByNumber.set(epNum, {
        winningTile: Number(rawEpoch.winning_tile ?? 0),
        totalPool: String(rawEpoch.total_pool ?? "0"),
        rewardPool: String(rawEpoch.reward_pool ?? "0"),
        fee: rawEpoch.fee == null ? undefined : String(rawEpoch.fee),
        jackpotBonus: rawEpoch.jackpot_bonus == null ? undefined : String(rawEpoch.jackpot_bonus),
        isDailyJackpot: intToBool(rawEpoch.is_daily_jackpot),
        isWeeklyJackpot: intToBool(rawEpoch.is_weekly_jackpot),
        resolvedBlock: rawEpoch.resolved_block == null ? undefined : String(rawEpoch.resolved_block),
      });
    }

    const betRows = selectBetsBatchStmt.all(
      CURRENT_STORAGE_SCOPE,
      sliceJson,
    ) as RawLeaderboardBetRow[];
    const betsByEpoch = new Map<number, RawLeaderboardBetRow[]>();
    for (const bet of betRows) {
      const epNum = parseSafePositiveIntegerString(String(bet.epoch ?? ""));
      if (epNum === null) continue;
      let bucket = betsByEpoch.get(epNum);
      if (!bucket) {
        bucket = [];
        betsByEpoch.set(epNum, bucket);
      }
      bucket.push(bet);
    }

    const claimRows = selectClaimsBatchStmt.all(
      CURRENT_STORAGE_SCOPE,
      sliceJson,
    ) as RawLeaderboardClaimRow[];
    const claimsByEpoch = new Map<number, RawLeaderboardClaimRow[]>();
    for (const claim of claimRows) {
      const epNum = parseSafePositiveIntegerString(String(claim.epoch ?? ""));
      if (epNum === null) continue;
      let bucket = claimsByEpoch.get(epNum);
      if (!bucket) {
        bucket = [];
        claimsByEpoch.set(epNum, bucket);
      }
      bucket.push(claim);
    }

    for (const epochNumber of slice) {
      const contribution = buildEpochLeaderboardContribution(
        epochByNumber.get(epochNumber),
        betsByEpoch.get(epochNumber) ?? [],
        claimsByEpoch.get(epochNumber) ?? [],
        index.addressCache,
      );
      replaceEpochInLeaderboardIndex(index, epochNumber, contribution);
    }
  }
}

function calculateLeaderboardReadModelFromRaw(): LeaderboardReadModel {
  if (
    leaderboardEpochIndex !== null &&
    leaderboardEpochIndex.scope === CURRENT_STORAGE_SCOPE &&
    leaderboardEpochIndex.revision === readRawPublicReadModelRevision() &&
    !forceFullLeaderboardRebuild &&
    pendingLeaderboardDirtyEpochs.size > 0
  ) {
    updateLeaderboardEpochIndexForEpochs(leaderboardEpochIndex, pendingLeaderboardDirtyEpochs);
    pendingLeaderboardDirtyEpochs.clear();
    return materializeLeaderboardFromIndex(leaderboardEpochIndex);
  }

  leaderboardEpochIndex = buildLeaderboardEpochIndexFromRaw();
  pendingLeaderboardDirtyEpochs.clear();
  forceFullLeaderboardRebuild = false;
  return materializeLeaderboardFromIndex(leaderboardEpochIndex);
}

export function isLeaderboardReadModelDirty() {
  return prepareCached(`SELECT 1 AS dirty FROM ${SCOPED_LEADERBOARD_DIRTY_TABLE} WHERE scope = ?`)
    .get(CURRENT_STORAGE_SCOPE) !== undefined;
}

function clearLeaderboardReadModelDirtyInTransaction() {
  prepareCached(`DELETE FROM ${SCOPED_LEADERBOARD_DIRTY_TABLE} WHERE scope = ?`).run(CURRENT_STORAGE_SCOPE);
}

let lastValidatedLeaderboardCache: {
  scope: string;
  payloadJson: string;
  decoded: LeaderboardReadModel;
} | null = null;

function writeLeaderboardReadModel(readModel: LeaderboardReadModel) {
  const payloadJson = JSON.stringify(readModel);
  prepareCached(`
    INSERT INTO ${SCOPED_LEADERBOARD_READ_MODEL_TABLE}(scope, model_version, payload_json)
    VALUES(?, ?, ?)
    ON CONFLICT(scope) DO UPDATE SET model_version = excluded.model_version, payload_json = excluded.payload_json
  `).run(CURRENT_STORAGE_SCOPE, LEADERBOARD_READ_MODEL_VERSION, payloadJson);
  lastValidatedLeaderboardCache = {
    scope: CURRENT_STORAGE_SCOPE,
    payloadJson,
    decoded: readModel,
  };
  leaderboardUserRankIndexCache = null;
}

export function rebuildLeaderboardReadModelInTransaction() {
  const readModel = calculateLeaderboardReadModelFromRaw();
  writeLeaderboardReadModel(readModel);
  clearLeaderboardReadModelDirtyInTransaction();
  return readModel;
}

export function ensureLeaderboardReadModelReadyInTransaction() {
  if (getDeferLeaderboardRebuildDepth() > 0) {
    return { needsRevisionBump: false };
  }
  const record = prepareCached(`
    SELECT model_version, payload_json FROM ${SCOPED_LEADERBOARD_READ_MODEL_TABLE} WHERE scope = ?
  `).get(CURRENT_STORAGE_SCOPE) as LeaderboardReadModelRecord | undefined;
  const wasDirty = isLeaderboardReadModelDirty();
  if (record === undefined) {
    forceFullLeaderboardRebuild = true;
    rebuildLeaderboardReadModelInTransaction();
    return { needsRevisionBump: wasDirty };
  }
  const modelVersion = parseSafeNonNegativeCount(record.model_version, "leaderboard read model version");
  if (modelVersion > LEADERBOARD_READ_MODEL_VERSION) {
    throw new Error("leaderboard read model version is newer than this runtime");
  }
  if (modelVersion !== LEADERBOARD_READ_MODEL_VERSION) {
    forceFullLeaderboardRebuild = true;
    rebuildLeaderboardReadModelInTransaction();
    return { needsRevisionBump: true };
  }
  if (wasDirty) {
    const canUseIncrementalCache =
      leaderboardEpochIndex !== null &&
      leaderboardEpochIndex.scope === CURRENT_STORAGE_SCOPE &&
      leaderboardEpochIndex.revision === readRawPublicReadModelRevision() &&
      !forceFullLeaderboardRebuild &&
      pendingLeaderboardDirtyEpochs.size > 0;
    if (!canUseIncrementalCache) {
      forceFullLeaderboardRebuild = true;
    }
    rebuildLeaderboardReadModelInTransaction();
    return { needsRevisionBump: true };
  }
  decodeLeaderboardReadModelRecord(record);
  return { needsRevisionBump: false };
}

export function ensureLeaderboardReadModel() {
  const wasDirtyBefore = isLeaderboardReadModelDirty();
  if (!wasDirtyBefore) {
    const existing = prepareCached(`
      SELECT model_version, payload_json FROM ${SCOPED_LEADERBOARD_READ_MODEL_TABLE} WHERE scope = ?
    `).get(CURRENT_STORAGE_SCOPE) as LeaderboardReadModelRecord | undefined;
    if (existing !== undefined && existing.model_version === LEADERBOARD_READ_MODEL_VERSION) {
      try {
        decodeLeaderboardReadModelRecord(existing);
        return;
      } catch {
        // Fall through to off-lock calculation when stored payload is malformed.
      }
    }
  }
  const revBefore = readRawPublicReadModelRevision();
  const dataVerBefore = readSqliteDataVersion();
  forceFullLeaderboardRebuild = true;
  const precomputedReadModel = calculateLeaderboardReadModelFromRaw();
  runInTransaction(() => {
    const unchanged =
      readSqliteDataVersion() === dataVerBefore &&
      readRawPublicReadModelRevision() === revBefore &&
      isLeaderboardReadModelDirty() === wasDirtyBefore;
    if (unchanged) {
      writeLeaderboardReadModel(precomputedReadModel);
      clearLeaderboardReadModelDirtyInTransaction();
      if (wasDirtyBefore) bumpPublicReadModelRevision();
      return;
    }
    const readiness = ensureLeaderboardReadModelReadyInTransaction();
    if (readiness.needsRevisionBump) bumpPublicReadModelRevision();
  }, "leaderboard_read_model_backfill");
}

export function finalizeLeaderboardReadModelAfterRawMutationInTransaction(rawChanged: boolean) {
  if (rawChanged || isLeaderboardReadModelDirty()) {
    if (!rawChanged && pendingLeaderboardDirtyEpochs.size === 0) {
      forceFullLeaderboardRebuild = true;
    }
    if (getDeferLeaderboardRebuildDepth() > 0) {
      setDeferredLeaderboardRebuildNeeded(true);
      return true;
    }
    rebuildLeaderboardReadModelInTransaction();
    return true;
  }
  return false;
}

function decodeLeaderboardReadModelRecord(record: LeaderboardReadModelRecord): LeaderboardReadModel {
  if (record.model_version !== LEADERBOARD_READ_MODEL_VERSION || typeof record.payload_json !== "string") {
    throw new Error("leaderboard read model is unavailable");
  }
  if (
    lastValidatedLeaderboardCache &&
    lastValidatedLeaderboardCache.scope === CURRENT_STORAGE_SCOPE &&
    lastValidatedLeaderboardCache.payloadJson === record.payload_json
  ) {
    return lastValidatedLeaderboardCache.decoded;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(record.payload_json);
  } catch {
    throw new Error("leaderboard read model payload is invalid");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("leaderboard read model payload is invalid");
  }
  const source = parsed as Record<string, unknown>;
  const decodeEntries = (key: keyof LeaderboardReadModel) => {
    const rows = source[key];
    if (!Array.isArray(rows) || rows.length > LEADERBOARD_TOP_N) throw new Error("leaderboard read model payload is invalid");
    return rows.map((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("leaderboard read model payload is invalid");
      const entry = row as Record<string, unknown>;
      if (typeof entry.address !== "string" || normalizeLeaderboardAddress(entry.address) !== entry.address ||
        typeof entry.value !== "string" || typeof entry.valueNum !== "number" || !Number.isFinite(entry.valueNum) ||
        (entry.extra !== undefined && typeof entry.extra !== "string")) {
        throw new Error("leaderboard read model payload is invalid");
      }
      return entry.extra === undefined
        ? { address: entry.address, value: entry.value, valueNum: entry.valueNum }
        : { address: entry.address, value: entry.value, valueNum: entry.valueNum, extra: entry.extra };
    });
  };
  const luckyTile = source.luckyTile;
  if (!Array.isArray(luckyTile) || luckyTile.length > 25) throw new Error("leaderboard read model payload is invalid");
  const decoded: LeaderboardReadModel = {
    biggestSingleWin: decodeEntries("biggestSingleWin"),
    luckiest: decodeEntries("luckiest"),
    oneTileWonder: decodeEntries("oneTileWonder"),
    mostWins: decodeEntries("mostWins"),
    whales: decodeEntries("whales"),
    underdog: decodeEntries("underdog"),
    luckyTile: luckyTile.map((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("leaderboard read model payload is invalid");
      const entry = row as Record<string, unknown>;
      if (typeof entry.tileId !== "number" || !Number.isSafeInteger(entry.tileId) || entry.tileId < 1 || entry.tileId > 25 ||
        typeof entry.wins !== "number" || !Number.isSafeInteger(entry.wins) || entry.wins < 0 ||
        typeof entry.pct !== "number" || !Number.isFinite(entry.pct)) {
        throw new Error("leaderboard read model payload is invalid");
      }
      return { tileId: Number(entry.tileId), wins: Number(entry.wins), pct: entry.pct };
    }),
  };
  lastValidatedLeaderboardCache = {
    scope: CURRENT_STORAGE_SCOPE,
    payloadJson: record.payload_json,
    decoded,
  };
  return decoded;
}

export function getLeaderboardReadModel() {
  if (isLeaderboardReadModelDirty()) throw new Error("Leaderboard read model source data is dirty");
  const record = prepareCached(`
    SELECT model_version, payload_json FROM ${SCOPED_LEADERBOARD_READ_MODEL_TABLE} WHERE scope = ?
  `).get(CURRENT_STORAGE_SCOPE) as LeaderboardReadModelRecord | undefined;
  if (record === undefined) throw new Error("leaderboard read model is unavailable");
  return decodeLeaderboardReadModelRecord(record);
}

function buildLeaderboardUserRankIndex(index: LeaderboardEpochIndex): Map<string, LeaderboardUserRanks> {
  const userRows: Array<{
    address: string;
    totalWagered: bigint;
    totalWon: bigint;
    maxSingleWin: bigint;
    winCount: number;
  }> = [];
  const oneTileCandidates: Array<[string, bigint]> = [];
  for (const [address, row] of index.users) {
    const maxSingleWin = getUserMaxSingleWin(row);
    const maxTileWin = getUserMaxSingleTileWin(row);
    if (row.totalWagered <= 0n && row.totalWon <= 0n && row.winCount <= 0 && maxSingleWin <= 0n && maxTileWin <= 0n) {
      continue;
    }
    userRows.push({
      address,
      totalWagered: row.totalWagered,
      totalWon: row.totalWon,
      maxSingleWin,
      winCount: row.winCount,
    });
    if (maxTileWin > 0n) {
      oneTileCandidates.push([address, maxTileWin]);
    }
  }

  const underdogCandidates: LeaderboardUnderdogCandidate[] = [];
  for (const contribution of index.epochs.values()) {
    if (contribution.underdogCandidates.length > 0) {
      underdogCandidates.push(...contribution.underdogCandidates);
    }
  }

  const byAddress = new Map<string, LeaderboardUserRanks>();
  const ensureRanks = (address: string): LeaderboardUserRanks => {
    let entry = byAddress.get(address);
    if (!entry) {
      entry = {
        biggestSingleWin: null,
        luckiest: null,
        oneTileWonder: null,
        mostWins: null,
        whales: null,
        underdog: null,
      };
      byAddress.set(address, entry);
    }
    return entry;
  };

  userRows
    .filter((row) => row.maxSingleWin > 0n)
    .sort((left, right) => compareLeaderboardBigIntDesc(left.maxSingleWin, right.maxSingleWin) || left.address.localeCompare(right.address))
    .forEach((row, idx) => {
      ensureRanks(row.address).biggestSingleWin = {
        rank: idx + 1,
        address: row.address,
        value: formatLeaderboardAmount(row.maxSingleWin),
        valueNum: toLeaderboardDisplayNumber(row.maxSingleWin),
      };
    });

  userRows
    .filter((row) => row.totalWagered > 0n && row.totalWon > 0n)
    .map((row) => {
      const roiBasisPoints = (row.totalWon * 10_000n) / row.totalWagered;
      const roundedTenths = (roiBasisPoints + 5n) / 10n;
      return {
        address: row.address,
        value: `${roundedTenths / 10n}.${roundedTenths % 10n}%`,
        valueNum: Number(roiBasisPoints > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : roiBasisPoints) / 100,
        roiBasisPoints,
        extra: `won ${formatUnits(row.totalWon, 18)} / wagered ${formatUnits(row.totalWagered, 18)}`,
      };
    })
    .sort((left, right) => compareLeaderboardBigIntDesc(left.roiBasisPoints, right.roiBasisPoints) || left.address.localeCompare(right.address))
    .forEach((row, idx) => {
      ensureRanks(row.address).luckiest = {
        rank: idx + 1,
        address: row.address,
        value: row.value,
        valueNum: row.valueNum,
        extra: row.extra,
      };
    });

  oneTileCandidates
    .sort((left, right) => compareLeaderboardBigIntDesc(left[1], right[1]) || left[0].localeCompare(right[0]))
    .forEach(([address, rewardWei], idx) => {
      ensureRanks(address).oneTileWonder = {
        rank: idx + 1,
        address,
        value: formatLeaderboardAmount(rewardWei),
        valueNum: toLeaderboardDisplayNumber(rewardWei),
      };
    });

  userRows
    .filter((row) => row.winCount > 0)
    .sort((left, right) => right.winCount - left.winCount || left.address.localeCompare(right.address))
    .forEach((row, idx) => {
      ensureRanks(row.address).mostWins = {
        rank: idx + 1,
        address: row.address,
        value: String(row.winCount),
        valueNum: row.winCount,
      };
    });

  userRows
    .filter((row) => row.totalWagered > 0n)
    .sort((left, right) => compareLeaderboardBigIntDesc(left.totalWagered, right.totalWagered) || left.address.localeCompare(right.address))
    .forEach((row, idx) => {
      ensureRanks(row.address).whales = {
        rank: idx + 1,
        address: row.address,
        value: formatLeaderboardAmount(row.totalWagered),
        valueNum: toLeaderboardDisplayNumber(row.totalWagered),
      };
    });

  underdogCandidates
    .sort(compareUnderdogCandidate)
    .forEach((row, idx) => {
      const target = ensureRanks(row.address);
      if (target.underdog === null) {
        target.underdog = {
          rank: idx + 1,
          address: row.address,
          value: formatLeaderboardAmount(row.rewardWei),
          valueNum: toLeaderboardDisplayNumber(row.rewardWei),
          extra: `pool on tile ${row.tile} was ${formatLeaderboardAmount(row.tilePoolWei)} LINEA`,
        };
      }
    });

  return byAddress;
}

export function getLeaderboardUserRanks(rawAddress: string): LeaderboardUserRanks | null {
  const normalized = normalizeLeaderboardAddress(rawAddress);
  if (!normalized) return null;
  if (isLeaderboardReadModelDirty()) throw new Error("Leaderboard read model source data is dirty");

  const revision = readRawPublicReadModelRevision();
  if (
    leaderboardUserRankIndexCache &&
    leaderboardUserRankIndexCache.scope === CURRENT_STORAGE_SCOPE &&
    leaderboardUserRankIndexCache.revision === revision
  ) {
    return leaderboardUserRankIndexCache.byAddress.get(normalized) ?? null;
  }

  if (
    leaderboardEpochIndex === null ||
    leaderboardEpochIndex.scope !== CURRENT_STORAGE_SCOPE ||
    leaderboardEpochIndex.revision !== revision ||
    forceFullLeaderboardRebuild
  ) {
    leaderboardEpochIndex = buildLeaderboardEpochIndexFromRaw();
    leaderboardEpochIndex.revision = revision;
    pendingLeaderboardDirtyEpochs.clear();
    forceFullLeaderboardRebuild = false;
  } else if (pendingLeaderboardDirtyEpochs.size > 0) {
    updateLeaderboardEpochIndexForEpochs(leaderboardEpochIndex, pendingLeaderboardDirtyEpochs);
    leaderboardEpochIndex.revision = revision;
    pendingLeaderboardDirtyEpochs.clear();
  }

  const byAddress = buildLeaderboardUserRankIndex(leaderboardEpochIndex);
  leaderboardUserRankIndexCache = {
    scope: CURRENT_STORAGE_SCOPE,
    revision,
    byAddress,
  };
  return byAddress.get(normalized) ?? null;
}


export function getPublicReadModelRevision() {
  // Public route caches consult this before their payload getters. A dirty
  // source marker must therefore fail before a stale cache entry can win.
  if (isGlobalStatsAggregateDirty() || isLeaderboardReadModelDirty()) {
    throw new Error("Public read model source data is dirty");
  }
  // Cache keys must not validate a stale route payload when a versioned
  // materialization row is missing or malformed. This is bounded by top-K JSON,
  // never by the raw history tables.
  getLeaderboardReadModel();
  return readRawPublicReadModelRevision();
}

export function getSeasonXpDataRevision() {
  if (isGlobalStatsAggregateDirty() || isLeaderboardReadModelDirty()) {
    throw new Error("Public read model source data is dirty");
  }
  const revision = getMetaBigInt(SEASON_XP_READ_MODEL_REVISION_META_KEY);
  return revision !== null && revision >= 0n ? revision.toString() : "0";
}


function syncLeaderboardCacheRevisionInProcess(previousRevision: string, nextRevision: string) {
  if (
    leaderboardEpochIndex !== null &&
    leaderboardEpochIndex.scope === CURRENT_STORAGE_SCOPE &&
    leaderboardEpochIndex.revision === previousRevision &&
    !forceFullLeaderboardRebuild &&
    pendingLeaderboardDirtyEpochs.size === 0
  ) {
    leaderboardEpochIndex.revision = nextRevision;
  }
}

registerRollbackLeaderboardReset(resetLeaderboardEpochIndexCache);
registerPublicRevisionBumpSync(syncLeaderboardCacheRevisionInProcess);
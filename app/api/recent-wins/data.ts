import { decodeEventLog, formatUnits, getAbiItem } from "viem";
import { GAME_EVENTS_ABI as EVENTS_ABI } from "../../../config/generated/lineaOreV11Abi";
import { parseOptionalNonNegativeBigIntEnv } from "../../../config/envParsing";
import {
  computeWinningAmountWei,
  formatLineaAmountFixed,
  parseLineaAmountWei,
} from "../../lib/tokenAmountMath";
import {
  getMetaBigInt,
  getMetaJson,
  getBetRowsByEpochs,
  getEpochMapByIds,
  getRecentEpochs,
  getRecentRewardClaims,
  setMetaJson,
} from "../../../server/storage";
import {
  CONTRACT_ADDRESS,
  CONTRACT_DEPLOY_BLOCK,
  isSafePositiveInteger,
  publicClient,
} from "../_lib/dataBridge";
import {
  parseStoredBlockNumberOrZero,
  parseStoredPositiveIntegerOrZero,
} from "../_lib/storedNumberParsing";
import {
  RECENT_WINS_RECOVERY_POLICY,
  comparePublicBigIntDesc,
  formatPublicRecentClaimAmount,
  isFreshPublicReadModelSnapshot,
  mergePublicRewardClaims,
  normalizePublicReadModelAddress,
  normalizePublicTransactionHash,
  parsePublicReadModelTileId,
  sortPublicRewardClaimsDesc,
  toPublicWeiDisplayNumber,
} from "../_lib/publicReadModelPolicy";
import {
  getCanonicalRecoveryLogIdentity,
  isRecoveryContextCurrent,
  loadFinalizedRecoveryContext,
  type FinalizedRecoveryContext,
} from "../_lib/jackpotsService";
import {
  isRpcLogRangeLimitError,
  resolveReducedRpcLogChunk,
} from "../_lib/rpcLogRange";

const RECENT_WINS_LIMIT = 100;
const RECENT_WINS_SNAPSHOT_MAX_AGE_MS = 60 * 60 * 1000;
const RECENT_WINS_SNAPSHOT_META_KEY = "snapshot:recent-wins:v2";
const RECENT_WINS_LOG_SCAN_CHUNK = RECENT_WINS_RECOVERY_POLICY.logScanChunk;
const RECENT_WINS_LOG_SCAN_MIN_CHUNK = RECENT_WINS_RECOVERY_POLICY.logScanMinChunk;
const RECENT_WINS_RECOVERY_MAX_BLOCKS = RECENT_WINS_RECOVERY_POLICY.maxBlocks;
const RECENT_WINS_RECOVERY_MAX_RPC_CALLS = RECENT_WINS_RECOVERY_POLICY.maxRpcCalls;
const RECENT_WINS_RECOVERY_MAX_LOGS = RECENT_WINS_RECOVERY_POLICY.maxLogs;
const RECENT_WINS_RECOVERY_MAX_TIME_MS = RECENT_WINS_RECOVERY_POLICY.maxTimeMs;
const RECENT_WINS_RECOVERY_BLOCK_LAG = parseOptionalNonNegativeBigIntEnv(process.env.RECENT_WINS_RECOVERY_BLOCK_LAG, 256n);

const REWARD_CLAIMED_EVENT = getAbiItem({
  abi: EVENTS_ABI,
  name: "RewardClaimed",
});

export type RecentWinJackpotKind = "daily" | "weekly" | "daily-weekly";

export type RecentWinRow = {
  epoch: string;
  user: string;
  amount: string;
  amountRaw: string;
  tileId?: number;
  jackpotKind?: RecentWinJackpotKind;
  txHash?: string;
  blockNumber?: string;
};

export type RecentWinsPayload = {
  wins: RecentWinRow[];
  error?: string;
  recovery?: {
    status: "partial";
    direction: "backward" | "forward";
    continuationBlock: string;
  };
};

type RecentWinsSnapshotEnvelope = {
  payload: RecentWinsPayload;
  savedAt: number;
  watermark: string | null;
};

type StoredClaimRow = ReturnType<typeof getRecentRewardClaims>[number];
type RewardClaimLog = Awaited<ReturnType<typeof publicClient.getLogs>>[number];
type RecentWinsRecoveryDirection = "backward" | "forward";
type RecentWinsRecoveryCursor = {
  direction: RecentWinsRecoveryDirection;
  nextBlock: bigint;
  context: FinalizedRecoveryContext;
};
type BoundedClaimScan = {
  logs: RewardClaimLog[];
  complete: boolean;
  direction: RecentWinsRecoveryDirection;
  continuationBlock: bigint | null;
};

let recentWinsRecoveryCursor: RecentWinsRecoveryCursor | null = null;

function normalizeStoredUserAddress(user: string): `0x${string}` | null {
  return normalizePublicReadModelAddress(user);
}

function normalizeClaimTxIdentity(txHash: string | null | undefined): `0x${string}` | null {
  return normalizePublicTransactionHash(txHash);
}

type StoredBetRow = ReturnType<typeof getBetRowsByEpochs>[number];

function getJackpotKind(row: { isDailyJackpot?: boolean; isWeeklyJackpot?: boolean } | undefined): RecentWinJackpotKind | undefined {
  if (!row) return undefined;
  if (row.isDailyJackpot && row.isWeeklyJackpot) return "daily-weekly";
  if (row.isDailyJackpot) return "daily";
  if (row.isWeeklyJackpot) return "weekly";
  return undefined;
}

function getLatestRewardClaimMarker() {
  const latest = getRecentRewardClaims(1)[0];
  if (!latest) return "none";
  return `${parseStoredBlockNumber(latest.blockNumber).toString()}:${normalizeClaimTxIdentity(latest.txHash) ?? ""}:${latest.epoch}`;
}

export function getRecentWinsDataWatermark() {
  const lastIndexedBlock = getMetaBigInt("lastIndexedBlock")?.toString() ?? "null";
  return `${lastIndexedBlock}|${getLatestRewardClaimMarker()}`;
}

function parseAmountWei(value: string | undefined) {
  return parseLineaAmountWei(value);
}

function parseStoredBlockNumber(value: string | null | undefined): bigint {
  return parseStoredBlockNumberOrZero(value);
}

function parseStoredEpochNumber(value: string | null | undefined): number {
  return parseStoredPositiveIntegerOrZero(value);
}

function parseRecentWinTileId(value: number | null | undefined): number | null {
  return parsePublicReadModelTileId(value);
}

function getWinningAmountWeiForBet(row: StoredBetRow, winningTile: number) {
  return computeWinningAmountWei(row.tileIds, row.amounts, winningTile, row.totalAmount);
}

function compareBigIntDesc(left: bigint, right: bigint) {
  return comparePublicBigIntDesc(left, right);
}

function toDisplayNumberWei(value: bigint): number {
  return toPublicWeiDisplayNumber(value);
}

function formatRecentClaimAmount(value: string | undefined): string {
  return formatPublicRecentClaimAmount(value);
}

function getOrthogonalAdjacentTiles(winTile: number): number[] {
  if (!Number.isInteger(winTile) || winTile < 1 || winTile > 25) return [];
  const idx = winTile - 1;
  const row = Math.floor(idx / 5);
  const col = idx % 5;
  const neighbors: number[] = [];
  if (row > 0) neighbors.push(winTile - 5);
  if (row + 1 < 5) neighbors.push(winTile + 5);
  if (col > 0) neighbors.push(winTile - 1);
  if (col + 1 < 5) neighbors.push(winTile + 1);
  return neighbors;
}

function getAdjacentStakeWeiForBet(row: StoredBetRow, adjacentTiles: number[]): bigint {
  let sum = 0n;
  for (const tileId of adjacentTiles) {
    sum += computeWinningAmountWei(row.tileIds, row.amounts, tileId, row.totalAmount);
  }
  return sum;
}

function buildRecentResolvedWins(limit = RECENT_WINS_LIMIT, storedClaims: StoredClaimRow[] = []): RecentWinRow[] {
  const epochs = getRecentEpochs(64);
  const recentResolvedEpochs = Object.entries(epochs)
    .filter(
      ([, row]) =>
        parseRecentWinTileId(row.winningTile) !== null &&
        (parseAmountWei(row.rewardPool) > 0n || parseAmountWei(row.nearMissPool) > 0n),
    )
    .sort((a, b) => {
      const aBlock = parseStoredBlockNumber(a[1].resolvedBlock);
      const bBlock = parseStoredBlockNumber(b[1].resolvedBlock);
      if (aBlock === bBlock) {
        return parseStoredEpochNumber(b[0]) - parseStoredEpochNumber(a[0]);
      }
      return aBlock > bBlock ? -1 : 1;
    })
    .slice(0, 36);

  if (recentResolvedEpochs.length === 0) {
    return [];
  }

  const claimTxHashByEpochUser = new Map<string, string>();
  for (const claim of storedClaims) {
    const txHash = normalizeClaimTxIdentity(claim.txHash);
    const user = normalizeStoredUserAddress(claim.user);
    if (!txHash || !user) continue;
    const key = `${claim.epoch}:${user}`;
    if (!claimTxHashByEpochUser.has(key)) {
      claimTxHashByEpochUser.set(key, txHash);
    }
  }

  const epochRows = new Map<
    string,
    {
      winningTile: number;
      rewardPoolWei: bigint;
      nearMissPoolWei: bigint;
      nearMissTotalStakeWei: bigint;
      resolvedBlock: string;
      jackpotKind?: RecentWinJackpotKind;
    }
  >(
    recentResolvedEpochs.map(([epoch, row]) => [
      epoch,
      {
        winningTile: parseRecentWinTileId(row.winningTile) ?? 0,
        rewardPoolWei: parseAmountWei(row.rewardPool),
        nearMissPoolWei: parseAmountWei(row.nearMissPool),
        nearMissTotalStakeWei: parseAmountWei(row.nearMissTotalStake),
        resolvedBlock: row.resolvedBlock ?? "0",
        jackpotKind: getJackpotKind(row),
      },
    ]),
  );

  const byEpochUser = new Map<string, Map<string, { winWei: bigint; adjWei: bigint; txHash?: string }>>();
  const totalWinningByEpoch = new Map<string, bigint>();
  const totalAdjByEpoch = new Map<string, bigint>();
  const recentResolvedEpochIds = recentResolvedEpochs
    .map(([epoch]) => parseStoredEpochNumber(epoch))
    .filter(isSafePositiveInteger);
  for (const bet of getBetRowsByEpochs(recentResolvedEpochIds)) {
    const epochInfo = epochRows.get(bet.epoch);
    if (!epochInfo) continue;
    const winningAmountWei = getWinningAmountWeiForBet(bet, epochInfo.winningTile);
    const adjacentTiles = epochInfo.nearMissPoolWei > 0n ? getOrthogonalAdjacentTiles(epochInfo.winningTile) : [];
    const adjAmountWei = adjacentTiles.length > 0 ? getAdjacentStakeWeiForBet(bet, adjacentTiles) : 0n;
    if (winningAmountWei <= 0n && adjAmountWei <= 0n) continue;
    const user = normalizeStoredUserAddress(bet.user);
    if (!user) continue;
    const perUser = byEpochUser.get(bet.epoch) ?? new Map<string, { winWei: bigint; adjWei: bigint; txHash?: string }>();
    const prev = perUser.get(user) ?? { winWei: 0n, adjWei: 0n };
    const betTxHash = normalizeClaimTxIdentity(bet.txHash) ?? undefined;
    perUser.set(user, {
      winWei: prev.winWei + winningAmountWei,
      adjWei: prev.adjWei + adjAmountWei,
      txHash: prev.txHash ?? betTxHash,
    });
    byEpochUser.set(bet.epoch, perUser);
    if (winningAmountWei > 0n) {
      totalWinningByEpoch.set(bet.epoch, (totalWinningByEpoch.get(bet.epoch) ?? 0n) + winningAmountWei);
    }
    if (adjAmountWei > 0n) {
      totalAdjByEpoch.set(bet.epoch, (totalAdjByEpoch.get(bet.epoch) ?? 0n) + adjAmountWei);
    }
  }

  const rows: RecentWinRow[] = [];
  for (const [epoch] of recentResolvedEpochs) {
    const epochInfo = epochRows.get(epoch);
    const perUser = byEpochUser.get(epoch);
    const totalWinningWei = totalWinningByEpoch.get(epoch) ?? 0n;
    const totalAdjWei =
      epochInfo && epochInfo.nearMissTotalStakeWei > 0n
        ? epochInfo.nearMissTotalStakeWei
        : totalAdjByEpoch.get(epoch) ?? 0n;
    if (!epochInfo || !perUser) continue;

    const winners = [...perUser.entries()]
      .map(([user, stakes]) => {
        const winRewardWei =
          stakes.winWei > 0n && totalWinningWei > 0n && epochInfo.rewardPoolWei > 0n
            ? (epochInfo.rewardPoolWei * stakes.winWei) / totalWinningWei
            : 0n;
        const nearMissRewardWei =
          stakes.adjWei > 0n && totalAdjWei > 0n && epochInfo.nearMissPoolWei > 0n
            ? (epochInfo.nearMissPoolWei * stakes.adjWei) / totalAdjWei
            : 0n;
        const rewardWei = winRewardWei + nearMissRewardWei;
        const reward = formatUnits(rewardWei, 18);
        const claimTxHash = claimTxHashByEpochUser.get(`${epoch}:${user}`) ?? stakes.txHash;
        return {
          row: {
            epoch,
            user,
            amount: formatLineaAmountFixed(rewardWei, 2),
            amountRaw: reward,
            tileId: epochInfo.winningTile,
            ...(epochInfo.jackpotKind ? { jackpotKind: epochInfo.jackpotKind } : {}),
            ...(claimTxHash ? { txHash: claimTxHash } : {}),
            blockNumber: epochInfo.resolvedBlock,
          } satisfies RecentWinRow,
          rewardWei,
        };
      })
      .filter(({ rewardWei }) => rewardWei > 0n)
      .sort((a, b) => {
        const amountDelta = compareBigIntDesc(a.rewardWei, b.rewardWei);
        if (amountDelta !== 0) return amountDelta;
        return a.row.user.localeCompare(b.row.user);
      })
      .map(({ row }) => row);

    rows.push(...winners);
    if (rows.length >= limit) break;
  }

  return rows.slice(0, limit);
}

function isTooManyResultsError(err: unknown): boolean {
  return isRpcLogRangeLimitError(err);
}

function sortClaimsDesc<T extends { blockNumber: string; txHash?: string; user: string; epoch: string }>(rows: T[]) {
  return sortPublicRewardClaimsDesc(rows);
}

function hasSameRecoveryContext(
  left: FinalizedRecoveryContext,
  right: FinalizedRecoveryContext,
) {
  return (
    left.blockNumber === right.blockNumber &&
    left.blockHash === right.blockHash &&
    left.finalityBlocks === right.finalityBlocks &&
    left.durableThroughBlock === right.durableThroughBlock &&
    left.durableCheckpointHash === right.durableCheckpointHash
  );
}

function getRecentWinsRecoveryCursor(): RecentWinsRecoveryCursor | null {
  const cursor = recentWinsRecoveryCursor;
  if (!cursor || (cursor.direction !== "backward" && cursor.direction !== "forward")) return null;
  if (
    typeof cursor.nextBlock !== "bigint" ||
    cursor.nextBlock < CONTRACT_DEPLOY_BLOCK ||
    cursor.context.blockNumber < CONTRACT_DEPLOY_BLOCK ||
    !/^0x[0-9a-f]{64}$/.test(cursor.context.blockHash)
  ) {
    recentWinsRecoveryCursor = null;
    return null;
  }
  return cursor;
}

function readRecentWinsRecoveryCursor(
  context: FinalizedRecoveryContext,
): RecentWinsRecoveryCursor | null {
  const cursor = getRecentWinsRecoveryCursor();
  return cursor && hasSameRecoveryContext(cursor.context, context) ? cursor : null;
}

async function loadRecentWinsRecoveryContext() {
  const cursor = getRecentWinsRecoveryCursor();
  if (cursor) {
    if (await isRecoveryContextCurrent(cursor.context)) {
      return cursor.context;
    }
    recentWinsRecoveryCursor = null;
  }
  return loadFinalizedRecoveryContext();
}

function saveRecentWinsRecoveryCursor(
  scan: BoundedClaimScan,
  context: FinalizedRecoveryContext,
) {
  if (scan.complete || scan.continuationBlock === null) {
    recentWinsRecoveryCursor = null;
    return;
  }
  recentWinsRecoveryCursor = {
    direction: scan.direction,
    nextBlock: scan.continuationBlock,
    context: { ...context },
  };
}

function recoveryDeadlineAt(now = Date.now()) {
  return now > Number.MAX_SAFE_INTEGER - RECENT_WINS_RECOVERY_MAX_TIME_MS
    ? Number.MAX_SAFE_INTEGER
    : now + RECENT_WINS_RECOVERY_MAX_TIME_MS;
}

async function scanRewardClaimLogsForward(fromBlock: bigint, toBlock: bigint): Promise<BoundedClaimScan> {
  if (toBlock < fromBlock) {
    return { logs: [], complete: true, direction: "forward", continuationBlock: null };
  }

  const logs: RewardClaimLog[] = [];
  const deadlineAt = recoveryDeadlineAt();
  let cursor = fromBlock;
  let maxChunkSize: bigint = RECENT_WINS_LOG_SCAN_CHUNK;
  let chunkSize: bigint = maxChunkSize;
  let queriedBlocks = 0n;
  let rpcCalls = 0;

  while (cursor <= toBlock && logs.length < RECENT_WINS_RECOVERY_MAX_LOGS) {
    if (
      rpcCalls >= RECENT_WINS_RECOVERY_MAX_RPC_CALLS ||
      queriedBlocks >= RECENT_WINS_RECOVERY_MAX_BLOCKS ||
      Date.now() >= deadlineAt
    ) break;

    const remainingBlockBudget = RECENT_WINS_RECOVERY_MAX_BLOCKS - queriedBlocks;
    const requestedBlocks = [chunkSize, toBlock - cursor + 1n, remainingBlockBudget]
      .reduce((smallest, value) => value < smallest ? value : smallest);
    if (requestedBlocks <= 0n) break;
    const chunkTo = cursor + requestedBlocks - 1n;
    rpcCalls += 1;

    try {
      const chunkLogs = await publicClient.getLogs({
        address: CONTRACT_ADDRESS,
        event: REWARD_CLAIMED_EVENT,
        fromBlock: cursor,
        toBlock: chunkTo,
      });
      queriedBlocks += requestedBlocks;
      const remainingLogBudget = RECENT_WINS_RECOVERY_MAX_LOGS - logs.length;
      logs.push(...chunkLogs.slice(-remainingLogBudget));
      cursor = chunkTo + 1n;
      if (chunkSize < maxChunkSize) {
        chunkSize = chunkSize * 2n > maxChunkSize ? maxChunkSize : chunkSize * 2n;
      }
    } catch (err) {
      if (!isTooManyResultsError(err)) throw err;
      const reduced = resolveReducedRpcLogChunk({
        currentChunk: chunkSize,
        maxChunk: maxChunkSize,
        minChunk: RECENT_WINS_LOG_SCAN_MIN_CHUNK,
        error: err,
      });
      if (!reduced) throw err;
      chunkSize = reduced.nextChunk;
      maxChunkSize = reduced.nextMaxChunk;
    }
  }

  const complete = cursor > toBlock;
  return {
    logs,
    complete,
    direction: "forward",
    continuationBlock: complete ? null : cursor,
  };
}

async function scanRewardClaimLogsBackward(
  startToBlock: bigint,
  limit = RECENT_WINS_LIMIT,
): Promise<BoundedClaimScan> {
  if (startToBlock < CONTRACT_DEPLOY_BLOCK) {
    return { logs: [], complete: true, direction: "backward", continuationBlock: null };
  }

  const logs: RewardClaimLog[] = [];
  const deadlineAt = recoveryDeadlineAt();
  let toBlock = startToBlock;
  let maxChunkSize: bigint = RECENT_WINS_LOG_SCAN_CHUNK;
  let chunkSize: bigint = maxChunkSize;
  let queriedBlocks = 0n;
  let rpcCalls = 0;

  while (toBlock >= CONTRACT_DEPLOY_BLOCK && logs.length < limit) {
    if (
      rpcCalls >= RECENT_WINS_RECOVERY_MAX_RPC_CALLS ||
      queriedBlocks >= RECENT_WINS_RECOVERY_MAX_BLOCKS ||
      Date.now() >= deadlineAt
    ) break;

    const remainingBlockBudget = RECENT_WINS_RECOVERY_MAX_BLOCKS - queriedBlocks;
    const requestedBlocks = [chunkSize, toBlock - CONTRACT_DEPLOY_BLOCK + 1n, remainingBlockBudget]
      .reduce((smallest, value) => value < smallest ? value : smallest);
    if (requestedBlocks <= 0n) break;
    const fromBlock = toBlock - requestedBlocks + 1n;
    rpcCalls += 1;

    try {
      const chunkLogs = await publicClient.getLogs({
        address: CONTRACT_ADDRESS,
        event: REWARD_CLAIMED_EVENT,
        fromBlock,
        toBlock,
      });
      queriedBlocks += requestedBlocks;
      const remainingLogBudget = RECENT_WINS_RECOVERY_MAX_LOGS - logs.length;
      logs.push(...chunkLogs.slice(-remainingLogBudget));
      toBlock = fromBlock - 1n;
      if (chunkSize < maxChunkSize) {
        chunkSize = chunkSize * 2n > maxChunkSize ? maxChunkSize : chunkSize * 2n;
      }
    } catch (err) {
      if (!isTooManyResultsError(err)) throw err;
      const reduced = resolveReducedRpcLogChunk({
        currentChunk: chunkSize,
        maxChunk: maxChunkSize,
        minChunk: RECENT_WINS_LOG_SCAN_MIN_CHUNK,
        error: err,
      });
      if (!reduced) throw err;
      chunkSize = reduced.nextChunk;
      maxChunkSize = reduced.nextMaxChunk;
    }
  }

  const complete = toBlock < CONTRACT_DEPLOY_BLOCK || logs.length >= limit;
  return {
    logs,
    complete,
    direction: "backward",
    continuationBlock: complete ? null : toBlock,
  };
}

function mapClaimLog(log: RewardClaimLog): StoredClaimRow | null {
  const identity = getCanonicalRecoveryLogIdentity(log);
  if (!identity) return null;

  try {
    const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
    if (decoded.eventName !== "RewardClaimed") return null;
    const args = decoded.args as {
      epoch: bigint;
      user: string;
      winAmount?: bigint;
      nearMissAmount?: bigint;
      reward?: bigint;
    };
    const rewardWei = args.reward ?? ((args.winAmount ?? 0n) + (args.nearMissAmount ?? 0n));
    const user = normalizeStoredUserAddress(args.user);
    if (!user) return null;
    return {
      epoch: args.epoch.toString(),
      user,
      reward: formatUnits(rewardWei, 18),
      rewardNum: toDisplayNumberWei(rewardWei),
      txHash: identity.txHash,
      blockNumber: identity.blockNumber.toString(),
    };
  } catch {
    return null;
  }
}


function mergeClaims(existing: StoredClaimRow[], incoming: StoredClaimRow[]) {
  return mergePublicRewardClaims(existing, incoming, RECENT_WINS_LIMIT);
}

function shouldRecoverRecentWins(
  storedClaims: StoredClaimRow[],
  context: FinalizedRecoveryContext,
) {
  if (readRecentWinsRecoveryCursor(context)) return true;
  if (storedClaims.length === 0) return true;
  const lastIndexedBlock = getMetaBigInt("lastIndexedBlock");
  if (!lastIndexedBlock || lastIndexedBlock < CONTRACT_DEPLOY_BLOCK) return true;
  return (
    context.blockNumber > lastIndexedBlock &&
    context.blockNumber - lastIndexedBlock >= RECENT_WINS_RECOVERY_BLOCK_LAG
  );
}

async function fetchOnchainClaims(
  existingClaims: StoredClaimRow[],
  context: FinalizedRecoveryContext,
) {
  const currentBlock = context.blockNumber;
  const highestStoredBlock = existingClaims.reduce<bigint>((max, row) => {
    const value = parseStoredBlockNumber(row.blockNumber);
    return value > max ? value : max;
  }, 0n);
  const savedCursor = readRecentWinsRecoveryCursor(context);
  let scan: BoundedClaimScan;

  if (savedCursor?.direction === "backward" && existingClaims.length < RECENT_WINS_LIMIT) {
    const savedToBlock = savedCursor.nextBlock;
    scan = await scanRewardClaimLogsBackward(
      savedToBlock < currentBlock ? savedToBlock : currentBlock,
      RECENT_WINS_LIMIT - existingClaims.length,
    );
  } else if (existingClaims.length === 0) {
    scan = await scanRewardClaimLogsBackward(currentBlock);
  } else {
    const storedNextBlock = highestStoredBlock > 0n ? highestStoredBlock + 1n : CONTRACT_DEPLOY_BLOCK;
    const savedNextBlock = savedCursor?.direction === "forward"
      ? savedCursor.nextBlock
      : CONTRACT_DEPLOY_BLOCK;
    const fromBlock = [CONTRACT_DEPLOY_BLOCK, storedNextBlock, savedNextBlock]
      .reduce((largest, value) => value > largest ? value : largest);
    scan = await scanRewardClaimLogsForward(fromBlock, currentBlock);
  }

  const claimRows = scan.logs
    .map((log) => mapClaimLog(log))
    .filter((row): row is StoredClaimRow => row !== null);

  if (!(await isRecoveryContextCurrent(context))) {
    recentWinsRecoveryCursor = null;
    return { claims: existingClaims, recovery: undefined };
  }
  saveRecentWinsRecoveryCursor(scan, context);

  return {
    claims: mergeClaims(existingClaims, claimRows),
    recovery: scan.complete || scan.continuationBlock === null
      ? undefined
      : {
          status: "partial" as const,
          direction: scan.direction,
          continuationBlock: scan.continuationBlock.toString(),
        },
  };
}

function buildPayloadFromClaims(claims: StoredClaimRow[]): RecentWinsPayload {
  const epochIds = claims
    .map((row) => parseStoredEpochNumber(row.epoch))
    .filter((id) => id > 0);
  const epochs = getEpochMapByIds(epochIds);
  return {
    wins: claims.map((row) => {
      const epoch = epochs[row.epoch];
      const jackpotKind = getJackpotKind(epoch);
      const tileId = parseRecentWinTileId(epoch?.winningTile);
      return {
        epoch: row.epoch,
        user: row.user,
        amount: formatRecentClaimAmount(row.reward),
        amountRaw: row.reward,
        ...(tileId !== null ? { tileId } : {}),
        ...(jackpotKind ? { jackpotKind } : {}),
        txHash: normalizeClaimTxIdentity(row.txHash) ?? "",
        blockNumber: row.blockNumber,
      };
    }),
  };
}

export async function buildRecentWinsPayload(
  options: { allowSlowRecovery?: boolean } = {},
): Promise<{
  payload: RecentWinsPayload;
  recoveryNeeded: boolean;
  durableSnapshotEligible: boolean;
}> {
  const storedClaims = sortClaimsDesc(getRecentRewardClaims(RECENT_WINS_LIMIT));
  const recentResolvedWins = buildRecentResolvedWins(RECENT_WINS_LIMIT, storedClaims);
  if (recentResolvedWins.length > 0) {
    const seenEpochUsers = new Set(
      recentResolvedWins.map((row) => `${row.epoch}:${row.user.toLowerCase()}`),
    );
    const extraClaims = storedClaims.filter(
      (claim) => !seenEpochUsers.has(`${claim.epoch}:${claim.user.toLowerCase()}`),
    );
    const extraRows = extraClaims.length > 0 ? buildPayloadFromClaims(extraClaims).wins : [];
    const mergedWins = [...recentResolvedWins, ...extraRows]
      .sort((a, b) => {
        const blockCmp = compareBigIntDesc(
          parseStoredBlockNumber(a.blockNumber),
          parseStoredBlockNumber(b.blockNumber),
        );
        if (blockCmp !== 0) return blockCmp;
        const epDelta = parseStoredEpochNumber(b.epoch) - parseStoredEpochNumber(a.epoch);
        if (epDelta !== 0) return epDelta;
        return compareBigIntDesc(parseAmountWei(a.amountRaw), parseAmountWei(b.amountRaw));
      })
      .slice(0, RECENT_WINS_LIMIT);
    recentWinsRecoveryCursor = null;
    return {
      payload: { wins: mergedWins },
      recoveryNeeded: false,
      durableSnapshotEligible: true,
    };
  }
  const recoveryContext = await loadRecentWinsRecoveryContext();
  const recoveryNeeded = recoveryContext !== null
    ? shouldRecoverRecentWins(storedClaims, recoveryContext)
    : false;
  const performedSlowRecovery = Boolean(
    recoveryNeeded && options.allowSlowRecovery && recoveryContext !== null,
  );
  const recovered = performedSlowRecovery && recoveryContext !== null
    ? await fetchOnchainClaims(storedClaims, recoveryContext)
    : { claims: storedClaims, recovery: undefined };
  if (!recoveryNeeded) {
    recentWinsRecoveryCursor = null;
  }
  return {
    payload: {
      ...buildPayloadFromClaims(recovered.claims),
      ...(recovered.recovery ? { recovery: recovered.recovery } : {}),
    },
    recoveryNeeded,
    // Slow chain recovery remains process-cache-only. Only indexed storage may
    // later produce a durable render snapshot.
    durableSnapshotEligible: !performedSlowRecovery,
  };
}

export async function getRecentWinsPayloadForRender(): Promise<RecentWinsPayload> {
  const { payload } = await buildRecentWinsPayload({ allowSlowRecovery: false });
  return payload;
}

function isFreshRecentWinsSnapshotSavedAt(savedAt: unknown, now = Date.now()) {
  return isFreshPublicReadModelSnapshot(savedAt, RECENT_WINS_SNAPSHOT_MAX_AGE_MS, now);
}

export function loadRecentWinsSnapshot(expectedWatermark: string | null = getRecentWinsDataWatermark()): RecentWinsPayload | null {
  const snapshot = getMetaJson<RecentWinsSnapshotEnvelope | RecentWinsPayload>(RECENT_WINS_SNAPSHOT_META_KEY);
  if (!snapshot || !("savedAt" in snapshot)) return null;
  if (!isFreshRecentWinsSnapshotSavedAt(snapshot.savedAt)) {
    return null;
  }
  if (!("watermark" in snapshot) || snapshot.watermark !== expectedWatermark) {
    return null;
  }
  return snapshot.payload;
}

export function saveRecentWinsSnapshot(
  payload: RecentWinsPayload,
  watermark: string | null = getRecentWinsDataWatermark(),
) {
  setMetaJson(RECENT_WINS_SNAPSHOT_META_KEY, {
    payload,
    savedAt: Date.now(),
    watermark,
  });
}

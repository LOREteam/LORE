import { decodeEventLog, formatUnits, parseUnits, type Log } from "viem";
import { GAME_ABI as READ_ABI, GAME_EVENTS_ABI as EVENTS_ABI } from "../../config/generated/lineaOreV11Abi";
import { normalizeTileAmounts } from "../../app/lib/tokenAmountMath";
import {
  getMiningHourStatus,
  isTimestampInMiningHourWindows,
  MINING_HOUR_EPOCHS_META_KEY,
  MINING_HOUR_META_KEY,
  MINING_HOUR_WINDOWS_META_KEY,
  normalizeMiningHourConfig,
  normalizeMiningHourEpochIds,
  normalizeMiningHourWindows,
  upsertMiningHourWindow,
  type MiningHourConfig,
} from "../../app/lib/miningHour";
import {
  applyStandingOrderStorageUpdates,
  buildIndexerBetIdentity,
  getMetaJsonStrict,
  normalizeIndexerLogIndex,
  setMetaJson,
  upsertBets,
  upsertProtocolFeeFlushes,
  upsertRewardClaims,
  upsertUserActivity,
  type BetStorageRow,
  type FeeFlushStorageRow,
  type StandingOrderCancellationInput,
  type StandingOrderPlacementInput,
  type StandingOrderSettlementInput,
  type UserActivityStorageRow,
} from "../../server/storage";
import { normalizeBlockHash } from "../indexerForkRecovery";
import { toRewardClaimStorageRows, type IndexedRewardClaim } from "../indexerRewardClaimAdapter";
import {
  describeIndexerError,
  isIndexerRpcWorkBudgetError,
  type IndexerRpcWorkBudget,
} from "../indexerSafety";
import {
  buildNormalizedEventIdForLog,
  expandTileMaskToIds,
  parseChainTileId,
  toDisplayNumberWei,
} from "../indexerNormalization.mjs";
import type { createIndexerRpc } from "./indexerRpc";

type IndexerRpc = ReturnType<typeof createIndexerRpc>;

export interface BetRecord {
  epoch: string;
  user: string;
  tileIds: number[];
  amounts: string[];
  totalAmount: string;
  totalAmountNum: number;
  txHash: string;
  blockNumber: string;
  logIndex: string;
  recordUserActivity?: boolean;
}

export interface EpochRecord {
  winningTile: number;
  totalPool: string;
  rewardPool: string;
  fee: string;
  jackpotBonus: string;
  nearMissPool?: string;
  nearMissTotalStake?: string;
  isDailyJackpot: boolean;
  isWeeklyJackpot: boolean;
  resolvedBlock: string;
}

export interface JackpotRecord {
  epoch: string;
  kind: "daily" | "weekly";
  amount: string;
  amountNum: number;
  txHash: string;
  blockNumber: string;
  logIndex: string;
  blockHash: string;
  finalizedAtBlock: string;
}

export type RewardClaimRecord = IndexedRewardClaim;

export interface FeeFlushRecord {
  id: string;
  ownerAmount: string;
  burnAmount: string;
  txHash: string;
  blockNumber: string;
}

export interface BatchClaimRecord {
  id: string;
  kind: "reward";
  user: string;
  totalAmount: string;
  epochsClaimed: number;
  viaClaimAndWithdraw?: boolean;
  vaultWithdrawnAmount?: string;
  txHash: string;
  blockNumber: string;
}

export interface ResolverRewardRecord {
  id: string;
  kind: "accrued" | "claimed";
  resolver: string;
  epoch?: string;
  amount: string;
  txHash: string;
  blockNumber: string;
}


export interface DustSettlementRecord {
  id: string;
  kind: "reward";
  epoch: string;
  amount: string;
  txHash: string;
  blockNumber: string;
}


export interface VaultEventRecord {
  id: string;
  kind: "deposited" | "withdrawn";
  user: string;
  amount: string;
  amountNum?: number;
  viaClaimAndWithdraw?: boolean;
  claimedRewardAmount?: string;
  principalAmount?: string;
  txHash: string;
  blockNumber: string;
}

export interface StandingOrderEventRecord {
  id: string;
  kind: "placed" | "cancelled" | "settled";
  user: string;
  startEpoch?: string;
  endEpoch?: string;
  tileMask?: number;
  tileIds?: number[];
  amounts?: string[];
  amountPerTile?: string;
  costPerEpoch?: string;
  costPerEpochNum?: number;
  totalCost?: string;
  totalCostNum?: number;
  cancelledFromEpoch?: string;
  refundedAmount?: string;
  refundedAmountNum?: number;
  withdrawnToWallet?: boolean;
  fromEpoch?: string;
  toEpoch?: string;
  totalSettled?: string;
  totalSettledNum?: number;
  suppressActivity?: boolean;
  txHash: string;
  logIndex?: string;
  blockNumber: string;
}

export interface ReinvestEventRecord {
  id: string;
  user: string;
  epoch: string;
  claimedUsed: string;
  totalBetCost: string;
  totalBetCostNum: number;
  txHash: string;
  blockNumber: string;
}

export interface SeasonClaimRecord {
  id: string;
  week: string;
  user: string;
  amount: string;
  amountNum: number;
  txHash: string;
  blockNumber: string;
}


interface ProtocolGovernanceRecord {
  id: string;
  eventName: string;
  args: Record<string, string>;
  txHash: string;
  blockNumber: string;
}

export interface IndexerLogProcessorContext {
  contractAddress: `0x${string}`;
  betSig: `0x${string}`;
  resolvedSig: `0x${string}`;
  jackpotWonSig: `0x${string}`;
  rewardClaimedSig: `0x${string}`;
  claimedAllSig: `0x${string}`;
  resolverRewardAccruedSig: `0x${string}`;
  treasuryClaimedSig: `0x${string}`;
  vaultDepositedSig: `0x${string}`;
  vaultWithdrawnSig: `0x${string}`;
  standingOrderPlacedSig: `0x${string}`;
  standingOrderCancelledSig: `0x${string}`;
  standingOrderSettledSig: `0x${string}`;
  betsReinvestedSig: `0x${string}`;
  seasonRewardClaimedSig: `0x${string}`;
  protocolGovernanceSigs?: ReadonlySet<string>;
  storageGet: <T = unknown>(path: string) => T | null;
  storagePut: (path: string, data: unknown) => void;
  storagePatch: (path: string, data: Record<string, unknown>) => void;
  readWithExactIndexerRpcAgreement: IndexerRpc["readWithExactIndexerRpcAgreement"];
  readCanonicalBlockTimestampMs: IndexerRpc["readCanonicalBlockTimestampMs"];
  readCanonicalBlockHash: IndexerRpc["readCanonicalBlockHash"];
}

export function createIndexerLogProcessor(ctx: IndexerLogProcessorContext) {
  const {
    contractAddress: CONTRACT,
    betSig,
    resolvedSig,
    jackpotWonSig,
    rewardClaimedSig,
    claimedAllSig,
    resolverRewardAccruedSig,
    treasuryClaimedSig,
    vaultDepositedSig,
    vaultWithdrawnSig,
    standingOrderPlacedSig,
    standingOrderCancelledSig,
    standingOrderSettledSig,
    betsReinvestedSig,
    seasonRewardClaimedSig,
    protocolGovernanceSigs,
    storagePatch,
    readWithExactIndexerRpcAgreement,
    readCanonicalBlockTimestampMs,
  } = ctx;

function normalizeBetRecord(bet: BetRecord): BetRecord {
  if (bet.tileIds.length === 0) {
    return { ...bet, amounts: [] };
  }

  const normalized = normalizeTileAmounts(bet.tileIds, bet.amounts, bet.totalAmount);

  return {
    ...bet,
    tileIds: normalized.tileIds,
    amounts: normalized.amounts,
  };
}


function parseResolvedEpochWinningTile(
  rawWinningTile: number | bigint,
  totalPool: bigint,
  rewardPool: bigint,
): number | null {
  const tileBigInt = BigInt(rawWinningTile);
  // V11 emits winningTile=0 when an idle AFK or empty expired epoch is closed with zero stakes.
  if (tileBigInt === 0n && totalPool === 0n && rewardPool === 0n) {
    return 0;
  }
  return parseChainTileId(tileBigInt);
}


function processLogs(logs: Log[], finalizedAtBlock: bigint) {
  const bets: BetRecord[] = [];
  const epochs: Map<string, EpochRecord> = new Map();
  const jackpots: JackpotRecord[] = [];
  const rewardClaims: RewardClaimRecord[] = [];
  const feeFlushes: FeeFlushRecord[] = [];
  const batchClaims: BatchClaimRecord[] = [];
  const resolverRewards: ResolverRewardRecord[] = [];
  const dustSettlements: DustSettlementRecord[] = [];
  const vaultEvents: VaultEventRecord[] = [];
  const standingOrders: StandingOrderEventRecord[] = [];
  const reinvestEvents: ReinvestEventRecord[] = [];
  const seasonClaims: SeasonClaimRecord[] = [];
  const protocolGovernanceEvents: ProtocolGovernanceRecord[] = [];
  const dailyJackpotEpochs = new Set<string>();
  const weeklyJackpotEpochs = new Set<string>();
  const jackpotBonusWeiByEpoch = new Map<string, bigint>();
  const rewardBatchClaimedSig = claimedAllSig;
  interface UserTxSegmentState {
    pendingRewardIndices: number[];
    pendingRewardSumWei: bigint;
    pendingRewardCount: number;
    postSettledRewardIndices: number[];
    postSettledRewardSumWei: bigint;
    postSettledRewardCount: number;
    pendingBetIndices: number[];
    pendingSettledIndices: number[];
    lastVaultWithdrawn: {
      index: number;
      amount: bigint;
    } | null;
  }
  const createEmptySegmentState = (): UserTxSegmentState => ({
    pendingRewardIndices: [],
    pendingRewardSumWei: 0n,
    pendingRewardCount: 0,
    postSettledRewardIndices: [],
    postSettledRewardSumWei: 0n,
    postSettledRewardCount: 0,
    pendingBetIndices: [],
    pendingSettledIndices: [],
    lastVaultWithdrawn: null,
  });
  const resetSegmentState = (state: UserTxSegmentState) => {
    state.pendingRewardIndices = [];
    state.pendingRewardSumWei = 0n;
    state.pendingRewardCount = 0;
    state.postSettledRewardIndices = [];
    state.postSettledRewardSumWei = 0n;
    state.postSettledRewardCount = 0;
    state.pendingBetIndices = [];
    state.pendingSettledIndices = [];
    state.lastVaultWithdrawn = null;
  };
  const segmentByUserTx = new Map<string, UserTxSegmentState>();
  const getSegmentState = (userTxKey: string) => {
    let state = segmentByUserTx.get(userTxKey);
    if (!state) {
      state = createEmptySegmentState();
      segmentByUserTx.set(userTxKey, state);
    }
    return state;
  };
  const suppressedBatchRewardClaimIndices = new Set<number>();
  const suppressedSettledRewardClaimIndices = new Set<number>();
  const suppressedBetIndices = new Set<number>();
  const suppressedStandingOrderSettledIndices = new Set<number>();
  const claimedAllPairByIndex = new Map<
    number,
    {
      isClaimAndWithdraw: boolean;
      claimedRewardWei: bigint;
      epochsClaimed: number;
      vaultWithdrawnAmountWei?: bigint;
    }
  >();
  const vaultWithdrawnPairByIndex = new Map<number, { claimedRewardWei: bigint }>();

  type DecodedLogCacheEntry =
    | { ok: true; decoded: ReturnType<typeof decodeEventLog> }
    | { ok: false; error: unknown };
  const decodedLogCache = new Array<DecodedLogCacheEntry | undefined>(logs.length);
  const decodeLogCached = (logIdx: number, log: Log) => {
    const existing = decodedLogCache[logIdx];
    if (existing) {
      if (!existing.ok) throw existing.error;
      return existing.decoded;
    }
    try {
      const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
      decodedLogCache[logIdx] = { ok: true, decoded };
      return decoded;
    } catch (error) {
      decodedLogCache[logIdx] = { ok: false, error };
      throw error;
    }
  };

  const rewardBatchClaimTxs = new Set(
    logs.flatMap((log, logIdx) => {
      const txKey = log.transactionHash?.toLowerCase();
      if (!txKey) return [];
      const topic0 = log.topics[0];
      if (!topic0) return [];
      try {
        if (topic0 === rewardClaimedSig) {
          const decoded = decodeLogCached(logIdx, log);
          if (decoded.eventName === "RewardClaimed") {
            const args = decoded.args as { user: string; winAmount: bigint; nearMissAmount: bigint };
            const state = getSegmentState(`${txKey}:${args.user.toLowerCase()}`);
            const totalWei = (args.winAmount ?? 0n) + (args.nearMissAmount ?? 0n);
            state.pendingRewardIndices.push(logIdx);
            state.pendingRewardSumWei += totalWei;
            state.pendingRewardCount += 1;
            state.postSettledRewardIndices.push(logIdx);
            state.postSettledRewardSumWei += totalWei;
            state.postSettledRewardCount += 1;
            state.lastVaultWithdrawn = null;
          }
        } else if (topic0 === vaultWithdrawnSig) {
          const decoded = decodeLogCached(logIdx, log);
          if (decoded.eventName === "VaultWithdrawn") {
            const args = decoded.args as { user: string; amount: bigint };
            const state = getSegmentState(`${txKey}:${args.user.toLowerCase()}`);
            state.pendingBetIndices = [];
            state.lastVaultWithdrawn = {
              index: logIdx,
              amount: args.amount ?? 0n,
            };
          }
        } else if (topic0 === standingOrderSettledSig) {
          const decoded = decodeLogCached(logIdx, log);
          if (decoded.eventName === "StandingOrderSettled") {
            const args = decoded.args as { user: string; totalSettled: bigint };
            const state = getSegmentState(`${txKey}:${args.user.toLowerCase()}`);
            if ((args.totalSettled ?? 0n) > 0n) {
              for (const idx of state.pendingRewardIndices) {
                suppressedSettledRewardClaimIndices.add(idx);
              }
              state.pendingSettledIndices.push(logIdx);
            }
            state.postSettledRewardIndices = [];
            state.postSettledRewardSumWei = 0n;
            state.postSettledRewardCount = 0;
            state.lastVaultWithdrawn = null;
          }
        } else if (topic0 === betSig) {
          const decoded = decodeLogCached(logIdx, log);
          if (decoded.eventName === "BatchBetPlaced") {
            const args = decoded.args as { user: string };
            const state = getSegmentState(`${txKey}:${args.user.toLowerCase()}`);
            state.pendingRewardIndices = [];
            state.pendingRewardSumWei = 0n;
            state.pendingRewardCount = 0;
            state.postSettledRewardIndices = [];
            state.postSettledRewardSumWei = 0n;
            state.postSettledRewardCount = 0;
            state.pendingSettledIndices = [];
            state.lastVaultWithdrawn = null;
            state.pendingBetIndices.push(logIdx);
          }
        } else if (topic0 === betsReinvestedSig) {
          const decoded = decodeLogCached(logIdx, log);
          if (decoded.eventName === "BetsReinvested") {
            const args = decoded.args as { user: string };
            const state = getSegmentState(`${txKey}:${args.user.toLowerCase()}`);
            for (const idx of state.pendingBetIndices) {
              suppressedBetIndices.add(idx);
            }
            resetSegmentState(state);
          }
        } else if (
          topic0 === vaultDepositedSig ||
          topic0 === standingOrderPlacedSig ||
          topic0 === standingOrderCancelledSig ||
          topic0 === seasonRewardClaimedSig
        ) {
          const decoded = decodeLogCached(logIdx, log);
          const args = decoded.args as { user?: string };
          if (typeof args.user === "string") {
            resetSegmentState(getSegmentState(`${txKey}:${args.user.toLowerCase()}`));
          }
        } else if (topic0 === rewardBatchClaimedSig) {
          const decoded = decodeLogCached(logIdx, log);
          if (decoded.eventName === "ClaimedAll") {
            const args = decoded.args as { user: string; totalAmount: bigint };
            const userTxKey = `${txKey}:${args.user.toLowerCase()}`;
            const state = getSegmentState(userTxKey);
            const isClaimAndWithdraw =
              state.lastVaultWithdrawn !== null &&
              state.lastVaultWithdrawn.amount === args.totalAmount;
            const isPostSettledOnly =
              !isClaimAndWithdraw &&
              state.pendingSettledIndices.length > 0 &&
              state.pendingRewardSumWei > args.totalAmount &&
              state.postSettledRewardSumWei === args.totalAmount;

            let claimedRewardWei: bigint;
            let epochsClaimed: number;
            if (isPostSettledOnly) {
              for (const idx of state.postSettledRewardIndices) {
                suppressedBatchRewardClaimIndices.add(idx);
              }
              claimedRewardWei = state.postSettledRewardSumWei;
              epochsClaimed = state.postSettledRewardCount;
            } else {
              for (const idx of state.pendingRewardIndices) {
                suppressedBatchRewardClaimIndices.add(idx);
              }
              for (const idx of state.pendingSettledIndices) {
                suppressedStandingOrderSettledIndices.add(idx);
              }
              claimedRewardWei = isClaimAndWithdraw
                ? state.pendingRewardSumWei
                : state.pendingRewardCount > 0
                  ? state.pendingRewardSumWei
                  : args.totalAmount;
              epochsClaimed = isClaimAndWithdraw
                ? state.pendingRewardCount
                : claimedRewardWei > 0n
                  ? Math.max(1, state.pendingRewardCount)
                  : state.pendingRewardCount;
            }

            if (isClaimAndWithdraw && state.lastVaultWithdrawn !== null) {
              vaultWithdrawnPairByIndex.set(state.lastVaultWithdrawn.index, { claimedRewardWei });
              claimedAllPairByIndex.set(logIdx, {
                isClaimAndWithdraw: true,
                claimedRewardWei,
                epochsClaimed,
                vaultWithdrawnAmountWei: state.lastVaultWithdrawn.amount,
              });
            } else {
              claimedAllPairByIndex.set(logIdx, {
                isClaimAndWithdraw: false,
                claimedRewardWei,
                epochsClaimed,
              });
            }

            resetSegmentState(state);
            return [userTxKey];
          }
        }
      } catch {
        // Malformed logs are logged in the main decode pass below.
      }
      return [];
    }),
  );

  for (let logIdx = 0; logIdx < logs.length; logIdx += 1) {
    const log = logs[logIdx];
    const topic0 = log.topics[0];
    if (!topic0) continue;

    try {
      if (topic0 === betSig) {
        const decoded = decodeLogCached(logIdx, log);
        if (decoded.eventName !== "BatchBetPlaced") continue;
        const args = decoded.args as {
          user: string;
          epoch: bigint;
          tileMask: number | bigint;
          amountPerTile: bigint;
          totalAmount: bigint;
        };
        const tileIds = expandTileMaskToIds(args.tileMask);
        const logIndex = normalizeIndexerLogIndex(log.logIndex);
        if (tileIds === null || !log.transactionHash || logIndex === null) continue;
        const perTileStr = formatUnits(args.amountPerTile, 18);
        bets.push({
          epoch: args.epoch.toString(),
          user: args.user.toLowerCase(),
          tileIds,
          amounts: tileIds.map(() => perTileStr),
          totalAmount: formatUnits(args.totalAmount, 18),
          totalAmountNum: toDisplayNumberWei(args.totalAmount),
          txHash: log.transactionHash ?? "",
          blockNumber: (log.blockNumber ?? 0n).toString(),
          logIndex,
          ...(suppressedBetIndices.has(logIdx) ? { recordUserActivity: false } : {}),
        });
      } else if (topic0 === resolvedSig) {
        const decoded = decodeLogCached(logIdx, log);
        if (decoded.eventName !== "EpochResolved") continue;
        const args = decoded.args as {
          epoch: bigint;
          winningTile: number | bigint;
          totalPool: bigint;
          rewardPool: bigint;
          nearMissPool: bigint;
          treasuryFee: bigint;
          isSurgeJackpot: boolean;
          isGrandJackpot: boolean;
          nearMissTotalStake?: bigint;
          winningTilePool?: bigint;
        };
        const winningTile = parseResolvedEpochWinningTile(
          args.winningTile,
          args.totalPool,
          args.rewardPool,
        );
        if (winningTile === null) continue;
        const epKey = args.epoch.toString();
        const nearMissTotalStakeField =
          args.nearMissPool === 0n
            ? { nearMissTotalStake: "0" }
            : typeof args.nearMissTotalStake === "bigint" && args.nearMissTotalStake > 0n
              ? { nearMissTotalStake: formatUnits(args.nearMissTotalStake, 18) }
              : {};
        epochs.set(epKey, {
          winningTile,
          totalPool: formatUnits(args.totalPool, 18),
          rewardPool: formatUnits(args.rewardPool, 18),
          fee: formatUnits(args.treasuryFee, 18),
          jackpotBonus: formatUnits(jackpotBonusWeiByEpoch.get(epKey) ?? 0n, 18),
          nearMissPool: formatUnits(args.nearMissPool, 18),
          ...nearMissTotalStakeField,
          isDailyJackpot: Boolean(args.isSurgeJackpot) || dailyJackpotEpochs.has(epKey),
          isWeeklyJackpot: Boolean(args.isGrandJackpot) || weeklyJackpotEpochs.has(epKey),
          resolvedBlock: (log.blockNumber ?? 0n).toString(),
        });
      } else if (topic0 === jackpotWonSig) {
        const decoded = decodeLogCached(logIdx, log);
        if (decoded.eventName !== "JackpotWon") continue;
        const args = decoded.args as { epoch: bigint; isGrand: boolean; amount: bigint; winningTile: number };
        const ep = args.epoch.toString();
        const kind = args.isGrand ? "weekly" : "daily";
        const logIndex = normalizeIndexerLogIndex(log.logIndex);
        const blockHash = normalizeBlockHash(log.blockHash);
        if (!log.transactionHash || logIndex === null || blockHash === null) continue;
        const nextJackpotBonusWei = (jackpotBonusWeiByEpoch.get(ep) ?? 0n) + args.amount;
        jackpotBonusWeiByEpoch.set(ep, nextJackpotBonusWei);
        if (kind === "weekly") {
          weeklyJackpotEpochs.add(ep);
        } else {
          dailyJackpotEpochs.add(ep);
        }
        const existing = epochs.get(ep);
        if (existing) {
          existing.jackpotBonus = formatUnits(nextJackpotBonusWei, 18);
          if (kind === "weekly") existing.isWeeklyJackpot = true;
          else existing.isDailyJackpot = true;
        }
        jackpots.push({
          epoch: ep,
          kind,
          amount: formatUnits(args.amount, 18),
          amountNum: toDisplayNumberWei(args.amount),
          txHash: log.transactionHash,
          blockNumber: (log.blockNumber ?? 0n).toString(),
          logIndex,
          blockHash,
          finalizedAtBlock: finalizedAtBlock.toString(),
        });
      } else if (topic0 === rewardClaimedSig) {
        const txKey = log.transactionHash?.toLowerCase() ?? "";
        const decoded = decodeLogCached(logIdx, log);
        if (decoded.eventName !== "RewardClaimed") continue;
        const id = buildNormalizedEventIdForLog(log);
        if (!id) continue;
        const args = decoded.args as { epoch: bigint; user: string; winAmount: bigint; nearMissAmount: bigint };
        const user = args.user.toLowerCase();
        const userTxKey = txKey ? `${txKey}:${user}` : "";
        const isBatchClaimSuppressed =
          Boolean(userTxKey && rewardBatchClaimTxs.has(userTxKey)) &&
          suppressedBatchRewardClaimIndices.has(logIdx);
        const recordUserActivity =
          !isBatchClaimSuppressed && !suppressedSettledRewardClaimIndices.has(logIdx);
        const winWei = args.winAmount ?? 0n;
        const nearMissWei = args.nearMissAmount ?? 0n;
        const totalWei = winWei + nearMissWei;
        rewardClaims.push({
          id,
          epoch: args.epoch.toString(),
          user,
          reward: formatUnits(totalWei, 18),
          rewardNum: toDisplayNumberWei(totalWei),
          winAmount: formatUnits(winWei, 18),
          nearMissAmount: formatUnits(nearMissWei, 18),
          txHash: log.transactionHash ?? "",
          blockNumber: (log.blockNumber ?? 0n).toString(),
          recordUserActivity,
        });
      } else if (topic0 === claimedAllSig) {
        const decoded = decodeLogCached(logIdx, log);
        if (decoded.eventName !== "ClaimedAll") continue;
        const id = buildNormalizedEventIdForLog(log);
        if (!id) continue;
        const args = decoded.args as { user: string; totalAmount: bigint };
        const pairedClaim = claimedAllPairByIndex.get(logIdx);
        const isClaimAndWithdraw = pairedClaim?.isClaimAndWithdraw ?? false;
        const claimedRewardWei = pairedClaim ? pairedClaim.claimedRewardWei : args.totalAmount;
        const epochsClaimed = pairedClaim
          ? pairedClaim.epochsClaimed
          : args.totalAmount > 0n
            ? 1
            : 0;
        batchClaims.push({
          id,
          kind: "reward",
          user: args.user.toLowerCase(),
          totalAmount: formatUnits(claimedRewardWei, 18),
          epochsClaimed,
          ...(isClaimAndWithdraw
            ? {
                viaClaimAndWithdraw: true,
                vaultWithdrawnAmount: formatUnits(
                  pairedClaim?.vaultWithdrawnAmountWei ?? args.totalAmount,
                  18,
                ),
              }
            : {}),
          txHash: log.transactionHash ?? "",
          blockNumber: (log.blockNumber ?? 0n).toString(),
        });
      } else if (topic0 === resolverRewardAccruedSig) {
        const decoded = decodeLogCached(logIdx, log);
        if (decoded.eventName !== "ResolverRewardAccrued") continue;
        const id = buildNormalizedEventIdForLog(log);
        if (!id) continue;
        const args = decoded.args as { resolver: string; epoch: bigint; amount: bigint };
        resolverRewards.push({
          id,
          kind: "accrued",
          resolver: args.resolver.toLowerCase(),
          epoch: args.epoch.toString(),
          amount: formatUnits(args.amount, 18),
          txHash: log.transactionHash ?? "",
          blockNumber: (log.blockNumber ?? 0n).toString(),
        });
      } else if (topic0 === treasuryClaimedSig) {
        const decoded = decodeLogCached(logIdx, log);
        if (decoded.eventName !== "TreasuryClaimed") continue;
        const id = buildNormalizedEventIdForLog(log);
        if (!id) continue;
        const args = decoded.args as { recipient: string; amount: bigint };
        feeFlushes.push({
          id,
          ownerAmount: formatUnits(args.amount, 18),
          burnAmount: "0",
          txHash: log.transactionHash ?? "",
          blockNumber: (log.blockNumber ?? 0n).toString(),
        });
      } else if (topic0 === vaultDepositedSig || topic0 === vaultWithdrawnSig) {
        const decoded = decodeLogCached(logIdx, log);
        if (decoded.eventName !== "VaultDeposited" && decoded.eventName !== "VaultWithdrawn") continue;
        const id = buildNormalizedEventIdForLog(log);
        if (!id) continue;
        const args = decoded.args as { user: string; amount: bigint };
        if (decoded.eventName === "VaultDeposited") {
          vaultEvents.push({
            id,
            kind: "deposited",
            user: args.user.toLowerCase(),
            amount: formatUnits(args.amount, 18),
            amountNum: toDisplayNumberWei(args.amount),
            txHash: log.transactionHash ?? "",
            blockNumber: (log.blockNumber ?? 0n).toString(),
          });
        } else {
          const pairedVault = vaultWithdrawnPairByIndex.get(logIdx);
          const isClaimAndWithdraw = pairedVault !== undefined;
          const claimedRewardWei = pairedVault ? pairedVault.claimedRewardWei : 0n;
          const netWithdrawnWei = isClaimAndWithdraw
            ? (args.amount > claimedRewardWei ? args.amount - claimedRewardWei : 0n)
            : args.amount;
          vaultEvents.push({
            id,
            kind: "withdrawn",
            user: args.user.toLowerCase(),
            amount: formatUnits(args.amount, 18),
            amountNum: toDisplayNumberWei(netWithdrawnWei),
            ...(isClaimAndWithdraw
              ? {
                  viaClaimAndWithdraw: true,
                  claimedRewardAmount: formatUnits(claimedRewardWei, 18),
                  principalAmount: formatUnits(netWithdrawnWei, 18),
                }
              : {}),
            txHash: log.transactionHash ?? "",
            blockNumber: (log.blockNumber ?? 0n).toString(),
          });
        }
      } else if (topic0 === standingOrderPlacedSig) {
        const decoded = decodeLogCached(logIdx, log);
        if (decoded.eventName !== "StandingOrderPlaced") continue;
        const id = buildNormalizedEventIdForLog(log);
        const logIndex = normalizeIndexerLogIndex(log.logIndex);
        if (!id || logIndex === null) continue;
        const args = decoded.args as {
          user: string;
          startEpoch: bigint;
          endEpoch: bigint;
          tileMask: number | bigint;
          amountPerTile: bigint;
          totalCost: bigint;
        };
        const tileIds = expandTileMaskToIds(args.tileMask);
        if (tileIds === null) continue;
        const perTileStr = formatUnits(args.amountPerTile, 18);
        const amounts = tileIds.map(() => perTileStr);
        const costPerEpochWei = args.amountPerTile * BigInt(tileIds.length);
        standingOrders.push({
          id,
          kind: "placed",
          user: args.user.toLowerCase(),
          startEpoch: args.startEpoch.toString(),
          endEpoch: args.endEpoch.toString(),
          tileMask: Number(args.tileMask),
          tileIds,
          amounts,
          amountPerTile: perTileStr,
          costPerEpoch: formatUnits(costPerEpochWei, 18),
          costPerEpochNum: toDisplayNumberWei(costPerEpochWei),
          totalCost: formatUnits(args.totalCost, 18),
          totalCostNum: toDisplayNumberWei(args.totalCost),
          txHash: log.transactionHash ?? "",
          logIndex,
          blockNumber: (log.blockNumber ?? 0n).toString(),
        });
      } else if (topic0 === standingOrderCancelledSig) {
        const decoded = decodeLogCached(logIdx, log);
        if (decoded.eventName !== "StandingOrderCancelled") continue;
        const id = buildNormalizedEventIdForLog(log);
        if (!id) continue;
        const logIndex = normalizeIndexerLogIndex(log.logIndex) ?? undefined;
        const args = decoded.args as {
          user: `0x${string}`;
          cancelledFromEpoch: bigint;
          refundedAmount: bigint;
          withdrawnToWallet: boolean;
        };
        standingOrders.push({
          id,
          kind: "cancelled",
          user: args.user.toLowerCase(),
          cancelledFromEpoch: args.cancelledFromEpoch.toString(),
          refundedAmount: formatUnits(args.refundedAmount, 18),
          refundedAmountNum: toDisplayNumberWei(args.refundedAmount),
          withdrawnToWallet: Boolean(args.withdrawnToWallet),
          txHash: log.transactionHash ?? "",
          ...(logIndex !== undefined ? { logIndex } : {}),
          blockNumber: (log.blockNumber ?? 0n).toString(),
        });
      } else if (topic0 === standingOrderSettledSig) {
        const decoded = decodeLogCached(logIdx, log);
        if (decoded.eventName !== "StandingOrderSettled") continue;
        const id = buildNormalizedEventIdForLog(log);
        if (!id) continue;
        const args = decoded.args as { user: string; fromEpoch: bigint; toEpoch: bigint; totalSettled: bigint };
        standingOrders.push({
          id,
          kind: "settled",
          user: args.user.toLowerCase(),
          fromEpoch: args.fromEpoch.toString(),
          toEpoch: args.toEpoch.toString(),
          totalSettled: formatUnits(args.totalSettled, 18),
          totalSettledNum: toDisplayNumberWei(args.totalSettled),
          suppressActivity: args.totalSettled === 0n || suppressedStandingOrderSettledIndices.has(logIdx),
          txHash: log.transactionHash ?? "",
          blockNumber: (log.blockNumber ?? 0n).toString(),
        });
      } else if (topic0 === betsReinvestedSig) {
        const decoded = decodeLogCached(logIdx, log);
        if (decoded.eventName !== "BetsReinvested") continue;
        const id = buildNormalizedEventIdForLog(log);
        if (!id) continue;
        const args = decoded.args as {
          user: string;
          epoch: bigint;
          claimedUsed: bigint;
          totalBetCost: bigint;
        };
        reinvestEvents.push({
          id,
          user: args.user.toLowerCase(),
          epoch: args.epoch.toString(),
          claimedUsed: formatUnits(args.claimedUsed, 18),
          totalBetCost: formatUnits(args.totalBetCost, 18),
          totalBetCostNum: toDisplayNumberWei(args.totalBetCost),
          txHash: log.transactionHash ?? "",
          blockNumber: (log.blockNumber ?? 0n).toString(),
        });
      } else if (topic0 === seasonRewardClaimedSig) {
        const decoded = decodeLogCached(logIdx, log);
        if (decoded.eventName !== "SeasonRewardClaimed") continue;
        const id = buildNormalizedEventIdForLog(log);
        if (!id) continue;
        const args = decoded.args as {
          week: bigint;
          user: string;
          amount: bigint;
        };
        seasonClaims.push({
          id,
          week: args.week.toString(),
          user: args.user.toLowerCase(),
          amount: formatUnits(args.amount, 18),
          amountNum: toDisplayNumberWei(args.amount),
          txHash: log.transactionHash ?? "",
          blockNumber: (log.blockNumber ?? 0n).toString(),
        });
      } else if (topic0 && protocolGovernanceSigs?.has(topic0)) {
        const decoded = decodeLogCached(logIdx, log);
        const id = buildNormalizedEventIdForLog(log);
        if (!id || !decoded.eventName) continue;
        const serializedArgs: Record<string, string> = {};
        if (decoded.args && typeof decoded.args === "object") {
          for (const [key, val] of Object.entries(decoded.args as Record<string, unknown>)) {
            if (/^\d+$/.test(key) || val === undefined || val === null) continue;
            serializedArgs[key] = typeof val === "bigint" ? val.toString() : String(val);
          }
        }
        protocolGovernanceEvents.push({
          id,
          eventName: decoded.eventName,
          args: serializedArgs,
          txHash: log.transactionHash ?? "",
          blockNumber: (log.blockNumber ?? 0n).toString(),
        });
      }
    } catch (err) {
      console.warn("[indexer] Failed to decode log in processLogs:", describeIndexerError(err));
    }
  }

  return {
    bets,
    epochs,
    jackpots,
    rewardClaims,
    feeFlushes,
    batchClaims,
    resolverRewards,
    dustSettlements,
    vaultEvents,
    standingOrders,
    reinvestEvents,
    seasonClaims,
    protocolGovernanceEvents,
  };
}

async function populateEpochNearMissTotalStake(
  epochs: Map<string, EpochRecord>,
  blockNumber: bigint,
  budget: IndexerRpcWorkBudget,
  multicallReader?: (
    epochKeys: bigint[],
    blockNumber: bigint,
  ) => Promise<ReadonlyArray<{ status: "success" | "failure"; result?: unknown }>>,
) {
  const targetKeys = [...epochs.entries()]
    .filter(([, record]) => record.nearMissTotalStake === undefined)
    .map(([epKey]) => epKey);
  if (targetKeys.length === 0) return;

  const batchSize = 50;
  for (let offset = 0; offset < targetKeys.length; offset += batchSize) {
    const batchKeys = targetKeys.slice(offset, offset + batchSize);
    const batchBigInts = batchKeys.map((epKey) => BigInt(epKey));
    try {
      const results = multicallReader
        ? await multicallReader(batchBigInts, blockNumber)
        : await readWithExactIndexerRpcAgreement(
            `read epochs.nearMissTotalStake(${batchKeys[0]}..${batchKeys[batchKeys.length - 1]},${blockNumber})`,
            (rpcClient) =>
              rpcClient.multicall({
                allowFailure: true,
                blockNumber,
                contracts: batchBigInts.map((ep) => ({
                  address: CONTRACT,
                  abi: READ_ABI,
                  functionName: "epochs" as const,
                  args: [ep] as const,
                })),
              }),
            (items) =>
              items
                .map((item) => {
                  if (item.status !== "success" || !Array.isArray(item.result)) return "err";
                  const stake = item.result[3];
                  return typeof stake === "bigint" ? stake.toString() : "err";
                })
                .join(","),
            budget,
          );

      for (let i = 0; i < batchKeys.length; i += 1) {
        const entry = results[i];
        if (!entry || entry.status !== "success" || !Array.isArray(entry.result)) continue;
        const nearMissTotalStakeOnChain = entry.result[3];
        if (typeof nearMissTotalStakeOnChain !== "bigint") continue;
        const record = epochs.get(batchKeys[i]);
        if (record) {
          record.nearMissTotalStake = formatUnits(nearMissTotalStakeOnChain, 18);
        }
      }
    } catch (err) {
      if (isIndexerRpcWorkBudgetError(err)) throw err;
      console.warn(
        `[indexer] Could not read nearMissTotalStake for epochs ${batchKeys[0]}..${batchKeys[batchKeys.length - 1]}:`,
        describeIndexerError(err),
      );
    }
  }
}

// Write to local SQLite
function writeBets(bets: BetRecord[]) {
  if (bets.length === 0) return;
  const patch: Record<string, BetStorageRow> = {};
  for (const bet of bets) {
    const normalizedBet = normalizeBetRecord(bet);
    const identity = buildIndexerBetIdentity(
      normalizedBet.epoch,
      normalizedBet.txHash,
      normalizedBet.blockNumber,
      normalizedBet.logIndex,
    );
    if (identity === null) continue;
    patch[identity.id] = {
      epoch: normalizedBet.epoch,
      user: normalizedBet.user,
      tileIds: normalizedBet.tileIds,
      amounts: normalizedBet.amounts,
      totalAmount: normalizedBet.totalAmount,
      totalAmountNum: normalizedBet.totalAmountNum,
      txHash: normalizedBet.txHash,
      blockNumber: normalizedBet.blockNumber,
      logIndex: normalizedBet.logIndex,
      ...(bet.recordUserActivity === false ? { recordUserActivity: false } : {}),
    };
  }
  const rows = Object.values(patch);
  if (rows.length > 0) {
    upsertBets(rows);
  }
}

function writeEpochs(epochs: Map<string, EpochRecord>) {
  if (epochs.size === 0) return;
  const patch: Record<string, unknown> = {};
  for (const [ep, data] of epochs) {
    patch[ep] = data;
  }
  storagePatch("gamedata/epochs", patch);
}

function writeJackpots(jackpots: JackpotRecord[]) {
  if (jackpots.length === 0) return;
  const patch: Record<string, unknown> = {};
  for (const j of jackpots) {
    const key = `${j.kind}_${j.epoch}`;
    patch[key] = j;
  }
  storagePatch("gamedata/jackpots", patch);
}

function writeRewardClaims(rewardClaims: RewardClaimRecord[]) {
  if (rewardClaims.length === 0) return;
  upsertRewardClaims(toRewardClaimStorageRows(rewardClaims));
}

function writeBatchClaims(records: BatchClaimRecord[]) {
  if (records.length === 0) return;
  const patch: Record<string, unknown> = {};
  const activityRows: UserActivityStorageRow[] = [];
  for (const row of records) {
    patch[row.id] = row;
    let amountWei = 0n;
    try {
      amountWei = parseUnits(row.totalAmount || "0", 18);
    } catch {
      amountWei = 0n;
    }
    if (amountWei > 0n) {
      activityRows.push({
        eventId: row.id,
        user: row.user,
        activityType: "reward_batch_claim",
        amount: row.totalAmount,
        amountNum: toDisplayNumberWei(amountWei),
        txHash: row.txHash,
        blockNumber: row.blockNumber,
      });
    }
  }
  storagePatch("gamedata/batchClaims", patch);
  if (activityRows.length > 0) {
    upsertUserActivity(activityRows);
  }
}

function writeResolverRewards(records: ResolverRewardRecord[]) {
  if (records.length === 0) return;
  const patch: Record<string, unknown> = {};
  for (const row of records) {
    patch[row.id] = row;
  }
  storagePatch("gamedata/resolverRewards", patch);
}

function writeDustSettlements(records: DustSettlementRecord[]) {
  if (records.length === 0) return;
  const patch: Record<string, unknown> = {};
  for (const row of records) patch[row.id] = row;
  storagePatch("gamedata/dustSettlements", patch);
}

function writeVaultEvents(records: VaultEventRecord[]) {
  if (records.length === 0) return;
  const patch: Record<string, unknown> = {};
  const activityRows: UserActivityStorageRow[] = [];
  for (const row of records) {
    patch[row.id] = row;
    if (row.kind === "deposited") {
      let amountWei = 0n;
      try {
        amountWei = parseUnits(row.amount || "0", 18);
      } catch {
        amountWei = 0n;
      }
      if (amountWei > 0n) {
        activityRows.push({
          eventId: row.id,
          user: row.user,
          activityType: "vault_deposit",
          amount: row.amount,
          amountNum: row.amountNum ?? toDisplayNumberWei(amountWei),
          txHash: row.txHash,
          blockNumber: row.blockNumber,
        });
      }
    } else {
      const principalStr = row.viaClaimAndWithdraw ? (row.principalAmount ?? "0") : row.amount;
      let principalWei = 0n;
      try {
        principalWei = parseUnits(principalStr || "0", 18);
      } catch {
        principalWei = 0n;
      }
      if (principalWei > 0n) {
        activityRows.push({
          eventId: row.id,
          user: row.user,
          activityType: "vault_withdraw",
          amount: principalStr,
          amountNum: toDisplayNumberWei(principalWei),
          txHash: row.txHash,
          blockNumber: row.blockNumber,
        });
      }
    }
  }
  storagePatch("gamedata/vaultEvents", patch);
  if (activityRows.length > 0) {
    upsertUserActivity(activityRows);
  }
}

function writeStandingOrders(records: StandingOrderEventRecord[]) {
  if (records.length === 0) return;
  const patch: Record<string, unknown> = {};
  const placements: StandingOrderPlacementInput[] = [];
  const cancellations: StandingOrderCancellationInput[] = [];
  const settlements: StandingOrderSettlementInput[] = [];
  const activityRows: UserActivityStorageRow[] = [];

  for (const row of records) {
    patch[row.id] = row;
    if (row.kind === "placed" && row.startEpoch && row.endEpoch && row.tileMask && row.tileIds && row.amounts && row.costPerEpoch && row.totalCost && row.logIndex !== undefined) {
      placements.push({
        id: row.id,
        user: row.user,
        startEpoch: row.startEpoch,
        endEpoch: row.endEpoch,
        tileMask: row.tileMask,
        tileIds: row.tileIds,
        amounts: row.amounts,
        costPerEpoch: row.costPerEpoch,
        costPerEpochNum: row.costPerEpochNum ?? Number(row.costPerEpoch),
        totalCost: row.totalCost,
        txHash: row.txHash,
        logIndex: row.logIndex,
        blockNumber: row.blockNumber,
      });
      activityRows.push({
        eventId: row.id,
        user: row.user,
        activityType: "standing_order_placed",
        epoch: row.startEpoch,
        amount: row.totalCost,
        amountNum: row.totalCostNum ?? Number(row.totalCost),
        txHash: row.txHash,
        blockNumber: row.blockNumber,
      });
    } else if (row.kind === "cancelled" && row.cancelledFromEpoch) {
      cancellations.push({
        user: row.user,
        cancelledFromEpoch: row.cancelledFromEpoch,
        blockNumber: row.blockNumber,
        ...(row.logIndex !== undefined ? { logIndex: row.logIndex } : {}),
      });
      const refundedAmount = row.refundedAmount ?? "0";
      activityRows.push({
        eventId: row.id,
        user: row.user,
        activityType: "standing_order_cancelled",
        epoch: row.cancelledFromEpoch,
        amount: refundedAmount,
        amountNum: row.refundedAmountNum ?? Number(refundedAmount),
        txHash: row.txHash,
        blockNumber: row.blockNumber,
      });
    } else if (row.kind === "settled" && row.toEpoch) {
      settlements.push({
        user: row.user,
        toEpoch: row.toEpoch,
        blockNumber: row.blockNumber,
      });
      const totalSettled = row.totalSettled ?? "0";
      let settledWei = 0n;
      try {
        settledWei = parseUnits(totalSettled, 18);
      } catch {
        settledWei = 0n;
      }
      if (!row.suppressActivity && settledWei > 0n) {
        activityRows.push({
          eventId: row.id,
          user: row.user,
          activityType: "standing_order_settled",
          epoch: row.toEpoch,
          amount: totalSettled,
          amountNum: row.totalSettledNum ?? toDisplayNumberWei(settledWei),
          txHash: row.txHash,
          blockNumber: row.blockNumber,
        });
      }
    }
  }

  storagePatch("gamedata/standingOrders", patch);
  applyStandingOrderStorageUpdates({ placements, cancellations, settlements });
  if (activityRows.length > 0) {
    upsertUserActivity(activityRows);
  }
}

function writeReinvestEvents(records: ReinvestEventRecord[]) {
  if (records.length === 0) return;
  const patch: Record<string, unknown> = {};
  const activityRows: UserActivityStorageRow[] = [];
  for (const row of records) {
    patch[row.id] = row;
    let costWei = 0n;
    try {
      costWei = parseUnits(row.totalBetCost || "0", 18);
    } catch {
      costWei = 0n;
    }
    if (costWei > 0n) {
      activityRows.push({
        eventId: row.id,
        user: row.user,
        activityType: "bets_reinvested",
        epoch: row.epoch,
        amount: row.totalBetCost,
        amountNum: row.totalBetCostNum,
        txHash: row.txHash,
        blockNumber: row.blockNumber,
      });
    }
  }
  storagePatch("gamedata/reinvests", patch);
  if (activityRows.length > 0) {
    upsertUserActivity(activityRows);
  }
}

function writeSeasonClaims(records: SeasonClaimRecord[]) {
  if (records.length === 0) return;
  const patch: Record<string, unknown> = {};
  const activityRows: UserActivityStorageRow[] = [];
  for (const row of records) {
    patch[row.id] = row;
    let amountWei = 0n;
    try {
      amountWei = parseUnits(row.amount || "0", 18);
    } catch {
      amountWei = 0n;
    }
    if (amountWei > 0n) {
      activityRows.push({
        eventId: row.id,
        user: row.user,
        activityType: "season_reward_claim",
        amount: row.amount,
        amountNum: row.amountNum,
        txHash: row.txHash,
        blockNumber: row.blockNumber,
      });
    }
  }
  storagePatch("gamedata/seasonClaims", patch);
  if (activityRows.length > 0) {
    upsertUserActivity(activityRows);
  }
}

function writeProtocolGovernanceEvents(events: ProtocolGovernanceRecord[]) {
  if (events.length === 0) return;
  const patch: Record<string, Record<string, unknown>> = {};
  for (const row of events) {
    patch[row.id] = {
      eventName: row.eventName,
      ...row.args,
      txHash: row.txHash,
      blockNumber: row.blockNumber,
    };
  }
  storagePatch("gamedata/protocolGovernance", patch);
}

function writeParsedIndexerLogs(parsed: ReturnType<typeof processLogs>) {
  writeBets(parsed.bets);
  writeEpochs(parsed.epochs);
  writeJackpots(parsed.jackpots);
  writeRewardClaims(parsed.rewardClaims);
  writeFeeFlushes(parsed.feeFlushes);
  writeBatchClaims(parsed.batchClaims);
  writeResolverRewards(parsed.resolverRewards);
  writeDustSettlements(parsed.dustSettlements);
  writeVaultEvents(parsed.vaultEvents);
  writeStandingOrders(parsed.standingOrders);
  writeReinvestEvents(parsed.reinvestEvents);
  writeSeasonClaims(parsed.seasonClaims);
  writeProtocolGovernanceEvents(parsed.protocolGovernanceEvents);
}

function writeFeeFlushes(feeFlushes: FeeFlushRecord[]) {
  if (feeFlushes.length === 0) return;
  const rows: FeeFlushStorageRow[] = feeFlushes.map((row) => ({
    id: row.id,
    ownerAmount: row.ownerAmount,
    burnAmount: row.burnAmount,
    txHash: row.txHash,
    blockNumber: row.blockNumber,
  }));
  upsertProtocolFeeFlushes(rows);
}

function readConfiguredMiningHourWindows() {
  const storedWindows = normalizeMiningHourWindows(getMetaJsonStrict(MINING_HOUR_WINDOWS_META_KEY));
  const storedConfig = getMetaJsonStrict<MiningHourConfig>(MINING_HOUR_META_KEY);
  const status = getMiningHourStatus(normalizeMiningHourConfig(storedConfig), Date.now());
  if (status.phase !== "disabled" && status.startsAtMs && status.endsAtMs) {
    return upsertMiningHourWindow(storedWindows, {
      startsAtMs: status.startsAtMs,
      endsAtMs: status.endsAtMs,
    });
  }
  return storedWindows;
}

async function collectMiningHourEpochsMatched(
  epochs: Map<string, EpochRecord>,
  budget: IndexerRpcWorkBudget,
): Promise<string[]> {
  if (epochs.size === 0) return [];
  const miningHourWindows = readConfiguredMiningHourWindows();
  if (miningHourWindows.length === 0) return [];
  const matched: string[] = [];
  const blockTimestampCache = new Map<string, number>();
  for (const [epochKey, epochRecord] of epochs.entries()) {
    const resolvedBlock = epochRecord.resolvedBlock?.trim();
    if (!resolvedBlock || !/^\d+$/.test(resolvedBlock)) continue;
    let tsMs = blockTimestampCache.get(resolvedBlock);
    if (tsMs === undefined) {
      tsMs = await readCanonicalBlockTimestampMs(BigInt(resolvedBlock), budget);
      blockTimestampCache.set(resolvedBlock, tsMs);
    }
    if (isTimestampInMiningHourWindows(tsMs, miningHourWindows)) {
      matched.push(epochKey);
    }
  }
  return matched;
}

function appendMiningHourEpochsInTransaction(matched: string[]) {
  if (matched.length === 0) return;
  const merged = normalizeMiningHourEpochIds([
    ...normalizeMiningHourEpochIds(getMetaJsonStrict(MINING_HOUR_EPOCHS_META_KEY)),
    ...matched,
  ]);
  setMetaJson(MINING_HOUR_EPOCHS_META_KEY, merged);
}


  return {
    normalizeBetRecord,
    parseResolvedEpochWinningTile,
    processLogs,
    populateEpochNearMissTotalStake,
    writeBets,
    writeEpochs,
    writeJackpots,
    writeRewardClaims,
    writeBatchClaims,
    writeResolverRewards,
    writeDustSettlements,
    writeVaultEvents,
    writeStandingOrders,
    writeReinvestEvents,
    writeSeasonClaims,
    writeParsedIndexerLogs,
    writeFeeFlushes,
    collectMiningHourEpochsMatched,
    appendMiningHourEpochsInTransaction,
  };
}

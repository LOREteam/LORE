/**
 * Blockchain event indexer.
 * Scans contract events and writes structured local storage / SQLite data
 * so the frontend can serve indexed API responses without scanning blocks.
 *
 * Run: npx tsx scripts/indexer.ts          (one-shot, catches up)
 * Or with --watch flag for continuous mode (polls every 15s).
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  http,
  decodeEventLog,
  formatLog,
  formatUnits,
  parseUnits,
  encodeEventTopics,
  toHex,
  type Log,
  type RpcLog,
} from "viem";
import {
  GAME_ABI as READ_ABI,
  GAME_EVENTS_ABI as EVENTS_ABI,
} from "../config/generated/lineaOreV11Abi";
import {
  DEFAULT_INDEXER_RECONCILE_INTERVAL_MS,
  DEFAULT_INDEXER_RECONCILE_MAX_EPOCHS_PER_PASS,
  getConfiguredContractAddress,
  getConfiguredDeployBlock,
  getConfiguredLineaNetwork,
  getDefaultLineaRpcs,
  getLineaChain,
  getStableLineaReadRpcs,
} from "../config/publicConfig";
import {
  assertProductionRuntimeConfig,
  parseRequiredRuntimeFinalityBlocks,
} from "../config/productionRuntime";
import {
  parseOptionalNonNegativeBigIntEnv,
  parseOptionalPositiveIntegerEnv,
  parseOptionalPositiveIntegerInRangeEnv,
} from "../config/envParsing";
import { normalizeTileAmounts } from "../app/lib/tokenAmountMath";
import { getIndexerFinalityTargetBlock } from "../app/lib/indexerFinality";
import { extractExplicitProviderMaxBlockRange as extractProviderMaxBlockRange } from "../app/api/_lib/rpcLogRange";
import { parseIndexerWatchFailureLimit, recordIndexerWatchFailure } from "../app/lib/indexerWatchPolicy";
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
} from "../app/lib/miningHour";
import {
  installDbProcessShutdownHandlers,
  registerDbShutdownHook,
} from "../server/db";
import {
  acquireIndexerLease,
  applyStandingOrderStorageUpdates,
  buildIndexerBetIdentity,
  commitIndexerChunk,
  getIndexerBlockCheckpoints,
  getMetaJsonStrict,
  getMetaNumber,
  heartbeatIndexerLease,
  normalizeIndexerLogIndex,
  patchJsonPath,
  putJsonPath,
  readJsonPath,
  releaseIndexerLease,
  rollbackIndexerToBlock,
  runIndexerStorageTransaction,
  setMetaJson,
  setMetaNumber,
  upsertBets,
  upsertProtocolFeeFlushes,
  upsertRewardClaims,
  upsertUserActivity,
  type BetStorageRow,
  type FeeFlushStorageRow,
  type IndexerBlockCheckpoint,
  type StandingOrderCancellationInput,
  type StandingOrderPlacementInput,
  type StandingOrderSettlementInput,
  type UserActivityStorageRow,
} from "../server/storage";
import {
  toRewardClaimStorageRows,
  type IndexedRewardClaim,
} from "./indexerRewardClaimAdapter";
import {
  findLatestCanonicalCheckpoint,
  normalizeBlockHash,
  verifyCanonicalLogBlockHashes,
} from "./indexerForkRecovery";
import {
  advanceIndexerMaintenanceRangeCursor,
  awaitExactRpcAgreement,
  createBoundedIndexerRpcFetch,
  createBoundedIndexerRunPlan,
  createIndexerRpcWorkBudget,
  createIndexerMaintenanceRangeAttempt,
  createReconcileEpochPlan,
  describeIndexerError,
  getIndexerRpcResponseLimitError,
  isIndexerRpcResponseLimitError,
  isIndexerRpcWorkBudgetError,
  INDEXER_OPERATOR_BLOCKED_EXIT_CODE,
  parseIndexerCatchupChunkBlocks,
  parsePlausibleCurrentEpoch,
  planIndexerMaintenanceResponseLimitRecovery,
  planIndexerResponseLimitRecovery,
  reduceIndexerCatchupChunkBlocks,
  requireIndependentRpcUrls,
  selectReconcileResumeEpochCursor,
  type IndexerRpcWorkBudget,
  validateRpcLogSet,
} from "./indexerSafety";
import {
  buildNormalizedEventIdForLog,
  expandTileMaskToIds,
  parseChainTileId,
  parseIndexedEpochKey,
  toDisplayNumberWei,
} from "./indexerNormalization.mjs";

assertProductionRuntimeConfig("indexer");

const APP_NETWORK = getConfiguredLineaNetwork();
const APP_CHAIN = getLineaChain(APP_NETWORK);
const CONTRACT = getConfiguredContractAddress(
  process.env.KEEPER_CONTRACT_ADDRESS ??
    process.env.NEXT_PUBLIC_CONTRACT_ADDRESS,
  APP_NETWORK,
) as `0x${string}`;
const DEPLOY_BLOCK = getConfiguredDeployBlock(
  process.env.INDEXER_START_BLOCK ??
    process.env.NEXT_PUBLIC_CONTRACT_DEPLOY_BLOCK,
  APP_NETWORK,
);
const INDEXER_START_BLOCK = DEPLOY_BLOCK;
const CHUNK_BLOCKS = 2_000n;
const RUN_CHUNK_BLOCKS = 5_000n;
const MAX_RUN_HEAD_GAP_BLOCKS = 100_000n;
const MAX_RUN_CHUNKS = 20;
// Sepolia public RPC rejects 20k eth_getLogs ranges; 10k avoids retry splitting.
const REPAIR_CHUNK_BLOCKS = 10_000n;
// Reconcile adds indexed topic filters, so keep it within the proven regular fetch limit.
const RECONCILE_SCAN_CHUNK_BLOCKS = CHUNK_BLOCKS;
const RECONCILE_RECENT_LOOKBACK_BLOCKS = 150_000n;
const RECONCILE_RECENT_EPOCH_WINDOW = 32;
const RECONCILE_MAX_EPOCHS_HARD_CAP = 32;
const RECONCILE_FULL_SCAN_MAX_CHUNKS_PER_PASS = 8;
const INDEXER_RUN_MAX_RPC_CALLS = 512;
const INDEXER_RUN_MAX_LOGS = 16_384;
const INDEXER_RPC_MAX_LOGS_PER_RESPONSE = Math.floor(INDEXER_RUN_MAX_LOGS / 3);
const INDEXER_RUN_MAX_SPLIT_NODES = 128;
const INDEXER_RUN_MAX_ELAPSED_MS = 60_000;
const INDEXER_CATCHUP_CHUNK_BLOCKS_META_KEY = "indexerCatchupChunkBlocks";
const INDEXER_REPAIR_CHUNK_BLOCKS_META_KEY = "indexerRepairChunkBlocks";
const INDEXER_RECONCILE_CHUNK_BLOCKS_META_KEY = "indexerReconcileChunkBlocks";
const RECONCILE_BLOCK_CURSOR_META_KEY = "indexerReconcileBlockCursor";
const POLL_INTERVAL_MS = 15_000;
const INDEXER_LEASE_TTL_MS = 60_000;
const INDEXER_LEASE_HEARTBEAT_INTERVAL_MS = 15_000;
const RETRY_COUNT = 5;
const RETRY_DELAY_MS = 5_000;
const INTER_CHUNK_DELAY_MS = 400;
const RPC_CALL_TIMEOUT_MS = parseOptionalPositiveIntegerEnv(process.env.INDEXER_RPC_TIMEOUT_MS, 45_000);
const MIN_ADAPTIVE_LOG_RANGE_BLOCKS = parseOptionalNonNegativeBigIntEnv(process.env.INDEXER_MIN_ADAPTIVE_LOG_RANGE_BLOCKS, 50n);
const INDEXER_FINALITY_BLOCKS = parseRequiredRuntimeFinalityBlocks(
  process.env.INDEXER_FINALITY_BLOCKS,
);
const WATCH_FAILURE_LIMIT = parseIndexerWatchFailureLimit(process.env.INDEXER_WATCH_FAILURE_LIMIT);
const RECONCILE_INTERVAL_MS = parseOptionalPositiveIntegerEnv(
  process.env.INDEXER_RECONCILE_INTERVAL_MS,
  DEFAULT_INDEXER_RECONCILE_INTERVAL_MS,
);
const RECONCILE_MAX_EPOCHS_PER_PASS = parseOptionalPositiveIntegerInRangeEnv(
  process.env.INDEXER_RECONCILE_MAX_EPOCHS_PER_PASS,
  DEFAULT_INDEXER_RECONCILE_MAX_EPOCHS_PER_PASS,
  1,
  RECONCILE_MAX_EPOCHS_HARD_CAP,
);

let lastReconcileAtMs = 0;
class IndexerLeaseError extends Error {
  override name = "IndexerLeaseError";
}

class IndexerOperatorBlockedError extends Error {
  override name = "IndexerOperatorBlockedError";
}

function isIndexerOperatorBlockedError(error: unknown): error is IndexerOperatorBlockedError {
  return error instanceof IndexerOperatorBlockedError;
}

let activeIndexerLeaseOwnerToken: string | null = null;
let assertActiveIndexerLease: () => void = () => {
  throw new IndexerLeaseError("indexer lease is not initialized");
};

function getActiveIndexerLeaseOwnerToken() {
  if (activeIndexerLeaseOwnerToken === null) {
    throw new IndexerLeaseError("indexer lease is not initialized");
  }
  return activeIndexerLeaseOwnerToken;
}

function parseChainCurrentEpochNumber(value: bigint, observedBlock: bigint): number | null {
  return parsePlausibleCurrentEpoch(value, INDEXER_START_BLOCK, observedBlock);
}

type IndexerRunStatus = {
  startedAt: number;
  completedAt?: number;
  lastHeartbeatAt?: number;
  fromBlock: string;
  toBlock: string;
  headBlock?: string;
  finalityBlocks?: string;
  targetBlock?: string | null;
  totalLogs: number;
  currentChunk?: number;
  totalChunks?: number;
  lastProcessedBlock?: string;
  blockedAt?: number;
  blockedReason?: "rpc_response_limit_single_block";
  blockedBlock?: string;
  blockedSurface?: IndexerMaintenanceSurface | "catchup";
  operatorAction?: string;
};

type IndexerRepairStatus = {
  at: number;
  fromBlock: string;
  toBlock: string;
  repairedLogs: number;
};

type IndexerReconcileStatus = {
  at: number;
  currentEpoch: number;
  missingEpochs: number;
  repairedEpochs: number;
  targetEpochs: number[];
};

type IndexerMaintenanceSurface = "repair" | "reconcile";

const INDEXER_RPC_URLS = requireIndependentRpcUrls(getStableLineaReadRpcs(
  process.env.KEEPER_RPC_URL ?? getDefaultLineaRpcs(APP_NETWORK)[0],
  APP_NETWORK,
));
const boundedIndexerRpcFetch = createBoundedIndexerRpcFetch();

const independentRpcClients = INDEXER_RPC_URLS.map((url) => createPublicClient({
  chain: APP_CHAIN,
  transport: http(url, {
    fetchFn: boundedIndexerRpcFetch,
    timeout: 30_000,
    retryCount: 0,
  }),
}));

type IndependentRpcClient = (typeof independentRpcClients)[number];

const providerMaxLogRangeBlocks = new WeakMap<IndependentRpcClient, bigint>();

function extractExplicitProviderMaxBlockRange(error: unknown): bigint | null {
  return extractProviderMaxBlockRange(error, MIN_ADAPTIVE_LOG_RANGE_BLOCKS);
}

// Storage helpers
function storagePatch(path: string, data: Record<string, unknown>) {
  patchJsonPath(path, data);
}

function storagePut(path: string, data: unknown) {
  putJsonPath(path, data);
}

function storageGet<T = unknown>(path: string): T | null {
  return readJsonPath<T>(path);
}

function setIndexerStatus(key: string, value: unknown) {
  assertActiveIndexerLease();
  runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
    setMetaJson(key, value);
  });
}

// Event topic signatures
const [betSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "BatchBetPlaced" });
const [resolvedSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "EpochResolved" });
const [jackpotWonSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "JackpotWon" });
const [rewardClaimedSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "RewardClaimed" });
const [claimedAllSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "ClaimedAll" });
const [resolverRewardAccruedSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "ResolverRewardAccrued" });
const [treasuryClaimedSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "TreasuryClaimed" });
const [vaultDepositedSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "VaultDeposited" });
const [vaultWithdrawnSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "VaultWithdrawn" });
const [standingOrderPlacedSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "StandingOrderPlaced" });
const [standingOrderCancelledSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "StandingOrderCancelled" });
const [standingOrderSettledSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "StandingOrderSettled" });
const [betsReinvestedSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "BetsReinvested" });
const [seasonRewardClaimedSig] = encodeEventTopics({ abi: EVENTS_ABI, eventName: "SeasonRewardClaimed" });

// Chunked log fetcher
function getIndexerRpcAbortReason(signal: AbortSignal) {
  return signal.reason ?? new DOMException("indexer RPC agreement aborted", "AbortError");
}

const delay = (ms: number, signal?: AbortSignal): Promise<void> => {
  if (signal === undefined) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    let timeoutHandle: NodeJS.Timeout | null = null;
    const onAbort = () => {
      if (timeoutHandle !== null) clearTimeout(timeoutHandle);
      signal.removeEventListener("abort", onAbort);
      reject(getIndexerRpcAbortReason(signal));
    };
    timeoutHandle = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
};

async function withRpcTimeout<T>(
  promise: Promise<T>,
  label: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted();
  let timeoutHandle: NodeJS.Timeout | null = null;
  let onAbort: (() => void) | null = null;
  try {
    return await Promise.race<T>([
      promise,
      new Promise<T>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
      new Promise<T>((_, reject) => {
        onAbort = () => reject(getIndexerRpcAbortReason(signal));
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    if (timeoutHandle !== null) clearTimeout(timeoutHandle);
    if (onAbort !== null) signal.removeEventListener("abort", onAbort);
  }
}

async function fetchLogsRequestWithRetry(
  rpcClient: IndependentRpcClient,
  topics: Array<`0x${string}`>,
  from: bigint,
  to: bigint,
  kind: "log fetch" | "indexed log fetch",
  budget: IndexerRpcWorkBudget,
  signal: AbortSignal,
  maxAttempts = RETRY_COUNT,
): Promise<Log[]> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      signal.throwIfAborted();
      const timeoutMs = Math.min(RPC_CALL_TIMEOUT_MS, budget.consumeRpcCall());
      signal.throwIfAborted();
      const logs = await withRpcTimeout(
        topics.length > 0
          ? rpcClient.request({
              method: "eth_getLogs",
              params: [{
                address: CONTRACT,
                topics,
                fromBlock: toHex(from),
                toBlock: toHex(to),
              }],
            }).then((rawLogs) => (rawLogs as RpcLog[]).map((raw) => formatLog(raw)))
          : rpcClient.getLogs({
              address: CONTRACT,
              fromBlock: from,
              toBlock: to,
            }),
        `getLogs(${from}-${to})`,
        timeoutMs,
        signal,
      );
      signal.throwIfAborted();
      budget.recordLogs(logs.length);
      return logs;
    } catch (err) {
      signal.throwIfAborted();
      if (isIndexerRpcWorkBudgetError(err)) throw err;
      if (isIndexerRpcResponseLimitError(err)) throw err;
      const msg = describeIndexerError(err).slice(0, 80);
      if (attempt < maxAttempts - 1) {
        const wait = RETRY_DELAY_MS * (attempt + 1);
        console.warn(`  [retry ${attempt + 1}/${maxAttempts}] ${from}-${to}: ${msg} - wait ${wait}ms`);
        signal.throwIfAborted();
        await delay(Math.min(wait, budget.remainingTimeMs()), signal);
        signal.throwIfAborted();
      } else {
        throw new Error(`${kind} failed for ${from}-${to} after ${maxAttempts} retries: ${msg}`);
      }
    }
  }
  throw new Error(`${kind} failed for ${from}-${to}: exhausted retries`);
}

async function fetchLogsInFixedSlices(
  rpcClient: IndependentRpcClient,
  topics: Array<`0x${string}`>,
  label: string,
  from: bigint,
  to: bigint,
  sliceBlocks: bigint,
  budget: IndexerRpcWorkBudget,
  signal: AbortSignal,
): Promise<Log[]> {
  const collected: Log[] = [];
  for (let cursor = from; cursor <= to; cursor += sliceBlocks) {
    signal.throwIfAborted();
    const subTo = cursor + sliceBlocks - 1n < to ? cursor + sliceBlocks - 1n : to;
    const chunkLogs = await fetchLogsRequestAdaptiveSplit(
      rpcClient,
      topics,
      `${label}:${cursor}-${subTo}`,
      cursor,
      subTo,
      budget,
      signal,
    );
    collected.push(...chunkLogs);
    if (subTo < to) {
      signal.throwIfAborted();
      await delay(Math.min(INTER_CHUNK_DELAY_MS, budget.remainingTimeMs()), signal);
    }
  }
  return collected;
}

async function fetchLogsRequestAdaptiveSplit(
  rpcClient: IndependentRpcClient,
  topics: Array<`0x${string}`>,
  label: string,
  from: bigint,
  to: bigint,
  budget: IndexerRpcWorkBudget,
  signal: AbortSignal,
): Promise<Log[]> {
  const kind = topics.length === 1 ? "log fetch" : "indexed log fetch";
  const knownCap = providerMaxLogRangeBlocks.get(rpcClient);
  const totalSpan = to - from + 1n;
  if (knownCap !== undefined && totalSpan > knownCap) {
    return fetchLogsInFixedSlices(rpcClient, topics, label, from, to, knownCap, budget, signal);
  }
  try {
    signal.throwIfAborted();
    const maxAttempts = totalSpan > CHUNK_BLOCKS ? 1 : RETRY_COUNT;
    const logs = await fetchLogsRequestWithRetry(
      rpcClient,
      topics,
      from,
      to,
      kind,
      budget,
      signal,
      maxAttempts,
    );
    signal.throwIfAborted();
    return logs;
  } catch (err) {
    signal.throwIfAborted();
    if (isIndexerRpcWorkBudgetError(err)) throw err;
    const responseLimitErr = getIndexerRpcResponseLimitError(err);
    if (responseLimitErr && !responseLimitErr.message.endsWith("upstream_range")) throw err;
    const explicitMax = extractExplicitProviderMaxBlockRange(err);
    if (explicitMax !== null) {
      providerMaxLogRangeBlocks.set(rpcClient, explicitMax);
      if (totalSpan > explicitMax) {
        console.warn(
          `  [cap] ${label} ${from}-${to}: provider max range ${explicitMax} blocks; iterating sequentially`,
        );
        return fetchLogsInFixedSlices(rpcClient, topics, label, from, to, explicitMax, budget, signal);
      }
    }
    const isRangeLimitSplit = Boolean(responseLimitErr?.message.endsWith("upstream_range")) || explicitMax !== null;
    if (!isRangeLimitSplit) {
      throw err;
    }
    const span = to - from + 1n;
    if (span <= MIN_ADAPTIVE_LOG_RANGE_BLOCKS) {
      throw err;
    }
    signal.throwIfAborted();
    budget.consumeSplitNode();
    const leftTo = from + (span / 2n) - 1n;
    const rightFrom = leftTo + 1n;
    console.warn(
      `  [split] ${label} ${from}-${to}: ${describeIndexerError(err)}. splitting into ${from}-${leftTo} and ${rightFrom}-${to}`,
    );
    const left = await fetchLogsRequestAdaptiveSplit(
      rpcClient,
      topics,
      `${label}:L`,
      from,
      leftTo,
      budget,
      signal,
    );
    signal.throwIfAborted();
    if (rightFrom <= to) {
      await delay(Math.min(INTER_CHUNK_DELAY_MS, budget.remainingTimeMs()), signal);
      signal.throwIfAborted();
    }
    const right =
      rightFrom <= to
        ? await fetchLogsRequestAdaptiveSplit(
            rpcClient,
            topics,
            `${label}:R`,
            rightFrom,
            to,
            budget,
            signal,
          )
        : [];
    signal.throwIfAborted();
    return [...left, ...right];
  }
}

async function fetchLogsByTopicsAdaptive(
  topics: Array<`0x${string}`>,
  label: string,
  from: bigint,
  to: bigint,
  budget: IndexerRpcWorkBudget,
): Promise<Log[]> {
  const minimumResponses = 2;
  try {
    const agreed = await awaitExactRpcAgreement(
      independentRpcClients.map((rpcClient, index) => async (signal) => {
        signal.throwIfAborted();
        const logs = await fetchLogsRequestAdaptiveSplit(
          rpcClient,
          topics,
          `${label}:provider-${index + 1}`,
          from,
          to,
          budget,
          signal,
        );
        signal.throwIfAborted();
        return validateRpcLogSet(logs, {
          contractAddress: CONTRACT,
          fromBlock: from,
          toBlock: to,
          requestedTopics: topics,
        });
      }),
      minimumResponses,
      (value) => value.agreementFingerprint,
      budget,
    );
    return [...agreed.logs];
  } catch (error) {
    if (!isIndexerRpcResponseLimitError(error)) throw error;
    const span = to - from + 1n;
    if (span <= MIN_ADAPTIVE_LOG_RANGE_BLOCKS) throw error;
    budget.consumeSplitNode();
    const leftTo = from + (span / 2n) - 1n;
    const rightFrom = leftTo + 1n;
    console.warn(
      `  [quorum split] ${label} ${from}-${to}: ${describeIndexerError(error)}. ` +
        `splitting all providers into ${from}-${leftTo} and ${rightFrom}-${to}`,
    );
    const left = await fetchLogsByTopicsAdaptive(
      topics,
      `${label}:L`,
      from,
      leftTo,
      budget,
    );
    if (rightFrom <= to) {
      await delay(Math.min(INTER_CHUNK_DELAY_MS, budget.remainingTimeMs()));
    }
    const right = rightFrom <= to
      ? await fetchLogsByTopicsAdaptive(topics, `${label}:R`, rightFrom, to, budget)
      : [];
    return [...left, ...right];
  }
}

async function readWithExactIndexerRpcAgreement<T>(
  label: string,
  reader: (rpcClient: IndependentRpcClient) => Promise<T>,
  fingerprint: (value: T) => string,
  budget: IndexerRpcWorkBudget,
): Promise<T> {
  return awaitExactRpcAgreement(
    independentRpcClients.map((rpcClient, index) => async (signal) => {
      signal.throwIfAborted();
      const timeoutMs = Math.min(RPC_CALL_TIMEOUT_MS, budget.consumeRpcCall());
      signal.throwIfAborted();
      const value = await withRpcTimeout(
        reader(rpcClient),
        `${label}:provider-${index + 1}`,
        timeoutMs,
        signal,
      );
      signal.throwIfAborted();
      return value;
    }),
    2,
    fingerprint,
    budget,
  );
}

async function readAgreedHeadBlockNumber(budget: IndexerRpcWorkBudget) {
  try {
    return await readWithExactIndexerRpcAgreement(
      "getBlockNumber",
      (rpcClient) => rpcClient.getBlockNumber(),
      (blockNumber) => blockNumber.toString(),
      budget,
    );
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("disagreed on normalized value")) {
      throw error;
    }
    const heads = await Promise.all(
      independentRpcClients.map(async (rpcClient, index) => {
        const timeoutMs = Math.min(RPC_CALL_TIMEOUT_MS, budget.consumeRpcCall());
        const abortController = new AbortController();
        return withRpcTimeout(
          rpcClient.getBlockNumber(),
          `getBlockNumberFallback:provider-${index + 1}`,
          timeoutMs,
          abortController.signal,
        ).catch(() => null);
      }),
    );
    const validHeads = heads.filter((value): value is bigint => value !== null);
    if (validHeads.length < 2) throw error;
    const minHead = validHeads.reduce((min, cur) => (cur < min ? cur : min));
    const maxHead = validHeads.reduce((max, cur) => (cur > max ? cur : max));
    if (maxHead - minHead > 4n) throw error;
    const agreedBlock = await readWithExactIndexerRpcAgreement(
      `getBlockHeader:${minHead}`,
      (rpcClient) => rpcClient.getBlock({ blockNumber: minHead }),
      (block) => `${block.number ?? ""}:${(block.hash ?? "").toLowerCase()}`,
      budget,
    );
    if (agreedBlock.number === null || !agreedBlock.hash) throw error;
    return agreedBlock.number;
  }
}

function filterLogsByTopics(logs: Log[], topics: Array<`0x${string}`>) {
  return logs.filter((log) => topics.every((topic, index) => log.topics[index] === topic));
}

async function fetchAllLogs(
  from: bigint,
  to: bigint,
  budget: IndexerRpcWorkBudget,
): Promise<Log[]> {
  // viem ignores raw `topics` in this client form, so fetch once and classify locally.
  return fetchLogsByTopicsAdaptive([], "ContractEvents", from, to, budget);
}

// Process a single log
interface BetRecord {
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

interface EpochRecord {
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

interface JackpotRecord {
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

type RewardClaimRecord = IndexedRewardClaim;

interface FeeFlushRecord {
  id: string;
  ownerAmount: string;
  burnAmount: string;
  txHash: string;
  blockNumber: string;
}

interface BatchClaimRecord {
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

interface ResolverRewardRecord {
  id: string;
  kind: "accrued" | "claimed";
  resolver: string;
  epoch?: string;
  amount: string;
  txHash: string;
  blockNumber: string;
}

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

interface DustSettlementRecord {
  id: string;
  kind: "reward";
  epoch: string;
  amount: string;
  txHash: string;
  blockNumber: string;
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

interface VaultEventRecord {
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

interface StandingOrderEventRecord {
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

interface ReinvestEventRecord {
  id: string;
  user: string;
  epoch: string;
  claimedUsed: string;
  totalBetCost: string;
  totalBetCostNum: number;
  txHash: string;
  blockNumber: string;
}

interface SeasonClaimRecord {
  id: string;
  week: string;
  user: string;
  amount: string;
  amountNum: number;
  txHash: string;
  blockNumber: string;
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

  const rewardBatchClaimTxs = new Set(
    logs.flatMap((log, logIdx) => {
      const txKey = log.transactionHash?.toLowerCase();
      if (!txKey) return [];
      const topic0 = log.topics[0];
      if (!topic0) return [];
      try {
        if (topic0 === rewardClaimedSig) {
          const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
          const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
          const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
          const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
          const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
          const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
          const args = decoded.args as { user?: string };
          if (typeof args.user === "string") {
            resetSegmentState(getSegmentState(`${txKey}:${args.user.toLowerCase()}`));
          }
        } else if (topic0 === rewardBatchClaimedSig) {
          const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
        const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
        const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
        };
        const winningTile = parseResolvedEpochWinningTile(
          args.winningTile,
          args.totalPool,
          args.rewardPool,
        );
        if (winningTile === null) continue;
        const epKey = args.epoch.toString();
        epochs.set(epKey, {
          winningTile,
          totalPool: formatUnits(args.totalPool, 18),
          rewardPool: formatUnits(args.rewardPool, 18),
          fee: formatUnits(args.treasuryFee, 18),
          jackpotBonus: formatUnits(jackpotBonusWeiByEpoch.get(epKey) ?? 0n, 18),
          nearMissPool: formatUnits(args.nearMissPool, 18),
          ...(args.nearMissPool === 0n ? { nearMissTotalStake: "0" } : {}),
          isDailyJackpot: Boolean(args.isSurgeJackpot) || dailyJackpotEpochs.has(epKey),
          isWeeklyJackpot: Boolean(args.isGrandJackpot) || weeklyJackpotEpochs.has(epKey),
          resolvedBlock: (log.blockNumber ?? 0n).toString(),
        });
      } else if (topic0 === jackpotWonSig) {
        const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
        const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
        const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
        const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
        const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
        const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
        const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
        const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
        const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
        const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
        const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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

async function readCanonicalBlockTimestampMs(
  blockNumber: bigint,
  budget: IndexerRpcWorkBudget,
) {
  return readWithExactIndexerRpcAgreement(
    `getBlockTimestamp(${blockNumber})`,
    async (rpcClient) => {
      const block = await rpcClient.getBlock({ blockNumber });
      return Number(block.timestamp) * 1000;
    },
    (ts) => String(ts),
    budget,
  );
}

async function readCanonicalBlockHash(
  blockNumber: bigint,
  budget: IndexerRpcWorkBudget,
) {
  return readWithExactIndexerRpcAgreement(
    `getBlock(${blockNumber})`,
    async (rpcClient) => {
      const block = await rpcClient.getBlock({ blockNumber });
      const blockHash = normalizeBlockHash(block.hash);
      if (blockHash === null) {
        throw new Error(`RPC returned an invalid block hash at block ${blockNumber}`);
      }
      return blockHash;
    },
    (blockHash) => blockHash,
    budget,
  );
}

async function readStableCanonicalBlockHash(
  blockNumber: bigint,
  budget: IndexerRpcWorkBudget,
) {
  const firstHash = await readCanonicalBlockHash(blockNumber, budget);
  const secondHash = await readCanonicalBlockHash(blockNumber, budget);
  if (firstHash !== secondHash) {
    throw new Error(`RPC block hash changed during fork recovery at block ${blockNumber}`);
  }
  return secondHash;
}

async function fetchCanonicalChunk(
  fromBlock: bigint,
  toBlock: bigint,
  previousCheckpoint: IndexerBlockCheckpoint | null,
  budget: IndexerRpcWorkBudget,
) {
  if (
    previousCheckpoint !== null &&
    BigInt(previousCheckpoint.blockNumber) !== fromBlock - 1n
  ) {
    throw new Error("indexer chunk predecessor does not match the stored checkpoint");
  }

  if (previousCheckpoint !== null) {
    const previousHashBefore = await readCanonicalBlockHash(fromBlock - 1n, budget);
    if (previousHashBefore !== previousCheckpoint.blockHash) {
      throw new Error(`indexer predecessor checkpoint changed at block ${fromBlock - 1n}`);
    }
  }
  const endHashBefore = await readCanonicalBlockHash(toBlock, budget);
  const logs = await fetchAllLogs(fromBlock, toBlock, budget);
  await verifyCanonicalLogBlockHashes(
    logs,
    (blockNumber) => readCanonicalBlockHash(blockNumber, budget),
  );
  const endHashAfter = await readCanonicalBlockHash(toBlock, budget);
  if (endHashAfter !== endHashBefore) {
    throw new Error(`canonical chain changed while indexing blocks ${fromBlock}-${toBlock}`);
  }
  if (previousCheckpoint !== null) {
    const previousHashAfter = await readCanonicalBlockHash(fromBlock - 1n, budget);
    if (previousHashAfter !== previousCheckpoint.blockHash) {
      throw new Error(`indexer predecessor checkpoint changed at block ${fromBlock - 1n}`);
    }
  }

  return { logs, blockHash: endHashAfter };
}

async function recoverCanonicalIndexerState(
  lastBlock: bigint,
  budget: IndexerRpcWorkBudget,
) {
  const checkpoints = getIndexerBlockCheckpoints().filter(
    (checkpoint) => BigInt(checkpoint.blockNumber) <= lastBlock,
  );
  const commonCheckpoint = checkpoints.length > 0
    ? await findLatestCanonicalCheckpoint(
        checkpoints,
        (blockNumber) => readStableCanonicalBlockHash(blockNumber, budget),
      )
    : null;
  const usableCommonCheckpoint =
    commonCheckpoint !== null && BigInt(commonCheckpoint.blockNumber) >= INDEXER_START_BLOCK
      ? commonCheckpoint
      : null;

  if (
    usableCommonCheckpoint !== null &&
    BigInt(usableCommonCheckpoint.blockNumber) === lastBlock
  ) {
    return { lastBlock, checkpoint: usableCommonCheckpoint };
  }

  const rollbackBlock = usableCommonCheckpoint === null
    ? INDEXER_START_BLOCK
    : BigInt(usableCommonCheckpoint.blockNumber);
  rollbackIndexerToBlock(
    rollbackBlock,
    usableCommonCheckpoint?.blockHash ?? null,
    getActiveIndexerLeaseOwnerToken(),
  );
  console.warn(
    usableCommonCheckpoint === null
      ? `[indexer] No canonical block checkpoint found; replaying from ${rollbackBlock}.`
      : `[indexer] Canonical fork detected; rolled back to checkpoint ${rollbackBlock}.`,
  );
  return { lastBlock: rollbackBlock, checkpoint: usableCommonCheckpoint };
}

async function updateCurrentEpochMeta(
  blockNumber: bigint,
  budget: IndexerRpcWorkBudget,
) {
  try {
    const currentEpoch = await getCurrentEpochFromChain(blockNumber, budget);
    const currentEpochNumber = parseChainCurrentEpochNumber(currentEpoch, blockNumber);
    if (currentEpochNumber === null) {
      console.warn("[indexer] Ignoring implausible currentEpoch value from contract.");
      return;
    }
    assertActiveIndexerLease();
    runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
      storagePut("gamedata/_meta/currentEpoch", currentEpochNumber);
    });
  } catch (err) {
    if (err instanceof IndexerLeaseError) throw err;
    if (isIndexerRpcWorkBudgetError(err)) throw err;
    console.warn("[indexer] Could not read currentEpoch from contract:", describeIndexerError(err));
  }
}

async function getCurrentEpochFromChain(
  blockNumber: bigint,
  budget: IndexerRpcWorkBudget,
) {
  return readWithExactIndexerRpcAgreement(
    `read currentEpoch(${blockNumber})`,
    (rpcClient) => rpcClient.readContract({
      address: CONTRACT,
      abi: READ_ABI,
      functionName: "currentEpoch",
      blockNumber,
    }),
    (currentEpoch) => currentEpoch.toString(),
    budget,
  );
}

async function getLastBlock(): Promise<bigint> {
  const val = storageGet<string>("gamedata/_meta/lastIndexedBlock");
  if (!val) {
    console.warn("[indexer] Missing gamedata/_meta/lastIndexedBlock, falling back to INDEXER_START_BLOCK.");
    return INDEXER_START_BLOCK;
  }
  try {
    return BigInt(val);
  } catch {
    console.warn(`[indexer] Invalid gamedata/_meta/lastIndexedBlock value: ${val}. Falling back to INDEXER_START_BLOCK.`);
    return INDEXER_START_BLOCK;
  }
}

async function getRepairCursorBlock(): Promise<bigint> {
  const val = storageGet<string>("gamedata/_meta/repairCursorBlock");
  if (!val) {
    console.warn("[indexer] Missing gamedata/_meta/repairCursorBlock, falling back to INDEXER_START_BLOCK.");
    return INDEXER_START_BLOCK;
  }
  try {
    return BigInt(val);
  } catch {
    console.warn(`[indexer] Invalid gamedata/_meta/repairCursorBlock value: ${val}. Falling back to INDEXER_START_BLOCK.`);
    return INDEXER_START_BLOCK;
  }
}

function setRepairCursorBlock(block: bigint) {
  storagePut("gamedata/_meta/repairCursorBlock", block.toString());
}

function getIndexerCatchupChunkBlocks() {
  return parseIndexerCatchupChunkBlocks(
    getMetaJsonStrict<unknown>(INDEXER_CATCHUP_CHUNK_BLOCKS_META_KEY),
    RUN_CHUNK_BLOCKS,
  );
}

function getIndexerMaintenanceChunkBlocks(
  surface: IndexerMaintenanceSurface,
  maximumChunkBlocks: bigint,
) {
  const key = surface === "repair"
    ? INDEXER_REPAIR_CHUNK_BLOCKS_META_KEY
    : INDEXER_RECONCILE_CHUNK_BLOCKS_META_KEY;
  return parseIndexerCatchupChunkBlocks(
    getMetaJsonStrict<unknown>(key),
    maximumChunkBlocks,
  );
}

function persistIndexerMaintenanceResponseLimit(
  surface: IndexerMaintenanceSurface,
  attempt: { fromBlock: bigint; toBlock: bigint; span: bigint },
) {
  const key = surface === "repair"
    ? INDEXER_REPAIR_CHUNK_BLOCKS_META_KEY
    : INDEXER_RECONCILE_CHUNK_BLOCKS_META_KEY;
  const cursorBlock = surface === "repair" ? attempt.fromBlock : attempt.toBlock;
  const recovery = planIndexerMaintenanceResponseLimitRecovery(
    cursorBlock,
    attempt.span,
  );
  assertActiveIndexerLease();
  if (recovery.kind === "retry") {
    runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
      setMetaJson(key, recovery.nextChunkBlocks.toString());
    });
    console.warn(
      `[indexer][${surface}] Persisted a reduced ${surface} span of ` +
        `${recovery.nextChunkBlocks} blocks after an RPC response limit.`,
    );
    return;
  }

  const blockedAt = Date.now();
  const previousStatus = getMetaJsonStrict<IndexerRunStatus>("indexerRunStatus");
  const blockedStatus: IndexerRunStatus = {
    ...(previousStatus ?? {
      startedAt: blockedAt,
      fromBlock: attempt.fromBlock.toString(),
      toBlock: attempt.toBlock.toString(),
      totalLogs: 0,
    }),
    completedAt: blockedAt,
    lastHeartbeatAt: blockedAt,
    blockedAt,
    blockedReason: "rpc_response_limit_single_block",
    blockedBlock: recovery.cursorBlock.toString(),
    blockedSurface: surface,
    operatorAction:
      `Inspect independent RPC response limits for the ${surface} surface and block ` +
      `${recovery.cursorBlock}, then restart the indexer manually.`,
  };
  runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
    setMetaJson(key, "1");
    setMetaJson("indexerRunStatus", blockedStatus);
  });
  throw new IndexerOperatorBlockedError(
    `one-block ${surface} RPC response limit at block ${recovery.cursorBlock}; ` +
      "operator intervention is required",
  );
}

function resetIndexerMaintenanceChunkBlocksInsideLease(
  surface: IndexerMaintenanceSurface,
) {
  setMetaJson(
    surface === "repair"
      ? INDEXER_REPAIR_CHUNK_BLOCKS_META_KEY
      : INDEXER_RECONCILE_CHUNK_BLOCKS_META_KEY,
    null,
  );
}

function getReconcileEpochCursor() {
  const value = getMetaJsonStrict<unknown>("reconcileEpochCursor");
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === "string") return parseIndexedEpochKey(value) ?? 1;
  if (value !== null) throw new Error("stored reconcile epoch cursor is invalid");
  return 1;
}

function setReconcileEpochCursorInsideLease(epoch: number) {
  setMetaJson("reconcileEpochCursor", epoch);
}

function setReconcileEpochCursor(epoch: number) {
  runIndexerStorageTransaction(
    getActiveIndexerLeaseOwnerToken(),
    () => setReconcileEpochCursorInsideLease(epoch),
  );
}

type ReconcileBlockCursor = {
  epoch: number;
  phase: "recent" | "history";
  nextToBlock: bigint;
};

function getReconcileBlockCursor(): ReconcileBlockCursor | null {
  const value = getMetaJsonStrict<unknown>(RECONCILE_BLOCK_CURSOR_META_KEY);
  if (value === null) return null;
  if (!value || typeof value !== "object") {
    throw new Error("stored reconcile block cursor is invalid");
  }
  const epoch = (value as { epoch?: unknown }).epoch;
  const rawPhase = (value as { phase?: unknown }).phase;
  const nextToBlock = (value as { nextToBlock?: unknown }).nextToBlock;
  if (
    typeof epoch !== "number" ||
    !Number.isSafeInteger(epoch) ||
    epoch <= 0 ||
    typeof nextToBlock !== "string" ||
    !/^\d+$/.test(nextToBlock)
  ) {
    throw new Error("stored reconcile block cursor is invalid");
  }
  const parsedBlock = BigInt(nextToBlock);
  if (parsedBlock < INDEXER_START_BLOCK) {
    throw new Error("stored reconcile block cursor precedes the deploy block");
  }
  const phase = rawPhase === undefined ? "history" : rawPhase;
  if (phase !== "recent" && phase !== "history") {
    throw new Error("stored reconcile block cursor has an invalid phase");
  }
  return { epoch, phase, nextToBlock: parsedBlock };
}

function setReconcileBlockCursorInsideLease(cursor: ReconcileBlockCursor | null) {
  setMetaJson(
    RECONCILE_BLOCK_CURSOR_META_KEY,
    cursor === null
      ? null
      : {
          epoch: cursor.epoch,
          phase: cursor.phase,
          nextToBlock: cursor.nextToBlock.toString(),
        },
  );
}

function setReconcileBlockCursor(cursor: ReconcileBlockCursor | null) {
  runIndexerStorageTransaction(
    getActiveIndexerLeaseOwnerToken(),
    () => setReconcileBlockCursorInsideLease(cursor),
  );
}

async function runRepairPass(
  currentBlock: bigint,
  budget: IndexerRpcWorkBudget,
) {
  let from = await getRepairCursorBlock();
  if (from < INDEXER_START_BLOCK) from = INDEXER_START_BLOCK;

  if (from > currentBlock) {
    const status: IndexerRepairStatus = {
      at: Date.now(),
      fromBlock: from.toString(),
      toBlock: currentBlock.toString(),
      repairedLogs: 0,
    };
    setIndexerStatus("indexerRepairStatus", status);
    await updateCurrentEpochMeta(currentBlock, budget);
    return 0;
  }

  const repairChunkBlocks = getIndexerMaintenanceChunkBlocks(
    "repair",
    REPAIR_CHUNK_BLOCKS,
  );
  const attempt = createIndexerMaintenanceRangeAttempt({
    cursorBlock: from,
    boundaryBlock: currentBlock,
    chunkBlocks: repairChunkBlocks,
    direction: "forward",
  });
  if (attempt === null) return 0;
  const { toBlock: to } = attempt;

  console.log(`[indexer][repair] Scanning ${from} -> ${to} (${to - from + 1n} blocks)`);

  let logs: Log[];
  try {
    ({ logs } = await fetchCanonicalChunk(from, to, null, budget));
  } catch (error) {
    if (isIndexerRpcResponseLimitError(error)) {
      persistIndexerMaintenanceResponseLimit("repair", attempt);
    }
    throw error;
  }
  const parsed = processLogs(logs, currentBlock);
  await populateEpochNearMissTotalStake(parsed.epochs, currentBlock, budget);
  const miningHourEpochsMatched = await collectMiningHourEpochsMatched(parsed.epochs, budget);
  const nextRepairCursor = advanceIndexerMaintenanceRangeCursor(
    attempt,
    currentBlock,
    "forward",
  );
  runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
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
    appendMiningHourEpochsInTransaction(miningHourEpochsMatched);
    setRepairCursorBlock(nextRepairCursor ?? currentBlock + 1n);
    if (nextRepairCursor === null) {
      resetIndexerMaintenanceChunkBlocksInsideLease("repair");
    }
  });
  if (logs.length > 0) {
    console.log(`[indexer][repair] Repaired ${logs.length} logs (${parsed.bets.length} bets, ${parsed.epochs.size} epochs, ${parsed.jackpots.length} jackpots, ${parsed.rewardClaims.length} claims)`);
  } else {
    console.log("[indexer][repair] No logs in this range");
  }

  await updateCurrentEpochMeta(currentBlock, budget);
  const status: IndexerRepairStatus = {
    at: Date.now(),
    fromBlock: from.toString(),
    toBlock: to.toString(),
    repairedLogs: logs.length,
  };
  setIndexerStatus("indexerRepairStatus", status);
  return logs.length;
}

type ReconcileEpochRangeScan = {
  logs: Log[];
  rangesUsed: number;
  pending: boolean;
};

async function scanReconcileEpochRanges(options: {
  epoch: number;
  currentBlock: bigint;
  recentFromBlock: bigint;
  maximumRanges: number;
  budget: IndexerRpcWorkBudget;
}): Promise<ReconcileEpochRangeScan> {
  const { epoch, currentBlock, recentFromBlock, maximumRanges, budget } = options;
  const epTopic = toHex(BigInt(epoch), { size: 32 });
  let cursor = getReconcileBlockCursor();
  if (cursor !== null && cursor.epoch !== epoch) {
    throw new Error("reconcile range cursor does not match the active epoch");
  }
  if (cursor === null) {
    cursor = { epoch, phase: "recent", nextToBlock: currentBlock };
    setReconcileBlockCursor(cursor);
  }

  let rangesUsed = 0;
  while (rangesUsed < maximumRanges) {
    const boundaryBlock = cursor.phase === "recent"
      ? recentFromBlock
      : INDEXER_START_BLOCK;
    if (cursor.nextToBlock < boundaryBlock) {
      if (cursor.phase === "recent" && recentFromBlock > INDEXER_START_BLOCK) {
        cursor = {
          epoch,
          phase: "history",
          nextToBlock: recentFromBlock - 1n,
        };
        setReconcileBlockCursor(cursor);
        continue;
      }
      runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
        setReconcileBlockCursorInsideLease(null);
        resetIndexerMaintenanceChunkBlocksInsideLease("reconcile");
      });
      return { logs: [], rangesUsed, pending: false };
    }

    const chunkBlocks = getIndexerMaintenanceChunkBlocks(
      "reconcile",
      RECONCILE_SCAN_CHUNK_BLOCKS,
    );
    const attempt = createIndexerMaintenanceRangeAttempt({
      cursorBlock: cursor.nextToBlock,
      boundaryBlock,
      chunkBlocks,
      direction: "backward",
    });
    if (attempt === null) {
      throw new Error("reconcile range cursor produced no bounded attempt");
    }
    console.log(
      `[indexer][reconcile] Epoch ${epoch} ${cursor.phase} range ` +
        `${attempt.fromBlock}-${attempt.toBlock}`,
    );

    let logs: Log[];
    try {
      logs = await fetchLogsByTopicsAdaptive(
        [resolvedSig, epTopic],
        `EpochResolved:${epoch}:${cursor.phase}`,
        attempt.fromBlock,
        attempt.toBlock,
        budget,
      );
    } catch (error) {
      if (isIndexerRpcResponseLimitError(error)) {
        persistIndexerMaintenanceResponseLimit("reconcile", attempt);
      }
      throw error;
    }
    rangesUsed += 1;
    logs = filterLogsByTopics(logs, [resolvedSig, epTopic]);
    if (logs.length > 0) {
      runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
        setReconcileBlockCursorInsideLease(null);
        resetIndexerMaintenanceChunkBlocksInsideLease("reconcile");
      });
      return { logs, rangesUsed, pending: false };
    }

    const nextCursorBlock = advanceIndexerMaintenanceRangeCursor(
      attempt,
      boundaryBlock,
      "backward",
    );
    if (nextCursorBlock !== null) {
      cursor = { ...cursor, nextToBlock: nextCursorBlock };
      setReconcileBlockCursor(cursor);
      continue;
    }
    if (cursor.phase === "recent" && recentFromBlock > INDEXER_START_BLOCK) {
      cursor = {
        epoch,
        phase: "history",
        nextToBlock: recentFromBlock - 1n,
      };
      setReconcileBlockCursor(cursor);
      continue;
    }
    runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
      setReconcileBlockCursorInsideLease(null);
      resetIndexerMaintenanceChunkBlocksInsideLease("reconcile");
    });
    return { logs: [], rangesUsed, pending: false };
  }

  return { logs: [], rangesUsed, pending: true };
}

async function runEpochReconcile(
  currentBlock: bigint,
  budget: IndexerRpcWorkBudget,
) {
  assertActiveIndexerLease();
  const now = Date.now();
  if (now - lastReconcileAtMs < RECONCILE_INTERVAL_MS) return 0;

  const currentEpoch = await getCurrentEpochFromChain(currentBlock, budget);
  const currentEpochNumber = parseChainCurrentEpochNumber(currentEpoch, currentBlock);
  if (currentEpochNumber === null) {
    console.warn("[indexer][reconcile] Skipping reconcile for implausible currentEpoch value from contract.");
    setIndexerStatus("indexerReconcileStatus", {
      at: now,
      currentEpoch: 0,
      missingEpochs: 0,
      repairedEpochs: 0,
      targetEpochs: [],
    } satisfies IndexerReconcileStatus);
    return 0;
  }
  assertActiveIndexerLease();
  runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
    storagePut("gamedata/_meta/currentEpoch", currentEpochNumber);
  });

  if (currentEpoch <= 1n) {
    const status: IndexerReconcileStatus = {
      at: now,
      currentEpoch: currentEpochNumber,
      missingEpochs: 0,
      repairedEpochs: 0,
      targetEpochs: [],
    };
    setIndexerStatus("indexerReconcileStatus", status);
    lastReconcileAtMs = Date.now();
    return 0;
  }

  const rawEpochs = storageGet<Record<string, EpochRecord>>("gamedata/epochs") ?? {};
  const have = new Set<number>();
  for (const key of Object.keys(rawEpochs)) {
    const n = parseIndexedEpochKey(key);
    if (n !== null) have.add(n);
  }

  const reconcilePlan = createReconcileEpochPlan({
    currentEpoch: currentEpochNumber,
    cursor: getReconcileEpochCursor(),
    indexedEpochs: have,
    maxTargets: RECONCILE_MAX_EPOCHS_PER_PASS,
    recentWindow: RECONCILE_RECENT_EPOCH_WINDOW,
  });
  let reconcileBlockCursor = getReconcileBlockCursor();
  if (
    reconcileBlockCursor &&
    (reconcileBlockCursor.epoch >= currentEpochNumber || have.has(reconcileBlockCursor.epoch))
  ) {
    runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
      setReconcileBlockCursorInsideLease(null);
      resetIndexerMaintenanceChunkBlocksInsideLease("reconcile");
    });
    reconcileBlockCursor = null;
  }
  let targets = [...reconcilePlan.targetEpochs];
  if (reconcileBlockCursor && !targets.includes(reconcileBlockCursor.epoch)) {
    targets = [reconcileBlockCursor.epoch, ...targets]
      .slice(0, RECONCILE_MAX_EPOCHS_PER_PASS);
  }
  if (targets.length === 0) {
    setReconcileEpochCursor(reconcilePlan.nextCursor);
    console.log("[indexer][reconcile] No missing epochs in the bounded candidate window");
    const status: IndexerReconcileStatus = {
      at: now,
      currentEpoch: currentEpochNumber,
      missingEpochs: 0,
      repairedEpochs: 0,
      targetEpochs: [],
    };
    setIndexerStatus("indexerReconcileStatus", status);
    lastReconcileAtMs = Date.now();
    return 0;
  }

  console.log(
    `[indexer][reconcile] Missing bounded candidates: ${targets.length}, repairing now: ${targets.join(", ")}`,
  );
  setIndexerStatus("indexerReconcileStatus", {
    at: Date.now(),
    currentEpoch: currentEpochNumber,
    missingEpochs: targets.length,
    repairedEpochs: 0,
    targetEpochs: targets,
  } satisfies IndexerReconcileStatus);

  const epochsPatch = new Map<string, EpochRecord>();
  const reconciledJackpots: JackpotRecord[] = [];
  const completedTargetEpochs = new Set<number>();
  let reconcileRangesRemaining = RECONCILE_FULL_SCAN_MAX_CHUNKS_PER_PASS;
  for (const epNum of targets) {
    try {
    if (reconcileRangesRemaining <= 0) {
      break;
    }
    const recentCandidate =
      currentBlock > RECONCILE_RECENT_LOOKBACK_BLOCKS
        ? currentBlock - RECONCILE_RECENT_LOOKBACK_BLOCKS
        : INDEXER_START_BLOCK;
    const recentFrom = recentCandidate > INDEXER_START_BLOCK ? recentCandidate : INDEXER_START_BLOCK;
    const rangeScan = await scanReconcileEpochRanges({
      epoch: epNum,
      currentBlock,
      recentFromBlock: recentFrom,
      maximumRanges: reconcileRangesRemaining,
      budget,
    });
    reconcileRangesRemaining -= rangeScan.rangesUsed;
    reconcileBlockCursor = getReconcileBlockCursor();
    const logs = rangeScan.logs;
    if (rangeScan.pending) break;
    if (logs.length === 0) {
      completedTargetEpochs.add(epNum);
      continue;
    }

    let isDailyJackpot = false;
    let isWeeklyJackpot = false;
    let nearMissTotalStakeOnChain: bigint | null = null;
    try {
      type EpochState = readonly [bigint, bigint, bigint, bigint, bigint, number, boolean, boolean, boolean, boolean, `0x${string}`, bigint];
      const epochState = await readWithExactIndexerRpcAgreement<EpochState>(
        `read epochs(${epNum},${currentBlock})`,
        (rpcClient) => rpcClient.readContract({
          address: CONTRACT,
          abi: READ_ABI,
          functionName: "epochs",
          args: [BigInt(epNum)],
          blockNumber: currentBlock,
        }) as Promise<EpochState>,
        (value) => value.map((item) => String(item)).join(":"),
        budget,
      );
      nearMissTotalStakeOnChain = typeof epochState[3] === "bigint" ? epochState[3] : null;
      isDailyJackpot = Boolean(epochState[8]);
      isWeeklyJackpot = Boolean(epochState[9]);
    } catch (err) {
      if (isIndexerRpcWorkBudgetError(err)) throw err;
      console.warn(`[indexer][reconcile] Could not read jackpot flags for epoch ${epNum}: ${describeIndexerError(err)}`);
      continue;
    }

    // Keep last resolved log for epoch (safety)
    const log = logs[logs.length - 1];
    try {
      await verifyCanonicalLogBlockHashes(
        [log],
        (blockNumber) => readCanonicalBlockHash(blockNumber, budget),
      );
      const decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics });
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
      };
      const winningTile = parseResolvedEpochWinningTile(
        args.winningTile,
        args.totalPool,
        args.rewardPool,
      );
      if (winningTile === null) continue;

      const epKey = args.epoch.toString();
      const resolvedBlockNum = log.blockNumber ?? 0n;
      let finalIsDailyJackpot = isDailyJackpot || Boolean(args.isSurgeJackpot);
      let finalIsWeeklyJackpot = isWeeklyJackpot || Boolean(args.isGrandJackpot);
      let jackpotBonusWei = 0n;

      if ((finalIsDailyJackpot || finalIsWeeklyJackpot) && resolvedBlockNum > 0n) {
        const epTopic = toHex(args.epoch, { size: 32 });
        const jackpotLogs = filterLogsByTopics(
          await fetchLogsByTopicsAdaptive(
            [jackpotWonSig, epTopic],
            `JackpotWon:${epNum}:reconcile`,
            resolvedBlockNum,
            resolvedBlockNum,
            budget,
          ),
          [jackpotWonSig, epTopic],
        );
        if (jackpotLogs.length > 0) {
          await verifyCanonicalLogBlockHashes(
            jackpotLogs,
            (blockNumber) => readCanonicalBlockHash(blockNumber, budget),
          );
          for (const jLog of jackpotLogs) {
            const jDecoded = decodeEventLog({ abi: EVENTS_ABI, data: jLog.data, topics: jLog.topics });
            if (jDecoded.eventName !== "JackpotWon") continue;
            const jArgs = jDecoded.args as {
              epoch: bigint;
              isGrand: boolean;
              amount: bigint;
              winningTile: number;
            };
            jackpotBonusWei += jArgs.amount;
            if (jArgs.isGrand) finalIsWeeklyJackpot = true;
            else finalIsDailyJackpot = true;
            const jLogIndex = normalizeIndexerLogIndex(jLog.logIndex);
            const jBlockHash = normalizeBlockHash(jLog.blockHash);
            if (jLog.transactionHash && jLogIndex !== null && jBlockHash !== null) {
              reconciledJackpots.push({
                epoch: epKey,
                kind: jArgs.isGrand ? "weekly" : "daily",
                amount: formatUnits(jArgs.amount, 18),
                amountNum: toDisplayNumberWei(jArgs.amount),
                txHash: jLog.transactionHash,
                blockNumber: resolvedBlockNum.toString(),
                logIndex: jLogIndex,
                blockHash: jBlockHash,
                finalizedAtBlock: currentBlock.toString(),
              });
            }
          }
        }
      }

      const existingEpochBonus = rawEpochs[epKey]?.jackpotBonus;
      const jackpotBonus =
        jackpotBonusWei > 0n
          ? formatUnits(jackpotBonusWei, 18)
          : existingEpochBonus && existingEpochBonus !== "0"
            ? existingEpochBonus
            : "0";

      epochsPatch.set(epKey, {
        winningTile,
        totalPool: formatUnits(args.totalPool, 18),
        rewardPool: formatUnits(args.rewardPool, 18),
        fee: formatUnits(args.treasuryFee, 18),
        jackpotBonus,
        nearMissPool: formatUnits(args.nearMissPool, 18),
        ...(nearMissTotalStakeOnChain !== null ? { nearMissTotalStake: formatUnits(nearMissTotalStakeOnChain, 18) } : {}),
        isDailyJackpot: finalIsDailyJackpot,
        isWeeklyJackpot: finalIsWeeklyJackpot,
        resolvedBlock: resolvedBlockNum.toString(),
      });
      completedTargetEpochs.add(epNum);
    } catch (err) {
      if (isIndexerRpcWorkBudgetError(err)) throw err;
      console.warn("[indexer][reconcile] Failed to decode epoch log:", describeIndexerError(err));
    }
    await delay(Math.min(targets.length <= 8 ? 50 : 150, budget.remainingTimeMs()));
    } catch (err) {
      if (!isIndexerRpcWorkBudgetError(err)) throw err;
      console.warn(
        `[indexer][reconcile] RPC budget exhausted at epoch ${epNum}; unwinding the pass.`,
      );
      throw err;
    }
  }

  const nextReconcileEpochCursor = selectReconcileResumeEpochCursor({
    plannedNextCursor: reconcilePlan.nextCursor,
    sequentialTargetEpochs: reconcilePlan.sequentialTargetEpochs,
    completedTargetEpochs,
  });

  if (epochsPatch.size > 0) {
    runIndexerStorageTransaction(
      getActiveIndexerLeaseOwnerToken(),
      () => {
        if (reconciledJackpots.length > 0) {
          writeJackpots(reconciledJackpots);
        }
        writeEpochs(epochsPatch);
        if ((getMetaNumber("currentEpoch") ?? 0) < currentEpochNumber) {
          setMetaNumber("currentEpoch", currentEpochNumber);
        }
        setReconcileEpochCursorInsideLease(nextReconcileEpochCursor);
      },
    );
    console.log(`[indexer][reconcile] Repaired ${epochsPatch.size} epochs`);
    const status: IndexerReconcileStatus = {
      at: Date.now(),
      currentEpoch: currentEpochNumber,
      missingEpochs: targets.length,
      repairedEpochs: epochsPatch.size,
      targetEpochs: targets,
    };
    setIndexerStatus("indexerReconcileStatus", status);
    lastReconcileAtMs = Date.now();
    return epochsPatch.size;
  }
  setReconcileEpochCursor(nextReconcileEpochCursor);
  console.log("[indexer][reconcile] No resolvable missing epochs in this pass");
  const status: IndexerReconcileStatus = {
    at: Date.now(),
    currentEpoch: currentEpochNumber,
    missingEpochs: targets.length,
    repairedEpochs: 0,
    targetEpochs: targets,
  };
  setIndexerStatus("indexerReconcileStatus", status);
  lastReconcileAtMs = Date.now();
  return 0;
}

async function runIndexedMaintenance(
  chainTargetBlock: bigint,
  budget: IndexerRpcWorkBudget,
) {
  assertActiveIndexerLease();
  const indexedBlock = await getLastBlock();
  const maintenanceTarget = indexedBlock < chainTargetBlock ? indexedBlock : chainTargetBlock;
  await runRepairPass(maintenanceTarget, budget);
  await runEpochReconcile(maintenanceTarget, budget);
}

// Main loop
async function runOnce(budget: IndexerRpcWorkBudget) {
  assertActiveIndexerLease();
  let lastBlock = await getLastBlock();
  const headBlock = await readAgreedHeadBlockNumber(budget);
  const currentBlock = getIndexerFinalityTargetBlock(headBlock, INDEXER_FINALITY_BLOCKS);

  let previousCheckpoint: IndexerBlockCheckpoint | null = null;
  if (currentBlock !== null) {
    const recovered = await recoverCanonicalIndexerState(lastBlock, budget);
    lastBlock = recovered.lastBlock;
    previousCheckpoint = recovered.checkpoint;
  }

  const fromBlock = lastBlock + 1n;
  const startedAt = Date.now();
  if (currentBlock === null) {
    const status: IndexerRunStatus = {
      startedAt,
      lastHeartbeatAt: startedAt,
      completedAt: Date.now(),
      fromBlock: fromBlock.toString(),
      toBlock: headBlock.toString(),
      headBlock: headBlock.toString(),
      finalityBlocks: INDEXER_FINALITY_BLOCKS.toString(),
      targetBlock: null,
      totalLogs: 0,
      currentChunk: 0,
      totalChunks: 0,
      lastProcessedBlock: lastBlock.toString(),
    };
    setIndexerStatus("indexerRunStatus", status);
    await updateCurrentEpochMeta(headBlock, budget);
    return 0;
  }

  const catchupChunkBlocks = getIndexerCatchupChunkBlocks();
  const runPlan = createBoundedIndexerRunPlan(
    lastBlock,
    currentBlock,
    catchupChunkBlocks,
    MAX_RUN_HEAD_GAP_BLOCKS,
    MAX_RUN_CHUNKS,
  );
  const runTargetBlock = runPlan.toBlock;
  if (runPlan.chunkCount === 0) {
    if (catchupChunkBlocks !== RUN_CHUNK_BLOCKS) {
      runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
        setMetaJson(INDEXER_CATCHUP_CHUNK_BLOCKS_META_KEY, null);
      });
    }
    const status: IndexerRunStatus = {
      startedAt,
      lastHeartbeatAt: startedAt,
      completedAt: Date.now(),
      fromBlock: fromBlock.toString(),
      toBlock: currentBlock.toString(),
      headBlock: headBlock.toString(),
      finalityBlocks: INDEXER_FINALITY_BLOCKS.toString(),
      targetBlock: currentBlock.toString(),
      totalLogs: 0,
      currentChunk: 0,
      totalChunks: 0,
      lastProcessedBlock: lastBlock.toString(),
    };
    setIndexerStatus("indexerRunStatus", status);
    return 0;
  }

  if (runPlan.capped) {
    console.warn(
      `[indexer] Capping this run at ${runTargetBlock}; finalized target ${currentBlock} remains ahead.`,
    );
  }
  console.log(
    `[indexer] Scanning blocks ${fromBlock} -> ${runTargetBlock} (${runTargetBlock - fromBlock + 1n} blocks, head ${headBlock}, finality ${INDEXER_FINALITY_BLOCKS})`,
  );

  let totalLogs = 0;
  const chunkCount = runPlan.chunkCount;
  let committedChunksThisPass = 0;

  let chunkIndex = 0;
  setIndexerStatus("indexerRunStatus", {
    startedAt,
    lastHeartbeatAt: startedAt,
    fromBlock: fromBlock.toString(),
    toBlock: runTargetBlock.toString(),
    headBlock: headBlock.toString(),
    finalityBlocks: INDEXER_FINALITY_BLOCKS.toString(),
    targetBlock: currentBlock.toString(),
    totalLogs: 0,
    currentChunk: 0,
    totalChunks: chunkCount,
    lastProcessedBlock: lastBlock.toString(),
  } satisfies IndexerRunStatus);
  for (let start = fromBlock; start <= runTargetBlock; start += catchupChunkBlocks) {
    const end = start + catchupChunkBlocks - 1n > runTargetBlock
      ? runTargetBlock
      : start + catchupChunkBlocks - 1n;
    chunkIndex += 1;

    console.log(`[indexer] Chunk ${chunkIndex}/${chunkCount}: ${start} -> ${end}`);
    let canonicalChunk: Awaited<ReturnType<typeof fetchCanonicalChunk>>;
    try {
      canonicalChunk = await fetchCanonicalChunk(start, end, previousCheckpoint, budget);
    } catch (error) {
      if (isIndexerRpcResponseLimitError(error)) {
        const recovery = planIndexerResponseLimitRecovery(end - start + 1n);
        if (recovery.kind === "retry") {
          runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
            setMetaJson(
              INDEXER_CATCHUP_CHUNK_BLOCKS_META_KEY,
              recovery.nextChunkBlocks.toString(),
            );
          });
          console.warn(
            `[indexer] Persisted a reduced catch-up chunk span of ${recovery.nextChunkBlocks} blocks ` +
              "after an RPC response limit.",
          );
        } else {
          const blockedAt = Date.now();
          const blockedStatus: IndexerRunStatus = {
            startedAt,
            completedAt: blockedAt,
            lastHeartbeatAt: blockedAt,
            fromBlock: fromBlock.toString(),
            toBlock: runTargetBlock.toString(),
            headBlock: headBlock.toString(),
            finalityBlocks: INDEXER_FINALITY_BLOCKS.toString(),
            targetBlock: currentBlock.toString(),
            totalLogs,
            currentChunk: chunkIndex,
            totalChunks: chunkCount,
            lastProcessedBlock: (start - 1n).toString(),
            blockedAt,
            blockedReason: "rpc_response_limit_single_block",
            blockedBlock: start.toString(),
            operatorAction: "Inspect independent RPC response limits and one-block log density, then restart the indexer manually.",
          };
          runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
            setMetaJson(INDEXER_CATCHUP_CHUNK_BLOCKS_META_KEY, "1");
            setMetaJson("indexerRunStatus", blockedStatus);
          });
          throw new IndexerOperatorBlockedError(
            `one-block RPC response limit at block ${start}; operator intervention is required`,
          );
        }
      }
      if (
        isIndexerRpcWorkBudgetError(error) &&
        committedChunksThisPass === 0 &&
        end > start
      ) {
        const reducedChunkBlocks = reduceIndexerCatchupChunkBlocks(end - start + 1n);
        runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
          setMetaJson(
            INDEXER_CATCHUP_CHUNK_BLOCKS_META_KEY,
            reducedChunkBlocks.toString(),
          );
        });
        console.warn(
          `[indexer] Persisted a reduced catch-up chunk span of ${reducedChunkBlocks} blocks ` +
            "after pre-commit RPC budget exhaustion.",
        );
      }
      throw error;
    }
    const logs = canonicalChunk.logs;
    totalLogs += logs.length;
    console.log(`[indexer] Chunk ${chunkIndex}/${chunkCount} fetched ${logs.length} logs`);

    const parsed = processLogs(logs, currentBlock);
    if (logs.length > 0) {
      console.log(`[indexer] Chunk ${chunkIndex}/${chunkCount} parsed: ${parsed.bets.length} bets, ${parsed.epochs.size} epochs, ${parsed.jackpots.length} jackpots, ${parsed.rewardClaims.length} claims`);
    }

    await populateEpochNearMissTotalStake(parsed.epochs, currentBlock, budget);
    const miningHourEpochsMatched = await collectMiningHourEpochsMatched(parsed.epochs, budget);

    commitIndexerChunk({
      leaseOwnerToken: getActiveIndexerLeaseOwnerToken(),
      expectedPreviousBlock: start - 1n,
      expectedPreviousBlockHash: previousCheckpoint?.blockHash ?? null,
      blockNumber: end,
      blockHash: canonicalChunk.blockHash,
    }, () => {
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
      appendMiningHourEpochsInTransaction(miningHourEpochsMatched);
      if (end === currentBlock) {
        setMetaJson(INDEXER_CATCHUP_CHUNK_BLOCKS_META_KEY, null);
      }
    });
    committedChunksThisPass += 1;
    previousCheckpoint = {
      blockNumber: end.toString(),
      blockHash: canonicalChunk.blockHash,
    };
    console.log(`[indexer] Chunk ${chunkIndex}/${chunkCount} committed to local SQLite`);
    await updateCurrentEpochMeta(end, budget);
    setIndexerStatus("indexerRunStatus", {
      startedAt,
      lastHeartbeatAt: Date.now(),
      fromBlock: fromBlock.toString(),
      toBlock: runTargetBlock.toString(),
      headBlock: headBlock.toString(),
      finalityBlocks: INDEXER_FINALITY_BLOCKS.toString(),
      targetBlock: currentBlock.toString(),
      totalLogs,
      currentChunk: chunkIndex,
      totalChunks: chunkCount,
      lastProcessedBlock: end.toString(),
    } satisfies IndexerRunStatus);
  }

  console.log(`[indexer] Finished runOnce with ${totalLogs} logs`);
  await updateCurrentEpochMeta(runTargetBlock, budget);
  const status: IndexerRunStatus = {
    startedAt,
    lastHeartbeatAt: Date.now(),
    completedAt: Date.now(),
    fromBlock: fromBlock.toString(),
    toBlock: runTargetBlock.toString(),
    headBlock: headBlock.toString(),
    finalityBlocks: INDEXER_FINALITY_BLOCKS.toString(),
    targetBlock: currentBlock.toString(),
    totalLogs,
    currentChunk: chunkCount,
    totalChunks: chunkCount,
    lastProcessedBlock: runTargetBlock.toString(),
  };
  setIndexerStatus("indexerRunStatus", status);
  return totalLogs;
}

async function runIndexerPass() {
  const budget = createIndexerRpcWorkBudget({
    maxRpcCalls: INDEXER_RUN_MAX_RPC_CALLS,
    maxLogs: INDEXER_RUN_MAX_LOGS,
    maxLogsPerResponse: INDEXER_RPC_MAX_LOGS_PER_RESPONSE,
    maxSplitNodes: INDEXER_RUN_MAX_SPLIT_NODES,
    maxElapsedMs: INDEXER_RUN_MAX_ELAPSED_MS,
  });
  await runOnce(budget);
  const head = await readAgreedHeadBlockNumber(budget);
  const target = getIndexerFinalityTargetBlock(head, INDEXER_FINALITY_BLOCKS);
  if (target === null) {
    await updateCurrentEpochMeta(head, budget);
  } else {
    await runIndexedMaintenance(target, budget);
  }
}

async function main() {
  const isWatch = process.argv.includes("--watch");
  const leaseOwnerToken = randomUUID();
  if (!acquireIndexerLease(leaseOwnerToken, INDEXER_LEASE_TTL_MS)) {
    throw new Error("indexer lease is already held for this storage scope");
  }

  activeIndexerLeaseOwnerToken = leaseOwnerToken;
  let leaseLost = false;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let watchTimer: ReturnType<typeof setInterval> | null = null;

  const markLeaseLost = () => {
    if (leaseLost) return;
    leaseLost = true;
    if (heartbeatTimer !== null) clearInterval(heartbeatTimer);
    if (watchTimer !== null) clearInterval(watchTimer);
    console.error("[indexer] SQLite indexer lease lost; stopping without further indexed writes.");
    process.exitCode = 1;
    if (isWatch) {
      setImmediate(() => process.exit(1));
    }
  };

  assertActiveIndexerLease = () => {
    if (leaseLost) {
      throw new IndexerLeaseError("indexer lease is unavailable or lost");
    }
    let held = false;
    try {
      held = heartbeatIndexerLease(leaseOwnerToken, INDEXER_LEASE_TTL_MS);
    } catch {
      markLeaseLost();
      throw new IndexerLeaseError("indexer lease heartbeat failed");
    }
    if (!held) {
      markLeaseLost();
      throw new IndexerLeaseError("indexer lease is unavailable or lost");
    }
  };

  const stopAndReleaseLease = (strict: boolean) => {
    if (heartbeatTimer !== null) clearInterval(heartbeatTimer);
    if (watchTimer !== null) clearInterval(watchTimer);
    heartbeatTimer = null;
    watchTimer = null;
    let released = false;
    try {
      released = releaseIndexerLease(leaseOwnerToken);
    } catch {
      if (strict) throw new Error("indexer lease release failed");
    } finally {
      activeIndexerLeaseOwnerToken = null;
      assertActiveIndexerLease = () => {
        throw new IndexerLeaseError("indexer lease is not initialized");
      };
    }
    if (strict && !released) {
      throw new Error("indexer lease was lost before release");
    }
  };

  heartbeatTimer = setInterval(() => {
    try {
      assertActiveIndexerLease();
    } catch {
      // The assertion marks the lease lost and stops both timers.
    }
  }, INDEXER_LEASE_HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref();

  installDbProcessShutdownHandlers();
  const unregisterShutdownHook = registerDbShutdownHook(() => {
    stopAndReleaseLease(false);
  });

  try {
    assertActiveIndexerLease();
    console.log(`[indexer] SQLite path: ${process.env.LORE_DB_PATH ?? "data/lore.sqlite"}`);
    console.log(`[indexer] Contract: ${CONTRACT}`);
    console.log(`[indexer] Deploy block: ${DEPLOY_BLOCK}`);
    console.log(`[indexer] Start block: ${INDEXER_START_BLOCK}`);
    console.log(`[indexer] Finality blocks: ${INDEXER_FINALITY_BLOCKS}`);
    console.log(`[indexer] Mode: ${isWatch ? "watch (continuous)" : "one-shot"}`);

    await runIndexerPass();

    if (!isWatch) {
      unregisterShutdownHook();
      stopAndReleaseLease(true);
      return;
    }

    console.log(`[indexer] Watching for new blocks every ${POLL_INTERVAL_MS / 1000}s...`);
    let running = false;
    let consecutiveFailures = 0;
    watchTimer = setInterval(async () => {
      if (running || leaseLost) return;
      running = true;
      try {
        assertActiveIndexerLease();
        await runIndexerPass();
        consecutiveFailures = 0;
      } catch (err) {
        if (leaseLost) {
          process.exitCode = 1;
          return;
        }
        if (isIndexerOperatorBlockedError(err)) {
          console.error(
            "[indexer] Operator intervention is required; stopping without automatic restart:",
            describeIndexerError(err),
          );
          stopAndReleaseLease(false);
          process.exit(INDEXER_OPERATOR_BLOCKED_EXIT_CODE);
        }
        if (isIndexerRpcWorkBudgetError(err)) {
          console.error(
            "[indexer] RPC work budget exhausted; releasing the lease for supervisor recovery:",
            describeIndexerError(err),
          );
          stopAndReleaseLease(false);
          process.exit(1);
        }
        const failure = recordIndexerWatchFailure(consecutiveFailures, WATCH_FAILURE_LIMIT);
        consecutiveFailures = failure.failures;
        console.error(
          `[indexer] Error in watch loop (${consecutiveFailures}/${WATCH_FAILURE_LIMIT}):`,
          describeIndexerError(err),
        );
        if (failure.shouldRestart) {
          console.error("[indexer] Persistent watch failure threshold reached; exiting for supervisor restart.");
          stopAndReleaseLease(false);
          process.exit(1);
        }
      } finally {
        running = false;
      }
    }, POLL_INTERVAL_MS);
  } catch (error) {
    stopAndReleaseLease(false);
    throw error;
  }
}

export {
  processLogs as processIndexerLogs,
  populateEpochNearMissTotalStake,
  writeParsedIndexerLogs,
};

const isIndexerDirectEntrypoint = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return resolve(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isIndexerDirectEntrypoint && process.env.INDEXER_NO_AUTORUN !== "1") {
  main()
    .then(() => {
      if (!process.argv.includes("--watch")) {
        process.exit(0);
      }
    })
    .catch((err) => {
      console.error("[indexer] Fatal:", describeIndexerError(err));
      process.exit(
        isIndexerOperatorBlockedError(err) ? INDEXER_OPERATOR_BLOCKED_EXIT_CODE : 1,
      );
    });
}

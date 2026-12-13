/**
 * Blockchain event indexer.
 * Scans contract events and writes structured local storage / SQLite data
 * so the frontend can serve indexed API responses without scanning blocks.
 *
 * Run: npx tsx scripts/indexer.ts          (one-shot, catches up)
 * Or with --watch flag for continuous mode (polls every 15s).
 */
import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  http,
  encodeEventTopics,
} from "viem";
import {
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
import {
  getIndexerFinalityTargetBlock,
  parseIndexerFinalityBlockTag,
} from "../app/lib/indexerFinality";
import { parseIndexerWatchFailureLimit, recordIndexerWatchFailure } from "../app/lib/indexerWatchPolicy";
import {
  closeDatabaseGracefully,
  db,
  installDbProcessShutdownHandlers,
  registerDbShutdownHook,
} from "../server/db";
import {
  acquireIndexerLease,
  commitIndexerChunk,
  getMetaBigInt,
  heartbeatIndexerLease,
  patchJsonPath,
  putJsonPath,
  readJsonPath,
  releaseIndexerLease,
  runIndexerStorageTransaction,
  setMetaJson,
  syncBotChatAnnouncements,
  type IndexerBlockCheckpoint,
} from "../server/storage";
import {
  createBoundedIndexerRpcFetch,
  createBoundedIndexerRunPlan,
  createIndexerRpcWorkBudget,
  describeIndexerError,
  isIndexerRpcResponseLimitError,
  isIndexerRpcWorkBudgetError,
  INDEXER_OPERATOR_BLOCKED_EXIT_CODE,
  parsePlausibleCurrentEpoch,
  planIndexerResponseLimitRecovery,
  reduceIndexerCatchupChunkBlocks,
  requireIndependentRpcUrls,
  type IndexerRpcWorkBudget,
} from "./indexerSafety";

import {
  createIndexerRpc,
  IndexerLeaseError,
  IndexerOperatorBlockedError,
  isIndexerOperatorBlockedError,
  type IndexerRunStatus,
} from "./indexer/indexerRpc";
import { createIndexerLogProcessor } from "./indexer/indexerLogProcessor";
import { createIndexerMaintenance } from "./indexer/indexerMaintenance";
import { getIndexerCheckpointHashByBlock } from "../server/storage";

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
const RPC_CALL_TIMEOUT_MS = parseOptionalPositiveIntegerEnv(process.env.INDEXER_RPC_TIMEOUT_MS, 45_000);
const MIN_ADAPTIVE_LOG_RANGE_BLOCKS = parseOptionalNonNegativeBigIntEnv(process.env.INDEXER_MIN_ADAPTIVE_LOG_RANGE_BLOCKS, 1n);
const INDEXER_FINALITY_BLOCKS = parseRequiredRuntimeFinalityBlocks(
  process.env.INDEXER_FINALITY_BLOCKS,
);
const INDEXER_FINALITY_BLOCK_TAG = parseIndexerFinalityBlockTag(
  process.env.INDEXER_FINALITY_BLOCK_TAG,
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
const PROTOCOL_GOVERNANCE_EVENT_NAMES = [
  "EpochResolveCommitted",
  "SeasonMerkleRootPublished",
  "SeasonBudgetRecycled",
  "EpochBlocksQueued",
  "EpochBlocksUpdated",
  "EpochDurationQueued",
  "EpochDurationUpdated",
  "TreasuryRecipientQueued",
  "TreasuryRecipientUpdated",
  "OwnershipTransferStarted",
  "OwnershipTransferred",
] as const;
const protocolGovernanceSigs = new Set<string>(
  PROTOCOL_GOVERNANCE_EVENT_NAMES.map(
    (eventName) => encodeEventTopics({ abi: EVENTS_ABI, eventName })[0],
  ),
);


const indexerRpc = createIndexerRpc({
  contractAddress: CONTRACT,
  independentRpcClients,
  rpcCallTimeoutMs: RPC_CALL_TIMEOUT_MS,
  retryCount: RETRY_COUNT,
  retryDelayMs: RETRY_DELAY_MS,
  minAdaptiveLogRangeBlocks: MIN_ADAPTIVE_LOG_RANGE_BLOCKS,
  chunkBlocks: CHUNK_BLOCKS,
  interChunkDelayMs: 400,
  storageGet,
  getIndexerCheckpointHashByBlock,
  assertActiveIndexerLease: () => assertActiveIndexerLease(),
});

const {
  readWithExactIndexerRpcAgreement,
  readAgreedFinalityTargetBlock,
  readCanonicalBlockTimestampMs,
  readCanonicalBlockHash,
  fetchCanonicalChunk,
} = indexerRpc;

const indexerLogProcessor = createIndexerLogProcessor({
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
  storageGet,
  storagePut,
  storagePatch,
  readWithExactIndexerRpcAgreement,
  readCanonicalBlockTimestampMs,
  readCanonicalBlockHash,
});

const {
  processLogs,
  populateEpochNearMissTotalStake,
  writeParsedIndexerLogs,
  collectMiningHourEpochsMatched,
  appendMiningHourEpochsInTransaction,
} = indexerLogProcessor;

const indexerMaintenance = createIndexerMaintenance({
  contractAddress: CONTRACT,
  indexerStartBlock: INDEXER_START_BLOCK,
  runChunkBlocks: RUN_CHUNK_BLOCKS,
  repairChunkBlocks: REPAIR_CHUNK_BLOCKS,
  reconcileScanChunkBlocks: RECONCILE_SCAN_CHUNK_BLOCKS,
  reconcileRecentLookbackBlocks: RECONCILE_RECENT_LOOKBACK_BLOCKS,
  reconcileRecentEpochWindow: RECONCILE_RECENT_EPOCH_WINDOW,
  reconcileFullScanMaxChunksPerPass: RECONCILE_FULL_SCAN_MAX_CHUNKS_PER_PASS,
  reconcileIntervalMs: RECONCILE_INTERVAL_MS,
  reconcileMaxEpochsPerPass: RECONCILE_MAX_EPOCHS_PER_PASS,
  catchupChunkBlocksMetaKey: INDEXER_CATCHUP_CHUNK_BLOCKS_META_KEY,
  repairChunkBlocksMetaKey: INDEXER_REPAIR_CHUNK_BLOCKS_META_KEY,
  reconcileChunkBlocksMetaKey: INDEXER_RECONCILE_CHUNK_BLOCKS_META_KEY,
  reconcileBlockCursorMetaKey: RECONCILE_BLOCK_CURSOR_META_KEY,
  resolvedSig,
  jackpotWonSig,
  assertActiveIndexerLease: () => assertActiveIndexerLease(),
  getActiveIndexerLeaseOwnerToken,
  parseChainCurrentEpochNumber,
  storageGet,
  storagePut,
  setIndexerStatus,
  getLastReconcileAtMs: () => lastReconcileAtMs,
  setLastReconcileAtMs: (value) => { lastReconcileAtMs = value; },
  rpc: indexerRpc,
  logProcessor: indexerLogProcessor,
});

const {
  recoverCanonicalIndexerState,
  updateCurrentEpochMeta,
  getLastBlock,
  getIndexerCatchupChunkBlocks,
  runIndexedMaintenance,
} = indexerMaintenance;

const IDLE_CANONICAL_VERIFY_INTERVAL_MS = 60_000;
const IDLE_STATUS_HEARTBEAT_INTERVAL_MS = 60_000;
let lastVerifiedIdleCheckpoint: IndexerBlockCheckpoint | null = null;
let lastVerifiedIdleAtMs = 0;
let lastIdleRunStatusSignature = "";
let lastIdleRunStatusWrittenAtMs = 0;

function writeIdleRunStatusIfNeeded(status: IndexerRunStatus) {
  const now = Date.now();
  const signature = `${status.lastProcessedBlock}:${status.targetBlock ?? "null"}:${status.totalLogs}`;
  if (
    signature === lastIdleRunStatusSignature &&
    now - lastIdleRunStatusWrittenAtMs < IDLE_STATUS_HEARTBEAT_INTERVAL_MS
  ) {
    return;
  }
  setIndexerStatus("indexerRunStatus", status);
  lastIdleRunStatusSignature = signature;
  lastIdleRunStatusWrittenAtMs = now;
}

// Main loop
async function runOnce(budget: IndexerRpcWorkBudget): Promise<{ totalLogs: number; headBlock: bigint }> {
  assertActiveIndexerLease();
  let lastBlock = await getLastBlock();
  const { headBlock, targetBlock: currentBlock } = await readAgreedFinalityTargetBlock({
    blockTag: INDEXER_FINALITY_BLOCK_TAG,
    finalityBlocks: INDEXER_FINALITY_BLOCKS,
    budget,
  });

  let previousCheckpoint: IndexerBlockCheckpoint | null = null;
  if (currentBlock !== null) {
    const nowMs = Date.now();
    const canReuseIdleVerification =
      currentBlock <= lastBlock &&
      lastVerifiedIdleCheckpoint !== null &&
      BigInt(lastVerifiedIdleCheckpoint.blockNumber) === lastBlock &&
      nowMs - lastVerifiedIdleAtMs < IDLE_CANONICAL_VERIFY_INTERVAL_MS;
    if (canReuseIdleVerification) {
      previousCheckpoint = lastVerifiedIdleCheckpoint;
    } else {
      const recovered = await recoverCanonicalIndexerState(lastBlock, budget);
      lastBlock = recovered.lastBlock;
      previousCheckpoint = recovered.checkpoint;
      if (recovered.checkpoint !== null && BigInt(recovered.checkpoint.blockNumber) === lastBlock) {
        lastVerifiedIdleCheckpoint = recovered.checkpoint;
        lastVerifiedIdleAtMs = Date.now();
      } else {
        lastVerifiedIdleCheckpoint = null;
        lastVerifiedIdleAtMs = 0;
      }
    }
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
    writeIdleRunStatusIfNeeded(status);
    await updateCurrentEpochMeta(headBlock, budget);
    return { totalLogs: 0, headBlock };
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
    writeIdleRunStatusIfNeeded(status);
    return { totalLogs: 0, headBlock };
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
      // Persists all parsed log categories (bets, epochs, jackpots, claims,
      // fee flushes, batch claims, resolver rewards, writeDustSettlements,
      // vault events, standing orders, reinvests, season claims, governance).
      writeParsedIndexerLogs(parsed);
      appendMiningHourEpochsInTransaction(miningHourEpochsMatched);
      const currentRepairCursor = getMetaBigInt("repairCursorBlock");
      if (
        (currentRepairCursor === null && start <= INDEXER_START_BLOCK) ||
        (currentRepairCursor !== null && currentRepairCursor >= start && currentRepairCursor <= end)
      ) {
        storagePut("gamedata/_meta/repairCursorBlock", (end + 1n).toString());
      }
      if (end === currentBlock) {
        setMetaJson(INDEXER_CATCHUP_CHUNK_BLOCKS_META_KEY, null);
      }
    });
    committedChunksThisPass += 1;
    if (parsed.epochs.size > 0) {
      syncBotChatAnnouncements();
    }
    previousCheckpoint = {
      blockNumber: end.toString(),
      blockHash: canonicalChunk.blockHash,
    };
    lastVerifiedIdleCheckpoint = previousCheckpoint;
    lastVerifiedIdleAtMs = Date.now();
    console.log(`[indexer] Chunk ${chunkIndex}/${chunkCount} committed to local SQLite`);
    if (chunkIndex < chunkCount) {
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
  lastIdleRunStatusSignature = `${status.lastProcessedBlock}:${status.targetBlock ?? "null"}:${status.totalLogs}`;
  lastIdleRunStatusWrittenAtMs = Date.now();
  return { totalLogs, headBlock };
}

async function runIndexerPass() {
  const budget = createIndexerRpcWorkBudget({
    maxRpcCalls: INDEXER_RUN_MAX_RPC_CALLS,
    maxLogs: INDEXER_RUN_MAX_LOGS,
    maxLogsPerResponse: INDEXER_RPC_MAX_LOGS_PER_RESPONSE,
    maxSplitNodes: INDEXER_RUN_MAX_SPLIT_NODES,
    maxElapsedMs: INDEXER_RUN_MAX_ELAPSED_MS,
  });
  const passResult = await runOnce(budget);
  const head = passResult.headBlock ?? (
    await readAgreedFinalityTargetBlock({
      blockTag: INDEXER_FINALITY_BLOCK_TAG,
      finalityBlocks: INDEXER_FINALITY_BLOCKS,
      budget,
    })
  ).headBlock;
  const target = getIndexerFinalityTargetBlock(head, INDEXER_FINALITY_BLOCKS);
  if (target === null) {
    await updateCurrentEpochMeta(head, budget);
  } else {
    await runIndexedMaintenance(target, budget);
  }
}

function buildPidScopedIndexerLeaseOwnerToken() {
  const hostTag = createHash("sha256")
    .update(hostname())
    .digest("hex")
    .slice(0, 12);
  return `pid-${process.pid}-${hostTag}-${randomUUID()}`;
}

export async function runIndexerService(options?: {
  watch?: boolean;
  signal?: AbortSignal;
}) {
  const isWatch = options?.watch ?? process.argv.includes("--watch");
  const signal = options?.signal;
  const leaseOwnerToken = buildPidScopedIndexerLeaseOwnerToken();
  if (!acquireIndexerLease(leaseOwnerToken, INDEXER_LEASE_TTL_MS)) {
    throw new Error("indexer lease is already held for this storage scope");
  }

  activeIndexerLeaseOwnerToken = leaseOwnerToken;
  let leaseLost = false;
  let shuttingDown = false;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let watchTimer: ReturnType<typeof setInterval> | null = null;
  let resolveWatchDone: (() => void) | null = null;
  let rejectWatchDone: ((err: unknown) => void) | null = null;

  const markLeaseLost = () => {
    if (leaseLost) return;
    leaseLost = true;
    if (heartbeatTimer !== null) clearInterval(heartbeatTimer);
    if (watchTimer !== null) clearInterval(watchTimer);
    console.error("[indexer] SQLite indexer lease lost; stopping without further indexed writes.");
    process.exitCode = 1;
    if (signal) {
      rejectWatchDone?.(new IndexerLeaseError("indexer lease is unavailable or lost"));
      return;
    }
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
    shuttingDown = true;
    stopAndReleaseLease(false);
  });

  const handleGracefulStop = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    unregisterShutdownHook();
    stopAndReleaseLease(false);
    if (signal) {
      resolveWatchDone?.();
      return;
    }
    closeDatabaseGracefully();
    process.exit(0);
  };

  const onIpcMessage = (msg: unknown) => {
    if (msg && typeof msg === "object" && (msg as { type?: unknown }).type === "shutdown") {
      handleGracefulStop();
    }
  };
  if (!signal && typeof process.send === "function") {
    process.on("message", onIpcMessage);
  }
  signal?.addEventListener("abort", handleGracefulStop, { once: true });

  try {
    assertActiveIndexerLease();
    console.log(`[indexer] SQLite path: ${process.env.LORE_DB_PATH ?? "data/lore.sqlite"}`);
    console.log(`[indexer] Contract: ${CONTRACT}`);
    console.log(`[indexer] Deploy block: ${DEPLOY_BLOCK}`);
    console.log(`[indexer] Start block: ${INDEXER_START_BLOCK}`);
    console.log(`[indexer] Finality blocks: ${INDEXER_FINALITY_BLOCKS}`);
    console.log(`[indexer] Mode: ${isWatch ? "watch (continuous)" : "one-shot"}`);

    await runIndexerPass();

    if (!isWatch || signal?.aborted || shuttingDown) {
      unregisterShutdownHook();
      stopAndReleaseLease(true);
      return;
    }

    console.log(`[indexer] Watching for new blocks every ${POLL_INTERVAL_MS / 1000}s...`);
    let running = false;
    let consecutiveFailures = 0;
    let watchPasses = 0;
    const watchDonePromise = signal
      ? new Promise<void>((resolveDone, rejectDone) => {
          resolveWatchDone = resolveDone;
          rejectWatchDone = rejectDone;
        })
      : null;

    watchTimer = setInterval(async () => {
      if (running || leaseLost || shuttingDown || signal?.aborted) return;
      running = true;
      try {
        assertActiveIndexerLease();
        await runIndexerPass();
        consecutiveFailures = 0;
        watchPasses += 1;
        if (watchPasses % 120 === 0) {
          try {
            db.exec("PRAGMA optimize;");
          } catch {
            // best-effort periodic SQLite planner refresh
          }
        }
      } catch (err) {
        if (leaseLost || shuttingDown || signal?.aborted) {
          process.exitCode = shuttingDown || signal?.aborted ? 0 : 1;
          return;
        }
        if (isIndexerOperatorBlockedError(err)) {
          console.error(
            "[indexer] Operator intervention is required; stopping without automatic restart:",
            describeIndexerError(err),
          );
          stopAndReleaseLease(false);
          if (signal) {
            rejectWatchDone?.(err);
            return;
          }
          process.exit(INDEXER_OPERATOR_BLOCKED_EXIT_CODE);
        }
        if (isIndexerRpcWorkBudgetError(err)) {
          console.error(
            "[indexer] RPC work budget exhausted; releasing the lease for supervisor recovery:",
            describeIndexerError(err),
          );
          stopAndReleaseLease(false);
          if (signal) {
            rejectWatchDone?.(err);
            return;
          }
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
          if (signal) {
            rejectWatchDone?.(err);
            return;
          }
          process.exit(1);
        }
      } finally {
        running = false;
      }
    }, POLL_INTERVAL_MS);

    if (watchDonePromise) {
      await watchDonePromise;
    }
  } catch (error) {
    unregisterShutdownHook();
    stopAndReleaseLease(false);
    throw error;
  } finally {
    signal?.removeEventListener("abort", handleGracefulStop);
    if (!signal && typeof process.send === "function") {
      process.off("message", onIpcMessage);
    }
  }
}

async function main() {
  return runIndexerService();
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
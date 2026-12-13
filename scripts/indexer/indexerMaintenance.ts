import { decodeEventLog, formatUnits, toHex, type Log } from "viem";
import {
  GAME_ABI as READ_ABI,
  GAME_EVENTS_ABI as EVENTS_ABI,
} from "../../config/generated/lineaOreV11Abi";
import {
  findLatestCanonicalCheckpoint,
  normalizeBlockHash,
  verifyCanonicalLogBlockHashes,
} from "../indexerForkRecovery";
import {
  advanceIndexerMaintenanceRangeCursor,
  createIndexerMaintenanceRangeAttempt,
  createReconcileEpochPlan,
  describeIndexerError,
  isIndexerRpcResponseLimitError,
  isIndexerRpcWorkBudgetError,
  parseIndexerCatchupChunkBlocks,
  planIndexerMaintenanceResponseLimitRecovery,
  selectReconcileResumeEpochCursor,
  type IndexerRpcWorkBudget,
} from "../indexerSafety";
import { parseIndexedEpochKey, toDisplayNumberWei } from "../indexerNormalization.mjs";
import { db } from "../../server/db";
import {
  getEpochMapByIds,
  getIndexerBlockCheckpoints,
  getMetaJsonStrict,
  getMetaNumber,
  getStoredEpochIdsUpTo,
  normalizeIndexerLogIndex,
  rollbackIndexerToBlock,
  runIndexerStorageTransaction,
  setMetaJson,
  setMetaNumber,
} from "../../server/storage";
import {
  createIndexerRpc,
  IndexerLeaseError,
  IndexerOperatorBlockedError,
  type IndexerRunStatus,
} from "./indexerRpc";
import type {
  EpochRecord,
  JackpotRecord,
  createIndexerLogProcessor,
} from "./indexerLogProcessor";

export type IndexerMaintenanceSurface = "repair" | "reconcile";
export type IndexerRepairStatus = {
  at: number;
  fromBlock: string;
  toBlock: string;
  repairedLogs: number;
};
export type IndexerReconcileStatus = {
  at: number;
  currentEpoch: number;
  missingEpochs: number;
  repairedEpochs: number;
  targetEpochs: number[];
};

export interface IndexerMaintenanceContext {
  contractAddress: `0x${string}`;
  indexerStartBlock: bigint;
  runChunkBlocks: bigint;
  repairChunkBlocks: bigint;
  reconcileScanChunkBlocks: bigint;
  reconcileRecentLookbackBlocks: bigint;
  reconcileRecentEpochWindow: number;
  reconcileFullScanMaxChunksPerPass: number;
  reconcileIntervalMs: number;
  reconcileMaxEpochsPerPass: number;
  catchupChunkBlocksMetaKey: string;
  repairChunkBlocksMetaKey: string;
  reconcileChunkBlocksMetaKey: string;
  reconcileBlockCursorMetaKey: string;
  resolvedSig: `0x${string}`;
  jackpotWonSig: `0x${string}`;
  assertActiveIndexerLease: () => void;
  getActiveIndexerLeaseOwnerToken: () => string;
  parseChainCurrentEpochNumber: (value: bigint, observedBlock: bigint) => number | null;
  storageGet: <T = unknown>(path: string) => T | null;
  storagePut: (path: string, data: unknown) => void;
  setIndexerStatus: (key: string, value: unknown) => void;
  getLastReconcileAtMs: () => number;
  setLastReconcileAtMs: (value: number) => void;
  rpc: ReturnType<typeof createIndexerRpc>;
  logProcessor: ReturnType<typeof createIndexerLogProcessor>;
}

export function createIndexerMaintenance(ctx: IndexerMaintenanceContext) {
  const {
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
    assertActiveIndexerLease,
    getActiveIndexerLeaseOwnerToken,
    parseChainCurrentEpochNumber,
    storageGet,
    storagePut,
    setIndexerStatus,
    getLastReconcileAtMs,
    setLastReconcileAtMs,
    rpc,
    logProcessor,
  } = ctx;
  const {
    delay,
    fetchCanonicalChunk,
    fetchLogsByTopicsAdaptive,
    filterLogsByTopics,
    getCurrentEpochFromChain,
    readCanonicalBlockHash,
    readStableCanonicalBlockHash,
    readWithExactIndexerRpcAgreement,
  } = rpc;
  const {
    appendMiningHourEpochsInTransaction,
    collectMiningHourEpochsMatched,
    parseResolvedEpochWinningTile,
    populateEpochNearMissTotalStake,
    processLogs,
    writeEpochs,
    writeJackpots,
    writeParsedIndexerLogs,
  } = logProcessor;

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
    ? (INDEXER_START_BLOCK > 0n ? INDEXER_START_BLOCK - 1n : 0n)
    : BigInt(usableCommonCheckpoint.blockNumber);
  rollbackIndexerToBlock(
    rollbackBlock,
    usableCommonCheckpoint?.blockHash ?? null,
    getActiveIndexerLeaseOwnerToken(),
  );
  console.warn(
    usableCommonCheckpoint === null
      ? `[indexer] No canonical block checkpoint found; replaying from ${rollbackBlock + 1n}.`
      : `[indexer] Canonical fork detected; rolled back to checkpoint ${rollbackBlock}.`,
  );
  return { lastBlock: rollbackBlock, checkpoint: usableCommonCheckpoint };
}

const EPOCH_META_COOLDOWN_MS = 60_000;
const IDLE_REPAIR_STATUS_COOLDOWN_MS = 60_000;
let lastEpochMetaUpdatedBlock: bigint | null = null;
let lastEpochMetaUpdatedAtMs = 0;
let lastIdleRepairStatusSignature = "";
let lastIdleRepairStatusWrittenAtMs = 0;

async function updateCurrentEpochMeta(
  blockNumber: bigint,
  budget: IndexerRpcWorkBudget,
) {
  const nowMs = Date.now();
  if (
    lastEpochMetaUpdatedBlock !== null &&
    lastEpochMetaUpdatedBlock >= blockNumber &&
    nowMs - lastEpochMetaUpdatedAtMs < EPOCH_META_COOLDOWN_MS
  ) {
    return;
  }
  try {
    const currentEpoch = await getCurrentEpochFromChain(blockNumber, budget);
    const currentEpochNumber = parseChainCurrentEpochNumber(currentEpoch, blockNumber);
    if (currentEpochNumber === null) {
      console.warn("[indexer] Ignoring implausible currentEpoch value from contract.");
      return;
    }
    assertActiveIndexerLease();
    const existingEpoch = storageGet<number>("gamedata/_meta/currentEpoch");
    if (existingEpoch !== currentEpochNumber) {
      runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
        storagePut("gamedata/_meta/currentEpoch", currentEpochNumber);
      });
    }
    lastEpochMetaUpdatedBlock = blockNumber;
    lastEpochMetaUpdatedAtMs = Date.now();
  } catch (err) {
    if (err instanceof IndexerLeaseError) throw err;
    if (isIndexerRpcWorkBudgetError(err)) throw err;
    console.warn("[indexer] Could not read currentEpoch from contract:", describeIndexerError(err));
  }
}

async function getLastBlock(): Promise<bigint> {
  const fallbackLastBlock = INDEXER_START_BLOCK > 0n ? INDEXER_START_BLOCK - 1n : 0n;
  const val = storageGet<string>("gamedata/_meta/lastIndexedBlock");
  if (!val) {
    console.warn("[indexer] Missing gamedata/_meta/lastIndexedBlock, falling back to INDEXER_START_BLOCK - 1.");
    return fallbackLastBlock;
  }
  try {
    return BigInt(val);
  } catch {
    console.warn(`[indexer] Invalid gamedata/_meta/lastIndexedBlock value: ${val}. Falling back to INDEXER_START_BLOCK - 1.`);
    return fallbackLastBlock;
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
    const nowMs = Date.now();
    const signature = `${from.toString()}:${currentBlock.toString()}`;
    if (
      signature !== lastIdleRepairStatusSignature ||
      nowMs - lastIdleRepairStatusWrittenAtMs >= IDLE_REPAIR_STATUS_COOLDOWN_MS
    ) {
      const status: IndexerRepairStatus = {
        at: nowMs,
        fromBlock: from.toString(),
        toBlock: currentBlock.toString(),
        repairedLogs: 0,
      };
      setIndexerStatus("indexerRepairStatus", status);
      lastIdleRepairStatusSignature = signature;
      lastIdleRepairStatusWrittenAtMs = nowMs;
    }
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
    writeParsedIndexerLogs(parsed);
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
  if (now - getLastReconcileAtMs() < RECONCILE_INTERVAL_MS) return 0;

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
  const existingReconcileEpoch = storageGet<number>("gamedata/_meta/currentEpoch");
  if (existingReconcileEpoch !== currentEpochNumber) {
    runIndexerStorageTransaction(getActiveIndexerLeaseOwnerToken(), () => {
      storagePut("gamedata/_meta/currentEpoch", currentEpochNumber);
    });
  }
  lastEpochMetaUpdatedBlock = currentBlock;
  lastEpochMetaUpdatedAtMs = Date.now();

  if (currentEpoch <= 1n) {
    const status: IndexerReconcileStatus = {
      at: now,
      currentEpoch: currentEpochNumber,
      missingEpochs: 0,
      repairedEpochs: 0,
      targetEpochs: [],
    };
    setIndexerStatus("indexerReconcileStatus", status);
    setLastReconcileAtMs(Date.now());
    return 0;
  }

  const have = new Set<number>();
  for (const id of getStoredEpochIdsUpTo(currentEpochNumber - 1)) {
    const key = String(id);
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
    setLastReconcileAtMs(Date.now());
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

      const existingEpochBonus = getEpochMapByIds([epNum])[epKey]?.jackpotBonus;
      const jackpotBonus =
        jackpotBonusWei > 0n
          ? formatUnits(jackpotBonusWei, 18)
          : existingEpochBonus && existingEpochBonus !== "0"
            ? existingEpochBonus
            : "0";

      const resolvedNearMissTotalStake =
        typeof args.nearMissTotalStake === "bigint" && args.nearMissTotalStake > 0n
          ? args.nearMissTotalStake
          : nearMissTotalStakeOnChain;
      epochsPatch.set(epKey, {
        winningTile,
        totalPool: formatUnits(args.totalPool, 18),
        rewardPool: formatUnits(args.rewardPool, 18),
        fee: formatUnits(args.treasuryFee, 18),
        jackpotBonus,
        nearMissPool: formatUnits(args.nearMissPool, 18),
        ...(resolvedNearMissTotalStake !== null ? { nearMissTotalStake: formatUnits(resolvedNearMissTotalStake, 18) } : {}),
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
    setLastReconcileAtMs(Date.now());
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
  setLastReconcileAtMs(Date.now());
  return 0;
}

const WAL_CHECKPOINT_INTERVAL_MS = 60_000;
let lastWalCheckpointAtMs = 0;

async function runIndexedMaintenance(
  chainTargetBlock: bigint,
  budget: IndexerRpcWorkBudget,
) {
  assertActiveIndexerLease();
  const indexedBlock = await getLastBlock();
  const maintenanceTarget = indexedBlock < chainTargetBlock ? indexedBlock : chainTargetBlock;
  await runRepairPass(maintenanceTarget, budget);
  await runEpochReconcile(maintenanceTarget, budget);
  const nowMs = Date.now();
  if (nowMs - lastWalCheckpointAtMs >= WAL_CHECKPOINT_INTERVAL_MS) {
    lastWalCheckpointAtMs = nowMs;
    try {
      db.exec("PRAGMA wal_checkpoint(PASSIVE);");
    } catch {
      // best-effort passive WAL checkpointing
    }
  }
}


  return {
    recoverCanonicalIndexerState,
    updateCurrentEpochMeta,
    getLastBlock,
    getIndexerCatchupChunkBlocks,
    runRepairPass,
    runEpochReconcile,
    runIndexedMaintenance,
  };
}

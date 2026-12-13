import { formatLog, toHex, type Log, type PublicClient, type RpcLog } from "viem";
import { GAME_ABI as READ_ABI } from "../../config/generated/lineaOreV11Abi";
import { extractExplicitProviderMaxBlockRange as extractProviderMaxBlockRange } from "../../app/api/_lib/rpcLogRange";
import {
  normalizeBlockHash,
  verifyCanonicalLogBlockHashes,
} from "../indexerForkRecovery";
import {
  awaitExactRpcAgreement,
  describeIndexerError,
  getIndexerRpcResponseLimitError,
  isIndexerRpcResponseLimitError,
  isIndexerRpcWorkBudgetError,
  type IndexerRpcWorkBudget,
  validateRpcLogSet,
} from "../indexerSafety";
import type { IndexerBlockCheckpoint } from "../../server/storage";
import {
  getIndexerFinalityTargetBlock,
  type IndexerFinalityBlockTag,
} from "../../app/lib/indexerFinality";

export class IndexerLeaseError extends Error {
  override name = "IndexerLeaseError";
}

export class IndexerOperatorBlockedError extends Error {
  override name = "IndexerOperatorBlockedError";
}

export function isIndexerOperatorBlockedError(error: unknown): error is IndexerOperatorBlockedError {
  return error instanceof IndexerOperatorBlockedError;
}

export type IndexerRunStatus = {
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
  blockedSurface?: "repair" | "reconcile" | "catchup";
  operatorAction?: string;
};

export type IndependentRpcClient = PublicClient;

export interface IndexerRpcContext {
  contractAddress: `0x${string}`;
  independentRpcClients: readonly IndependentRpcClient[];
  rpcCallTimeoutMs: number;
  retryCount: number;
  retryDelayMs: number;
  minAdaptiveLogRangeBlocks: bigint;
  chunkBlocks: bigint;
  interChunkDelayMs: number;
  storageGet: <T = unknown>(path: string) => T | null;
  getIndexerCheckpointHashByBlock: (blockNumber: number | bigint) => string | null;
  assertActiveIndexerLease: () => void;
}

export function createIndexerRpc(ctx: IndexerRpcContext) {
  const {
    contractAddress: CONTRACT,
    independentRpcClients,
    rpcCallTimeoutMs: RPC_CALL_TIMEOUT_MS,
    retryCount: RETRY_COUNT,
    retryDelayMs: RETRY_DELAY_MS,
    minAdaptiveLogRangeBlocks: MIN_ADAPTIVE_LOG_RANGE_BLOCKS,
    chunkBlocks: CHUNK_BLOCKS,
    interChunkDelayMs: INTER_CHUNK_DELAY_MS,
  } = ctx;
  const providerMaxLogRangeBlocks = new WeakMap<(typeof independentRpcClients)[number], bigint>();

  function extractExplicitProviderMaxBlockRange(error: unknown): bigint | null {
    return extractProviderMaxBlockRange(error, MIN_ADAPTIVE_LOG_RANGE_BLOCKS);
  }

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
    if (span <= 1n) {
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
    if (span <= 1n) throw error;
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
    // Find the highest quorum (>= 2) cluster within 4 blocks so a single lagging/rogue RPC
    // node cannot poison a healthy quorum of >= 2 independent providers.
    const sortedDesc = [...validHeads].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
    let agreedTargetHead: bigint | null = null;
    for (let i = 0; i < sortedDesc.length; i += 1) {
      const clusterHigh = sortedDesc[i];
      let clusterMin = clusterHigh;
      let clusterCount = 1;
      for (let j = i + 1; j < sortedDesc.length; j += 1) {
        if (clusterHigh - sortedDesc[j] <= 4n) {
          clusterMin = sortedDesc[j];
          clusterCount += 1;
        }
      }
      if (clusterCount >= 2) {
        agreedTargetHead = clusterMin;
        break;
      }
    }
    if (agreedTargetHead === null) throw error;
    const agreedBlock = await readWithExactIndexerRpcAgreement(
      `getBlockHeader:${agreedTargetHead}`,
      (rpcClient) => rpcClient.getBlock({ blockNumber: agreedTargetHead }),
      (block) => `${block.number ?? ""}:${(block.hash ?? "").toLowerCase()}`,
      budget,
    );
    if (agreedBlock.number === null || !agreedBlock.hash) throw error;
    return agreedBlock.number;
  }
}

async function readAgreedTaggedBlockNumber(
  blockTag: Exclude<IndexerFinalityBlockTag, "latest">,
  budget: IndexerRpcWorkBudget,
  maxSkewBlocks = 4n,
): Promise<bigint> {
  try {
    const agreed = await readWithExactIndexerRpcAgreement(
      `getBlock(${blockTag})`,
      async (rpcClient) => {
        const block = await rpcClient.getBlock({ blockTag });
        const blockHash = normalizeBlockHash(block.hash);
        if (block.number === null || block.number === undefined || blockHash === null) {
          throw new Error(`RPC returned an invalid ${blockTag} block header`);
        }
        return { number: block.number, hash: blockHash };
      },
      (block) => `${block.number.toString()}:${block.hash}`,
      budget,
    );
    return agreed.number;
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("disagreed on normalized value")) {
      throw error;
    }
    const observations = await Promise.all(
      independentRpcClients.map(async (rpcClient, index) => {
        const timeoutMs = Math.min(RPC_CALL_TIMEOUT_MS, budget.consumeRpcCall());
        const abortController = new AbortController();
        return withRpcTimeout(
          rpcClient.getBlock({ blockTag }),
          `getBlockFallback(${blockTag}):provider-${index + 1}`,
          timeoutMs,
          abortController.signal,
        )
          .then((block) => {
            const blockHash = normalizeBlockHash(block.hash);
            if (block.number === null || block.number === undefined || blockHash === null) {
              return null;
            }
            return { number: block.number, hash: blockHash };
          })
          .catch(() => null);
      }),
    );
    const valid = observations.filter(
      (entry): entry is { number: bigint; hash: string } => entry !== null,
    );
    if (valid.length < 2) throw error;

    // Select the highest quorum (>= 2) cluster within `maxSkewBlocks` so a single ahead/forged
    // or lagging RPC cannot poison a healthy `safe`/`finalized` quorum.
    const sortedDesc = [...valid].sort((a, b) => (a.number > b.number ? -1 : a.number < b.number ? 1 : 0));
    let agreedTargetBlock: bigint | null = null;
    for (let i = 0; i < sortedDesc.length; i += 1) {
      const clusterHigh = sortedDesc[i]!.number;
      let clusterMin = clusterHigh;
      let clusterCount = 1;
      for (let j = i + 1; j < sortedDesc.length; j += 1) {
        if (clusterHigh - sortedDesc[j]!.number <= maxSkewBlocks) {
          clusterMin = sortedDesc[j]!.number;
          clusterCount += 1;
        }
      }
      if (clusterCount >= 2) {
        agreedTargetBlock = clusterMin;
        break;
      }
    }
    if (agreedTargetBlock === null) throw error;

    const agreedBlock = await readWithExactIndexerRpcAgreement(
      `getBlockHeader(${blockTag}:${agreedTargetBlock})`,
      async (rpcClient) => {
        const block = await rpcClient.getBlock({ blockNumber: agreedTargetBlock! });
        const blockHash = normalizeBlockHash(block.hash);
        if (block.number === null || block.number === undefined || blockHash === null) {
          throw new Error(`RPC returned an invalid block header at ${agreedTargetBlock}`);
        }
        return { number: block.number, hash: blockHash };
      },
      (block) => `${block.number.toString()}:${block.hash}`,
      budget,
    );
    return agreedBlock.number;
  }
}

async function readAgreedFinalityTargetBlock(options: {
  blockTag: IndexerFinalityBlockTag;
  finalityBlocks: bigint;
  budget: IndexerRpcWorkBudget;
}): Promise<{ headBlock: bigint; targetBlock: bigint | null }> {
  if (options.blockTag === "safe" || options.blockTag === "finalized") {
    const taggedBlock = await readAgreedTaggedBlockNumber(options.blockTag, options.budget);
    return {
      headBlock: taggedBlock,
      targetBlock: getIndexerFinalityTargetBlock(taggedBlock, options.finalityBlocks),
    };
  }
  const headBlock = await readAgreedHeadBlockNumber(options.budget);
  return {
    headBlock,
    targetBlock: getIndexerFinalityTargetBlock(headBlock, options.finalityBlocks),
  };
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

const BLOCK_HASH_BATCH_SIZE = 32;

async function fetchBlockHashBatchFromClient(
  rpcClient: IndependentRpcClient,
  blockNumbers: readonly bigint[],
  timeoutMs: number,
  signal: AbortSignal,
): Promise<Map<bigint, string>> {
  const transportUrl = (rpcClient.transport as { url?: unknown } | undefined)?.url;
  if (typeof transportUrl !== "string" || !/^https?:\/\//i.test(transportUrl)) {
    throw new Error("batch_transport_url_unavailable");
  }
  const requestPayload = blockNumbers.map((blockNumber, index) => ({
    jsonrpc: "2.0" as const,
    id: index + 1,
    method: "eth_getBlockByNumber",
    params: [toHex(blockNumber), false],
  }));
  const response = await withRpcTimeout(
    fetch(transportUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requestPayload),
      signal,
    }),
    "getBlockBatch",
    timeoutMs,
    signal,
  );
  if (!response.ok) {
    throw new Error(`getBlockBatch HTTP ${response.status}`);
  }
  const parsed = (await response.json()) as unknown;
  if (!Array.isArray(parsed) || parsed.length !== blockNumbers.length) {
    throw new Error("getBlockBatch invalid batch response");
  }
  const byId = new Map<number, { hash?: unknown }>();
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const entry = item as { id?: unknown; error?: unknown; result?: unknown };
    if (entry.error !== undefined || typeof entry.id !== "number") {
      throw new Error("getBlockBatch item error");
    }
    if (entry.result && typeof entry.result === "object") {
      byId.set(entry.id, entry.result as { hash?: unknown });
    }
  }
  const hashes = new Map<bigint, string>();
  for (let i = 0; i < blockNumbers.length; i += 1) {
    const blockNumber = blockNumbers[i];
    const blockHash = normalizeBlockHash(byId.get(i + 1)?.hash);
    if (blockHash === null) {
      throw new Error(`RPC returned an invalid block hash at block ${blockNumber}`);
    }
    hashes.set(blockNumber, blockHash);
  }
  return hashes;
}

async function prefetchCanonicalLogBlockHashes(
  logs: readonly Log[],
  seedCache: Map<bigint, string>,
  budget: IndexerRpcWorkBudget,
) {
  const missingBlocks: bigint[] = [];
  const seen = new Set<bigint>();
  for (const log of logs) {
    if (typeof log.blockNumber !== "bigint" || log.blockNumber < 0n) continue;
    if (seedCache.has(log.blockNumber) || seen.has(log.blockNumber)) continue;
    seen.add(log.blockNumber);
    missingBlocks.push(log.blockNumber);
  }
  if (missingBlocks.length <= 1) return;

  for (let offset = 0; offset < missingBlocks.length; offset += BLOCK_HASH_BATCH_SIZE) {
    const batch = missingBlocks.slice(offset, offset + BLOCK_HASH_BATCH_SIZE);
    try {
      const agreedBatch = await awaitExactRpcAgreement(
        independentRpcClients.map((rpcClient) => async (signal) => {
          signal.throwIfAborted();
          const timeoutMs = Math.min(RPC_CALL_TIMEOUT_MS, budget.consumeRpcCall());
          signal.throwIfAborted();
          return fetchBlockHashBatchFromClient(rpcClient, batch, timeoutMs, signal);
        }),
        2,
        (hashes) => batch.map((bn) => `${bn}:${hashes.get(bn) ?? ""}`).join("|"),
        budget,
      );
      for (const [bn, hash] of agreedBatch) {
        seedCache.set(bn, hash);
      }
    } catch (err) {
      if (isIndexerRpcWorkBudgetError(err)) throw err;
      // Fall back to individual readCanonicalBlockHash inside verifyCanonicalLogBlockHashes.
      return;
    }
  }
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

  const blockHashCache = new Map<bigint, string>();
  if (previousCheckpoint !== null) {
    const previousHashBefore = await readCanonicalBlockHash(fromBlock - 1n, budget);
    if (previousHashBefore !== previousCheckpoint.blockHash) {
      throw new Error(`indexer predecessor checkpoint changed at block ${fromBlock - 1n}`);
    }
    blockHashCache.set(fromBlock - 1n, previousHashBefore);
  }
  const endHashBefore = await readCanonicalBlockHash(toBlock, budget);
  blockHashCache.set(toBlock, endHashBefore);
  const logs = await fetchAllLogs(fromBlock, toBlock, budget);
  await prefetchCanonicalLogBlockHashes(logs, blockHashCache, budget);
  await verifyCanonicalLogBlockHashes(
    logs,
    (blockNumber) => {
      const cached = blockHashCache.get(blockNumber);
      return cached !== undefined ? Promise.resolve(cached) : readCanonicalBlockHash(blockNumber, budget);
    },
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

  return {
    delay,
    withRpcTimeout,
    fetchLogsByTopicsAdaptive,
    readWithExactIndexerRpcAgreement,
    readAgreedHeadBlockNumber,
    readAgreedTaggedBlockNumber,
    readAgreedFinalityTargetBlock,
    filterLogsByTopics,
    fetchAllLogs,
    readCanonicalBlockTimestampMs,
    readCanonicalBlockHash,
    readStableCanonicalBlockHash,
    fetchCanonicalChunk,
    getCurrentEpochFromChain,
  };
}

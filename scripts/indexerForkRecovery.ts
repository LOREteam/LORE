export interface IndexerBlockCheckpoint {
  blockNumber: string;
  blockHash: string;
}

export interface CanonicalLogReference {
  blockNumber?: bigint | null;
  blockHash?: string | null;
}

const BLOCK_HASH_RE = /^0x[0-9a-f]{64}$/;

export function normalizeBlockHash(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return BLOCK_HASH_RE.test(normalized) ? normalized : null;
}

function parseCheckpointBlockNumber(value: string) {
  if (!/^\d+$/.test(value)) {
    throw new Error("invalid indexer checkpoint block number");
  }
  return BigInt(value);
}

export async function findLatestCanonicalCheckpoint(
  checkpoints: IndexerBlockCheckpoint[],
  readCanonicalBlockHash: (blockNumber: bigint) => Promise<string>,
): Promise<IndexerBlockCheckpoint | null> {
  if (checkpoints.length === 0) return null;

  const normalized = checkpoints.map((checkpoint) => {
    const blockNumber = parseCheckpointBlockNumber(checkpoint.blockNumber);
    const storedHash = normalizeBlockHash(checkpoint.blockHash);
    if (storedHash === null) {
      throw new Error(`invalid stored indexer checkpoint hash at block ${blockNumber}`);
    }
    return { blockNumber, storedHash };
  });

  // Sort newest -> oldest; canonical blocks form a contiguous suffix from some index onward.
  const ordered = normalized.sort((left, right) =>
    left.blockNumber === right.blockNumber ? 0 : left.blockNumber > right.blockNumber ? -1 : 1,
  );

  const checkEntry = async (entry: { blockNumber: bigint; storedHash: string }) => {
    const canonicalHash = normalizeBlockHash(await readCanonicalBlockHash(entry.blockNumber));
    if (canonicalHash === null) {
      throw new Error(`invalid canonical block hash response at block ${entry.blockNumber}`);
    }
    return canonicalHash === entry.storedHash;
  };

  if (await checkEntry(ordered[0])) {
    return {
      blockNumber: ordered[0].blockNumber.toString(),
      blockHash: ordered[0].storedHash,
    };
  }

  let lo = 1;
  let hi = ordered.length - 1;
  let bestIndex = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (await checkEntry(ordered[mid])) {
      bestIndex = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }

  if (bestIndex === -1) return null;
  const best = ordered[bestIndex];
  return {
    blockNumber: best.blockNumber.toString(),
    blockHash: best.storedHash,
  };
}

const LOG_BLOCK_VERIFY_CONCURRENCY = 6;

export async function verifyCanonicalLogBlockHashes(
  logs: CanonicalLogReference[],
  readCanonicalBlockHash: (blockNumber: bigint) => Promise<string>,
) {
  const hashesByBlock = new Map<bigint, string>();
  for (const log of logs) {
    if (typeof log.blockNumber !== "bigint" || log.blockNumber < 0n) {
      throw new Error("indexed log is missing a canonical block number");
    }
    const blockHash = normalizeBlockHash(log.blockHash);
    if (blockHash === null) {
      throw new Error(`indexed log at block ${log.blockNumber} is missing a canonical block hash`);
    }
    const previousHash = hashesByBlock.get(log.blockNumber);
    if (previousHash && previousHash !== blockHash) {
      throw new Error(`conflicting indexed log block hashes at block ${log.blockNumber}`);
    }
    hashesByBlock.set(log.blockNumber, blockHash);
  }

  const blockHashCache = new Map<bigint, Promise<string>>();
  const readCachedCanonicalHash = (blockNumber: bigint) => {
    let pending = blockHashCache.get(blockNumber);
    if (!pending) {
      pending = readCanonicalBlockHash(blockNumber);
      blockHashCache.set(blockNumber, pending);
    }
    return pending;
  };

  const entries = [...hashesByBlock.entries()];
  for (let offset = 0; offset < entries.length; offset += LOG_BLOCK_VERIFY_CONCURRENCY) {
    const batch = entries.slice(offset, offset + LOG_BLOCK_VERIFY_CONCURRENCY);
    await Promise.all(
      batch.map(async ([blockNumber, logBlockHash]) => {
        const canonicalHash = normalizeBlockHash(await readCachedCanonicalHash(blockNumber));
        if (canonicalHash === null) {
          throw new Error(`invalid canonical block hash response at block ${blockNumber}`);
        }
        if (canonicalHash !== logBlockHash) {
          throw new Error(`non-canonical log block detected at block ${blockNumber}`);
        }
      }),
    );
  }
}

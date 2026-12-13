import assert from "node:assert/strict";
import { parseIndexerFinalityBlockTag } from "../app/lib/indexerFinality";
import { createIndexerRpc, type IndependentRpcClient } from "./indexer/indexerRpc";
import { createIndexerRpcWorkBudget } from "./indexerSafety";

const CONTRACT = "0xd56e9e555c29b4366d263c6fbeaa9fd684908c6d" as const;

function hashFor(seed: string): `0x${string}` {
  return `0x${seed.padStart(64, "0")}` as `0x${string}`;
}

function makeMockRpcClient(handlers: {
  getBlockNumber?: () => Promise<bigint>;
  getBlock: (args: { blockTag?: "latest" | "safe" | "finalized"; blockNumber?: bigint }) => Promise<{
    number: bigint | null;
    hash: `0x${string}` | null;
    timestamp?: bigint;
  }>;
}): IndependentRpcClient {
  return {
    getBlockNumber: handlers.getBlockNumber ?? (async () => 1_000n),
    getBlock: handlers.getBlock,
  } as unknown as IndependentRpcClient;
}

function makeRpcBundle(clients: readonly IndependentRpcClient[]) {
  return createIndexerRpc({
    contractAddress: CONTRACT,
    independentRpcClients: clients,
    rpcCallTimeoutMs: 5_000,
    retryCount: 1,
    retryDelayMs: 10,
    minAdaptiveLogRangeBlocks: 1n,
    chunkBlocks: 10n,
    interChunkDelayMs: 0,
    storageGet: () => null,
    getIndexerCheckpointHashByBlock: () => null,
    assertActiveIndexerLease: () => undefined,
  });
}

function makeBudget() {
  return createIndexerRpcWorkBudget({
    maxRpcCalls: 100,
    maxLogs: 1_000,
    maxSplitNodes: 16,
    maxElapsedMs: 30_000,
  });
}

async function main() {
  // 1) Tag parsing invariants
  assert.equal(parseIndexerFinalityBlockTag(undefined), "latest");
  assert.equal(parseIndexerFinalityBlockTag(""), "latest");
  assert.equal(parseIndexerFinalityBlockTag("latest"), "latest");
  assert.equal(parseIndexerFinalityBlockTag("SAFE"), "safe");
  assert.equal(parseIndexerFinalityBlockTag("  finalized "), "finalized");
  assert.equal(parseIndexerFinalityBlockTag("pending"), "latest");

  // 2) Exact quorum agreement on `safe` and `finalized`
  const exactClient = () =>
    makeMockRpcClient({
      getBlock: async ({ blockTag, blockNumber }) => {
        if (blockTag === "safe") return { number: 1_200n, hash: hashFor("1200") };
        if (blockTag === "finalized") return { number: 1_150n, hash: hashFor("1150") };
        return { number: blockNumber ?? 1_200n, hash: hashFor(String(blockNumber ?? 1_200n)) };
      },
    });
  const exactRpc = makeRpcBundle([exactClient(), exactClient()]);
  assert.equal(await exactRpc.readAgreedTaggedBlockNumber("safe", makeBudget()), 1_200n);
  assert.equal(await exactRpc.readAgreedTaggedBlockNumber("finalized", makeBudget()), 1_150n);

  const targetExact = await exactRpc.readAgreedFinalityTargetBlock({
    blockTag: "finalized",
    finalityBlocks: 0n,
    budget: makeBudget(),
  });
  assert.deepEqual(targetExact, { headBlock: 1_150n, targetBlock: 1_150n });

  const targetOffset = await exactRpc.readAgreedFinalityTargetBlock({
    blockTag: "safe",
    finalityBlocks: 4n,
    budget: makeBudget(),
  });
  assert.deepEqual(targetOffset, { headBlock: 1_200n, targetBlock: 1_196n });

  // 3) Small propagation jitter (<= 4 blocks) between 2 honest RPCs converges on lower agreed canonical block
  const jitterRpc = makeRpcBundle([
    makeMockRpcClient({
      getBlock: async ({ blockTag, blockNumber }) => {
        if (blockTag === "safe") return { number: 2_000n, hash: hashFor("2000") };
        if (blockNumber === 2_000n) return { number: 2_000n, hash: hashFor("2000") };
        throw new Error(`unexpected block ${blockNumber}`);
      },
    }),
    makeMockRpcClient({
      getBlock: async ({ blockTag, blockNumber }) => {
        if (blockTag === "safe") return { number: 2_003n, hash: hashFor("2003") };
        if (blockNumber === 2_000n) return { number: 2_000n, hash: hashFor("2000") };
        throw new Error(`unexpected block ${blockNumber}`);
      },
    }),
  ]);
  assert.equal(
    await jitterRpc.readAgreedTaggedBlockNumber("safe", makeBudget()),
    2_000n,
    "2 honest RPCs within 4-block jitter must converge on the agreed canonical safe block",
  );

  // 4) Single rogue RPC claiming a forged ahead finalized block CANNOT poison a healthy 2-of-3 quorum
  const rogueRpc = makeRpcBundle([
    makeMockRpcClient({
      getBlock: async ({ blockTag, blockNumber }) => {
        if (blockTag === "finalized") return { number: 9_999n, hash: hashFor("bad9999") };
        return { number: blockNumber ?? 9_999n, hash: hashFor("bad") };
      },
    }),
    makeMockRpcClient({
      getBlock: async ({ blockTag, blockNumber }) => {
        if (blockTag === "finalized") return { number: 3_000n, hash: hashFor("3000") };
        return { number: blockNumber ?? 3_000n, hash: hashFor(String(blockNumber ?? 3_000n)) };
      },
    }),
    makeMockRpcClient({
      getBlock: async ({ blockTag, blockNumber }) => {
        if (blockTag === "finalized") return { number: 3_001n, hash: hashFor("3001") };
        return { number: blockNumber ?? 3_001n, hash: hashFor(String(blockNumber ?? 3_001n)) };
      },
    }),
  ]);
  assert.equal(
    await rogueRpc.readAgreedTaggedBlockNumber("finalized", makeBudget()),
    3_000n,
    "rogue ahead RPC must not poison 2-of-3 finalized quorum",
  );

  // 5) Split-brain fork: same `finalized` height with DIFFERENT block hashes MUST fail closed!
  const forkRpc = makeRpcBundle([
    makeMockRpcClient({
      getBlock: async ({ blockTag, blockNumber }) => ({
        number: blockTag ? 4_000n : (blockNumber ?? 4_000n),
        hash: hashFor("aaaa4000"),
      }),
    }),
    makeMockRpcClient({
      getBlock: async ({ blockTag, blockNumber }) => ({
        number: blockTag ? 4_000n : (blockNumber ?? 4_000n),
        hash: hashFor("bbbb4000"),
      }),
    }),
  ]);
  await assert.rejects(
    forkRpc.readAgreedTaggedBlockNumber("finalized", makeBudget()),
    /disagreed on normalized value/,
    "split-brain fork on finalized tag must fail closed",
  );

  // 6) Single surviving provider (< 2 quorum) MUST fail closed!
  const degradedRpc = makeRpcBundle([
    makeMockRpcClient({
      getBlock: async () => ({ number: 5_000n, hash: hashFor("5000") }),
    }),
    makeMockRpcClient({
      getBlock: async () => {
        throw new Error("upstream RPC down");
      },
    }),
  ]);
  await assert.rejects(
    degradedRpc.readAgreedTaggedBlockNumber("safe", makeBudget()),
    "single surviving RPC must not satisfy safe finality quorum",
  );

  console.log(
    JSON.stringify({
      status: "passed",
      test: "indexer-finality-quorum",
      checkedTags: ["safe", "finalized", "latest"],
    }),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

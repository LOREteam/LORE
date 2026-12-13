import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicClient, http, toHex } from "viem";
import { lineaSepolia } from "viem/chains";

const tempDir = mkdtempSync(join(tmpdir(), "lore-wave5-kb-"));
const tempDbPath = join(tempDir, "test-wave5.sqlite");

(process.env as Record<string, string | undefined>).NODE_ENV = "test";
process.env.LORE_DB_PATH = tempDbPath;
process.env.LINEA_NETWORK = "sepolia";
process.env.NEXT_PUBLIC_LINEA_NETWORK = "sepolia";
process.env.KEEPER_CONTRACT_ADDRESS = "0xd56e9e555c29b4366d263c6fbeaa9fd684908c6d";
process.env.NEXT_PUBLIC_CONTRACT_ADDRESS = "0xd56e9e555c29b4366d263c6fbeaa9fd684908c6d";
process.env.LORE_ALLOW_CONTRACT_SCOPE_PURGE = "0";

async function testEip2935BlockhashWindow() {
  const {
    clearBlockhashWindowCache,
    EIP2935_BLOCKHASH_WINDOW,
    LEGACY_BLOCKHASH_WINDOW,
    resolveActiveBlockhashWindow,
  } = await import("../app/lib/eip2935BlockhashWindow");

  clearBlockhashWindowCache();
  assert.equal(await resolveActiveBlockhashWindow(undefined), LEGACY_BLOCKHASH_WINDOW);

  let getCodeCalls = 0;
  const legacyClient = {
    async getCode() {
      getCodeCalls += 1;
      return "0x";
    },
  };
  assert.equal(
    await resolveActiveBlockhashWindow(legacyClient, { chainId: 59141 }),
    LEGACY_BLOCKHASH_WINDOW,
  );
  assert.equal(
    await resolveActiveBlockhashWindow(legacyClient, { chainId: 59141 }),
    LEGACY_BLOCKHASH_WINDOW,
  );
  assert.equal(getCodeCalls, 1, "legacy window should be cached across consecutive calls");

  clearBlockhashWindowCache();
  let pragueCalls = 0;
  const pragueClient = {
    async getCode() {
      pragueCalls += 1;
      return "0x60806040";
    },
    async call({ data }: { to: `0x${string}`; data: `0x${string}` }) {
      const target = BigInt(data);
      return {
        data:
          target === 100n
            ? `0x${"ab".repeat(32)}`
            : `0x${"00".repeat(32)}`,
      };
    },
  };
  assert.equal(
    await resolveActiveBlockhashWindow(pragueClient, { chainId: 59144 }),
    EIP2935_BLOCKHASH_WINDOW,
  );
  assert.equal(
    await resolveActiveBlockhashWindow(pragueClient, { chainId: 59144, targetBlock: 100n }),
    EIP2935_BLOCKHASH_WINDOW,
  );
  assert.equal(
    await resolveActiveBlockhashWindow(pragueClient, { chainId: 59144, targetBlock: 99n }),
    LEGACY_BLOCKHASH_WINDOW,
  );
  assert.equal(pragueCalls, 1, "EIP-2935 getCode should be cached");

  clearBlockhashWindowCache();
  let failingCalls = 0;
  const flakyClient = {
    async getCode() {
      failingCalls += 1;
      if (failingCalls === 1) throw new Error("rpc timeout");
      return "0x6080";
    },
  };
  assert.equal(
    await resolveActiveBlockhashWindow(flakyClient, { chainId: 59144 }),
    LEGACY_BLOCKHASH_WINDOW,
  );
  assert.equal(
    await resolveActiveBlockhashWindow(flakyClient, { chainId: 59144 }),
    EIP2935_BLOCKHASH_WINDOW,
    "transport errors must not be cached",
  );
}

async function testKeeperBudgetCrossMidnightAndPrune() {
  const { reserveKeeperDailyBudget, getMetaValue } = await import("../server/storage");
  const chainId = 59141;
  const contractAddress = "0xd56e9e555c29b4366d263c6fbeaa9fd684908c6d";
  const signerAddress = "0x1111111111111111111111111111111111111111";
  const policy = {
    maxSignatures: 100,
    maxReservedCostWei: 1_000_000_000_000_000n,
  };
  const dayMs = 86_400_000;
  const dayOld = 10;
  const dayYesterday = 20;
  const dayToday = 21;

  // Seed an old day bucket (> 7 days before dayToday)
  reserveKeeperDailyBudget({
    chainId,
    contractAddress,
    signerAddress,
    nonce: 1,
    epoch: 10n,
    signingIntentHash: `0x${"11".repeat(32)}`,
    reservedMaxCostWei: 100_000n,
    nowMs: dayOld * dayMs + 1000,
    policy,
  });
  const oldKey = `keeper:daily-budget:v1:${chainId}:${contractAddress}:${dayOld}`;
  assert.notEqual(getMetaValue(oldKey), null);

  // Reserve initial tx right before UTC midnight on dayYesterday
  const firstRes = reserveKeeperDailyBudget({
    chainId,
    contractAddress,
    signerAddress,
    nonce: 5,
    epoch: 42n,
    signingIntentHash: `0x${"22".repeat(32)}`,
    reservedMaxCostWei: 500_000n,
    nowMs: dayYesterday * dayMs + (dayMs - 5_000),
    policy,
  });
  assert.equal(firstRes.reservedMaxCostWei, 500_000n);

  // Fee-bump the SAME nonce right after UTC midnight on dayToday -> should charge only delta (150_000n)
  const bumpRes = reserveKeeperDailyBudget({
    chainId,
    contractAddress,
    signerAddress,
    nonce: 5,
    bumpCount: 1,
    epoch: 42n,
    signingIntentHash: `0x${"33".repeat(32)}`,
    reservedMaxCostWei: 650_000n,
    nowMs: dayToday * dayMs + 5_000,
    policy,
  });
  assert.equal(bumpRes.reservedMaxCostWei, 150_000n, "cross-midnight fee bump must only charge incremental delta");
  assert.equal(getMetaValue(oldKey), null, "expired budget keys > 7 days old should be pruned");
}

async function testLeaseTakeoverAndSqliteOptimizations() {
  const { db } = await import("../server/db");
  const {
    acquireIndexerLease,
    applyStandingOrderStorageUpdates,
    getChatProfiles,
    getLeaderboardReadModel,
    releaseIndexerLease,
    upsertBets,
    upsertChatProfile,
    upsertEpochMap,
  } = await import("../server/storage");

  // 1. Verify composite standing order indexes exist
  const indexes = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'scoped_standing_orders'")
    .all() as Array<{ name: string }>;
  const indexNames = new Set(indexes.map((r) => r.name));
  assert.ok(indexNames.has("idx_scoped_standing_orders_scope_end_start"));
  assert.ok(indexNames.has("idx_scoped_standing_orders_scope_user_block"));

  // 2. Verify dead-PID local lease takeover vs live-PID rejection
  const hostTag = createHash("sha256").update(hostname()).digest("hex").slice(0, 12);
  const deadToken = `pid-99999999-${hostTag}-${randomUUID()}`;
  const liveToken = `pid-${process.pid}-${hostTag}-${randomUUID()}`;
  const freshToken = `pid-88888888-${hostTag}-${randomUUID()}`;

  assert.equal(acquireIndexerLease(deadToken, 60_000), true);
  // Dead PID lease on same host can be taken over immediately
  assert.equal(acquireIndexerLease(freshToken, 60_000), true);
  assert.equal(releaseIndexerLease(freshToken), true);

  // Live current PID cannot be taken over
  assert.equal(acquireIndexerLease(liveToken, 60_000), true);
  assert.equal(acquireIndexerLease(deadToken, 60_000), false);
  assert.equal(releaseIndexerLease(liveToken), true);

  // 3. Verify incremental leaderboard batching & standing order sync
  upsertEpochMap({
    "1": {
      winningTile: 5,
      totalPool: "10",
      rewardPool: "9.4",
      isDailyJackpot: false,
      isWeeklyJackpot: false,
      resolvedBlock: "100",
    },
    "2": {
      winningTile: 7,
      totalPool: "20",
      rewardPool: "18.8",
      isDailyJackpot: false,
      isWeeklyJackpot: false,
      resolvedBlock: "120",
    },
  });
  upsertBets([
    {
      epoch: "1",
      user: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      tileIds: [5],
      amounts: ["10"],
      totalAmount: "10",
      totalAmountNum: 10,
      txHash: `0x${"aa".repeat(32)}`,
      blockNumber: "95",
      logIndex: "0",
    },
  ]);
  applyStandingOrderStorageUpdates({
    placements: [
      {
        id: `0x${"bb".repeat(32)}:1`,
        user: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        startEpoch: "1",
        endEpoch: "2",
        tileMask: 1 << 6,
        tileIds: [7],
        amounts: ["5"],
        costPerEpoch: "5",
        costPerEpochNum: 5,
        totalCost: "10",
        txHash: `0x${"bb".repeat(32)}`,
        logIndex: "1",
        blockNumber: "90",
      },
    ],
  });
  const lb = getLeaderboardReadModel();
  assert.ok(lb.whales.length >= 2, "leaderboard read model should reflect both bettors");

  // 4. Verify chat_profiles bounded cap (MAX_CHAT_PROFILES = 2000)
  for (let i = 0; i < 2_005; i += 1) {
    const hex = i.toString(16).padStart(40, "0");
    upsertChatProfile(`0x${hex}`, {
      name: `u${i}`,
      avatar: null,
      customAvatar: null,
      updatedAt: 10_000 + i,
    });
  }
  const allCapped = getChatProfiles();
  assert.equal(Object.keys(allCapped).length, 2_000);
  const oldestHex = `0x${(0).toString(16).padStart(40, "0")}`;
  assert.equal(allCapped[oldestHex], undefined, "oldest chat profile should have been evicted");
}

async function testIndexerRpcBatchPrefetchAndForkDetection() {
  const { createIndexerRpc } = await import("./indexer/indexerRpc");
  const { createIndexerRpcWorkBudget } = await import("./indexerSafety");
  const contractAddress = "0xd56e9e555c29b4366d263c6fbeaa9fd684908c6d" as const;
  const topic0 = `0x${"11".repeat(32)}` as const;
  const hashFor = (bn: bigint) =>
    `0x${createHash("sha256").update(`b:${bn}`).digest("hex")}` as `0x${string}`;

  let injectForkAtBlock: bigint | null = null;
  let httpRequests = 0;

  const makeRpcServer = () =>
    createServer((req: IncomingMessage, res: ServerResponse) => {
      httpRequests += 1;
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as
          | { id?: number; method?: string; params?: unknown[] }
          | Array<{ id?: number; method?: string; params?: unknown[] }>;
        const handleOne = (item: { id?: number; method?: string; params?: unknown[] }) => {
          if (item.method === "eth_getBlockByNumber") {
            const bn = BigInt(String(item.params?.[0] ?? "0x0"));
            return {
              jsonrpc: "2.0",
              id: item.id ?? 1,
              result: {
                number: toHex(bn),
                hash: hashFor(bn),
                parentHash: hashFor(bn > 0n ? bn - 1n : 0n),
                timestamp: "0x10",
                transactions: [],
              },
            };
          }
          if (item.method === "eth_getLogs") {
            const logs = [];
            for (let bn = 100n; bn < 140n; bn += 1n) {
              const blockHash =
                injectForkAtBlock === bn
                  ? (`0x${"ff".repeat(32)}` as const)
                  : hashFor(bn);
              logs.push({
                address: contractAddress,
                blockHash,
                blockNumber: toHex(bn),
                data: "0x",
                logIndex: "0x0",
                removed: false,
                topics: [topic0],
                transactionHash: `0x${bn.toString(16).padStart(64, "0")}`,
                transactionIndex: "0x0",
              });
            }
            return { jsonrpc: "2.0", id: item.id ?? 1, result: logs };
          }
          return { jsonrpc: "2.0", id: item.id ?? 1, result: "0x1" };
        };
        const out = Array.isArray(parsed) ? parsed.map(handleOne) : handleOne(parsed);
        const body = JSON.stringify(out);
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
        res.end(body);
      });
    });

  const s1 = makeRpcServer();
  const s2 = makeRpcServer();
  await Promise.all([
    new Promise<void>((resolve) => s1.listen(0, "127.0.0.1", resolve)),
    new Promise<void>((resolve) => s2.listen(0, "127.0.0.2", resolve)),
  ]);
  try {
    const a1 = s1.address() as { port: number };
    const a2 = s2.address() as { port: number };
    const c1 = createPublicClient({ chain: lineaSepolia, transport: http(`http://127.0.0.1:${a1.port}`) });
    const c2 = createPublicClient({ chain: lineaSepolia, transport: http(`http://127.0.0.2:${a2.port}`) });

    const rpc = createIndexerRpc({
      contractAddress,
      independentRpcClients: [c1, c2],
      rpcCallTimeoutMs: 5000,
      retryCount: 1,
      retryDelayMs: 50,
      minAdaptiveLogRangeBlocks: 1n,
      chunkBlocks: 100n,
      interChunkDelayMs: 0,
      storageGet: () => null,
      getIndexerCheckpointHashByBlock: () => null,
      assertActiveIndexerLease: () => undefined,
    });

    const budget1 = createIndexerRpcWorkBudget({
      maxRpcCalls: 50,
      maxLogs: 1000,
      maxLogsPerResponse: 1000,
      maxSplitNodes: 4,
      maxElapsedMs: 10000,
    });
    const chunk = await rpc.fetchCanonicalChunk(100n, 145n, null, budget1);
    assert.equal(chunk.logs.length, 40);
    // 40 unique log blocks batched in 32+8 slices => ~10 total HTTP requests across both providers (vs 80+ unbatched)
    assert.ok(httpRequests <= 16, `expected batched HTTP calls <= 16, got ${httpRequests}`);

    injectForkAtBlock = 120n;
    const budget2 = createIndexerRpcWorkBudget({
      maxRpcCalls: 50,
      maxLogs: 1000,
      maxLogsPerResponse: 1000,
      maxSplitNodes: 4,
      maxElapsedMs: 10000,
    });
    await assert.rejects(
      () => rpc.fetchCanonicalChunk(100n, 145n, null, budget2),
      /non-canonical log block detected at block 120/i,
    );
  } finally {
    await Promise.all([
      new Promise<void>((resolve) => s1.close(() => resolve())),
      new Promise<void>((resolve) => s2.close(() => resolve())),
    ]);
  }
}

async function main() {
  try {
    await testEip2935BlockhashWindow();
    await testKeeperBudgetCrossMidnightAndPrune();
    await testLeaseTakeoverAndSqliteOptimizations();
    await testIndexerRpcBatchPrefetchAndForkDetection();
    console.log("PASS wave5 keeper-backend unit suite");
  } finally {
    try {
      const { closeDatabaseGracefully } = await import("../server/db");
      closeDatabaseGracefully();
    } catch {
      // ignore if db wasn't loaded
    }
    rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

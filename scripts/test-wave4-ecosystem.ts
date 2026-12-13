import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { encodeFunctionData, toHex, type Address, type Hex, type PublicClient } from "viem";
import { GAME_ABI, LINEA_TOKEN_ADDRESS, CONTRACT_ADDRESS, TOKEN_ABI } from "../app/lib/constants";
import {
  buildApproveAndCallEip5792Calls,
  resolveConfiguredEip5792PaymasterService,
  supportsAtomicCapability,
  supportsPaymasterServiceCapability,
  trySendEip5792AtomicBatch,
  type Eip1193LikeProvider,
} from "../app/lib/eip5792Batch";
import {
  createErc7715SessionTransport,
  createPrivySilentSessionTransport,
  Erc7715SessionExpiredError,
  resolveSessionExecutionTransport,
} from "../app/lib/sessionExecutionTransport";
import { executeAutoMineBetLoop } from "../app/hooks/useMiningRoundBetting";
import {
  checkLineaPohAddress,
  clearLineaPohCache,
  getLineaPohConfig,
  parseLineaPohResponse,
  resolveLineaPohStatuses,
} from "../app/api/_lib/lineaPoh";
import { computeSeasonXpBoard } from "../app/lib/seasonXp";
import { Leaderboards } from "../app/components/Leaderboards";

const ACTOR_A = "0x1111111111111111111111111111111111111111" as Address;
const ACTOR_B = "0x2222222222222222222222222222222222222222" as Address;
const CHAIN_ID = 59141;
const CHAIN_ID_HEX = toHex(CHAIN_ID);
const TX_HASH_1 = `0x${"1".repeat(64)}` as Hex;
const TX_HASH_2 = `0x${"2".repeat(64)}` as Hex;
const TX_HASH_3 = `0x${"3".repeat(64)}` as Hex;

async function testT55Eip5792AndPaymaster() {
  // 1) Opt-in paymaster config parsing
  assert.equal(resolveConfiguredEip5792PaymasterService({ enabled: undefined, url: "https://pm.example/v1" }), null);
  assert.equal(resolveConfiguredEip5792PaymasterService({ enabled: "false", url: "https://pm.example/v1" }), null);
  assert.equal(resolveConfiguredEip5792PaymasterService({ enabled: "true", url: "http://pm.example/v1" }), null);
  assert.equal(resolveConfiguredEip5792PaymasterService({ enabled: "true", url: "https://user:pass@pm.example/v1" }), null);
  assert.deepEqual(
    resolveConfiguredEip5792PaymasterService({ enabled: "true", url: "https://pm.example/v1" }),
    { url: "https://pm.example/v1" },
  );

  // 2) Capability parsing
  const capsAtomicOnly = { [CHAIN_ID_HEX]: { atomic: { status: "supported" } } };
  const capsAtomicAndPaymaster = {
    [CHAIN_ID_HEX.toUpperCase()]: {
      atomic: { status: "ready" },
      paymasterService: { supported: true },
    },
  };
  assert.equal(supportsAtomicCapability(capsAtomicOnly, CHAIN_ID_HEX), true);
  assert.equal(supportsPaymasterServiceCapability(capsAtomicOnly, CHAIN_ID_HEX), false);
  assert.equal(supportsAtomicCapability(capsAtomicAndPaymaster, CHAIN_ID_HEX), true);
  assert.equal(supportsPaymasterServiceCapability(capsAtomicAndPaymaster, CHAIN_ID_HEX), true);

  // 3) All 3 two-step flows: approve + betPacked, approve + standingOrderPacked, approve + deposit
  const approveData = encodeFunctionData({
    abi: TOKEN_ABI,
    functionName: "approve",
    args: [CONTRACT_ADDRESS, 100n * 10n ** 18n],
  });
  const betPackedData = encodeFunctionData({
    abi: GAME_ABI,
    functionName: "betPacked",
    args: [(1n << 153n) | (1n << 128n) | (1n * 10n ** 18n)],
  });
  const standingOrderPackedData = encodeFunctionData({
    abi: GAME_ABI,
    functionName: "standingOrderPacked",
    args: [(1n << 165n) | (5n << 153n) | (1n << 128n) | (1n * 10n ** 18n)],
  });
  const depositData = encodeFunctionData({
    abi: GAME_ABI,
    functionName: "deposit",
    args: [10n * 10n ** 18n],
  });

  const sentPayloads: Record<string, unknown>[] = [];
  const createMockProvider = (
    capabilities: Record<string, unknown>,
    options: { rejectSendCalls?: unknown } = {},
  ): Eip1193LikeProvider => ({
    request: async ({ method, params }) => {
      if (method === "eth_accounts") return [ACTOR_A];
      if (method === "eth_chainId") return CHAIN_ID_HEX;
      if (method === "wallet_getCapabilities") return capabilities;
      if (method === "wallet_sendCalls") {
        if (options.rejectSendCalls) throw options.rejectSendCalls;
        sentPayloads.push((params?.[0] ?? {}) as Record<string, unknown>);
        return { id: "batch-001" };
      }
      if (method === "wallet_getCallsStatus") {
        return {
          status: 200,
          receipts: [
            { transactionHash: TX_HASH_1, status: "0x1" },
            { transactionHash: TX_HASH_2, status: "0x1" },
          ],
        };
      }
      throw new Error(`Unexpected method ${method}`);
    },
  });

  for (const actionData of [betPackedData, standingOrderPackedData, depositData]) {
    const calls = buildApproveAndCallEip5792Calls({
      tokenAddress: LINEA_TOKEN_ADDRESS,
      approveData,
      targetAddress: CONTRACT_ADDRESS,
      actionData,
    });
    assert.equal(calls.length, 2);

    // Without paymaster opt-in -> capabilities omitted
    const resNoPm = await trySendEip5792AtomicBatch({
      chainId: CHAIN_ID,
      from: ACTOR_A,
      calls,
      provider: createMockProvider(capsAtomicAndPaymaster),
      paymasterService: null,
    });
    assert.equal(resNoPm.supported, true);
    if (resNoPm.supported) {
      assert.equal(resNoPm.hash, TX_HASH_2);
      assert.equal(resNoPm.paymasterUsed, false);
    }
    assert.equal(sentPayloads[sentPayloads.length - 1]?.capabilities, undefined);

    // With paymaster opt-in + wallet capability -> capabilities.paymasterService attached
    const resWithPm = await trySendEip5792AtomicBatch({
      chainId: CHAIN_ID,
      from: ACTOR_A,
      calls,
      provider: createMockProvider(capsAtomicAndPaymaster),
      paymasterService: { url: "https://paymaster.linea.example/v1" },
    });
    assert.equal(resWithPm.supported, true);
    if (resWithPm.supported) {
      assert.equal(resWithPm.paymasterUsed, true);
    }
    assert.deepEqual(sentPayloads[sentPayloads.length - 1]?.capabilities, {
      paymasterService: { url: "https://paymaster.linea.example/v1" },
    });
  }

  // Paymaster opt-in configured, but wallet does NOT advertise paymasterService -> still sends atomic batch without paymaster
  const resAtomicOnly = await trySendEip5792AtomicBatch({
    chainId: CHAIN_ID,
    from: ACTOR_A,
    calls: buildApproveAndCallEip5792Calls({
      tokenAddress: LINEA_TOKEN_ADDRESS,
      approveData,
      targetAddress: CONTRACT_ADDRESS,
      actionData: betPackedData,
    }),
    provider: createMockProvider(capsAtomicOnly),
    paymasterService: { url: "https://paymaster.linea.example/v1" },
  });
  assert.equal(resAtomicOnly.supported, true);
  if (resAtomicOnly.supported) {
    assert.equal(resAtomicOnly.paymasterUsed, false);
  }
  assert.equal(sentPayloads[sentPayloads.length - 1]?.capabilities, undefined);

  // User rejection must rethrow; non-rejection RPC error falls back cleanly to { supported: false }
  await assert.rejects(
    trySendEip5792AtomicBatch({
      chainId: CHAIN_ID,
      from: ACTOR_A,
      calls: buildApproveAndCallEip5792Calls({
        tokenAddress: LINEA_TOKEN_ADDRESS,
        approveData,
        targetAddress: CONTRACT_ADDRESS,
        actionData: betPackedData,
      }),
      provider: createMockProvider(capsAtomicOnly, { rejectSendCalls: { code: 4001, message: "User rejected" } }),
    }),
  );
  const fallbackRes = await trySendEip5792AtomicBatch({
    chainId: CHAIN_ID,
    from: ACTOR_A,
    calls: buildApproveAndCallEip5792Calls({
      tokenAddress: LINEA_TOKEN_ADDRESS,
      approveData,
      targetAddress: CONTRACT_ADDRESS,
      actionData: betPackedData,
    }),
    provider: createMockProvider(capsAtomicOnly, { rejectSendCalls: new Error("method unsupported") }),
  });
  assert.deepEqual(fallbackRes, { supported: false });
}

async function testT56SessionExecutionTransport() {
  // 1) Privy adapter
  let privyCalls = 0;
  const privyTransport = createPrivySilentSessionTransport({
    readSilentSend: () => async () => {
      privyCalls += 1;
      return TX_HASH_1;
    },
  });
  assert.equal(privyTransport.kind, "privy-embedded");
  assert.equal(privyTransport.isReady(), true);
  assert.equal(await privyTransport.sendTransaction({ to: CONTRACT_ADDRESS }), TX_HASH_1);
  assert.equal(privyCalls, 1);

  // 2) ERC-7715 adapter (active, expired, refresh)
  let permissionValid = true;
  let erc7715Refreshes = 0;
  const erc7715Transport = createErc7715SessionTransport({
    getActivePermission: () =>
      permissionValid
        ? { permissionId: "perm-1", account: ACTOR_A, chainId: CHAIN_ID, expiresAtMs: Date.now() + 60_000 }
        : { permissionId: "perm-1", account: ACTOR_A, chainId: CHAIN_ID, expiresAtMs: Date.now() - 1_000 },
    submitWithPermission: async (perm) => {
      assert.equal(perm.permissionId, "perm-1");
      return TX_HASH_2;
    },
    refreshPermission: async () => {
      erc7715Refreshes += 1;
      permissionValid = true;
    },
  });
  assert.equal(erc7715Transport.kind, "erc7715-session");
  assert.equal(erc7715Transport.isReady(), true);
  assert.equal(await erc7715Transport.sendTransaction({ to: CONTRACT_ADDRESS }), TX_HASH_2);
  permissionValid = false;
  assert.equal(erc7715Transport.isReady(), false);
  await assert.rejects(
    erc7715Transport.sendTransaction({ to: CONTRACT_ADDRESS }),
    Erc7715SessionExpiredError,
  );
  assert.equal(erc7715Transport.isSessionExpiredError?.(new Erc7715SessionExpiredError()), true);

  // 3) Resolver prefers explicit transport over Privy silentSend
  permissionValid = true;
  const resolved = resolveSessionExecutionTransport({
    readSessionTransport: () => erc7715Transport,
    readSilentSend: () => async () => TX_HASH_1,
  });
  assert.equal(resolved?.kind, "erc7715-session");

  // 4) Auto-Miner bet loop runs purely on ERC-7715 SessionExecutionTransport (NO readSilentSend!)
  //    First attempt throws Erc7715SessionExpiredError -> refreshes via transport.refreshSession() -> retries & succeeds!
  let silentCalls = 0;
  let walletCalls = 0;
  const mockClient = {
    getTransactionCount: async () => 5,
    readContract: async () => 0n,
  } as unknown as PublicClient;

  const loopResult = await executeAutoMineBetLoop({
    actorAddress: ACTOR_A,
    autoMineActive: () => true,
    betPendingGraceMs: 10_000,
    betPendingStaleMs: 45_000,
    currentEpoch: 10n,
    currentRoundIndex: 0,
    forceReplacePendingNonceGap: 6,
    getBumpedFees: async () => undefined,
    gasBumpBase: 105n,
    gasBumpReplacementStep: 15n,
    maxBetAttempts: 3,
    networkBackoffInitialMs: 10,
    networkBackoffMaxMs: 50,
    onProgress: () => undefined,
    pendingBetRef: { current: null },
    placeBets: async () => {
      walletCalls += 1;
      return "confirmed";
    },
    placeBetsSilent: async () => {
      silentCalls += 1;
      if (silentCalls === 1) {
        throw new Erc7715SessionExpiredError("ERC-7715 permission expired");
      }
      return "confirmed";
    },
    publicClient: mockClient,
    readSessionTransport: () => erc7715Transport,
    rounds: 1,
    singleAmountRaw: 1n * 10n ** 18n,
    tilesToBet: [1],
    roundCandidateEpochs: [10n],
    effectiveBlocks: 1,
    getRetryDelayMs: () => 10,
  });
  assert.deepEqual(loopResult, { kind: "submitted" });
  assert.equal(erc7715Refreshes, 1, "ERC-7715 transport refreshSession must be invoked on permission expiry");
  assert.equal(silentCalls, 2, "Auto-Miner must retry session execution after transport refresh");
  assert.equal(walletCalls, 0, "Auto-Miner must not fall back to popup wallet write during ERC-7715 refresh");
}

async function testT57LineaPoh() {
  // 1) Default config is OFF (0 network calls)
  const defaultCfg = getLineaPohConfig({});
  assert.equal(defaultCfg.enabled, false);
  assert.equal(defaultCfg.xpMultiplier, 1.25);

  let fetchCount = 0;
  const disabledResult = await checkLineaPohAddress(ACTOR_A, {
    config: defaultCfg,
    fetchImpl: async () => {
      fetchCount += 1;
      return { ok: true, status: 200, text: async () => "true" };
    },
  });
  assert.equal(disabledResult, false);
  assert.equal(fetchCount, 0, "Disabled PoH must make ZERO network requests");

  // Invalid URL disables PoH safely
  assert.equal(
    getLineaPohConfig({ LINEA_POH_ENABLED: "true", LINEA_POH_API_URL: "http://insecure.invalid" }).enabled,
    false,
  );
  assert.equal(
    getLineaPohConfig({ LINEA_POH_ENABLED: "true", LINEA_POH_XP_MULTIPLIER: "1.5" }).xpMultiplier,
    1.5,
  );

  // 2) Payload parser
  assert.equal(parseLineaPohResponse("true"), true);
  assert.equal(parseLineaPohResponse("FALSE"), false);
  assert.equal(parseLineaPohResponse('{"poh":true}'), true);
  assert.equal(parseLineaPohResponse('{"verified":false}'), false);
  assert.equal(parseLineaPohResponse("garbage"), null);

  // 3) Enabled PoH: caching + fail-open behavior
  clearLineaPohCache();
  const enabledCfg = getLineaPohConfig({
    LINEA_POH_ENABLED: "true",
    LINEA_POH_API_URL: "https://poh-api.linea.invalid/poh/v2",
  });
  assert.equal(enabledCfg.enabled, true);

  let apiCalls = 0;
  const mockPohFetch = async (url: string) => {
    apiCalls += 1;
    if (url.toLowerCase().endsWith(ACTOR_A.toLowerCase())) {
      return { ok: true, status: 200, text: async () => "true" };
    }
    throw new Error("PoH API network outage");
  };

  const set1 = await resolveLineaPohStatuses([ACTOR_A, ACTOR_B], {
    config: enabledCfg,
    fetchImpl: mockPohFetch,
    now: 100_000,
  });
  assert.equal(set1.has(ACTOR_A.toLowerCase()), true, "Verified human address must be marked true");
  assert.equal(set1.has(ACTOR_B.toLowerCase()), false, "Outage must fail-open to false");
  assert.equal(apiCalls, 2);

  // Second call within TTL hits cache -> 0 additional fetches
  const set2 = await resolveLineaPohStatuses([ACTOR_A, ACTOR_B], {
    config: enabledCfg,
    fetchImpl: mockPohFetch,
    now: 105_000,
  });
  assert.equal(set2.has(ACTOR_A.toLowerCase()), true);
  assert.equal(apiCalls, 2, "Cached PoH results must avoid redundant upstream fetches");

  // 4) Season XP anti-Sybil multiplier + Verified User Transactions metric
  const epochs = {
    "1": { winningTile: 3, totalPool: "200", rewardPool: "188", isDailyJackpot: false, isWeeklyJackpot: false },
  };
  const bets = [
    {
      epoch: "1",
      user: ACTOR_A,
      tileIds: [3],
      amounts: ["100"],
      totalAmount: "100",
      totalAmountNum: 100,
      txHash: TX_HASH_1,
      blockNumber: "100",
      logIndex: "0",
    },
    {
      epoch: "1",
      user: ACTOR_A,
      tileIds: [4],
      amounts: ["100"],
      totalAmount: "100",
      totalAmountNum: 100,
      txHash: TX_HASH_2,
      blockNumber: "101",
      logIndex: "0",
    },
    {
      epoch: "1",
      user: ACTOR_B,
      tileIds: [3],
      amounts: ["200"],
      totalAmount: "200",
      totalAmountNum: 200,
      txHash: TX_HASH_3,
      blockNumber: "102",
      logIndex: "0",
    },
  ];
  const baseBoard = computeSeasonXpBoard({ epochs, bets });
  assert.equal(baseBoard.pohMetrics.enabled, false);
  assert.equal(baseBoard.pohMetrics.verifiedUserTransactions, 0);
  assert.equal(baseBoard.pohMetrics.totalUserTransactions, 3);
  const baseUserA = baseBoard.allMiners.find((m) => m.address.toLowerCase() === ACTOR_A.toLowerCase())!;
  const baseUserB = baseBoard.allMiners.find((m) => m.address.toLowerCase() === ACTOR_B.toLowerCase())!;
  assert.equal(baseUserA.xp, baseUserB.xp, "Equal stake/wins without PoH must yield equal XP");

  const pohBoard = computeSeasonXpBoard({
    epochs,
    bets,
    verifiedHumanAddresses: new Set([ACTOR_A.toLowerCase()]),
    pohEnabled: true,
    pohXpMultiplier: 1.25,
  });
  const pohUserA = pohBoard.allMiners.find((m) => m.address.toLowerCase() === ACTOR_A.toLowerCase())!;
  const pohUserB = pohBoard.allMiners.find((m) => m.address.toLowerCase() === ACTOR_B.toLowerCase())!;
  assert.equal(pohUserA.verifiedHuman, true);
  assert.equal(pohUserA.pohMultiplier, 1.25);
  assert.equal(pohUserA.xp, Math.round(baseUserA.xp * 1.25));
  assert.equal(pohUserB.verifiedHuman, undefined);
  assert.equal(pohUserB.xp, baseUserB.xp);
  assert.deepEqual(pohBoard.pohMetrics, {
    enabled: true,
    xpMultiplier: 1.25,
    verifiedMiners: 1,
    totalMiners: 2,
    verifiedUserTransactions: 2,
    totalUserTransactions: 3,
    verifiedTxSharePct: 66.67,
  });

  // 5) Isolated temp DB integration check via getSharedSeasonXpBoard
  const tempDir = mkdtempSync(join(tmpdir(), "lore-wave4-poh-"));
  const prevDbPath = process.env.LORE_DB_PATH;
  const prevPohEnabled = process.env.LINEA_POH_ENABLED;
  const prevPohUrl = process.env.LINEA_POH_API_URL;
  const origFetch = globalThis.fetch;
  let dbModule: { closeDatabaseGracefully: () => void } | null = null;
  try {
    process.env.LORE_DB_PATH = join(tempDir, "wave4.sqlite");
    delete process.env.LINEA_POH_ENABLED;
    const storage = await import("../server/storage");
    dbModule = await import("../server/db");
    const boardCache = await import("../app/api/_lib/seasonXpBoardCache");

    storage.upsertEpochMap(epochs);
    storage.upsertBets(bets);

    let liveFetchCount = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      liveFetchCount += 1;
      const url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
      const isA = url.toLowerCase().endsWith(ACTOR_A.toLowerCase());
      return new Response(isA ? "true" : "false", { status: 200 });
    }) as typeof fetch;

    boardCache.invalidateSharedSeasonXpBoardCache();
    clearLineaPohCache();
    const offBoard = await boardCache.getSharedSeasonXpBoard("rev-off", 200_000, { forceFresh: true });
    assert.equal(liveFetchCount, 0, "Shared board must make 0 PoH fetches when LINEA_POH_ENABLED is off");
    assert.equal(offBoard.pohMetrics.enabled, false);

    process.env.LINEA_POH_ENABLED = "true";
    process.env.LINEA_POH_API_URL = "https://poh-api.linea.invalid/poh/v2";
    boardCache.invalidateSharedSeasonXpBoardCache();
    clearLineaPohCache();
    const onBoard = await boardCache.getSharedSeasonXpBoard("rev-on", 200_001, { forceFresh: true });
    assert.equal(liveFetchCount, 2, "Shared board must fetch PoH statuses when enabled");
    assert.equal(onBoard.pohMetrics.enabled, true);
    assert.equal(onBoard.pohMetrics.verifiedUserTransactions, 2);
    assert.equal(onBoard.userSummaryByWallet.get(ACTOR_A.toLowerCase())?.verifiedHuman, true);
  } finally {
    globalThis.fetch = origFetch;
    if (prevPohEnabled === undefined) delete process.env.LINEA_POH_ENABLED;
    else process.env.LINEA_POH_ENABLED = prevPohEnabled;
    if (prevPohUrl === undefined) delete process.env.LINEA_POH_API_URL;
    else process.env.LINEA_POH_API_URL = prevPohUrl;
    if (prevDbPath === undefined) delete process.env.LORE_DB_PATH;
    else process.env.LORE_DB_PATH = prevDbPath;
    dbModule?.closeDatabaseGracefully();
    rmSync(tempDir, { recursive: true, force: true });
  }

  // 6) UI badge render verification (Leaderboards)
  const lbMarkupWithBadge = renderToStaticMarkup(
    React.createElement(Leaderboards, {
      data: {
        biggestSingleWin: [
          { rank: 1, address: ACTOR_A, name: "Alice", verifiedHuman: true, value: "500 LINEA", valueNum: 500 },
          { rank: 2, address: ACTOR_B, value: "100 LINEA", valueNum: 100 },
        ],
        luckiest: [],
        oneTileWonder: [],
        mostWins: [],
        whales: [],
        underdog: [],
        luckyTile: [],
      },
      loading: false,
      error: null,
      refetch: () => undefined,
      walletAddress: ACTOR_A,
    }),
  );
  assert.match(lbMarkupWithBadge, /Verified Human/, "Leaderboards UI must render Verified Human badge when verifiedHuman=true");

  const lbMarkupWithoutBadge = renderToStaticMarkup(
    React.createElement(Leaderboards, {
      data: {
        biggestSingleWin: [{ rank: 1, address: ACTOR_B, value: "100 LINEA", valueNum: 100 }],
        luckiest: [],
        oneTileWonder: [],
        mostWins: [],
        whales: [],
        underdog: [],
        luckyTile: [],
      },
      loading: false,
      error: null,
      refetch: () => undefined,
    }),
  );
  assert.doesNotMatch(lbMarkupWithoutBadge, /Verified Human/, "Leaderboards UI must not show Verified Human badge when unset");
}

async function main() {
  await testT55Eip5792AndPaymaster();
  await testT56SessionExecutionTransport();
  await testT57LineaPoh();
  console.log(
    JSON.stringify({
      status: "passed",
      test: "wave4-ecosystem",
      verifiedTasks: ["T-55", "T-56", "T-57"],
    }),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import { encodeFunctionData, parseGwei, toHex, type Address, type Hex } from "viem";
import {
  assertKeeperFeeBudget,
  assertNormalFeeBudget,
  getKeeperFeeOverrides,
  getLineaFeeOverrides,
  MAX_EIP7825_TX_GAS,
} from "../app/lib/lineaFees";
import { getBufferedMiningGasLimit } from "../app/lib/miningGasPolicy";
import {
  resetEip5792CapabilitiesCache,
  trySendEip5792AtomicBatch,
  type Eip1193LikeProvider,
} from "../app/lib/eip5792Batch";
import { EoaNonceLockError } from "../app/lib/eoaNonceLock";
import { PendingMiningTxSafetyError } from "../app/lib/miningTxPath";
import { isRetryableError } from "../app/hooks/useMining.shared";
import {
  createAutoMineLoopState,
  reduceAutoMineLoopEvent,
} from "../app/lib/mining/autoMineLoopModel";
import {
  clearBlockhashWindowCache,
  EIP2935_BLOCKHASH_WINDOW,
  EIP2935_HISTORY_STORAGE_ADDRESS,
  LEGACY_BLOCKHASH_WINDOW,
  resolveActiveBlockhashWindow,
} from "../app/lib/eip2935BlockhashWindow";
import { ensureExpiredEpochReadyForBet, type DormantEpochWakeupClient } from "../app/lib/mining/dormantEpochWakeup";
import {
  issueChatSession,
  readChatSession,
  resetRevokedChatSessionsForTest,
  revokeChatSession,
} from "../app/api/_lib/chatSession";
import { getClientIdentity } from "../app/api/_lib/clientIdentity";
import { APP_CHAIN_ID, CONTRACT_ADDRESS, GAME_ABI, LINEA_TOKEN_ADDRESS, TOKEN_ABI } from "../app/lib/constants";

const ACTOR_A = "0x1111111111111111111111111111111111111111" as Address;
const TX_HASH_1 = `0x${"a".repeat(64)}` as Hex;

function testEip7825CapAndLineaPriorityFloors() {
  assert.equal(MAX_EIP7825_TX_GAS, 16_000_000n);
  assert.equal(
    getBufferedMiningGasLimit(15_900_000n, 100_000n, 500_000n),
    16_000_000n,
    "buffered gas limit must clamp at EIP-7825 16M cap",
  );

  const validFees = { maxFeePerGas: parseGwei("0.05"), maxPriorityFeePerGas: parseGwei("0.01") };
  assert.throws(
    () => assertNormalFeeBudget(validFees, 16_000_001n, 59144),
    /eip7825/i,
  );
  assert.throws(
    () => assertKeeperFeeBudget(validFees, 16_000_001n, 59144, "keeper"),
    /eip7825/i,
  );

  // Sepolia fallback keeps 0.01 gwei floor, whereas trustQuotedPriority respects 0.002 gwei
  const sepoliaDefault = getLineaFeeOverrides(
    { maxFeePerGas: parseGwei("0.05"), maxPriorityFeePerGas: parseGwei("0.002") },
    59141,
  );
  assert.equal(sepoliaDefault?.maxPriorityFeePerGas, parseGwei("0.01"));

  const sepoliaQuoted = getLineaFeeOverrides(
    { maxFeePerGas: parseGwei("0.05"), maxPriorityFeePerGas: parseGwei("0.002") },
    59141,
    100n,
    100n,
    { trustQuotedPriority: true },
  );
  assert.equal(sepoliaQuoted?.maxPriorityFeePerGas, parseGwei("0.002"));

  // Mainnet keeper floor lowered to 0.001 gwei
  const mainnetKeeper = getKeeperFeeOverrides(
    { maxFeePerGas: parseGwei("0.05"), maxPriorityFeePerGas: parseGwei("0.001") },
    59144,
    100n,
    100n,
  );
  assert.equal(mainnetKeeper?.maxPriorityFeePerGas, parseGwei("0.001"));
}

async function testEip5792CacheAndVersions() {
  resetEip5792CapabilitiesCache();
  const chainIdHex = toHex(APP_CHAIN_ID);
  const sentPayloads: Record<string, unknown>[] = [];
  let capabilityCalls = 0;

  const calls = [
    {
      to: LINEA_TOKEN_ADDRESS,
      data: encodeFunctionData({ abi: TOKEN_ABI, functionName: "approve", args: [CONTRACT_ADDRESS, 100n] }),
    },
    {
      to: CONTRACT_ADDRESS,
      data: encodeFunctionData({ abi: GAME_ABI, functionName: "betPacked", args: [1n] }),
    },
  ];

  const v2Provider: Eip1193LikeProvider = {
    async request({ method, params }) {
      if (method === "eth_accounts") return [ACTOR_A];
      if (method === "eth_chainId") return chainIdHex;
      if (method === "wallet_getCapabilities") {
        capabilityCalls += 1;
        return { [chainIdHex]: { atomic: { status: "supported" } } };
      }
      if (method === "wallet_sendCalls") {
        sentPayloads.push((params?.[0] ?? {}) as Record<string, unknown>);
        return { id: "batch-v2" };
      }
      if (method === "wallet_getCallsStatus") {
        return { status: 200, receipts: [{ transactionHash: TX_HASH_1, status: "0x1" }] };
      }
      throw new Error(`Unexpected method: ${method}`);
    },
  };

  await trySendEip5792AtomicBatch({ chainId: APP_CHAIN_ID, from: ACTOR_A, calls, provider: v2Provider, paymasterService: null });
  await trySendEip5792AtomicBatch({ chainId: APP_CHAIN_ID, from: ACTOR_A, calls, provider: v2Provider, paymasterService: null });
  assert.equal(capabilityCalls, 1, "wallet_getCapabilities must be cached per provider+chain+account");
  assert.equal(sentPayloads[0]?.version, "2.0.0");
  assert.equal(sentPayloads[0]?.atomicRequired, true);

  const v1Payloads: Record<string, unknown>[] = [];
  const v1Provider: Eip1193LikeProvider = {
    async request({ method, params }) {
      if (method === "eth_accounts") return [ACTOR_A];
      if (method === "eth_chainId") return chainIdHex;
      if (method === "wallet_getCapabilities") {
        return { [chainIdHex]: { atomicBatch: { supported: true } } };
      }
      if (method === "wallet_sendCalls") {
        v1Payloads.push((params?.[0] ?? {}) as Record<string, unknown>);
        return { id: "batch-v1" };
      }
      if (method === "wallet_getCallsStatus") {
        return { status: "CONFIRMED", receipts: [{ transactionHash: TX_HASH_1, status: 1 }] };
      }
      throw new Error(`Unexpected method: ${method}`);
    },
  };

  const v1Res = await trySendEip5792AtomicBatch({ chainId: APP_CHAIN_ID, from: ACTOR_A, calls, provider: v1Provider, paymasterService: null });
  assert.equal(v1Res.supported, true);
  assert.equal(v1Payloads[0]?.version, "1.0");
  assert.equal("atomicRequired" in (v1Payloads[0] ?? {}), false, "v1 atomicBatch must omit v2 atomicRequired field");
}

function testAutoMineModelAndRetryableContention() {
  const initial = createAutoMineLoopState({ rounds: 5, startRoundIndex: 0, restoredLastEpoch: 41n });
  const afterSkip = reduceAutoMineLoopEvent(initial, { type: "round-epoch-ended", liveEpoch: 42n });
  assert.equal(afterSkip.roundIndex, 0, "round-epoch-ended must not burn a requested round");
  assert.equal(afterSkip.lastPlacedEpoch, 42n);
  assert.equal(afterSkip.sessionCheckpoint?.nextRoundIndex, 0);

  assert.equal(isRetryableError(new EoaNonceLockError("contended")), true);
  assert.equal(
    isRetryableError(new PendingMiningTxSafetyError("Another tab is already reserving a mining tx for this actor.")),
    true,
  );
  assert.equal(
    isRetryableError(new PendingMiningTxSafetyError("Corrupted local pending state; manual reconciliation is required.")),
    false,
  );
}

function testChatSessionRevocation() {
  const prevSecret = process.env.CHAT_AUTH_SECRET;
  process.env.CHAT_AUTH_SECRET = "wave5-test-chat-secret-at-least-32-chars!!";
  resetRevokedChatSessionsForTest();
  try {
    const res = NextResponse.json({ ok: true });
    const exp = issueChatSession(res, ACTOR_A);
    assert.ok(typeof exp === "number" && exp > Date.now());
    const cookieVal = res.cookies.get("lore_chat_session")?.value;
    assert.ok(cookieVal);

    const req = new NextRequest("http://localhost:3000/api/chat/auth", {
      headers: { cookie: `lore_chat_session=${cookieVal}` },
    });
    const sessionBefore = readChatSession(req);
    assert.equal(sessionBefore?.address, ACTOR_A.toLowerCase());
    assert.ok(sessionBefore?.jti);

    assert.equal(revokeChatSession(req), true);
    assert.equal(readChatSession(req), null, "revoked chat session token must immediately fail readChatSession");
  } finally {
    resetRevokedChatSessionsForTest();
    if (prevSecret === undefined) delete process.env.CHAT_AUTH_SECRET;
    else process.env.CHAT_AUTH_SECRET = prevSecret;
  }
}

function testClientIdentityXffBeforeXRealIp() {
  const prevTrust = process.env.TRUST_PROXY_HEADERS;
  const prevSecret = process.env.TRUST_PROXY_SECRET;
  const prevHeader = process.env.TRUST_PROXY_IP_HEADER;
  process.env.TRUST_PROXY_HEADERS = "1";
  process.env.TRUST_PROXY_SECRET = "wave5-proxy-secret-min-32-characters-long!";
  delete process.env.TRUST_PROXY_IP_HEADER;
  try {
    const req = new Request("http://localhost:3000/api/chat/messages", {
      headers: {
        "x-lore-proxy-secret": process.env.TRUST_PROXY_SECRET,
        "x-real-ip": "10.0.0.99",
        "x-forwarded-for": "198.51.100.1, 203.0.113.42",
      },
    });
    const identity = getClientIdentity(req);
    assert.equal(identity.weak, false);
    assert.equal(identity.key, "xff:203.0.113.42");
  } finally {
    if (prevTrust === undefined) delete process.env.TRUST_PROXY_HEADERS;
    else process.env.TRUST_PROXY_HEADERS = prevTrust;
    if (prevSecret === undefined) delete process.env.TRUST_PROXY_SECRET;
    else process.env.TRUST_PROXY_SECRET = prevSecret;
    if (prevHeader === undefined) delete process.env.TRUST_PROXY_IP_HEADER;
    else process.env.TRUST_PROXY_IP_HEADER = prevHeader;
  }
}

async function testDynamicEip2935WindowInWakeup() {
  clearBlockhashWindowCache();
  const targetBlock = 1_000n;
  const headBlock = 1_500n; // 500 blocks > legacy 255n, <= EIP-2935 8191n

  const eip2935Client = {
    async getCode({ address }: { address: `0x${string}` }) {
      return address.toLowerCase() === EIP2935_HISTORY_STORAGE_ADDRESS.toLowerCase() ? "0x6001" : "0x";
    },
    async call() {
      return { data: `0x${"f".repeat(64)}` };
    },
    async getBlockNumber() {
      return headBlock;
    },
    async readContract({ functionName }: { functionName: string }) {
      if (functionName === "currentEpoch") return 41n;
      if (functionName === "epochEndBlock") return targetBlock - 1n;
      if (functionName === "isSoloStandingPaused") return false;
      if (functionName === "epochs") return [100n, 0n, 0n, 0n, targetBlock, 0n, false, false];
      throw new Error(`Unexpected readContract: ${functionName}`);
    },
  };

  assert.equal(
    await resolveActiveBlockhashWindow(eip2935Client, { chainId: APP_CHAIN_ID, targetBlock }),
    EIP2935_BLOCKHASH_WINDOW,
  );

  // At +500 blocks with EIP-2935 active, wakeup must NOT send commitResolve (returns cleanly without actor/write)
  const observed = await ensureExpiredEpochReadyForBet({
    mode: "wallet",
    expectedEpoch: 42n,
    client: eip2935Client as unknown as DormantEpochWakeupClient,
    agreementClients: null,
    getActorAddress: () => null,
    getBumpedFees: async () => undefined,
    assertNativeGasBalance: async () => undefined,
    waitReceipt: async () => "confirmed",
  });
  assert.equal(observed, 41n);

  clearBlockhashWindowCache();
  const legacyClient = {
    ...eip2935Client,
    async getCode() {
      return "0x";
    },
  };
  assert.equal(
    await resolveActiveBlockhashWindow(legacyClient, { chainId: APP_CHAIN_ID, targetBlock }),
    LEGACY_BLOCKHASH_WINDOW,
  );
  // At +500 blocks with legacy 255 window, it attempts dormant wakeup and fails on missing actor
  await assert.rejects(
    () =>
      ensureExpiredEpochReadyForBet({
        mode: "wallet",
        expectedEpoch: 42n,
        client: legacyClient as unknown as DormantEpochWakeupClient,
        agreementClients: null,
        getActorAddress: () => null,
        getBumpedFees: async () => undefined,
        assertNativeGasBalance: async () => undefined,
        waitReceipt: async () => "confirmed",
      }),
    /Wallet actor is unavailable before dormant round wakeup/,
  );
}

function testWave5SourceInvariants() {
  const sseSource = readFileSync("app/api/live-stream/route.ts", "utf8");
  assert.match(sseSource, /MAX_CONCURRENT_SSE_STREAMS_PER_CLIENT\s*=\s*3\b/);

  const timingSource = readFileSync("app/hooks/useMiningEpochTiming.ts", "utf8");
  assert.match(timingSource, /EXTERNAL_RESOLVE_GRACE_MAX_MS\s*=\s*3_000\b/);

  const standardBetSource = readFileSync("app/hooks/useMiningStandardBetPath.ts", "utf8");
  assert.match(standardBetSource, /functionName:\s*"reinvestPacked"/);
  assert.match(standardBetSource, /releasePendingMiningActorLock\(APP_CHAIN_ID,\s*actor\)/);
  assert.match(standardBetSource, /onBetStageChange\?\.\("preparing",\s*null\)/);

  const vaultSource = readFileSync("app/hooks/useVaultAndStandingOrder.ts", "utf8");
  assert.doesNotMatch(vaultSource, /canTryExactDepositPermit/);
  assert.match(vaultSource, /canTryDepositPermit/);

  const chatMsgSource = readFileSync("app/api/chat/messages/route.ts", "utf8");
  assert.match(chatMsgSource, /persistedSenderAvatar\s*=\s*externalizeMessageAvatar/);

  const bootstrapSource = readFileSync("app/api/bootstrap-resolve/route.ts", "utf8");
  assert.doesNotMatch(bootstrapSource, /recordLineaEstimateGasShadow/);
  assert.match(bootstrapSource, /resolveActiveBlockhashWindow/);
}

async function main() {
  testEip7825CapAndLineaPriorityFloors();
  await testEip5792CacheAndVersions();
  testAutoMineModelAndRetryableContention();
  testChatSessionRevocation();
  testClientIdentityXffBeforeXRealIp();
  await testDynamicEip2935WindowInWakeup();
  testWave5SourceInvariants();
  console.log("test-wave5-web3-security: PASS (7 suites)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

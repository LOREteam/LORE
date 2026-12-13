import "dotenv/config";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  fallback,
  formatUnits,
  getAddress,
  http,
  keccak256,
  parseTransaction,
  toHex,
  webSocket,
} from "viem";
import type { Abi, Hex, PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  LEGACY_BLOCKHASH_WINDOW,
  resolveActiveBlockhashWindow,
  type BlockhashWindowProbeClient,
} from "./app/lib/eip2935BlockhashWindow";
import { estimateLineaGasAndFees } from "./app/lib/lineaEstimateGasShadow";
import { sanitizeSentryPayload } from "./app/lib/sentrySanitize";
import {
  assertKeeperFeeBudget,
  getKeeperDailyBudgetPolicy,
  getKeeperFeeFieldCaps,
  getKeeperFeeOverrides,
  getLineaTransactionFeePolicyCaps,
  summarizeLineaGasTelemetry,
} from "./app/lib/lineaFees";
import {
  getConfiguredContractAddress,
  getConfiguredLineaNetwork,
  getDefaultLineaRpcs,
  getLineaChain,
  getPreferredLineaRpcs,
  getStableLineaReadRpcs,
} from "./config/publicConfig";
import { GAME_ABI, RESOLVE_ABI } from "./config/abi";
import {
  assertProductionRuntimeConfig,
  parseRequiredRuntimeFinalityBlocks,
} from "./config/productionRuntime";
import {
  installDbProcessShutdownHandlers,
} from "./server/db";
import {
  acquireExpiringLock,
  getActiveStandingOrdersForEpoch,
  getMetaBigInt,
  getMetaJsonStrict,
  releaseExpiringLock,
  reserveKeeperDailyBudget,
  setMetaJson,
} from "./server/storage";
import {
  assertKeeperReceiptFinality,
  assertKeeperSignedTransactionIntegrity,
  fingerprintKeeperEligibility,
  fingerprintKeeperNonce,
  fingerprintKeeperReceipt,
  KeeperRpcAgreementError,
  readWithExactKeeperRpcAgreement,
  selectKeeperAgreementRpcUrls,
  type KeeperCanonicalBlockObservation,
  type KeeperEligibilityObservation,
  type KeeperNonceObservation,
  type KeeperReceiptObservation,
} from "./server/keeperSigningSafety";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const APP_NETWORK = getConfiguredLineaNetwork();
const APP_CHAIN = getLineaChain(APP_NETWORK);
const DEFAULT_RPC_URL = getDefaultLineaRpcs(APP_NETWORK)[0];
const DEFAULT_CONTRACT = getConfiguredContractAddress(
  process.env.KEEPER_CONTRACT_ADDRESS ??
    process.env.NEXT_PUBLIC_CONTRACT_ADDRESS,
  APP_NETWORK,
);
const ALERT_BOT_TOKEN = process.env.ALERT_TELEGRAM_BOT_TOKEN ?? "";
const ALERT_CHAT_ID = process.env.ALERT_TELEGRAM_CHAT_ID ?? "";
const ALERT_THREAD_ID = process.env.ALERT_TELEGRAM_THREAD_ID ?? "";
const ALERT_PREFIX = process.env.ALERT_PREFIX ?? "LORE Keeper";
const ALERT_REQUEST_TIMEOUT_MS = 10_000;
const MAX_ALERT_RESPONSE_BYTES = 64 * 1024;
const ALERT_CONTENT_LENGTH_RE = /^(?:0|[1-9]\d{0,15})$/;
const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const PENDING_RESOLVE_REVERT_RETRY_MS = (() => {
  const raw = Number(process.env.PENDING_RESOLVE_REVERT_RETRY_MS ?? "300000");
  if (Number.isFinite(raw) && raw > 0) return raw;
  if (process.env.PENDING_RESOLVE_REVERT_RETRY_MS !== undefined)
    console.warn(`[keeper] Invalid PENDING_RESOLVE_REVERT_RETRY_MS="${process.env.PENDING_RESOLVE_REVERT_RETRY_MS}", defaulting to 300000`);
  return 300_000;
})();
const NORMAL_MAX_FEE_BUMP_PERCENT = 115n;
const NORMAL_PRIORITY_BUMP_PERCENT = 100n;
const GAS_LIMIT_MARGIN_PERCENT = 120n;
const KEEPER_DAILY_BUDGET_POLICY = getKeeperDailyBudgetPolicy(APP_CHAIN.id);
const KEEPER_SINGLE_TX_MAX_COST_WEI =
  getLineaTransactionFeePolicyCaps(APP_CHAIN.id).maxKeeperCostPerTransactionWei;
const KEEPER_FEE_FIELD_CAPS = getKeeperFeeFieldCaps(APP_CHAIN.id);
const MAX_AGREED_HEAD_DRIFT_BLOCKS = 4n;
const STALE_PENDING_CLEAR_GRACE_MS = 30_000;
const PENDING_RESOLVE_REBROADCAST_INTERVAL_MS = 15_000;
const HASH_RE = /^0x[a-fA-F0-9]{64}$/;
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const SERIALIZED_TRANSACTION_RE = /^0x(?:[a-fA-F0-9]{2})+$/;
const MAX_SERIALIZED_TRANSACTION_LENGTH = 256 * 1024;

// V11.1 1-tx resolve: active returning bets auto-resolve the expired funded epoch
// when targeting the next epoch; the keeper waits a 12s grace window as fallback
// so idle tails still finalize promptly without fighting active player/auto-miner bets.
const GRACE_SECONDS = (() => {
  const raw = Number(process.env.LAST_BET_GRACE_SECONDS ?? process.env.KEEPER_GRACE_SECONDS ?? "12");
  if (!Number.isFinite(raw) || raw < 0 || raw > 60) {
    console.warn(`[keeper] GRACE_SECONDS=${raw} out of range [0..60], defaulting to 0`);
    return 0;
  }
  return Math.floor(raw);
})();
const ALERT_COOLDOWN_MS = (() => {
  const raw = Number(process.env.ALERT_COOLDOWN_MS ?? "300000");
  return Number.isFinite(raw) && raw > 0 ? raw : 300_000;
})();

function extractFeeOverrideFields(fees: Record<string, unknown> | null | undefined) {
  if (!fees) return {};
  const f = fees as { gasPrice?: bigint; maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint };
  if (f.gasPrice !== undefined) return { gasPrice: f.gasPrice };
  if (f.maxFeePerGas !== undefined) {
    // EIP-1559 requires both fields; default priority to 10% of maxFee if absent
    const priority = f.maxPriorityFeePerGas ?? f.maxFeePerGas / 10n;
    return { maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: priority };
  }
  return {};
}

const ABI = RESOLVE_ABI;
const GET_LIVE_SNAPSHOT_ABI = [
  {
    inputs: [],
    name: "getLiveSnapshot",
    outputs: [{ internalType: "uint256[51]", name: "snap", type: "uint256[51]" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

const BOOTSTRAP_RESOLVE_LOCK_NAME = "_internal/bootstrapResolveLock";
const BOT_RESOLVE_LOCK_OWNER = "bot-keeper";
const BOOTSTRAP_RESOLVE_LOCK_TTL_MS = 60_000;
const BOOTSTRAP_PENDING_RESOLVE_META_KEY = "bootstrap:pendingResolve:v1";
const UNBOUND_NONCE_SELF_HEAL_AFTER_MS = 45_000;
const EMPTY_STANDING_INDEXER_MAX_LAG_BLOCKS = 15n;

type ResolveActionName = "resolveEpoch" | "commitResolve" | "revealResolve" | "recommitResolve";
const DEFAULT_RESOLVE_ACTION: ResolveActionName = "resolveEpoch";
const VALID_RESOLVE_ACTIONS = new Set<ResolveActionName>([
  "resolveEpoch",
  "commitResolve",
  "revealResolve",
  "recommitResolve",
]);

const MAX_PENDING_RESOLVE_FEE_BUMPS = 2;
const PENDING_RESOLVE_FEE_BUMP_AFTER_MS = 60_000;
const PENDING_RESOLVE_FEE_BUMP_PERCENT = 120n;

type PendingResolve = {
  epoch: bigint;
  action?: ResolveActionName;
  signer: `0x${string}`;
  hash: `0x${string}`;
  nonce: number;
  serializedTransaction: Hex;
  submittedAt: number;
  lastBroadcastAt?: number;
  retryAt?: number;
  feeBumpCount?: number;
};

type StoredPendingResolve = Omit<PendingResolve, "epoch"> & { epoch: string };

type KeeperPublicClient = ReturnType<typeof createPublicClient>;
type KeeperAgreementClients = readonly [KeeperPublicClient, KeeperPublicClient];

const alertCooldowns = new Map<string, number>();
const PENDING_RESOLVE_META_KEY = "bot:pendingResolve";

function isStoredPendingResolve(value: unknown): value is StoredPendingResolve {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<StoredPendingResolve>;
  const optionalTimes = [record.lastBroadcastAt, record.retryAt];
  return (
    typeof record.epoch === "string" &&
    /^(?:0|[1-9]\d*)$/.test(record.epoch) &&
    (record.action === undefined || VALID_RESOLVE_ACTIONS.has(record.action)) &&
    typeof record.signer === "string" &&
    ADDRESS_RE.test(record.signer) &&
    typeof record.hash === "string" &&
    HASH_RE.test(record.hash) &&
    typeof record.serializedTransaction === "string" &&
    record.serializedTransaction.length <= MAX_SERIALIZED_TRANSACTION_LENGTH &&
    SERIALIZED_TRANSACTION_RE.test(record.serializedTransaction) &&
    typeof record.nonce === "number" &&
    Number.isSafeInteger(record.nonce) &&
    record.nonce >= 0 &&
    typeof record.submittedAt === "number" &&
    Number.isSafeInteger(record.submittedAt) &&
    record.submittedAt > 0 &&
    optionalTimes.every((time) =>
      time === undefined ||
      (typeof time === "number" && Number.isSafeInteger(time) && time > 0)
    ) &&
    (record.feeBumpCount === undefined ||
      (typeof record.feeBumpCount === "number" &&
        Number.isSafeInteger(record.feeBumpCount) &&
        record.feeBumpCount >= 0 &&
        record.feeBumpCount <= MAX_PENDING_RESOLVE_FEE_BUMPS))
  );
}

function describeKeeperError(error: unknown, maxLength = 220) {
  const message = error instanceof Error ? error.message : String(error ?? "unknown error");
  return String(sanitizeSentryPayload(message)).slice(0, maxLength);
}

async function readBoundedAlertResponseText(response: Response) {
  const contentLength = parseAlertContentLengthHeader(response.headers.get("content-length"));
  if (contentLength !== null && contentLength > MAX_ALERT_RESPONSE_BYTES) {
    throw new Error("alert response body too large");
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let totalBytes = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_ALERT_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error("alert response body too large");
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  return text;
}

function parseAlertContentLengthHeader(value: string | null) {
  if (value == null || value === "") return null;
  if (!ALERT_CONTENT_LENGTH_RE.test(value)) throw new Error("alert response has invalid content-length");
  const parsed = BigInt(value);
  if (parsed > MAX_SAFE_INTEGER_BIGINT) throw new Error("alert response has invalid content-length");
  return Number(parsed);
}

function savePendingResolve(value: PendingResolve | null): PendingResolve | null {
  setMetaJson(PENDING_RESOLVE_META_KEY, value ? { ...value, epoch: value.epoch.toString() } : null);
  return value;
}

function expectedResolveData(epoch: bigint, action: ResolveActionName = DEFAULT_RESOLVE_ACTION) {
  return encodeFunctionData({
    abi: ABI,
    functionName: action,
    args: [epoch],
  });
}

const MIN_PENDING_RESOLVE_REVERT_RETRY_MS = 15_000;
const revertAttemptByEpoch = new Map<string, number>();

function computeRevertRetryDelayMs(epochKey: string) {
  const attempt = (revertAttemptByEpoch.get(epochKey) ?? 0) + 1;
  revertAttemptByEpoch.set(epochKey, attempt);
  if (revertAttemptByEpoch.size > 64) {
    const oldest = revertAttemptByEpoch.keys().next().value;
    if (oldest !== undefined) revertAttemptByEpoch.delete(oldest);
  }
  const exponentialDelay = MIN_PENDING_RESOLVE_REVERT_RETRY_MS * (2 ** Math.min(attempt - 1, 5));
  return Math.min(PENDING_RESOLVE_REVERT_RETRY_MS, exponentialDelay);
}

function assertPendingResolveIntegrity(
  pending: PendingResolve,
  expectedSigner: `0x${string}`,
  contractAddress: `0x${string}`,
) {
  return assertKeeperSignedTransactionIntegrity(pending, {
    chainId: APP_CHAIN.id,
    signer: expectedSigner,
    to: contractAddress,
    data: expectedResolveData(pending.epoch, pending.action ?? DEFAULT_RESOLVE_ACTION),
    maxCostWei: KEEPER_SINGLE_TX_MAX_COST_WEI,
  });
}

type V11ResolveStep =
  | ResolveActionName
  | "wait_reveal"
  | "already_resolved"
  | "solo_standing_paused";

async function readAgreedPinnedHeadBlock(
  publicClients: KeeperAgreementClients,
  label: string,
): Promise<bigint> {
  const [head0, head1] = await Promise.all([
    publicClients[0].getBlockNumber(),
    publicClients[1].getBlockNumber(),
  ]);
  const diff = head0 >= head1 ? head0 - head1 : head1 - head0;
  if (diff > MAX_AGREED_HEAD_DRIFT_BLOCKS) {
    throw new KeeperRpcAgreementError(`${label}_head_drift`);
  }
  return head0 < head1 ? head0 : head1;
}

async function readKeeperResolveStepAtBlock(
  publicClient: KeeperPublicClient,
  contractAddress: `0x${string}`,
  epoch: bigint,
  pinnedBlock: bigint,
): Promise<{ step: V11ResolveStep; revealBlock: bigint; headBlock: bigint }> {
  let epochData: readonly [bigint, bigint, bigint, bigint, bigint, number, boolean, boolean, boolean, boolean, `0x${string}`, bigint];
  let epochEndBlockRaw: bigint | number;
  let soloPausedRaw: boolean;
  try {
    const results = await publicClient.multicall({
      contracts: [
        { address: contractAddress, abi: ABI, functionName: "epochs", args: [epoch] },
        { address: contractAddress, abi: ABI, functionName: "epochEndBlock" },
        { address: contractAddress, abi: GAME_ABI, functionName: "isSoloStandingPaused" },
      ],
      blockNumber: pinnedBlock,
      allowFailure: false,
    });
    epochData = results[0] as typeof epochData;
    epochEndBlockRaw = results[1] as bigint | number;
    soloPausedRaw = Boolean(results[2]);
  } catch {
    const [eData, eEndBlock, soloPaused] = await Promise.all([
      publicClient.readContract({
        address: contractAddress,
        abi: ABI,
        functionName: "epochs",
        args: [epoch],
        blockNumber: pinnedBlock,
      }),
      publicClient.readContract({
        address: contractAddress,
        abi: ABI,
        functionName: "epochEndBlock",
        blockNumber: pinnedBlock,
      }),
      publicClient.readContract({
        address: contractAddress,
        abi: GAME_ABI,
        functionName: "isSoloStandingPaused",
        blockNumber: pinnedBlock,
      }),
    ]);
    epochData = eData as typeof epochData;
    epochEndBlockRaw = eEndBlock as bigint | number;
    soloPausedRaw = Boolean(soloPaused);
  }
  const totalPool = BigInt(epochData[0]);
  const revealBlock = BigInt(epochData[4]);
  const resolveCommitted = Boolean(epochData[6]);
  const resolved = Boolean(epochData[7]);
  const epochEndBlock = BigInt(epochEndBlockRaw);
  if (resolved) return { step: "already_resolved", revealBlock, headBlock: pinnedBlock };
  if (totalPool === 0n) {
    if (pinnedBlock < epochEndBlock) {
      return { step: "wait_reveal", revealBlock: epochEndBlock, headBlock: pinnedBlock };
    }
    return { step: "resolveEpoch", revealBlock: epochEndBlock, headBlock: pinnedBlock };
  }
  if (soloPausedRaw) return { step: "solo_standing_paused", revealBlock: 0n, headBlock: pinnedBlock };
  if (!resolveCommitted) {
    // Block-anchored 1-tx resolve: entropy block is epochEndBlock + 1 (strictly after betting closes).
    // Beyond the active blockhash window (255 legacy, 8,191 EIP-2935), yield to commit-reveal recovery.
    const fastTarget = epochEndBlock + 1n;
    if (pinnedBlock <= fastTarget) return { step: "wait_reveal", revealBlock: fastTarget, headBlock: pinnedBlock };
    if (pinnedBlock > fastTarget + LEGACY_BLOCKHASH_WINDOW) {
      const activeWindow = await resolveActiveBlockhashWindow(
        publicClient as unknown as BlockhashWindowProbeClient,
        { chainId: APP_CHAIN.id, targetBlock: fastTarget },
      );
      if (pinnedBlock > fastTarget + activeWindow) {
        return { step: "commitResolve", revealBlock: fastTarget, headBlock: pinnedBlock };
      }
    }
    return { step: "resolveEpoch", revealBlock: fastTarget, headBlock: pinnedBlock };
  }
  if (pinnedBlock <= revealBlock) return { step: "wait_reveal", revealBlock, headBlock: pinnedBlock };
  if (pinnedBlock > revealBlock + LEGACY_BLOCKHASH_WINDOW) {
    const activeWindow = await resolveActiveBlockhashWindow(
      publicClient as unknown as BlockhashWindowProbeClient,
      { chainId: APP_CHAIN.id, targetBlock: revealBlock },
    );
    if (pinnedBlock > revealBlock + activeWindow) {
      return { step: "recommitResolve", revealBlock, headBlock: pinnedBlock };
    }
  }
  return { step: "revealResolve", revealBlock, headBlock: pinnedBlock };
}

async function readAgreedKeeperResolveStep(
  publicClients: KeeperAgreementClients,
  contractAddress: `0x${string}`,
  epoch: bigint,
) {
  const pinnedBlock = await readAgreedPinnedHeadBlock(publicClients, "resolve_step");
  return readWithExactKeeperRpcAgreement(
    "resolve_step",
    [
      () => readKeeperResolveStepAtBlock(publicClients[0], contractAddress, epoch, pinnedBlock),
      () => readKeeperResolveStepAtBlock(publicClients[1], contractAddress, epoch, pinnedBlock),
    ],
    (obs) => `${obs.step}:${obs.revealBlock.toString()}`,
  );
}

type KeeperSnapshotEligibilityObservation = KeeperEligibilityObservation & {
  revealBlock?: bigint;
  resolveCommitted?: boolean;
  soloStandingPaused?: boolean;
  hasLiveSnapshot?: boolean;
  activeBlockhashWindow?: bigint;
};

async function readKeeperEligibilityAtBlock(
  publicClient: KeeperPublicClient,
  contractAddress: `0x${string}`,
  pinnedBlock: bigint,
): Promise<KeeperSnapshotEligibilityObservation> {
  try {
    const snap = await publicClient.readContract({
      address: contractAddress,
      abi: GET_LIVE_SNAPSHOT_ABI,
      functionName: "getLiveSnapshot",
      blockNumber: pinnedBlock,
    });
    if (Array.isArray(snap) && snap.length >= 26) {
      const epoch = BigInt(snap[0]);
      const endTime = BigInt(snap[2]);
      const epochEndBlock = BigInt(snap[3]);
      const totalPool = BigInt(snap[16]);
      const revealBlock = BigInt(snap[19]);
      const flags = BigInt(snap[20]);
      const resolveCommitted = (flags & 1n) !== 0n;
      const isResolved = (flags & 2n) !== 0n;
      const soloStandingPaused = (flags & 4n) !== 0n;
      const totalStandingEscrow = BigInt(snap[25]);

      let activeBlockhashWindow = LEGACY_BLOCKHASH_WINDOW;
      if (!isResolved && totalPool > 0n && !soloStandingPaused) {
        const targetBlock = resolveCommitted ? revealBlock : epochEndBlock + 1n;
        if (pinnedBlock > targetBlock + LEGACY_BLOCKHASH_WINDOW) {
          activeBlockhashWindow = await resolveActiveBlockhashWindow(
            publicClient as unknown as BlockhashWindowProbeClient,
            { chainId: APP_CHAIN.id, targetBlock },
          );
        }
      }

      return {
        epoch,
        endTime,
        epochEndBlock,
        headBlock: pinnedBlock,
        totalPool,
        totalStandingEscrow,
        isResolved,
        revealBlock,
        resolveCommitted,
        soloStandingPaused,
        hasLiveSnapshot: true,
        activeBlockhashWindow,
      };
    }
  } catch {
    // Fall back to multicall / individual reads for legacy or partial mock RPCs.
  }

  let epoch: bigint;
  let endTime: bigint;
  let epochEndBlockRaw: bigint | number;
  let totalStandingEscrow: bigint;
  try {
    const results = await publicClient.multicall({
      contracts: [
        { address: contractAddress, abi: ABI, functionName: "currentEpoch" },
        { address: contractAddress, abi: ABI, functionName: "epochEndTime" },
        { address: contractAddress, abi: ABI, functionName: "epochEndBlock" },
        { address: contractAddress, abi: GAME_ABI, functionName: "totalStandingEscrow" },
      ],
      blockNumber: pinnedBlock,
      allowFailure: false,
    });
    epoch = BigInt(results[0] as bigint | number);
    endTime = BigInt(results[1] as bigint | number);
    epochEndBlockRaw = results[2] as bigint | number;
    totalStandingEscrow = BigInt(results[3] as bigint | number);
  } catch {
    const [ep, et, eeb, escrow] = await Promise.all([
      publicClient.readContract({
        address: contractAddress,
        abi: ABI,
        functionName: "currentEpoch",
        blockNumber: pinnedBlock,
      }),
      publicClient.readContract({
        address: contractAddress,
        abi: ABI,
        functionName: "epochEndTime",
        blockNumber: pinnedBlock,
      }),
      publicClient.readContract({
        address: contractAddress,
        abi: ABI,
        functionName: "epochEndBlock",
        blockNumber: pinnedBlock,
      }),
      publicClient.readContract({
        address: contractAddress,
        abi: GAME_ABI,
        functionName: "totalStandingEscrow",
        blockNumber: pinnedBlock,
      }),
    ]);
    epoch = BigInt(ep as bigint | number);
    endTime = BigInt(et as bigint | number);
    epochEndBlockRaw = eeb as bigint | number;
    totalStandingEscrow = BigInt(escrow as bigint | number);
  }
  const epochData = await publicClient.readContract({
    address: contractAddress,
    abi: ABI,
    functionName: "epochs",
    args: [epoch],
    blockNumber: pinnedBlock,
  });
  return {
    epoch,
    endTime,
    epochEndBlock: BigInt(epochEndBlockRaw),
    headBlock: pinnedBlock,
    totalPool: epochData[0] as bigint,
    totalStandingEscrow,
    isResolved: Boolean(epochData[7]),
  };
}

function deriveResolveStepFromSnapshot(
  eligibility: KeeperSnapshotEligibilityObservation,
): { step: V11ResolveStep; revealBlock: bigint; headBlock: bigint } | null {
  if (
    !eligibility.hasLiveSnapshot ||
    eligibility.headBlock === undefined ||
    eligibility.epochEndBlock === undefined ||
    eligibility.revealBlock === undefined ||
    eligibility.resolveCommitted === undefined ||
    eligibility.soloStandingPaused === undefined
  ) {
    return null;
  }
  const pinnedBlock = eligibility.headBlock;
  const epochEndBlock = eligibility.epochEndBlock;
  const revealBlock = eligibility.revealBlock;
  const windowBlocks = eligibility.activeBlockhashWindow ?? LEGACY_BLOCKHASH_WINDOW;

  if (eligibility.isResolved) {
    return { step: "already_resolved", revealBlock, headBlock: pinnedBlock };
  }
  if (eligibility.totalPool === 0n) {
    if (pinnedBlock < epochEndBlock) {
      return { step: "wait_reveal", revealBlock: epochEndBlock, headBlock: pinnedBlock };
    }
    return { step: "resolveEpoch", revealBlock: epochEndBlock, headBlock: pinnedBlock };
  }
  if (eligibility.soloStandingPaused) {
    return { step: "solo_standing_paused", revealBlock: 0n, headBlock: pinnedBlock };
  }
  if (!eligibility.resolveCommitted) {
    const fastTarget = epochEndBlock + 1n;
    if (pinnedBlock <= fastTarget) {
      return { step: "wait_reveal", revealBlock: fastTarget, headBlock: pinnedBlock };
    }
    if (pinnedBlock > fastTarget + windowBlocks) {
      return { step: "commitResolve", revealBlock: fastTarget, headBlock: pinnedBlock };
    }
    return { step: "resolveEpoch", revealBlock: fastTarget, headBlock: pinnedBlock };
  }
  if (pinnedBlock <= revealBlock) {
    return { step: "wait_reveal", revealBlock, headBlock: pinnedBlock };
  }
  if (pinnedBlock > revealBlock + windowBlocks) {
    return { step: "recommitResolve", revealBlock, headBlock: pinnedBlock };
  }
  return { step: "revealResolve", revealBlock, headBlock: pinnedBlock };
}

async function readAgreedKeeperEligibility(
  publicClients: KeeperAgreementClients,
  contractAddress: `0x${string}`,
) {
  const pinnedBlock = await readAgreedPinnedHeadBlock(publicClients, "eligibility");
  return readWithExactKeeperRpcAgreement(
    "eligibility",
    [
      () => readKeeperEligibilityAtBlock(publicClients[0], contractAddress, pinnedBlock),
      () => readKeeperEligibilityAtBlock(publicClients[1], contractAddress, pinnedBlock),
    ],
    (obs) =>
      [
        fingerprintKeeperEligibility(obs),
        obs.hasLiveSnapshot ? "1" : "0",
        obs.resolveCommitted ? "1" : "0",
        obs.soloStandingPaused ? "1" : "0",
        (obs.revealBlock ?? 0n).toString(),
        (obs.activeBlockhashWindow ?? LEGACY_BLOCKHASH_WINDOW).toString(),
      ].join("|"),
  );
}

async function readKeeperNonce(
  publicClient: KeeperPublicClient,
  accountAddress: `0x${string}`,
): Promise<KeeperNonceObservation> {
  const [latestNonce, pendingNonce] = await Promise.all([
    publicClient.getTransactionCount({
      address: accountAddress,
      blockTag: "latest",
    }),
    publicClient.getTransactionCount({
      address: accountAddress,
      blockTag: "pending",
    }),
  ]);
  return { latestNonce, pendingNonce };
}

async function readAgreedKeeperNonce(
  publicClients: KeeperAgreementClients,
  accountAddress: `0x${string}`,
) {
  return readWithExactKeeperRpcAgreement(
    "nonce",
    [
      () => readKeeperNonce(publicClients[0], accountAddress),
      () => readKeeperNonce(publicClients[1], accountAddress),
    ],
    fingerprintKeeperNonce,
  );
}

async function readKeeperReceipt(
  publicClient: KeeperPublicClient,
  hash: `0x${string}`,
): Promise<KeeperReceiptObservation | null> {
  try {
    const receipt = await publicClient.getTransactionReceipt({ hash });
    return {
      status: receipt.status,
      transactionHash: receipt.transactionHash,
      blockHash: receipt.blockHash,
      blockNumber: receipt.blockNumber,
      transactionIndex: receipt.transactionIndex,
    };
  } catch (error) {
    if (isReceiptNotFoundLikeError(error)) return null;
    throw error;
  }
}

async function readAgreedKeeperReceipt(
  publicClients: KeeperAgreementClients,
  hash: `0x${string}`,
) {
  const receipt = await readWithExactKeeperRpcAgreement(
    "receipt",
    [
      () => readKeeperReceipt(publicClients[0], hash),
      () => readKeeperReceipt(publicClients[1], hash),
    ],
    fingerprintKeeperReceipt,
  );
  if (
    receipt &&
    receipt.transactionHash.toLowerCase() !== hash.toLowerCase()
  ) {
    throw new KeeperRpcAgreementError("receipt_transaction_hash");
  }
  return receipt;
}

async function readKeeperCanonicalBlock(
  publicClient: KeeperPublicClient,
  receipt: KeeperReceiptObservation,
  finalityBlocks: bigint,
): Promise<KeeperCanonicalBlockObservation> {
  const headBlock = await publicClient.getBlockNumber();
  if (headBlock < receipt.blockNumber + finalityBlocks) {
    return { headBlock, blockHash: null };
  }
  const block = await publicClient.getBlock({ blockNumber: receipt.blockNumber });
  return { headBlock, blockHash: block.hash };
}

async function hasAgreedKeeperReceiptFinality(
  publicClients: KeeperAgreementClients,
  receipt: KeeperReceiptObservation,
  finalityBlocks: bigint,
) {
  const observations = await Promise.all([
    readKeeperCanonicalBlock(publicClients[0], receipt, finalityBlocks),
    readKeeperCanonicalBlock(publicClients[1], receipt, finalityBlocks),
  ]) as [KeeperCanonicalBlockObservation, KeeperCanonicalBlockObservation];
  return assertKeeperReceiptFinality(
    receipt,
    finalityBlocks,
    observations,
  );
}

function isAlertingEnabled() {
  return Boolean(ALERT_BOT_TOKEN && ALERT_CHAT_ID);
}

function shouldSendAlert(key: string, cooldownMs = ALERT_COOLDOWN_MS) {
  const now = Date.now();
  const last = alertCooldowns.get(key) ?? 0;
  if (now - last < cooldownMs) return false;
  alertCooldowns.set(key, now);
  if (alertCooldowns.size > 500) {
    const cutoff = now - ALERT_COOLDOWN_MS;
    for (const [k, t] of alertCooldowns) {
      if (t < cutoff) alertCooldowns.delete(k);
    }
  }
  return true;
}

function escapeTelegramMarkdown(text: string): string {
  return text.replace(/([_*[\]`])/g, "\\$1");
}

function formatTelegramCodeText(text: string): string {
  return escapeTelegramMarkdown(text.replace(/`/g, "'"));
}

async function sendTelegramAlert(text: string, key: string, cooldownMs = ALERT_COOLDOWN_MS) {
  if (!isAlertingEnabled()) return;
  if (!shouldSendAlert(key, cooldownMs)) return;

  const body = new URLSearchParams({
    chat_id: ALERT_CHAT_ID,
    text: `*${escapeTelegramMarkdown(ALERT_PREFIX)}*\n${text}`,
    parse_mode: "Markdown",
    disable_web_page_preview: "true",
  });
  if (ALERT_THREAD_ID) body.set("message_thread_id", ALERT_THREAD_ID);

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${ALERT_BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(ALERT_REQUEST_TIMEOUT_MS),
      });
      if (res.ok) return;
      const msg = await readBoundedAlertResponseText(res).catch((err) => describeKeeperError(err));
      console.error(`[alert] Telegram send failed (attempt ${attempt + 1}): HTTP ${res.status} ${describeKeeperError(msg)}`);
      // Don't retry permanent client errors (4xx except 429)
      if (res.status !== 429 && res.status < 500) return;
    } catch (err) {
      console.error(`[alert] Telegram send error (attempt ${attempt + 1}):`, describeKeeperError(err));
    }
    if (attempt === 0) await delay(2000);
  }
}

function isNetworkLikeError(msg: string) {
  const low = msg.toLowerCase();
  return (
    low.includes("failed to fetch") ||
    low.includes("fetch failed") ||
    low.includes("network") ||
    low.includes("timeout") ||
    low.includes("etimedout") ||
    low.includes("econnreset") ||
    low.includes("econnrefused") ||
    low.includes("429") ||
    low.includes("rate limit")
  );
}

function isReceiptNotFoundLikeError(error: unknown) {
  const name = error instanceof Error ? error.name.toLowerCase() : "";
  const message = (error instanceof Error ? error.message : String(error ?? "")).toLowerCase();
  return (
    name.includes("transactionreceiptnotfound") ||
    message.includes("transaction receipt not found") ||
    message.includes("receipt not found") ||
    message.includes("transaction not found") ||
    message.includes("not found")
  );
}

function getRequiredEnv(name: string) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

function isSkippableResolveError(message: string) {
  return (
    message.includes("known transaction") ||
    message.includes("already known") ||
    message.includes("nonce too low") ||
    message.includes("replacement transaction underpriced") ||
    message.includes("execution reverted") ||
    message.includes("reverted with the following signature") ||
    message.includes("epochalreadyclosed") ||
    message.includes("alreadyresolved") ||
    message.includes("timernotended") ||
    message.includes("canonlyresolvecurrent") ||
    message.includes("unexpectedepoch") ||
    message.includes("revealblocknotreached") ||
    message.includes("resolvealreadycommitted") ||
    message.includes("revealwindowstillactive") ||
    message.includes("revealwindowexpired") ||
    message.includes("resolvenotcommitted") ||
    message.includes("solostandingepochcannotresolve")
  );
}

const lastInMemoryBroadcastAtByHash = new Map<string, number>();

function isKnownTxOrAlreadyKnownError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error ?? "")).toLowerCase();
  return msg.includes("known transaction") || msg.includes("already known");
}

async function broadcastPendingResolve(options: {
  pending: PendingResolve;
  expectedSigner: `0x${string}`;
  contractAddress: `0x${string}`;
  walletClient: ReturnType<typeof createWalletClient>;
  persistMetadata?: boolean;
  throwOnRejection?: boolean;
}) {
  const {
    pending,
    expectedSigner,
    contractAddress,
    walletClient,
    persistMetadata = true,
    throwOnRejection = false,
  } = options;
  await assertPendingResolveIntegrity(
    pending,
    expectedSigner,
    contractAddress,
  );
  const now = Date.now();
  let persisted: PendingResolve | null = pending;
  if (persistMetadata) {
    persisted = savePendingResolve({
      ...pending,
      lastBroadcastAt: now,
    });
    if (!persisted) throw new Error("keeper_pending_resolve_persistence_failed");
  }
  lastInMemoryBroadcastAtByHash.set(pending.hash.toLowerCase(), now);
  if (lastInMemoryBroadcastAtByHash.size > 32) {
    const oldest = lastInMemoryBroadcastAtByHash.keys().next().value;
    if (oldest !== undefined) lastInMemoryBroadcastAtByHash.delete(oldest);
  }
  try {
    const broadcastHash = await walletClient.sendRawTransaction({
      serializedTransaction: persisted.serializedTransaction,
    });
    if (broadcastHash.toLowerCase() !== persisted.hash.toLowerCase()) {
      throw new Error("keeper_broadcast_hash_mismatch");
    }
  } catch (broadcastError) {
    if (throwOnRejection && !isKnownTxOrAlreadyKnownError(broadcastError)) {
      throw broadcastError;
    }
    console.warn(
      `[keeper] Broadcast outcome is unknown; the exact signed resolve remains locked for idempotent recovery: ${describeKeeperError(broadcastError, 100)}`,
    );
  }
  return persisted;
}

class KeeperUnboundPendingNonceError extends Error {
  readonly latestNonce: number;
  readonly pendingNonce: number;
  constructor(latestNonce: number, pendingNonce: number) {
    super(`keeper_pending_nonce_unbound latest=${latestNonce.toString()} pending=${pendingNonce.toString()}`);
    this.name = "KeeperUnboundPendingNonceError";
    this.latestNonce = latestNonce;
    this.pendingNonce = pendingNonce;
  }
}

function hasActiveBootstrapPendingResolve(
  signerAddress: `0x${string}`,
  epoch: bigint,
): boolean {
  try {
    const raw = getMetaJsonStrict<{
      signer?: unknown;
      epoch?: unknown;
      state?: unknown;
    }>(BOOTSTRAP_PENDING_RESOLVE_META_KEY);
    if (!raw || typeof raw !== "object") return false;
    return (
      typeof raw.signer === "string" &&
      raw.signer.toLowerCase() === signerAddress.toLowerCase() &&
      raw.epoch === epoch.toString() &&
      (raw.state === "signed" || raw.state === "submitted")
    );
  } catch {
    return false;
  }
}

function hasActionableNextEpochStandingOrder(
  currentEpoch: bigint,
  headBlock?: bigint,
): boolean {
  const nextEpoch = currentEpoch + 1n;
  if (nextEpoch <= 0n || nextEpoch > BigInt(Number.MAX_SAFE_INTEGER)) {
    return true;
  }
  try {
    const lastIndexedBlock = getMetaBigInt("lastIndexedBlock");
    if (
      headBlock === undefined ||
      lastIndexedBlock === null ||
      headBlock < lastIndexedBlock ||
      headBlock - lastIndexedBlock > EMPTY_STANDING_INDEXER_MAX_LAG_BLOCKS
    ) {
      return true;
    }
    const orders = getActiveStandingOrdersForEpoch(Number(nextEpoch));
    if (orders.length < 2) return false;
    const distinctUsers = new Set(orders.map((order) => order.user.toLowerCase()));
    return distinctUsers.size >= 2;
  } catch {
    return true;
  }
}

async function trySelfHealUnboundNonce(options: {
  latestNonce: number;
  accountAddress: `0x${string}`;
  account: ReturnType<typeof privateKeyToAccount>;
  epoch: bigint;
  publicClient: ReturnType<typeof createPublicClient>;
  walletClient: ReturnType<typeof createWalletClient>;
}): Promise<`0x${string}` | null> {
  const { latestNonce, accountAddress, account, epoch, publicClient, walletClient } = options;
  const fees = await publicClient.estimateFeesPerGas().catch(() => null);
  if (!fees) return null;
  const overrides = extractFeeOverrideFields(
    getKeeperFeeOverrides(fees, APP_CHAIN.id, 130n, 125n),
  );
  const gas = 21_000n;
  const requiredMaxCost = assertKeeperFeeBudget(overrides, gas, APP_CHAIN.id, "keeper");
  const keeperBalance = await publicClient.getBalance({ address: accountAddress });
  if (keeperBalance < requiredMaxCost) return null;

  const signingIntentHash = keccak256(toHex([
    "keeperSelfHealNonce:v1",
    APP_CHAIN.id.toString(),
    accountAddress.toLowerCase(),
    latestNonce.toString(),
    overrides.gasPrice?.toString() ?? "",
    overrides.maxFeePerGas?.toString() ?? "",
    overrides.maxPriorityFeePerGas?.toString() ?? "",
  ].join("|")));

  reserveKeeperDailyBudget({
    chainId: APP_CHAIN.id,
    contractAddress: accountAddress,
    signerAddress: accountAddress,
    nonce: latestNonce,
    epoch,
    signingIntentHash,
    reservedMaxCostWei: requiredMaxCost,
    policy: KEEPER_DAILY_BUDGET_POLICY,
  });

  const txBase = {
    chainId: APP_CHAIN.id,
    data: "0x" as Hex,
    gas,
    nonce: latestNonce,
    to: accountAddress,
    value: 0n,
  } as const;
  const serializedTransaction = overrides.gasPrice !== undefined
    ? await account.signTransaction({ ...txBase, gasPrice: overrides.gasPrice, type: "legacy" })
    : await account.signTransaction({
        ...txBase,
        maxFeePerGas: overrides.maxFeePerGas,
        maxPriorityFeePerGas: overrides.maxPriorityFeePerGas,
        type: "eip1559",
      });
  const txHash = await walletClient.sendRawTransaction({ serializedTransaction });
  console.warn(`[keeper] Sent self-heal nonce-clearing tx for stuck nonce ${latestNonce}: ${txHash}`);
  return txHash;
}

async function tryResolveEpochAction(options: {
  action: ResolveActionName;
  accountAddress: `0x${string}`;
  account: ReturnType<typeof privateKeyToAccount>;
  contractAddress: `0x${string}`;
  epoch: bigint;
  gasLimitMarginPercent: bigint;
  publicClient: ReturnType<typeof createPublicClient>;
  agreementClients: KeeperAgreementClients;
  walletClient: ReturnType<typeof createWalletClient>;
}) {
  const {
    action,
    accountAddress,
    account,
    contractAddress,
    epoch,
    gasLimitMarginPercent,
    publicClient,
    agreementClients,
    walletClient,
  } = options;

  const data = encodeFunctionData({
    abi: ABI,
    functionName: action,
    args: [epoch],
  });
  const lineaEstimate = await estimateLineaGasAndFees({
    publicClient: publicClient as unknown as PublicClient,
    account: accountAddress,
    to: contractAddress,
    abi: ABI as unknown as Abi,
    functionName: action,
    args: [epoch],
  });
  const est = lineaEstimate && lineaEstimate.gasLimit > 0n
    ? lineaEstimate.gasLimit
    : await publicClient.estimateContractGas({
        account: accountAddress,
        address: contractAddress,
        abi: ABI,
        functionName: action,
        args: [epoch],
      });
  const fees =
    lineaEstimate &&
    lineaEstimate.baseFeePerGas !== undefined &&
    lineaEstimate.priorityFeePerGas !== undefined
      ? {
          maxFeePerGas: lineaEstimate.baseFeePerGas + lineaEstimate.priorityFeePerGas,
          maxPriorityFeePerGas: lineaEstimate.priorityFeePerGas,
        }
      : await publicClient.estimateFeesPerGas();
  const { latestNonce, pendingNonce } = await readAgreedKeeperNonce(
    agreementClients,
    accountAddress,
  );
  const hasPendingTransaction = pendingNonce > latestNonce;
  if (hasPendingTransaction) {
    throw new KeeperUnboundPendingNonceError(latestNonce, pendingNonce);
  }
  const estimatedFeeOverrides = getKeeperFeeOverrides(
    fees,
    APP_CHAIN.id,
    NORMAL_MAX_FEE_BUMP_PERCENT,
    NORMAL_PRIORITY_BUMP_PERCENT,
  );
  const txFeeOverrides = extractFeeOverrideFields(estimatedFeeOverrides);
  const gas = (est * gasLimitMarginPercent + 99n) / 100n;
  const requiredMaxCost = assertKeeperFeeBudget(
    txFeeOverrides,
    gas,
    APP_CHAIN.id,
    "keeper",
  );
  if (lineaEstimate) {
    const telemetry = summarizeLineaGasTelemetry({
      estimatedGas: est,
      baseFeePerGas: lineaEstimate.baseFeePerGas,
      priorityFeePerGas: lineaEstimate.priorityFeePerGas,
    });
    console.log(
      `[keeper][fee-telemetry] ${action} estGas=${est.toString()} gasLimit=${gas.toString()} baseFee=${telemetry.baseFeeWei ?? "n/a"} priority=${telemetry.priorityFeeWei ?? "n/a"} maxCostWei=${requiredMaxCost.toString()}`,
    );
  }
  const keeperBalance = await publicClient.getBalance({ address: accountAddress });
  if (keeperBalance < requiredMaxCost) {
    throw new Error(
      `keeper_insufficient_funds balance=${keeperBalance.toString()} requiredMaxCost=${requiredMaxCost.toString()} estimatedGas=${est.toString()}`,
    );
  }
  const transactionBase = {
    chainId: APP_CHAIN.id,
    data,
    gas,
    nonce: latestNonce,
    to: contractAddress,
    value: 0n,
  } as const;
  const signingIntentHash = keccak256(toHex([
    `resolveEpoch:${action}:v1`,
    APP_CHAIN.id.toString(),
    accountAddress.toLowerCase(),
    contractAddress.toLowerCase(),
    epoch.toString(),
    data.toLowerCase(),
    gas.toString(),
    latestNonce.toString(),
    txFeeOverrides.gasPrice?.toString() ?? "",
    txFeeOverrides.maxFeePerGas?.toString() ?? "",
    txFeeOverrides.maxPriorityFeePerGas?.toString() ?? "",
  ].join("|")));
  const dailyBudgetReservation = reserveKeeperDailyBudget({
    chainId: APP_CHAIN.id,
    contractAddress,
    signerAddress: accountAddress,
    nonce: latestNonce,
    epoch,
    signingIntentHash,
    reservedMaxCostWei: requiredMaxCost,
    policy: KEEPER_DAILY_BUDGET_POLICY,
  });
  if (dailyBudgetReservation.status === "reserved") {
    console.log(
      `[keeper] Daily circuit breaker reserved signature ${dailyBudgetReservation.reservedSignatureCount}/${KEEPER_DAILY_BUDGET_POLICY.maxSignatures}; ` +
      `maximum cost ${dailyBudgetReservation.reservedMaxCostWei.toString()}/${KEEPER_DAILY_BUDGET_POLICY.maxReservedCostWei.toString()} wei.`,
    );
  }
  const serializedTransaction = txFeeOverrides.gasPrice !== undefined
    ? await account.signTransaction({
        ...transactionBase,
        gasPrice: txFeeOverrides.gasPrice,
        type: "legacy",
      })
    : await account.signTransaction({
        ...transactionBase,
        maxFeePerGas: txFeeOverrides.maxFeePerGas,
        maxPriorityFeePerGas: txFeeOverrides.maxPriorityFeePerGas,
        type: "eip1559",
      });
  const hash = keccak256(serializedTransaction);
  const pendingCandidate: PendingResolve = {
    epoch,
    action,
    signer: accountAddress,
    hash,
    nonce: latestNonce,
    serializedTransaction,
    submittedAt: Date.now(),
  };
  await assertPendingResolveIntegrity(
    pendingCandidate,
    accountAddress,
    contractAddress,
  );
  const pending = savePendingResolve({
    ...pendingCandidate,
  });
  if (!pending) {
    throw new Error("keeper_pending_resolve_persistence_failed");
  }
  const submitted = await broadcastPendingResolve({
    pending,
    expectedSigner: accountAddress,
    contractAddress,
    walletClient,
  });
  console.log(`${action} epoch ${epoch.toString()} submitted (gas: ${gas}). Tx: ${hash}`);
  return submitted;
}

async function tryFeeBumpPendingResolve(options: {
  pending: PendingResolve;
  accountAddress: `0x${string}`;
  account: ReturnType<typeof privateKeyToAccount>;
  contractAddress: `0x${string}`;
  publicClient: ReturnType<typeof createPublicClient>;
  walletClient: ReturnType<typeof createWalletClient>;
}): Promise<PendingResolve | null> {
  const { pending, accountAddress, account, contractAddress, publicClient, walletClient } = options;
  const currentBumpCount = pending.feeBumpCount ?? 0;
  if (currentBumpCount >= MAX_PENDING_RESOLVE_FEE_BUMPS) return null;

  const parsed = parseTransaction(pending.serializedTransaction);
  if (!parsed.gas || parsed.gas <= 0n || !parsed.data || parsed.nonce !== pending.nonce) {
    return null;
  }

  const gas = parsed.gas;
  const bump = (value: bigint) => (value * PENDING_RESOLVE_FEE_BUMP_PERCENT + 99n) / 100n;
  const latestRpcFees = await publicClient.estimateFeesPerGas().catch(() => null);
  const rpcOverrides = latestRpcFees
    ? extractFeeOverrideFields(
        getKeeperFeeOverrides(latestRpcFees, APP_CHAIN.id, NORMAL_MAX_FEE_BUMP_PERCENT, NORMAL_PRIORITY_BUMP_PERCENT),
      )
    : {};

  let bumpedOverrides: { gasPrice?: bigint; maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint };
  if (parsed.type === "legacy" && parsed.gasPrice !== undefined) {
    const bumpedGasPrice = bump(parsed.gasPrice);
    const floorGasPrice = rpcOverrides.gasPrice ?? rpcOverrides.maxFeePerGas ?? 0n;
    const rawGasPrice = bumpedGasPrice > floorGasPrice ? bumpedGasPrice : floorGasPrice;
    const clampedGasPrice =
      rawGasPrice > KEEPER_FEE_FIELD_CAPS.maxFeePerGas
        ? KEEPER_FEE_FIELD_CAPS.maxFeePerGas
        : rawGasPrice;
    if (clampedGasPrice <= parsed.gasPrice) {
      return null;
    }
    bumpedOverrides = { gasPrice: clampedGasPrice };
  } else {
    const prevMaxFee = parsed.maxFeePerGas ?? parsed.gasPrice ?? 0n;
    const prevPriority = parsed.maxPriorityFeePerGas ?? 0n;
    if (prevMaxFee <= 0n) return null;
    const bumpedMaxFee = bump(prevMaxFee);
    const bumpedPriority = prevPriority > 0n ? bump(prevPriority) : (rpcOverrides.maxPriorityFeePerGas ?? 0n);
    const rawMaxFee =
      rpcOverrides.maxFeePerGas !== undefined && rpcOverrides.maxFeePerGas > bumpedMaxFee
        ? rpcOverrides.maxFeePerGas
        : bumpedMaxFee;
    const rawPriority =
      rpcOverrides.maxPriorityFeePerGas !== undefined && rpcOverrides.maxPriorityFeePerGas > bumpedPriority
        ? rpcOverrides.maxPriorityFeePerGas
        : bumpedPriority;
    const clampedPriority =
      rawPriority > KEEPER_FEE_FIELD_CAPS.maxPriorityFeePerGas
        ? KEEPER_FEE_FIELD_CAPS.maxPriorityFeePerGas
        : rawPriority;
    const clampedMaxFee =
      rawMaxFee > KEEPER_FEE_FIELD_CAPS.maxFeePerGas
        ? KEEPER_FEE_FIELD_CAPS.maxFeePerGas
        : rawMaxFee;
    const maxPriorityFeePerGas = clampedPriority > clampedMaxFee ? clampedMaxFee : clampedPriority;
    const finalMaxFeePerGas = clampedMaxFee >= maxPriorityFeePerGas ? clampedMaxFee : maxPriorityFeePerGas;
    if (finalMaxFeePerGas <= prevMaxFee && maxPriorityFeePerGas <= prevPriority) {
      return null;
    }
    bumpedOverrides = {
      maxFeePerGas: finalMaxFeePerGas,
      maxPriorityFeePerGas,
    };
  }

  const requiredMaxCost = assertKeeperFeeBudget(bumpedOverrides, gas, APP_CHAIN.id, "keeper");
  const keeperBalance = await publicClient.getBalance({ address: accountAddress });
  if (keeperBalance < requiredMaxCost) return null;

  const nextBumpCount = currentBumpCount + 1;
  const action = pending.action ?? DEFAULT_RESOLVE_ACTION;
  const txBase = {
    chainId: APP_CHAIN.id,
    data: parsed.data,
    gas,
    nonce: pending.nonce,
    to: contractAddress,
    value: 0n,
  } as const;
  const serializedTransaction = bumpedOverrides.gasPrice !== undefined
    ? await account.signTransaction({ ...txBase, gasPrice: bumpedOverrides.gasPrice, type: "legacy" })
    : await account.signTransaction({
        ...txBase,
        maxFeePerGas: bumpedOverrides.maxFeePerGas,
        maxPriorityFeePerGas: bumpedOverrides.maxPriorityFeePerGas,
        type: "eip1559",
      });
  const hash = keccak256(serializedTransaction);
  const replacementCandidate: PendingResolve = {
    epoch: pending.epoch,
    action: pending.action,
    signer: accountAddress,
    hash,
    nonce: pending.nonce,
    serializedTransaction,
    submittedAt: pending.submittedAt,
    feeBumpCount: nextBumpCount,
  };
  await assertPendingResolveIntegrity(replacementCandidate, accountAddress, contractAddress);

  const signingIntentHash = keccak256(toHex([
    `resolveEpoch:${action}:bump:${nextBumpCount}:v1`,
    APP_CHAIN.id.toString(),
    accountAddress.toLowerCase(),
    contractAddress.toLowerCase(),
    pending.epoch.toString(),
    parsed.data.toLowerCase(),
    gas.toString(),
    pending.nonce.toString(),
    bumpedOverrides.gasPrice?.toString() ?? "",
    bumpedOverrides.maxFeePerGas?.toString() ?? "",
    bumpedOverrides.maxPriorityFeePerGas?.toString() ?? "",
  ].join("|")));

  reserveKeeperDailyBudget({
    chainId: APP_CHAIN.id,
    contractAddress,
    signerAddress: accountAddress,
    nonce: pending.nonce,
    bumpCount: nextBumpCount,
    epoch: pending.epoch,
    signingIntentHash,
    reservedMaxCostWei: requiredMaxCost,
    policy: KEEPER_DAILY_BUDGET_POLICY,
  });

  // Broadcast replacement BEFORE overwriting pendingResolve in SQLite so an RPC
  // rejection (e.g. replacement underpriced) preserves the original mempool hash.
  try {
    const broadcastHash = await walletClient.sendRawTransaction({
      serializedTransaction: replacementCandidate.serializedTransaction,
    });
    if (broadcastHash.toLowerCase() !== hash.toLowerCase()) {
      throw new Error("keeper_broadcast_hash_mismatch");
    }
  } catch (bumpBroadcastError) {
    if (!isKnownTxOrAlreadyKnownError(bumpBroadcastError)) {
      console.warn(
        `\n[keeper] Fee-bump replacement rejected (${describeKeeperError(bumpBroadcastError, 120)}); preserving existing pending tx ${pending.hash}.`,
      );
      return null;
    }
  }

  const now = Date.now();
  const persisted = savePendingResolve({
    ...replacementCandidate,
    lastBroadcastAt: now,
  });
  if (!persisted) {
    throw new Error("keeper_pending_resolve_persistence_failed");
  }
  lastInMemoryBroadcastAtByHash.set(hash.toLowerCase(), now);
  console.log(
    `\n[keeper] Fee-bumped pending ${action} for epoch ${pending.epoch.toString()} (bump ${nextBumpCount}/${MAX_PENDING_RESOLVE_FEE_BUMPS}, nonce ${pending.nonce}). New tx: ${hash}`,
  );
  return persisted;
}

let pendingKeeperAbortSignal: AbortSignal | undefined;

export async function runKeeperBotService(options?: { signal?: AbortSignal }) {
  pendingKeeperAbortSignal = options?.signal;
  try {
    return await startKeeperBot();
  } finally {
    pendingKeeperAbortSignal = undefined;
  }
}

export async function startKeeperBot() {
  const signal = pendingKeeperAbortSignal;
  pendingKeeperAbortSignal = undefined;
  installDbProcessShutdownHandlers();
  assertProductionRuntimeConfig("bot");
  const keeperFinalityBlocks = parseRequiredRuntimeFinalityBlocks(
    process.env.INDEXER_FINALITY_BLOCKS,
  );
  const privateKeyRaw = getRequiredEnv("KEEPER_PRIVATE_KEY").replace(/^0x/, "");
  const contractAddress = getAddress(process.env.KEEPER_CONTRACT_ADDRESS ?? DEFAULT_CONTRACT);
  const rpcUrl = process.env.KEEPER_RPC_URL ?? DEFAULT_RPC_URL;
  const account = privateKeyToAccount(`0x${privateKeyRaw}`);
  const broadcastRpcUrls = getPreferredLineaRpcs(rpcUrl, APP_NETWORK);
  const readRpcUrls = getStableLineaReadRpcs(rpcUrl, APP_NETWORK);
  const agreementRpcUrls = selectKeeperAgreementRpcUrls(readRpcUrls);

  const readTransport = fallback(readRpcUrls.map((url) => http(url)));
  const broadcastTransport = fallback(broadcastRpcUrls.map((url) => http(url)));
  const publicClient = createPublicClient({
    chain: APP_CHAIN,
    transport: readTransport,
  });
  const walletClient = createWalletClient({
    account,
    chain: APP_CHAIN,
    transport: broadcastTransport,
  });
  const agreementClients: KeeperAgreementClients = [
    createPublicClient({ chain: APP_CHAIN, transport: http(agreementRpcUrls[0]) }),
    createPublicClient({ chain: APP_CHAIN, transport: http(agreementRpcUrls[1]) }),
  ];

  // Optional WebSocket newHeads subscription for sub-second epoch close & receipt wakeup,
  // falling back automatically to adaptive HTTP polling whenever WS is absent/disconnected.
  const configuredWsUrl = (
    process.env.KEEPER_WS_URL?.trim() ||
    APP_CHAIN.rpcUrls.default.webSocket?.[0] ||
    ""
  ).trim();
  let wsConnected = false;
  let unwatchNewHeads: (() => void) | null = null;
  let pendingWakeResolver: (() => void) | null = null;
  let wakeFilterFn: ((blockNumber: bigint) => boolean) | null = null;

  const triggerWake = () => {
    const resolve = pendingWakeResolver;
    if (resolve) {
      pendingWakeResolver = null;
      wakeFilterFn = null;
      resolve();
    }
  };

  if (/^wss?:\/\//i.test(configuredWsUrl)) {
    try {
      const wsClient = createPublicClient({
        chain: APP_CHAIN,
        transport: webSocket(configuredWsUrl, {
          reconnect: { attempts: 10, delay: 3_000 },
          retryCount: 0,
        }),
      });
      unwatchNewHeads = wsClient.watchBlockNumber({
        emitMissed: false,
        onBlockNumber: (blockNumber) => {
          wsConnected = true;
          if (pendingWakeResolver && (!wakeFilterFn || wakeFilterFn(blockNumber))) {
            triggerWake();
          }
        },
        onError: () => {
          wsConnected = false;
        },
      });
    } catch {
      wsConnected = false;
      unwatchNewHeads = null;
    }
  }

  const sleepOrWakeOnNewHead = (
    ms: number,
    shouldWakeOnBlock?: (blockNumber: bigint) => boolean,
  ): Promise<void> => {
    if (signal?.aborted) return Promise.resolve();
    const safeMs = Math.max(50, ms);
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (pendingWakeResolver === finish) {
          pendingWakeResolver = null;
          wakeFilterFn = null;
        }
        signal?.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, safeMs);
      if (shouldWakeOnBlock && wsConnected) {
        pendingWakeResolver = finish;
        wakeFilterFn = shouldWakeOnBlock;
      }
      signal?.addEventListener("abort", finish, { once: true });
    });
  };

  console.log("===============================================");
  console.log("LineaOre Keeper Bot (fallback mode)");
  console.log(`Keeper:       ${account.address}`);
  console.log(`Contract:     ${contractAddress}`);
  console.log(`Grace period: ${GRACE_SECONDS}s`);
  console.log(
    `Daily budget: ${KEEPER_DAILY_BUDGET_POLICY.maxSignatures} signatures / ` +
    `${KEEPER_DAILY_BUDGET_POLICY.maxReservedCostWei.toString()} wei maximum reserved cost`,
  );
  console.log("===============================================");
  if (isAlertingEnabled()) {
    await sendTelegramAlert(
      `started\nKeeper: \`${account.address}\`\nContract: \`${contractAddress}\`\nGrace: \`${GRACE_SECONDS}s\``,
      "bot-start",
      60_000,
    );
  }

  let consecutiveErrors = 0;
  let consecutiveNetworkErrors = 0;
  let pendingResolve: PendingResolve | null = null;
  let stored: unknown;
  try {
    stored = getMetaJsonStrict<unknown>(PENDING_RESOLVE_META_KEY);
  } catch {
    throw new Error("keeper_pending_resolve_state_invalid_manual_reconciliation_required");
  }
  if (isStoredPendingResolve(stored)) {
    const restoredPendingResolve: PendingResolve = {
      epoch: BigInt(stored.epoch),
      ...(stored.action === undefined ? {} : { action: stored.action }),
      signer: stored.signer,
      hash: stored.hash,
      nonce: stored.nonce,
      serializedTransaction: stored.serializedTransaction,
      submittedAt: stored.submittedAt,
      ...(stored.lastBroadcastAt === undefined ? {} : { lastBroadcastAt: stored.lastBroadcastAt }),
      ...(stored.retryAt === undefined ? {} : { retryAt: stored.retryAt }),
      ...(stored.feeBumpCount === undefined ? {} : { feeBumpCount: stored.feeBumpCount }),
    };
    await assertPendingResolveIntegrity(
      restoredPendingResolve,
      account.address,
      contractAddress,
    );
    pendingResolve = restoredPendingResolve;
    console.log(`[keeper] Restored pending resolve for epoch ${restoredPendingResolve.epoch.toString()} from storage. Tx: ${restoredPendingResolve.hash}`);
  } else if (stored !== null) {
    throw new Error("keeper_pending_resolve_state_invalid_manual_reconciliation_required");
  }

  let nextLoopDelayMs = 2500;
  let observedBlockExpiry: { epoch: bigint; atSec: number } | null = null;
  let lastBlockSample: { block: bigint; atMs: number } | null = null;
  let avgBlockTimeSec = 2.0;
  let consumedNonceMismatchSinceMs: number | null = null;
  let unboundNonceTracker: { nonce: number; firstSeenAtMs: number } | null = null;
  let lastObservedEpochEndBlock: bigint | null = null;
  let lastObservedHasWork = false;
  let lastObservedIsResolved = false;

  try {
  while (true) {
    if (signal?.aborted) break;
    nextLoopDelayMs = 2500;
    try {
      // Check deferred revert backoff BEFORE issuing any RPC calls (T-16).
      if (pendingResolve?.retryAt && Date.now() < pendingResolve.retryAt) {
        const remainingMs = pendingResolve.retryAt - Date.now();
        process.stdout.write(
          `\rEpoch #${pendingResolve.epoch.toString()} | resolve reverted | retry deferred (${Math.ceil(remainingMs / 1000)}s)   `,
        );
        await sleepOrWakeOnNewHead(Math.min(5000, Math.max(500, remainingMs)));
        continue;
      }

      const eligibility = await readAgreedKeeperEligibility(
        agreementClients,
        contractAddress,
      );
      const { epoch, endTime, epochEndBlock, headBlock, isResolved, totalPool } = eligibility;
      const totalStandingEscrow = eligibility.totalStandingEscrow ?? 0n;

      // Dynamic rolling avgBlockTimeSec from observed block advances (T-54).
      if (headBlock !== undefined) {
        const nowMs = Date.now();
        if (lastBlockSample !== null && headBlock > lastBlockSample.block) {
          const deltaBlocks = Number(headBlock - lastBlockSample.block);
          const deltaSec = (nowMs - lastBlockSample.atMs) / 1000;
          if (deltaBlocks > 0 && deltaSec > 0 && deltaSec < 120) {
            const sampleSec = Math.min(10, Math.max(0.2, deltaSec / deltaBlocks));
            avgBlockTimeSec = avgBlockTimeSec * 0.8 + sampleSec * 0.2;
          }
          lastBlockSample = { block: headBlock, atMs: nowMs };
        } else if (lastBlockSample === null) {
          lastBlockSample = { block: headBlock, atMs: nowMs };
        }
      }

      const now = Math.floor(Date.now() / 1000);
      const isBlockClosed =
        epochEndBlock !== undefined &&
        headBlock !== undefined &&
        headBlock >= epochEndBlock;
      if (isBlockClosed) {
        if (!observedBlockExpiry || observedBlockExpiry.epoch !== epoch) {
          observedBlockExpiry = { epoch, atSec: now };
        }
      } else if (observedBlockExpiry && observedBlockExpiry.epoch !== epoch) {
        observedBlockExpiry = null;
      }
      const effectiveEndTime =
        observedBlockExpiry && observedBlockExpiry.epoch === epoch
          ? Math.min(Number(endTime), observedBlockExpiry.atSec)
          : Number(endTime);
      const secondsLeft = effectiveEndTime - now;
      const overdue = -secondsLeft;
      const blocksLeft =
        epochEndBlock !== undefined && headBlock !== undefined && epochEndBlock > headBlock
          ? Number(epochEndBlock - headBlock)
          : null;
      const hasResolvableWork =
        totalPool > 0n ||
        (totalStandingEscrow > 0n && hasActionableNextEpochStandingOrder(epoch, headBlock));
      lastObservedEpochEndBlock = epochEndBlock ?? null;
      lastObservedHasWork = hasResolvableWork;
      lastObservedIsResolved = isResolved;
      const estimatedBlockSecLeft = blocksLeft !== null ? blocksLeft * avgBlockTimeSec : secondsLeft;
      const effectiveWaitSec = Math.max(secondsLeft, estimatedBlockSecLeft);
      if (!isResolved && hasResolvableWork) {
        if (overdue >= GRACE_SECONDS - 2) {
          nextLoopDelayMs = 1000;
          if (wsConnected) nextLoopDelayMs = 3000;
        } else if (effectiveWaitSec > 15) {
          nextLoopDelayMs = wsConnected
            ? 15_000
            : Math.min(5000, Math.max(2500, Math.floor((effectiveWaitSec - 10) * 500)));
        } else {
          nextLoopDelayMs = wsConnected ? 10_000 : 2000;
        }
      } else {
        // Adaptive idle sleep when round is already resolved or empty with no scheduled orders.
        nextLoopDelayMs = wsConnected ? 15_000 : 5000;
      }

      if (pendingResolve) {
        const pending = pendingResolve;
        try {
          const receipt = await readAgreedKeeperReceipt(agreementClients, pending.hash);
          if (receipt) {
            console.log(`\nPending resolve receipt found for epoch ${pending.epoch.toString()} (${receipt.status}). Tx: ${pending.hash}`);
            const finalized = await hasAgreedKeeperReceiptFinality(
              agreementClients,
              receipt,
              keeperFinalityBlocks,
            );
            if (!finalized) {
              process.stdout.write(
                `\rEpoch #${epoch.toString()} | resolve receipt awaiting ${keeperFinalityBlocks.toString()}-block finality   `,
              );
              await delay(1500);
              continue;
            }
            if (receipt.status === "success") {
              revertAttemptByEpoch.delete(pending.epoch.toString());
              consecutiveErrors = 0;
              consecutiveNetworkErrors = 0;
              pendingResolve = savePendingResolve(null);
              await delay(1500);
              continue;
            } else {
              let epochAlreadySettled =
                epoch > pending.epoch || (epoch === pending.epoch && isResolved);
              if (!epochAlreadySettled) {
                const latestEligibility = await readAgreedKeeperEligibility(
                  agreementClients,
                  contractAddress,
                );
                epochAlreadySettled =
                  latestEligibility.epoch > pending.epoch ||
                  (latestEligibility.epoch === pending.epoch && latestEligibility.isResolved);
              }
              if (epochAlreadySettled) {
                console.log(
                  `\nResolve tx reverted for epoch ${pending.epoch.toString()}, but epoch is already settled on-chain. Clearing pending state.`,
                );
                revertAttemptByEpoch.delete(pending.epoch.toString());
                pendingResolve = savePendingResolve(null);
                await delay(400);
                continue;
              }
              const nextStep = await readAgreedKeeperResolveStep(
                agreementClients,
                contractAddress,
                pending.epoch,
              );
              if (
                nextStep.step === "already_resolved" ||
                nextStep.step === "solo_standing_paused" ||
                nextStep.step === "wait_reveal" ||
                (pending.action && nextStep.step !== pending.action)
              ) {
                console.log(
                  `\nResolve tx reverted for epoch ${pending.epoch.toString()}, transitioning immediately (${pending.action ?? "unknown"} -> ${nextStep.step}).`,
                );
                if (nextStep.step === "already_resolved" || nextStep.step === "solo_standing_paused") {
                  revertAttemptByEpoch.delete(pending.epoch.toString());
                }
                pendingResolve = savePendingResolve(null);
                await delay(400);
                continue;
              }
              if (pending.retryAt && Date.now() < pending.retryAt) {
                process.stdout.write(`\rEpoch #${epoch.toString()} | resolve reverted | retry deferred   `);
                await delay(1500);
                continue;
              } else if (pending.retryAt) {
                console.warn(`\nResolve retry window reached for epoch ${pending.epoch.toString()}.`);
                pendingResolve = savePendingResolve(null);
              } else {
                const retryDelayMs = computeRevertRetryDelayMs(pending.epoch.toString());
                const retryAt = Date.now() + retryDelayMs;
                console.warn(`\nResolve tx reverted for epoch ${pending.epoch.toString()}; retry deferred until ${new Date(retryAt).toISOString()} (${Math.round(retryDelayMs / 1000)}s backoff).`);
                pendingResolve = savePendingResolve({ ...pending, retryAt });
                await delay(1500);
                continue;
              }
            }
          } else {
            const { latestNonce, pendingNonce } = await readAgreedKeeperNonce(
              agreementClients,
              account.address,
            );
            if (latestNonce > pending.nonce || pendingNonce > pending.nonce) {
              if (latestNonce > pending.nonce) {
                const latestEligibility = await readAgreedKeeperEligibility(
                  agreementClients,
                  contractAddress,
                );
                if (
                  latestEligibility.epoch > pending.epoch ||
                  (latestEligibility.epoch === pending.epoch && latestEligibility.isResolved)
                ) {
                  console.log(
                    `\nNonce ${pending.nonce} already consumed and epoch ${pending.epoch.toString()} settled. Clearing pending state.`,
                  );
                  consumedNonceMismatchSinceMs = null;
                  pendingResolve = savePendingResolve(null);
                  await delay(400);
                  continue;
                }
                // T-13 deadlock fix #1: commitResolve/recommitResolve does NOT increment epoch or set isResolved;
                // verify resolveStep transitions or clear once nonce is definitively replaced/mined under another hash.
                const currentStep = await readAgreedKeeperResolveStep(
                  agreementClients,
                  contractAddress,
                  pending.epoch,
                );
                const actionCompletedOrSuperseded =
                  currentStep.step === "already_resolved" ||
                  currentStep.step === "solo_standing_paused" ||
                  currentStep.step === "wait_reveal" ||
                  (pending.action !== undefined && currentStep.step !== pending.action);
                if (actionCompletedOrSuperseded) {
                  console.log(
                    `\nNonce ${pending.nonce} consumed and epoch ${pending.epoch.toString()} advanced (${pending.action ?? "unknown"} -> ${currentStep.step}). Clearing pending state.`,
                  );
                  consumedNonceMismatchSinceMs = null;
                  pendingResolve = savePendingResolve(null);
                  await delay(400);
                  continue;
                }
                if (consumedNonceMismatchSinceMs === null) {
                  consumedNonceMismatchSinceMs = Date.now();
                } else if (Date.now() - consumedNonceMismatchSinceMs >= STALE_PENDING_CLEAR_GRACE_MS) {
                  console.warn(
                    `\nNonce ${pending.nonce} was replaced/consumed without receipt for ${pending.hash.slice(0, 10)}... after ${Math.round(STALE_PENDING_CLEAR_GRACE_MS / 1000)}s. Clearing replaced pending state.`,
                  );
                  consumedNonceMismatchSinceMs = null;
                  pendingResolve = savePendingResolve(null);
                  await delay(400);
                  continue;
                }
              } else {
                consumedNonceMismatchSinceMs = null;
              }
              process.stdout.write(
                `\rEpoch #${epoch.toString()} | resolve nonce observed without canonical receipt | ${pending.hash.slice(0, 10)}...   `,
              );
              await delay(1500);
              continue;
            }
            consumedNonceMismatchSinceMs = null;
            if (pending.epoch < epoch) {
              // T-13 deadlock fix #2: chain already moved past pending.epoch AND nonce is NOT mined or pending on either RPC.
              const lastActivityMs = Math.max(pending.submittedAt, pending.lastBroadcastAt ?? 0);
              if (Date.now() - lastActivityMs >= STALE_PENDING_CLEAR_GRACE_MS) {
                console.warn(
                  `\nPending resolve for past epoch #${pending.epoch.toString()} (nonce ${pending.nonce}) was dropped and chain is at epoch #${epoch.toString()}; clearing stale pending state.`,
                );
                await sendTelegramAlert(
                  `Cleared dropped stale pending resolve for past epoch #${pending.epoch.toString()} (nonce ${pending.nonce}) while chain is on epoch #${epoch.toString()}.`,
                  `pending-stale-epoch-cleared-${pending.epoch.toString()}`,
                );
                pendingResolve = savePendingResolve(null);
                await delay(400);
                continue;
              }
              console.warn(
                `\nPending resolve for past epoch #${pending.epoch.toString()} has no receipt while chain is at epoch #${epoch.toString()}; waiting grace window before clearing stale state.`,
              );
              await delay(3000);
              continue;
            }
            const currentBumpCount = pending.feeBumpCount ?? 0;
            const elapsedSinceSubmitMs = Date.now() - pending.submittedAt;
            if (
              currentBumpCount < MAX_PENDING_RESOLVE_FEE_BUMPS &&
              elapsedSinceSubmitMs >= PENDING_RESOLVE_FEE_BUMP_AFTER_MS * (currentBumpCount + 1)
            ) {
              try {
                const bumped = await tryFeeBumpPendingResolve({
                  pending,
                  accountAddress: account.address,
                  account,
                  contractAddress,
                  publicClient,
                  walletClient,
                });
                if (bumped) {
                  pendingResolve = bumped;
                  await delay(1500);
                  continue;
                }
              } catch (bumpErr) {
                console.warn(
                  `\n[keeper] Bounded fee-bump skipped for epoch ${pending.epoch.toString()}: ${describeKeeperError(bumpErr, 120)}`,
                );
              }
            }
            const lastBroadcastAt = Math.max(
              pending.lastBroadcastAt ?? 0,
              lastInMemoryBroadcastAtByHash.get(pending.hash.toLowerCase()) ?? 0,
            );
            if (Date.now() - lastBroadcastAt >= PENDING_RESOLVE_REBROADCAST_INTERVAL_MS) {
              pendingResolve = await broadcastPendingResolve({
                pending,
                expectedSigner: account.address,
                contractAddress,
                walletClient,
                persistMetadata: false,
              });
            }
            process.stdout.write(`\rEpoch #${epoch.toString()} | resolve tx unresolved | ${pending.hash.slice(0, 10)}...   `);
            await sleepOrWakeOnNewHead(1500, () => true);
            continue;
          }
        } catch (receiptCheckErr) {
          const receiptCheckMsg = receiptCheckErr instanceof Error ? (receiptCheckErr.message ?? "") : String(receiptCheckErr);
          if (isNetworkLikeError(receiptCheckMsg)) {
            console.warn(`\nPending resolve confirmation failed (network): ${describeKeeperError(receiptCheckMsg, 100)}`);
          } else {
            console.log(
              `\nPending resolve confirmation failed closed: ${describeKeeperError(receiptCheckMsg, 100)}`,
            );
          }
          await delay(3000);
          continue;
        }
      }

      const blockReady =
        epochEndBlock === undefined ||
        headBlock === undefined ||
        (totalPool === 0n ? headBlock >= epochEndBlock : headBlock > epochEndBlock + 1n);
      const shouldResolve =
        secondsLeft <= -GRACE_SECONDS &&
        blockReady &&
        !isResolved &&
        hasResolvableWork;

      if (shouldResolve) {
        const resolveStep =
          deriveResolveStepFromSnapshot(eligibility) ??
          await readAgreedKeeperResolveStep(
            agreementClients,
            contractAddress,
            epoch,
          );
        if (resolveStep.step === "already_resolved") {
          consecutiveErrors = 0;
          consecutiveNetworkErrors = 0;
          process.stdout.write(`\rEpoch #${epoch.toString()} | already resolved   `);
          await delay(400);
          continue;
        }
        if (resolveStep.step === "solo_standing_paused") {
          consecutiveErrors = 0;
          consecutiveNetworkErrors = 0;
          nextLoopDelayMs = wsConnected ? 15_000 : 5000;
          process.stdout.write(`\rEpoch #${epoch.toString()} | solo standing order paused (balance protected)   `);
          await sleepOrWakeOnNewHead(nextLoopDelayMs);
          continue;
        }
        if (resolveStep.step === "wait_reveal") {
          consecutiveErrors = 0;
          consecutiveNetworkErrors = 0;
          nextLoopDelayMs = 800;
          if (wsConnected) nextLoopDelayMs = 4000;
          process.stdout.write(
            `\rEpoch #${epoch.toString()} | committed, awaiting reveal block #${(resolveStep.revealBlock + 1n).toString()} (head #${resolveStep.headBlock.toString()})   `,
          );
          await sleepOrWakeOnNewHead(nextLoopDelayMs, (bn) => bn > resolveStep.revealBlock);
          continue;
        }
        if (hasActiveBootstrapPendingResolve(account.address, epoch)) {
          consecutiveErrors = 0;
          consecutiveNetworkErrors = 0;
          process.stdout.write(`\rEpoch #${epoch.toString()} | bootstrap resolve active, yielding   `);
          await sleepOrWakeOnNewHead(1500, () => true);
          continue;
        }
        let acquiredResolveLock = false;
        try {
          acquiredResolveLock = acquireExpiringLock(
            BOOTSTRAP_RESOLVE_LOCK_NAME,
            BOT_RESOLVE_LOCK_OWNER,
            BOOTSTRAP_RESOLVE_LOCK_TTL_MS,
          );
        } catch {
          acquiredResolveLock = true;
        }
        if (!acquiredResolveLock) {
          consecutiveErrors = 0;
          consecutiveNetworkErrors = 0;
          process.stdout.write(`\rEpoch #${epoch.toString()} | bootstrap resolve lock held, yielding   `);
          await delay(1500);
          continue;
        }
        const poolStr = formatUnits(totalPool, 18);
        console.log(`\nRunning ${resolveStep.step} for epoch ${epoch.toString()} (pool: ${poolStr} LINEA, overdue ${overdue}s)...`);
        try {
          pendingResolve = await tryResolveEpochAction({
            action: resolveStep.step,
            accountAddress: account.address,
            account,
            contractAddress,
            epoch,
            gasLimitMarginPercent: GAS_LIMIT_MARGIN_PERCENT,
            publicClient,
            agreementClients,
            walletClient,
          });
          unboundNonceTracker = null;
          consecutiveErrors = 0;
          consecutiveNetworkErrors = 0;
        } catch (txErr) {
          if (txErr instanceof KeeperUnboundPendingNonceError) {
            if (hasActiveBootstrapPendingResolve(account.address, epoch)) {
              consecutiveErrors = 0;
              consecutiveNetworkErrors = 0;
              unboundNonceTracker = null;
              await delay(1500);
              continue;
            }
            const nowMs = Date.now();
            if (!unboundNonceTracker || unboundNonceTracker.nonce !== txErr.latestNonce) {
              unboundNonceTracker = { nonce: txErr.latestNonce, firstSeenAtMs: nowMs };
            }
            if (nowMs - unboundNonceTracker.firstSeenAtMs >= UNBOUND_NONCE_SELF_HEAL_AFTER_MS) {
              const healedHash = await trySelfHealUnboundNonce({
                latestNonce: txErr.latestNonce,
                accountAddress: account.address,
                account,
                epoch,
                publicClient,
                walletClient,
              }).catch(() => null);
              if (healedHash) {
                unboundNonceTracker = null;
                consecutiveErrors = 0;
                consecutiveNetworkErrors = 0;
                await delay(2000);
                continue;
              }
            }
          }
          const errMessage = txErr instanceof Error ? txErr.message : String(txErr);
          const errStr = errMessage.toLowerCase();
          const safeErr = describeKeeperError(errMessage);
          if (isSkippableResolveError(errStr)) {
            consecutiveErrors = 0;
            consecutiveNetworkErrors = 0;
            console.log(`Epoch ${epoch.toString()} skipped (${safeErr})`);
            await delay(1500);
          } else {
            await sendTelegramAlert(
              `resolve tx error on epoch \`${epoch.toString()}\`\n\`${formatTelegramCodeText(safeErr)}\``,
              "resolve-tx-error",
            );
            throw txErr;
          }
        } finally {
          try {
            releaseExpiringLock(BOOTSTRAP_RESOLVE_LOCK_NAME, BOT_RESOLVE_LOCK_OWNER);
          } catch {
            // best effort lock release
          }
        }
      } else {
        unboundNonceTracker = null;
        consecutiveErrors = 0;
        consecutiveNetworkErrors = 0;
        const display = isResolved
          ? "resolved"
          : secondsLeft <= 0
            ? !hasResolvableWork
              ? "idle | no bets"
              : `pending | grace ${Math.max(0, GRACE_SECONDS - overdue)}s`
            : "open";
        process.stdout.write(
          `\rEpoch #${epoch.toString()} | ${Math.max(0, secondsLeft)}s left | ${display}   `,
        );
      }
    } catch (error) {
      consecutiveErrors += 1;
      const msg = error instanceof Error ? error.message : String(error);
      const low = msg.toLowerCase();
      const safeMessage = describeKeeperError(msg);
      if (isNetworkLikeError(low)) {
        consecutiveNetworkErrors += 1;
      } else {
        consecutiveNetworkErrors = 0;
      }
      if (isSkippableResolveError(low)) {
        console.log(`\n[skip] ${safeMessage}`);
      } else {
        console.log(`\nKeeper error: ${safeMessage}`);
      }

      if (consecutiveNetworkErrors >= 3) {
        await sendTelegramAlert(
          `network/rpc instability x${consecutiveNetworkErrors}\n\`${formatTelegramCodeText(safeMessage)}\``,
          "rpc-instability",
          10 * 60_000,
        );
      }
      if (consecutiveErrors >= 5) {
        await sendTelegramAlert(
          `consecutive errors x${consecutiveErrors}\n\`${formatTelegramCodeText(safeMessage)}\``,
          "consecutive-errors",
          10 * 60_000,
        );
      }
      const errorBackoffMs = Math.min(30_000, 1500 * (2 ** Math.min(consecutiveErrors - 1, 5)));
      nextLoopDelayMs = Math.max(nextLoopDelayMs, errorBackoffMs);
    }

    const loopDelay = consecutiveErrors > 0 ? nextLoopDelayMs : pendingResolve != null ? 1200 : nextLoopDelayMs;
    await sleepOrWakeOnNewHead(
      loopDelay,
      consecutiveErrors > 0
        ? undefined
        : pendingResolve != null
          ? () => true
          : lastObservedHasWork && !lastObservedIsResolved && lastObservedEpochEndBlock !== null
            ? (bn) => bn >= lastObservedEpochEndBlock!
            : undefined,
    );
  }
  } finally {
    unwatchNewHeads?.();
  }
}

const isBotDirectEntrypoint = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return resolve(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isBotDirectEntrypoint && process.env.BOT_NO_AUTORUN !== "1") {
  const botController = new AbortController();
  const onIpcMessage = (msg: unknown) => {
    if (msg && typeof msg === "object" && (msg as { type?: unknown }).type === "shutdown") {
      botController.abort();
    }
  };
  if (typeof process.send === "function") {
    process.on("message", onIpcMessage);
  }
  runKeeperBotService({ signal: botController.signal })
    .then(() => {
      if (typeof process.send === "function") {
        process.off("message", onIpcMessage);
      }
      process.exit(0);
    })
    .catch((err) => {
      if (typeof process.send === "function") {
        process.off("message", onIpcMessage);
      }
      console.error("[keeper] Fatal startup error:", describeKeeperError(err));
      process.exit(1);
    });
}

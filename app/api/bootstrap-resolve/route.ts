import { NextResponse } from "next/server";
import { encodeFunctionData, keccak256, toHex } from "viem";
import type { Abi, Hex, PublicClient } from "viem";
import {
  assertKeeperFeeBudget,
  getKeeperDailyBudgetPolicy,
  getKeeperFeeOverrides,
} from "../../lib/lineaFees";
import {
  estimateLineaGasAndFees,
  recordLineaEstimateGasShadow,
} from "../../lib/lineaEstimateGasShadow";
import {
  assertKeeperReceiptFinality,
  assertKeeperSignedTransactionIntegrity,
  fingerprintKeeperEligibility,
  fingerprintKeeperNonce,
  fingerprintKeeperReceipt,
  KeeperRpcAgreementError,
  KeeperSignedTransactionIntegrityError,
  readWithExactKeeperRpcAgreement,
} from "../../../server/keeperSigningSafety";
import { parseRequiredRuntimeFinalityBlocks } from "../../../config/productionRuntime";
import type {
  KeeperCanonicalBlockObservation,
  KeeperEligibilityObservation,
  KeeperNonceObservation,
  KeeperReceiptObservation,
} from "../../../server/keeperSigningSafety";
import {
  deleteMetaJson,
  readMetaJsonStrict,
  setMetaJson,
} from "../../../server/storage";
import { enforceSharedRateLimit } from "../_lib/sharedRateLimit";
import { logRouteError } from "../_lib/routeError";
import { applyNoStoreHeaders } from "../_lib/responseHeaders";
import {
  acquireResolveLock,
  APP_CHAIN,
  assertBootstrapKeeperBudgetReady,
  BOOTSTRAP_GAME_ABI,
  BOOTSTRAP_RESOLVE_ABI,
  BOOTSTRAP_RPC_UNAVAILABLE_RETRY_MS,
  CONTRACT_ADDRESS,
  getBootstrapAgreementClients,
  getBootstrapBroadcastClient,
  getBootstrapKeeperAccount,
  getResolveNoopReason,
  isAuthorizedBootstrapRequest,
  isLocalDevBootstrapRequest,
  isRpcReadRetryableError,
  releaseResolveLock,
  reserveBootstrapKeeperDailyBudget,
  RESOLVE_OPERATION_LOCK_TTL_MS,
  RESOLVE_THROTTLE_MS,
} from "./shared";

const INSUFFICIENT_FUNDS_RETRY_MS = 300_000;
const RESOLVE_RECEIPT_TIMEOUT_MS = 25_000;
const BOOTSTRAP_STALE_PENDING_EXPIRY_MS = 30 * 60 * 1000;
const RESOLVE_GAS_BUFFER_PERCENT = 150n;
const ZERO_CONTENT_LENGTH_RE = /^0$/;
const BOOTSTRAP_PENDING_RESOLVE_META_KEY = "bootstrap:pendingResolve:v1";
const BOOTSTRAP_KEEPER_DAILY_BUDGET_POLICY = getKeeperDailyBudgetPolicy(
  APP_CHAIN.id,
);
const HASH_RE = /^0x[a-fA-F0-9]{64}$/;
const SERIALIZED_TRANSACTION_RE = /^0x(?:[a-fA-F0-9]{2})+$/;
const PENDING_STATES = new Set(["signed", "submitted"]);
const FINAL_STATES = new Set(["success", "reverted"]);

function getKeeperFinalityBlocks() {
  return parseRequiredRuntimeFinalityBlocks(process.env.INDEXER_FINALITY_BLOCKS);
}

type BootstrapAgreementClients = ReturnType<
  typeof getBootstrapAgreementClients
>["clients"];
type BootstrapPublicClient = BootstrapAgreementClients[number];
type BootstrapResolveActionName =
  | "resolveEpoch"
  | "commitResolve"
  | "revealResolve"
  | "recommitResolve";
const VALID_BOOTSTRAP_RESOLVE_ACTIONS = new Set<BootstrapResolveActionName>([
  "resolveEpoch",
  "commitResolve",
  "revealResolve",
  "recommitResolve",
]);
type BootstrapPendingResolveRecord = {
  epoch: string;
  action?: BootstrapResolveActionName;
  signer: `0x${string}`;
  nonce: number;
  hash: `0x${string}`;
  serializedTransaction: Hex;
  signedAt: number;
  state: "signed" | "submitted" | "success" | "reverted";
};

class BootstrapPendingResolveRecordError extends Error {
  constructor(reason: string) {
    super(`bootstrap_pending_record_invalid reason=${reason}`);
    this.name = "BootstrapPendingResolveRecordError";
  }
}

async function hasUnexpectedRequestBody(request: Request) {
  const contentLength = request.headers.get("content-length")?.trim();
  if (contentLength) {
    if (!ZERO_CONTENT_LENGTH_RE.test(contentLength)) return true;
    if (request.body === null) return false;
  }
  if (request.body === null) return false;
  const reader = request.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return false;
      if (value && value.byteLength > 0) {
        await reader.cancel().catch(() => undefined);
        return true;
      }
    }
  } catch {
    return true;
  }
}

function json(payload: Record<string, unknown>, init?: ResponseInit) {
  return applyNoStoreHeaders(NextResponse.json(payload, init));
}

function isKeeperInsufficientFundsError(message: string) {
  const lower = message.toLowerCase();
  return (
    lower.includes("insufficient funds") ||
    lower.includes("exceeds the balance of the account")
  );
}

function isReceiptPendingError(message: string) {
  const lower = message.toLowerCase();
  return (
    lower.includes("timed out") ||
    lower.includes("timeout") ||
    lower.includes("transaction receipt") &&
      (lower.includes("not found") || lower.includes("could not be found"))
  );
}

function isPendingResolveRecord(value: unknown): value is BootstrapPendingResolveRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<BootstrapPendingResolveRecord>;
  return (
    typeof record.epoch === "string" &&
    /^\d+$/.test(record.epoch) &&
    (record.action === undefined ||
      VALID_BOOTSTRAP_RESOLVE_ACTIONS.has(record.action)) &&
    typeof record.signer === "string" &&
    /^0x[a-fA-F0-9]{40}$/.test(record.signer) &&
    Number.isSafeInteger(record.nonce) &&
    (record.nonce ?? -1) >= 0 &&
    typeof record.hash === "string" &&
    HASH_RE.test(record.hash) &&
    typeof record.serializedTransaction === "string" &&
    SERIALIZED_TRANSACTION_RE.test(record.serializedTransaction) &&
    Number.isSafeInteger(record.signedAt) &&
    (record.signedAt ?? 0) > 0 &&
    typeof record.state === "string" &&
    (PENDING_STATES.has(record.state) || FINAL_STATES.has(record.state))
  );
}

function readPendingResolveRecord() {
  let stored: { found: false } | { found: true; value: unknown };
  try {
    stored = readMetaJsonStrict<unknown>(BOOTSTRAP_PENDING_RESOLVE_META_KEY);
  } catch {
    throw new BootstrapPendingResolveRecordError("json");
  }
  if (!stored.found) return null;
  const value = stored.value;
  if (!isPendingResolveRecord(value)) {
    throw new BootstrapPendingResolveRecordError("shape");
  }
  return value;
}

function savePendingResolveRecord(record: BootstrapPendingResolveRecord) {
  setMetaJson(BOOTSTRAP_PENDING_RESOLVE_META_KEY, record);
  return record;
}

function expectedResolveData(
  epoch: string,
  action: BootstrapResolveActionName = "commitResolve",
) {
  return encodeFunctionData({
    abi: BOOTSTRAP_RESOLVE_ABI,
    functionName: action,
    args: [BigInt(epoch)],
  });
}

function assertBootstrapPendingResolveIntegrity(
  record: BootstrapPendingResolveRecord,
  expectedSigner: `0x${string}`,
  expectedEpoch?: bigint,
) {
  if (expectedEpoch !== undefined && BigInt(record.epoch) !== expectedEpoch) {
    throw new BootstrapPendingResolveRecordError("epoch_mismatch");
  }
  return assertKeeperSignedTransactionIntegrity(record, {
    chainId: APP_CHAIN.id,
    signer: expectedSigner,
    to: CONTRACT_ADDRESS,
    data: expectedResolveData(record.epoch, record.action ?? "commitResolve"),
  });
}

type V11BootstrapResolveStep =
  | BootstrapResolveActionName
  | "wait_reveal"
  | "already_resolved"
  | "solo_standing_paused";

async function readBootstrapResolveStep(
  client: BootstrapPublicClient,
  epoch: bigint,
): Promise<{
  step: V11BootstrapResolveStep;
  revealBlock: bigint;
  headBlock: bigint;
}> {
  const headBlock = await client.getBlockNumber();
  const [epochData, epochEndBlockRaw] = await Promise.all([
    client.readContract({
      address: CONTRACT_ADDRESS,
      abi: BOOTSTRAP_RESOLVE_ABI,
      functionName: "epochs",
      args: [epoch],
      blockNumber: headBlock,
    }) as Promise<
      readonly [
        bigint,
        bigint,
        bigint,
        bigint,
        bigint | number,
        bigint | number,
        boolean,
        boolean,
        boolean,
        boolean,
        `0x${string}`,
        bigint | number,
      ]
    >,
    client.readContract({
      address: CONTRACT_ADDRESS,
      abi: BOOTSTRAP_RESOLVE_ABI,
      functionName: "epochEndBlock",
      blockNumber: headBlock,
    }) as Promise<bigint | number>,
  ]);
  const revealBlock = BigInt(epochData[4]);
  const resolveCommitted = Boolean(epochData[6]);
  const resolved = Boolean(epochData[7]);
  if (resolved) return { step: "already_resolved", revealBlock, headBlock };
  if (!resolveCommitted) {
    // V11.2 block-anchored 1-tx resolve: entropy block is epochEndBlock + 1 (strictly after betting closes).
    const fastTarget = BigInt(epochEndBlockRaw) + 1n;
    if (headBlock <= fastTarget) {
      return { step: "wait_reveal", revealBlock: fastTarget, headBlock };
    }
    const soloPausedRaw = await client.readContract({
      address: CONTRACT_ADDRESS,
      abi: BOOTSTRAP_GAME_ABI,
      functionName: "isSoloStandingPaused",
      blockNumber: headBlock,
    });
    if (Boolean(soloPausedRaw)) return { step: "solo_standing_paused", revealBlock: 0n, headBlock };
    if (headBlock > fastTarget + 255n) {
      return { step: "commitResolve", revealBlock: fastTarget, headBlock };
    }
    return { step: "resolveEpoch", revealBlock: fastTarget, headBlock };
  }
  if (headBlock <= revealBlock) {
    return { step: "wait_reveal", revealBlock, headBlock };
  }
  const soloPausedRaw = await client.readContract({
    address: CONTRACT_ADDRESS,
    abi: BOOTSTRAP_GAME_ABI,
    functionName: "isSoloStandingPaused",
    blockNumber: headBlock,
  });
  if (Boolean(soloPausedRaw)) return { step: "solo_standing_paused", revealBlock: 0n, headBlock };
  if (headBlock > revealBlock + 255n) {
    return { step: "recommitResolve", revealBlock, headBlock };
  }
  return { step: "revealResolve", revealBlock, headBlock };
}

function readAgreedBootstrapResolveStep(
  clients: BootstrapAgreementClients,
  epoch: bigint,
) {
  return readWithExactKeeperRpcAgreement(
    "bootstrap_resolve_step",
    [
      () => readBootstrapResolveStep(clients[0], epoch),
      () => readBootstrapResolveStep(clients[1], epoch),
    ],
    (obs) => `${obs.step}:${obs.revealBlock.toString()}`,
  );
}

async function readBootstrapEligibility(
  client: BootstrapPublicClient,
): Promise<KeeperEligibilityObservation> {
  const headBlock = await client.getBlockNumber();
  const [epoch, endTime, epochEndBlockRaw] = await Promise.all([
    client.readContract({
      address: CONTRACT_ADDRESS,
      abi: BOOTSTRAP_RESOLVE_ABI,
      functionName: "currentEpoch",
      blockNumber: headBlock,
    }) as Promise<bigint>,
    client.readContract({
      address: CONTRACT_ADDRESS,
      abi: BOOTSTRAP_RESOLVE_ABI,
      functionName: "epochEndTime",
      blockNumber: headBlock,
    }) as Promise<bigint>,
    client.readContract({
      address: CONTRACT_ADDRESS,
      abi: BOOTSTRAP_RESOLVE_ABI,
      functionName: "epochEndBlock",
      blockNumber: headBlock,
    }) as Promise<bigint | number>,
  ]);
  const epochData = (await client.readContract({
    address: CONTRACT_ADDRESS,
    abi: BOOTSTRAP_RESOLVE_ABI,
    functionName: "epochs",
    args: [epoch],
    blockNumber: headBlock,
  })) as readonly [
    bigint,
    bigint,
    bigint,
    bigint,
    bigint | number,
    bigint | number,
    boolean,
    boolean,
    boolean,
    boolean,
    `0x${string}`,
    bigint,
  ];
  return {
    epoch,
    endTime,
    epochEndBlock: BigInt(epochEndBlockRaw),
    headBlock,
    totalPool: epochData[0],
    isResolved: Boolean(epochData[7]),
  };
}

function readAgreedBootstrapEligibility(clients: BootstrapAgreementClients) {
  return readWithExactKeeperRpcAgreement(
    "bootstrap_eligibility",
    [
      () => readBootstrapEligibility(clients[0]),
      () => readBootstrapEligibility(clients[1]),
    ],
    fingerprintKeeperEligibility,
  );
}

async function readBootstrapNonce(
  client: BootstrapPublicClient,
  address: `0x${string}`,
): Promise<KeeperNonceObservation> {
  const [latestNonce, pendingNonce] = await Promise.all([
    client.getTransactionCount({ address, blockTag: "latest" }),
    client.getTransactionCount({ address, blockTag: "pending" }),
  ]);
  return { latestNonce, pendingNonce };
}

function readAgreedBootstrapNonce(
  clients: BootstrapAgreementClients,
  address: `0x${string}`,
) {
  return readWithExactKeeperRpcAgreement(
    "bootstrap_nonce",
    [
      () => readBootstrapNonce(clients[0], address),
      () => readBootstrapNonce(clients[1], address),
    ],
    fingerprintKeeperNonce,
  );
}

async function readBootstrapReceipt(
  client: BootstrapPublicClient,
  hash: `0x${string}`,
  waitForReceipt: boolean,
): Promise<KeeperReceiptObservation | null> {
  try {
    const receipt = waitForReceipt
      ? await client.waitForTransactionReceipt({
          hash,
          timeout: RESOLVE_RECEIPT_TIMEOUT_MS,
        })
      : await client.getTransactionReceipt({ hash });
    return {
      status: receipt.status === "success" ? "success" : "reverted",
      transactionHash: receipt.transactionHash,
      blockHash: receipt.blockHash,
      blockNumber: receipt.blockNumber,
      transactionIndex: receipt.transactionIndex,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isReceiptPendingError(message)) return null;
    throw err;
  }
}

function readAgreedBootstrapReceipt(
  clients: BootstrapAgreementClients,
  hash: `0x${string}`,
  waitForReceipt: boolean,
) {
  return readWithExactKeeperRpcAgreement(
    "bootstrap_receipt",
    [
      () => readBootstrapReceipt(clients[0], hash, waitForReceipt),
      () => readBootstrapReceipt(clients[1], hash, waitForReceipt),
    ],
    fingerprintKeeperReceipt,
  );
}

async function readBootstrapCanonicalBlock(
  client: BootstrapPublicClient,
  receipt: KeeperReceiptObservation,
  finalityBlocks: bigint,
): Promise<KeeperCanonicalBlockObservation> {
  const headBlock = await client.getBlockNumber();
  if (headBlock < receipt.blockNumber + finalityBlocks) {
    return { headBlock, blockHash: null };
  }
  const block = await client.getBlock({ blockNumber: receipt.blockNumber });
  return { headBlock, blockHash: block.hash };
}

async function hasAgreedBootstrapReceiptFinality(
  clients: BootstrapAgreementClients,
  receipt: KeeperReceiptObservation,
) {
  const finalityBlocks = getKeeperFinalityBlocks();
  const observations = await Promise.all([
    readBootstrapCanonicalBlock(clients[0], receipt, finalityBlocks),
    readBootstrapCanonicalBlock(clients[1], receipt, finalityBlocks),
  ]) as [KeeperCanonicalBlockObservation, KeeperCanonicalBlockObservation];
  return assertKeeperReceiptFinality(receipt, finalityBlocks, observations);
}

async function confirmBootstrapSubmission(
  clients: BootstrapAgreementClients,
  record: BootstrapPendingResolveRecord,
  options: { waitForReceipt?: boolean } = {},
) {
  const receipt = await readAgreedBootstrapReceipt(
    clients,
    record.hash,
    options.waitForReceipt !== false,
  );
  const nonce = await readAgreedBootstrapNonce(clients, record.signer);
  if (
    receipt &&
    (receipt.transactionHash.toLowerCase() !== record.hash.toLowerCase() ||
      nonce.latestNonce <= record.nonce)
  ) {
    throw new KeeperRpcAgreementError("bootstrap_receipt_nonce");
  }
  const finalized = receipt
    ? await hasAgreedBootstrapReceiptFinality(clients, receipt)
    : false;
  return { receipt, nonce, finalized };
}

async function broadcastSignedResolve(
  publicClient: Pick<BootstrapPublicClient, "sendRawTransaction">,
  record: BootstrapPendingResolveRecord,
  expectedSigner: `0x${string}`,
  expectedEpoch: bigint,
) {
  await assertBootstrapPendingResolveIntegrity(
    record,
    expectedSigner,
    expectedEpoch,
  );
  let broadcastHash: `0x${string}`;
  try {
    broadcastHash = await publicClient.sendRawTransaction({
      serializedTransaction: record.serializedTransaction,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const noopReason = getResolveNoopReason(message);
    if (noopReason === "resolve_tx_known" || noopReason === "resolve_nonce_already_used") {
      return record.hash;
    }
    throw err;
  }
  if (broadcastHash.toLowerCase() !== record.hash.toLowerCase()) {
    throw new KeeperRpcAgreementError("bootstrap_submission_hash");
  }
  return broadcastHash;
}

function pendingResolveResponse(record: BootstrapPendingResolveRecord) {
  return json({
    ok: true,
    action: "pending",
    reason: "resolve_receipt_timeout",
    currentEpoch: record.epoch,
    hash: record.hash,
    retryAfter: Math.max(1, Math.ceil(RESOLVE_THROTTLE_MS / 1000)),
  });
}

async function confirmedResolveResponse(
  clients: BootstrapAgreementClients,
  record: BootstrapPendingResolveRecord,
  receipt: KeeperReceiptObservation,
) {
  // A final state is derived from a two-RPC receipt, never trusted from mutable
  // metadata. Clear the pending-only record only after every receipt-dependent
  // read succeeds, before allowing a later new nonce.
  let response: NextResponse;
  if (receipt.status === "reverted") {
    const latestEligibility = await readAgreedBootstrapEligibility(clients);
    const submittedEpoch = BigInt(record.epoch);
    if (latestEligibility.epoch > submittedEpoch) {
      response = json({
        ok: true,
        action: "noop",
        reason: "epoch_no_longer_current",
        currentEpoch: record.epoch,
        latestEpoch: latestEligibility.epoch.toString(),
        hash: record.hash,
      });
    } else if (
      latestEligibility.epoch === submittedEpoch &&
      latestEligibility.isResolved
    ) {
      response = json({
        ok: true,
        action: "noop",
        reason: "epoch_already_resolved",
        currentEpoch: record.epoch,
        hash: record.hash,
      });
    } else if (latestEligibility.epoch < submittedEpoch) {
      throw new KeeperRpcAgreementError("bootstrap_reverted_epoch");
    } else {
      response = json({
        ok: true,
        action: "noop",
        reason: "resolve_tx_reverted",
        currentEpoch: record.epoch,
        hash: record.hash,
        retryAfter: Math.max(1, Math.ceil(RESOLVE_THROTTLE_MS / 1000)),
      });
    }
  } else {
    response = json({
      ok: true,
      action: "sent",
      currentEpoch: record.epoch,
      hash: record.hash,
      txStatus: receipt.status,
    });
  }

  deleteMetaJson(BOOTSTRAP_PENDING_RESOLVE_META_KEY);
  return response;
}

async function resumePendingResolve(
  clients: BootstrapAgreementClients,
  broadcastClient: Pick<BootstrapPublicClient, "sendRawTransaction">,
  record: BootstrapPendingResolveRecord,
  expectedSigner: `0x${string}`,
  expectedEpoch: bigint,
) {
  // A restored or crash-surviving record is untrusted until its complete signed
  // envelope is locally bound to this route's signer, chain, nonce and call.
  await assertBootstrapPendingResolveIntegrity(
    record,
    expectedSigner,
    expectedEpoch,
  );
  let confirmation = await confirmBootstrapSubmission(clients, record);
  if (confirmation.receipt && confirmation.finalized) {
    return confirmedResolveResponse(clients, record, confirmation.receipt);
  }
  if (confirmation.receipt) return pendingResolveResponse(record);
  if (
    confirmation.nonce.latestNonce > record.nonce ||
    confirmation.nonce.pendingNonce > record.nonce
  ) {
    return pendingResolveResponse(record);
  }

  await broadcastSignedResolve(
    broadcastClient,
    record,
    expectedSigner,
    expectedEpoch,
  );
  const submittedRecord = savePendingResolveRecord({
    ...record,
    state: "submitted",
  });
  confirmation = await confirmBootstrapSubmission(clients, submittedRecord);
  if (!confirmation.receipt || !confirmation.finalized) {
    return pendingResolveResponse(submittedRecord);
  }
  return confirmedResolveResponse(clients, submittedRecord, confirmation.receipt);
}

export async function POST(request: Request) {
  if (!isAuthorizedBootstrapRequest(request)) {
    return json({ ok: false, reason: "bootstrap_unauthorized" }, { status: 403 });
  }
  if (await hasUnexpectedRequestBody(request)) {
    return json({ ok: false, reason: "bootstrap_body_not_supported" }, { status: 413 });
  }

  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-bootstrap-resolve",
    limit: isLocalDevBootstrapRequest(request) ? 60 : 12,
    windowMs: 60_000,
  });
  if (rateLimited) return applyNoStoreHeaders(rateLimited);

  const keeperKeyConfigured = Boolean(
    process.env.BOOTSTRAP_KEEPER_PRIVATE_KEY?.trim(),
  );
  const account = getBootstrapKeeperAccount();
  if (!account) {
    if (keeperKeyConfigured) {
      logRouteError("api/bootstrap-resolve", new Error("bootstrap keeper key is configured but invalid"), {
        phase: "keeper-config",
      });
      return json({ ok: false, reason: "bootstrap_keeper_misconfigured" }, { status: 500 });
    }
    return json({ ok: true, action: "noop", reason: "bootstrap_keeper_disabled" });
  }

  try {
    // Validate the finality policy before any RPC, nonce, fee, signing, or
    // broadcast work. A configured bootstrap keeper must never create an
    // intent that the runtime cannot later reconcile safely.
    getKeeperFinalityBlocks();
    assertBootstrapKeeperBudgetReady();
  } catch (error) {
    logRouteError("api/bootstrap-resolve", error, { phase: "keeper-config" });
    return json(
      { ok: false, reason: "bootstrap_keeper_misconfigured" },
      { status: 500 },
    );
  }

  try {
    const pendingRecord = readPendingResolveRecord();
    if (pendingRecord) {
      // Validate persisted state before touching RPCs so corruption or a bad
      // restore always becomes an explicit reconciliation condition.
      await assertBootstrapPendingResolveIntegrity(pendingRecord, account.address);
    }
    const { clients } = getBootstrapAgreementClients();
    const eligibility = await readAgreedBootstrapEligibility(clients);
    let currentEpoch = eligibility.epoch;
    const totalPool = eligibility.totalPool;
    const isResolved = eligibility.isResolved;
    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    const isBlockExpired =
      eligibility.epochEndBlock !== undefined &&
      eligibility.headBlock !== undefined &&
      eligibility.headBlock >= eligibility.epochEndBlock;
    const isExpired = nowSec >= eligibility.endTime || isBlockExpired;

    if (pendingRecord) {
      const storedEpoch = BigInt(pendingRecord.epoch);
      if (storedEpoch !== currentEpoch || FINAL_STATES.has(pendingRecord.state)) {
        // Stale epochs must never be rebroadcast, and mutable final-state labels
        // must never authorize a fresh signature. Only a matching two-RPC
        // receipt — or proven nonce/expiry clearance on a past epoch — may clear it.
        const confirmation = await confirmBootstrapSubmission(
          clients,
          pendingRecord,
          { waitForReceipt: false },
        );
        if (
          confirmation.receipt &&
          !confirmation.finalized &&
          !FINAL_STATES.has(pendingRecord.state)
        ) {
          return pendingResolveResponse(pendingRecord);
        }
        if (
          !confirmation.receipt &&
          !FINAL_STATES.has(pendingRecord.state) &&
          storedEpoch < currentEpoch
        ) {
          const nonceConsumed = confirmation.nonce.latestNonce > pendingRecord.nonce;
          const droppedAndExpired =
            confirmation.nonce.latestNonce === pendingRecord.nonce &&
            confirmation.nonce.pendingNonce === pendingRecord.nonce &&
            Date.now() - pendingRecord.signedAt > BOOTSTRAP_STALE_PENDING_EXPIRY_MS;
          if (nonceConsumed || droppedAndExpired) {
            deleteMetaJson(BOOTSTRAP_PENDING_RESOLVE_META_KEY);
            return json({
              ok: true,
              action: "noop",
              reason: "stale_pending_record_cleared",
              currentEpoch: currentEpoch.toString(),
              clearedEpoch: pendingRecord.epoch,
            });
          }
        }
        if (!confirmation.receipt || !confirmation.finalized) {
          throw new BootstrapPendingResolveRecordError(
            confirmation.receipt
              ? "receipt_unfinalized"
              : storedEpoch === currentEpoch
              ? "final_state_unverified"
              : "epoch_mismatch_unresolved",
          );
        }
        return confirmedResolveResponse(
          clients,
          pendingRecord,
          confirmation.receipt,
        );
      }
    }

    if (isResolved || !isExpired) {
      return json({
        ok: true,
        action: "noop",
        currentEpoch: currentEpoch.toString(),
        isResolved,
        isExpired,
      });
    }

    // Skip empty epochs: LineaOreV11 advances expired empty epochs in 1 tx on the next returning bet.
    if (totalPool === 0n) {
      return json({
        ok: true,
        action: "noop",
        reason: "epoch_empty",
        currentEpoch: currentEpoch.toString(),
        isResolved,
        isExpired,
      });
    }

    if (pendingRecord && PENDING_STATES.has(pendingRecord.state)) {
      if (!(await acquireResolveLock(currentEpoch))) {
        return json({
          ok: true,
          action: "noop",
          reason: "bootstrap_resolve_throttled",
          currentEpoch: currentEpoch.toString(),
          retryAfter: Math.max(1, Math.ceil(RESOLVE_OPERATION_LOCK_TTL_MS / 1000)),
        });
      }
      try {
        const broadcastClient = getBootstrapBroadcastClient();
        return await resumePendingResolve(
          clients,
          broadcastClient,
          pendingRecord,
          account.address,
          currentEpoch,
        );
      } finally {
        await releaseResolveLock();
      }
    }

    const nonceObservation = await readAgreedBootstrapNonce(
      clients,
      account.address,
    );
    let { latestNonce, pendingNonce } = nonceObservation;
    if (pendingNonce > latestNonce) {
      // A dedicated bootstrap key should only have route-owned pending work.
      // Without a durable matching record, never replace or cancel that nonce.
      return json({
        ok: true,
        action: "noop",
        reason: "bootstrap_pending_nonce_unbound",
        currentEpoch: currentEpoch.toString(),
        retryAfter: Math.max(1, Math.ceil(RESOLVE_THROTTLE_MS / 1000)),
      });
    }

    const resolveStep = await readAgreedBootstrapResolveStep(
      clients,
      currentEpoch,
    );
    if (resolveStep.step === "already_resolved") {
      return json({
        ok: true,
        action: "noop",
        reason: "epoch_already_resolved",
        currentEpoch: currentEpoch.toString(),
      });
    }
    if (resolveStep.step === "solo_standing_paused") {
      return json({
        ok: true,
        action: "noop",
        reason: "solo_standing_paused",
        currentEpoch: currentEpoch.toString(),
      });
    }
    if (resolveStep.step === "wait_reveal") {
      return json({
        ok: true,
        action: "noop",
        reason: "reveal_block_not_reached",
        currentEpoch: currentEpoch.toString(),
        revealBlock: resolveStep.revealBlock.toString(),
        headBlock: resolveStep.headBlock.toString(),
        retryAfter: 2,
      });
    }

    if (!(await acquireResolveLock(currentEpoch))) {
      return json({
        ok: true,
        action: "noop",
        reason: "bootstrap_resolve_throttled",
        currentEpoch: currentEpoch.toString(),
        retryAfter: Math.max(1, Math.ceil(RESOLVE_OPERATION_LOCK_TTL_MS / 1000)),
      });
    }

    try {
      const lockedPendingRecord = readPendingResolveRecord();
      if (lockedPendingRecord) {
        await assertBootstrapPendingResolveIntegrity(lockedPendingRecord, account.address);
        const lockedPendingEpoch = BigInt(lockedPendingRecord.epoch);
        if (PENDING_STATES.has(lockedPendingRecord.state) && lockedPendingEpoch === currentEpoch) {
          return await resumePendingResolve(
            clients,
            getBootstrapBroadcastClient(),
            lockedPendingRecord,
            account.address,
            currentEpoch,
          );
        }
        throw new BootstrapPendingResolveRecordError("pending_record_raced");
      }

      const lockedEligibility = await readAgreedBootstrapEligibility(clients);
      currentEpoch = lockedEligibility.epoch;
      const lockedNowSec = BigInt(Math.floor(Date.now() / 1000));
      const lockedBlockExpired =
        lockedEligibility.epochEndBlock !== undefined &&
        lockedEligibility.headBlock !== undefined &&
        lockedEligibility.headBlock >= lockedEligibility.epochEndBlock;
      const lockedExpired = lockedNowSec >= lockedEligibility.endTime || lockedBlockExpired;
      if (lockedEligibility.isResolved || !lockedExpired) {
        return json({
          ok: true,
          action: "noop",
          currentEpoch: currentEpoch.toString(),
          isResolved: lockedEligibility.isResolved,
          isExpired: lockedExpired,
        });
      }
      if (lockedEligibility.totalPool === 0n) {
        return json({
          ok: true,
          action: "noop",
          reason: "epoch_empty",
          currentEpoch: currentEpoch.toString(),
          isResolved: lockedEligibility.isResolved,
          isExpired: lockedExpired,
        });
      }

      const lockedNonceObservation = await readAgreedBootstrapNonce(clients, account.address);
      latestNonce = lockedNonceObservation.latestNonce;
      pendingNonce = lockedNonceObservation.pendingNonce;
      if (pendingNonce > latestNonce) {
        return json({
          ok: true,
          action: "noop",
          reason: "bootstrap_pending_nonce_unbound",
          currentEpoch: currentEpoch.toString(),
          retryAfter: Math.max(1, Math.ceil(RESOLVE_THROTTLE_MS / 1000)),
        });
      }

      const lockedResolveStep = await readAgreedBootstrapResolveStep(clients, currentEpoch);
      if (lockedResolveStep.step === "already_resolved") {
        return json({
          ok: true,
          action: "noop",
          reason: "epoch_already_resolved",
          currentEpoch: currentEpoch.toString(),
        });
      }
      if (lockedResolveStep.step === "solo_standing_paused") {
        return json({
          ok: true,
          action: "noop",
          reason: "solo_standing_paused",
          currentEpoch: currentEpoch.toString(),
        });
      }
      if (lockedResolveStep.step === "wait_reveal") {
        return json({
          ok: true,
          action: "noop",
          reason: "reveal_block_not_reached",
          currentEpoch: currentEpoch.toString(),
          revealBlock: lockedResolveStep.revealBlock.toString(),
          headBlock: lockedResolveStep.headBlock.toString(),
          retryAfter: 2,
        });
      }

      const resolveAction = lockedResolveStep.step;

      const publicClient = clients[0];
      const broadcastClient = getBootstrapBroadcastClient();
      const gasEstimate = await publicClient.estimateContractGas({
        account: account.address,
        address: CONTRACT_ADDRESS,
        abi: BOOTSTRAP_RESOLVE_ABI,
        functionName: resolveAction,
        args: [currentEpoch],
      });
      await recordLineaEstimateGasShadow({
        publicClient,
        account: account.address,
        to: CONTRACT_ADDRESS,
        abi: BOOTSTRAP_RESOLVE_ABI,
        functionName: resolveAction,
        args: [currentEpoch],
        baselineGas: gasEstimate,
        tag: "bootstrap-resolve",
      });
      const lineaEstimate = await estimateLineaGasAndFees({
        publicClient: publicClient as unknown as PublicClient,
        account: account.address,
        to: CONTRACT_ADDRESS,
        abi: BOOTSTRAP_RESOLVE_ABI as unknown as Abi,
        functionName: resolveAction,
        args: [currentEpoch],
      }).catch(() => null);
      const keeperBalance = await publicClient.getBalance({ address: account.address });
      const feeBumpSteps = [{ maxFeeBumpPercent: 115n, priorityBumpPercent: 100n }] as const;
      for (const bumpStep of feeBumpSteps) {
        const fees =
          lineaEstimate &&
          lineaEstimate.baseFeePerGas !== undefined &&
          lineaEstimate.priorityFeePerGas !== undefined
            ? {
                maxFeePerGas: lineaEstimate.baseFeePerGas * 2n + lineaEstimate.priorityFeePerGas,
                maxPriorityFeePerGas: lineaEstimate.priorityFeePerGas,
              }
            : await publicClient.estimateFeesPerGas();
        const estimatedFeeOverrides = getKeeperFeeOverrides(
          fees,
          APP_CHAIN.id,
          bumpStep.maxFeeBumpPercent,
          bumpStep.priorityBumpPercent,
        );
        const gas = (
          gasEstimate * RESOLVE_GAS_BUFFER_PERCENT + 99n
        ) / 100n;
        const effectiveGas =
          lineaEstimate && lineaEstimate.gasLimit > gas ? lineaEstimate.gasLimit : gas;
        const requiredMaxCost = assertKeeperFeeBudget(
          estimatedFeeOverrides,
          effectiveGas,
          APP_CHAIN.id,
          "keeper",
        );

        if (keeperBalance < requiredMaxCost) {
          return json({
            ok: true,
            action: "noop",
            reason: "keeper_insufficient_funds",
            retryAfter: Math.max(1, Math.ceil(INSUFFICIENT_FUNDS_RETRY_MS / 1000)),
          });
        }
        if (!estimatedFeeOverrides) {
          throw new Error("keeper_fee_estimate_unavailable");
        }

        const data = encodeFunctionData({
          abi: BOOTSTRAP_RESOLVE_ABI,
          functionName: resolveAction,
          args: [currentEpoch],
        });
        const transactionBase = {
          chainId: APP_CHAIN.id,
          data,
          gas: effectiveGas,
          nonce: latestNonce,
          to: CONTRACT_ADDRESS,
          value: 0n,
        } as const;
        const signingIntentHash = keccak256(toHex([
          `bootstrap-${resolveAction}:v1`,
          APP_CHAIN.id.toString(),
          account.address.toLowerCase(),
          CONTRACT_ADDRESS.toLowerCase(),
          currentEpoch.toString(),
          data.toLowerCase(),
          effectiveGas.toString(),
          latestNonce.toString(),
          estimatedFeeOverrides.gasPrice?.toString() ?? "",
          estimatedFeeOverrides.maxFeePerGas?.toString() ?? "",
          estimatedFeeOverrides.maxPriorityFeePerGas?.toString() ?? "",
        ].join("|")));
        await reserveBootstrapKeeperDailyBudget({
          chainId: APP_CHAIN.id,
          contractAddress: CONTRACT_ADDRESS,
          signerAddress: account.address,
          nonce: latestNonce,
          epoch: currentEpoch,
          signingIntentHash,
          reservedMaxCostWei: requiredMaxCost,
          policy: BOOTSTRAP_KEEPER_DAILY_BUDGET_POLICY,
        });
        let serializedTransaction: Hex;
        if (estimatedFeeOverrides.gasPrice !== undefined) {
          serializedTransaction = await account.signTransaction({
            ...transactionBase,
            gasPrice: estimatedFeeOverrides.gasPrice,
            type: "legacy",
          });
        } else if (
          estimatedFeeOverrides.maxFeePerGas !== undefined &&
          estimatedFeeOverrides.maxPriorityFeePerGas !== undefined
        ) {
          serializedTransaction = await account.signTransaction({
            ...transactionBase,
            maxFeePerGas: estimatedFeeOverrides.maxFeePerGas,
            maxPriorityFeePerGas: estimatedFeeOverrides.maxPriorityFeePerGas,
            type: "eip1559",
          });
        } else {
          throw new Error("keeper_fee_estimate_incomplete");
        }

        const hash = keccak256(serializedTransaction);
        const signedRecord: BootstrapPendingResolveRecord = {
          epoch: currentEpoch.toString(),
          action: resolveAction,
          signer: account.address,
          nonce: latestNonce,
          hash,
          serializedTransaction,
          signedAt: Date.now(),
          state: "signed",
        };
        await assertBootstrapPendingResolveIntegrity(
          signedRecord,
          account.address,
          currentEpoch,
        );
        savePendingResolveRecord(signedRecord);
        await broadcastSignedResolve(
          broadcastClient,
          signedRecord,
          account.address,
          currentEpoch,
        );
        const submittedRecord = savePendingResolveRecord({
          ...signedRecord,
          state: "submitted",
        });
        const confirmation = await confirmBootstrapSubmission(
          clients,
          submittedRecord,
        );
        if (!confirmation.receipt || !confirmation.finalized) {
          return pendingResolveResponse(submittedRecord);
        }
        return confirmedResolveResponse(
          clients,
          submittedRecord,
          confirmation.receipt,
        );
      }

      throw new Error("resolve_failed");
    } finally {
      await releaseResolveLock();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (
      err instanceof BootstrapPendingResolveRecordError ||
      err instanceof KeeperSignedTransactionIntegrityError
    ) {
      logRouteError("api/bootstrap-resolve", err, {
        phase: "pending-record-integrity",
        recovery: "manual-reconciliation-required",
      });
      return json(
        {
          ok: false,
          reason: "bootstrap_pending_record_reconciliation_required",
        },
        { status: 409 },
      );
    }
    const noopReason = getResolveNoopReason(message);
    if (noopReason) {
      return json({
        ok: true,
        action: "noop",
        reason: noopReason,
        retryAfter: noopReason === "resolve_fee_bump_needed"
          ? Math.max(1, Math.ceil(RESOLVE_THROTTLE_MS / 1000))
          : undefined,
      });
    }
    if (isKeeperInsufficientFundsError(message)) {
      return json({
        ok: true,
        action: "noop",
        reason: "keeper_insufficient_funds",
        retryAfter: Math.max(1, Math.ceil(INSUFFICIENT_FUNDS_RETRY_MS / 1000)),
      });
    }
    if (isRpcReadRetryableError(message)) {
      return json({
        ok: true,
        action: "noop",
        reason: "bootstrap_rpc_unavailable",
        retryAfter: Math.max(1, Math.ceil(BOOTSTRAP_RPC_UNAVAILABLE_RETRY_MS / 1000)),
      });
    }
    logRouteError("api/bootstrap-resolve", err, { phase: "resolve" });
    return json({ ok: false, reason: "resolve_failed" }, { status: 500 });
  }
}

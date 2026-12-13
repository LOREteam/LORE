"use client";

import { getAddress, parseUnits, type PublicClient } from "viem";
import {
  APP_CHAIN_NAME,
  APP_CHAIN_ID,
  CONTRACT_ADDRESS,
  GAME_ABI,
  GRID_SIZE,
} from "../lib/constants";
import { isLineaFeePolicyError } from "../lib/lineaFees";
import { isUserRejection, normalizeDecimalInput, validateBetAmount } from "../lib/utils";

export interface PersistedAutoMinerSession {
  active: boolean;
  runId: string | null;
  actor: `0x${string}`;
  betStr: string;
  blocks: number;
  rounds: number;
  nextRoundIndex: number;
  lastPlacedEpoch: string | null;
  issuedAt: number;
  expiresAt: number;
  maxSpendPerBetRaw: string;
  totalSpendRaw: string;
  remainingSpendRaw: string;
}

export interface PersistedTabLock {
  id: string;
  ts: number;
  tx?: string;
}

export const AUTO_MINER_STORAGE_KEY = `lineaore:auto-miner-session:v3:${APP_CHAIN_ID}:${CONTRACT_ADDRESS.toLowerCase()}`;
export const AUTO_MINER_SESSION_EVENT = `lineaore:auto-mine-session-change:${APP_CHAIN_ID}:${CONTRACT_ADDRESS.toLowerCase()}`;
export const TAB_LOCK_KEY = `lore:auto-mine-tab-lock:v2:${APP_CHAIN_ID}:${CONTRACT_ADDRESS.toLowerCase()}`;
export const MAX_AUTO_MINER_CYCLES = 5000;
export const AUTO_MINER_AUTHORIZATION_TTL_MS = 24 * 60 * 60 * 1000;
export const TAB_LOCK_TTL_MS = 90_000;
export const TAB_LOCK_PING_TIMEOUT_MS = 700;
const TAB_LOCK_MAX_FUTURE_SKEW_MS = 5_000;
const TAB_LOCK_TX_TOKEN_RE = /^[a-zA-Z0-9:._-]{1,96}$/;
export const SESSION_REFRESH_INTERVAL_MS = 20 * 60 * 1000;
const AUTO_MINER_RUN_ID_RE = /^[a-zA-Z0-9:_-]{1,120}$/;
const AUTO_MINER_EPOCH_RE = /^(?:0|[1-9]\d{0,77})$/;
const AUTO_MINER_RAW_AMOUNT_RE = /^(?:0|[1-9]\d*)$/;
const AUTO_MINER_MAX_FUTURE_SKEW_MS = 5_000;

export function getAutoMinerSpendEnvelope(params: {
  betStr: string;
  blocks: number;
  rounds: number;
  nextRoundIndex?: number;
}) {
  const { betStr, blocks, rounds, nextRoundIndex = 0 } = params;
  if (validateBetAmount(betStr) !== null) return null;
  if (!Number.isSafeInteger(blocks) || blocks < 1 || blocks > GRID_SIZE) return null;
  if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > MAX_AUTO_MINER_CYCLES) return null;
  if (!Number.isSafeInteger(nextRoundIndex) || nextRoundIndex < 0 || nextRoundIndex > rounds) return null;
  try {
    const singleAmountRaw = parseUnits(normalizeDecimalInput(betStr.trim()), 18);
    const maxSpendPerBetRaw = singleAmountRaw * BigInt(blocks);
    const totalSpendRaw = maxSpendPerBetRaw * BigInt(rounds);
    const remainingSpendRaw = maxSpendPerBetRaw * BigInt(rounds - nextRoundIndex);
    return { maxSpendPerBetRaw, totalSpendRaw, remainingSpendRaw };
  } catch {
    return null;
  }
}

function dispatchAutoMinerSessionEvent() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(AUTO_MINER_SESSION_EVENT));
}

export function normalizeTiles(tiles: number[]): number[] {
  const seen = new Set<number>();
  const normalized: number[] = [];
  for (const tile of tiles) {
    if (!Number.isInteger(tile) || tile < 1 || tile > GRID_SIZE || seen.has(tile)) continue;
    seen.add(tile);
    normalized.push(tile);
  }
  return normalized;
}

export function countConfirmedTiles(bets: bigint[], tiles: number[]): number {
  return tiles.filter((tile) => {
    const bet = bets[tile - 1];
    return bet !== undefined && bet > 0n;
  }).length;
}

export function dedupeEpochs(epochs: bigint[]): bigint[] {
  const seen = new Set<string>();
  const unique: bigint[] = [];
  for (const epoch of epochs) {
    if (epoch <= 0n) continue;
    const key = epoch.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(epoch);
  }
  return unique;
}

export async function findConfirmedEpochForTiles(
  client: PublicClient,
  actorAddress: `0x${string}`,
  candidateEpochs: bigint[],
  tiles: number[],
): Promise<{ epoch: bigint; confirmedCount: number } | null> {
  if (tiles.length === 0) return null;
  let successfulReads = 0;
  let lastReadError: unknown = null;
  for (const epoch of dedupeEpochs(candidateEpochs)) {
    try {
      const bets = (await client.readContract({
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI,
        functionName: "getUserBets",
        args: [epoch, actorAddress],
      })) as bigint[];
      successfulReads += 1;
      const confirmedCount = countConfirmedTiles(bets, tiles);
      if (confirmedCount >= tiles.length) {
        return { epoch, confirmedCount };
      }
    } catch (error) {
      lastReadError = error;
      // Keep checking nearby epochs when public RPC is flaky.
    }
  }
  if (successfulReads === 0 && lastReadError) {
    throw lastReadError;
  }
  return null;
}

export function isEpochEndedError(err: unknown): boolean {
  const msg = flattenErrorMessage(err);
  // V9: also treat the last-2-second EpochClosing() reject as "epoch ended"
  // for UX purposes — the bet missed the window and the next epoch is imminent.
  return (
    msg.includes("epoch ended") ||
    msg.includes("epochended") ||
    msg.includes("epochclosing") ||
    msg.includes("unexpectedepoch")
  );
}

export function flattenErrorMessage(err: unknown): string {
  const parts: string[] = [];
  const visited = new Set<unknown>();

  const visit = (value: unknown) => {
    if (!value || visited.has(value)) return;
    visited.add(value);

    if (value instanceof Error) {
      if (value.name && value.name !== "Error") parts.push(value.name);
      if (value.message) parts.push(value.message);
      const withMeta = value as Error & {
        details?: unknown;
        shortMessage?: unknown;
        metaMessages?: unknown;
        cause?: unknown;
      };
      if (typeof withMeta.shortMessage === "string") parts.push(withMeta.shortMessage);
      if (typeof withMeta.details === "string") parts.push(withMeta.details);
      if (Array.isArray(withMeta.metaMessages)) {
        for (const item of withMeta.metaMessages) {
          if (typeof item === "string") parts.push(item);
        }
      }
      visit(withMeta.cause);
      return;
    }

    if (typeof value === "string") {
      parts.push(value);
      return;
    }

    if (typeof value === "object" && value !== null) {
      const withCause = value as { cause?: unknown; message?: unknown; details?: unknown };
      if (typeof withCause.message === "string") parts.push(withCause.message);
      if (typeof withCause.details === "string") parts.push(withCause.details);
      visit(withCause.cause);
    }
  };

  visit(err);
  return parts.join(" | ").toLowerCase();
}

export function isEpochWaitTimeoutError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  const name = err instanceof Error ? err.name : "";
  return (
    name === "EpochWaitTimeoutError" ||
    msg.includes("did not reach end-of-round readiness") ||
    msg.includes("did not advance after resolver grace window")
  );
}

export function isRetryableError(err: unknown): boolean {
  const msg = flattenErrorMessage(err);
  const name = err instanceof Error ? err.name : "";
  return (
    isEpochWaitTimeoutError(err) ||
    name === "EoaNonceLockError" ||
    (name === "PendingMiningTxSafetyError" &&
      (msg.includes("another tab is already reserving") ||
        msg.includes("another tab is reconciling") ||
        msg.includes("already reserved for this actor"))) ||
    msg.includes("epoch ended") ||
    msg.includes("gas required exceeds") ||
    msg.includes("reverted") ||
    msg.includes("nonce") ||
    msg.includes("replacement transaction underpriced") ||
    msg.includes("already known") ||
    name === "WalletSwitchTimeoutError" ||
    msg.includes("setactivewallet timed out") ||
    name === "TimeoutError" ||
    name === "TransactionReceiptTimeoutError" ||
    msg.includes("transaction receipt timeout") ||
    msg.includes("transaction receipt timed out") ||
    msg.includes("receipt timeout") ||
    msg.includes(" timeout") ||
    msg.includes("took too long") ||
    msg.includes("timed out")
  );
}

export function isSessionExpiredError(err: unknown): boolean {
  const msg = flattenErrorMessage(err);
  const name = err instanceof Error ? err.name : "";
  return (
    name === "PrivyApiError" ||
    msg.includes("must have valid access token") ||
    msg.includes("valid access token and privy wallet") ||
    msg.includes("authorization signatures") ||
    msg.includes("signing keys") ||
    msg.includes("incorrect or expired")
  );
}

export function isInsufficientFundsError(err: unknown): boolean {
  const msg = flattenErrorMessage(err);
  return (
    msg.includes("insufficient funds") ||
    msg.includes("upfront cost exceeds") ||
    msg.includes("exceeds account balance") ||
    msg.includes("sender doesn't have enough funds") ||
    msg.includes("out of gas")
  );
}

export function isWalletUnavailableError(err: unknown): boolean {
  const msg = flattenErrorMessage(err);
  return (
    msg.includes("public client not ready") ||
    msg.includes("public client unavailable") ||
    msg.includes("wallet not ready") ||
    msg.includes("wallet not found") ||
    msg.includes("embedded wallet not found") ||
    msg.includes("embedded wallet not ready") ||
    msg.includes("no embedded or connected wallet found for address")
  );
}

export function isNetworkError(err: unknown): boolean {
  if (isEpochWaitTimeoutError(err)) return false;
  if (isInsufficientFundsError(err)) return false;
  const msg = flattenErrorMessage(err);
  const name = err instanceof Error ? err.name.toLowerCase() : "";
  return (
    name.includes("networkretryexhaustederror") ||
    msg.includes("network retry exhausted") ||
    name.includes("methodnotsupportedrpcerror") ||
    msg.includes("failed to fetch") ||
    msg.includes("network request failed") ||
    msg.includes("networkerror") ||
    msg.includes("econnrefused") ||
    msg.includes("econnreset") ||
    msg.includes("enotfound") ||
    msg.includes("etimedout") ||
    msg.includes("socket hang up") ||
    msg.includes("http request failed") ||
    msg.includes("fetch failed") ||
    msg.includes("aborted") ||
    msg.includes("err_network") ||
    msg.includes("load failed") ||
    msg.includes("method \"eth_sendrawtransaction\" is not supported") ||
    msg.includes("does not exist/is not available") ||
    name.includes("transactionreceipttimeouterror") ||
    msg.includes("transaction receipt timeout") ||
    msg.includes("transaction receipt timed out") ||
    msg.includes("receipt timeout") ||
    msg.includes(" timeout") ||
    msg.includes("timed out after")
  );
}

export function isEstimateGasOutOfGasError(err: unknown): boolean {
  const msg = flattenErrorMessage(err);
  return msg.includes("eth_estimategas") && msg.includes("out of gas");
}

export function firstErrorLine(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.split("\n")[0].trim();
}

const MINING_RPC_TIMEOUT_MS = 25_000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;

export function withMiningRpcTimeout<T>(
  promise: Promise<T>,
  label: string,
  timeoutMs: number = MINING_RPC_TIMEOUT_MS,
): Promise<T> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMER_DELAY_MS) {
    promise.catch(() => {});
    return Promise.reject(new RangeError(`${label} timeout must be between 1 and 2147483647 milliseconds`));
  }

  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let raceSettled = false;
  const timeoutPromise = new Promise<T>((_, reject) => {
    timeoutId = setTimeout(() => {
      const timeoutError = new Error(`${label} timed out after ${timeoutMs}ms`);
      timeoutError.name = "TimeoutError";
      reject(timeoutError);
    }, timeoutMs);
  });
  const guarded = promise.catch((error) => {
    if (raceSettled) return new Promise<T>(() => {});
    throw error;
  });
  return Promise.race([guarded, timeoutPromise]).finally(() => {
    raceSettled = true;
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
  });
}

export function isReceiptTimeoutError(err: unknown): boolean {
  const msg = flattenErrorMessage(err);
  const name = err instanceof Error ? err.name : "";
  return (
    name === "TransactionReceiptTimeoutError" ||
    name === "TransactionReceiptNotFoundError" ||
    msg.includes("transaction receipt timed out") ||
    msg.includes("receipt timeout") ||
    msg.includes("receipt could not be found")
  );
}

export function isAmbiguousPendingTxError(err: unknown): boolean {
  const msg = flattenErrorMessage(err);
  const name = err instanceof Error ? err.name : "";
  return (
    name === "WalletSendTimeoutError" ||
    name === "TransactionReceiptTimeoutError" ||
    name === "TransactionReceiptNotFoundError" ||
    msg.includes("privy sendtransaction timed out") ||
    msg.includes("transaction receipt could not be found") ||
    msg.includes("receipt could not be found") ||
    msg.includes("replacement transaction underpriced") ||
    msg.includes("already known") ||
    msg.includes("known transaction") ||
    msg.includes("nonce too low") ||
    msg.includes("lower than the current nonce") ||
    (
      (msg.includes("eth_sendtransaction") || msg.includes("eth_sendrawtransaction")) &&
      (msg.includes("timed out") || msg.includes("timeout"))
    )
  );
}

export function isAllowanceError(err: unknown): boolean {
  const msg = flattenErrorMessage(err);
  return (
    msg.includes("erc20insufficientallowance") ||
    msg.includes("insufficient allowance") ||
    msg.includes("0xfb8f41b2")
  );
}

export function isWrongNetworkError(err: unknown): boolean {
  const msg = flattenErrorMessage(err);
  return (
    msg.includes("wrong network") ||
    msg.includes("unsupported chain") ||
    msg.includes("chain mismatch") ||
    msg.includes("chain id mismatch") ||
    msg.includes("connector chain") ||
    msg.includes("switch chain")
  );
}

export function getBetErrorMessage(err: unknown): string {
  if (isLineaFeePolicyError(err)) {
    return "Bet failed: the fee safety limit was exceeded. Wait for network fees to fall and try again.";
  }
  if (isInsufficientFundsError(err)) {
    return "Bet failed: not enough ETH for gas on Privy wallet.";
  }
  if (isReceiptTimeoutError(err) || isAmbiguousPendingTxError(err)) {
    return "Bet status is still pending or unavailable. Check wallet activity before retrying.";
  }
  if (isSessionExpiredError(err)) {
    return "Bet failed: wallet session expired. Log in again and retry.";
  }
  if (isWalletUnavailableError(err)) {
    return "Bet failed: Privy wallet is not ready. Reconnect and retry.";
  }
  if (isWrongNetworkError(err)) {
    return `Bet failed: wallet is on the wrong network. Switch to ${APP_CHAIN_NAME} and retry.`;
  }
  if (isNetworkError(err)) {
    return "Bet failed: RPC unavailable. Check your connection and try again.";
  }

  const msg = firstErrorLine(err);
  const lower = msg.toLowerCase();

  if (lower.includes("contract token mismatch")) {
    return "Betting is unavailable: configured token does not match the game contract.";
  }
  if (lower.includes("token() getter is required")) {
    return "Betting is unavailable: the game contract token could not be verified.";
  }
  if (lower.includes("missing required epoch-bound betting support")) {
    return "Betting is unavailable: configured contract does not support epoch-bound V11 bets.";
  }
  if (lower.includes("erc20insufficientallowance") || lower.includes("0xfb8f41b2")) {
    return "Bet failed: token approve is still pending or too low. Wait for approve confirmation, then retry.";
  }
  if (lower.includes("insufficient allowance")) {
    return "Bet failed: token approval is missing or outdated. Retry the approve transaction.";
  }
  if (lower.includes("transfer amount exceeds balance") || lower.includes("amount exceeds balance")) {
    return "Bet failed: not enough LINEA token balance.";
  }
  if (lower.includes("betbelowminimum")) {
    return "Bet failed: minimum bet is 1 LINEA per tile.";
  }
  if (lower.includes("alreadybetinepoch")) {
    return "You already placed a bet in this round. Wait for the next round to start.";
  }
  if (lower.includes("resolvenotcommitted") || lower.includes("revealblocknotreached")) {
    return "Previous round is finalizing (~2-4s block delay). Retry in a moment.";
  }
  if (lower.includes("epoch ended") || lower.includes("epochclosing") || lower.includes("unexpectedepoch")) {
    return "Bet failed: epoch already ended. Try again.";
  }
  if (
    lower.includes("bettingclosed") ||
    lower.includes("revealwindowexpired") ||
    lower.includes("epoch changed before wallet write")
  ) {
    return "Round ended and is waiting for settlement before new bets open.";
  }
  if (lower.includes("reverted")) {
    return "Bet reverted on-chain. No bet was placed.";
  }

  return "Bet failed. Try again or export logs if the problem continues.";
}

export function isMissingTokenGetterError(err: unknown): boolean {
  const msg = flattenErrorMessage(err);
  return (
    msg.includes('function "token" returned no data') ||
    msg.includes('function "lineatoken" returned no data') ||
    msg.includes("returned no data (\"0x\")") ||
    msg.includes("does not have the function \"token\"") ||
    msg.includes("does not have the function \"lineatoken\"")
  );
}

export function isDeterministicBetExecutionError(err: unknown): boolean {
  const msg = flattenErrorMessage(err);
  return (
    isLineaFeePolicyError(err) ||
    msg.includes("contractfunctionexecutionerror") ||
    msg.includes("execution reverted") ||
    msg.includes("the contract function") ||
    msg.includes("epochclosing") ||
    msg.includes("epochended") ||
    msg.includes("unexpectedepoch") ||
    msg.includes("epoch changed before wallet write") ||
    msg.includes("expected epoch is unavailable") ||
    msg.includes("live epoch is unavailable") ||
    msg.includes("alreadybetinepoch") ||
    msg.includes("betbelowminimum") ||
    msg.includes("missing required epoch-bound betting support") ||
    msg.includes("erc20insufficientallowance") ||
    msg.includes("insufficient allowance") ||
    msg.includes("emptyarray") ||
    msg.includes("zeroamount") ||
    msg.includes("invalidtilemask") ||
    msg.includes("invalid tile mask") ||
    msg.includes("invalidtile")
  );
}

/**
 * T-38: Shared silent-send fallback abort guard for both manual bets and Auto-Miner.
 * Prevents deterministic reverts, Privy session/balance errors, nonce lock contention,
 * wallet unavailability, or user rejections from falling back to an external wallet popup.
 */
export function shouldAbortSilentFallback(err: unknown): boolean {
  return (
    isDeterministicBetExecutionError(err) ||
    isWalletUnavailableError(err) ||
    isInsufficientFundsError(err) ||
    isSessionExpiredError(err) ||
    isUserRejection(err) ||
    (err instanceof Error &&
      (err.name === "PendingMiningTxSafetyError" || err.name === "EoaNonceLockError"))
  );
}

export function sanitizePersistedAutoMinerSession(value: unknown): PersistedAutoMinerSession | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const active = raw.active;
  const runId = raw.runId;
  const actor = typeof raw.actor === "string" ? raw.actor : null;
  const betStr = raw.betStr;
  const blocks = raw.blocks;
  const rounds = raw.rounds;
  const nextRoundIndex = raw.nextRoundIndex;
  const lastPlacedEpoch = raw.lastPlacedEpoch;
  const issuedAt = raw.issuedAt;
  const expiresAt = raw.expiresAt;
  const maxSpendPerBetRaw = raw.maxSpendPerBetRaw;
  const totalSpendRaw = raw.totalSpendRaw;
  const remainingSpendRaw = raw.remainingSpendRaw;

  if (typeof active !== "boolean") return null;
  if (runId !== undefined && runId !== null && (typeof runId !== "string" || !AUTO_MINER_RUN_ID_RE.test(runId))) {
    return null;
  }
  if (!actor) return null;
  let normalizedActor: `0x${string}`;
  try {
    normalizedActor = getAddress(actor);
  } catch {
    return null;
  }
  if (typeof betStr !== "string" || validateBetAmount(betStr) !== null) return null;
  if (typeof blocks !== "number" || !Number.isSafeInteger(blocks) || blocks < 1 || blocks > GRID_SIZE) return null;
  if (typeof rounds !== "number" || !Number.isSafeInteger(rounds) || rounds < 1 || rounds > MAX_AUTO_MINER_CYCLES) return null;
  if (
    typeof nextRoundIndex !== "number" ||
    !Number.isSafeInteger(nextRoundIndex) ||
    nextRoundIndex < 0 ||
    nextRoundIndex > rounds
  ) {
    return null;
  }
  if (lastPlacedEpoch !== null && lastPlacedEpoch !== undefined) {
    if (typeof lastPlacedEpoch !== "string" || !AUTO_MINER_EPOCH_RE.test(lastPlacedEpoch)) return null;
  }

  const envelope = getAutoMinerSpendEnvelope({ betStr, blocks, rounds, nextRoundIndex });
  if (!envelope) return null;
  const isLegacySession =
    issuedAt === undefined &&
    expiresAt === undefined &&
    maxSpendPerBetRaw === undefined &&
    totalSpendRaw === undefined &&
    remainingSpendRaw === undefined;

  let normalizedIssuedAt = 0;
  let normalizedExpiresAt = 0;
  let normalizedRemainingSpendRaw = envelope.remainingSpendRaw;
  if (!isLegacySession) {
    const now = Date.now();
    const isMigratedPausedSession = active === false && issuedAt === 0 && expiresAt === 0;
    if (
      !isMigratedPausedSession &&
      (
        typeof issuedAt !== "number" ||
        !Number.isSafeInteger(issuedAt) ||
        issuedAt <= 0 ||
        issuedAt > now + AUTO_MINER_MAX_FUTURE_SKEW_MS ||
        typeof expiresAt !== "number" ||
        !Number.isSafeInteger(expiresAt) ||
        expiresAt !== issuedAt + AUTO_MINER_AUTHORIZATION_TTL_MS
      )
    ) {
      return null;
    }
    if (
      typeof maxSpendPerBetRaw !== "string" ||
      !AUTO_MINER_RAW_AMOUNT_RE.test(maxSpendPerBetRaw) ||
      BigInt(maxSpendPerBetRaw) !== envelope.maxSpendPerBetRaw ||
      typeof totalSpendRaw !== "string" ||
      !AUTO_MINER_RAW_AMOUNT_RE.test(totalSpendRaw) ||
      BigInt(totalSpendRaw) !== envelope.totalSpendRaw ||
      typeof remainingSpendRaw !== "string" ||
      !AUTO_MINER_RAW_AMOUNT_RE.test(remainingSpendRaw) ||
      BigInt(remainingSpendRaw) > envelope.remainingSpendRaw
    ) {
      return null;
    }
    normalizedIssuedAt = issuedAt as number;
    normalizedExpiresAt = expiresAt as number;
    normalizedRemainingSpendRaw = BigInt(remainingSpendRaw);
  }

  return {
    active: isLegacySession ? false : active && normalizedExpiresAt > Date.now(),
    runId: runId ?? null,
    actor: normalizedActor,
    betStr,
    blocks,
    rounds,
    nextRoundIndex,
    lastPlacedEpoch: lastPlacedEpoch ?? null,
    issuedAt: normalizedIssuedAt,
    expiresAt: normalizedExpiresAt,
    maxSpendPerBetRaw: envelope.maxSpendPerBetRaw.toString(),
    totalSpendRaw: envelope.totalSpendRaw.toString(),
    remainingSpendRaw: normalizedRemainingSpendRaw.toString(),
  };
}

export function readSession(): PersistedAutoMinerSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(AUTO_MINER_STORAGE_KEY);
    if (!raw) return null;
    const session = sanitizePersistedAutoMinerSession(JSON.parse(raw));
    if (!session) clearSession();
    return session;
  } catch {
    clearSession();
    return null;
  }
}

export function sanitizeTabLock(value: unknown, now = Date.now()): PersistedTabLock | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const ts = raw.ts;
  const tx = raw.tx;
  if (!id) return null;
  if (
    typeof ts !== "number" ||
    !Number.isSafeInteger(ts) ||
    ts <= 0 ||
    !Number.isSafeInteger(now) ||
    now < 0
  ) {
    return null;
  }
  if (ts - now > TAB_LOCK_MAX_FUTURE_SKEW_MS) return null;
  const cleanTx = typeof tx === "string" ? tx.trim() : "";
  return {
    id,
    ts,
    ...(TAB_LOCK_TX_TOKEN_RE.test(cleanTx) ? { tx: cleanTx } : {}),
  };
}

export function saveSession(session: PersistedAutoMinerSession) {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(AUTO_MINER_STORAGE_KEY, JSON.stringify(session));
    } catch {
      // ignore quota / private mode
    }
    dispatchAutoMinerSessionEvent();
  }
}

export function clearSession() {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(AUTO_MINER_STORAGE_KEY);
    } catch {
      // ignore
    }
    dispatchAutoMinerSessionEvent();
  }
}

export function createTabId(): string {
  if (typeof crypto !== "undefined") {
    if (typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    if (typeof crypto.getRandomValues === "function") {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
      return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
    }
  }
  return `tab-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function isValidStableTabId(value: string | null): value is string {
  return typeof value === "string" && (
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) ||
    /^tab-\d{10,16}-[0-9a-f]{4,32}$/i.test(value)
  );
}

export function getStableTabId(): string {
  if (typeof window === "undefined") {
    return createTabId();
  }

  try {
    const storageKey = `lore:auto-mine-tab-id:${APP_CHAIN_ID}:${CONTRACT_ADDRESS.toLowerCase()}`;
    const existing = window.sessionStorage.getItem(storageKey);
    if (isValidStableTabId(existing)) return existing;
    if (existing !== null) window.sessionStorage.removeItem(storageKey);

    const created = createTabId();
    window.sessionStorage.setItem(storageKey, created);
    return created;
  } catch {
    return createTabId();
  }
}

export function getSecureRandomNumber(max: number): number {
  const bound = Math.floor(max);
  if (!Number.isFinite(bound) || bound <= 0) return 0;
  if (typeof crypto === "undefined" || typeof crypto.getRandomValues !== "function") {
    return Math.floor(Math.random() * bound);
  }
  if (bound > 0x1_0000_0000) {
    return Math.floor(Math.random() * bound);
  }
  const limit = Math.floor(0x1_0000_0000 / bound) * bound;
  const array = new Uint32Array(1);
  do {
    crypto.getRandomValues(array);
  } while (array[0] >= limit);
  return array[0] % bound;
}

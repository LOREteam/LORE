"use client";

import { log } from "../lib/logger";
import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { usePublicClient, useAccount } from "wagmi";
import { decodeFunctionData, encodeFunctionData, getAbiItem, getAddress } from "viem";
import {
  APP_CHAIN_ID,
  CONTRACT_ADDRESS,
  CONTRACT_DEPLOY_BLOCK,
  GAME_ABI,
  GAME_EVENTS_ABI,
  REWARD_SCAN_CHUNK_SIZE,
  TX_RECEIPT_TIMEOUT_MS,
} from "../lib/constants";
import type { RewardScanVerificationState, UnclaimedWin } from "../lib/types";
import { isUserRejection } from "../lib/utils";
import { getExplorerTxUrl } from "../lib/explorerLinks";
import { normalizeCacheTimestamp } from "../lib/cacheTimestamp";
import { fetchWithTimeout } from "../lib/fetchWithTimeout";
import { readJsonResponse } from "../lib/readJsonResponse";
import {
  chunkRewardScanItems,
  collectOpenRewardScanWins,
  getAutomaticRewardScanBounds,
  isRewardClaimWindowOpen,
  iterateDescendingRewardScanEpochChunks,
} from "../lib/rewardScanPolicy";
import {
  ClaimTransactionIntentError,
  type ClaimTransactionIntent,
  waitForClaimTransactionReceiptAgreement,
} from "../lib/claimTransactionIntent";
import { acquireEoaNonceLockLease } from "../lib/eoaNonceLock";
import { isAmbiguousPendingTxError } from "./useMining.shared";

export { isRewardClaimWindowOpen } from "../lib/rewardScanPolicy";

interface UseRewardScannerOptions {
  enabled?: boolean;
  isPageVisible?: boolean;
  preferredAddress?: `0x${string}` | string | null;
  sendTransactionSilent?: (tx: { to: `0x${string}`; data?: `0x${string}`; value?: bigint; gas?: bigint }) => Promise<`0x${string}`>;
  writeContractAsync?: (args: unknown) => Promise<`0x${string}`>;
  onNotify?: (message: string, tone?: "info" | "success" | "warning" | "danger") => void;
  onRewardClaimed?: () => void;
}

type EpochTuple = readonly [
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
];
type ReceiptState = "confirmed" | "pending";

const MAX_BATCH_CLAIM_EPOCHS = 128;
const CLAIM_GAS_FALLBACK = 200_000n;
const CLAIM_GAS_BUFFER = 20_000n;
const CLAIM_GAS_HEADROOM_BPS = 12_000n;
const BPS_DENOMINATOR = 10_000n;
export const FUSAKA_TX_GAS_CAP = 16_000_000n;
export const SAFE_CLAIM_TX_GAS_CAP = 15_900_000n;
const REWARD_SCAN_CHUNK_SIZE_NUMBER = Number(REWARD_SCAN_CHUNK_SIZE);
/** How long before a background re-scan is triggered after using cached data. */
const REWARD_SCAN_CACHE_RESCAN_MS = 15 * 60_000; // 15 minutes
const OLD_ACTIVE_BET_CANDIDATE_MAX_PAGES = 5;
const OLD_ACTIVE_BET_CANDIDATE_PAGE_LIMIT = 200;
const OLD_ACTIVE_BET_LOG_CHUNK_BLOCKS = 50_000n;
const OLD_ACTIVE_BET_MIN_LOG_CHUNK_BLOCKS = 1_000n;
const OLD_ACTIVE_BET_MAX_LOG_RPC_CALLS = 20;

const BATCH_BET_PLACED_EVENT = getAbiItem({
  abi: GAME_EVENTS_ABI,
  name: "BatchBetPlaced",
});

export class ClaimBatchGasCapError extends Error {
  constructor(estimatedGas: bigint) {
    super(`Batch claim gas (${estimatedGas.toString()}) exceeds Fusaka EIP-7825 16M tx gas cap`);
    this.name = "ClaimBatchGasCapError";
  }
}

export function planSafeClaimBatchGas(estimatedGas: bigint, batchSize: number): {
  splitBatch: boolean;
  gas: bigint;
} {
  if (batchSize > 1 && estimatedGas >= FUSAKA_TX_GAS_CAP) {
    return { splitBatch: true, gas: SAFE_CLAIM_TX_GAS_CAP };
  }
  return {
    splitBatch: false,
    gas: estimatedGas >= FUSAKA_TX_GAS_CAP ? SAFE_CLAIM_TX_GAS_CAP : estimatedGas,
  };
}

export async function recoverOldActiveBetEpochs({
  userAddress,
  minEpoch,
  activeBetTotal,
  existingEpochs,
  isStandingEpoch,
  publicClient,
  fetchImpl = fetchWithTimeout,
  isAborted,
}: {
  userAddress: `0x${string}`;
  minEpoch: bigint;
  activeBetTotal: bigint;
  existingEpochs: ReadonlySet<string>;
  isStandingEpoch?: (epoch: bigint) => boolean;
  publicClient: {
    multicall: (args: {
      contracts: Array<{
        address: `0x${string}`;
        abi: typeof GAME_ABI;
        functionName: "getClaimableSummary";
        args: readonly [`0x${string}`, readonly bigint[]];
      }>;
    }) => Promise<Array<{ status?: string; result?: unknown }>>;
    getBlockNumber?: () => Promise<bigint>;
    getLogs?: (args: {
      address: `0x${string}`;
      event: typeof BATCH_BET_PLACED_EVENT;
      args: { user: `0x${string}` };
      fromBlock: bigint;
      toBlock: bigint;
    }) => Promise<Array<{ args?: { epoch?: bigint | number | string } }>>;
  };
  fetchImpl?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  isAborted?: () => boolean;
}): Promise<UnclaimedWin[]> {
  if (activeBetTotal <= 0n || minEpoch <= 1n) return [];
  const recovered: UnclaimedWin[] = [];
  let foundTotalWei = 0n;
  const checkedEpochs = new Set<string>(existingEpochs);

  const checkCandidates = async (candidateEpochNums: number[]): Promise<boolean> => {
    const filtered: bigint[] = [];
    for (const epNum of candidateEpochNums) {
      if (!Number.isSafeInteger(epNum) || epNum <= 0) continue;
      const epBig = BigInt(epNum);
      if (epBig >= minEpoch) continue;
      if (isStandingEpoch?.(epBig)) continue;
      const key = String(epNum);
      if (checkedEpochs.has(key)) continue;
      checkedEpochs.add(key);
      filtered.push(epBig);
    }
    if (filtered.length === 0) return false;

    for (let offset = 0; offset < filtered.length; offset += 100) {
      if (isAborted?.()) return false;
      const chunk = filtered.slice(offset, offset + 100);
      const summaryResults = await publicClient.multicall({
        contracts: chunk.map((ep) => ({
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI,
          functionName: "getClaimableSummary" as const,
          args: [userAddress, [ep]] as const,
        })),
      });
      if (isAborted?.()) return false;
      chunk.forEach((ep, index) => {
        const entry = summaryResults[index];
        if (!entry || entry.status !== "success" || !Array.isArray(entry.result) || entry.result.length < 2) {
          return;
        }
        const [winWei, nearMissWei] = entry.result as [bigint, bigint];
        const remainingWei = (winWei > 0n ? winWei : 0n) + (nearMissWei > 0n ? nearMissWei : 0n);
        if (remainingWei > 0n) {
          recovered.push({ epoch: ep.toString(), amountWei: remainingWei.toString() });
          foundTotalWei += remainingWei;
        }
      });
      if (foundTotalWei >= activeBetTotal) return true;
    }
    return foundTotalWei >= activeBetTotal;
  };

  let cursor: number | null =
    minEpoch <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minEpoch) : null;
  for (let pageIndex = 0; pageIndex < OLD_ACTIVE_BET_CANDIDATE_MAX_PAGES && cursor !== null; pageIndex += 1) {
    if (isAborted?.()) return recovered;
    try {
      const response = await fetchImpl(
        `/api/claim-candidates?user=${encodeURIComponent(userAddress)}&limit=${OLD_ACTIVE_BET_CANDIDATE_PAGE_LIMIT}&cursor=${cursor}`,
        { cache: "no-store" },
      );
      if (!response.ok) break;
      const payload = await readJsonResponse<{
        epochs?: unknown[];
        hasMore?: boolean;
        nextCursor?: number | null;
      }>(response);
      if (!payload || !Array.isArray(payload.epochs) || payload.epochs.length === 0) break;
      const pageEpochs = payload.epochs
        .map((val) => Number(val))
        .filter((val) => Number.isSafeInteger(val) && val > 0);
      if (await checkCandidates(pageEpochs)) {
        return recovered;
      }
      if (!payload.hasMore || typeof payload.nextCursor !== "number" || payload.nextCursor >= cursor) {
        break;
      }
      cursor = payload.nextCursor;
    } catch {
      break;
    }
  }

  if (
    foundTotalWei < activeBetTotal &&
    !isAborted?.() &&
    typeof publicClient.getLogs === "function" &&
    typeof publicClient.getBlockNumber === "function"
  ) {
    try {
      let toBlock = await publicClient.getBlockNumber();
      let chunkBlocks = OLD_ACTIVE_BET_LOG_CHUNK_BLOCKS;
      let rpcCalls = 0;
      while (toBlock >= CONTRACT_DEPLOY_BLOCK && rpcCalls < OLD_ACTIVE_BET_MAX_LOG_RPC_CALLS) {
        if (isAborted?.()) return recovered;
        const candidateFrom = toBlock >= chunkBlocks - 1n ? toBlock - chunkBlocks + 1n : 0n;
        const fromBlock = candidateFrom > CONTRACT_DEPLOY_BLOCK ? candidateFrom : CONTRACT_DEPLOY_BLOCK;
        rpcCalls += 1;
        try {
          const logs = await publicClient.getLogs({
            address: CONTRACT_ADDRESS,
            event: BATCH_BET_PLACED_EVENT,
            args: { user: userAddress },
            fromBlock,
            toBlock,
          });
          const logEpochs: number[] = [];
          for (const entry of logs) {
            const rawEpoch = entry.args?.epoch;
            const epNum = typeof rawEpoch === "bigint" ? Number(rawEpoch) : Number(rawEpoch ?? 0);
            if (Number.isSafeInteger(epNum) && epNum > 0) logEpochs.push(epNum);
          }
          if (logEpochs.length > 0 && (await checkCandidates(logEpochs))) {
            return recovered;
          }
          if (fromBlock <= CONTRACT_DEPLOY_BLOCK) break;
          toBlock = fromBlock - 1n;
        } catch {
          if (chunkBlocks > OLD_ACTIVE_BET_MIN_LOG_CHUNK_BLOCKS) {
            chunkBlocks = chunkBlocks / 2n;
            if (chunkBlocks < OLD_ACTIVE_BET_MIN_LOG_CHUNK_BLOCKS) {
              chunkBlocks = OLD_ACTIVE_BET_MIN_LOG_CHUNK_BLOCKS;
            }
          } else {
            break;
          }
        }
      }
    } catch {
      // Best-effort log fallback.
    }
  }

  return recovered;
}

type RewardScanCacheEnvelope = {
  cacheVersion?: number;
  /** Timestamp of the last fully verified scan. */
  verifiedAt?: number;
  /** Set after a confirmed claim; preserves provenance but forces a refresh. */
  invalidatedAt?: number;
  /** Timestamp retained only for backwards-compatible rescan scheduling. */
  savedAt?: number;
  /** The highest epoch that was scanned up to (exclusive upper bound of scanned range). */
  lastScannedEpoch?: string;
  /** The deepest (lowest) epoch that was scanned down to. */
  deepestScannedEpoch?: string;
  /** Unclaimed wins found during scan. */
  wins?: UnclaimedWin[];
};

export type CachedRewardScan = {
  wins: UnclaimedWin[];
  savedAt: number | null;
  lastScannedEpoch: string | null;
  deepestScannedEpoch: string | null;
  verifiedAt: number | null;
  isVerified: boolean;
  isInvalidated: boolean;
};

const EMPTY_REWARD_SCAN_CACHE: CachedRewardScan = {
  wins: [],
  savedAt: null,
  lastScannedEpoch: null,
  deepestScannedEpoch: null,
  verifiedAt: null,
  isVerified: false,
  isInvalidated: false,
};

export class RewardScanIncompleteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RewardScanIncompleteError";
  }
}

export function getRewardScanCacheKey(address: string, version: 1 | 2 | 3 = 3) {
  return `lore:reward-scan:v${version}:${APP_CHAIN_ID}:${CONTRACT_ADDRESS.toLowerCase()}:${getAddress(address).toLowerCase()}`;
}

export function parseRewardScanCacheEnvelope(value: unknown, sourceVersion: 2 | 3): CachedRewardScan {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...EMPTY_REWARD_SCAN_CACHE };
  const parsed = value as RewardScanCacheEnvelope;
  if (!Array.isArray(parsed.wins)) return { ...EMPTY_REWARD_SCAN_CACHE };

  const lastScannedEpoch = normalizeRewardScanEpochString(parsed.lastScannedEpoch)
    ?? (sourceVersion === 2 ? normalizeRewardScanEpochString((parsed as Record<string, unknown>).epoch) : null);
  const deepestScannedEpoch = normalizeRewardScanEpochString(parsed.deepestScannedEpoch);
  const savedAt = normalizeCacheTimestamp(parsed.savedAt);
  const verifiedAt = sourceVersion === 3 && parsed.cacheVersion === 3
    ? normalizeCacheTimestamp(parsed.verifiedAt)
    : null;
  const isVerified = verifiedAt !== null && lastScannedEpoch !== null && deepestScannedEpoch !== null;
  const isInvalidated = sourceVersion === 3 && normalizeCacheTimestamp(parsed.invalidatedAt) !== null;

  return {
    wins: normalizeRewardScanWins(parsed.wins),
    savedAt: verifiedAt ?? savedAt,
    lastScannedEpoch,
    deepestScannedEpoch,
    verifiedAt: isVerified ? verifiedAt : null,
    isVerified,
    isInvalidated,
  };
}

export function isRewardScanCacheCoveredForEpoch(cache: CachedRewardScan, currentEpoch: bigint): boolean {
  if (!cache.isVerified || cache.isInvalidated || !cache.lastScannedEpoch || !cache.deepestScannedEpoch) return false;
  const { minEpoch } = getAutomaticRewardScanBounds(currentEpoch);
  try {
    return BigInt(cache.lastScannedEpoch) === currentEpoch && BigInt(cache.deepestScannedEpoch) <= minEpoch;
  } catch {
    return false;
  }
}

export function getCachedRewardScanState(
  cache: CachedRewardScan,
  walletAddress: string,
  currentEpoch: bigint,
): RewardScanVerificationState {
  if (!cache.isVerified || cache.verifiedAt === null) {
    return { status: "idle", walletAddress, lastVerifiedAt: null, incomplete: false, error: null };
  }
  return {
    status: isRewardScanCacheCoveredForEpoch(cache, currentEpoch) ? "verified" : "stale",
    walletAddress,
    lastVerifiedAt: cache.verifiedAt,
    incomplete: false,
    error: null,
  };
}

export function deriveRewardScanCacheRestore(
  cache: CachedRewardScan,
  walletAddress: string,
  currentEpoch: bigint,
  now = Date.now(),
) {
  const cacheCoversCurrentEpoch = isRewardScanCacheCoveredForEpoch(cache, currentEpoch);
  return {
    wins: cache.isVerified ? cache.wins : [],
    state: getCachedRewardScanState(cache, walletAddress, currentEpoch),
    rescanDelayMs: getRewardScanRescanDelayMs(
      cacheCoversCurrentEpoch ? cache.verifiedAt : null,
      now,
    ),
  };
}

export function getRewardScanFailureState({
  walletAddress,
  lastVerifiedAt,
  incomplete,
  message,
}: {
  walletAddress: string;
  lastVerifiedAt: number | null;
  incomplete: boolean;
  message: string;
}): RewardScanVerificationState {
  const hasVerifiedState = lastVerifiedAt !== null;
  return {
    status: hasVerifiedState ? "stale" : "error",
    walletAddress,
    lastVerifiedAt: hasVerifiedState ? lastVerifiedAt : null,
    incomplete,
    error: message,
  };
}

export function requireCompleteRewardScanMulticallResults(
  value: unknown,
  expectedLength: number,
  label: string,
): Array<{ result: unknown }> {
  if (!Number.isSafeInteger(expectedLength) || expectedLength < 0) {
    throw new RangeError("reward scan multicall expected length must be a non-negative safe integer");
  }
  if (!Array.isArray(value) || value.length !== expectedLength) {
    throw new RewardScanIncompleteError(`Reward scan incomplete: ${label} returned ${Array.isArray(value) ? value.length : "no"} results for ${expectedLength} calls`);
  }
  return value.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new RewardScanIncompleteError(`Reward scan incomplete: ${label}[${index}] has no successful result`);
    }
    const row = item as { status?: unknown; result?: unknown; error?: unknown };
    if (row.status !== "success" || "error" in row || !("result" in row)) {
      throw new RewardScanIncompleteError(`Reward scan incomplete: ${label}[${index}] failed`);
    }
    return { result: row.result };
  });
}

function requireRewardScanValue<T>(value: unknown, predicate: (candidate: unknown) => candidate is T, label: string): T {
  if (!predicate(value)) throw new RewardScanIncompleteError(`Reward scan incomplete: ${label} returned an invalid result`);
  return value;
}

function isEpochTuple(value: unknown): value is EpochTuple {
  return Array.isArray(value)
    && value.length >= 8
    && typeof value[0] === "bigint"
    && typeof value[1] === "bigint"
    && (typeof value[5] === "bigint" || typeof value[5] === "number")
    && typeof value[7] === "boolean";
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isBigInt(value: unknown): value is bigint {
  return typeof value === "bigint";
}

export function collectCompleteOpenRewardScanWins({
  potentialWins,
  betResults,
  tilePoolResults,
  resolvedAtResults,
  chainTimestamp,
}: {
  potentialWins: readonly { id: bigint; rewardPool: bigint }[];
  betResults: unknown;
  tilePoolResults: unknown;
  resolvedAtResults: unknown;
  chainTimestamp: bigint;
}): UnclaimedWin[] {
  const completeBetResults = requireCompleteRewardScanMulticallResults(betResults, potentialWins.length, "userBets");
  const completeTilePoolResults = requireCompleteRewardScanMulticallResults(tilePoolResults, potentialWins.length, "tilePools");
  const completeResolvedAtResults = requireCompleteRewardScanMulticallResults(resolvedAtResults, potentialWins.length, "epochResolvedAt");
  completeBetResults.forEach((item, index) => requireRewardScanValue(item.result, isBigInt, `userBets[${index}]`));
  completeTilePoolResults.forEach((item, index) => requireRewardScanValue(item.result, isBigInt, `tilePools[${index}]`));
  completeResolvedAtResults.forEach((item, index) => requireRewardScanValue(item.result, isBigInt, `epochResolvedAt[${index}]`));
  return collectOpenRewardScanWins({
    potentialWins,
    betResults: completeBetResults,
    tilePoolResults: completeTilePoolResults,
    resolvedAtResults: completeResolvedAtResults,
    chainTimestamp,
  });
}

export function normalizeRewardScanEpochString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) ? trimmed : null;
}

function normalizeRewardScanWeiString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) ? trimmed : null;
}

export function normalizeRewardScanWins(value: unknown): UnclaimedWin[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const row = (item ?? {}) as Partial<UnclaimedWin>;
      const epoch = normalizeRewardScanEpochString(row.epoch);
      const amountWei = normalizeRewardScanWeiString(row.amountWei);
      if (!epoch || !amountWei) return null;
      return { epoch, amountWei };
    })
    .filter((item): item is UnclaimedWin => item !== null);
}

export function compareRewardScanWinsDesc(left: UnclaimedWin, right: UnclaimedWin): number {
  const leftEpoch = normalizeRewardScanEpochString(left.epoch);
  const rightEpoch = normalizeRewardScanEpochString(right.epoch);
  if (!leftEpoch && !rightEpoch) return left.epoch.localeCompare(right.epoch);
  if (!leftEpoch) return 1;
  if (!rightEpoch) return -1;
  const a = BigInt(leftEpoch);
  const b = BigInt(rightEpoch);
  return a === b ? 0 : b > a ? 1 : -1;
}

export function loadRewardScanCacheFromStorage(
  address: string,
  storage: Pick<Storage, "getItem"> | null | undefined,
): CachedRewardScan {
  if (!storage) return { ...EMPTY_REWARD_SCAN_CACHE };
  const v3Key = getRewardScanCacheKey(address, 3);
  const v2Key = getRewardScanCacheKey(address, 2);
  const v1Key = getRewardScanCacheKey(address, 1);
  try {
    const v3Raw = storage.getItem(v3Key);
    if (v3Raw !== null) return parseRewardScanCacheEnvelope(JSON.parse(v3Raw), 3);
    const v2Raw = storage.getItem(v2Key);
    if (v2Raw !== null) return parseRewardScanCacheEnvelope(JSON.parse(v2Raw), 2);
    const v1Raw = storage.getItem(v1Key);
    if (v1Raw !== null) return parseRewardScanCacheEnvelope(JSON.parse(v1Raw), 2);
    return { ...EMPTY_REWARD_SCAN_CACHE };
  } catch {
    return { ...EMPTY_REWARD_SCAN_CACHE };
  }
}

function loadCachedRewardScan(address: string): CachedRewardScan {
  return loadRewardScanCacheFromStorage(
    address,
    typeof localStorage === "undefined" ? null : localStorage,
  );
}

export function createInvalidatedRewardScanCacheEnvelope(
  {
    wins,
    lastScannedEpoch,
    deepestScannedEpoch,
    verifiedAt,
  }: {
    wins: UnclaimedWin[];
    lastScannedEpoch: string;
    deepestScannedEpoch: string;
    verifiedAt: number;
  },
  invalidatedAt = Date.now(),
): RewardScanCacheEnvelope {
  return {
    cacheVersion: 3,
    verifiedAt,
    savedAt: verifiedAt,
    invalidatedAt,
    lastScannedEpoch,
    deepestScannedEpoch,
    wins,
  };
}

function saveInvalidatedRewardScanCache(
  address: string,
  wins: UnclaimedWin[],
  lastScannedEpoch: string,
  deepestScannedEpoch: string,
  verifiedAt: number,
) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      getRewardScanCacheKey(address, 3),
      JSON.stringify(createInvalidatedRewardScanCacheEnvelope({
        wins,
        lastScannedEpoch,
        deepestScannedEpoch,
        verifiedAt,
      })),
    );
  } catch {
    // Leave the in-memory state stale when cache storage is unavailable.
  }
}
function saveCachedRewardScan(
  address: string,
  wins: UnclaimedWin[],
  lastScannedEpoch: string,
  deepestScannedEpoch: string,
): number {
  const verifiedAt = Date.now();
  if (typeof localStorage === "undefined") return verifiedAt;
  try {
    localStorage.setItem(
      getRewardScanCacheKey(address, 3),
      JSON.stringify({
        cacheVersion: 3,
        verifiedAt,
        savedAt: verifiedAt,
        lastScannedEpoch,
        deepestScannedEpoch,
        wins,
      } satisfies RewardScanCacheEnvelope),
    );
  } catch {
    // A completed live scan remains verified in memory even if storage is unavailable.
  }
  return verifiedAt;
}

export function invalidateVerifiedRewardScanCache(address: string, wins: UnclaimedWin[]) {
  const cached = loadCachedRewardScan(address);
  if (!cached.isVerified || cached.verifiedAt === null || !cached.lastScannedEpoch || !cached.deepestScannedEpoch) return;
  saveInvalidatedRewardScanCache(
    address,
    wins,
    cached.lastScannedEpoch,
    cached.deepestScannedEpoch,
    cached.verifiedAt,
  );
}

export function invalidateVerifiedRewardScanEpochs(address: string, claimedEpochs?: ReadonlySet<string>) {
  const cached = loadCachedRewardScan(address);
  if (!cached.isVerified || cached.verifiedAt === null || !cached.lastScannedEpoch || !cached.deepestScannedEpoch) return;
  const nextWins = claimedEpochs && claimedEpochs.size > 0
    ? cached.wins.filter((win) => !claimedEpochs.has(win.epoch))
    : cached.wins;
  saveInvalidatedRewardScanCache(
    address,
    nextWins,
    cached.lastScannedEpoch,
    cached.deepestScannedEpoch,
    cached.verifiedAt,
  );
}

export function getRewardScanRescanDelayMs(savedAt: number | null, now = Date.now()) {
  if (!savedAt) return 0;
  const age = now - savedAt;
  if (age < 0 || age >= REWARD_SCAN_CACHE_RESCAN_MS) return 0;
  return REWARD_SCAN_CACHE_RESCAN_MS - age;
}

export function formatRewardClaimError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const lower = message.toLowerCase();
  if (lower.includes("timeout") || lower.includes("timed out")) {
    return "Reward claim status is unknown after a wallet timeout. Check wallet activity before retrying.";
  }
  if (isAmbiguousPendingTxError(err)) {
    return "Reward claim may already be pending. Check wallet activity before retrying.";
  }
  if (lower.includes("revert") || lower.includes("execution reverted")) {
    return "Reward claim reverted on-chain. No reward was moved by this transaction.";
  }
  if (lower.includes("rewardclaimwindowexpired") || lower.includes("claim window expired")) {
    return "This reward claim window has expired.";
  }
  if (lower.includes("notresolved")) return "Reward is not claimable yet because the epoch is not resolved.";
  if (lower.includes("already claimed") || lower.includes("hasclaimed") || lower.includes("claimed")) {
    return "This reward was already claimed.";
  }
  if (lower.includes("nothingtoclaim") || lower.includes("no reward")) {
    return "No reward is available for this epoch.";
  }
  if (lower.includes("insufficient funds") || lower.includes("not enough eth") || lower.includes("not enough funds")) {
    return "Reward claim failed: not enough balance or ETH for gas.";
  }
  if (lower.includes("rpc") || lower.includes("provider") || lower.includes("sendrawtransaction") || lower.includes("sendtransaction") || lower.includes("json-rpc")) {
    return "Reward claim hit a wallet or RPC issue. Check wallet activity before retrying.";
  }
  return "Claim failed. Please try again.";
}

function formatClaimTxMessage(message: string, hash: `0x${string}`) {
  const txUrl = getExplorerTxUrl(hash);
  return txUrl ? `${message} ${txUrl}` : message;
}

function chunkEpochIds(epochIds: string[], size: number) {
  const chunks: string[][] = [];
  for (let index = 0; index < epochIds.length; index += size) {
    chunks.push(epochIds.slice(index, index + size));
  }
  return chunks;
}

export function resolveRewardScannerAddress(
  preferredAddress: UseRewardScannerOptions["preferredAddress"],
  connectedAddress: string | undefined,
) {
  const candidate = preferredAddress ?? connectedAddress;
  if (!candidate) return undefined;
  try {
    return getAddress(candidate);
  } catch {
    return undefined;
  }
}

export function shouldRunRewardScan({
  isAutoScan,
  enabled,
  isPageVisible,
  hasPublicClient,
  hasCurrentEpoch,
  hasAddress,
}: {
  isAutoScan: boolean;
  enabled: boolean;
  isPageVisible: boolean;
  hasPublicClient: boolean;
  hasCurrentEpoch: boolean;
  hasAddress: boolean;
}): boolean {
  if (!hasPublicClient || !hasCurrentEpoch || !hasAddress) return false;
  if (isAutoScan && (!enabled || !isPageVisible)) return false;
  return true;
}

export function useRewardScanner(
  actualCurrentEpoch: bigint | undefined,
  options?: UseRewardScannerOptions,
) {
  const { address: connectedAddress } = useAccount();
  const publicClient = usePublicClient({ chainId: APP_CHAIN_ID });
  const address = useMemo(
    () => resolveRewardScannerAddress(options?.preferredAddress, connectedAddress),
    [connectedAddress, options?.preferredAddress],
  );
  const enabled = options?.enabled ?? true;
  const isPageVisible = options?.isPageVisible ?? true;
  const notify = options?.onNotify;
  const onRewardClaimed = options?.onRewardClaimed;

  const [unclaimedWins, setUnclaimedWins] = useState<UnclaimedWin[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [isDeepScanning, setIsDeepScanning] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [rewardScanState, setRewardScanState] = useState<RewardScanVerificationState>({
    status: "idle",
    walletAddress: address?.toLowerCase() ?? null,
    lastVerifiedAt: null,
    incomplete: false,
    error: null,
  });
  const scanAbortRef = useRef(false);
  const scanRunningRef = useRef(false);
  const activeScanKeyRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);
  const lastScannedEpochRef = useRef<string | null>(null);
  const lastScannedAddressRef = useRef<string | null>(null);
  const lastVerifiedAtRef = useRef<number | null>(null);
  const lastVerifiedAddressRef = useRef<string | null>(null);
  const cacheSavedAtRef = useRef<number | null>(null);
  const mountedRef = useRef(false);
  const claimInFlightRef = useRef(false);
  const activeClaimAddressRef = useRef<string | undefined>(address?.toLowerCase());
  activeClaimAddressRef.current = address?.toLowerCase();
  const previousAddressRef = useRef<string | undefined>(undefined);
  const unclaimedWinsRef = useRef(unclaimedWins);
  unclaimedWinsRef.current = unclaimedWins;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      scanAbortRef.current = true;
      scanRunningRef.current = false;
      activeScanKeyRef.current = null;
    };
  }, []);

  const waitReceipt = useCallback(
    async (hash: `0x${string}`, intent: ClaimTransactionIntent): Promise<ReceiptState> => {
      return waitForClaimTransactionReceiptAgreement(intent, hash, TX_RECEIPT_TIMEOUT_MS);
    },
    [],
  );

  const estimateClaimGas = useCallback(
    async (epochId: string) => {
      if (!publicClient || !address) return CLAIM_GAS_FALLBACK;
      const data = encodeFunctionData({
        abi: GAME_ABI,
        functionName: "claimAll",
        args: [[BigInt(epochId)]],
      });
      try {
        const estimatedGas = await publicClient.estimateGas({
          account: address as `0x${string}`,
          to: CONTRACT_ADDRESS,
          data,
        });
        const withHeadroom = (estimatedGas * CLAIM_GAS_HEADROOM_BPS) / BPS_DENOMINATOR + CLAIM_GAS_BUFFER;
        return planSafeClaimBatchGas(withHeadroom, 1).gas;
      } catch {
        return CLAIM_GAS_FALLBACK;
      }
    },
    [address, publicClient],
  );

  const estimateBatchClaimGas = useCallback(
    async (epochIds: string[]) => {
      if (epochIds.length === 0) return CLAIM_GAS_FALLBACK;
      // T-37: Scale fallback gas linearly with epoch count (~120k base + 15k/epoch) instead of 200k * N (25.6M for 128 epochs).
      const batchFallbackGas = 120_000n + BigInt(epochIds.length) * 15_000n;
      if (!publicClient || !address) {
        return batchFallbackGas;
      }
      const data = encodeFunctionData({
        abi: GAME_ABI,
        functionName: "claimAll",
        args: [epochIds.map((epochId) => BigInt(epochId))],
      });
      try {
        const estimatedGas = await publicClient.estimateGas({
          account: address as `0x${string}`,
          to: CONTRACT_ADDRESS,
          data,
        });
        const withHeadroom = (estimatedGas * CLAIM_GAS_HEADROOM_BPS) / BPS_DENOMINATOR + CLAIM_GAS_BUFFER;
        return planSafeClaimBatchGas(withHeadroom, 1).gas;
      } catch {
        return batchFallbackGas;
      }
    },
    [address, publicClient],
  );

  const prepareClaimTx = useCallback(
    async (epochId: string) => {
      const data = encodeFunctionData({
        abi: GAME_ABI,
        functionName: "claimAll",
        args: [[BigInt(epochId)]],
      });

      if (publicClient && address) {
        await publicClient.simulateContract({
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI,
          functionName: "claimAll",
          args: [[BigInt(epochId)]],
          account: address as `0x${string}`,
        });
      }

      const gas = await estimateClaimGas(epochId);
      return { data, gas };
    },
    [address, estimateClaimGas, publicClient],
  );

  const prepareBatchClaimTx = useCallback(
    async (epochIds: string[]) => {
      const epochArgs = epochIds.map((epochId) => BigInt(epochId));
      const data = encodeFunctionData({
        abi: GAME_ABI,
        functionName: "claimAll",
        args: [epochArgs],
      });

      const rawGas = await estimateBatchClaimGas(epochIds);
      const gasPlan = planSafeClaimBatchGas(rawGas, epochIds.length);
      if (gasPlan.splitBatch) {
        throw new ClaimBatchGasCapError(rawGas);
      }

      if (publicClient && address) {
        await publicClient.simulateContract({
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI,
          functionName: "claimAll",
          args: [epochArgs],
          account: address as `0x${string}`,
        });
      }

      return { data, gas: gasPlan.gas };
    },
    [address, estimateBatchClaimGas, publicClient],
  );

  const confirmClaimedEpochs = useCallback(
    async (epochIds: string[]) => {
      if (!publicClient || !address || epochIds.length === 0) {
        return new Set(epochIds);
      }
      const results = await publicClient.multicall({
        contracts: epochIds.map((epochId) => ({
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI,
          functionName: "getClaimableSummary" as const,
          args: [address as `0x${string}`, [BigInt(epochId)]],
        })),
      });
      if (results.some((entry) => entry?.status === "success" && Array.isArray(entry.result))) {
        const claimed = new Set<string>();
        epochIds.forEach((epochId, index) => {
          const entry = results[index];
          if (entry?.status !== "success" || !Array.isArray(entry.result)) return;
          const [winWei, nearMissWei] = entry.result as [bigint, bigint];
          if (typeof winWei === "bigint" && typeof nearMissWei === "bigint" && winWei === 0n && nearMissWei === 0n) {
            claimed.add(epochId);
          }
        });
        return claimed;
      }
      const [fallbackResults, nearMissResults] = await Promise.all([
        publicClient.multicall({
          contracts: epochIds.map((epochId) => ({
            address: CONTRACT_ADDRESS,
            abi: GAME_ABI,
            functionName: "rewardClaimed" as const,
            args: [BigInt(epochId), address],
          })),
        }),
        publicClient.multicall({
          contracts: epochIds.map((epochId) => ({
            address: CONTRACT_ADDRESS,
            abi: GAME_ABI,
            functionName: "nearMissClaimed" as const,
            args: [BigInt(epochId), address],
          })),
        }),
      ]);
      const claimed = new Set<string>();
      epochIds.forEach((epochId, index) => {
        if (fallbackResults[index]?.result === true && nearMissResults[index]?.result === true) {
          claimed.add(epochId);
        }
      });
      return claimed;
    },
    [address, publicClient],
  );

  const scanRewards = useCallback(async (scanOptions?: { auto?: boolean }) => {
    const isAutoScan = Boolean(
      scanOptions && typeof scanOptions === "object" && "auto" in scanOptions && scanOptions.auto === true,
    );
    if (
      !shouldRunRewardScan({
        isAutoScan,
        enabled,
        isPageVisible,
        hasPublicClient: Boolean(publicClient),
        hasCurrentEpoch: Boolean(actualCurrentEpoch),
        hasAddress: Boolean(address),
      })
    ) {
      return;
    }
    if (!publicClient || !actualCurrentEpoch || !address) return;
    const normalizedAddress = address.toLowerCase();
    const epochKey = actualCurrentEpoch.toString();
    const scanKey = `${normalizedAddress}:${epochKey}`;
    if (scanRunningRef.current && activeScanKeyRef.current === scanKey) return;

    // Load cache to determine scan boundaries
    const cached = loadCachedRewardScan(normalizedAddress);
    const cachedLastScanned = cached.lastScannedEpoch ? BigInt(cached.lastScannedEpoch) : null;
    const cachedDeepest = cached.deepestScannedEpoch ? BigInt(cached.deepestScannedEpoch) : null;
    const hasInMemoryVerification = lastVerifiedAddressRef.current === normalizedAddress
      && lastVerifiedAtRef.current !== null;
    const lastVerifiedAt = hasInMemoryVerification
      ? lastVerifiedAtRef.current
      : cached.isVerified ? cached.verifiedAt : null;
    const hasVerifiedState = lastVerifiedAt !== null;
    const preservedWins = hasInMemoryVerification ? unclaimedWinsRef.current : cached.wins;

    // Skip duplicate automatic scans for the same epoch/actor (including 0-win wallets) while verified state is fresh.
    if (
      isAutoScan &&
      lastScannedEpochRef.current === epochKey &&
      lastScannedAddressRef.current === normalizedAddress &&
      !cached.isInvalidated &&
      getRewardScanRescanDelayMs(lastVerifiedAt, Date.now()) > 0
    ) {
      return;
    }

    const requestId = ++requestIdRef.current;
    const shouldShowScanning = unclaimedWinsRef.current.length === 0;
    scanRunningRef.current = true;
    activeScanKeyRef.current = scanKey;
    scanAbortRef.current = false;
    if (mountedRef.current) {
      setIsScanning(shouldShowScanning);
      setIsDeepScanning(false);
      setRewardScanState({
        status: hasVerifiedState ? "refreshing" : "loading",
        walletAddress: normalizedAddress,
        lastVerifiedAt,
        incomplete: false,
        error: null,
      });
    }

    try {
      const chainTimestamp = BigInt(Math.floor(Date.now() / 1000));
      // Start with any cached wins (they'll be re-validated for claimed status)
      const wins: UnclaimedWin[] = [];
      const { startEpoch, minEpoch, quickMinEpoch } = getAutomaticRewardScanBounds(actualCurrentEpoch);
      let watermarkEpoch = actualCurrentEpoch;
      const mergeWins = (list: UnclaimedWin[]) => {
        const byEpoch = new Map<string, UnclaimedWin>();
        for (const w of list) byEpoch.set(w.epoch, w);
        return [...byEpoch.values()].sort(compareRewardScanWinsDesc);
      };

      const scanRange = async (
        rangeStart: bigint,
        rangeMin: bigint,
        shouldStopAfterChunk?: (chunkWins: ReadonlyMap<string, bigint>) => boolean,
      ) => {
        if (rangeStart < rangeMin) return;
        for (const epochIds of iterateDescendingRewardScanEpochChunks(
          rangeStart,
          rangeMin,
          REWARD_SCAN_CHUNK_SIZE,
        )) {
          if (scanAbortRef.current) return;
          if (requestId !== requestIdRef.current) return;

          const [epochResults, claimResults] = await Promise.all([
            publicClient.multicall({
              contracts: epochIds.map((id) => ({
                address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "epochs" as const, args: [id],
              })),
            }),
            publicClient.multicall({
              contracts: epochIds.map((id) => ({
                address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "rewardClaimed" as const, args: [id, address],
              })),
            }),
          ]);
          if (requestId !== requestIdRef.current) return;

          const completeEpochResults = requireCompleteRewardScanMulticallResults(epochResults, epochIds.length, "epochs");
          const completeClaimResults = requireCompleteRewardScanMulticallResults(claimResults, epochIds.length, "rewardClaimed");
          const potentialWins: { id: bigint; winTile: bigint; rewardPool: bigint }[] = [];
          const nearMissEpochIds: bigint[] = [];
          epochIds.forEach((id, index) => {
            const rawTuple = completeEpochResults[index]?.result as readonly unknown[] | undefined;
            const epRes = requireRewardScanValue(rawTuple, isEpochTuple, `epochs[${index}]`);
            const claimed = requireRewardScanValue(completeClaimResults[index]?.result, isBoolean, `rewardClaimed[${index}]`);
            if (epRes[7] !== true && id < watermarkEpoch) {
              // Guard against slightly lagging read RPC replicas: never advance the cache watermark past an unresolved epoch.
              watermarkEpoch = id;
            }
            if (claimed === false && epRes[7] === true) {
              potentialWins.push({ id, rewardPool: epRes[1], winTile: BigInt(epRes[5]) });
            }
            if (
              Array.isArray(rawTuple) &&
              rawTuple.length >= 11 &&
              rawTuple[7] === true &&
              typeof rawTuple[2] === "bigint" &&
              rawTuple[2] > 0n &&
              typeof rawTuple[3] === "bigint" &&
              rawTuple[3] > 0n
            ) {
              nearMissEpochIds.push(id);
            }
          });

          const scannedEpochWins = new Map<string, bigint>();
          if (potentialWins.length > 0) {
            const [betResults, tilePoolResults] = await Promise.all([
              publicClient.multicall({
                contracts: potentialWins.map((w) => ({
                  address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "userTileBets" as const, args: [w.id, w.winTile, address],
                })),
              }),
              publicClient.multicall({
                contracts: potentialWins.map((w) => ({
                  address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "tilePools" as const, args: [w.id, w.winTile],
                })),
              }),
            ]);
            if (requestId !== requestIdRef.current) return;

            const resolvedAtResults = potentialWins.map(() => ({ status: "success" as const, result: 0n }));
            for (const entry of collectCompleteOpenRewardScanWins({
              potentialWins,
              betResults,
              tilePoolResults,
              resolvedAtResults,
              chainTimestamp,
            })) {
              scannedEpochWins.set(entry.epoch, BigInt(entry.amountWei));
            }
          }

          if (nearMissEpochIds.length > 0) {
            const claimableResults = await publicClient.multicall({
              contracts: nearMissEpochIds.map((id) => ({
                address: CONTRACT_ADDRESS,
                abi: GAME_ABI,
                functionName: "getClaimableSummary" as const,
                args: [address, [id]],
              })),
            });
            if (requestId !== requestIdRef.current) return;
            const completeClaimableResults = requireCompleteRewardScanMulticallResults(
              claimableResults,
              nearMissEpochIds.length,
              "getClaimableSummary",
            );
            nearMissEpochIds.forEach((id, index) => {
              const row = completeClaimableResults[index];
              if (!Array.isArray(row?.result) || row.result.length < 2) {
                throw new RewardScanIncompleteError(
                  `Reward scan returned an invalid getClaimableSummary[${index}] value.`,
                );
              }
              const [, nearMissWei] = row.result as [bigint, bigint];
              if (typeof nearMissWei !== "bigint") {
                throw new RewardScanIncompleteError(
                  `Reward scan returned an invalid getClaimableSummary[${index}] near-miss amount.`,
                );
              }
              if (nearMissWei > 0n) {
                const key = id.toString();
                scannedEpochWins.set(key, (scannedEpochWins.get(key) ?? 0n) + nearMissWei);
              }
            });
          }

          for (const [epochKey, amountWei] of scannedEpochWins.entries()) {
            if (amountWei > 0n) {
              wins.push({ epoch: epochKey, amountWei: amountWei.toString() });
            }
          }
          if (shouldStopAfterChunk?.(scannedEpochWins)) {
            return;
          }
        }
      };

      // --- T-36: V11 O(1) fast path via `getTotalClaimable` + `getStandingOrder` ---
      // In V11, claimable rewards come strictly from at most 1 `_activeBets[user]` epoch
      // and/or a bounded `_standingOrders[user]` range, eliminating the 5,000-epoch brute-force scan.
      let usedV11FastPath = false;
      try {
        const v11Overview = await publicClient.multicall({
          allowFailure: true,
          contracts: [
            {
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "getTotalClaimable" as const,
              args: [address as `0x${string}`],
            },
            {
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "getStandingOrder" as const,
              args: [address as `0x${string}`],
            },
          ],
        });
        if (scanAbortRef.current || requestId !== requestIdRef.current) return;

        const claimableRes = v11Overview[0]?.status === "success" ? v11Overview[0].result : null;
        const standingRes = v11Overview[1]?.status === "success" ? v11Overview[1].result : null;
        if (
          Array.isArray(claimableRes) &&
          claimableRes.length >= 6 &&
          typeof claimableRes[1] === "bigint" &&
          typeof claimableRes[2] === "bigint" &&
          typeof claimableRes[3] === "bigint" &&
          typeof claimableRes[4] === "bigint" &&
          Array.isArray(standingRes) &&
          standingRes.length >= 5
        ) {
          usedV11FastPath = true;
          const activeBetTotal = BigInt(claimableRes[1]) + BigInt(claimableRes[2]);
          const standingTotal = BigInt(claimableRes[3]) + BigInt(claimableRes[4]);
          const unsettledStandingEpochs = Number(claimableRes[5] ?? 0);
          const soEnd = BigInt(standingRes[1] as bigint | number);
          const soSettled = BigInt(standingRes[2] as bigint | number);
          const soTileMask = Number(standingRes[3] ?? 0);

          const hasStandingWindow =
            soTileMask > 0 &&
            startEpoch >= 1n &&
            (standingTotal > 0n || unsettledStandingEpochs > 250);
          const soFrom = soSettled + 1n;
          const soLimit = soEnd < startEpoch ? soEnd : startEpoch;

          if (hasStandingWindow && soFrom <= soLimit) {
            // Scan only the user's exact unsettled standing-order epochs (bounded to contract range).
            await scanRange(soLimit, soFrom);
            if (scanAbortRef.current || requestId !== requestIdRef.current) return;
          }

          if (activeBetTotal > 0n && startEpoch >= 1n) {
            const isStandingEpoch = (ep: bigint) =>
              hasStandingWindow && ep >= soFrom && ep <= soLimit;
            let foundNonStandingWei = 0n;
            let activeBetFound = false;

            // Fast check cached wins first so a previously found active bet resolves in 1 multicall.
            if (cached.wins.length > 0) {
              const nonStandingCached = cached.wins.filter((w) => {
                try {
                  return !isStandingEpoch(BigInt(w.epoch));
                } catch {
                  return false;
                }
              });
              if (nonStandingCached.length > 0) {
                const summaryChecks = await publicClient.multicall({
                  contracts: nonStandingCached.map((w) => ({
                    address: CONTRACT_ADDRESS,
                    abi: GAME_ABI,
                    functionName: "getClaimableSummary" as const,
                    args: [address as `0x${string}`, [BigInt(w.epoch)]],
                  })),
                });
                if (scanAbortRef.current || requestId !== requestIdRef.current) return;
                if (
                  summaryChecks.length === nonStandingCached.length &&
                  summaryChecks.every(
                    (entry) =>
                      entry?.status === "success" &&
                      Array.isArray(entry.result) &&
                      entry.result.length >= 2,
                  )
                ) {
                  nonStandingCached.forEach((w, index) => {
                    const [winWei, nearMissWei] = summaryChecks[index]!.result as [bigint, bigint];
                    const remainingWei = (winWei > 0n ? winWei : 0n) + (nearMissWei > 0n ? nearMissWei : 0n);
                    if (remainingWei > 0n) {
                      wins.push({ epoch: w.epoch, amountWei: remainingWei.toString() });
                      foundNonStandingWei += remainingWei;
                      if (foundNonStandingWei >= activeBetTotal) activeBetFound = true;
                    }
                  });
                }
              }
            }

            if (!activeBetFound) {
              // V11 stores at most 1 `_activeBets[user]` slot: stop immediately once found.
              await scanRange(startEpoch, minEpoch, (chunkWins) => {
                for (const [epochKey, amountWei] of chunkWins.entries()) {
                  try {
                    const ep = BigInt(epochKey);
                    if (!isStandingEpoch(ep) && amountWei > 0n) {
                      foundNonStandingWei += amountWei;
                      if (foundNonStandingWei >= activeBetTotal) {
                        activeBetFound = true;
                        return true;
                      }
                    }
                  } catch {
                    // ignore malformed key
                  }
                }
                return false;
              });
              if (scanAbortRef.current || requestId !== requestIdRef.current) return;
            }

            if (!activeBetFound && minEpoch > 1n) {
              const recoveredOlder = await recoverOldActiveBetEpochs({
                userAddress: address as `0x${string}`,
                minEpoch,
                activeBetTotal: activeBetTotal > foundNonStandingWei ? activeBetTotal - foundNonStandingWei : 1n,
                existingEpochs: new Set(wins.map((w) => w.epoch)),
                isStandingEpoch,
                publicClient,
                isAborted: () => scanAbortRef.current || requestId !== requestIdRef.current,
              });
              if (scanAbortRef.current || requestId !== requestIdRef.current) return;
              for (const recoveredWin of recoveredOlder) {
                wins.push(recoveredWin);
              }
            }
          }
        }
      } catch (v11Err) {
        if (v11Err instanceof RewardScanIncompleteError) throw v11Err;
        // Fall back to legacy incremental scan if `getTotalClaimable` / `getStandingOrder` is unavailable.
      }

      if (!usedV11FastPath) {
        // --- Incremental scanning fallback ---
        const canIncrementalScan =
          cached.isVerified &&
          !cached.isInvalidated &&
          cachedLastScanned != null &&
          cachedLastScanned > BigInt(0) &&
          cachedDeepest != null;
        if (canIncrementalScan) {
          if (cachedLastScanned! <= startEpoch) {
            await scanRange(startEpoch, cachedLastScanned!);
            if (scanAbortRef.current || requestId !== requestIdRef.current) return;
          }

          if (cached.wins.length > 0) {
            for (const cachedWinChunk of chunkRewardScanItems(cached.wins, REWARD_SCAN_CHUNK_SIZE_NUMBER)) {
              if (scanAbortRef.current || requestId !== requestIdRef.current) return;
              const cachedEpochIds = cachedWinChunk.map((w) => w.epoch);
              const summaryChecks = await publicClient.multicall({
                contracts: cachedEpochIds.map((epochId) => ({
                  address: CONTRACT_ADDRESS,
                  abi: GAME_ABI,
                  functionName: "getClaimableSummary" as const,
                  args: [address as `0x${string}`, [BigInt(epochId)]],
                })),
              });
              if (scanAbortRef.current || requestId !== requestIdRef.current) return;

              const hasCompleteSummary =
                summaryChecks.length === cachedWinChunk.length &&
                summaryChecks.every((entry) => entry?.status === "success" && Array.isArray(entry.result) && entry.result.length >= 2);
              if (hasCompleteSummary) {
                cachedWinChunk.forEach((w, index) => {
                  const [winWei, nearMissWei] = summaryChecks[index]!.result as [bigint, bigint];
                  if (typeof winWei !== "bigint" || typeof nearMissWei !== "bigint") {
                    throw new RewardScanIncompleteError(`Reward scan returned an invalid cached getClaimableSummary[${index}] value.`);
                  }
                  const remainingWei = (winWei > 0n ? winWei : 0n) + (nearMissWei > 0n ? nearMissWei : 0n);
                  if (remainingWei > 0n && isRewardClaimWindowOpen(0n, chainTimestamp)) {
                    wins.push({ epoch: w.epoch, amountWei: remainingWei.toString() });
                  }
                });
                continue;
              }

              const [claimChecks, nearMissChecks] = await Promise.all([
                publicClient.multicall({
                  contracts: cachedEpochIds.map((epochId) => ({
                    address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "rewardClaimed" as const, args: [BigInt(epochId), address],
                  })),
                }),
                publicClient.multicall({
                  contracts: cachedEpochIds.map((epochId) => ({
                    address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "nearMissClaimed" as const, args: [BigInt(epochId), address],
                  })),
                }),
              ]);
              if (scanAbortRef.current || requestId !== requestIdRef.current) return;

              const completeClaimChecks = requireCompleteRewardScanMulticallResults(claimChecks, cachedWinChunk.length, "cached rewardClaimed");
              const completeNearMissChecks = requireCompleteRewardScanMulticallResults(nearMissChecks, cachedWinChunk.length, "cached nearMissClaimed");
              cachedWinChunk.forEach((w, index) => {
                const claimed = requireRewardScanValue(completeClaimChecks[index]?.result, isBoolean, `cached rewardClaimed[${index}]`);
                const nearMissClaimed = requireRewardScanValue(completeNearMissChecks[index]?.result, isBoolean, `cached nearMissClaimed[${index}]`);
                if (!(claimed === true && nearMissClaimed === true) && isRewardClaimWindowOpen(0n, chainTimestamp)) {
                  wins.push(w);
                }
              });
            }
          }

          const needsDeepExtension = cachedDeepest! > minEpoch;
          if (needsDeepExtension) {
            if (mountedRef.current && shouldShowScanning) {
              setIsDeepScanning(true);
            }
            await scanRange(cachedDeepest! - BigInt(1), minEpoch);
            if (scanAbortRef.current || requestId !== requestIdRef.current) return;
          }
        } else {
          await scanRange(startEpoch, quickMinEpoch);
          if (scanAbortRef.current || requestId !== requestIdRef.current) return;
          if (quickMinEpoch > minEpoch) {
            if (mountedRef.current && shouldShowScanning) {
              setIsDeepScanning(true);
            }
            await scanRange(quickMinEpoch - BigInt(1), minEpoch);
            if (scanAbortRef.current || requestId !== requestIdRef.current) return;
          }
        }
      }

      const persistedEpochKey = watermarkEpoch.toString();
      const mergedWins = mergeWins(wins);
      const verifiedAt = saveCachedRewardScan(normalizedAddress, mergedWins, persistedEpochKey, minEpoch.toString());
      lastScannedEpochRef.current = persistedEpochKey;
      lastScannedAddressRef.current = normalizedAddress;
      lastVerifiedAtRef.current = verifiedAt;
      lastVerifiedAddressRef.current = normalizedAddress;
      cacheSavedAtRef.current = verifiedAt;
      if (requestId === requestIdRef.current && mountedRef.current) {
        setUnclaimedWins(mergedWins);
        setRewardScanState({
          status: "verified",
          walletAddress: normalizedAddress,
          lastVerifiedAt: verifiedAt,
          incomplete: false,
          error: null,
        });
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const incomplete = e instanceof RewardScanIncompleteError;
      log.warn("RewardScanner", "scan error", { message });
      if (requestId === requestIdRef.current && mountedRef.current) {
        if (hasVerifiedState) setUnclaimedWins(preservedWins);
        setRewardScanState(getRewardScanFailureState({
          walletAddress: normalizedAddress,
          lastVerifiedAt,
          incomplete,
          message,
        }));
      }
    } finally {
      if (requestId === requestIdRef.current) {
        if (mountedRef.current) {
          setIsDeepScanning(false);
          setIsScanning(false);
        }
        scanRunningRef.current = false;
        activeScanKeyRef.current = null;
      }
    }
  }, [address, actualCurrentEpoch, enabled, isPageVisible, publicClient]);

  useEffect(() => {
    if (!enabled || !isPageVisible || !address || !actualCurrentEpoch) return;
    const normalizedAddress = address.toLowerCase();
    const cached = loadCachedRewardScan(normalizedAddress);
    const restore = deriveRewardScanCacheRestore(
      cached,
      normalizedAddress,
      actualCurrentEpoch,
    );
    cacheSavedAtRef.current = cached.isVerified ? cached.verifiedAt : null;
    lastVerifiedAtRef.current = cached.isVerified ? cached.verifiedAt : null;
    lastVerifiedAddressRef.current = cached.isVerified ? normalizedAddress : null;

    // A v3 snapshot may be shown as stale, but only current-epoch coverage may defer a refresh.
    if (mountedRef.current) {
      setUnclaimedWins(restore.wins);
      setRewardScanState(restore.state);
    }

    // Missing coverage, including an invalidated post-claim cache, refreshes immediately.
    const remaining = restore.rescanDelayMs;
    if (remaining > 0) {
      const timeoutId = window.setTimeout(() => {
        void scanRewards({ auto: true });
      }, remaining);
      return () => window.clearTimeout(timeoutId);
    }

    // Cache is stale or missing — scan immediately (incremental if cache exists)
    void scanRewards({ auto: true });
  }, [actualCurrentEpoch, address, enabled, isPageVisible, scanRewards]);

  useEffect(() => {
    if (previousAddressRef.current === undefined) {
      previousAddressRef.current = address;
      return;
    }
    if (previousAddressRef.current === address) {
      return;
    }
    previousAddressRef.current = address;

    requestIdRef.current += 1;
    scanAbortRef.current = true;
    scanRunningRef.current = false;
    activeScanKeyRef.current = null;
    lastScannedEpochRef.current = null;
    lastScannedAddressRef.current = null;
    lastVerifiedAtRef.current = null;
    lastVerifiedAddressRef.current = null;
    if (mountedRef.current) {
      setUnclaimedWins([]);
      setIsScanning(false);
      setIsDeepScanning(false);
      setRewardScanState({
        status: "idle",
        walletAddress: address?.toLowerCase() ?? null,
        lastVerifiedAt: null,
        incomplete: false,
        error: null,
      });
    }
  }, [address]);

  const rawSilentSend = options?.sendTransactionSilent;
  const fallbackWriteContractAsync = options?.writeContractAsync;
  const silentSend = useMemo(() => {
    if (rawSilentSend) return rawSilentSend;
    if (!fallbackWriteContractAsync) return undefined;
    return async (tx: { to: `0x${string}`; data?: `0x${string}`; value?: bigint; gas?: bigint }) => {
      if (!tx.data) {
        throw new Error("Missing encoded claim calldata.");
      }
      const decoded = decodeFunctionData({
        abi: GAME_ABI,
        data: tx.data,
      });
      if (decoded.functionName !== "claimAll") {
        throw new Error(`Unsupported claim function: ${String(decoded.functionName)}`);
      }
      return fallbackWriteContractAsync({
        address: tx.to,
        abi: GAME_ABI,
        functionName: "claimAll",
        args: decoded.args,
        chainId: APP_CHAIN_ID,
        ...(tx.gas !== undefined ? { gas: tx.gas } : {}),
      });
    };
  }, [fallbackWriteContractAsync, rawSilentSend]);

  const claimReward = useCallback(
    async (epochId: string) => {
      if (!silentSend || !address) {
        notify?.("Wallet is not ready to claim yet. Please try again in a moment.", "warning");
        return;
      }
      if (claimInFlightRef.current) return;
      claimInFlightRef.current = true;
      const claimActor = address.toLowerCase();

      if (mountedRef.current) {
        setIsClaiming(true);
      }
      let submittedHash: `0x${string}` | null = null;
      try {
        let submittedClaimHash: `0x${string}` | undefined;
        let claimData: `0x${string}` = "0x";
        let claimLease: { release: () => void } | null = null;
        try {
          claimLease = await acquireEoaNonceLockLease({ chainId: APP_CHAIN_ID, actor: claimActor });
          notify?.("Preparing reward claim.", "info");
          const { data, gas } = await prepareClaimTx(epochId);
          if (activeClaimAddressRef.current !== claimActor) return;
          claimData = data;
          const hash = await silentSend({ to: CONTRACT_ADDRESS, data, gas });
          submittedHash = hash;
          submittedClaimHash = hash;
        } finally {
          claimLease?.release();
        }
        const hash = submittedClaimHash!;
        invalidateVerifiedRewardScanCache(claimActor, unclaimedWinsRef.current);
        if (mountedRef.current) {
          setRewardScanState((previous) => previous.walletAddress === claimActor
            ? { ...previous, status: "stale", incomplete: false, error: null }
            : previous);
        }
        const receiptState = await waitReceipt(hash, {
          actor: claimActor,
          chainId: APP_CHAIN_ID,
          contract: CONTRACT_ADDRESS,
          calldata: claimData,
        });
        if (activeClaimAddressRef.current !== claimActor) return;
        if (receiptState === "pending") {
          notify?.(
            formatClaimTxMessage("Claim transaction submitted and is still pending. Rewards will refresh after confirmation.", hash),
            "info",
          );
          void scanRewards();
          return;
        }
        if (mountedRef.current) {
          const nextWins = unclaimedWinsRef.current.filter((w) => w.epoch !== epochId);
          unclaimedWinsRef.current = nextWins;
          setUnclaimedWins(nextWins);
          invalidateVerifiedRewardScanCache(claimActor, nextWins);
          setRewardScanState((previous) => previous.walletAddress === claimActor
            ? { ...previous, status: "stale", incomplete: false, error: null }
            : previous);
        }
        onRewardClaimed?.();
        notify?.(formatClaimTxMessage("Reward claimed successfully.", hash), "success");
      } catch (err) {
        if (activeClaimAddressRef.current !== claimActor) return;
        if (submittedHash && err instanceof ClaimTransactionIntentError) {
          notify?.(
            formatClaimTxMessage("Claim transaction submitted and is still pending. Rewards will refresh after confirmation.", submittedHash),
            "warning",
          );
          void scanRewards();
        } else if (isAmbiguousPendingTxError(err)) {
          notify?.("Reward claim may already be pending. Check wallet activity and refresh rewards before retrying.", "warning");
          void scanRewards();
        } else if (!isUserRejection(err)) {
          log.warn("RewardScanner", "claim error", { message: err instanceof Error ? err.message : String(err) });
          notify?.(formatRewardClaimError(err), "danger");
          void scanRewards();
        } else {
          notify?.("Reward claim rejected in wallet.", "info");
        }
      } finally {
        claimInFlightRef.current = false;
        if (mountedRef.current) {
          setIsClaiming(false);
        }
      }
    },
    [address, notify, onRewardClaimed, prepareClaimTx, scanRewards, silentSend, waitReceipt],
  );

  const claimAll = useCallback(async () => {
    if (unclaimedWins.length === 0 || claimInFlightRef.current) return;
    if (!silentSend || !address) {
      notify?.("Wallet is not ready to claim yet. Please try again in a moment.", "warning");
      return;
    }
    claimInFlightRef.current = true;
    const claimActor = address.toLowerCase();
    if (mountedRef.current) {
      setIsClaiming(true);
    }

    try {
      const all = [...unclaimedWins];
      const claimedEpochs = new Set<string>();
      let skippedEpochs = 0;
      let claimTxCount = 0;
      let claimRejected = false;
      let claimActorChanged = false;
      let lastRewardClaimTxHash: `0x${string}` | null = null;
      notify?.("Preparing reward claims.", "info");

      const submitSingleClaim = async (epochId: string) => {
        let singleLease: { release: () => void } | null = null;
        let hash: `0x${string}`;
        let claimData: `0x${string}` = "0x";
        try {
          singleLease = await acquireEoaNonceLockLease({ chainId: APP_CHAIN_ID, actor: claimActor });
          if (activeClaimAddressRef.current !== claimActor) {
            claimActorChanged = true;
            return null;
          }
          const { data, gas } = await prepareClaimTx(epochId);
          if (activeClaimAddressRef.current !== claimActor) {
            claimActorChanged = true;
            return null;
          }
          claimData = data;
          hash = await silentSend({ to: CONTRACT_ADDRESS, data, gas });
        } finally {
          singleLease?.release();
          singleLease = null;
        }
        lastRewardClaimTxHash = hash;
        claimTxCount += 1;
        invalidateVerifiedRewardScanCache(claimActor, unclaimedWinsRef.current);
        if (mountedRef.current) {
          setRewardScanState((previous) => previous.walletAddress === claimActor
            ? { ...previous, status: "stale", incomplete: false, error: null }
            : previous);
        }
        const receiptState = await waitReceipt(hash, {
          actor: claimActor,
          chainId: APP_CHAIN_ID,
          contract: CONTRACT_ADDRESS,
          calldata: claimData,
        });
        if (activeClaimAddressRef.current !== claimActor) {
          claimActorChanged = true;
          return null;
        }
        if (receiptState === "pending") return receiptState;
        claimedEpochs.add(epochId);
        return receiptState;
      };

      const submitBatchClaim = async (epochIds: string[]) => {
        let batchLease: { release: () => void } | null = null;
        let hash: `0x${string}`;
        let claimData: `0x${string}` = "0x";
        try {
          batchLease = await acquireEoaNonceLockLease({ chainId: APP_CHAIN_ID, actor: claimActor });
          if (activeClaimAddressRef.current !== claimActor) {
            claimActorChanged = true;
            return null;
          }
          const { data, gas } = await prepareBatchClaimTx(epochIds);
          if (activeClaimAddressRef.current !== claimActor) {
            claimActorChanged = true;
            return null;
          }
          claimData = data;
          hash = await silentSend({ to: CONTRACT_ADDRESS, data, gas });
        } finally {
          batchLease?.release();
          batchLease = null;
        }
        lastRewardClaimTxHash = hash;
        claimTxCount += 1;
        invalidateVerifiedRewardScanCache(claimActor, unclaimedWinsRef.current);
        if (mountedRef.current) {
          setRewardScanState((previous) => previous.walletAddress === claimActor
            ? { ...previous, status: "stale", incomplete: false, error: null }
            : previous);
        }
        const receiptState = await waitReceipt(hash, {
          actor: claimActor,
          chainId: APP_CHAIN_ID,
          contract: CONTRACT_ADDRESS,
          calldata: claimData,
        });
        if (activeClaimAddressRef.current !== claimActor) {
          claimActorChanged = true;
          return null;
        }
        if (receiptState === "pending") return receiptState;
        let confirmedClaimed: Set<string>;
        try {
          confirmedClaimed = await confirmClaimedEpochs(epochIds);
        } catch (confirmErr) {
          log.warn("RewardScanner", "post-receipt batch claim confirmation failed; refreshing without bisecting", confirmErr);
          return "pending";
        }
        confirmedClaimed.forEach((epochId) => claimedEpochs.add(epochId));
        if (confirmedClaimed.size === 0) {
          log.warn("RewardScanner", "batch claim receipt confirmed before read RPC reflected claimed state", { hash });
          return "pending";
        }
        return receiptState;
      };

      const queue: string[][] = chunkEpochIds(
        all.map((win) => win.epoch),
        MAX_BATCH_CLAIM_EPOCHS,
      );
      let pendingClaimTx = false;

      while (queue.length > 0) {
        const batch = queue.shift();
        if (!batch || batch.length === 0) continue;

        try {
          let receiptState: ReceiptState | null;
          if (batch.length === 1) {
            receiptState = await submitSingleClaim(batch[0]);
          } else {
            receiptState = await submitBatchClaim(batch);
          }
          if (receiptState === null) break;
          if (receiptState === "pending") {
            pendingClaimTx = true;
            break;
          }
          // T-37: In V11, a single `claimAll` settles up to 250 standing-order epochs at once.
          // Re-check `getTotalClaimable` before submitting a second batch so >128 standing wins
          // do not revert with NothingToClaim() and trigger a bisection storm.
          if (
            queue.length > 0 &&
            publicClient &&
            typeof publicClient.readContract === "function"
          ) {
            const remaining = await publicClient
              .readContract({
                address: CONTRACT_ADDRESS,
                abi: GAME_ABI,
                functionName: "getTotalClaimable",
                args: [claimActor as `0x${string}`],
              })
              .catch(() => null);
            if (
              Array.isArray(remaining) &&
              remaining.length >= 6 &&
              typeof remaining[1] === "bigint" &&
              typeof remaining[2] === "bigint" &&
              typeof remaining[3] === "bigint" &&
              typeof remaining[4] === "bigint"
            ) {
              const remainingRewards =
                BigInt(remaining[1]) + BigInt(remaining[2]) + BigInt(remaining[3]) + BigInt(remaining[4]);
              const remainingUnsettled = Number(remaining[5] ?? 0);
              if (remainingRewards === 0n && remainingUnsettled === 0) {
                for (const remainingBatch of queue) {
                  for (const epochId of remainingBatch) claimedEpochs.add(epochId);
                }
                queue.length = 0;
                break;
              }
            }
          }
        } catch (err) {
          if (activeClaimAddressRef.current !== claimActor) {
            claimActorChanged = true;
            break;
          }
          if (isAmbiguousPendingTxError(err) || err instanceof ClaimTransactionIntentError) {
            pendingClaimTx = true;
            break;
          }
          if (isUserRejection(err)) {
            claimRejected = true;
            break;
          }
          const lowerMsg = (err instanceof Error ? err.message : String(err)).toLowerCase();
          if (claimedEpochs.size > 0 && lowerMsg.includes("nothingtoclaim")) {
            // Prior batch already settled the remaining standing-order epochs; avoid bisecting.
            for (const epochId of batch) claimedEpochs.add(epochId);
            continue;
          }
          if (batch.length === 1) {
            skippedEpochs += 1;
            continue;
          }
          const middle = Math.ceil(batch.length / 2);
          queue.unshift(batch.slice(middle));
          queue.unshift(batch.slice(0, middle));
        }
      }

      if (claimActorChanged || activeClaimAddressRef.current !== claimActor) return;
      if (claimedEpochs.size > 0) {
        if (mountedRef.current) {
          const nextWins = unclaimedWinsRef.current.filter((w) => !claimedEpochs.has(w.epoch));
          unclaimedWinsRef.current = nextWins;
          setUnclaimedWins(nextWins);
          invalidateVerifiedRewardScanCache(claimActor, nextWins);
          setRewardScanState((previous) => previous.walletAddress === claimActor
            ? { ...previous, status: "stale", incomplete: false, error: null }
            : previous);
        }
        onRewardClaimed?.();
        notify?.(
          lastRewardClaimTxHash
            ? formatClaimTxMessage(
                claimedEpochs.size === 1
                  ? claimTxCount <= 1
                    ? "1 reward claimed successfully."
                    : `1 reward claimed successfully in ${claimTxCount} transactions.`
                  : claimTxCount <= 1
                    ? `${claimedEpochs.size} rewards claimed successfully in 1 transaction.`
                    : `${claimedEpochs.size} rewards claimed successfully in ${claimTxCount} transactions.`,
                lastRewardClaimTxHash,
              )
            : claimedEpochs.size === 1
              ? claimTxCount <= 1
                ? "1 reward claimed successfully."
                : `1 reward claimed successfully in ${claimTxCount} transactions.`
              : claimTxCount <= 1
                ? `${claimedEpochs.size} rewards claimed successfully in 1 transaction.`
                : `${claimedEpochs.size} rewards claimed successfully in ${claimTxCount} transactions.`,
          "success",
        );
      }
      if (skippedEpochs > 0) {
        void scanRewards();
        if (claimedEpochs.size === 0) {
          notify?.("Some rewards are no longer claimable. Reward state has been refreshed.", "info");
        } else {
          notify?.(
            `${skippedEpochs} reward${skippedEpochs === 1 ? "" : "s"} could not be claimed and ${skippedEpochs === 1 ? "was" : "were"} skipped.`,
            "info",
          );
        }
      }
      if (pendingClaimTx) {
        notify?.(
          lastRewardClaimTxHash
            ? formatClaimTxMessage("Claim transaction submitted and is still pending. Rewards will refresh after confirmation.", lastRewardClaimTxHash)
            : "Claim transaction submitted and is still pending. Rewards will refresh after confirmation.",
          "info",
        );
        void scanRewards();
      }
      if (claimRejected && claimedEpochs.size === 0 && !pendingClaimTx) {
        notify?.("Reward claim rejected in wallet.", "info");
      }
    } finally {
      claimInFlightRef.current = false;
      if (mountedRef.current) {
        setIsClaiming(false);
      }
    }
  }, [
    address,
    confirmClaimedEpochs,
    notify,
    onRewardClaimed,
    prepareBatchClaimTx,
    prepareClaimTx,
    publicClient,
    scanRewards,
    unclaimedWins,
    silentSend,
    waitReceipt,
  ]);

  return useMemo(
    () => ({
      unclaimedWins,
      isScanning,
      isDeepScanning,
      isClaiming,
      rewardScanState,
      scanRewards,
      claimReward,
      claimAll,
    }),
    [claimAll, claimReward, isClaiming, isDeepScanning, isScanning, rewardScanState, scanRewards, unclaimedWins],
  );
}

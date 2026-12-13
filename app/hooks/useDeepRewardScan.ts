"use client";

import { log } from "../lib/logger";
import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { usePublicClient, useAccount } from "wagmi";
import { decodeFunctionData, encodeFunctionData, getAddress } from "viem";
import { APP_CHAIN_ID, CONTRACT_ADDRESS, GAME_ABI, TX_RECEIPT_TIMEOUT_MS } from "../lib/constants";
import type { UnclaimedWin } from "../lib/types";
import {
  collectOpenRewardScanWins,
} from "../lib/rewardScanPolicy";
import {
  ClaimBatchGasCapError,
  formatRewardClaimError,
  invalidateVerifiedRewardScanEpochs,
  planSafeClaimBatchGas,
} from "./useRewardScanner";
import { isUserRejection } from "../lib/utils";
import { getExplorerTxUrl } from "../lib/explorerLinks";
import { readJsonResponse } from "../lib/readJsonResponse";
import { fetchWithTimeout } from "../lib/fetchWithTimeout";
import {
  waitForClaimTransactionReceiptAgreement,
  type ClaimTransactionIntent,
} from "../lib/claimTransactionIntent";
import { acquireEoaNonceLockLease } from "../lib/eoaNonceLock";
import { isAmbiguousPendingTxError } from "./useMining.shared";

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
const CANDIDATE_PAGE_SIZE = 200;

type ClaimCandidatePage = {
  epochs: number[];
  hasMore: boolean;
  nextCursor: number | null;
  error?: string;
};

type PostSendClaimVerificationError = Error & {
  claimTxHash?: `0x${string}`;
  claimTxSubmitted?: true;
};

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

function isDefinitiveClaimRevertError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.toLowerCase().startsWith("transaction reverted");
}

function markPostSendClaimVerificationError(error: unknown, hash: `0x${string}`): PostSendClaimVerificationError {
  const nextError = error instanceof Error ? error as PostSendClaimVerificationError : new Error(String(error)) as PostSendClaimVerificationError;
  nextError.claimTxSubmitted = true;
  nextError.claimTxHash = hash;
  return nextError;
}

function getPostSendClaimVerificationHash(error: unknown): `0x${string}` | null {
  if (!error || typeof error !== "object") return null;
  const candidate = error as PostSendClaimVerificationError;
  return candidate.claimTxSubmitted === true && candidate.claimTxHash ? candidate.claimTxHash : null;
}

export function validateNextClaimCandidateCursor(nextCursor: unknown, currentCursor: number | null): number {
  if (
    typeof nextCursor !== "number" ||
    !Number.isSafeInteger(nextCursor) ||
    nextCursor < 0 ||
    (currentCursor !== null && nextCursor >= currentCursor)
  ) {
    throw new Error("Claim candidate pagination did not advance");
  }
  return nextCursor;
}

export function buildDeepClaimSkippedNotice(skippedEpochs: number, claimedCount: number): string | null {
  if (skippedEpochs <= 0) return null;
  if (claimedCount === 0) return "Some rewards are no longer claimable.";
  return `${skippedEpochs} reward${skippedEpochs === 1 ? "" : "s"} could not be claimed and ${skippedEpochs === 1 ? "was" : "were"} skipped.`;
}

export function useDeepRewardScan(
  rawSendTransactionSilent?: (tx: { to: `0x${string}`; data?: `0x${string}`; value?: bigint; gas?: bigint }) => Promise<`0x${string}`>,
  onNotify?: (message: string, tone?: "info" | "success" | "warning" | "danger") => void,
  preferredAddress?: string | null,
  writeContractAsync?: (args: unknown) => Promise<`0x${string}`>,
  onRewardClaimed?: () => void,
) {
  const { address: connectedAddress } = useAccount();
  const publicClient = usePublicClient({ chainId: APP_CHAIN_ID });
  const address = useMemo(() => {
    const candidate = preferredAddress ?? connectedAddress;
    if (!candidate) return null;
    try {
      return getAddress(candidate);
    } catch {
      return null;
    }
  }, [connectedAddress, preferredAddress]);

  const [wins, setWins] = useState<UnclaimedWin[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [progress, setProgress] = useState("");
  const abortRef = useRef(false);
  const scanRunningRef = useRef(false);
  const claimInFlightRef = useRef(false);
  const activeClaimAddressRef = useRef<string | null>(address?.toLowerCase() ?? null);
  activeClaimAddressRef.current = address?.toLowerCase() ?? null;
  const scanAddressRef = useRef<string | null>(null);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current = true;
      scanRunningRef.current = false;
      scanAddressRef.current = null;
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
      // T-37: Scale fallback gas linearly (~120k base + 15k/epoch) instead of 200k * N (25.6M for 128 epochs).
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
      const summaryResults = await publicClient.multicall({
        contracts: epochIds.map((epochId) => ({
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI,
          functionName: "getClaimableSummary" as const,
          args: [address as `0x${string}`, [BigInt(epochId)]],
        })),
      });
      if (summaryResults.some((entry) => entry?.status === "success" && Array.isArray(entry.result))) {
        const claimed = new Set<string>();
        epochIds.forEach((epochId, index) => {
          const entry = summaryResults[index];
          if (entry?.status !== "success" || !Array.isArray(entry.result)) return;
          const [winWei, nearMissWei] = entry.result as [bigint, bigint];
          if (typeof winWei === "bigint" && typeof nearMissWei === "bigint" && winWei === 0n && nearMissWei === 0n) {
            claimed.add(epochId);
          }
        });
        return claimed;
      }
      const [rewardResults, nearMissResults] = await Promise.all([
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
        if (rewardResults[index]?.result === true && nearMissResults[index]?.result === true) {
          claimed.add(epochId);
        }
      });
      return claimed;
    },
    [address, publicClient],
  );

  const scan = useCallback(async () => {
    if (!publicClient || !address) return;
    const normalizedAddress = address.toLowerCase();
    if (scanRunningRef.current) return;
    scanRunningRef.current = true;
    scanAddressRef.current = normalizedAddress;
    abortRef.current = false;
    if (mountedRef.current) {
      setScanning(true);
      setWins(null);
      setProgress("Loading indexed wallet activity...");
    }

    try {
      const chainTimestamp = BigInt(Math.floor(Date.now() / 1000));
      const found: UnclaimedWin[] = [];
      let scanned = 0;
      let cursor: number | null = null;

      while (!abortRef.current) {
        if (scanAddressRef.current !== normalizedAddress) return;
        const query = new URLSearchParams({
          user: normalizedAddress,
          limit: String(CANDIDATE_PAGE_SIZE),
        });
        if (cursor !== null) query.set("cursor", String(cursor));
        const response = await fetchWithTimeout(`/api/claim-candidates?${query.toString()}`, { cache: "no-store" });
        const page = await readJsonResponse<ClaimCandidatePage>(response);
        if (!page) throw new Error(`Claim candidate lookup failed (HTTP ${response.status})`);
        if (!response.ok || page.error) {
          throw new Error(page.error || `Claim candidate lookup failed (HTTP ${response.status})`);
        }
        const epochIds = [...new Set(Array.isArray(page.epochs) ? page.epochs : [])]
          .filter((epoch) => Number.isSafeInteger(epoch) && epoch > 0)
          .map((epoch) => BigInt(epoch));
        if (epochIds.length === 0) {
          if (page.hasMore) throw new Error("Claim candidate pagination returned an empty page");
          break;
        }

        if (mountedRef.current) {
          setProgress(`Checking ${scanned + epochIds.length} indexed epochs... (${found.length} found)`);
        }

        const [epochResults, claimResults, nearMissResults] = await Promise.all([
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
          publicClient.multicall({
            contracts: epochIds.map((id) => ({
              address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "nearMissClaimed" as const, args: [id, address],
            })),
          }),
        ]);
        if (scanAddressRef.current !== normalizedAddress) return;

        if (
          epochResults.length !== epochIds.length ||
          claimResults.length !== epochIds.length ||
          nearMissResults.length !== epochIds.length ||
          epochResults.some((row) => row?.status !== "success") ||
          claimResults.some((row) => row?.status !== "success") ||
          nearMissResults.some((row) => row?.status !== "success")
        ) {
          throw new Error("Incomplete RPC multicall response during deep reward scan.");
        }

        const potentialWins: { id: bigint; winTile: bigint; rewardPool: bigint }[] = [];
        const nearMissEpochIds: bigint[] = [];
        epochIds.forEach((id, index) => {
          const epRes = epochResults[index]?.result as unknown as EpochTuple | undefined;
          const claimed = claimResults[index]?.result as unknown as boolean | undefined;
          const nearMissAlreadyClaimed = nearMissResults[index]?.result === true;
          if (epRes && epRes[7] === true) {
            if (claimed === false) {
              potentialWins.push({ id, rewardPool: epRes[1], winTile: BigInt(epRes[5]) });
            }
            if (!nearMissAlreadyClaimed) {
              nearMissEpochIds.push(id);
            }
          }
        });

        const pageStartIndex = found.length;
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
          if (scanAddressRef.current !== normalizedAddress) return;
          if (
            betResults.length !== potentialWins.length ||
            tilePoolResults.length !== potentialWins.length ||
            betResults.some((row) => row?.status !== "success") ||
            tilePoolResults.some((row) => row?.status !== "success")
          ) {
            throw new Error("Incomplete bet/pool RPC multicall response during deep reward scan.");
          }

          // V11 contract has no epochResolvedAt view function or claim expiry window; 0n is the open-window sentinel.
          const resolvedAtResults = potentialWins.map(() => ({ status: "success" as const, result: 0n }));
          found.push(...collectOpenRewardScanWins({
            potentialWins,
            betResults,
            tilePoolResults,
            resolvedAtResults,
            chainTimestamp,
          }));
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
          if (scanAddressRef.current !== normalizedAddress) return;
          if (
            claimableResults.length !== nearMissEpochIds.length ||
            claimableResults.some((row) => row?.status !== "success" || !Array.isArray(row.result))
          ) {
            throw new Error("Incomplete near-miss RPC multicall response during deep reward scan.");
          }
          const foundByEpoch = new Map<string, number>();
          for (let idx = pageStartIndex; idx < found.length; idx += 1) {
            foundByEpoch.set(found[idx].epoch, idx);
          }
          nearMissEpochIds.forEach((id, index) => {
            const row = claimableResults[index];
            if (row?.status !== "success" || !Array.isArray(row.result)) return;
            const [, nearMissWei] = row.result as [bigint, bigint];
            if (typeof nearMissWei !== "bigint" || nearMissWei <= 0n) return;
            const epochKey = id.toString();
            const existingIdx = foundByEpoch.get(epochKey);
            if (existingIdx !== undefined) {
              const nextWei = BigInt(found[existingIdx].amountWei) + nearMissWei;
              found[existingIdx] = { epoch: epochKey, amountWei: nextWei.toString() };
            } else {
              foundByEpoch.set(epochKey, found.length);
              found.push({ epoch: epochKey, amountWei: nearMissWei.toString() });
            }
          });
        }

        scanned += epochIds.length;
        if (!page.hasMore) break;
        cursor = validateNextClaimCandidateCursor(page.nextCursor, cursor);
      }

      if (scanAddressRef.current === normalizedAddress && mountedRef.current) {
        setWins(found);
      }
      if (scanAddressRef.current === normalizedAddress && mountedRef.current) {
        setProgress(abortRef.current ? "Cancelled" : `Done - ${found.length} unclaimed reward${found.length !== 1 ? "s" : ""} in indexed history`);
      }
    } catch (e) {
      if (scanAddressRef.current === normalizedAddress && mountedRef.current) {
        setProgress("Error during scan");
      }
      log.warn("DeepScan", "scan error", { message: e instanceof Error ? e.message : String(e) });
    } finally {
      if (scanAddressRef.current === normalizedAddress || !mountedRef.current) {
        if (mountedRef.current) {
          setScanning(false);
        }
        scanRunningRef.current = false;
        scanAddressRef.current = null;
      }
    }
  }, [publicClient, address]);

  useEffect(() => {
    abortRef.current = true;
    scanRunningRef.current = false;
    scanAddressRef.current = address ? address.toLowerCase() : null;
    if (mountedRef.current) {
      setWins(null);
      setScanning(false);
      setProgress("");
    }
  }, [address]);

  const stop = useCallback(() => { abortRef.current = true; }, []);

  const sendTransactionSilent = useMemo(() => {
    if (rawSendTransactionSilent) return rawSendTransactionSilent;
    if (!writeContractAsync) return undefined;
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
      return writeContractAsync({
        address: tx.to,
        abi: GAME_ABI,
        functionName: "claimAll",
        args: decoded.args,
        chainId: APP_CHAIN_ID,
        ...(tx.gas !== undefined ? { gas: tx.gas } : {}),
      });
    };
  }, [rawSendTransactionSilent, writeContractAsync]);

  const claimOne = useCallback(async (epochId: string): Promise<void> => {
    if (claimInFlightRef.current) return;
    if (!sendTransactionSilent || !address) {
      onNotify?.("Wallet is not ready to claim yet. Please try again in a moment.", "warning");
      return;
    }
    claimInFlightRef.current = true;
    const claimActor = address.toLowerCase();
    if (mountedRef.current) {
      setClaiming(true);
    }
    try {
      let submittedHash: `0x${string}` | undefined;
      let data: `0x${string}`;
      let claimLease: { release: () => void } | null = null;
      try {
        claimLease = await acquireEoaNonceLockLease({ chainId: APP_CHAIN_ID, actor: claimActor });
        const prepared = await prepareClaimTx(epochId);
        data = prepared.data;
        const gas = prepared.gas;
        if (activeClaimAddressRef.current !== claimActor) return;
        const hash = await sendTransactionSilent({ to: CONTRACT_ADDRESS, data, gas });
        submittedHash = hash;
      } finally {
        claimLease?.release();
      }
      const hash = submittedHash!;
      invalidateVerifiedRewardScanEpochs(claimActor);
      let receiptState: ReceiptState;
      try {
        receiptState = await waitReceipt(hash, {
          actor: claimActor,
          chainId: APP_CHAIN_ID,
          contract: CONTRACT_ADDRESS,
          calldata: data,
        });
      } catch (err) {
        if (isDefinitiveClaimRevertError(err)) throw err;
        throw markPostSendClaimVerificationError(err, hash);
      }
      if (activeClaimAddressRef.current !== claimActor) return;
      if (receiptState === "pending") {
        onNotify?.(
          formatClaimTxMessage("Claim transaction submitted and is still pending. Rewards will refresh after confirmation.", hash),
          "info",
        );
        return;
      }
      if (mountedRef.current) {
        setWins((prev) => activeClaimAddressRef.current === claimActor && prev
          ? prev.filter((w) => w.epoch !== epochId)
          : prev);
      }
      invalidateVerifiedRewardScanEpochs(claimActor, new Set([epochId]));
      onRewardClaimed?.();
      onNotify?.(formatClaimTxMessage("Reward claimed successfully.", hash), "success");
    } catch (err) {
      if (activeClaimAddressRef.current !== claimActor) return;
      const postSendHash = getPostSendClaimVerificationHash(err);
      if (postSendHash) {
        onNotify?.(
          formatClaimTxMessage("Claim transaction submitted and is still pending. Rewards will refresh after confirmation.", postSendHash),
          "info",
        );
      } else if (isAmbiguousPendingTxError(err)) {
        onNotify?.("Reward claim may already be pending. Check wallet activity before retrying.", "warning");
      } else if (!isUserRejection(err)) {
        onNotify?.(formatRewardClaimError(err), "danger");
      } else {
        onNotify?.("Reward claim rejected in wallet.", "info");
      }
    } finally {
      claimInFlightRef.current = false;
      if (mountedRef.current) {
        setClaiming(false);
      }
    }
  }, [address, onNotify, onRewardClaimed, prepareClaimTx, sendTransactionSilent, waitReceipt]);

  const claimAllDeep = useCallback(async (): Promise<void> => {
    if (!wins || wins.length === 0 || claimInFlightRef.current) return;
    if (!sendTransactionSilent || !address) {
      onNotify?.("Wallet is not ready to claim yet. Please try again in a moment.", "warning");
      return;
    }
    claimInFlightRef.current = true;
    const claimActor = address.toLowerCase();
    if (mountedRef.current) {
      setClaiming(true);
    }
    try {
      const all = [...wins];
      const claimedEpochs = new Set<string>();
      let skippedEpochs = 0;
      let claimTxCount = 0;
      let claimActorChanged = false;
      let claimRejected = false;
      let lastRewardClaimTxHash: `0x${string}` | null = null;

      const submitSingleClaim = async (epochId: string) => {
        let singleLease: { release: () => void } | null = null;
        let submittedSingleHash: `0x${string}` | undefined;
        let data: `0x${string}`;
        try {
          singleLease = await acquireEoaNonceLockLease({ chainId: APP_CHAIN_ID, actor: claimActor });
          if (activeClaimAddressRef.current !== claimActor) {
            claimActorChanged = true;
            return null;
          }
          const prepared = await prepareClaimTx(epochId);
          data = prepared.data;
          const gas = prepared.gas;
          if (activeClaimAddressRef.current !== claimActor) {
            claimActorChanged = true;
            return null;
          }
          const hash = await sendTransactionSilent({ to: CONTRACT_ADDRESS, data, gas });
          submittedSingleHash = hash;
        } finally {
          singleLease?.release();
          singleLease = null;
        }
        const hash = submittedSingleHash!;
        lastRewardClaimTxHash = hash;
        claimTxCount += 1;
        invalidateVerifiedRewardScanEpochs(claimActor);
        let receiptState: ReceiptState;
        try {
          receiptState = await waitReceipt(hash, {
            actor: claimActor,
            chainId: APP_CHAIN_ID,
            contract: CONTRACT_ADDRESS,
            calldata: data,
          });
        } catch (err) {
          if (isDefinitiveClaimRevertError(err)) throw err;
          throw markPostSendClaimVerificationError(err, hash);
        }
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
        let submittedBatchHash: `0x${string}` | undefined;
        let data: `0x${string}`;
        try {
          batchLease = await acquireEoaNonceLockLease({ chainId: APP_CHAIN_ID, actor: claimActor });
          if (activeClaimAddressRef.current !== claimActor) {
            claimActorChanged = true;
            return null;
          }
          const prepared = await prepareBatchClaimTx(epochIds);
          data = prepared.data;
          const gas = prepared.gas;
          if (activeClaimAddressRef.current !== claimActor) {
            claimActorChanged = true;
            return null;
          }
          const hash = await sendTransactionSilent({ to: CONTRACT_ADDRESS, data, gas });
          submittedBatchHash = hash;
        } finally {
          batchLease?.release();
          batchLease = null;
        }
        const hash = submittedBatchHash!;
        lastRewardClaimTxHash = hash;
        claimTxCount += 1;
        invalidateVerifiedRewardScanEpochs(claimActor);
        let receiptState: ReceiptState;
        try {
          receiptState = await waitReceipt(hash, {
            actor: claimActor,
            chainId: APP_CHAIN_ID,
            contract: CONTRACT_ADDRESS,
            calldata: data,
          });
        } catch (err) {
          if (isDefinitiveClaimRevertError(err)) throw err;
          throw markPostSendClaimVerificationError(err, hash);
        }
        if (activeClaimAddressRef.current !== claimActor) {
          claimActorChanged = true;
          return null;
        }
        if (receiptState === "pending") return receiptState;
        let confirmedClaimed: Set<string>;
        try {
          confirmedClaimed = await confirmClaimedEpochs(epochIds);
        } catch (confirmErr) {
          log.warn("DeepScan", "post-receipt batch claim confirmation failed; refreshing without bisecting", confirmErr);
          return "pending";
        }
        confirmedClaimed.forEach((epochId) => claimedEpochs.add(epochId));
        if (confirmedClaimed.size === 0) {
          log.warn("DeepScan", "batch claim receipt confirmed before read RPC reflected claimed state", { hash });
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
          // T-37: Re-check remaining V11 claimables before submitting additional batches.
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
          if (isAmbiguousPendingTxError(err)) {
            pendingClaimTx = true;
            break;
          }
          const postSendHash = getPostSendClaimVerificationHash(err);
          if (postSendHash) {
            lastRewardClaimTxHash = postSendHash;
            pendingClaimTx = true;
            break;
          }
          if (isUserRejection(err)) {
            claimRejected = true;
            break;
          }
          const lowerMsg = (err instanceof Error ? err.message : String(err)).toLowerCase();
          if (claimedEpochs.size > 0 && lowerMsg.includes("nothingtoclaim")) {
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
        invalidateVerifiedRewardScanEpochs(claimActor, claimedEpochs);
        if (mountedRef.current) {
          setWins((prev) => activeClaimAddressRef.current === claimActor && prev
            ? prev.filter((w) => !claimedEpochs.has(w.epoch))
            : prev);
        }
        onRewardClaimed?.();
        onNotify?.(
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
      const skippedNotice = buildDeepClaimSkippedNotice(skippedEpochs, claimedEpochs.size);
      if (skippedNotice) {
        onNotify?.(skippedNotice, "info");
      }
      if (pendingClaimTx) {
        onNotify?.(
          lastRewardClaimTxHash
            ? formatClaimTxMessage("Claim transaction submitted and is still pending. Rewards will refresh after confirmation.", lastRewardClaimTxHash)
            : "Claim transaction submitted and is still pending. Rewards will refresh after confirmation.",
          "info",
        );
      }
      if (claimRejected && claimedEpochs.size === 0 && !pendingClaimTx) {
        onNotify?.("Reward claim rejected in wallet.", "info");
      }
    } finally {
      claimInFlightRef.current = false;
      if (mountedRef.current) {
        setClaiming(false);
      }
    }
  }, [
    address,
    confirmClaimedEpochs,
    onNotify,
    onRewardClaimed,
    prepareBatchClaimTx,
    prepareClaimTx,
    publicClient,
    wins,
    sendTransactionSilent,
    waitReceipt,
  ]);

  return useMemo(
    () => ({ wins, scanning, claiming, progress, scan, stop, claimOne, claimAllDeep }),
    [wins, scanning, claiming, progress, scan, stop, claimOne, claimAllDeep],
  );
}

import { encodeFunctionData } from "viem";
import type { PublicClient } from "viem";
import { APP_CHAIN_ID, CONTRACT_ADDRESS, GAME_ABI } from "../constants";
import { withEoaNonceLock } from "../eoaNonceLock";
import {
  assertNormalFeeBudget,
  hasCompleteFeeOverrides,
  mergeFeeOverrides,
} from "../lineaFees";
import { log } from "../logger";
import {
  hasTrackedMiningNonce,
  PendingMiningTxSafetyError,
  readAgreedPendingMiningApprovalNonce,
  type PendingMiningTxClients,
} from "../miningTxPath";
import { delay } from "../utils";
import {
  resolveActiveBlockhashWindow,
  type BlockhashWindowProbeClient,
} from "../eip2935BlockhashWindow";
import {
  flattenErrorMessage,
  isAmbiguousPendingTxError,
  withMiningRpcTimeout,
} from "../../hooks/useMining.shared";
import type { ReceiptState } from "../../hooks/useMining.stateTypes";
import type { GasOverrides, SilentSendFn } from "../../hooks/useMining.types";

export const WAKEUP_GAS_LIMIT = 140_000n;

const REVEAL_DELAY_BLOCKS = 1n;
const RPC_READ_TIMEOUT_MS = 8_000;
const RESOLVED_SYNC_POLL_MS = 800;
const RESOLVED_SYNC_TIMEOUT_MS = 4_000;
const END_BLOCK_SYNC_POLL_MS = 800;
const END_BLOCK_SYNC_TIMEOUT_MS = 4_000;
const ENTROPY_BOUNDARY_POLL_MS = 1_000;
const ENTROPY_BOUNDARY_TIMEOUT_MS = 12_000;
const POST_WAKEUP_POLL_MS = 1_000;
const POST_WAKEUP_TIMEOUT_MS = 16_000;

// 4-byte custom error selectors for ResolveAlreadyCommitted(), RevealWindowStillActive(), UnexpectedEpoch().
const BENIGN_RACE_ERROR_SELECTORS = ["0x5208e44f", "0x3cc84cd1", "0x8a5e50fc"] as const;

export type DormantEpochWakeupClient = Pick<PublicClient, "readContract" | "getBlockNumber"> &
  Partial<BlockhashWindowProbeClient>;

export interface EnsureExpiredEpochReadyForBetOptions {
  mode: "silent" | "wallet";
  expectedEpoch?: bigint;
  prefetchedCurrentEpoch?: bigint;
  client: DormantEpochWakeupClient | undefined;
  agreementClients: PendingMiningTxClients | null;
  getActorAddress: () => string | null;
  gasOverrides?: GasOverrides;
  getBumpedFees: (bumpBps?: bigint) => Promise<GasOverrides | undefined>;
  assertNativeGasBalance: (gas: bigint, gasOverrides?: GasOverrides) => Promise<void>;
  waitReceipt: (hash: `0x${string}`, client?: PublicClient) => Promise<ReceiptState>;
  silentSend?: SilentSendFn;
  writeContractAsync?: (args: unknown) => Promise<`0x${string}`>;
  onStageChange?: (stage: "settling", txHash: `0x${string}` | null) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  runWithNonceLock?: <T>(actor: string, operation: () => Promise<T>) => Promise<T>;
}

interface ParsedEpochWakeupState {
  totalPool: bigint;
  revealBlock: bigint;
  resolveCommitted: boolean;
  resolved: boolean;
}

export function parseEpochWakeupState(epochData: unknown): ParsedEpochWakeupState {
  const tuple = Array.isArray(epochData) ? epochData : [];
  return {
    totalPool: typeof tuple[0] === "bigint" ? tuple[0] : 0n,
    revealBlock: BigInt((tuple[4] as bigint | number | undefined) ?? 0),
    resolveCommitted: Boolean(tuple[6]),
    resolved: Boolean(tuple[7]),
  };
}

export function isBenignWakeupRaceRevert(error: unknown): boolean {
  if (isAmbiguousPendingTxError(error)) return false;
  const msg = flattenErrorMessage(error);
  if (
    msg.includes("resolvealreadycommitted") ||
    msg.includes("revealwindowstillactive") ||
    msg.includes("unexpectedepoch")
  ) {
    return true;
  }
  return BENIGN_RACE_ERROR_SELECTORS.some((selector) => msg.includes(selector));
}

function createWakeupPendingError(): Error {
  const err = new Error(
    "Dormant round wakeup transaction is still pending confirmation (receipt timeout).",
  );
  err.name = "TransactionReceiptTimeoutError";
  return err;
}

function defaultRunWithNonceLock<T>(actor: string, operation: () => Promise<T>): Promise<T> {
  return withEoaNonceLock(
    { chainId: APP_CHAIN_ID, actor },
    { ifAvailable: true },
    operation,
  );
}

export async function ensureExpiredEpochReadyForBet({
  mode,
  expectedEpoch,
  prefetchedCurrentEpoch,
  client,
  agreementClients,
  getActorAddress,
  gasOverrides,
  getBumpedFees,
  assertNativeGasBalance,
  waitReceipt,
  silentSend,
  writeContractAsync,
  onStageChange,
  sleep = delay,
  now = Date.now,
  runWithNonceLock = defaultRunWithNonceLock,
}: EnsureExpiredEpochReadyForBetOptions): Promise<bigint | undefined> {
  if (typeof expectedEpoch !== "bigint" || expectedEpoch <= 1n) return undefined;
  if (
    !client ||
    typeof client.readContract !== "function" ||
    typeof client.getBlockNumber !== "function"
  ) {
    return undefined;
  }

  const readCurrentEpoch = () =>
    withMiningRpcTimeout(
      client.readContract({
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI,
        functionName: "currentEpoch",
      }),
      "wakeup.currentEpoch",
      RPC_READ_TIMEOUT_MS,
    );

  const readEpochEndBlock = () =>
    withMiningRpcTimeout(
      client.readContract({
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI,
        functionName: "epochEndBlock",
      }),
      "wakeup.epochEndBlock",
      RPC_READ_TIMEOUT_MS,
    ) as Promise<bigint | number>;

  const readEpochTuple = (epoch: bigint) =>
    withMiningRpcTimeout(
      client.readContract({
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI,
        functionName: "epochs",
        args: [epoch],
      }),
      "wakeup.epochs",
      RPC_READ_TIMEOUT_MS,
    ) as Promise<readonly unknown[]>;

  const readHeadBlock = () =>
    withMiningRpcTimeout(
      client.getBlockNumber(),
      "wakeup.blockNumber",
      RPC_READ_TIMEOUT_MS,
    );

  const pollCurrentEpochUntilExpected = async (pollMs: number, timeoutMs: number) => {
    const deadline = now() + timeoutMs;
    while (now() < deadline) {
      await sleep(pollMs);
      const latest = await readCurrentEpoch();
      if (typeof latest === "bigint" && latest >= expectedEpoch) return;
    }
  };

  const readIsSoloStandingPaused = () =>
    withMiningRpcTimeout(
      client.readContract({
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI,
        functionName: "isSoloStandingPaused",
      }),
      "wakeup.isSoloStandingPaused",
      RPC_READ_TIMEOUT_MS,
    ).catch(() => false) as Promise<boolean>;

  const observedCurrentRaw = prefetchedCurrentEpoch ?? (await readCurrentEpoch());
  if (typeof observedCurrentRaw !== "bigint" || observedCurrentRaw < 1n) return undefined;
  if (observedCurrentRaw === expectedEpoch) return observedCurrentRaw;
  if (observedCurrentRaw + 1n !== expectedEpoch) return observedCurrentRaw;

  const observedCurrent = observedCurrentRaw;
  const [endBlockRaw, epochDataRaw, initialHeadRaw, soloStandingPaused] = await Promise.all([
    readEpochEndBlock(),
    readEpochTuple(observedCurrent),
    readHeadBlock(),
    readIsSoloStandingPaused(),
  ]);

  // T-33: Solo standing-order epoch cannot be resolved until another player bets in currentEpoch.
  if (Boolean(soloStandingPaused)) return observedCurrent;

  let epochEndBlock = BigInt(endBlockRaw);
  let { totalPool, revealBlock, resolveCommitted, resolved } = parseEpochWakeupState(epochDataRaw);
  let headBlock = BigInt(initialHeadRaw);

  if (resolved) {
    await pollCurrentEpochUntilExpected(RESOLVED_SYNC_POLL_MS, RESOLVED_SYNC_TIMEOUT_MS);
    return;
  }

  if (headBlock < epochEndBlock) {
    if (headBlock + 1n === epochEndBlock) {
      const endBlockDeadline = now() + END_BLOCK_SYNC_TIMEOUT_MS;
      while (headBlock < epochEndBlock && now() < endBlockDeadline) {
        await sleep(END_BLOCK_SYNC_POLL_MS);
        const [latestEpoch, latestEndRaw, latestEpochData, latestHeadRaw] = await Promise.all([
          readCurrentEpoch(),
          readEpochEndBlock(),
          readEpochTuple(observedCurrent),
          readHeadBlock(),
        ]);
        if (typeof latestEpoch === "bigint" && latestEpoch >= expectedEpoch) return;
        epochEndBlock = BigInt(latestEndRaw);
        const parsed = parseEpochWakeupState(latestEpochData);
        totalPool = parsed.totalPool;
        revealBlock = parsed.revealBlock;
        resolveCommitted = parsed.resolveCommitted;
        resolved = parsed.resolved;
        headBlock = BigInt(latestHeadRaw);
        if (resolved) {
          await pollCurrentEpochUntilExpected(RESOLVED_SYNC_POLL_MS, RESOLVED_SYNC_TIMEOUT_MS);
          return;
        }
      }
    }
    if (headBlock < epochEndBlock) return;
  }

  // Empty AFK epochs advance atomically in 1 transaction inside placeBatchBetsBitmapForEpoch.
  if (totalPool === 0n) return;

  let targetBlock = resolveCommitted ? revealBlock : epochEndBlock + REVEAL_DELAY_BLOCKS;

  // Boundary wait: round just hit expiry or entropy block (headBlock <= targetBlock); wait ~2-4s for headBlock > targetBlock.
  if (headBlock <= targetBlock) {
    const boundaryDeadline = now() + ENTROPY_BOUNDARY_TIMEOUT_MS;
    while (headBlock <= targetBlock && now() < boundaryDeadline) {
      await sleep(ENTROPY_BOUNDARY_POLL_MS);
      const [latestEpoch, latestEpochData, latestHeadRaw] = await Promise.all([
        readCurrentEpoch(),
        readEpochTuple(observedCurrent),
        readHeadBlock(),
      ]);
      if (typeof latestEpoch === "bigint" && latestEpoch >= expectedEpoch) return;
      const parsed = parseEpochWakeupState(latestEpochData);
      totalPool = parsed.totalPool;
      revealBlock = parsed.revealBlock;
      resolveCommitted = parsed.resolveCommitted;
      resolved = parsed.resolved;
      headBlock = BigInt(latestHeadRaw);
      if (resolved) {
        await pollCurrentEpochUntilExpected(RESOLVED_SYNC_POLL_MS, RESOLVED_SYNC_TIMEOUT_MS);
        return;
      }
      if (totalPool === 0n) return observedCurrent;
      targetBlock = resolveCommitted ? revealBlock : epochEndBlock + REVEAL_DELAY_BLOCKS;
    }
    if (headBlock <= targetBlock) return observedCurrent;
  }

  // Normal 1-tx atomic settlement window: (targetBlock, targetBlock + activeBlockhashWindow].
  const activeBlockhashWindow = await resolveActiveBlockhashWindow(
    client as unknown as BlockhashWindowProbeClient,
    { chainId: APP_CHAIN_ID, targetBlock },
  );
  if (headBlock <= targetBlock + activeBlockhashWindow) {
    return observedCurrent;
  }

  // Dormant >255-block funded epoch: wake on-chain via permissionless commitResolve / recommitResolve.
  const wakeupFunction = resolveCommitted ? "recommitResolve" : "commitResolve";
  const actor = getActorAddress();
  if (!actor) {
    throw new Error("Wallet actor is unavailable before dormant round wakeup.");
  }
  if (!agreementClients) {
    throw new Error("Two independent public clients are required before dormant round wakeup.");
  }
  if (mode === "silent" && !silentSend) {
    throw new Error("Privy wallet not ready");
  }
  if (mode === "wallet" && !writeContractAsync) {
    throw new Error("Wallet write client not ready");
  }

  await runWithNonceLock(actor, async () => {
    const wakeupNonce = await readAgreedPendingMiningApprovalNonce(
      agreementClients,
      actor as `0x${string}`,
    );
    if (!Number.isSafeInteger(wakeupNonce) || wakeupNonce < 0) {
      throw new PendingMiningTxSafetyError("Dormant round wakeup nonce is invalid.");
    }
    if (hasTrackedMiningNonce(APP_CHAIN_ID, actor, wakeupNonce)) {
      throw new PendingMiningTxSafetyError(
        "Pending mining transaction nonce is already reserved; wait for confirmation before waking round.",
      );
    }

    const wakeupFees = hasCompleteFeeOverrides(gasOverrides)
      ? gasOverrides
      : mergeFeeOverrides(await getBumpedFees(), gasOverrides);
    assertNormalFeeBudget(wakeupFees, WAKEUP_GAS_LIMIT, APP_CHAIN_ID);
    await assertNativeGasBalance(WAKEUP_GAS_LIMIT, wakeupFees);

    onStageChange?.("settling", null);

    let wakeupHash: `0x${string}` | null = null;
    try {
      if (mode === "silent") {
        const data = encodeFunctionData({
          abi: GAME_ABI,
          functionName: wakeupFunction,
          args: [observedCurrent],
        });
        wakeupHash = await silentSend!(
          {
            to: CONTRACT_ADDRESS,
            data,
            gas: WAKEUP_GAS_LIMIT,
            nonce: wakeupNonce,
          },
          wakeupFees,
        );
      } else {
        wakeupHash = await writeContractAsync!({
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI,
          functionName: wakeupFunction,
          args: [observedCurrent],
          chainId: APP_CHAIN_ID,
          gas: WAKEUP_GAS_LIMIT,
          nonce: wakeupNonce,
          ...(wakeupFees ?? {}),
        });
      }
    } catch (error) {
      if (isAmbiguousPendingTxError(error)) {
        throw error;
      }
      if (isBenignWakeupRaceRevert(error)) {
        log.info("Mine", "dormant round wakeup raced with another caller; proceeding to poll", {
          epoch: observedCurrent.toString(),
          wakeupFunction,
        });
        wakeupHash = null;
      } else {
        throw error;
      }
    }

    if (wakeupHash) {
      log.info("Mine", "dormant round wakeup submitted", {
        epoch: observedCurrent.toString(),
        wakeupFunction,
        hash: wakeupHash,
        nonce: wakeupNonce,
      });
      try {
        const wakeupState = await waitReceipt(wakeupHash, client as PublicClient);
        if (wakeupState !== "confirmed") {
          throw createWakeupPendingError();
        }
      } catch (receiptError) {
        if (isAmbiguousPendingTxError(receiptError)) {
          throw receiptError;
        }
        const [raceEpoch, raceData] = await Promise.all([
          readCurrentEpoch().catch(() => null),
          readEpochTuple(observedCurrent).catch(() => null),
        ]);
        const raceParsed = parseEpochWakeupState(raceData);
        const racedSuccessfully =
          (typeof raceEpoch === "bigint" && raceEpoch >= expectedEpoch) ||
          raceParsed.resolved ||
          (wakeupFunction === "commitResolve" && raceParsed.resolveCommitted) ||
          (wakeupFunction === "recommitResolve" && raceParsed.resolveCommitted && raceParsed.revealBlock > revealBlock);
        if (!racedSuccessfully) {
          throw receiptError;
        }
      }
    }
  });

  // Check immediately after receipt finality (2 blocks on Linea usually already puts headBlock > revealBlock),
  // then poll every 1_000ms up to 16_000ms until the committed reveal window is active or expectedEpoch opens.
  const isWakeupWindowReady = async (): Promise<boolean> => {
    const [latestEpoch, latestEpochData, latestHeadRaw] = await Promise.all([
      readCurrentEpoch(),
      readEpochTuple(observedCurrent),
      readHeadBlock(),
    ]);
    if (typeof latestEpoch === "bigint" && latestEpoch >= expectedEpoch) return true;
    const latestParsed = parseEpochWakeupState(latestEpochData);
    if (latestParsed.resolved) {
      await pollCurrentEpochUntilExpected(RESOLVED_SYNC_POLL_MS, RESOLVED_SYNC_TIMEOUT_MS);
      return true;
    }
    const latestHead = BigInt(latestHeadRaw);
    if (!latestParsed.resolveCommitted || latestHead <= latestParsed.revealBlock) {
      return false;
    }
    const wakeupWindow = await resolveActiveBlockhashWindow(
      client as unknown as BlockhashWindowProbeClient,
      { chainId: APP_CHAIN_ID, targetBlock: latestParsed.revealBlock },
    );
    return latestHead <= latestParsed.revealBlock + wakeupWindow;
  };

  if (await isWakeupWindowReady()) return;

  const wakeupDeadline = now() + POST_WAKEUP_TIMEOUT_MS;
  while (now() < wakeupDeadline) {
    await sleep(POST_WAKEUP_POLL_MS);
    if (await isWakeupWindowReady()) return;
  }
}

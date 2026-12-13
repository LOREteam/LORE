"use client";

import type { PublicClient } from "viem";
import { CONTRACT_ADDRESS, GAME_ABI } from "../lib/constants";
import { log } from "../lib/logger";
import { delay } from "../lib/utils";
import { withMiningRpcTimeout } from "./useMining.shared";

const WAIT_FOR_EPOCH_MAX_MS = 75_000;
const EXTERNAL_RESOLVE_GRACE_MAX_MS = 8_000;
const EXTERNAL_RESOLVE_POLL_MS = 500;

interface AwaitEpochReadyParams {
  isActive: () => boolean;
  lastPlacedEpoch: bigint;
  onProgress: (message: string) => void;
  readClient: () => PublicClient | undefined;
  renewLock: () => void;
  roundIndex: number;
  rounds: number;
  secureRandom: (max: number) => number;
}

export async function awaitEpochReadyToBet({
  isActive,
  lastPlacedEpoch,
  onProgress,
  readClient,
  renewLock,
  roundIndex,
  rounds,
  secureRandom,
}: AwaitEpochReadyParams) {
  const buildEpochWaitTimeoutError = (message: string) => {
    const error = new Error(message);
    error.name = "EpochWaitTimeoutError";
    return error;
  };

  onProgress(`${roundIndex + 1} / ${rounds} - waiting for epoch to end...`);

  const waitPhaseStart = Date.now();
  let lastBlockSample: { block: bigint; atMs: number } | null = null;
  let avgBlockTimeSec = 2.0;
  while (isActive()) {
    if (Date.now() - waitPhaseStart > WAIT_FOR_EPOCH_MAX_MS) {
      log.warn("AutoMine", "wait for epoch timeout - retrying round instead of forcing bet", {
        lastPlacedEpoch: lastPlacedEpoch.toString(),
      });
      throw buildEpochWaitTimeoutError(
        `epoch ${lastPlacedEpoch.toString()} did not reach end-of-round readiness within ${WAIT_FOR_EPOCH_MAX_MS}ms`,
      );
    }

    try {
      const client = readClient();
      if (!client) {
        await delay(500);
        continue;
      }

      let endTime: bigint;
      let endBlockRaw: bigint | number;
      let liveEpoch: bigint;
      let headBlock: bigint;
      if (typeof client.multicall === "function") {
        const [mcResults, head] = await Promise.all([
          withMiningRpcTimeout(
            client.multicall({
              contracts: [
                { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "epochEndTime" },
                { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "epochEndBlock" },
                { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "currentEpoch" },
              ],
              allowFailure: false,
            }),
            "epochTiming.multicall",
          ),
          withMiningRpcTimeout(client.getBlockNumber(), "epochTiming.blockNumber"),
        ]);
        endTime = mcResults[0] as bigint;
        endBlockRaw = mcResults[1] as bigint | number;
        liveEpoch = mcResults[2] as bigint;
        headBlock = head;
      } else {
        [endTime, endBlockRaw, headBlock, liveEpoch] = await Promise.all([
          withMiningRpcTimeout(
            client.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "epochEndTime",
            }),
            "epochTiming.epochEndTime",
          ) as Promise<bigint>,
          withMiningRpcTimeout(
            client.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "epochEndBlock",
            }),
            "epochTiming.epochEndBlock",
          ) as Promise<bigint | number>,
          withMiningRpcTimeout(client.getBlockNumber(), "epochTiming.blockNumber"),
          withMiningRpcTimeout(
            client.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "currentEpoch",
            }),
            "epochTiming.currentEpoch.wait",
          ) as Promise<bigint>,
        ]);
      }

      // Dynamic rolling avgBlockTimeSec from observed block advances (T-54).
      const nowMs = Date.now();
      if (lastBlockSample !== null && headBlock > lastBlockSample.block) {
        const deltaBlocks = Number(headBlock - lastBlockSample.block);
        const deltaSec = (nowMs - lastBlockSample.atMs) / 1000;
        if (deltaBlocks > 0 && deltaSec > 0 && deltaSec < 120) {
          const sampleSec = Math.min(10, Math.max(0.2, deltaSec / deltaBlocks));
          avgBlockTimeSec = avgBlockTimeSec * 0.75 + sampleSec * 0.25;
        }
        lastBlockSample = { block: headBlock, atMs: nowMs };
      } else if (lastBlockSample === null) {
        lastBlockSample = { block: headBlock, atMs: nowMs };
      }

      // Someone else already settled our last epoch; epochEndBlock now belongs to the next round.
      if (liveEpoch > lastPlacedEpoch) break;
      const nowSec = BigInt(Math.floor(nowMs / 1000));
      // V11.2 block-anchored settlement: the entropy block is epochEndBlock + 1, so the next bet can
      // settle the previous round in 1 tx only once the head block is strictly past it.
      const readyBlock = BigInt(endBlockRaw) + 1n;
      if (headBlock > readyBlock) break;

      const blocksLeft = Number(readyBlock + 1n - headBlock);
      const secLeftByBlocks = blocksLeft * avgBlockTimeSec;
      const secLeftByTime = nowSec >= endTime ? 0 : Number(endTime - nowSec);
      const secLeft = Math.max(secLeftByBlocks, secLeftByTime);
      // Fixed inverted Math.min (T-35): sleep proportionally when far from boundary, tighten only at boundary.
      const waitMs = secLeft > 15
        ? Math.min(8_000, Math.max(3_000, Math.floor((secLeft - 6) * 500)))
        : secLeft > 4
          ? Math.min(2_500, Math.max(1_200, Math.floor(secLeft * 400)))
          : Math.max(400, Math.min(1_200, Math.floor(secLeft * 500)));
      renewLock();
      await delay(waitMs);
    } catch (error) {
      log.warn("AutoMine", "getEpochEndTime failed in wait loop, retrying", error);
      await delay(1000);
    }
  }

  if (!isActive()) return { stopped: true } as const;

  try {
    const client = readClient();
    if (client) {
      let latestEpoch = (await withMiningRpcTimeout(
        client.readContract({
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI,
          functionName: "currentEpoch",
        }),
        "epochTiming.currentEpoch.initial",
      )) as bigint;

      if (latestEpoch <= lastPlacedEpoch) {
        const graceStart = Date.now();
        const initialJitterMs = 400 + secureRandom(1000);
        onProgress(`${roundIndex + 1} / ${rounds} - waiting first resolver...`);
        await delay(initialJitterMs);

        while (isActive() && Date.now() - graceStart < EXTERNAL_RESOLVE_GRACE_MAX_MS) {
          latestEpoch = (await withMiningRpcTimeout(
            client.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "currentEpoch",
            }),
            "epochTiming.currentEpoch.grace",
          )) as bigint;
          if (latestEpoch > lastPlacedEpoch) {
            log.info("AutoMine", "epoch advanced by other player - placing without resolve race", {
              previousEpoch: lastPlacedEpoch.toString(),
              latestEpoch: latestEpoch.toString(),
            });
            break;
          }
          await delay(EXTERNAL_RESOLVE_POLL_MS);
        }

        if (latestEpoch <= lastPlacedEpoch) {
          onProgress(`${roundIndex + 1} / ${rounds} - placing next bet to auto-resolve...`);
          log.info("AutoMine", "epoch still pending after resolver grace - next bet will auto-resolve", {
            previousEpoch: lastPlacedEpoch.toString(),
            latestEpoch: latestEpoch.toString(),
          });
        }
      }
    }
  } catch (error) {
    log.warn("AutoMine", "external resolver grace check failed", error);
    throw error;
  }

  return { stopped: !isActive() } as const;
}

"use client";

import type { PublicClient } from "viem";
import { CONTRACT_ADDRESS, GAME_ABI, GRID_SIZE, LINEA_TOKEN_ADDRESS, TOKEN_ABI } from "../lib/constants";
import { formatLineaAmountFixed } from "../lib/tokenAmountMath";
import { delay } from "../lib/utils";
import { normalizeTiles, withMiningRpcTimeout } from "./useMining.shared";

const LATE_EPOCH_GUARD_WAIT_MS = 2_200;

async function readPlanningEpochState(client: PublicClient, epoch: bigint) {
  let endBlockRaw: bigint | number | undefined;
  let epochData: readonly unknown[] | undefined;
  let soloPaused = false;
  let headBlock: bigint;
  if (typeof client.multicall === "function") {
    const [mcResults, blockNum] = await Promise.all([
      withMiningRpcTimeout(
        client.multicall({
          allowFailure: true,
          contracts: [
            { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "epochEndBlock" },
            { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "epochs", args: [epoch] },
            { address: CONTRACT_ADDRESS, abi: GAME_ABI, functionName: "isSoloStandingPaused" },
          ],
        }),
        "plan.epochStateMulticall",
        8_000,
      ),
      withMiningRpcTimeout(client.getBlockNumber(), "plan.blockNumber", 8_000),
    ]);
    endBlockRaw = mcResults[0]?.status === "success" ? (mcResults[0].result as bigint | number) : undefined;
    epochData = mcResults[1]?.status === "success" ? (mcResults[1].result as readonly unknown[]) : undefined;
    soloPaused = mcResults[2]?.status === "success" ? Boolean(mcResults[2].result) : false;
    headBlock = blockNum;
  } else {
    const [endBlockRes, epochDataRes, soloRes, blockNum] = await Promise.all([
      withMiningRpcTimeout(client.readContract({
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI,
        functionName: "epochEndBlock",
      }), "plan.epochEndBlock", 8_000) as Promise<bigint | number>,
      withMiningRpcTimeout(client.readContract({
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI,
        functionName: "epochs",
        args: [epoch],
      }), "plan.epochState", 8_000) as Promise<readonly unknown[]>,
      withMiningRpcTimeout(client.readContract({
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI,
        functionName: "isSoloStandingPaused",
      }), "plan.isSoloStandingPaused", 8_000)
        .then((v) => Boolean(v))
        .catch(() => false),
      withMiningRpcTimeout(client.getBlockNumber(), "plan.blockNumber", 8_000),
    ]);
    endBlockRaw = endBlockRes;
    epochData = epochDataRes;
    soloPaused = soloRes;
    headBlock = blockNum;
  }
  const resolved = Array.isArray(epochData) && epochData.length >= 8
    ? Boolean(epochData[7])
    : Boolean(epochData?.[3]);
  const epochEndBlock = endBlockRaw !== undefined ? BigInt(endBlockRaw) : undefined;
  return { epochEndBlock, resolved, soloPaused, headBlock };
}

export type AutoMineRoundPlan =
  | {
      kind: "skip-existing";
      liveEpoch?: bigint;
      placedEpoch?: bigint;
      effectiveBlocks: number;
      alreadyBetTiles: number[];
    }
  | {
      kind: "stop-insufficient-balance";
      liveEpoch: bigint;
      neededAmount: string;
      currentAmount: string;
    }
  | {
      kind: "ready";
      liveEpoch: bigint;
      epochNeedsResolve: boolean;
      effectiveBlocks: number;
      tilesToBet: number[];
      alreadyBetTiles: number[];
      roundCandidateEpochs: bigint[];
      selectionEpoch: string;
    };

interface PlanAutoMineRoundOptions {
  actorAddress: `0x${string}`;
  blocks: number;
  client: PublicClient;
  lastPlacedEpoch: bigint | null;
  secureRandom: (max: number) => number;
  singleAmountRaw: bigint;
}

export async function planAutoMineRound({
  actorAddress,
  blocks,
  client,
  lastPlacedEpoch,
  secureRandom,
  singleAmountRaw,
}: PlanAutoMineRoundOptions): Promise<AutoMineRoundPlan> {
  let liveEpoch = (await withMiningRpcTimeout(client.readContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "currentEpoch",
  }), "plan.currentEpoch")) as bigint;

  let epochNeedsResolve = lastPlacedEpoch !== null && liveEpoch <= lastPlacedEpoch;
  if (!epochNeedsResolve && lastPlacedEpoch === null && typeof client.getBlockNumber === "function") {
    try {
      let state = await readPlanningEpochState(client, liveEpoch);
      if (
        state.epochEndBlock !== undefined &&
        state.headBlock + 1n === state.epochEndBlock &&
        !state.resolved &&
        !state.soloPaused
      ) {
        // Pre-sign late-epoch guard: <=1 block (~2s) left would likely revert before inclusion.
        await delay(LATE_EPOCH_GUARD_WAIT_MS);
        liveEpoch = (await withMiningRpcTimeout(client.readContract({
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI,
          functionName: "currentEpoch",
        }), "plan.currentEpochAfterLateGuard")) as bigint;
        epochNeedsResolve = lastPlacedEpoch !== null && liveEpoch <= lastPlacedEpoch;
        if (!epochNeedsResolve) {
          state = await readPlanningEpochState(client, liveEpoch);
        }
      }
      if (
        !epochNeedsResolve &&
        state.epochEndBlock !== undefined &&
        state.headBlock >= state.epochEndBlock &&
        !state.resolved &&
        !state.soloPaused
      ) {
        epochNeedsResolve = true;
      }
    } catch {
      // Keep liveEpoch fallback if optional block-expiry check fails.
    }
  }
  const targetEpoch = epochNeedsResolve ? liveEpoch + 1n : liveEpoch;
  const effectiveBlocks = Math.min(blocks, GRID_SIZE);
  let tilesToAdd = effectiveBlocks;
  const alreadyBetTiles = new Set<number>();

  const existingBets = (await withMiningRpcTimeout(client.readContract({
    address: CONTRACT_ADDRESS,
    abi: GAME_ABI,
    functionName: "getUserBets",
    args: [targetEpoch, actorAddress],
  }), "plan.getUserBets")) as bigint[];

  existingBets.forEach((bet, index) => {
    if (bet > 0n) alreadyBetTiles.add(index + 1);
  });

  if (alreadyBetTiles.size >= effectiveBlocks) {
    return {
      kind: "skip-existing",
      liveEpoch,
      placedEpoch: targetEpoch,
      effectiveBlocks,
      alreadyBetTiles: [...alreadyBetTiles],
    };
  }

  tilesToAdd = effectiveBlocks - alreadyBetTiles.size;

  const roundCostActual = singleAmountRaw * BigInt(tilesToAdd);
  const tokenBalance = (await withMiningRpcTimeout(client.readContract({
    address: LINEA_TOKEN_ADDRESS,
    abi: TOKEN_ABI,
    functionName: "balanceOf",
    args: [actorAddress],
  }), "plan.balanceOf")) as bigint;

  let effectiveBalance = tokenBalance > 0n ? tokenBalance : 0n;
  // T-34: Account for Vault balance + auto-settled active-bet & standing-order rewards
  // so Auto-Miner keeps compounding winnings without false insufficient-balance stops.
  if (effectiveBalance < roundCostActual) {
    try {
      const claimableRaw = await withMiningRpcTimeout(client.readContract({
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI,
        functionName: "getTotalClaimable",
        args: [actorAddress],
      }), "plan.getTotalClaimable", 8_000);
      if (
        Array.isArray(claimableRaw) &&
        claimableRaw.length >= 5 &&
        typeof claimableRaw[0] === "bigint" &&
        typeof claimableRaw[1] === "bigint" &&
        typeof claimableRaw[2] === "bigint" &&
        typeof claimableRaw[3] === "bigint" &&
        typeof claimableRaw[4] === "bigint"
      ) {
        effectiveBalance +=
          (claimableRaw[0] > 0n ? claimableRaw[0] : 0n) +
          (claimableRaw[1] > 0n ? claimableRaw[1] : 0n) +
          (claimableRaw[2] > 0n ? claimableRaw[2] : 0n) +
          (claimableRaw[3] > 0n ? claimableRaw[3] : 0n) +
          (claimableRaw[4] > 0n ? claimableRaw[4] : 0n);
      }
    } catch {
      // Fallback safely to tokenBalance when getTotalClaimable is unavailable.
    }
  }

  if (effectiveBalance < roundCostActual) {
    return {
      kind: "stop-insufficient-balance",
      liveEpoch,
      neededAmount: formatLineaAmountFixed(roundCostActual < 0n ? 0n : roundCostActual, 1),
      currentAmount: formatLineaAmountFixed(effectiveBalance < 0n ? 0n : effectiveBalance, 1),
    };
  }

  const tileSet = new Set<number>();
  let safetyCounter = 0;
  while (tileSet.size < tilesToAdd && safetyCounter < 500) {
    const candidate = secureRandom(GRID_SIZE) + 1;
    if (!alreadyBetTiles.has(candidate)) tileSet.add(candidate);
    safetyCounter += 1;
  }

  const tilesToBet = normalizeTiles([...tileSet]);
  const roundCandidateEpochs = epochNeedsResolve
    ? [liveEpoch + 1n, liveEpoch + 2n, liveEpoch]
    : [liveEpoch, liveEpoch + 1n, liveEpoch + 2n];

  return {
    kind: "ready",
    liveEpoch,
    epochNeedsResolve,
    effectiveBlocks,
    tilesToBet,
    alreadyBetTiles: [...alreadyBetTiles],
    roundCandidateEpochs,
    selectionEpoch: (epochNeedsResolve ? liveEpoch + 1n : liveEpoch).toString(),
  };
}

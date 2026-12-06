export interface CurrentRoundEvidence {
  /** Epoch identity that binds the pool and end-time evidence. */
  currentEpoch: bigint | null;
  /** Exact current-epoch total pool from the authoritative epoch tuple. */
  currentEpochTotalPoolWei: bigint | null;
  /** Canonical current-epoch Unix end time in seconds. */
  effectiveEpochEndTime: bigint | null;
  /** Observed chain head block number when available. */
  currentBlock?: bigint | null;
  /** Fixed contract closing block for the active epoch. */
  epochEndBlock?: bigint | null;
  /** Configured block-length per epoch. */
  epochBlocks?: bigint | null;
}

export interface DeriveCurrentRoundEvidenceInput {
  currentEpoch: unknown;
  currentEpochData: unknown;
  effectiveEpochEndTime: unknown;
  currentBlock?: unknown;
  epochEndBlock?: unknown;
  epochBlocks?: unknown;
}

function positiveBigIntOrNull(value: unknown): bigint | null {
  return typeof value === "bigint" && value > 0n ? value : null;
}

function exactEpochPoolWeiOrNull(value: unknown): bigint | null {
  if (!Array.isArray(value) || value.length < 6) return null;
  const [poolWei, rewardPool, winningTile, resolved, dailyJackpot, weeklyJackpot] = value;
  if (
    typeof poolWei !== "bigint" ||
    poolWei < 0n ||
    typeof rewardPool !== "bigint" ||
    typeof winningTile !== "bigint" ||
    typeof resolved !== "boolean" ||
    typeof dailyJackpot !== "boolean" ||
    typeof weeklyJackpot !== "boolean"
  ) {
    return null;
  }
  return poolWei;
}

export function deriveCurrentRoundEvidence({
  currentEpoch,
  currentEpochData,
  effectiveEpochEndTime,
  currentBlock,
  epochEndBlock,
  epochBlocks,
}: DeriveCurrentRoundEvidenceInput): CurrentRoundEvidence {
  const hasBlockArgs =
    currentBlock !== undefined || epochEndBlock !== undefined || epochBlocks !== undefined;
  const boundEpoch = positiveBigIntOrNull(currentEpoch);
  if (boundEpoch === null) {
    return hasBlockArgs
      ? {
          currentEpoch: null,
          currentEpochTotalPoolWei: null,
          effectiveEpochEndTime: null,
          currentBlock: null,
          epochEndBlock: null,
          epochBlocks: null,
        }
      : {
          currentEpoch: null,
          currentEpochTotalPoolWei: null,
          effectiveEpochEndTime: null,
        };
  }

  return hasBlockArgs
    ? {
        currentEpoch: boundEpoch,
        currentEpochTotalPoolWei: exactEpochPoolWeiOrNull(currentEpochData),
        effectiveEpochEndTime: positiveBigIntOrNull(effectiveEpochEndTime),
        currentBlock: positiveBigIntOrNull(currentBlock),
        epochEndBlock: positiveBigIntOrNull(epochEndBlock),
        epochBlocks: positiveBigIntOrNull(epochBlocks),
      }
    : {
        currentEpoch: boundEpoch,
        currentEpochTotalPoolWei: exactEpochPoolWeiOrNull(currentEpochData),
        effectiveEpochEndTime: positiveBigIntOrNull(effectiveEpochEndTime),
      };
}

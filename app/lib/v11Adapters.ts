import type { EpochTuple } from "../hooks/useGameData.helpers";

export type V11EpochTuple = readonly [
  bigint,   // 0: totalPool
  bigint,   // 1: rewardPool
  bigint,   // 2: nearMissPool
  bigint,   // 3: nearMissTotalStake
  bigint,   // 4: revealBlock
  number,   // 5: winningTile
  boolean,  // 6: resolveCommitted
  boolean,  // 7: resolved
  boolean,  // 8: isSurgeJackpot
  boolean,  // 9: isGrandJackpot
  string,   // 10: committer
  bigint?,  // 11: lastBetBlock (V11.6+/V11.7)
];

export function normalizeV11EpochTuple(raw: unknown): EpochTuple | null {
  if (!Array.isArray(raw)) return null;
  if (raw.length >= 11) {
    const t = raw as unknown as V11EpochTuple;
    if (typeof t[0] !== "bigint" || typeof t[1] !== "bigint") return null;
    return [
      t[0],
      t[1],
      BigInt(t[5] ?? 0),
      Boolean(t[7]),
      Boolean(t[8]),
      Boolean(t[9]),
    ] as const;
  }
  if (raw.length >= 6 && typeof raw[0] === "bigint" && typeof raw[1] === "bigint") {
    return [
      raw[0],
      raw[1],
      typeof raw[2] === "bigint" ? raw[2] : BigInt(Number(raw[2] ?? 0)),
      Boolean(raw[3]),
      Boolean(raw[4]),
      Boolean(raw[5]),
    ] as const;
  }
  return null;
}

export function buildV11JackpotTuple({
  surgePool = 0n,
  grandPool = 0n,
  surgeWindowStart = 0n,
  grandWindowStart = 0n,
  lastSurgeEpoch = 0n,
  lastGrandEpoch = 0n,
  lastSurgeAmount = 0n,
  lastGrandAmount = 0n,
}: {
  surgePool?: bigint;
  grandPool?: bigint;
  surgeWindowStart?: bigint;
  grandWindowStart?: bigint;
  lastSurgeEpoch?: bigint;
  lastGrandEpoch?: bigint;
  lastSurgeAmount?: bigint;
  lastGrandAmount?: bigint;
}) {
  return [
    surgePool,
    grandPool,
    surgeWindowStart,
    grandWindowStart,
    lastSurgeEpoch,
    lastGrandEpoch,
    lastSurgeAmount,
    lastGrandAmount,
  ] as const;
}

const DEFAULT_GRID_SIZE = 25;

export function tileIdsToMask(tileIds: number[], gridSize = DEFAULT_GRID_SIZE): number {
  let mask = 0;
  for (const tileId of tileIds) {
    if (!Number.isInteger(tileId) || tileId < 1 || tileId > gridSize) continue;
    mask |= 1 << (tileId - 1);
  }
  return mask >>> 0;
}

export function pickRandomTileIds(
  count: number,
  gridSize = DEFAULT_GRID_SIZE,
  randomFn: () => number = Math.random,
): number[] {
  const safeCount = Math.max(1, Math.min(gridSize, Math.floor(count)));
  const pool = Array.from({ length: gridSize }, (_, index) => index + 1);
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(randomFn() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, safeCount).sort((a, b) => a - b);
}

const MAX_UINT64 = (1n << 64n) - 1n;
const MAX_UINT128 = (1n << 128n) - 1n;
const ALL_TILES_MASK = (1 << DEFAULT_GRID_SIZE) - 1;

/**
 * Packs `(expectedEpoch, tileMask, amountPerTileWei)` into a single 256-bit word
 * matching `LineaOreV11.betPacked(uint256)` (reduces L1 calldata from 100 B to 36 B).
 */
export function encodePackedBetWord(
  expectedEpoch: bigint,
  tileMask: number,
  amountPerTileWei: bigint,
): bigint {
  if (expectedEpoch < 0n || expectedEpoch > MAX_UINT64) {
    throw new RangeError("expectedEpoch exceeds uint64 range");
  }
  const normalizedMask = tileMask >>> 0;
  if (normalizedMask === 0 || (normalizedMask & ~ALL_TILES_MASK) !== 0) {
    throw new RangeError("tileMask must select 1..25 tiles");
  }
  if (amountPerTileWei <= 0n || amountPerTileWei > MAX_UINT128) {
    throw new RangeError("amountPerTileWei exceeds uint128 range");
  }
  return expectedEpoch | (BigInt(normalizedMask) << 64n) | (amountPerTileWei << 96n);
}

/**
 * Packs `(expectedEpoch, tileMask, numEpochs, amountPerTileWei)` into a single 256-bit word
 * matching `LineaOreV11.standingOrderPacked(uint256)` (reduces L1 calldata from 132 B to 36 B).
 */
export function encodePackedStandingOrderWord(
  expectedEpoch: bigint,
  tileMask: number,
  numEpochs: number,
  amountPerTileWei: bigint,
): bigint {
  if (expectedEpoch < 0n || expectedEpoch > MAX_UINT64) {
    throw new RangeError("expectedEpoch exceeds uint64 range");
  }
  const normalizedMask = tileMask >>> 0;
  if (normalizedMask === 0 || (normalizedMask & ~ALL_TILES_MASK) !== 0) {
    throw new RangeError("tileMask must select 1..25 tiles");
  }
  if (!Number.isInteger(numEpochs) || numEpochs < 1 || numEpochs > 0xffff) {
    throw new RangeError("numEpochs must be between 1 and 65535");
  }
  if (amountPerTileWei <= 0n || amountPerTileWei > MAX_UINT128) {
    throw new RangeError("amountPerTileWei exceeds uint128 range");
  }
  return (
    expectedEpoch |
    (BigInt(normalizedMask) << 64n) |
    (BigInt(numEpochs) << 96n) |
    (amountPerTileWei << 112n)
  );
}

/**
 * Non-throwing wrapper around `encodePackedBetWord` so callers can seamlessly
 * fall back to `placeBatchBetsBitmapForEpoch` if inputs ever exceed packed bounds.
 */
export function tryEncodePackedBetWord(
  expectedEpoch: bigint,
  tileMask: number,
  amountPerTileWei: bigint,
): bigint | null {
  try {
    return encodePackedBetWord(expectedEpoch, tileMask, amountPerTileWei);
  } catch {
    return null;
  }
}

/**
 * Non-throwing wrapper around `encodePackedStandingOrderWord` so callers can seamlessly
 * fall back to `placeStandingOrder` if inputs ever exceed packed bounds.
 */
export function tryEncodePackedStandingOrderWord(
  expectedEpoch: bigint,
  tileMask: number,
  numEpochs: number,
  amountPerTileWei: bigint,
): bigint | null {
  try {
    return encodePackedStandingOrderWord(expectedEpoch, tileMask, numEpochs, amountPerTileWei);
  } catch {
    return null;
  }
}

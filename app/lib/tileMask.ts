const DEFAULT_GRID_SIZE = 25;

export function tileIdsToMask(tileIds: number[], gridSize = DEFAULT_GRID_SIZE): number {
  let mask = 0;
  for (const tileId of tileIds) {
    if (!Number.isInteger(tileId) || tileId < 1 || tileId > gridSize) continue;
    mask |= 1 << (tileId - 1);
  }
  return mask >>> 0;
}

export function tileMaskToTileIds(tileMask: number, gridSize = DEFAULT_GRID_SIZE): number[] {
  if (!Number.isInteger(tileMask) || tileMask < 0) return [];
  const tileIds: number[] = [];
  const normalizedMask = tileMask >>> 0;
  for (let bit = 0; bit < gridSize; bit += 1) {
    if (((normalizedMask >>> bit) & 1) === 1) {
      tileIds.push(bit + 1);
    }
  }
  return tileIds;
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

const WEI_PER_ETH = 10n ** 18n;
const SIX_DECIMAL_SCALE = 1_000_000n;
const MINING_GAS_BUFFER_PERCENT = 125n;
export const MAX_EIP7825_TX_GAS = 16_000_000n;

export function clampEip7825GasLimit(gasLimit: bigint): bigint {
  if (gasLimit <= 0n) return 0n;
  return gasLimit > MAX_EIP7825_TX_GAS ? MAX_EIP7825_TX_GAS : gasLimit;
}

export function formatNativeWeiSixDecimals(rawValue: bigint): string {
  const value = rawValue < 0n ? 0n : rawValue;
  const whole = value / WEI_PER_ETH;
  const remainder = value % WEI_PER_ETH;
  const roundedFraction = (remainder * SIX_DECIMAL_SCALE + WEI_PER_ETH / 2n) / WEI_PER_ETH;
  if (roundedFraction >= SIX_DECIMAL_SCALE) {
    return `${whole + 1n}.000000`;
  }
  return `${whole}.${roundedFraction.toString().padStart(6, "0")}`;
}

export function assertSufficientNativeGasBalance(balance: bigint, requiredCost: bigint): void {
  if (balance >= requiredCost) return;
  const have = formatNativeWeiSixDecimals(balance);
  const need = formatNativeWeiSixDecimals(requiredCost);
  throw new Error(`Not enough ETH for gas: need ~${need} ETH, have ${have} ETH.`);
}

export function getDynamicPlaceBatchMinGas(tileCount: number, isPiggyback = false): bigint {
  const safeTiles = Number.isFinite(tileCount) ? Math.trunc(tileCount) : 1;
  const clampedTiles = BigInt(Math.max(1, Math.min(25, safeTiles)));
  return 140_000n + clampedTiles * 12_000n + (isPiggyback ? 110_000n : 0n);
}

export function getBufferedMiningGasLimit(
  baselineGas: bigint,
  minimumGas: bigint,
  bufferExtra: bigint,
): bigint {
  const bufferedGas = (baselineGas * MINING_GAS_BUFFER_PERCENT) / 100n + bufferExtra;
  const target = bufferedGas > minimumGas ? bufferedGas : minimumGas;
  return clampEip7825GasLimit(target);
}

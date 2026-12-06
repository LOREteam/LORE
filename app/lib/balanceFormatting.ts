import { formatUnits } from "viem";

export type WagmiBalanceLike = {
  decimals?: number;
  formatted?: string;
  value: bigint;
} | null | undefined;

export function getFormattedBalance(balance: WagmiBalanceLike, fallbackDecimals = 18) {
  if (!balance) return null;
  if (typeof balance.formatted === "string") return balance.formatted;
  return formatUnits(balance.value, balance.decimals ?? fallbackDecimals);
}

export function formatScaledUnitsFixed(scaled: bigint, fractionDigits: number): string {
  if (fractionDigits <= 0) return scaled.toString();
  const padded = scaled.toString().padStart(fractionDigits + 1, "0");
  const whole = padded.slice(0, -fractionDigits) || "0";
  const fractional = padded.slice(-fractionDigits);
  return `${whole}.${fractional}`;
}

export function formatDecimalTextFixed(text: string, fractionDigits: number): string | null {
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const [wholeRaw, fractionalRaw = ""] = text.split(".");
  const keep = fractionalRaw.slice(0, fractionDigits).padEnd(fractionDigits, "0");
  const nextDigit = fractionalRaw[fractionDigits];
  const scaledText = `${wholeRaw}${keep}`.replace(/^0+(?=\d)/, "") || "0";
  let scaled = BigInt(scaledText);
  if (nextDigit && nextDigit >= "5") scaled += 1n;
  return formatScaledUnitsFixed(scaled, fractionDigits);
}

export function normalizeBalanceDecimals(balance: WagmiBalanceLike, fallbackDecimals = 18): number | null {
  if (!balance) return null;
  const decimals = balance.decimals ?? fallbackDecimals;
  return Number.isInteger(decimals) && decimals >= 0 && decimals <= 255 ? decimals : null;
}

export function formatBalanceFixed(balance: WagmiBalanceLike, fractionDigits: number, fallbackDecimals = 18): string | null {
  if (!balance || typeof balance.value !== "bigint" || balance.value < 0n) return null;
  const decimals = normalizeBalanceDecimals(balance, fallbackDecimals);
  if (decimals === null) return null;
  if (decimals >= fractionDigits) {
    const divisor = 10n ** BigInt(decimals - fractionDigits);
    let scaled = balance.value / divisor;
    const remainder = balance.value % divisor;
    if (remainder * 2n >= divisor) scaled += 1n;
    return formatScaledUnitsFixed(scaled, fractionDigits);
  }
  return formatScaledUnitsFixed(balance.value * 10n ** BigInt(fractionDigits - decimals), fractionDigits);
}

/** Exact floor-truncated decimal text (never rounds up). Returns null when the truncated value is zero. */
export function formatUnitsFloor(valueWei: bigint, decimals = 18, maxFractionDigits = 6): string | null {
  if (valueWei <= 0n) return null;
  const keepDigits = Math.max(0, Math.min(decimals, Math.trunc(maxFractionDigits)));
  const divisor = 10n ** BigInt(decimals - keepDigits);
  const scaled = valueWei / divisor;
  if (scaled <= 0n) return null;
  if (keepDigits === 0) return scaled.toString();
  const padded = scaled.toString().padStart(keepDigits + 1, "0");
  const whole = padded.slice(0, -keepDigits);
  const fraction = padded.slice(-keepDigits).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

export function computeMaxWithdrawableEth(
  ethBalanceWei: bigint | null | undefined,
  reserveWei: bigint,
  maxFractionDigits = 6,
): { amount: string | null; belowReserve: boolean } {
  if (typeof ethBalanceWei !== "bigint" || ethBalanceWei < 0n) return { amount: null, belowReserve: false };
  if (ethBalanceWei <= reserveWei) return { amount: null, belowReserve: true };
  const amount = formatUnitsFloor(ethBalanceWei - reserveWei, 18, maxFractionDigits);
  return { amount, belowReserve: amount === null };
}

export function computeMaxPerTileWei(
  tokenBalanceWei: bigint | null | undefined,
  selectedTilesCount: number,
  decimals = 18,
  maxFractionDigits = 4,
): string | null {
  if (typeof tokenBalanceWei !== "bigint" || tokenBalanceWei <= 0n) return null;
  const divisor = BigInt(Math.max(1, Math.floor(selectedTilesCount) || 1));
  return formatUnitsFloor(tokenBalanceWei / divisor, decimals, maxFractionDigits);
}

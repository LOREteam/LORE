import { formatScaledUnitsFixed } from "./balanceFormatting";
import { formatLineaAmountFixed } from "./tokenAmountMath";

export const COMPACT_NUMBER_THRESHOLD = 100_000;

export interface CompactNumberDisplay {
  /** Crisp display string: unchanged below 100,000, compact K/M/B/T at >= 100,000 */
  compact: string;
  /** Full grouped exact decimal string for `title={full}` tooltips */
  full: string;
  /** True when `>= 100,000` compaction was applied */
  isCompact: boolean;
}

export interface CompactStringOptions {
  /** Optional fixed decimal places when normalizing full tooltip output */
  decimals?: number;
  /** Keep strings `< 100,000` verbatim as supplied (default: `true`) */
  preserveBelowThreshold?: boolean;
  /** Add thousands commas to `< 100,000` strings when `preserveBelowThreshold` is `false` */
  groupBelowThreshold?: boolean;
}

export interface CompactTokenOptions {
  /** Decimal places for values `< 100,000` and full tooltip precision (default: `2`) */
  decimals?: number;
  /** Add thousands commas for `< 100,000` numeric inputs (default: `false`) */
  groupBelowThreshold?: boolean;
}

interface CompactTier {
  readonly minWhole: bigint;
  readonly divisor: bigint;
  readonly fractionDigits: number;
  readonly suffix: "K" | "M" | "B" | "T";
}

const COMPACT_TIERS: readonly CompactTier[] = [
  { minWhole: 10_000_000_000_000n, divisor: 1_000_000_000_000n, fractionDigits: 1, suffix: "T" },
  { minWhole: 1_000_000_000_000n, divisor: 1_000_000_000_000n, fractionDigits: 2, suffix: "T" },
  { minWhole: 10_000_000_000n, divisor: 1_000_000_000n, fractionDigits: 1, suffix: "B" },
  { minWhole: 1_000_000_000n, divisor: 1_000_000_000n, fractionDigits: 2, suffix: "B" },
  { minWhole: 10_000_000n, divisor: 1_000_000n, fractionDigits: 1, suffix: "M" },
  { minWhole: 1_000_000n, divisor: 1_000_000n, fractionDigits: 2, suffix: "M" },
  { minWhole: 100_000n, divisor: 1_000n, fractionDigits: 1, suffix: "K" },
];

export function groupWholeDigits(whole: string): string {
  const normalized = whole.replace(/^0+(?=\d)/, "") || "0";
  return normalized.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function roundDecimalPartsFixed(
  whole: string,
  fraction: string,
  fractionDigits: number,
): { whole: string; fraction: string } {
  const safeDigits = Math.max(0, Math.min(18, Math.trunc(fractionDigits)));
  const kept = fraction.slice(0, safeDigits).padEnd(safeDigits, "0");
  const nextDigit = fraction[safeDigits];
  const scaledText = `${whole}${kept}`.replace(/^0+(?=\d)/, "") || "0";
  let scaled = BigInt(scaledText);
  if (nextDigit && nextDigit >= "5") {
    scaled += 1n;
  }
  if (safeDigits === 0) {
    return { whole: scaled.toString(), fraction: "" };
  }
  const fixed = formatScaledUnitsFixed(scaled, safeDigits);
  const [nextWhole = "0", nextFraction = ""] = fixed.split(".");
  return { whole: nextWhole, fraction: nextFraction };
}

function divideDecimalPartsRounded(
  whole: string,
  fraction: string,
  divisor: bigint,
  fractionDigits: number,
): bigint {
  const sourceScale = 10n ** BigInt(fraction.length);
  const scaledValue = BigInt(`${whole}${fraction}`.replace(/^0+(?=\d)/, "") || "0");
  const outputScale = 10n ** BigInt(fractionDigits);
  const denominator = sourceScale * divisor;
  let scaledOutput = (scaledValue * outputScale) / denominator;
  const remainder = (scaledValue * outputScale) % denominator;
  if (remainder * 2n >= denominator) {
    scaledOutput += 1n;
  }
  return scaledOutput;
}

function formatCompactTierFromParts(sign: string, whole: string, fraction: string): string {
  const wholeBig = BigInt(whole);

  for (let i = 0; i < COMPACT_TIERS.length; i += 1) {
    const tier = COMPACT_TIERS[i]!;
    if (wholeBig < tier.minWhole) continue;

    const scaled = divideDecimalPartsRounded(whole, fraction, tier.divisor, tier.fractionDigits);
    const fixed = formatScaledUnitsFixed(scaled, tier.fractionDigits);
    const [compactWhole = "0"] = fixed.split(".");
    const compactWholeBig = BigInt(compactWhole);

    // Handle rounding carry-over across tier boundaries (e.g. 999,960 -> 1.00M, 9,996,000 -> 10.0M)
    if (tier.suffix !== "T" && compactWholeBig >= 1000n && i >= 2) {
      const nextMagnitudeTier = COMPACT_TIERS.find((candidate) => candidate.divisor === tier.divisor * 1000n && candidate.fractionDigits === 2);
      if (nextMagnitudeTier) {
        const promoted = divideDecimalPartsRounded(
          whole,
          fraction,
          nextMagnitudeTier.divisor,
          nextMagnitudeTier.fractionDigits,
        );
        return `${sign}${formatScaledUnitsFixed(promoted, nextMagnitudeTier.fractionDigits)}${nextMagnitudeTier.suffix}`;
      }
    }
    if (tier.fractionDigits === 2 && compactWholeBig >= 10n && i > 0) {
      const tenPlusTier = COMPACT_TIERS[i - 1]!;
      if (tenPlusTier.divisor === tier.divisor) {
        const promoted = divideDecimalPartsRounded(whole, fraction, tenPlusTier.divisor, tenPlusTier.fractionDigits);
        return `${sign}${formatScaledUnitsFixed(promoted, tenPlusTier.fractionDigits)}${tenPlusTier.suffix}`;
      }
    }

    return `${sign}${fixed}${tier.suffix}`;
  }

  return `${sign}${whole}${fraction ? `.${fraction}` : ""}`;
}

/**
 * Formats a numeric string (`"123.45"`, `"1,000"`, `"12500000.00"`) so values `< 100,000`
 * remain crisp and untouched while values `>= 100,000` use clean `K` / `M` / `B` / `T`
 * notation alongside an exact grouped `full` string for `title` tooltips.
 */
export function formatCompactNumberString(
  raw: string,
  options?: CompactStringOptions,
): CompactNumberDisplay {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { compact: raw, full: raw, isCompact: false };
  }

  const stripped = trimmed.replace(/,/g, "");
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(stripped);
  if (!match) {
    return { compact: trimmed, full: trimmed, isCompact: false };
  }

  const sign = match[1] ?? "";
  const rawWhole = (match[2] ?? "0").replace(/^0+(?=\d)/, "") || "0";
  const rawFraction = match[3] ?? "";

  const preserveBelow = options?.preserveBelowThreshold ?? true;
  const normalizedParts =
    options?.decimals !== undefined
      ? roundDecimalPartsFixed(rawWhole, rawFraction, options.decimals)
      : { whole: rawWhole, fraction: rawFraction };

  const fullWholeGrouped = groupWholeDigits(normalizedParts.whole);
  const full = `${sign}${fullWholeGrouped}${normalizedParts.fraction ? `.${normalizedParts.fraction}` : ""}`;

  const effectiveWholeBig = BigInt(normalizedParts.whole);
  if (effectiveWholeBig < BigInt(COMPACT_NUMBER_THRESHOLD)) {
    if (preserveBelow) {
      return { compact: trimmed, full, isCompact: false };
    }
    const belowWhole = options?.groupBelowThreshold ? fullWholeGrouped : normalizedParts.whole;
    const belowText = `${sign}${belowWhole}${normalizedParts.fraction ? `.${normalizedParts.fraction}` : ""}`;
    return { compact: belowText, full, isCompact: false };
  }

  const compact = formatCompactTierFromParts(sign, rawWhole, rawFraction);
  return { compact, full, isCompact: true };
}

/**
 * Formats a token/pool number or decimal string cleanly:
 * - `< 100,000`: exact fixed decimal output (`123.45`, `1,000.00` when grouped)
 * - `>= 100,000`: `125.4K`
 * - `>= 1,000,000`: `1.25M`
 * - `>= 10,000,000`: `45.8M`
 * - `>= 1,000,000,000`: `1.20B`
 */
export function formatCompactTokenDisplay(
  value: number | string,
  options?: CompactTokenOptions,
): CompactNumberDisplay {
  const decimals = Math.max(0, Math.min(18, Math.trunc(options?.decimals ?? 2)));
  const groupBelowThreshold = options?.groupBelowThreshold ?? false;

  if (typeof value === "string") {
    return formatCompactNumberString(value, {
      decimals,
      preserveBelowThreshold: true,
      groupBelowThreshold,
    });
  }

  if (!Number.isFinite(value)) {
    const zero = decimals > 0 ? `0.${"0".repeat(decimals)}` : "0";
    return { compact: zero, full: zero, isCompact: false };
  }

  const fixed = value.toFixed(decimals);
  return formatCompactNumberString(fixed, {
    decimals,
    preserveBelowThreshold: false,
    groupBelowThreshold,
  });
}

const ONE_TOKEN_WEI = 10n ** 18n;

export function formatCompactWeiAmount(wei: bigint, decimals = 2): string {
  if (wei >= 1_000_000n * ONE_TOKEN_WEI) {
    return `${formatLineaAmountFixed(wei / 1_000_000n, decimals)}M`;
  }
  if (wei >= 1_000n * ONE_TOKEN_WEI) {
    return `${formatLineaAmountFixed(wei / 1_000n, decimals)}K`;
  }
  return formatLineaAmountFixed(wei, decimals);
}

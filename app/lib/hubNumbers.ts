/**
 * Compact K / M / B formatting for Hub grid tiles and BetPanel readouts.
 * Preserves exact formatting for values < 100,000 so normal stakes and
 * existing unit tests remain 100% unchanged, while preventing large stakes
 * (100K+, 1M+) from overflowing carved stone tiles or readout bars.
 */

const DECIMAL_TEXT_RE = /^(\d+)(?:\.(\d+))?$/;

function addThousandsSeparators(wholeDigits: string): string {
  const normalized = wholeDigits.replace(/^0+(?=\d)/, "") || "0";
  return normalized.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function trimTrailingZeros(decimalText: string): string {
  if (!decimalText.includes(".")) return decimalText;
  return decimalText.replace(/\.?0+$/, "");
}

function formatScaledUnit(
  scaledValue: bigint,
  divisor: bigint,
  suffix: "K" | "M" | "B",
  fractionDigits: number,
): string {
  if (fractionDigits <= 0) {
    const rounded = (scaledValue + divisor / 2n) / divisor;
    return `${rounded.toString()}${suffix}`;
  }
  const scale = 10n ** BigInt(fractionDigits);
  const scaled = (scaledValue * scale + divisor / 2n) / divisor;
  const wholePart = scaled / scale;
  const fracPart = (scaled % scale).toString().padStart(fractionDigits, "0");
  return `${trimTrailingZeros(`${wholePart.toString()}.${fracPart}`)}${suffix}`;
}

export interface CompactHubAmount {
  display: string;
  exactFormatted: string;
  exactWithUnit: string;
  isCompact: boolean;
}

export function formatHubCompactAmount(rawDecimalText: string, unit = "LINEA"): CompactHubAmount {
  const trimmed = rawDecimalText.trim();
  const match = DECIMAL_TEXT_RE.exec(trimmed);
  if (!match) {
    return {
      display: rawDecimalText,
      exactFormatted: rawDecimalText,
      exactWithUnit: `${rawDecimalText} ${unit}`,
      isCompact: false,
    };
  }

  const wholeRaw = match[1]!.replace(/^0+(?=\d)/, "") || "0";
  const fracRaw = match[2] ?? "";
  const exactFormatted = `${addThousandsSeparators(wholeRaw)}${fracRaw ? `.${fracRaw}` : ""}`;
  const exactWithUnit = `${exactFormatted} ${unit}`;

  // Below 100,000: keep identical to the caller's canonical string.
  if (wholeRaw.length < 6) {
    return {
      display: rawDecimalText,
      exactFormatted,
      exactWithUnit,
      isCompact: false,
    };
  }

  // Single-step exact BigInt scaling avoids double-rounding drift (e.g. 100499.5 -> 100K, not 101K).
  const fracScale = fracRaw.length > 0 ? 10n ** BigInt(fracRaw.length) : 1n;
  const exactScaled = BigInt(wholeRaw) * fracScale + (fracRaw.length > 0 ? BigInt(fracRaw) : 0n);

  // 100,000 .. 999,999.999... -> e.g. 125K (promotes 999,500+ cleanly to 1M)
  if (exactScaled < 1_000_000n * fracScale) {
    const kDivisor = 1_000n * fracScale;
    const kRounded = (exactScaled + kDivisor / 2n) / kDivisor;
    if (kRounded >= 1_000n) {
      return {
        display: "1M",
        exactFormatted,
        exactWithUnit,
        isCompact: true,
      };
    }
    return {
      display: `${kRounded.toString()}K`,
      exactFormatted,
      exactWithUnit,
      isCompact: true,
    };
  }

  // 1,000,000 .. 999,999,999.999... -> 1.25M (<10M), 45.8M (<100M), 250M (<1B)
  if (exactScaled < 1_000_000_000n * fracScale) {
    const mDigits =
      exactScaled < 10_000_000n * fracScale
        ? 2
        : exactScaled < 100_000_000n * fracScale
          ? 1
          : 0;
    const formattedM = formatScaledUnit(exactScaled, 1_000_000n * fracScale, "M", mDigits);
    if (formattedM === "1000M") {
      return {
        display: "1B",
        exactFormatted,
        exactWithUnit,
        isCompact: true,
      };
    }
    return {
      display: formattedM,
      exactFormatted,
      exactWithUnit,
      isCompact: true,
    };
  }

  // 1,000,000,000 .. 999,999,999,999.999... -> 1.25B / 45.8B / 250B
  if (exactScaled < 1_000_000_000_000n * fracScale) {
    const bDigits =
      exactScaled < 10_000_000_000n * fracScale
        ? 2
        : exactScaled < 100_000_000_000n * fracScale
          ? 1
          : 0;
    const formattedB = formatScaledUnit(exactScaled, 1_000_000_000n * fracScale, "B", bDigits);
    return {
      display: formattedB === "1000B" ? "999B+" : formattedB,
      exactFormatted,
      exactWithUnit,
      isCompact: true,
    };
  }

  return {
    display: "999B+",
    exactFormatted,
    exactWithUnit,
    isCompact: true,
  };
}

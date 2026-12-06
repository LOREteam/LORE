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
  wholeBig: bigint,
  divisor: bigint,
  suffix: "K" | "M" | "B",
  fractionDigits: number,
): string {
  if (fractionDigits <= 0) {
    const rounded = (wholeBig + divisor / 2n) / divisor;
    return `${rounded.toString()}${suffix}`;
  }
  const scale = 10n ** BigInt(fractionDigits);
  const scaled = (wholeBig * scale + divisor / 2n) / divisor;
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

  let wholeBig = BigInt(wholeRaw);
  // Round up whole integer when fractional part >= 0.5 for compact unit scaling
  if (fracRaw.length > 0 && fracRaw[0]! >= "5") {
    wholeBig += 1n;
  }

  // 100,000 .. 999,999 -> e.g. 125K (promotes 999,500+ cleanly to 1M)
  if (wholeBig < 1_000_000n) {
    const kRounded = (wholeBig + 500n) / 1_000n;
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

  // 1,000,000 .. 999,999,999 -> 1.25M (<10M), 45.8M (<100M), 250M (<1B)
  if (wholeBig < 1_000_000_000n) {
    const mDigits = wholeBig < 10_000_000n ? 2 : wholeBig < 100_000_000n ? 1 : 0;
    const formattedM = formatScaledUnit(wholeBig, 1_000_000n, "M", mDigits);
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

  // 1,000,000,000 .. 999,999,999,999 -> 1.25B / 45.8B / 250B
  if (wholeBig < 1_000_000_000_000n) {
    const bDigits = wholeBig < 10_000_000_000n ? 2 : wholeBig < 100_000_000_000n ? 1 : 0;
    const formattedB = formatScaledUnit(wholeBig, 1_000_000_000n, "B", bDigits);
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

"use client";

import React, { useEffect, useRef, useState } from "react";

interface OdometerNumberProps {
  value: string;
  reducedMotion?: boolean;
  tone?: "gold" | "violet" | "emerald" | "neutral";
  className?: string;
}

function parseComparableNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, "");
  const match = cleaned.match(/^(-?\d+(?:\.\d+)?)([KMB])?$/i);
  if (!match) return null;
  const base = Number.parseFloat(match[1]);
  if (!Number.isFinite(base)) return null;
  const suffix = (match[2] ?? "").toUpperCase();
  const mult = suffix === "B" ? 1e9 : suffix === "M" ? 1e6 : suffix === "K" ? 1e3 : 1;
  return base * mult;
}

const FLASH_CLASS_BY_TONE: Record<NonNullable<OdometerNumberProps["tone"]>, string> = {
  gold: "lore-odometer-flash-gold",
  violet: "lore-odometer-flash-violet",
  emerald: "lore-odometer-flash-emerald",
  neutral: "lore-odometer-flash-neutral",
};

/**
 * Clean rolling-digit odometer for tabular HUD counters.
 * Keeps exact single-copy textContent in the DOM so accessibility and
 * automated text assertions always read the exact displayed string.
 */
export const OdometerNumber = React.memo(function OdometerNumber({
  value,
  reducedMotion = false,
  tone = "neutral",
  className,
}: OdometerNumberProps) {
  const prevValueRef = useRef<string>(value);
  const [rollState, setRollState] = useState<{
    tick: number;
    direction: "up" | "down";
    changedIndices: Set<number>;
    flashing: boolean;
  }>({
    tick: 0,
    direction: "up",
    changedIndices: new Set(),
    flashing: false,
  });

  useEffect(() => {
    const prev = prevValueRef.current;
    if (prev === value) return;
    prevValueRef.current = value;

    if (reducedMotion) return;

    const prevNum = parseComparableNumber(prev);
    const nextNum = parseComparableNumber(value);
    const direction: "up" | "down" =
      prevNum !== null && nextNum !== null && nextNum < prevNum ? "down" : "up";

    const changed = new Set<number>();
    const prevChars = Array.from(prev);
    const nextChars = Array.from(value);
    const offset = nextChars.length - prevChars.length;
    for (let i = 0; i < nextChars.length; i += 1) {
      const prevIdx = i - offset;
      if (prevIdx < 0 || prevChars[prevIdx] !== nextChars[i]) {
        changed.add(i);
      }
    }

    setRollState((current) => ({
      tick: current.tick + 1,
      direction,
      changedIndices: changed,
      flashing: direction === "up" && nextNum !== null && (prevNum === null || nextNum > prevNum),
    }));

    const clearTimer = window.setTimeout(() => {
      setRollState((current) =>
        current.changedIndices.size === 0 && !current.flashing
          ? current
          : { ...current, changedIndices: new Set(), flashing: false },
      );
    }, 460);

    return () => window.clearTimeout(clearTimer);
  }, [value, reducedMotion]);

  // At rest (including SSR and initial render), emit a plain text node with zero extra wrapper spans
  // so SSR HTML snapshots, text regex checks, and DOM footprint stay completely untouched.
  if (reducedMotion || rollState.changedIndices.size === 0 || !/\d/.test(value)) {
    return className ? <span className={className}>{value}</span> : <>{value}</>;
  }

  const chars = Array.from(value);
  const animClass =
    rollState.direction === "down" ? "lore-odometer-roll-down" : "lore-odometer-roll-up";

  return (
    <span
      className={`inline-flex items-baseline overflow-hidden align-baseline ${
        rollState.flashing ? FLASH_CLASS_BY_TONE[tone] : ""
      }${className ? ` ${className}` : ""}`}
    >
      {chars.map((char, idx) => {
        const isChanged = rollState.changedIndices.has(idx);
        const isDigit = char >= "0" && char <= "9";
        return (
          <span
            key={isChanged && isDigit ? `${idx}-${rollState.tick}` : `static-${idx}`}
            className={`inline-block leading-none ${isChanged && isDigit ? animClass : ""}`}
            style={
              isChanged && isDigit
                ? { animationDelay: `${Math.min(idx * 18, 90)}ms` }
                : undefined
            }
          >
            {char}
          </span>
        );
      })}
    </span>
  );
});

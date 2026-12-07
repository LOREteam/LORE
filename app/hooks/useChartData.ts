"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { CHART_HISTORY_LENGTH } from "../lib/constants";

const MIN_VISIBLE_DELTA = 0.01;
const VIEWBOX_WIDTH = 100;
const VIEWBOX_HEIGHT = 100;
const TOP_OFFSET = 14;
const BOTTOM_OFFSET = 14;
const USABLE_HEIGHT = VIEWBOX_HEIGHT - TOP_OFFSET - BOTTOM_OFFSET;
const LOW_Y = Number((TOP_OFFSET + USABLE_HEIGHT * 0.86).toFixed(2));
const HIGH_Y = Number((TOP_OFFSET + USABLE_HEIGHT * 0.14).toFixed(2));
const Y_RANGE = LOW_Y - HIGH_Y;
const INTERP_TAU_MS = 180;
const INTERP_EPSILON = 0.002;
const INTERP_FRAME_MIN_MS = 50;

export const EMPTY_POOL_BASELINE_PATH = `M 0,${LOW_Y} C 33.33,${LOW_Y} 66.67,${formatCoord(LOW_Y - 0.28)} 100,${formatCoord(LOW_Y - 0.56)}`;

function formatCoord(value: number): number {
  return Number(value.toFixed(2));
}

function normalizePositiveValue(value: number) {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function clampUnitInterval(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.min(1, Math.max(0.05, value));
}

/**
 * Deterministic, monotonic cumulative pool-growth ramp anchored to actual pool
 * state and optional round progress (zero artificial mid-round drops).
 */
export function buildRoundHistory(currentValue: number, roundProgress?: number | null): number[] {
  const normalized = normalizePositiveValue(currentValue);
  if (normalized <= 0) return Array(CHART_HISTORY_LENGTH).fill(0);

  const clampedProgress = clampUnitInterval(roundProgress);
  const poolScaleRatio = normalized / (normalized + 25);
  const effectiveProgress = clampedProgress ?? (0.35 + 0.65 * poolScaleRatio);
  const openingShare = Math.min(0.52, Math.max(0.12, 0.30 - 0.14 * effectiveProgress));

  return Array.from({ length: CHART_HISTORY_LENGTH }, (_, index) => {
    const progress = index / Math.max(1, CHART_HISTORY_LENGTH - 1);
    const smoothStep = progress * progress * (3 - 2 * progress);
    const gentleWave = Math.sin(progress * Math.PI * 2.6) * 0.055 * (1 - progress * 0.45);
    const cumulativeGrowth = Math.min(1, Math.max(0, 0.25 * progress + 0.75 * smoothStep + gentleWave));
    const factor = openingShare + (1 - openingShare) * cumulativeGrowth;
    return Number((normalized * factor).toFixed(6));
  });
}

function buildEmptyRoundHistory() {
  return Array(CHART_HISTORY_LENGTH).fill(0);
}

function normalizeHistory(values: number[], currentValue: number, roundProgress?: number | null) {
  const sanitized = values.filter((value) => Number.isFinite(value) && value >= 0);
  const padded = sanitized.length > 0
    ? sanitized.slice(-CHART_HISTORY_LENGTH)
    : buildRoundHistory(currentValue, roundProgress);

  while (padded.length < CHART_HISTORY_LENGTH) {
    padded.unshift(padded[0] ?? currentValue);
  }

  if (currentValue > 0) {
    padded[padded.length - 1] = currentValue;
  }

  return padded;
}

function isUsableHistory(values: number[]) {
  return values.length === CHART_HISTORY_LENGTH && values.every((value) => Number.isFinite(value) && value >= 0);
}

/**
 * Resamples the cumulative round trace smoothly when a real stake change arrives,
 * avoiding discrete horizontal ring-buffer jumps while keeping the full round shape.
 */
function pushHistoryPoint(
  values: number[],
  nextValue: number,
  roundProgress?: number | null,
) {
  const normalizedNext = normalizePositiveValue(nextValue);
  const current = isUsableHistory(values) ? values : normalizeHistory(values, normalizedNext, roundProgress);
  const previousLast = current[current.length - 1] ?? 0;

  // During resolve, live tile data can briefly report zero before the next epoch
  // snapshot lands. Keep the current round trace instead of drawing a fake drop.
  if (normalizedNext <= 0 && current.some((value) => value > 0)) {
    return current;
  }

  if (normalizedNext > 0 && current.every((value) => value <= 0)) {
    return buildRoundHistory(normalizedNext, roundProgress);
  }

  if (Math.abs(previousLast - normalizedNext) < MIN_VISIBLE_DELTA) {
    return current;
  }

  // Pool stakes within a round are cumulative; clamp minor float jitter against fake dips.
  const monotonicPoint = normalizedNext >= previousLast - MIN_VISIBLE_DELTA
    ? Math.max(previousLast, normalizedNext)
    : normalizedNext;

  // Blend smoothly into the existing trace instead of abruptly shifting every point by 1 slot.
  const blended = new Array<number>(current.length);
  blended[0] = current[0];
  for (let i = 1; i < current.length - 1; i += 1) {
    const t = i / (current.length - 1);
    // Keep early history anchored; gently lift the trailing curve toward the new deposit
    const liftWeight = t * t * 0.35;
    const neighborAvg = current[i] * 0.65 + current[i + 1] * 0.35;
    blended[i] = Number((neighborAvg * (1 - liftWeight) + monotonicPoint * liftWeight).toFixed(6));
  }
  blended[current.length - 1] = monotonicPoint;
  return blended;
}

/**
 * Light 2-pass smoothing kernel on interior control points (keeps endpoints exact)
 * so the vein curve never develops jagged kinks or staircase ripples.
 */
function smoothInteriorY(ys: number[]): number[] {
  if (ys.length <= 3) return ys;
  let cur = ys.slice();
  for (let pass = 0; pass < 2; pass += 1) {
    const next = cur.slice();
    for (let i = 1; i < cur.length - 1; i += 1) {
      next[i] = cur[i - 1] * 0.25 + cur[i] * 0.5 + cur[i + 1] * 0.25;
    }
    cur = next;
  }
  return cur;
}

/**
 * Subsamples dense histories into 9 well-spaced knots and fits a C1-continuous
 * Fritsch-Carlson monotone cubic spline (zero horizontal-step wobble, zero overshoot).
 */
export function buildPoolChartLinePath(values: readonly number[], roundProgress?: number | null): string {
  if (values.length < 2) return EMPTY_POOL_BASELINE_PATH;

  const maxValue = Math.max(...values);
  if (!Number.isFinite(maxValue) || maxValue <= 0) {
    return EMPTY_POOL_BASELINE_PATH;
  }

  const minValue = Math.min(...values);
  const valueRange = maxValue - minValue;

  if (valueRange < MIN_VISIBLE_DELTA) {
    // Steady funded pool: draw a smooth, monotonic plateau curve anchored to pool scale and round progress.
    const clampedProgress = clampUnitInterval(roundProgress);
    const poolRatio = maxValue / (maxValue + 40);
    const progressLift = clampedProgress !== null ? 0.08 * clampedProgress : 0;
    const normalizedHeight = Math.min(0.95, 0.36 + 0.52 * poolRatio + progressLift);
    const steadyY = LOW_Y - normalizedHeight * Y_RANGE;
    const entryY = Math.min(LOW_Y, steadyY + (0.14 + 0.08 * (1 - poolRatio)) * Y_RANGE);
    const shoulderY = steadyY + (entryY - steadyY) * 0.26;
    return `M 0,${formatCoord(entryY)} C 26,${formatCoord(entryY)} 42,${formatCoord(shoulderY)} 64,${formatCoord(shoulderY)} C 80,${formatCoord(steadyY)} 90,${formatCoord(steadyY)} 100,${formatCoord(steadyY)}`;
  }

  // Downsample to 9 clean spline knots so the curve stays fluid and organic
  const knotCount = Math.min(values.length, 9);
  const xs: number[] = [];
  const rawYs: number[] = [];
  for (let k = 0; k < knotCount; k += 1) {
    const t = k / (knotCount - 1);
    const exactIdx = t * (values.length - 1);
    const lo = Math.floor(exactIdx);
    const hi = Math.min(values.length - 1, lo + 1);
    const frac = exactIdx - lo;
    const interpolatedVal = (values[lo] ?? 0) * (1 - frac) + (values[hi] ?? 0) * frac;
    xs.push(t * VIEWBOX_WIDTH);
    rawYs.push(LOW_Y - (Math.max(0, interpolatedVal) / maxValue) * Y_RANGE);
  }
  const ys = smoothInteriorY(rawYs);

  // Fritsch-Carlson monotone cubic Hermite tangents for silky C1 continuity
  const n = knotCount;
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    slopes.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  }
  const tangents = new Array<number>(n).fill(0);
  tangents[0] = slopes[0] ?? 0;
  tangents[n - 1] = slopes[n - 2] ?? 0;
  for (let i = 1; i < n - 1; i += 1) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (slopes[i - 1] + slopes[i]) * 0.5;
    }
  }
  // Clamp tangent magnitudes to guarantee zero overshoot
  for (let i = 0; i < n - 1; i += 1) {
    const d = slopes[i];
    if (Math.abs(d) < 1e-6) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / d;
      const b = tangents[i + 1] / d;
      const h = Math.hypot(a, b);
      if (h > 3) {
        const s = 3 / h;
        tangents[i] = s * a * d;
        tangents[i + 1] = s * b * d;
      }
    }
  }

  let path = `M ${formatCoord(xs[0])},${formatCoord(ys[0])}`;
  for (let i = 0; i < n - 1; i += 1) {
    const dx = xs[i + 1] - xs[i];
    const cp1x = formatCoord(xs[i] + dx / 3);
    const cp1y = formatCoord(ys[i] + (tangents[i] * dx) / 3);
    const cp2x = formatCoord(xs[i + 1] - dx / 3);
    const cp2y = formatCoord(ys[i + 1] - (tangents[i + 1] * dx) / 3);
    path += ` C ${cp1x},${cp1y} ${cp2x},${cp2y} ${formatCoord(xs[i + 1])},${formatCoord(ys[i + 1])}`;
  }
  return path;
}

/**
 * Manages real-time chart data for the total pool visualization with
 * smooth 60fps interpolation whenever the pool updates (0% idle CPU).
 */
export function useChartData(
  realTotalStaked: number,
  isPageVisible = true,
  epochKey: string | number | bigint | null = null,
  roundProgress?: number | null,
  reducedMotion?: boolean,
) {
  const normalizedEpochKey = epochKey == null ? "unknown" : String(epochKey);
  const [chartData, setChartData] = useState<number[]>(() => buildRoundHistory(realTotalStaked, roundProgress));
  const [renderedData, setRenderedData] = useState<number[]>(() => buildRoundHistory(realTotalStaked, roundProgress));
  const epochKeyRef = useRef(normalizedEpochKey);
  const roundProgressRef = useRef(roundProgress);
  const lastPositiveTotalRef = useRef(normalizePositiveValue(realTotalStaked));
  const renderedDataRef = useRef<number[]>(renderedData);

  roundProgressRef.current = roundProgress;

  useEffect(() => {
    const normalizedTotal = normalizePositiveValue(realTotalStaked);
    if (normalizedTotal > 0) {
      lastPositiveTotalRef.current = normalizedTotal;
    }
  }, [realTotalStaked]);

  // The chart is scoped to the current round. A new epoch starts a fresh live trace.
  useEffect(() => {
    if (epochKeyRef.current === normalizedEpochKey) return;
    epochKeyRef.current = normalizedEpochKey;
    lastPositiveTotalRef.current = 0;
    setChartData(buildEmptyRoundHistory());
  }, [normalizedEpochKey]);

  // Update the trace smoothly ONLY when real pool stakes change (no periodic timer jitter).
  useEffect(() => {
    setChartData((prev) => pushHistoryPoint(prev, realTotalStaked, roundProgressRef.current));
  }, [realTotalStaked]);

  const targetChartData = useMemo(
    () =>
      normalizeHistory(
        chartData,
        normalizePositiveValue(realTotalStaked) > 0 ? realTotalStaked : lastPositiveTotalRef.current,
        roundProgress,
      ),
    [chartData, realTotalStaked, roundProgress],
  );

  // Smoothly interpolate renderedData toward targetChartData at <=20fps on change, then stop.
  useEffect(() => {
    const isReducedMotion =
      reducedMotion === true ||
      (typeof document !== "undefined" && document.documentElement.dataset.motion === "reduced");
    if (typeof window === "undefined" || !isPageVisible || isReducedMotion) {
      renderedDataRef.current = targetChartData;
      setRenderedData(targetChartData);
      return;
    }

    const startValues = renderedDataRef.current;
    if (startValues.length !== targetChartData.length) {
      renderedDataRef.current = targetChartData;
      setRenderedData(targetChartData);
      return;
    }

    let maxTarget = 1;
    for (let i = 0; i < targetChartData.length; i += 1) {
      if (targetChartData[i] > maxTarget) maxTarget = targetChartData[i];
      if (startValues[i] > maxTarget) maxTarget = startValues[i];
    }

    let hasDiff = false;
    for (let i = 0; i < targetChartData.length; i += 1) {
      if (Math.abs(targetChartData[i] - startValues[i]) / maxTarget > INTERP_EPSILON) {
        hasDiff = true;
        break;
      }
    }
    if (!hasDiff) return;

    let rafId = 0;
    let lastTime = performance.now();
    let lastPaintTime = lastTime;
    const current = startValues.slice();

    const step = (now: number) => {
      if (now - lastPaintTime < INTERP_FRAME_MIN_MS) {
        rafId = window.requestAnimationFrame(step);
        return;
      }
      const dt = Math.min(120, Math.max(4, now - lastTime));
      lastTime = now;
      lastPaintTime = now;
      const alpha = 1 - Math.exp(-dt / INTERP_TAU_MS);
      let maxDelta = 0;

      for (let i = 0; i < current.length; i += 1) {
        const diff = targetChartData[i] - current[i];
        current[i] += diff * alpha;
        const rel = Math.abs(targetChartData[i] - current[i]) / maxTarget;
        if (rel > maxDelta) maxDelta = rel;
      }

      if (maxDelta <= INTERP_EPSILON) {
        renderedDataRef.current = targetChartData;
        setRenderedData(targetChartData);
        return;
      }

      const frameCopy = current.slice();
      renderedDataRef.current = frameCopy;
      setRenderedData(frameCopy);
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [targetChartData, isPageVisible, reducedMotion]);

  const linePath = useMemo(
    () => buildPoolChartLinePath(renderedData, roundProgress),
    [renderedData, roundProgress],
  );

  return useMemo(() => ({ chartData, linePath }), [chartData, linePath]);
}

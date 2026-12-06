"use client";

import React from "react";
import { UI_ASSETS } from "../../../config/uiAssets";
import { useChartData } from "../../hooks/useChartData";
import { formatCompactTokenDisplay } from "../../lib/compactNumber";
import { RasterLayer } from "../ui/RasterAsset";

const EMPTY_POOL_LINE_PATH = "M 1,57 C 14,57 14,56 27,56 C 40,56 40,57 53,57 C 66,57 66,55 79,55 C 90,55 90,56 99,56";

interface HeaderPoolChartProps {
  className?: string;
  coldBootDefaults?: boolean;
  hideMuteButton?: boolean;
  hydrated?: boolean;
  isPageVisible?: boolean;
  linePath: string;
  liveStateReady?: boolean;
  muted: boolean;
  onToggleMute: () => void;
  realTotalStaked: number;
  reducedMotion?: boolean;
  rolloverAmount: number;
  visualEpoch?: string | null;
}

function parseSparklineBounds(path: string): {
  areaPath: string;
  endPoint: { x: number; y: number } | null;
} {
  const startMatch = path.match(/^\s*M\s*(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)/i);
  const endMatch = path.match(/(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)\s*$/);
  if (!startMatch || !endMatch) {
    return { areaPath: "", endPoint: null };
  }
  const startX = Number(startMatch[1]);
  const endX = Number(endMatch[1]);
  const endY = Number(endMatch[2]);
  if (!Number.isFinite(startX) || !Number.isFinite(endX) || !Number.isFinite(endY)) {
    return { areaPath: "", endPoint: null };
  }
  const clampedX = Math.min(100, Math.max(0, endX));
  const clampedY = Math.min(100, Math.max(0, endY));
  return {
    areaPath: `${path} L ${endX},100 L ${startX},100 Z`,
    endPoint: { x: clampedX, y: clampedY },
  };
}

export const HeaderPoolChart = React.memo(function HeaderPoolChart({
  className,
  coldBootDefaults = false,
  hideMuteButton = false,
  hydrated = false,
  isPageVisible = true,
  linePath,
  liveStateReady = true,
  muted,
  onToggleMute,
  realTotalStaked,
  reducedMotion = false,
  rolloverAmount,
  visualEpoch = null,
}: HeaderPoolChartProps) {
  const internalChart = useChartData(realTotalStaked, isPageVisible && !linePath, visualEpoch);
  const effectiveLinePath = linePath || internalChart.linePath;
  const chartId = React.useId().replace(/:/g, "");
  const previousTotalRef = React.useRef(realTotalStaked);
  const lastVisibleLinePathRef = React.useRef("");
  const [depositPulseActive, setDepositPulseActive] = React.useState(false);
  const chartStrokeId = `${chartId}-chart-stroke`;
  const chartGlowId = `${chartId}-chart-glow`;
  const chartCoreId = `${chartId}-chart-core`;
  const chartAreaId = `${chartId}-chart-area`;
  const chartFadeVId = `${chartId}-chart-fade-v`;
  const chartFadeHId = `${chartId}-chart-fade-h`;
  const chartMaskVId = `${chartId}-chart-mask-v`;
  const chartMaskHId = `${chartId}-chart-mask-h`;
  const chartBlurId = `${chartId}-chart-blur`;
  const hasPoolValue = realTotalStaked > 0;
  const displayRolloverAmount =
    rolloverAmount > 0
      ? rolloverAmount
      : !liveStateReady && coldBootDefaults && realTotalStaked > 0
        ? realTotalStaked
        : 0;
  const totalPoolDisplay = formatCompactTokenDisplay(realTotalStaked, { decimals: 2 });
  const rolloverDisplay = formatCompactTokenDisplay(displayRolloverAmount, { decimals: 2 });
  const fallbackLinePath = realTotalStaked > 0
    ? "M 1,84 C 14,82 18,60 30,65 C 42,70 50,30 64,38 C 76,45 84,26 99,16"
    : EMPTY_POOL_LINE_PATH;
  const visibleLinePath = hydrated ? (effectiveLinePath || fallbackLinePath) : fallbackLinePath;
  const stableLinePath = visibleLinePath || lastVisibleLinePathRef.current;
  const { areaPath, endPoint } = React.useMemo(
    () => parseSparklineBounds(stableLinePath),
    [stableLinePath],
  );

  React.useEffect(() => {
    if (visibleLinePath) {
      lastVisibleLinePathRef.current = visibleLinePath;
    }
  }, [visibleLinePath]);

  React.useEffect(() => {
    const previous = previousTotalRef.current;
    previousTotalRef.current = realTotalStaked;
    if (realTotalStaked <= previous) return;

    setDepositPulseActive(true);
    const timeoutId = window.setTimeout(() => setDepositPulseActive(false), 1200);
    return () => window.clearTimeout(timeoutId);
  }, [realTotalStaked]);

  return (
    <div className={`pool-vault-panel min-[900px]:col-span-5 min-[900px]:min-h-[5.25rem] relative border-0 bg-transparent overflow-visible min-h-[4.4rem] sm:min-h-[4.8rem] drop-shadow-[0_8px_14px_rgba(0,0,0,0.68)]${className ? ` ${className}` : ""}`}>
      <RasterLayer src={UI_ASSETS.header.panelStone} fit="fill" />
      <div className="pointer-events-none relative z-20 flex h-full w-[8.85rem] min-w-0 flex-col justify-center gap-0.5 py-2 pl-5 pr-1 sm:w-[9.5rem] sm:py-2.5">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1">
            <span className="lore-display text-[11px] font-semibold tracking-[0.03em] text-[#dfd4c3] leading-none">
              Total pool
            </span>
            <span className="lore-display text-[11px] font-bold text-amber-200 leading-none">
              LINEA
            </span>
          </div>
          <div
            data-testid="header-total-pool-value"
            className="lore-hud-number lore-stone-text mt-1 min-w-0 max-w-full truncate text-[20px] font-bold leading-none text-[#fff8ec] sm:text-[1.42rem]"
            title={liveStateReady || coldBootDefaults ? `${totalPoolDisplay.full} LINEA` : undefined}
          >
            {liveStateReady || coldBootDefaults ? (
              <>{totalPoolDisplay.compact}</>
            ) : (
              <span className="inline-flex items-center">
                <span className="inline-block h-4 w-20 rounded bg-white/10 animate-pulse" />
              </span>
            )}
          </div>
        </div>

        {displayRolloverAmount > 0 && (
          <div className="flex min-w-0 items-baseline gap-1">
            <span className="shrink-0 text-[10.5px] font-semibold text-emerald-200 leading-none">
              Rollover
            </span>
            <span
              data-testid="header-rollover-value"
              className="lore-hud-number min-w-0 max-w-full truncate text-[11.5px] font-bold leading-none text-emerald-300"
              title={`Rollover +${rolloverDisplay.full} LINEA`}
            >
              +{rolloverDisplay.compact}
            </span>
          </div>
        )}
      </div>

      {/* Kintsugi gold-to-turquoise ore vein chart nested in a carved dark-basalt recess */}
      <div
        className={`absolute inset-y-2.5 left-[8.85rem] z-10 sm:left-[9.5rem] ${hideMuteButton ? "right-4" : "right-10 min-[900px]:right-11"}`}
        data-testid="header-pool-chart-visual"
        data-empty-pool={hasPoolValue ? "false" : "true"}
        role="img"
        aria-label={hasPoolValue ? "Pool activity chart" : "Pool chart empty state"}
      >
        <div className="relative h-full w-full overflow-hidden rounded-[10px] border border-[#3c414b]/60 bg-[#111317]/82 shadow-[inset_0_2px_9px_rgba(0,0,0,0.88),inset_0_-1px_0_rgba(232,191,106,0.14),0_1px_0_rgba(255,255,255,0.04)]">
          {stableLinePath && (
            <div className="absolute inset-y-1.5 left-1.5 right-3 z-10 overflow-visible">
              <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
                <defs>
                  <linearGradient id={chartStrokeId} x1="0%" y1="0%" x2="100%" y2="0%">
                    {hasPoolValue ? (
                      <>
                        <stop offset="0%" stopColor="#b57f32" />
                        <stop offset="28%" stopColor="#ecc372" />
                        <stop offset="50%" stopColor="#d7c98f" />
                        <stop offset="74%" stopColor="#52d9de" />
                        <stop offset="100%" stopColor="#b8f8ff" />
                      </>
                    ) : (
                      <>
                        <stop offset="0%" stopColor="#6f6250" />
                        <stop offset="60%" stopColor="#9c896d" />
                        <stop offset="100%" stopColor="#c9b492" />
                      </>
                    )}
                  </linearGradient>

                  <linearGradient id={chartCoreId} x1="0%" y1="0%" x2="100%" y2="0%">
                    {hasPoolValue ? (
                      <>
                        <stop offset="0%" stopColor="#ffe5a3" stopOpacity="0.45" />
                        <stop offset="45%" stopColor="#fff4cf" stopOpacity="0.72" />
                        <stop offset="100%" stopColor="#e8feff" stopOpacity="0.92" />
                      </>
                    ) : (
                      <>
                        <stop offset="0%" stopColor="#e6d6bc" stopOpacity="0.25" />
                        <stop offset="100%" stopColor="#f3e6d0" stopOpacity="0.45" />
                      </>
                    )}
                  </linearGradient>

                  <linearGradient id={chartGlowId} x1="0%" y1="0%" x2="100%" y2="0%">
                    {hasPoolValue ? (
                      <>
                        <stop offset="0%" stopColor="#d49c45" stopOpacity="0.34" />
                        <stop offset="45%" stopColor="#d8b45c" stopOpacity="0.30" />
                        <stop offset="72%" stopColor="#38d5df" stopOpacity="0.44" />
                        <stop offset="100%" stopColor="#67f3ff" stopOpacity={depositPulseActive ? "0.62" : "0.48"} />
                      </>
                    ) : (
                      <>
                        <stop offset="0%" stopColor="#8f7c62" stopOpacity="0.16" />
                        <stop offset="100%" stopColor="#b8a282" stopOpacity="0.22" />
                      </>
                    )}
                  </linearGradient>

                  <linearGradient id={chartAreaId} x1="0%" y1="0%" x2="100%" y2="0%">
                    {hasPoolValue ? (
                      <>
                        <stop offset="0%" stopColor="#c78e3c" stopOpacity="0.36" />
                        <stop offset="36%" stopColor="#d8aa54" stopOpacity="0.34" />
                        <stop offset="62%" stopColor="#32b8c4" stopOpacity="0.46" />
                        <stop offset="100%" stopColor="#4ee7f0" stopOpacity={depositPulseActive ? "0.78" : "0.62"} />
                      </>
                    ) : (
                      <>
                        <stop offset="0%" stopColor="#7a6c58" stopOpacity="0.14" />
                        <stop offset="100%" stopColor="#9c8b74" stopOpacity="0.22" />
                      </>
                    )}
                  </linearGradient>

                  <linearGradient id={chartFadeVId} x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="white" stopOpacity="0.96" />
                    <stop offset="52%" stopColor="white" stopOpacity="0.52" />
                    <stop offset="86%" stopColor="white" stopOpacity="0.1" />
                    <stop offset="100%" stopColor="white" stopOpacity="0" />
                  </linearGradient>

                  <linearGradient id={chartFadeHId} x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="white" stopOpacity="0.14" />
                    <stop offset="18%" stopColor="white" stopOpacity="0.95" />
                    <stop offset="86%" stopColor="white" stopOpacity="1" />
                    <stop offset="97%" stopColor="white" stopOpacity="0.58" />
                    <stop offset="100%" stopColor="white" stopOpacity="0" />
                  </linearGradient>

                  <mask id={chartMaskVId} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
                    <rect x="0" y="0" width="100" height="100" fill={`url(#${chartFadeVId})`} />
                  </mask>

                  <mask id={chartMaskHId} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
                    <rect x="0" y="0" width="100" height="100" fill={`url(#${chartFadeHId})`} />
                  </mask>

                  <filter id={chartBlurId} x="-10%" y="-15%" width="120%" height="135%">
                    <feGaussianBlur stdDeviation="2.6" />
                  </filter>
                </defs>

                {/* Subtle engraved stone depth hairlines */}
                <g stroke="rgba(229,184,100,0.085)" strokeWidth="0.75" vectorEffect="non-scaling-stroke">
                  <line x1="0" y1="24" x2="100" y2="24" />
                  <line x1="0" y1="52" x2="100" y2="52" />
                  <line x1="0" y1="80" x2="100" y2="80" />
                </g>

                {/* Soft diffused mist drifting into the stone recess (no harsh box edges) */}
                {areaPath && (
                  <g mask={`url(#${chartMaskHId})`}>
                    <path
                      d={areaPath}
                      fill={`url(#${chartAreaId})`}
                      mask={`url(#${chartMaskVId})`}
                      filter={`url(#${chartBlurId})`}
                      opacity="0.78"
                      className="transition-opacity duration-300"
                    />
                    <path
                      d={areaPath}
                      fill={`url(#${chartAreaId})`}
                      mask={`url(#${chartMaskVId})`}
                      opacity="0.56"
                      className="transition-opacity duration-300"
                    />
                  </g>
                )}

                {/* Outer luminous gold-to-turquoise vein aura */}
                <path
                  d={stableLinePath}
                  fill="none"
                  stroke={`url(#${chartGlowId})`}
                  strokeWidth="6.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />

                {/* Main burnished gold -> icy turquoise kintsugi vein */}
                <path
                  data-testid="header-pool-chart-line"
                  d={stableLinePath}
                  fill="none"
                  stroke={`url(#${chartStrokeId})`}
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                  className="transition-opacity duration-300"
                />

                {/* Razor-thin specular metallic highlight along the vein ridge */}
                <path
                  d={stableLinePath}
                  fill="none"
                  stroke={`url(#${chartCoreId})`}
                  strokeWidth="0.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>

              {/* Faceted turquoise diamond crystal in a sculpted antique-gold halo ring */}
              {endPoint && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                  style={{ left: `${endPoint.x}%`, top: `${endPoint.y}%` }}
                >
                  {!reducedMotion && depositPulseActive && (
                    <span className="absolute -inset-1.5 rounded-full animate-ping bg-cyan-300/45" />
                  )}
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    className={
                      hasPoolValue
                        ? "drop-shadow-[0_0_6px_rgba(78,231,240,0.8)]"
                        : "drop-shadow-[0_0_4px_rgba(214,180,120,0.45)]"
                    }
                  >
                    {/* Sculpted antique-gold halo ring + 4 cardinal crown ticks */}
                    <circle
                      cx="12"
                      cy="12"
                      r="8.4"
                      stroke={hasPoolValue ? "#e8bf6a" : "#9c896d"}
                      strokeWidth="1.25"
                      strokeOpacity="0.88"
                    />
                    <path
                      d="M12 1.8 L13.1 3.7 L10.9 3.7 Z M12 22.2 L13.1 20.3 L10.9 20.3 Z M1.8 12 L3.7 10.9 L3.7 13.1 Z M22.2 12 L20.3 10.9 L20.3 13.1 Z"
                      fill={hasPoolValue ? "#f6d78a" : "#b5a080"}
                    />
                    {/* Faceted crystal diamond gem */}
                    <polygon
                      points="12,5.6 17.2,12 12,18.4 6.8,12"
                      fill={hasPoolValue ? "#2bc5d4" : "#8b7a62"}
                      stroke={hasPoolValue ? "#d6fcff" : "#e3d3b8"}
                      strokeWidth="0.9"
                    />
                    <polygon
                      points="12,5.6 17.2,12 12,12"
                      fill={hasPoolValue ? "#b9fbff" : "#d8c7ab"}
                      fillOpacity="0.92"
                    />
                    <polygon
                      points="12,5.6 6.8,12 12,12"
                      fill={hasPoolValue ? "#5ce6f0" : "#b29f83"}
                      fillOpacity="0.88"
                    />
                    <polygon
                      points="12,18.4 17.2,12 12,12"
                      fill={hasPoolValue ? "#137f92" : "#665845"}
                      fillOpacity="0.9"
                    />
                  </svg>
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {!hideMuteButton && (
        <button
          type="button"
          onClick={onToggleMute}
          className={`absolute right-2.5 top-2 min-[900px]:right-4 min-[900px]:top-2.5 z-30 inline-flex min-h-11 min-w-11 min-[900px]:min-h-8 min-[900px]:min-w-8 min-[900px]:h-8 min-[900px]:w-8 items-center justify-center rounded-lg border border-transparent bg-transparent p-0 transition-colors duration-150 hover:bg-[#23262c]/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 ${
            muted
              ? "text-[#cbbda9] hover:text-[#f3ece1]"
              : "text-amber-200 hover:text-[#fff8ec]"
          }`}
          title={muted ? "Unmute sounds" : "Mute sounds"}
          aria-label={muted ? "Unmute sounds" : "Mute sounds"}
          aria-pressed={!muted}
        >
          {muted ? (
            <svg className="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
            </svg>
          ) : (
            <svg className="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
            </svg>
          )}
        </button>
      )}
    </div>
  );
});

"use client";

import React, { useEffect, useId, useMemo, useState } from "react";
import { UI_ASSETS } from "../../../config/uiAssets";
import type { JackpotHistoryEntry } from "../../hooks/useJackpotHistory";
import { formatCompactTokenDisplay } from "../../lib/compactNumber";
import { getJackpotVisualTheme, type JackpotVisualKind } from "../../lib/jackpotVisualTheme";
import { RasterIcon, RasterLayer } from "../ui/RasterAsset";
import { OdometerNumber } from "../OdometerNumber";
import type { JackpotDisplayInfo } from "./types";

const JACKPOT_NOTICE_MS = 30 * 60 * 1000;
const ROUND_FORMATTER = new Intl.NumberFormat("en-US");

interface JackpotWindowInfo {
  pct: number | null;
  activeRounds?: number;
  leftLabel: string;
}

interface HeaderJackpotsProps {
  jackpotInfo: JackpotDisplayInfo;
  historyReady: boolean;
  initialNowMs: number;
  isPageVisible: boolean;
  jackpotHistory: JackpotHistoryEntry[];
  reducedMotion?: boolean;
}

interface JackpotCardProps {
  kind: Extract<JackpotVisualKind, "daily" | "weekly">;
  poolAmount: number;
  awardedEpoch: string | null;
  awardedThisWindow: boolean;
  visibleUntil: number;
  nowMs: number;
  window: JackpotWindowInfo;
  reducedMotion?: boolean;
}

function JackpotCard({
  kind,
  poolAmount,
  awardedEpoch,
  awardedThisWindow,
  visibleUntil,
  nowMs,
  window,
  reducedMotion = false,
}: JackpotCardProps) {
  const theme = getJackpotVisualTheme(kind);
  const isAwardLive = Boolean(nowMs < visibleUntil && awardedEpoch);
  const isAwardedWindow = Boolean(awardedThisWindow && awardedEpoch);
  const meterPct = isAwardedWindow ? 0 : window.pct;
  const poolDisplay = formatCompactTokenDisplay(poolAmount, { decimals: 2 });
  const metricLabel = isAwardedWindow ? "Status" : "Pool";
  const metricValue = isAwardedWindow ? "AWARDED" : poolDisplay.compact;
  const metricUnit = isAwardedWindow ? `#${awardedEpoch}` : "LINEA";
  const metricTitle = isAwardedWindow
    ? `${metricValue} ${metricUnit}`
    : `${poolDisplay.full} ${metricUnit}`;

  const bannerAsset = kind === "daily" ? UI_ASSETS.header.bannerForge : UI_ASSETS.header.bannerMoon;
  const isForge = kind === "daily";
  const compactWindow = "VOL-WEIGHTED";
  const extendedWindow = isForge ? "· 1/60 CAP" : "· 1/60 CAP";
  const clampedPct = meterPct === null ? null : clampMeterPct(meterPct);
  const progressTitle = isAwardedWindow ? `Next in ${window.leftLabel}` : window.leftLabel;

  return (
    <div className={`jackpot-vault-card ${theme.card.vaultClass} relative overflow-visible border-0 bg-transparent group transition-transform duration-200 ease-out [@media(hover:hover)_and_(pointer:fine)]:hover:-translate-y-0.5`}>
      <div className="pointer-events-none absolute inset-0 overflow-visible">
        <RasterLayer src={bannerAsset} fit="fill" />
      </div>
      {isAwardLive && (
        <div className="absolute inset-0 z-20 pointer-events-none">
          <div className={`absolute inset-0 ${theme.card.pulseClass} opacity-70`} />
        </div>
      )}
      <div className="relative z-30 flex min-h-[2.65rem] items-center gap-1.5 px-4 py-1 sm:min-h-[5.45rem] sm:gap-2.5 sm:pl-3 sm:pr-4 sm:py-2.5">
        {/* LEFT - Crest with integrated shield-groove / moon-ring progress */}
        <div className="hidden sm:block -ml-2.5 -my-2.5 shrink-0 sm:-ml-3 transition-transform duration-200 ease-out [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-[1.03]">
          {isForge ? (
            <DailyJackpotIcon meterPct={meterPct} isAwardedWindow={isAwardedWindow} />
          ) : (
            <WeeklyJackpotIcon meterPct={meterPct} isAwardedWindow={isAwardedWindow} />
          )}
        </div>

        {/* CENTER - Pure, spacious 2-line royal hero typography (no flat bar clutter) */}
        <div className="min-w-0 flex-1 flex flex-col items-center justify-center text-center sm:px-0.5">
          <div className="flex max-w-full items-center justify-center gap-1 leading-none">
            <h3 className={`lore-display lore-stone-text shrink-0 whitespace-nowrap text-[10.5px] sm:text-[11px] xl:text-[12px] font-bold uppercase tracking-[0.05em] xl:tracking-[0.08em] ${theme.card.titleClass}`}>
              {theme.cardTitle}
            </h3>
            <span aria-hidden="true" className="hidden sm:inline text-[11px] text-[#cbbda9]/55">&middot;</span>
            <span className={`lore-display hidden sm:inline shrink-0 whitespace-nowrap text-[11px] font-semibold uppercase tracking-[0.04em] ${theme.card.labelClass}`}>
              {compactWindow}
              <span className="hidden 2xl:inline"> {extendedWindow}</span>
            </span>
          </div>

          <div className="mt-0.5 sm:mt-1 flex min-w-0 max-w-full items-baseline justify-center gap-1 xl:gap-1.5">
            <span className="sr-only">{metricLabel}</span>
            <span
              data-testid={`jackpot-${kind}-metric`}
              className={`lore-nums lore-stone-text min-w-0 max-w-full truncate font-extrabold tabular-nums leading-none ${
                isAwardedWindow
                  ? "text-xs sm:text-sm tracking-[0.05em]"
                  : "text-[0.86rem] sm:text-[1.32rem] xl:text-[1.48rem] 2xl:text-[1.64rem]"
              } ${
                isForge
                  ? "text-[#fff5dd] [text-shadow:0_2px_6px_rgba(0,0,0,0.92),0_0_16px_rgba(245,158,11,0.42)]"
                  : "text-[#f7f2ff] [text-shadow:0_2px_6px_rgba(0,0,0,0.92),0_0_16px_rgba(192,132,252,0.46)]"
              }`}
              title={metricTitle}
            >
              <OdometerNumber
                value={metricValue}
                tone={isForge ? "gold" : "violet"}
                reducedMotion={reducedMotion || isAwardedWindow}
              />
            </span>
            <span
              className={`lore-display shrink-0 text-[9.5px] sm:text-[11px] xl:text-[12px] font-bold uppercase tracking-[0.04em] xl:tracking-[0.05em] leading-none ${
                isForge ? "text-amber-200/95" : "text-purple-200/95"
              }`}
            >
              {metricUnit}
            </span>
          </div>
        </div>

        {/* RIGHT - Sculpted 3D Alchemical Molten Vial (Forge Core) / Celestial Nebula Astrolabe (Moon Vault) */}
        <JackpotRelicVessel
          kind={kind}
          isAwardedWindow={isAwardedWindow}
          pct={clampedPct}
          activeRounds={window.activeRounds}
          title={progressTitle}
        />
      </div>
    </div>
  );
}

function JackpotRelicVessel({
  kind,
  isAwardedWindow,
  pct,
  activeRounds,
  title,
}: {
  kind: Extract<JackpotVisualKind, "daily" | "weekly">;
  isAwardedWindow: boolean;
  pct: number | null;
  activeRounds?: number;
  title: string;
}) {
  const uid = useId().replace(/:/g, "");
  const isForge = kind === "daily";
  const isVolumeWeightedMode = pct === null && !isAwardedWindow;
  const effectivePct = isAwardedWindow ? 0 : isVolumeWeightedMode ? 100 : (pct ?? 0);
  const label = isAwardedWindow
    ? "WON"
    : isVolumeWeightedMode
      ? (activeRounds != null ? `${ROUND_FORMATTER.format(activeRounds)} RND` : "VOL")
      : `${Math.round(effectivePct)}%`;
  const vesselSrc = isForge ? UI_ASSETS.header.vesselForge : UI_ASSETS.header.vesselMoon;

  // Map 0..100% cleanly across the visible liquid/nebula chamber of each hand-painted sprite;
  // in V11 volume-weighted mode open to 0% top inset so the relic radiates without implying a pity bar.
  const chamberTop = isForge ? 24 : 12;
  const chamberBottom = isForge ? 92 : 88;
  const fillTopPct =
    effectivePct <= 0
      ? 100
      : effectivePct >= 99.5
        ? 0
        : Number((chamberBottom - ((chamberBottom - chamberTop) * effectivePct) / 100).toFixed(2));
  const showMeniscus = !isAwardedWindow && !isVolumeWeightedMode && effectivePct > 4 && effectivePct < 96;

  // Radial progress ring around the recessed metallic socket (r=27 -> circumference ~169.65)
  const ringRadius = 27;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - effectivePct / 100);

  return (
    <div
      className="relative -mr-0.5 hidden sm:flex h-[2.6rem] w-[2.6rem] xl:h-[3.05rem] xl:w-[3.05rem] 2xl:h-[3.25rem] 2xl:w-[3.25rem] shrink-0 items-center justify-center"
      title={title}
      aria-label={
        isVolumeWeightedMode
          ? `${isForge ? "Forge Core" : "Moon Vault"}: ${title}`
          : `${isForge ? "Forge Core" : "Moon Vault"} window: ${Math.round(effectivePct)}% (${title})`
      }
    >
      {/* Recessed circular dark-basalt relic socket with live radial charge ring */}
      <div
        className={`relative flex h-full w-full items-center justify-center rounded-full border ${
          isForge
            ? "border-[#8f6c3a]/70 bg-radial from-[#26180d] via-[#15100c] to-[#0b0908]"
            : "border-[#8f9cb3]/65 bg-radial from-[#1e1730] via-[#12101d] to-[#090810]"
        } shadow-[inset_0_3px_7px_rgba(0,0,0,0.88),0_3px_8px_rgba(0,0,0,0.72)]`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 60 60"
          fill="none"
          className="pointer-events-none absolute -inset-[2px] z-20 h-[calc(100%+4px)] w-[calc(100%+4px)] -rotate-90 overflow-visible"
        >
          <defs>
            <linearGradient id={`${uid}-ring`} x1="0%" y1="0%" x2="100%" y2="100%">
              {isForge ? (
                <>
                  <stop offset="0%" stopColor="#fef08a" />
                  <stop offset="55%" stopColor="#f59e0b" />
                  <stop offset="100%" stopColor="#ea580c" />
                </>
              ) : (
                <>
                  <stop offset="0%" stopColor="#67e8f9" />
                  <stop offset="50%" stopColor="#c084fc" />
                  <stop offset="100%" stopColor="#7c3aed" />
                </>
              )}
            </linearGradient>
          </defs>
          <circle
            cx="30"
            cy="30"
            r={ringRadius}
            stroke={isForge ? "rgba(180,126,52,0.22)" : "rgba(167,139,250,0.22)"}
            strokeWidth="2.4"
          />
          {effectivePct > 0 && !isVolumeWeightedMode && (
            <circle
              cx="30"
              cy="30"
              r={ringRadius}
              stroke={`url(#${uid}-ring)`}
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringOffset}
              className="transition-[stroke-dashoffset] duration-500 ease-out"
            />
          )}
        </svg>

        {/* Hand-painted 3D relic sprite: darkened smoked-glass base + rising full-radiance fill */}
        <div className="relative h-[86%] w-[86%] transition-transform duration-300 group-hover:scale-[1.05]">
          {/* Base darkened uncharged glass flask / shadowed silver astrolabe */}
          <RasterIcon
            src={vesselSrc}
            alt=""
            className="h-full w-full object-contain opacity-82 brightness-[0.56] saturate-[0.38] contrast-115"
          />

          {/* Live rising vivid hand-painted molten lava / cosmic nebula fill */}
          <div
            className={`pointer-events-none absolute inset-0 transition-opacity duration-500 ease-out ${
              effectivePct > 0 ? "opacity-100" : "opacity-0"
            }`}
            style={{ clipPath: `inset(${fillTopPct}% 0% 0% 0%)` }}
          >
            <RasterIcon
              src={vesselSrc}
              alt=""
              className="h-full w-full object-contain"
            />
          </div>

          {/* Luminous meniscus surface rim inside the glass chamber while charging */}
          {showMeniscus && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-10 transition-transform duration-500 ease-out"
              style={{ transform: `translateY(${fillTopPct}%)` }}
            >
              <span
                className="pointer-events-none absolute inset-x-[16%] top-0 h-[2px] -translate-y-1/2 rounded-full"
                style={{
                  background: isForge
                    ? "linear-gradient(90deg, transparent 0%, #fde68a 30%, #ffffff 50%, #fb923c 72%, transparent 100%)"
                    : "linear-gradient(90deg, transparent 0%, #c4b5fd 28%, #ffffff 50%, #67e8f9 72%, transparent 100%)",
                  boxShadow: isForge
                    ? "0 0 6px rgba(251,191,36,0.9)"
                    : "0 0 6px rgba(103,232,249,0.9)",
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Engraved metallic bottom ribbon nameplate (active rnd / window % / WON) */}
      <span
        className={`pointer-events-none absolute -bottom-1.5 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-md border px-1.5 py-[1.5px] font-extrabold uppercase leading-none shadow-[0_2px_5px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.22)] ${
          isForge
            ? "lore-nums border-[#a77e45]/75 bg-gradient-to-b from-[#2f2012] to-[#170f08] text-[9.5px] xl:text-[10px] tracking-[0.03em] text-amber-100"
            : "lore-nums border-[#8e9ab0]/70 bg-gradient-to-b from-[#242838] to-[#12141f] text-[9.5px] xl:text-[10px] tracking-[0.03em] text-purple-100"
        }`}
      >
        {label}
      </span>
    </div>
  );
}

interface CrestProgressProps {
  meterPct: number | null;
  isAwardedWindow: boolean;
}

function clampMeterPct(meterPct: number): number {
  return Math.max(0, Math.min(100, Number.isFinite(meterPct) ? meterPct : 0));
}

const FORGE_SHIELD_PATH =
  "M 50 16.5 L 78.5 26.5 C 78 54.5 68.5 73.5 50 87.5 C 31.5 73.5 22 54.5 21.5 26.5 Z";

function DailyJackpotIcon({ meterPct, isAwardedWindow }: CrestProgressProps) {
  const gradId = useId();
  const clampedPct = meterPct === null ? 0 : clampMeterPct(meterPct);
  const showProgress = meterPct !== null && !isAwardedWindow && clampedPct > 0;

  return (
    <div className="relative flex h-[4.5rem] w-[4.5rem] sm:h-[5rem] sm:w-[5rem] shrink-0 items-center justify-center">
      <RasterIcon
        src={UI_ASSETS.header.crestForge}
        alt="Surge Jackpot"
        className="h-[4.5rem] w-[4.5rem] sm:h-[5rem] sm:w-[5rem]"
        fallback={
          <span
            aria-hidden="true"
            className="lore-display flex h-12 w-12 items-center justify-center rounded-lg border border-amber-400/40 bg-[#1b1d21] text-sm font-bold text-amber-300"
          >
            FC
          </span>
        }
      />
      <svg
        aria-hidden="true"
        viewBox="0 0 100 100"
        className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fef08a" />
            <stop offset="50%" stopColor="#fbbf24" />
            <stop offset="100%" stopColor="#f97316" />
          </linearGradient>
        </defs>
        <path
          d={FORGE_SHIELD_PATH}
          stroke="rgba(18, 12, 8, 0.72)"
          strokeWidth="3.4"
          strokeLinejoin="round"
          fill="none"
        />
        <path
          d={FORGE_SHIELD_PATH}
          pathLength={100}
          strokeDasharray="100"
          strokeDashoffset={100 - clampedPct}
          stroke={`url(#${gradId})`}
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
          className={`transition-[stroke-dashoffset,opacity] duration-500 ease-out ${showProgress ? "opacity-100" : "opacity-0"}`}
        />
      </svg>
    </div>
  );
}

function WeeklyJackpotIcon({ meterPct, isAwardedWindow }: CrestProgressProps) {
  const gradId = useId();
  const clampedPct = meterPct === null ? 0 : clampMeterPct(meterPct);
  const showProgress = meterPct !== null && !isAwardedWindow && clampedPct > 0;

  return (
    <div className="relative flex h-[4.5rem] w-[4.5rem] sm:h-[5rem] sm:w-[5rem] shrink-0 items-center justify-center">
      <RasterIcon
        src={UI_ASSETS.header.crestMoon}
        alt="Grand Jackpot"
        className="h-[4.5rem] w-[4.5rem] sm:h-[5rem] sm:w-[5rem]"
        fallback={
          <span
            aria-hidden="true"
            className="lore-display flex h-12 w-12 items-center justify-center rounded-lg border border-purple-400/40 bg-[#1b1d21] text-sm font-bold text-purple-300"
          >
            MV
          </span>
        }
      />
      <svg
        aria-hidden="true"
        viewBox="0 0 100 100"
        className="pointer-events-none absolute inset-0 h-full w-full -rotate-90 overflow-visible"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#67e8f9" />
            <stop offset="50%" stopColor="#c084fc" />
            <stop offset="100%" stopColor="#a855f7" />
          </linearGradient>
        </defs>
        <circle
          cx="50"
          cy="50"
          r="28.2"
          stroke="rgba(14, 10, 24, 0.72)"
          strokeWidth="3.4"
          fill="none"
        />
        <circle
          cx="50"
          cy="50"
          r="28.2"
          pathLength={100}
          strokeDasharray="100"
          strokeDashoffset={100 - clampedPct}
          stroke={`url(#${gradId})`}
          strokeWidth="3.2"
          strokeLinecap="round"
          fill="none"
          className={`transition-[stroke-dashoffset,opacity] duration-500 ease-out ${showProgress ? "opacity-100" : "opacity-0"}`}
        />
      </svg>
    </div>
  );
}

export const HeaderJackpots = React.memo(function HeaderJackpots({
  jackpotInfo,
  historyReady,
  initialNowMs,
  isPageVisible,
  jackpotHistory,
  reducedMotion = false,
}: HeaderJackpotsProps) {
  const [nowMs, setNowMs] = useState(() => initialNowMs);

  useEffect(() => {
    if (!isPageVisible) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [isPageVisible]);

  const dailyWindow = useMemo<JackpotWindowInfo>(() => {
    if (jackpotInfo.surgeActiveRounds != null) {
      const rounds = Math.max(0, Math.floor(jackpotInfo.surgeActiveRounds));
      return {
        pct: null,
        activeRounds: rounds,
        leftLabel: `${ROUND_FORMATTER.format(rounds)} active rnd · vol-weighted (EV-capped <=1/60)`,
      };
    }
    // Legacy fallback: V11 stores surgeWindowStart (Unix timestamp seconds >= 1e9), V10 stores UTC day index (< 1e9).
    if (jackpotInfo.lastDailyDay >= 1_000_000_000) {
      const surgeMs = 2 * 3_600_000;
      const startMs = jackpotInfo.lastDailyDay * 1000;
      const elapsed = Math.max(0, nowMs - startMs);
      const leftMs = Math.max(0, startMs + surgeMs - nowMs);
      const h = Math.floor(leftMs / 3_600_000);
      const m = Math.floor((leftMs % 3_600_000) / 60_000);
      return {
        pct: Math.min(100, (elapsed / surgeMs) * 100),
        leftLabel: leftMs === 0 ? "Vol-weighted roll" : `${h}h ${m}m left`,
      };
    }
    const dayMs = 86_400_000;
    const elapsed = nowMs % dayMs;
    const leftMs = dayMs - elapsed;
    const h = Math.floor(leftMs / 3_600_000);
    const m = Math.floor((leftMs % 3_600_000) / 60_000);
    return { pct: (elapsed / dayMs) * 100, leftLabel: `${h}h ${m}m left` };
  }, [nowMs, jackpotInfo.lastDailyDay, jackpotInfo.surgeActiveRounds]);

  const weeklyWindow = useMemo<JackpotWindowInfo>(() => {
    if (jackpotInfo.grandActiveRounds != null) {
      const rounds = Math.max(0, Math.floor(jackpotInfo.grandActiveRounds));
      return {
        pct: null,
        activeRounds: rounds,
        leftLabel: `${ROUND_FORMATTER.format(rounds)} active rnd · vol-weighted (EV-capped <=1/60)`,
      };
    }
    // Legacy fallback: V11 stores grandWindowStart (Unix timestamp seconds >= 1e9, 3-day / 72h window), V10 stores UTC week index.
    if (jackpotInfo.lastWeeklyWeek >= 1_000_000_000) {
      const grandMs = 3 * 86_400_000;
      const startMs = jackpotInfo.lastWeeklyWeek * 1000;
      const elapsed = Math.max(0, nowMs - startMs);
      const leftMs = Math.max(0, startMs + grandMs - nowMs);
      const d = Math.floor(leftMs / 86_400_000);
      const h = Math.floor((leftMs % 86_400_000) / 3_600_000);
      return {
        pct: Math.min(100, (elapsed / grandMs) * 100),
        leftLabel: leftMs === 0 ? "Vol-weighted roll" : `${d}d ${h}h left`,
      };
    }
    const weekMs = 604_800_000;
    const mondayOffsetMs = 3 * 86_400_000;
    const shifted = nowMs + mondayOffsetMs;
    const elapsed = shifted % weekMs;
    const leftMs = weekMs - elapsed;
    const d = Math.floor(leftMs / 86_400_000);
    const h = Math.floor((leftMs % 86_400_000) / 3_600_000);
    return { pct: (elapsed / weekMs) * 100, leftLabel: `${d}d ${h}h left` };
  }, [nowMs, jackpotInfo.lastWeeklyWeek, jackpotInfo.grandActiveRounds]);

  const todayDayIdx = Math.floor(nowMs / 86_400_000);
  const weeklyNowIdx = Math.floor((nowMs + 3 * 86_400_000) / 604_800_000);
  const latestDailyAward = useMemo(
    () =>
      historyReady && jackpotInfo.lastDailyJackpotEpoch
        ? jackpotHistory.find(
            (entry) =>
              entry.kind === "daily" &&
              entry.epoch === jackpotInfo.lastDailyJackpotEpoch &&
              typeof entry.timestamp === "number",
          ) ?? null
        : null,
    [historyReady, jackpotHistory, jackpotInfo.lastDailyJackpotEpoch],
  );
  const latestWeeklyAward = useMemo(
    () =>
      historyReady && jackpotInfo.lastWeeklyJackpotEpoch
        ? jackpotHistory.find(
            (entry) =>
              entry.kind === "weekly" &&
              entry.epoch === jackpotInfo.lastWeeklyJackpotEpoch &&
              typeof entry.timestamp === "number",
          ) ?? null
        : null,
    [historyReady, jackpotHistory, jackpotInfo.lastWeeklyJackpotEpoch],
  );
  // Only use a real indexed timestamp for the short celebratory pulse. A moving
  // `nowMs + notice` fallback keeps awarded jackpots visually "live" forever.
  const dailyAwardVisibleUntil = latestDailyAward?.timestamp
    ? latestDailyAward.timestamp + JACKPOT_NOTICE_MS
    : 0;
  const weeklyAwardVisibleUntil = latestWeeklyAward?.timestamp
    ? latestWeeklyAward.timestamp + JACKPOT_NOTICE_MS
    : 0;
  const dailyAwardedToday =
    jackpotInfo.surgeActiveRounds != null
      ? Boolean(jackpotInfo.lastDailyJackpotEpoch) &&
        (nowMs < dailyAwardVisibleUntil ||
          (jackpotInfo.dailyPool <= 0 && jackpotInfo.surgeActiveRounds === 0))
      : jackpotInfo.lastDailyDay >= 1_000_000_000
        ? Boolean(jackpotInfo.lastDailyJackpotEpoch) &&
          (nowMs < dailyAwardVisibleUntil ||
            (nowMs >= jackpotInfo.lastDailyDay * 1000 - 60_000 &&
              nowMs - jackpotInfo.lastDailyDay * 1000 < JACKPOT_NOTICE_MS))
        : jackpotInfo.lastDailyDay === todayDayIdx;
  const weeklyAwardedThisWeek =
    jackpotInfo.grandActiveRounds != null
      ? Boolean(jackpotInfo.lastWeeklyJackpotEpoch) &&
        (nowMs < weeklyAwardVisibleUntil ||
          (jackpotInfo.weeklyPool <= 0 && jackpotInfo.grandActiveRounds === 0))
      : jackpotInfo.lastWeeklyWeek >= 1_000_000_000
        ? Boolean(jackpotInfo.lastWeeklyJackpotEpoch) &&
          (nowMs < weeklyAwardVisibleUntil ||
            (nowMs >= jackpotInfo.lastWeeklyWeek * 1000 - 60_000 &&
              nowMs - jackpotInfo.lastWeeklyWeek * 1000 < JACKPOT_NOTICE_MS))
        : jackpotInfo.lastWeeklyWeek === weeklyNowIdx;

  return (
    <div data-testid="header-jackpots-row" className="grid grid-cols-2 gap-1.5 sm:gap-2.5">
      <JackpotCard
        kind="daily"
        poolAmount={jackpotInfo.dailyPool}
        awardedEpoch={jackpotInfo.lastDailyJackpotEpoch}
        awardedThisWindow={dailyAwardedToday}
        visibleUntil={dailyAwardVisibleUntil}
        nowMs={nowMs}
        window={dailyWindow}
        reducedMotion={reducedMotion}
      />
      <JackpotCard
        kind="weekly"
        poolAmount={jackpotInfo.weeklyPool}
        awardedEpoch={jackpotInfo.lastWeeklyJackpotEpoch}
        awardedThisWindow={weeklyAwardedThisWeek}
        visibleUntil={weeklyAwardVisibleUntil}
        nowMs={nowMs}
        window={weeklyWindow}
        reducedMotion={reducedMotion}
      />
    </div>
  );
});

"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { m, useMotionValue, useSpring } from "motion/react";
import { UI_ASSETS } from "../../config/uiAssets";
import { useSound } from "../hooks/useSound";
import {
  dispatchCrystalRain,
  KAEL_REACTION_EVENT,
  type KaelReactionDetail,
  type KaelReactionKind,
} from "../lib/kaelPreferences";
import { RasterIcon } from "./ui/RasterAsset";

interface KaelLivingCrestProps {
  reducedMotion?: boolean;
  isPageVisible?: boolean;
}

const EYE_STYLE_BY_MOOD: Record<
  KaelReactionKind,
  { core: string; glow: string; scaleY: number }
> = {
  idle: { core: "#f5d0fe", glow: "rgba(192, 132, 252, 0.92)", scaleY: 1 },
  poke: { core: "#ffffff", glow: "rgba(232, 121, 249, 1)", scaleY: 0.72 },
  tension: { core: "#e0f2fe", glow: "rgba(34, 211, 238, 0.98)", scaleY: 0.85 },
  bet: { core: "#cffafe", glow: "rgba(56, 189, 248, 0.95)", scaleY: 1.05 },
  win: { core: "#fef9c3", glow: "rgba(250, 204, 21, 0.98)", scaleY: 1.15 },
  jackpot: { core: "#ffffff", glow: "rgba(251, 191, 36, 1)", scaleY: 1.25 },
  easter: { core: "#fef08a", glow: "rgba(217, 70, 239, 1)", scaleY: 1.2 },
};

/**
 * Brings the exact hand-painted `kael-header.webp` (440x440) to life in place:
 * - Preserves exact shield/crest proportions and `#lore-sidebar img[alt="LORE"]` sizing rules
 * - Silent visual life only (no speech bubbles): gentle breathing, spring cursor-tracking eyes,
 *   natural blinking, shoulder/medallion crystal shimmer, and 7-click Crystal Rain Easter egg
 */
export const KaelLivingCrest = React.memo(function KaelLivingCrest({
  reducedMotion = false,
  isPageVisible = true,
}: KaelLivingCrestProps) {
  const { playCrystalChime } = useSound();
  const containerRef = useRef<HTMLButtonElement | null>(null);
  const clickTimestampsRef = useRef<number[]>([]);
  const moodTimerRef = useRef<number | null>(null);

  const [mood, setMood] = useState<KaelReactionKind>("idle");
  const [blinking, setBlinking] = useState(false);
  const [crystalFlare, setCrystalFlare] = useState(false);

  const rawEyeX = useMotionValue(0);
  const rawEyeY = useMotionValue(0);
  const eyeX = useSpring(rawEyeX, { stiffness: 170, damping: 20, mass: 0.55 });
  const eyeY = useSpring(rawEyeY, { stiffness: 170, damping: 20, mass: 0.55 });

  const triggerMood = useCallback((nextMood: KaelReactionKind, durationMs = 2600) => {
    setMood(nextMood);
    if (moodTimerRef.current !== null) window.clearTimeout(moodTimerRef.current);
    if (nextMood !== "idle") {
      moodTimerRef.current = window.setTimeout(() => {
        setMood("idle");
        moodTimerRef.current = null;
      }, durationMs);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleReaction = (event: Event) => {
      const detail = (event as CustomEvent<KaelReactionDetail | undefined>).detail;
      if (!detail) return;
      triggerMood(detail.kind, detail.kind === "jackpot" || detail.kind === "easter" ? 4200 : 2800);
      if (detail.kind === "win" || detail.kind === "jackpot" || detail.kind === "easter") {
        setCrystalFlare(true);
        window.setTimeout(() => setCrystalFlare(false), 1200);
      }
    };

    window.addEventListener(KAEL_REACTION_EVENT, handleReaction);
    return () => {
      window.removeEventListener(KAEL_REACTION_EVENT, handleReaction);
    };
  }, [triggerMood]);

  useEffect(() => {
    if (reducedMotion || !isPageVisible || typeof window === "undefined") {
      rawEyeX.set(0);
      rawEyeY.set(0);
      return;
    }
    const finePointer =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    if (!finePointer) return;

    // Cache eye origin once & on resize/layout changes (zero getBoundingClientRect per pointermove!)
    let eyeOriginX = 0;
    let eyeOriginY = 0;
    let hasOrigin = false;
    const syncOrigin = () => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      eyeOriginX = rect.left + rect.width * 0.525;
      eyeOriginY = rect.top + rect.height * 0.245;
      hasOrigin = true;
    };
    syncOrigin();
    const ro = typeof ResizeObserver !== "undefined" && containerRef.current
      ? new ResizeObserver(syncOrigin)
      : null;
    if (ro && containerRef.current) ro.observe(containerRef.current);
    window.addEventListener("resize", syncOrigin, { passive: true });

    let pendingX = 0;
    let pendingY = 0;
    let rafId = 0;
    const flushPointer = () => {
      rafId = 0;
      if (!hasOrigin) syncOrigin();
      if (!hasOrigin) return;
      const dx = pendingX - eyeOriginX;
      const dy = pendingY - eyeOriginY;
      const dist = Math.hypot(dx, dy) || 1;
      const norm = Math.min(1, dist / 340);
      rawEyeX.set((dx / dist) * norm * 2.2);
      rawEyeY.set((dy / dist) * norm * 1.4);
    };

    const handlePointerMove = (event: PointerEvent) => {
      pendingX = event.clientX;
      pendingY = event.clientY;
      if (rafId === 0) {
        rafId = window.requestAnimationFrame(flushPointer);
      }
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("resize", syncOrigin);
      ro?.disconnect();
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [reducedMotion, isPageVisible, rawEyeX, rawEyeY]);

  useEffect(() => {
    if (reducedMotion || !isPageVisible || typeof window === "undefined") return;
    let blinkTimeout: number | null = null;
    let closeTimeout: number | null = null;

    const scheduleBlink = () => {
      const waitMs = 3800 + Math.floor(Math.random() * 3400);
      blinkTimeout = window.setTimeout(() => {
        setBlinking(true);
        closeTimeout = window.setTimeout(() => {
          setBlinking(false);
          scheduleBlink();
        }, 140);
      }, waitMs);
    };

    scheduleBlink();
    return () => {
      if (blinkTimeout !== null) window.clearTimeout(blinkTimeout);
      if (closeTimeout !== null) window.clearTimeout(closeTimeout);
    };
  }, [reducedMotion, isPageVisible]);

  useEffect(() => {
    return () => {
      if (moodTimerRef.current !== null) window.clearTimeout(moodTimerRef.current);
    };
  }, []);

  const handleCrestClick = useCallback(() => {
    const now = Date.now();
    const recent = clickTimestampsRef.current.filter((ts) => now - ts <= 4200);
    recent.push(now);
    clickTimestampsRef.current = recent;

    playCrystalChime(recent.length - 1);
    setCrystalFlare(true);
    window.setTimeout(() => setCrystalFlare(false), 680);

    if (recent.length >= 7) {
      clickTimestampsRef.current = [];
      triggerMood("easter", 4200);
      dispatchCrystalRain("kael-7click");
      return;
    }

    triggerMood("poke", 1100);
  }, [playCrystalChime, triggerMood]);

  const eyeMood = EYE_STYLE_BY_MOOD[mood];
  const eyeScaleY = blinking ? 0.12 : eyeMood.scaleY;

  return (
    <div className="relative flex w-full items-center justify-center">
      <button
        ref={containerRef}
        type="button"
        onClick={handleCrestClick}
        data-testid="kael-living-crest"
        aria-label="Kael crest"
        title="Kael — keeper of the LORE veins"
        className={`group relative inline-flex aspect-square max-h-[8.2rem] w-auto xl:max-h-[8.6rem] cursor-pointer items-center justify-center rounded-2xl border-0 bg-transparent p-0 -mt-1 select-none touch-manipulation transition-transform duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 ${
          !reducedMotion && isPageVisible ? "lore-kael-breathe" : ""
        }`}
      >
        <RasterIcon
          src={UI_ASSETS.sidebar.kaelHeader}
          alt="LORE"
          fetchPriority="high"
          className="h-full w-full max-h-[8.2rem] xl:max-h-[8.6rem] object-contain pointer-events-none"
          fallback={
            <div className="flex h-[6.5rem] w-[13.5rem] items-center justify-center rounded-xl border border-[#454a54]/50 bg-[#1b1d21]/90 px-4">
              <span className="lore-display lore-stone-text text-3xl font-bold tracking-[0.16em]">
                LORE
              </span>
            </div>
          }
        />

        {!reducedMotion && (
          <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-visible">
            <span
              className="absolute rounded-full"
              style={{
                left: "44.8%",
                top: "21.5%",
                width: "15.2%",
                height: "6.4%",
                background:
                  "radial-gradient(ellipse at center, rgba(11,10,16,0.92) 45%, rgba(11,10,16,0) 100%)",
              }}
            />

            <m.span
              className="absolute inset-0"
              style={{ x: eyeX, y: eyeY }}
            >
              <span
                className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full transition-[transform,background-color,box-shadow] duration-150"
                style={{
                  left: "48.5%",
                  top: "24.5%",
                  width: "4.6%",
                  height: "2.35%",
                  transform: `translate(-50%, -50%) rotate(8deg) scaleY(${eyeScaleY})`,
                  backgroundColor: eyeMood.core,
                  boxShadow: `0 0 6px 1.5px ${eyeMood.glow}, 0 0 12px 2px ${eyeMood.glow}`,
                }}
              />
              <span
                className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full transition-[transform,background-color,box-shadow] duration-150"
                style={{
                  left: "56.8%",
                  top: "24.5%",
                  width: "4.6%",
                  height: "2.35%",
                  transform: `translate(-50%, -50%) rotate(-8deg) scaleY(${eyeScaleY})`,
                  backgroundColor: eyeMood.core,
                  boxShadow: `0 0 6px 1.5px ${eyeMood.glow}, 0 0 12px 2px ${eyeMood.glow}`,
                }}
              />
            </m.span>

            <span
              className={`lore-kael-crystal-glint absolute -translate-x-1/2 -translate-y-1/2 rounded-full transition-transform duration-300 ${
                crystalFlare ? "scale-150 opacity-100" : ""
              }`}
              style={{
                left: "31%",
                top: "29.5%",
                width: "14%",
                height: "14%",
                background: crystalFlare
                  ? "radial-gradient(circle, rgba(254,240,138,0.8) 0%, rgba(192,132,252,0.52) 48%, rgba(168,85,247,0) 75%)"
                  : "radial-gradient(circle, rgba(232,121,249,0.45) 0%, rgba(168,85,247,0.18) 52%, rgba(168,85,247,0) 75%)",
                mixBlendMode: "screen",
              }}
            />

            <span
              className={`lore-kael-crystal-glint absolute -translate-x-1/2 -translate-y-1/2 rounded-full transition-transform duration-300 ${
                crystalFlare ? "scale-140 opacity-100" : ""
              }`}
              style={{
                left: "50%",
                top: "82%",
                width: "21%",
                height: "16%",
                animationDelay: "1.4s",
                background: crystalFlare
                  ? "radial-gradient(circle, rgba(254,240,138,0.75) 0%, rgba(192,132,252,0.45) 50%, rgba(168,85,247,0) 76%)"
                  : "radial-gradient(circle, rgba(216,180,254,0.38) 0%, rgba(168,85,247,0.14) 55%, rgba(168,85,247,0) 76%)",
                mixBlendMode: "screen",
              }}
            />
          </span>
        )}
      </button>
    </div>
  );
});

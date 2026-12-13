"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CRYSTAL_RAIN_EVENT, dispatchKaelReaction, type CrystalRainDetail } from "../lib/kaelPreferences";

const KONAMI_SEQUENCE = [
  "ArrowUp",
  "ArrowUp",
  "ArrowDown",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowLeft",
  "ArrowRight",
  "KeyB",
  "KeyA",
] as const;

interface CrystalShard {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  rotSpeed: number;
  swatchIndex: number;
  alpha: number;
  life: number;
  maxLife: number;
  twinklePhase: number;
}

const CRYSTAL_PALETTE: ReadonlyArray<{ fill: string; highlight: string; glowRgba: string }> = [
  { fill: "#a855f7", highlight: "#f3e8ff", glowRgba: "rgba(168,85,247,0.55)" }, // amethyst
  { fill: "#c084fc", highlight: "#ffffff", glowRgba: "rgba(192,132,252,0.58)" }, // light amethyst
  { fill: "#22d3ee", highlight: "#ecfeff", glowRgba: "rgba(34,211,238,0.55)" }, // ore cyan
  { fill: "#f59e0b", highlight: "#fef3c7", glowRgba: "rgba(245,158,11,0.55)" }, // molten gold
  { fill: "#eab308", highlight: "#fef9c3", glowRgba: "rgba(234,179,8,0.55)" }, // imperial gold
];

const STAMP_W = 56;
const STAMP_H = 84;
const STAMP_BASE_SIZE = 16;
let cachedCrystalStamps: HTMLCanvasElement[] | null = null;

function getCrystalStamps(): HTMLCanvasElement[] {
  if (cachedCrystalStamps) return cachedCrystalStamps;
  if (typeof document === "undefined") return [];
  cachedCrystalStamps = CRYSTAL_PALETTE.map((swatch) => {
    const off = document.createElement("canvas");
    off.width = STAMP_W;
    off.height = STAMP_H;
    const octx = off.getContext("2d");
    if (!octx) return off;

    const cx = STAMP_W / 2;
    const cy = STAMP_H / 2;
    const s = STAMP_BASE_SIZE;

    // Pre-baked soft radial crystal halo (zero runtime shadowBlur cost)
    const halo = octx.createRadialGradient(cx, cy, 2, cx, cy, s * 1.75);
    halo.addColorStop(0, swatch.glowRgba);
    halo.addColorStop(0.55, swatch.glowRgba.replace(/0\.\d+\)$/, "0.18)"));
    halo.addColorStop(1, "rgba(0,0,0,0)");
    octx.fillStyle = halo;
    octx.fillRect(0, 0, STAMP_W, STAMP_H);

    // Elongated faceted diamond crystal silhouette
    octx.save();
    octx.translate(cx, cy);
    octx.beginPath();
    octx.moveTo(0, -s * 1.35);
    octx.lineTo(s * 0.68, -s * 0.15);
    octx.lineTo(0, s * 1.35);
    octx.lineTo(-s * 0.68, -s * 0.15);
    octx.closePath();
    octx.fillStyle = swatch.fill;
    octx.fill();

    // Left bright specular facet
    octx.beginPath();
    octx.moveTo(0, -s * 1.35);
    octx.lineTo(0, s * 0.55);
    octx.lineTo(-s * 0.56, -s * 0.15);
    octx.closePath();
    octx.fillStyle = swatch.highlight;
    octx.globalAlpha = 0.58;
    octx.fill();
    octx.restore();

    return off;
  });
  return cachedCrystalStamps;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function drawFacetedCrystal(
  ctx: CanvasRenderingContext2D,
  shard: CrystalShard,
  t: number,
  stamps: HTMLCanvasElement[],
) {
  const stamp = stamps[shard.swatchIndex];
  if (!stamp) return;
  const scale = shard.size / STAMP_BASE_SIZE;
  const shimmer = 0.78 + 0.22 * Math.sin(t * 0.012 + shard.twinklePhase);

  ctx.save();
  ctx.translate(shard.x, shard.y);
  ctx.rotate(shard.rotation);
  ctx.globalAlpha = Math.max(0, shard.alpha * shimmer);
  ctx.drawImage(
    stamp,
    -(STAMP_W * scale) / 2,
    -(STAMP_H * scale) / 2,
    STAMP_W * scale,
    STAMP_H * scale,
  );
  ctx.restore();
}

export const CrystalRainOverlay = React.memo(function CrystalRainOverlay({
  reducedMotion = false,
}: {
  reducedMotion?: boolean;
}) {
  const [activeKey, setActiveKey] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const konamiIdxRef = useRef(0);

  const triggerRain = useCallback(() => {
    if (reducedMotion) return;
    setActiveKey((prev) => prev + 1);
  }, [reducedMotion]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleRainEvent = (event: Event) => {
      const detail = (event as CustomEvent<CrystalRainDetail | undefined>).detail;
      void detail;
      triggerRain();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) return;
      const expected = KONAMI_SEQUENCE[konamiIdxRef.current];
      if (event.code === expected) {
        konamiIdxRef.current += 1;
        if (konamiIdxRef.current >= KONAMI_SEQUENCE.length) {
          konamiIdxRef.current = 0;
          triggerRain();
          dispatchKaelReaction({ kind: "easter" });
        }
      } else {
        konamiIdxRef.current = event.code === KONAMI_SEQUENCE[0] ? 1 : 0;
      }
    };

    window.addEventListener(CRYSTAL_RAIN_EVENT, handleRainEvent);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener(CRYSTAL_RAIN_EVENT, handleRainEvent);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [triggerRain]);

  useEffect(() => {
    if (activeKey === 0 || reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const width = window.innerWidth;
    const height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const stamps = getCrystalStamps();
    const shardCount = width < 640 ? 34 : 64;
    const shards: CrystalShard[] = Array.from({ length: shardCount }, (_, idx) => ({
      x: Math.random() * width,
      y: idx < shardCount * 0.35 ? Math.random() * height * 0.22 : -18 - Math.random() * height * 0.42,
      vx: (Math.random() - 0.5) * 1.5,
      vy: 3.6 + Math.random() * 4.6,
      size: 7 + Math.random() * 8.5,
      rotation: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 0.085,
      swatchIndex: idx % CRYSTAL_PALETTE.length,
      alpha: 0.95,
      life: 0,
      maxLife: 145 + Math.random() * 75,
      twinklePhase: Math.random() * Math.PI * 2,
    }));

    let rafId = 0;
    let elapsedMs = 0;
    let lastTs = 0;
    let finished = false;

    const frame = (now: number) => {
      rafId = 0;
      if (document.hidden || finished) {
        lastTs = 0;
        return;
      }
      if (lastTs > 0) {
        elapsedMs += Math.min(48, now - lastTs);
      }
      lastTs = now;

      ctx.clearRect(0, 0, width, height);
      let alive = 0;

      for (const s of shards) {
        s.life += 1;
        s.x += s.vx;
        s.y += s.vy;
        s.vy += 0.045;
        s.rotation += s.rotSpeed;

        const fadeStart = s.maxLife * 0.68;
        if (s.life > fadeStart) {
          s.alpha = Math.max(0, 1 - (s.life - fadeStart) / (s.maxLife - fadeStart));
        }

        if (s.alpha > 0.02 && s.y < height + 40) {
          alive += 1;
          drawFacetedCrystal(ctx, s, elapsedMs, stamps);
        }
      }

      if (alive > 0 && elapsedMs < 3900) {
        rafId = requestAnimationFrame(frame);
      } else {
        finished = true;
        ctx.clearRect(0, 0, width, height);
        setActiveKey(0);
      }
    };

    const handleVisibility = () => {
      if (document.hidden) {
        if (rafId !== 0) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        lastTs = 0;
      } else if (!finished && rafId === 0) {
        lastTs = 0;
        rafId = requestAnimationFrame(frame);
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    if (!document.hidden) {
      rafId = requestAnimationFrame(frame);
    }

    return () => {
      finished = true;
      document.removeEventListener("visibilitychange", handleVisibility);
      if (rafId !== 0) cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, width, height);
    };
  }, [activeKey, reducedMotion]);

  if (activeKey === 0 || reducedMotion || typeof document === "undefined") return null;

  return createPortal(
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="crystal-rain-overlay"
      style={{
        position: "fixed",
        inset: 0,
        width: "100vw",
        height: "100vh",
        zIndex: 250,
        pointerEvents: "none",
        display: "block",
      }}
    />,
    document.body,
  );
});

"use client";

import React, { useEffect, useRef } from "react";
import { UI_ASSETS } from "../../config/uiAssets";

export interface TileShatterEvent {
  key: number;
  tileId: number;
  isMyWin: boolean;
  /** Winning tile bounds relative to the 5x5 grid container */
  rect: { x: number; y: number; width: number; height: number };
}

const CANVAS_BLEED_PX = 140;
/** Readable 560ms seismic crack & vacuum implosion charge before detonation (synced with useSound) */
export const SHATTER_IGNITION_MS = 560;
/** Crisp 60ms cinematic hit-stop flash at detonation peak before debris accelerates outward */
const HIT_STOP_MS = 60;
const TOTAL_DURATION_MS = SHATTER_IGNITION_MS + 1460;

const imageCache = new Map<string, HTMLImageElement>();
const glowStampCache = new Map<string, HTMLCanvasElement>();

function getCachedImage(src: string): HTMLImageElement | null {
  if (typeof window === "undefined" || !src) return null;
  const existing = imageCache.get(src);
  if (existing) {
    return existing.complete && existing.naturalWidth > 0 ? existing : null;
  }
  const img = new window.Image();
  img.decoding = "async";
  img.src = src;
  imageCache.set(src, img);
  return img.complete && img.naturalWidth > 0 ? img : null;
}

/**
 * Pre-baked soft radial glow sprite (drawn ONCE offscreen) replacing expensive per-particle
 * Canvas2D `ctx.shadowBlur` (~15x faster frame times on Windows GPU/D3D11).
 */
function getGlowStamp(coreColor: string, midColor: string): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const key = `${coreColor}|${midColor}`;
  const cached = glowStampCache.get(key);
  if (cached) return cached;
  const size = 48;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, coreColor);
  grad.addColorStop(0.32, midColor);
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  glowStampCache.set(key, canvas);
  return canvas;
}

export function preloadShatterVfxAssets(): void {
  if (typeof window === "undefined") return;
  getCachedImage(UI_ASSETS.tiles.vfxShatterAmber);
  getCachedImage(UI_ASSETS.tiles.vfxShatterGeode);
  getCachedImage(UI_ASSETS.tiles.vfxDustSmoke);
  for (const src of UI_ASSETS.tiles.vfxRocks) getCachedImage(src);
  getCachedImage(UI_ASSETS.tiles.vfxCrystals.cyan1);
  getCachedImage(UI_ASSETS.tiles.vfxCrystals.cyan2);
  getCachedImage(UI_ASSETS.tiles.vfxCrystals.gold);
  getCachedImage(UI_ASSETS.tiles.vfxCrystals.amber);
  getGlowStamp("rgba(255,255,255,1)", "rgba(103,232,249,0.72)");
  getGlowStamp("rgba(255,254,235,1)", "rgba(251,191,36,0.72)");
  getGlowStamp("rgba(255,244,214,1)", "rgba(249,115,22,0.72)");
  getGlowStamp("rgba(0,0,0,0.62)", "rgba(0,0,0,0.28)");
}

interface ImplosionWisp {
  angle: number;
  startDist: number;
  endDist: number;
  length: number;
  width: number;
  color: string;
  startMs: number;
  lifeMs: number;
}

interface PaintedRockParticle {
  spriteIdx: number;
  x0: number;
  y0: number;
  vx: number;
  vy: number;
  gravity: number;
  size: number;
  rot0: number;
  rotSpeed: number;
  tumblePhase: number;
  tumbleSpeed: number;
  lifeMs: number;
  delayMs: number;
}

interface PaintedCrystalParticle {
  spriteSrc: string;
  x0: number;
  y0: number;
  vx: number;
  vy: number;
  gravity: number;
  size: number;
  rot0: number;
  rotSpeed: number;
  glowKey: "cyan" | "gold" | "orange";
  trailColor: string;
  lifeMs: number;
  delayMs: number;
}

interface PaintedSmokePuff {
  x0: number;
  y0: number;
  vx: number;
  vy: number;
  size0: number;
  size1: number;
  rot0: number;
  rotSpeed: number;
  alpha: number;
  lifeMs: number;
  delayMs: number;
}

interface SparkParticle {
  x0: number;
  y0: number;
  vx: number;
  vy: number;
  size: number;
  glowKey: "cyan" | "gold" | "orange";
  startMs: number;
  lifeMs: number;
}

interface CrownStarGlint {
  x: number;
  y: number;
  maxRadius: number;
  rot: number;
  glowKey: "cyan" | "gold";
  startMs: number;
  lifeMs: number;
}

function seededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 10000) / 10000;
  };
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  outerR: number,
  rot: number,
  haloStamp: HTMLCanvasElement | null,
  alpha: number,
) {
  if (outerR <= 0.5 || alpha <= 0.01) return;
  const innerR = outerR * 0.22;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (haloStamp) {
    const hs = outerR * 2.4;
    ctx.drawImage(haloStamp, x - hs * 0.5, y - hs * 0.5, hs, hs);
  }
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i * Math.PI) / 4;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * High-FPS (zero shadowBlur!) dual-layer cinematic stone detonation simulation.
 */
function buildPaintedShatterSim(event: TileShatterEvent) {
  const { x: tileX, y: tileY, width: tileW, height: tileH } = event.rect;
  const cx = tileX + CANVAS_BLEED_PX + tileW * 0.5;
  const cy = tileY + CANVAS_BLEED_PX + tileH * 0.5;
  const maxSpan = Math.max(tileW, tileH);
  const rand = seededRand(event.tileId * 733 + event.key * 197);

  const rimPoint = (angle: number, radialFactor: number) => ({
    x: cx + Math.cos(angle) * tileW * 0.54 * radialFactor,
    y: cy + Math.sin(angle) * tileH * 0.54 * radialFactor,
  });

  const wispCount = event.isMyWin ? 20 : 14;
  const implosionWisps: ImplosionWisp[] = Array.from({ length: wispCount }, (_, i) => ({
    angle: (i / wispCount) * Math.PI * 2 + (rand() - 0.5) * 0.28,
    startDist: maxSpan * (1.05 + rand() * 0.55),
    endDist: maxSpan * (0.28 + rand() * 0.16),
    length: 18 + rand() * 22,
    width: 1.8 + rand() * 2.0,
    color: event.isMyWin
      ? (i % 3 === 0 ? "#67e8f9" : i % 3 === 1 ? "#fef08a" : "#ffffff")
      : (i % 2 === 0 ? "#fbbf24" : "#fb923c"),
    startMs: rand() * (SHATTER_IGNITION_MS - 230),
    lifeMs: 210 + rand() * 135,
  }));

  const ignitionCount = event.isMyWin ? 26 : 20;
  const ignitionSparks: SparkParticle[] = Array.from({ length: ignitionCount }, (_, i) => {
    const angle = (i / ignitionCount) * Math.PI * 2 + (rand() - 0.5) * 0.42;
    const p = rimPoint(angle, 0.84 + rand() * 0.22);
    const spd = 56 + rand() * 88;
    return {
      x0: p.x,
      y0: p.y,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd - 28 - rand() * 22,
      size: 6 + rand() * 5,
      glowKey: event.isMyWin ? (i % 2 === 0 ? "cyan" : "gold") : (i % 2 === 0 ? "gold" : "orange"),
      startMs: rand() * (SHATTER_IGNITION_MS - 110),
      lifeMs: 165 + rand() * 145,
    };
  });

  const smokePuffs: PaintedSmokePuff[] = Array.from({ length: 8 }, (_, i) => {
    const angle = (i / 8) * Math.PI * 2 + 0.18 + (rand() - 0.5) * 0.3;
    const p = rimPoint(angle, 0.78 + rand() * 0.24);
    const spd = 52 + rand() * 54;
    return {
      x0: p.x,
      y0: p.y,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd - 16,
      size0: Math.min(tileW, tileH) * (0.52 + rand() * 0.18),
      size1: Math.min(tileW, tileH) * (1.28 + rand() * 0.34),
      rot0: rand() * Math.PI * 2,
      rotSpeed: (rand() - 0.5) * 1.45,
      alpha: event.isMyWin ? 0.6 : 0.56,
      lifeMs: 800 + rand() * 260,
      delayMs: rand() * 45,
    };
  });

  const rockCount = event.isMyWin ? 18 : 15;
  const rocks: PaintedRockParticle[] = Array.from({ length: rockCount }, (_, i) => {
    const angle = (i / rockCount) * Math.PI * 2 + (rand() - 0.5) * 0.28;
    const p = rimPoint(angle, 0.76 + rand() * 0.32);
    const spd = (event.isMyWin ? 148 : 132) + rand() * (event.isMyWin ? 100 : 86);
    const baseSize = Math.min(tileW, tileH) * (0.25 + rand() * 0.2);
    return {
      spriteIdx: i % UI_ASSETS.tiles.vfxRocks.length,
      x0: p.x,
      y0: p.y,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd - (event.isMyWin ? 112 : 96) - rand() * 54,
      gravity: 390 + rand() * 120,
      size: baseSize,
      rot0: rand() * Math.PI * 2,
      rotSpeed: (Math.cos(angle) >= 0 ? 1 : -1) * (2.8 + rand() * 4.0),
      tumblePhase: rand() * Math.PI * 2,
      tumbleSpeed: 4.2 + rand() * 3.8,
      lifeMs: 860 + rand() * 320,
      delayMs: rand() * 38,
    };
  });

  const crystalCount = event.isMyWin ? 28 : 18;
  const crystals: PaintedCrystalParticle[] = Array.from({ length: crystalCount }, (_, i) => {
    const angle = (i / crystalCount) * Math.PI * 2 + (rand() - 0.5) * 0.26;
    const p = rimPoint(angle, 0.78 + rand() * 0.3);
    const spd = (event.isMyWin ? 172 : 144) + rand() * (event.isMyWin ? 120 : 90);

    let spriteSrc: string;
    let glowKey: "cyan" | "gold" | "orange";
    let trailColor: string;
    if (event.isMyWin) {
      if (i % 3 === 0) {
        spriteSrc = UI_ASSETS.tiles.vfxCrystals.cyan1;
        glowKey = "cyan";
        trailColor = "rgba(103, 232, 249, 0.75)";
      } else if (i % 3 === 1) {
        spriteSrc = UI_ASSETS.tiles.vfxCrystals.cyan2;
        glowKey = "cyan";
        trailColor = "rgba(224, 242, 254, 0.8)";
      } else {
        spriteSrc = UI_ASSETS.tiles.vfxCrystals.gold;
        glowKey = "gold";
        trailColor = "rgba(254, 240, 138, 0.78)";
      }
    } else {
      const isGold = i % 2 === 0;
      spriteSrc = isGold ? UI_ASSETS.tiles.vfxCrystals.gold : UI_ASSETS.tiles.vfxCrystals.amber;
      glowKey = isGold ? "gold" : "orange";
      trailColor = isGold ? "rgba(254, 240, 138, 0.76)" : "rgba(251, 146, 60, 0.74)";
    }

    return {
      spriteSrc,
      x0: p.x,
      y0: p.y,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd - (event.isMyWin ? 130 : 102) - rand() * 62,
      gravity: 345 + rand() * 110,
      size: Math.min(tileW, tileH) * (event.isMyWin ? 0.2 + rand() * 0.16 : 0.18 + rand() * 0.14),
      rot0: angle + Math.PI * 0.5,
      rotSpeed: (rand() - 0.5) * 7.0,
      glowKey,
      trailColor,
      lifeMs: (event.isMyWin ? 940 : 820) + rand() * 320,
      delayMs: rand() * 48,
    };
  });

  const burstSparkCount = event.isMyWin ? 40 : 28;
  const burstSparks: SparkParticle[] = Array.from({ length: burstSparkCount }, (_, i) => {
    const angle = (i / burstSparkCount) * Math.PI * 2 + (rand() - 0.5) * 0.34;
    const p = rimPoint(angle, 0.72 + rand() * 0.34);
    const spd = (event.isMyWin ? 165 : 145) + rand() * (event.isMyWin ? 170 : 135);
    return {
      x0: p.x,
      y0: p.y,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd - 76 - rand() * 64,
      size: 6 + rand() * 6.5,
      glowKey: event.isMyWin ? (i % 2 === 0 ? "cyan" : "gold") : (i % 2 === 0 ? "gold" : "orange"),
      startMs: rand() * 75,
      lifeMs: 540 + rand() * 400,
    };
  });

  const crownStars: CrownStarGlint[] = event.isMyWin
    ? [
        { x: cx, y: cy - tileH * 0.62, maxRadius: 24, rot: 0.1, glowKey: "cyan", startMs: 35, lifeMs: 520 },
        { x: cx - tileW * 0.14, y: cy - tileH * 0.56, maxRadius: 17, rot: 0.35, glowKey: "gold", startMs: 95, lifeMs: 460 },
        { x: cx + tileW * 0.14, y: cy - tileH * 0.56, maxRadius: 17, rot: -0.3, glowKey: "cyan", startMs: 120, lifeMs: 460 },
        { x: cx - tileW * 0.06, y: cy - tileH * 0.66, maxRadius: 14, rot: 0.6, glowKey: "cyan", startMs: 220, lifeMs: 390 },
        { x: cx + tileW * 0.07, y: cy - tileH * 0.65, maxRadius: 15, rot: -0.5, glowKey: "gold", startMs: 270, lifeMs: 390 },
      ]
    : [];

  return {
    cx,
    cy,
    tileW,
    tileH,
    maxSpan,
    implosionWisps,
    ignitionSparks,
    smokePuffs,
    rocks,
    crystals,
    burstSparks,
    crownStars,
  };
}

export const TileShatterCanvas = React.memo(function TileShatterCanvas({
  event,
  reducedMotion = false,
}: {
  event: TileShatterEvent | null;
  reducedMotion?: boolean;
}) {
  const backCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const frontCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    preloadShatterVfxAssets();
  }, []);

  useEffect(() => {
    if (!event || reducedMotion) return;
    const backCanvas = backCanvasRef.current;
    const frontCanvas = frontCanvasRef.current;
    if (!backCanvas || !frontCanvas) return;
    const backCtx = backCanvas.getContext("2d", { alpha: true });
    const frontCtx = frontCanvas.getContext("2d", { alpha: true });
    if (!backCtx || !frontCtx) return;

    const cssW = backCanvas.offsetWidth;
    const cssH = backCanvas.offsetHeight;
    if (cssW <= 0 || cssH <= 0) return;

    // Cap DPR at 1.5 to keep bleed-canvas backing store lean & locked at 60/120fps on HiDPI displays
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const pxW = Math.round(cssW * dpr);
    const pxH = Math.round(cssH * dpr);
    backCanvas.width = pxW;
    backCanvas.height = pxH;
    frontCanvas.width = pxW;
    frontCanvas.height = pxH;
    backCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    frontCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const sim = buildPaintedShatterSim(event);
    const burstSrc = event.isMyWin
      ? UI_ASSETS.tiles.vfxShatterGeode
      : UI_ASSETS.tiles.vfxShatterAmber;
    const stamps = {
      cyan: getGlowStamp("rgba(255,255,255,1)", "rgba(103,232,249,0.72)"),
      gold: getGlowStamp("rgba(255,254,235,1)", "rgba(251,191,36,0.72)"),
      orange: getGlowStamp("rgba(255,244,214,1)", "rgba(249,115,22,0.72)"),
      rockShadow: getGlowStamp("rgba(0,0,0,0.62)", "rgba(0,0,0,0.28)"),
    };
    let startTime: number | null = null;
    let rafId = 0;

    const renderFrame = (now: number) => {
      if (document.hidden) {
        backCtx.clearRect(0, 0, cssW, cssH);
        frontCtx.clearRect(0, 0, cssW, cssH);
        return;
      }

      if (startTime === null) {
        startTime = now;
      }
      const elapsed = Math.max(0, now - startTime);
      if (elapsed >= TOTAL_DURATION_MS) {
        backCtx.clearRect(0, 0, cssW, cssH);
        frontCtx.clearRect(0, 0, cssW, cssH);
        return;
      }

      backCtx.clearRect(0, 0, cssW, cssH);
      frontCtx.clearRect(0, 0, cssW, cssH);

      if (elapsed < SHATTER_IGNITION_MS) {
        const progress = Math.max(0, Math.min(1, elapsed / SHATTER_IGNITION_MS));
        const pressure = Math.pow(progress, 1.55);
        const radius = Math.max(1, sim.maxSpan * (0.68 + pressure * 0.52));

        if (Number.isFinite(sim.cx) && Number.isFinite(sim.cy) && Number.isFinite(radius) && radius > 1) {
          const grad = backCtx.createRadialGradient(sim.cx, sim.cy, radius * 0.08, sim.cx, sim.cy, radius);
          if (event.isMyWin) {
            grad.addColorStop(0, `rgba(224, 253, 255, ${0.56 * pressure})`);
            grad.addColorStop(0.38, `rgba(56, 224, 255, ${0.42 * pressure})`);
            grad.addColorStop(0.66, `rgba(251, 191, 36, ${0.28 * pressure})`);
            grad.addColorStop(1, "rgba(0, 0, 0, 0)");
          } else {
            grad.addColorStop(0, `rgba(254, 249, 195, ${0.52 * pressure})`);
            grad.addColorStop(0.42, `rgba(251, 146, 60, ${0.38 * pressure})`);
            grad.addColorStop(0.7, `rgba(234, 88, 12, ${0.22 * pressure})`);
            grad.addColorStop(1, "rgba(0, 0, 0, 0)");
          }
          backCtx.save();
          backCtx.globalCompositeOperation = "lighter";
          backCtx.fillStyle = grad;
          backCtx.beginPath();
          backCtx.arc(sim.cx, sim.cy, radius, 0, Math.PI * 2);
          backCtx.fill();
          backCtx.restore();
        }

        // Inward-pulling vacuum energy wisps
        backCtx.save();
        backCtx.globalCompositeOperation = "lighter";
        backCtx.lineCap = "round";
        for (const w of sim.implosionWisps) {
          const local = elapsed - w.startMs;
          if (local < 0 || local > w.lifeMs) continue;
          const t = local / w.lifeMs;
          const easeIn = t * t;
          const distHead = w.startDist + (w.endDist - w.startDist) * easeIn;
          const distTail = distHead + w.length * (1 - t * 0.4);
          const cos = Math.cos(w.angle);
          const sin = Math.sin(w.angle);
          const x1 = sim.cx + cos * distTail;
          const y1 = sim.cy + sin * distTail;
          const x2 = sim.cx + cos * distHead;
          const y2 = sim.cy + sin * distHead;
          backCtx.globalAlpha = Math.sin(t * Math.PI) * (0.45 + 0.55 * progress);
          backCtx.strokeStyle = w.color;
          backCtx.lineWidth = w.width * (0.65 + 0.45 * progress);
          backCtx.beginPath();
          backCtx.moveTo(x1, y1);
          backCtx.lineTo(x2, y2);
          backCtx.stroke();
        }
        backCtx.restore();

        // Ignition sparks using pre-baked radial glow stamps (0 shadowBlur!)
        frontCtx.save();
        frontCtx.globalCompositeOperation = "lighter";
        for (const sp of sim.ignitionSparks) {
          const local = elapsed - sp.startMs;
          if (local < 0 || local > sp.lifeMs) continue;
          const stamp = stamps[sp.glowKey];
          if (!stamp) continue;
          const t = local / sp.lifeMs;
          const sec = local / 1000;
          const x = sp.x0 + sp.vx * sec;
          const y = sp.y0 + sp.vy * sec + 165 * sec * sec;
          const sz = sp.size * (1.5 - t * 0.55);
          frontCtx.globalAlpha = Math.sin(t * Math.PI) * (0.7 + 0.3 * progress);
          frontCtx.drawImage(stamp, x - sz, y - sz, sz * 2, sz * 2);
        }
        frontCtx.restore();
      } else {
        const rawPostMs = elapsed - SHATTER_IGNITION_MS;
        const postMs =
          rawPostMs < HIT_STOP_MS
            ? rawPostMs * 0.32
            : HIT_STOP_MS * 0.32 + (rawPostMs - HIT_STOP_MS);

        // BACK 1: Volumetric tapered light rays bursting behind the shattered tile
        const rayLife = event.isMyWin ? 540 : 440;
        if (rawPostMs < rayLife) {
          const rt = rawPostMs / rayLife;
          const rayAlpha = (rt < 0.14 ? rt / 0.14 : Math.pow(1 - (rt - 0.14) / 0.86, 1.7)) * (event.isMyWin ? 0.6 : 0.46);
          const rayCount = event.isMyWin ? 10 : 8;
          const rayLen = sim.maxSpan * (1.25 + (1 - Math.pow(1 - rt, 3)) * (event.isMyWin ? 0.82 : 0.58));
          backCtx.save();
          backCtx.globalCompositeOperation = "lighter";
          backCtx.translate(sim.cx, sim.cy);
          backCtx.rotate(rt * (event.isMyWin ? 0.3 : 0.18));
          const rgPrimary = backCtx.createRadialGradient(0, 0, sim.maxSpan * 0.15, 0, 0, rayLen);
          if (event.isMyWin) {
            rgPrimary.addColorStop(0, `rgba(165, 243, 252, ${rayAlpha})`);
            rgPrimary.addColorStop(0.55, `rgba(34, 211, 238, ${rayAlpha * 0.45})`);
            rgPrimary.addColorStop(1, "rgba(0,0,0,0)");
          } else {
            rgPrimary.addColorStop(0, `rgba(254, 240, 138, ${rayAlpha})`);
            rgPrimary.addColorStop(0.55, `rgba(249, 115, 22, ${rayAlpha * 0.45})`);
            rgPrimary.addColorStop(1, "rgba(0,0,0,0)");
          }
          const rgAlt = event.isMyWin
            ? (() => {
                const g = backCtx.createRadialGradient(0, 0, sim.maxSpan * 0.15, 0, 0, rayLen * 0.8);
                g.addColorStop(0, `rgba(254, 240, 138, ${rayAlpha})`);
                g.addColorStop(0.55, `rgba(251, 191, 36, ${rayAlpha * 0.42})`);
                g.addColorStop(1, "rgba(0,0,0,0)");
                return g;
              })()
            : rgPrimary;

          for (let i = 0; i < rayCount; i++) {
            const a = (i / rayCount) * Math.PI * 2;
            const spread = i % 2 === 0 ? 0.085 : 0.055;
            const len = i % 2 === 0 ? rayLen : rayLen * 0.78;
            backCtx.fillStyle = i % 2 === 0 ? rgPrimary : rgAlt;
            backCtx.beginPath();
            backCtx.moveTo(0, 0);
            backCtx.lineTo(Math.cos(a - spread) * len, Math.sin(a - spread) * len);
            backCtx.lineTo(Math.cos(a + spread) * len, Math.sin(a + spread) * len);
            backCtx.closePath();
            backCtx.fill();
          }
          backCtx.restore();
        }

        // BACK 2: Dual expanding shockwave rings via crisp double-stroke (0 shadowBlur!)
        const drawShockRing = (
          delayMs: number,
          lifeMs: number,
          maxRadiusMult: number,
          coreColor: string,
          glowColor: string,
          lineW: number,
          peakAlpha: number,
        ) => {
          const local = rawPostMs - delayMs;
          if (local < 0 || local >= lifeMs) return;
          const st = local / lifeMs;
          const easeOut = 1 - Math.pow(1 - st, 3.2);
          const r = sim.maxSpan * (0.34 + easeOut * maxRadiusMult);
          const alpha = (st < 0.1 ? st / 0.1 : Math.pow(1 - (st - 0.1) / 0.9, 1.65)) * peakAlpha;
          const coreW = Math.max(1.2, lineW * (1 - st * 0.72));
          backCtx.save();
          backCtx.globalCompositeOperation = "lighter";
          backCtx.beginPath();
          backCtx.arc(sim.cx, sim.cy, r, 0, Math.PI * 2);
          backCtx.globalAlpha = alpha * 0.34;
          backCtx.strokeStyle = glowColor;
          backCtx.lineWidth = coreW * 2.8;
          backCtx.stroke();
          backCtx.globalAlpha = alpha;
          backCtx.strokeStyle = coreColor;
          backCtx.lineWidth = coreW;
          backCtx.stroke();
          backCtx.restore();
        };

        if (event.isMyWin) {
          drawShockRing(0, 480, 1.55, "#e0faff", "#22d3ee", 7.5, 0.92);
          drawShockRing(70, 540, 1.38, "#fef08a", "#f59e0b", 5.5, 0.78);
        } else {
          drawShockRing(0, 440, 1.32, "#fef08a", "#f97316", 7, 0.86);
          drawShockRing(65, 480, 1.12, "#fdba74", "#ea580c", 4.5, 0.62);
        }

        // BACK 3: Billowing hand-painted stone-dust smoke clouds
        const smokeImg = getCachedImage(UI_ASSETS.tiles.vfxDustSmoke);
        if (smokeImg) {
          for (const puff of sim.smokePuffs) {
            const local = postMs - puff.delayMs;
            if (local < 0 || local >= puff.lifeMs) continue;
            const t = local / puff.lifeMs;
            const sec = local / 1000;
            const easeOut = 1 - (1 - t) * (1 - t);
            const px = puff.x0 + puff.vx * sec * (1 - t * 0.36);
            const py = puff.y0 + puff.vy * sec * (1 - t * 0.36);
            const sz = puff.size0 + (puff.size1 - puff.size0) * easeOut;
            const alpha = puff.alpha * (t < 0.15 ? t / 0.15 : Math.pow(1 - (t - 0.15) / 0.85, 1.35));

            backCtx.save();
            backCtx.globalAlpha = alpha;
            backCtx.translate(px, py);
            backCtx.rotate(puff.rot0 + puff.rotSpeed * sec);
            backCtx.drawImage(smokeImg, -sz * 0.5, -sz * 0.5, sz, sz);
            backCtx.restore();
          }
        }

        // BACK 4: Transparent RGBA impact nova flash
        const burstLife = event.isMyWin ? 540 : 460;
        const burstImg = getCachedImage(burstSrc);
        if (burstImg && rawPostMs < burstLife) {
          const bt = rawPostMs / burstLife;
          const expand = 1 - Math.pow(1 - bt, 3);
          const burstAlpha = bt < 0.12 ? bt / 0.12 : Math.pow(1 - (bt - 0.12) / 0.88, 1.55);
          const drawSize = sim.maxSpan * (event.isMyWin ? 2.6 : 2.15) * (0.58 + expand * 0.54);

          backCtx.save();
          backCtx.globalCompositeOperation = "lighter";
          backCtx.globalAlpha = burstAlpha * (event.isMyWin ? 0.92 : 0.82);
          backCtx.drawImage(burstImg, sim.cx - drawSize * 0.5, sim.cy - drawSize * 0.5, drawSize, drawSize);
          backCtx.restore();
        }

        // FRONT 0: Crisp 160ms detonation core flash
        if (rawPostMs < 165) {
          const ft = rawPostMs / 165;
          const fAlpha = ft < 0.2 ? ft / 0.2 : Math.pow(1 - (ft - 0.2) / 0.8, 2.0);
          const fRad = sim.maxSpan * (0.58 + ft * 0.55);
          const fg = frontCtx.createRadialGradient(sim.cx, sim.cy, 0, sim.cx, sim.cy, fRad);
          if (event.isMyWin) {
            fg.addColorStop(0, `rgba(255, 255, 255, ${0.84 * fAlpha})`);
            fg.addColorStop(0.35, `rgba(165, 243, 252, ${0.56 * fAlpha})`);
            fg.addColorStop(0.68, `rgba(251, 191, 36, ${0.26 * fAlpha})`);
            fg.addColorStop(1, "rgba(0,0,0,0)");
          } else {
            fg.addColorStop(0, `rgba(255, 252, 232, ${0.78 * fAlpha})`);
            fg.addColorStop(0.38, `rgba(251, 191, 36, ${0.5 * fAlpha})`);
            fg.addColorStop(0.7, `rgba(249, 115, 22, ${0.24 * fAlpha})`);
            fg.addColorStop(1, "rgba(0,0,0,0)");
          }
          frontCtx.save();
          frontCtx.globalCompositeOperation = "lighter";
          frontCtx.fillStyle = fg;
          frontCtx.beginPath();
          frontCtx.arc(sim.cx, sim.cy, fRad, 0, Math.PI * 2);
          frontCtx.fill();
          frontCtx.restore();
        }

        // FRONT 1: Large painted 3D basalt boulders with pre-baked drop shadow stamp (0 shadowBlur!)
        for (const rock of sim.rocks) {
          const local = postMs - rock.delayMs;
          if (local < 0 || local >= rock.lifeMs) continue;
          const rockImg = getCachedImage(UI_ASSETS.tiles.vfxRocks[rock.spriteIdx] ?? "");
          if (!rockImg) continue;

          const t = local / rock.lifeMs;
          const sec = local / 1000;
          const drag = 1 - Math.min(0.42, sec * 0.54);
          const x = rock.x0 + rock.vx * sec * drag;
          const y = rock.y0 + rock.vy * sec + 0.5 * rock.gravity * sec * sec;
          const rot = rock.rot0 + rock.rotSpeed * sec;
          const popScale = t < 0.14 ? 0.72 + (t / 0.14) * 0.44 : 1.16 - ((t - 0.14) / 0.86) * 0.46;
          const tumbleY = 0.66 + 0.34 * Math.abs(Math.cos(rock.tumblePhase + sec * rock.tumbleSpeed));
          const alpha = t < 0.65 ? 1 : Math.max(0, 1 - (t - 0.65) / 0.35);
          const drawW = rock.size * popScale;
          const drawH = rock.size * popScale * tumbleY;

          frontCtx.save();
          frontCtx.globalAlpha = alpha;
          if (stamps.rockShadow) {
            frontCtx.drawImage(stamps.rockShadow, x - drawW * 0.65, y - drawH * 0.45 + 6, drawW * 1.3, drawH * 1.15);
          }
          frontCtx.translate(x, y);
          frontCtx.rotate(rot);
          frontCtx.drawImage(rockImg, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
          frontCtx.restore();
        }

        // FRONT 2: Faceted 3D glowing crystal/molten shards with additive glow stamps & comet trails (0 shadowBlur!)
        for (const cr of sim.crystals) {
          const local = postMs - cr.delayMs;
          if (local < 0 || local >= cr.lifeMs) continue;
          const crImg = getCachedImage(cr.spriteSrc);
          if (!crImg) continue;

          const t = local / cr.lifeMs;
          const sec = local / 1000;
          const drag = 1 - Math.min(0.38, sec * 0.46);
          const x = cr.x0 + cr.vx * sec * drag;
          const y = cr.y0 + cr.vy * sec + 0.5 * cr.gravity * sec * sec;
          const rot = cr.rot0 + cr.rotSpeed * sec;
          const scale = t < 0.15 ? 0.68 + (t / 0.15) * 0.5 : 1.18 - ((t - 0.15) / 0.85) * 0.48;
          const alpha = t < 0.68 ? 1 : Math.max(0, 1 - (t - 0.68) / 0.32);
          const drawSize = cr.size * scale;

          if (local < 280) {
            const prevSec = Math.max(0, sec - 0.042);
            const prevDrag = 1 - Math.min(0.38, prevSec * 0.46);
            const px = cr.x0 + cr.vx * prevSec * prevDrag;
            const py = cr.y0 + cr.vy * prevSec + 0.5 * cr.gravity * prevSec * prevSec;
            frontCtx.save();
            frontCtx.globalCompositeOperation = "lighter";
            frontCtx.globalAlpha = (1 - local / 280) * 0.72;
            frontCtx.strokeStyle = cr.trailColor;
            frontCtx.lineWidth = Math.max(2, drawSize * 0.22);
            frontCtx.lineCap = "round";
            frontCtx.beginPath();
            frontCtx.moveTo(px, py);
            frontCtx.lineTo(x, y);
            frontCtx.stroke();
            frontCtx.restore();
          }

          const gStamp = stamps[cr.glowKey];
          if (gStamp) {
            frontCtx.save();
            frontCtx.globalCompositeOperation = "lighter";
            frontCtx.globalAlpha = alpha * 0.58;
            const gs = drawSize * 1.65;
            frontCtx.drawImage(gStamp, x - gs * 0.5, y - gs * 0.5, gs, gs);
            frontCtx.restore();
          }

          frontCtx.save();
          frontCtx.globalAlpha = alpha;
          frontCtx.translate(x, y);
          frontCtx.rotate(rot);
          frontCtx.drawImage(crImg, -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize);
          frontCtx.restore();
        }

        // FRONT 3: 4-point diamond starburst glints sparkling along the emerging King's Crown
        if (sim.crownStars.length > 0) {
          frontCtx.save();
          frontCtx.globalCompositeOperation = "lighter";
          for (const st of sim.crownStars) {
            const local = rawPostMs - st.startMs;
            if (local < 0 || local >= st.lifeMs) continue;
            const t = local / st.lifeMs;
            const r = st.maxRadius * Math.sin(t * Math.PI);
            const a = Math.sin(t * Math.PI) * 0.95;
            drawFourPointStar(frontCtx, st.x, st.y, r, st.rot + t * 0.7, stamps[st.glowKey], a);
          }
          frontCtx.restore();
        }

        // FRONT 4: Luminous embers & diamond stardust via pre-baked glow stamps (0 shadowBlur!)
        frontCtx.save();
        frontCtx.globalCompositeOperation = "lighter";
        for (const sp of sim.burstSparks) {
          const local = postMs - sp.startMs;
          if (local < 0 || local >= sp.lifeMs) continue;
          const stamp = stamps[sp.glowKey];
          if (!stamp) continue;
          const t = local / sp.lifeMs;
          const sec = local / 1000;
          const x = sp.x0 + sp.vx * sec * (1 - t * 0.34);
          const y = sp.y0 + sp.vy * sec + 195 * sec * sec;
          const sz = sp.size * (1.25 - t * 0.55);
          frontCtx.globalAlpha = Math.pow(1 - t, 1.25);
          frontCtx.drawImage(stamp, x - sz, y - sz, sz * 2, sz * 2);
        }
        frontCtx.restore();
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      backCtx.clearRect(0, 0, cssW, cssH);
      frontCtx.clearRect(0, 0, cssW, cssH);
    };
  }, [event, reducedMotion]);

  if (reducedMotion || !event) return null;

  const canvasBounds: React.CSSProperties = {
    top: `-${CANVAS_BLEED_PX}px`,
    left: `-${CANVAS_BLEED_PX}px`,
    width: `calc(100% + ${CANVAS_BLEED_PX * 2}px)`,
    height: `calc(100% + ${CANVAS_BLEED_PX * 2}px)`,
  };

  return (
    <>
      <canvas
        ref={backCanvasRef}
        aria-hidden="true"
        data-testid="tile-shatter-canvas"
        className="pointer-events-none absolute z-[25]"
        style={canvasBounds}
      />
      <canvas
        ref={frontCanvasRef}
        aria-hidden="true"
        data-testid="tile-shatter-debris-canvas"
        className="pointer-events-none absolute z-[45]"
        style={canvasBounds}
      />
    </>
  );
});

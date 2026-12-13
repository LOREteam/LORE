"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { m, useMotionValue, useSpring, useTransform } from "motion/react";
import { useDialogFocusTrap } from "../hooks/useDialogFocusTrap";
import {
  VICTORY_CARD_OPEN_EVENT,
  type VictoryCardKind,
  type VictoryCardPayload,
} from "../lib/kaelPreferences";
import { renderVictoryCardPngBlob } from "../lib/victoryCardCanvas";
import { RasterIcon } from "./ui/RasterAsset";

interface CardTierConfig {
  label: string;
  tagline: string;
  imageSrc: string;
  backImageSrc: string;
  aspectRatio: string;
  plaqueTopPct: string;
  plaqueHeightPct: string;
  plaqueInsetXPct: string;
  plaqueCenterYRatio: number;
  plaqueMaxWidthRatio: number;
  amountClass: string;
  amountFill: string;
  amountGlow: string;
  dividerColor: string;
  foilGlow: string;
  backdropAura: string;
  auraPrimary: string;
  auraSecondary: string;
  dropShadowFilter: string;
  edgeFilter: string;
  sparkColor: string;
  shareButtonClass: string;
}

const CARD_CONFIG: Record<VictoryCardKind, CardTierConfig> = {
  regular: {
    label: "Round Victory",
    tagline: "MINING VICTORY · PLAYLORE.XYZ",
    imageSrc: "/assets/cards/victory-regular.webp",
    backImageSrc: "/assets/cards/victory-regular-back.webp",
    aspectRatio: "760 / 1074",
    plaqueTopPct: "70.4%",
    plaqueHeightPct: "15.6%",
    plaqueInsetXPct: "16.5%",
    plaqueCenterYRatio: 0.782,
    plaqueMaxWidthRatio: 0.65,
    amountClass:
      "text-[#fff9e8] [text-shadow:0_2px_6px_rgba(0,0,0,0.96),0_0_8px_rgba(34,211,238,0.28)]",
    amountFill: "#fff8df",
    amountGlow: "rgba(34, 211, 238, 0.34)",
    dividerColor: "rgba(103, 232, 249, 0.45)",
    foilGlow: "rgba(56, 189, 248, 0.22)",
    backdropAura:
      "radial-gradient(circle at 50% 45%, rgba(34,211,238,0.09) 0%, rgba(251,191,36,0.04) 38%, rgba(0,0,0,0) 68%)",
    auraPrimary: "rgba(34, 211, 238, 0.16)",
    auraSecondary: "rgba(251, 191, 36, 0.08)",
    dropShadowFilter:
      "drop-shadow(0 22px 30px rgba(0,0,0,0.88)) drop-shadow(0 0 12px rgba(56,189,248,0.16))",
    edgeFilter: "brightness(0.42) sepia(0.65) hue-rotate(-8deg) saturate(1.35)",
    sparkColor: "#67e8f9",
    shareButtonClass:
      "border-cyan-300/60 bg-linear-to-r from-[#0e4a5b] via-[#14748c] to-[#0e4a5b] text-white hover:brightness-115",
  },
  surge: {
    label: "Surge Jackpot",
    tagline: "DAILY FORGE · JACKPOT CRACKED",
    imageSrc: "/assets/cards/victory-surge.webp",
    backImageSrc: "/assets/cards/victory-surge-back.webp",
    aspectRatio: "760 / 1063",
    plaqueTopPct: "71.4%",
    plaqueHeightPct: "14.0%",
    plaqueInsetXPct: "18.5%",
    plaqueCenterYRatio: 0.784,
    plaqueMaxWidthRatio: 0.61,
    amountClass:
      "text-[#fef3b0] [text-shadow:0_2px_6px_rgba(0,0,0,0.96),0_0_9px_rgba(245,158,11,0.34)]",
    amountFill: "#fef08a",
    amountGlow: "rgba(245, 158, 11, 0.38)",
    dividerColor: "rgba(251, 191, 36, 0.48)",
    foilGlow: "rgba(251, 191, 36, 0.25)",
    backdropAura:
      "radial-gradient(circle at 50% 45%, rgba(245,158,11,0.11) 0%, rgba(192,132,252,0.05) 38%, rgba(0,0,0,0) 68%)",
    auraPrimary: "rgba(245, 158, 11, 0.19)",
    auraSecondary: "rgba(192, 132, 252, 0.08)",
    dropShadowFilter:
      "drop-shadow(0 24px 32px rgba(0,0,0,0.9)) drop-shadow(0 0 14px rgba(245,158,11,0.2))",
    edgeFilter: "brightness(0.5) sepia(0.82) hue-rotate(-6deg) saturate(1.75)",
    sparkColor: "#fcd34d",
    shareButtonClass:
      "border-amber-300/70 bg-linear-to-r from-[#8c4f0d] via-[#cf7d18] to-[#8c4f0d] text-white hover:brightness-115",
  },
  grand: {
    label: "Grand Jackpot",
    tagline: "MOON VAULT · LEGENDARY PULL",
    imageSrc: "/assets/cards/victory-grand.webp",
    backImageSrc: "/assets/cards/victory-grand-back.webp",
    aspectRatio: "760 / 1121",
    plaqueTopPct: "70.4%",
    plaqueHeightPct: "14.6%",
    plaqueInsetXPct: "17.5%",
    plaqueCenterYRatio: 0.777,
    plaqueMaxWidthRatio: 0.63,
    amountClass:
      "text-[#f6dcff] [text-shadow:0_2px_6px_rgba(0,0,0,0.96),0_0_10px_rgba(192,132,252,0.38)]",
    amountFill: "#f5d0fe",
    amountGlow: "rgba(192, 132, 252, 0.4)",
    dividerColor: "rgba(216, 180, 254, 0.5)",
    foilGlow: "rgba(192, 132, 252, 0.26)",
    backdropAura:
      "radial-gradient(circle at 50% 45%, rgba(168,85,247,0.12) 0%, rgba(56,189,248,0.05) 40%, rgba(0,0,0,0) 68%)",
    auraPrimary: "rgba(168, 85, 247, 0.21)",
    auraSecondary: "rgba(56, 189, 248, 0.09)",
    dropShadowFilter:
      "drop-shadow(0 24px 34px rgba(0,0,0,0.92)) drop-shadow(0 0 16px rgba(168,85,247,0.22))",
    edgeFilter: "brightness(0.48) sepia(0.35) hue-rotate(220deg) saturate(1.6)",
    sparkColor: "#e9d5ff",
    shareButtonClass:
      "border-purple-300/70 bg-linear-to-r from-[#4c1d95] via-[#7c3aed] to-[#4c1d95] text-white hover:brightness-115",
  },
};

const EDGE_LAYERS = [-2, -4, -6, -8, -10, -12] as const;

const AMBIENT_SPARKS = [
  { id: 0, left: "14%", top: "24%", size: 3, delay: "0s" },
  { id: 1, left: "86%", top: "20%", size: 3.5, delay: "0.7s" },
  { id: 2, left: "10%", top: "58%", size: 2.5, delay: "1.3s" },
  { id: 3, left: "89%", top: "54%", size: 3, delay: "0.4s" },
  { id: 4, left: "22%", top: "82%", size: 2.5, delay: "1.8s" },
  { id: 5, left: "78%", top: "80%", size: 3, delay: "1.1s" },
];

export function buildVictoryCardShareUrl(payload: VictoryCardPayload): string {
  const cleanAmount = payload.amountText.replace(/^\+/, "").trim();
  const shareUrl = "https://playlore.xyz";

  const headline =
    payload.kind === "grand"
      ? `Hit the GRAND JACKPOT in LORE: +${cleanAmount} LINEA!`
      : payload.kind === "surge"
        ? `Hit the SURGE JACKPOT in LORE: +${cleanAmount} LINEA!`
        : `Won +${cleanAmount} LINEA mining in LORE!`;

  const text = `${headline}\n${shareUrl}\n#LORE #Linea`;
  const params = new URLSearchParams({ text });
  return `https://x.com/intent/tweet?${params.toString()}`;
}

export const VictoryCard3DModal = React.memo(function VictoryCard3DModal({
  reducedMotion = false,
}: {
  reducedMotion?: boolean;
}) {
  const [payload, setPayload] = useState<VictoryCardPayload | null>(null);
  const [isFlipped, setIsFlipped] = useState(false);
  const [shareHint, setShareHint] = useState<string | null>(null);
  const [savingPng, setSavingPng] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const stageRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const frontGlareRef = useRef<HTMLDivElement | null>(null);
  const backGlareRef = useRef<HTMLDivElement | null>(null);
  const isHoveredRef = useRef(false);
  const idleControlsRef = useRef<{ pause: () => void; resume: () => void } | null>(null);
  const cachedPngRef = useRef<{ key: string; blob: Blob } | null>(null);
  const hintTimerRef = useRef<number | null>(null);

  const applyGlareToDom = useCallback((x: number, y: number, active: boolean, foilGlow: string) => {
    if (frontGlareRef.current) {
      frontGlareRef.current.style.opacity = active ? "0.42" : "0.14";
      frontGlareRef.current.style.background = `radial-gradient(circle at ${x}% ${y}%, rgba(255,255,255,0.3) 0%, ${foilGlow} 28%, rgba(255,255,255,0) 60%)`;
    }
    if (backGlareRef.current) {
      backGlareRef.current.style.opacity = active ? "0.36" : "0.12";
      backGlareRef.current.style.background = `radial-gradient(circle at ${100 - x}% ${y}%, rgba(255,248,225,0.34) 0%, ${foilGlow} 26%, rgba(255,255,255,0) 60%)`;
    }
  }, []);

  const rawRotateX = useMotionValue(0);
  const rawRotateY = useMotionValue(0);
  const flipTargetY = useMotionValue(0);

  const springRotateX = useSpring(rawRotateX, { stiffness: 170, damping: 18, mass: 0.72 });
  const springTiltY = useSpring(rawRotateY, { stiffness: 170, damping: 18, mass: 0.72 });
  const springFlipY = useSpring(flipTargetY, { stiffness: 120, damping: 18, mass: 0.9 });

  const combinedRotateY = useTransform(
    [springTiltY, springFlipY],
    ([tilt, flip]: number[]) => tilt + flip,
  );
  const sheenShiftX = useTransform(springTiltY, [-24, 24], [-42, 42]);
  const shadowShiftX = useTransform(springTiltY, [-24, 24], [18, -18]);
  const shadowShiftY = useTransform(springRotateX, [-18, 18], [-12, 16]);

  const showTempHint = useCallback((message: string, ms = 3200) => {
    setShareHint(message);
    if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = window.setTimeout(() => {
      setShareHint(null);
      hintTimerRef.current = null;
    }, ms);
  }, []);

  const handleClose = useCallback(() => {
    setPayload(null);
    setIsFlipped(false);
    setShareHint(null);
    isHoveredRef.current = false;
    rawRotateX.set(0);
    rawRotateY.set(0);
    flipTargetY.set(0);
  }, [flipTargetY, rawRotateX, rawRotateY]);

  const dialogRef = useDialogFocusTrap<HTMLDivElement>(payload !== null, handleClose);

  useEffect(() => {
    return () => {
      if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOpen = (event: Event) => {
      const detail = (event as CustomEvent<VictoryCardPayload | undefined>).detail;
      if (!detail) return;
      setIsFlipped(false);
      setShareHint(null);
      isHoveredRef.current = false;
      flipTargetY.set(0);
      // Dramatic physical 3D entrance sweep so thickness & foil catch the eye immediately
      if (!reducedMotion) {
        rawRotateY.jump(-30);
        rawRotateX.jump(10);
      }
      rawRotateY.set(7);
      rawRotateX.set(-3);
      setPayload(detail);
    };
    window.addEventListener(VICTORY_CARD_OPEN_EVENT, handleOpen);
    return () => window.removeEventListener(VICTORY_CARD_OPEN_EVENT, handleOpen);
  }, [flipTargetY, rawRotateX, rawRotateY, reducedMotion]);

  // Continuous gentle 3D showcase float via direct DOM refs (ZERO React setState, pauses when hidden or hovered!)
  useEffect(() => {
    if (!payload || reducedMotion) {
      idleControlsRef.current = null;
      return;
    }
    const foilGlow = CARD_CONFIG[payload.kind].foilGlow;
    let rafId = 0;
    let elapsedMs = 0;
    let lastTs = 0;

    const pause = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastTs = 0;
    };

    const animateIdle = (now: number) => {
      rafId = 0;
      if (document.hidden || isHoveredRef.current) {
        lastTs = 0;
        return;
      }
      if (lastTs > 0) {
        elapsedMs += Math.min(64, now - lastTs);
      }
      lastTs = now;
      const t = elapsedMs / 1000;
      const idleY = Math.sin(t * 1.15) * 10.5;
      const idleX = Math.cos(t * 0.85) * 4.5;
      rawRotateY.set(idleY);
      rawRotateX.set(idleX);
      applyGlareToDom(
        Math.round(50 + Math.sin(t * 1.15) * 24),
        Math.round(36 + Math.cos(t * 0.85) * 16),
        false,
        foilGlow,
      );
      rafId = window.requestAnimationFrame(animateIdle);
    };

    const resume = () => {
      if (rafId !== 0 || document.hidden || isHoveredRef.current) return;
      lastTs = 0;
      rafId = window.requestAnimationFrame(animateIdle);
    };

    const handleVisibility = () => {
      if (document.hidden) pause();
      else resume();
    };

    idleControlsRef.current = { pause, resume };
    document.addEventListener("visibilitychange", handleVisibility);
    resume();

    return () => {
      pause();
      idleControlsRef.current = null;
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [applyGlareToDom, payload, rawRotateX, rawRotateY, reducedMotion]);

  // Pre-render personalized PNG in background so Share on X can copy immediately inside click gesture
  const buildCardPng = useCallback(async (activePayload: VictoryCardPayload): Promise<Blob> => {
    const cfg = CARD_CONFIG[activePayload.kind];
    const cacheKey = `${activePayload.kind}|${activePayload.amountText}`;
    if (cachedPngRef.current?.key === cacheKey) {
      return cachedPngRef.current.blob;
    }
    const blob = await renderVictoryCardPngBlob({
      kind: activePayload.kind,
      imageSrc: cfg.imageSrc,
      amountText: activePayload.amountText,
      tagline: cfg.tagline,
      plaqueCenterYRatio: cfg.plaqueCenterYRatio,
      plaqueMaxWidthRatio: cfg.plaqueMaxWidthRatio,
      amountFill: cfg.amountFill,
      amountGlow: cfg.amountGlow,
      auraPrimary: cfg.auraPrimary,
      auraSecondary: cfg.auraSecondary,
    });
    cachedPngRef.current = { key: cacheKey, blob };
    return blob;
  }, []);

  useEffect(() => {
    if (!payload) return;
    let cancelled = false;
    void buildCardPng(payload).catch(() => {
      if (!cancelled) cachedPngRef.current = null;
    });
    return () => {
      cancelled = true;
    };
  }, [buildCardPng, payload]);

  const handlePointerEnter = useCallback(() => {
    if (reducedMotion || !payload) return;
    isHoveredRef.current = true;
    idleControlsRef.current?.pause();
    const el = stageRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      stageRectRef.current = { left: r.left, top: r.top, width: r.width, height: r.height };
    }
  }, [payload, reducedMotion]);

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (reducedMotion || !payload) return;
      let rect = stageRectRef.current;
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        const el = stageRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        rect = { left: r.left, top: r.top, width: r.width, height: r.height };
        stageRectRef.current = rect;
      }
      if (rect.width <= 0 || rect.height <= 0) return;
      if (!isHoveredRef.current) {
        isHoveredRef.current = true;
        idleControlsRef.current?.pause();
      }
      const px = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
      const py = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
      rawRotateY.set((px - 0.5) * 44);
      rawRotateX.set((0.5 - py) * 32);
      applyGlareToDom(Math.round(px * 100), Math.round(py * 100), true, CARD_CONFIG[payload.kind].foilGlow);
    },
    [applyGlareToDom, payload, rawRotateX, rawRotateY, reducedMotion],
  );

  const handlePointerLeave = useCallback(() => {
    isHoveredRef.current = false;
    stageRectRef.current = null;
    idleControlsRef.current?.resume();
  }, []);

  const handleToggleFlip = useCallback(() => {
    setIsFlipped((prev) => {
      const next = !prev;
      flipTargetY.set(next ? 180 : 0);
      return next;
    });
  }, [flipTargetY]);

  const handleShareOnX = useCallback(async () => {
    if (!payload || typeof window === "undefined") return;
    const intentUrl = buildVictoryCardShareUrl(payload);

    // Copy personalized PNG to clipboard BEFORE opening the X tab so document focus is still active
    // (opening a new tab first causes Chromium to reject clipboard.write with NotAllowedError).
    let pngCopied = false;
    if (typeof navigator !== "undefined" && navigator.clipboard && typeof ClipboardItem !== "undefined") {
      try {
        const cacheKey = `${payload.kind}|${payload.amountText}`;
        const blob =
          cachedPngRef.current?.key === cacheKey
            ? cachedPngRef.current.blob
            : await buildCardPng(payload);
        await Promise.race([
          navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]),
          new Promise<void>((_, reject) => window.setTimeout(() => reject(new Error("clipboard-timeout")), 350)),
        ]);
        pngCopied = true;
      } catch {
        pngCopied = false;
      }
    }

    if (pngCopied) {
      showTempHint("Card PNG copied — press Ctrl+V in X to attach", 4600);
    }
    window.open(intentUrl, "_blank", "noopener,noreferrer");
  }, [buildCardPng, payload, showTempHint]);

  const handleSavePng = useCallback(async () => {
    if (!payload || typeof window === "undefined" || savingPng) return;
    setSavingPng(true);
    try {
      const blob = await buildCardPng(payload);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `lore-${payload.kind}-victory-card.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      showTempHint("Saved personalized 3D card PNG", 2600);
    } catch {
      showTempHint("Could not export PNG in this browser", 2600);
    } finally {
      setSavingPng(false);
    }
  }, [buildCardPng, payload, savingPng, showTempHint]);

  if (!payload || typeof document === "undefined") return null;

  const cfg = CARD_CONFIG[payload.kind];
  const cleanAmount = payload.amountText.replace(/^\+/, "").trim();
  const maskStyles: React.CSSProperties = {
    maskImage: `url(${cfg.imageSrc})`,
    WebkitMaskImage: `url(${cfg.imageSrc})`,
    maskSize: "100% 100%",
    WebkitMaskSize: "100% 100%",
    maskRepeat: "no-repeat",
    WebkitMaskRepeat: "no-repeat",
    maskPosition: "center",
    WebkitMaskPosition: "center",
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`LORE ${cfg.label} 3D Card`}
      data-testid="victory-card-3d-modal"
      className="fixed inset-0 z-[340] flex items-center justify-center bg-[radial-gradient(circle_at_50%_44%,rgba(16,13,18,0.88)_0%,rgba(6,5,9,0.95)_100%)] p-3 sm:p-4 animate-fade-in"
      onClick={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      {/* Tier atmospheric halo floating softly in the dark cavern behind the sculpted 3D artifact */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{ background: cfg.backdropAura }}
      />

      <div
        ref={dialogRef}
        tabIndex={-1}
        className="relative z-10 flex w-full max-w-[21.5rem] sm:max-w-[24.5rem] flex-col items-center gap-3 focus:outline-none"
      >
        {/* True Sculpted Physical 3D Relic Stage — ZERO outer rectangular box or background */}
        <div
          ref={stageRef}
          onPointerEnter={handlePointerEnter}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onClick={handleToggleFlip}
          title="Move cursor to tilt · Click to flip 3D"
          className="relative flex w-full max-w-[min(20.75rem,78vw)] cursor-pointer items-center justify-center py-1 select-none"
          style={{ perspective: "1200px" }}
        >
          <m.div
            data-testid="victory-card-3d-surface"
            data-flipped={isFlipped ? "true" : "false"}
            style={
              reducedMotion
                ? {
                    aspectRatio: cfg.aspectRatio,
                    transformStyle: "preserve-3d",
                    rotateY: isFlipped ? 180 : 0,
                  }
                : {
                    aspectRatio: cfg.aspectRatio,
                    rotateX: springRotateX,
                    rotateY: combinedRotateY,
                    transformStyle: "preserve-3d",
                  }
            }
            className="relative w-full bg-transparent will-change-transform"
          >
            {/* 1. Dynamic sculpted ground shadow drifting behind card in 3D space (zero live blur filter!) */}
            {!reducedMotion && (
              <m.div
                aria-hidden="true"
                style={{
                  x: shadowShiftX,
                  y: shadowShiftY,
                  transform: "translateZ(-36px) scale(1.04)",
                  background:
                    "radial-gradient(ellipse 46% 48% at 50% 52%, rgba(0,0,0,0.78) 0%, rgba(0,0,0,0.44) 46%, rgba(0,0,0,0) 76%)",
                }}
                className="pointer-events-none absolute -inset-4 opacity-85"
              />
            )}

            {/* 2. Solid 3D Extruded Metallic Slab Thickness (6 sculpted Z-slices matching outer crystals & frame) */}
            {!reducedMotion &&
              EDGE_LAYERS.map((zDepth) => (
                <div
                  key={zDepth}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{
                    transform: `translateZ(${zDepth}px)`,
                    filter: cfg.edgeFilter,
                  }}
                >
                  <RasterIcon
                    src={cfg.imageSrc}
                    alt=""
                    className="h-full w-full object-contain"
                  />
                </div>
              ))}

            {/* 3. Hand-Painted Sculpted 3D Collector Card Back (exact mirrored RGBA silhouette) */}
            <div
              data-testid="victory-card-3d-back"
              aria-hidden={!isFlipped}
              className="pointer-events-none absolute inset-0"
              style={{
                transform: "translateZ(-13px) rotateY(180deg)",
                backfaceVisibility: "hidden",
                WebkitBackfaceVisibility: "hidden",
                filter: cfg.dropShadowFilter,
              }}
            >
              <RasterIcon
                src={cfg.backImageSrc}
                alt={`${cfg.label} collector card back`}
                className="h-full w-full object-contain select-none"
              />
            </div>

            {/* 3b. Subtle metallic relief sheen across the sculpted card back */}
            {!reducedMotion && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 overflow-hidden"
                style={{
                  maskImage: `url(${cfg.backImageSrc})`,
                  WebkitMaskImage: `url(${cfg.backImageSrc})`,
                  maskSize: "100% 100%",
                  WebkitMaskSize: "100% 100%",
                  maskRepeat: "no-repeat",
                  WebkitMaskRepeat: "no-repeat",
                  maskPosition: "center",
                  WebkitMaskPosition: "center",
                  transform: "translateZ(-15px) rotateY(180deg)",
                  backfaceVisibility: "hidden",
                  WebkitBackfaceVisibility: "hidden",
                }}
              >
                <div
                  ref={backGlareRef}
                  className="absolute inset-0 transition-opacity duration-200"
                  style={{
                    opacity: 0.12,
                    background: `radial-gradient(circle at 62% 26%, rgba(255,248,225,0.34) 0%, ${cfg.foilGlow} 26%, rgba(255,255,255,0) 60%)`,
                    mixBlendMode: "screen",
                  }}
                />
              </div>
            )}

            {/* 4. Sculpted Hand-Painted Front Face (100% transparent RGBA outside the sculpted metal & crystals) */}
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                transform: "translateZ(2px)",
                backfaceVisibility: "hidden",
                WebkitBackfaceVisibility: "hidden",
                filter: cfg.dropShadowFilter,
              }}
            >
              <RasterIcon
                src={cfg.imageSrc}
                alt={`${cfg.label} collector card`}
                className="h-full w-full object-contain select-none"
              />
            </div>

            {/* 5. Restrained Silhouette-Masked Holographic Foil & Specular Glint */}
            {!reducedMotion && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 overflow-hidden"
                style={{
                  ...maskStyles,
                  transform: "translateZ(6px)",
                  backfaceVisibility: "hidden",
                  WebkitBackfaceVisibility: "hidden",
                }}
              >
                <div
                  ref={frontGlareRef}
                  className="absolute inset-0 transition-opacity duration-200"
                  style={{
                    opacity: 0.14,
                    background: `radial-gradient(circle at 38% 26%, rgba(255,255,255,0.3) 0%, ${cfg.foilGlow} 28%, rgba(255,255,255,0) 60%)`,
                    mixBlendMode: "screen",
                  }}
                />
                <m.div
                  style={{ x: sheenShiftX }}
                  className="absolute -inset-x-20 inset-y-0 opacity-22"
                >
                  <div
                    className="h-full w-full"
                    style={{
                      background:
                        "linear-gradient(112deg, transparent 26%, rgba(255,248,214,0.22) 40%, rgba(168,85,247,0.12) 47%, rgba(103,232,249,0.16) 53%, transparent 65%)",
                      mixBlendMode: "color-dodge",
                    }}
                  />
                </m.div>
              </div>
            )}

            {/* 6. Floating 3D Embossed Payout Typography directly over the clean painted lower stone plaque */}
            <div
              className="pointer-events-none absolute z-10 flex flex-col items-center justify-center px-1 text-center"
              style={{
                top: cfg.plaqueTopPct,
                height: cfg.plaqueHeightPct,
                left: cfg.plaqueInsetXPct,
                right: cfg.plaqueInsetXPct,
                transform: reducedMotion ? "translateZ(4px)" : "translateZ(20px)",
                backfaceVisibility: "hidden",
                WebkitBackfaceVisibility: "hidden",
              }}
            >
              <div
                data-testid="victory-card-amount"
                className={`lore-hud-number max-w-full truncate font-black leading-none tracking-[-0.015em] text-[1.35rem] sm:text-[1.55rem] ${cfg.amountClass}`}
              >
                +{cleanAmount} <span className="lore-display text-[0.72em] tracking-[0.05em]">LINEA</span>
              </div>
              <div
                aria-hidden="true"
                className="my-1.5 h-px w-[58%]"
                style={{
                  background: `linear-gradient(90deg, transparent, ${cfg.dividerColor}, transparent)`,
                }}
              />
              <div
                data-testid="victory-card-tagline"
                className="lore-display max-w-full truncate text-[8.5px] sm:text-[9.5px] font-bold uppercase tracking-[0.11em] text-[#efe3cf]/92 [text-shadow:0_1px_4px_rgba(0,0,0,0.96)]"
              >
                {cfg.tagline}
              </div>
            </div>

            {/* 7. Whisper-soft 3D floating crystal motes in front of the sculpted artifact */}
            {!reducedMotion && !isFlipped && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-55"
                style={{
                  transform: "translateZ(28px)",
                  backfaceVisibility: "hidden",
                  WebkitBackfaceVisibility: "hidden",
                }}
              >
                {AMBIENT_SPARKS.map((spark) => (
                  <span
                    key={spark.id}
                    className="animate-synced-pulse absolute rounded-full"
                    style={{
                      left: spark.left,
                      top: spark.top,
                      width: `${spark.size}px`,
                      height: `${spark.size}px`,
                      animationDelay: spark.delay,
                      background: `radial-gradient(circle, #ffffff 0%, ${cfg.sparkColor} 55%, transparent 100%)`,
                      boxShadow: `0 0 5px ${cfg.sparkColor}`,
                    }}
                  />
                ))}
              </div>
            )}
          </m.div>
        </div>

        <p className="min-h-[1.1rem] text-center text-[11px] font-medium text-[#d8cbb8]/88">
          {shareHint ?? (isFlipped ? "Click card to return to front face" : "Tilt cursor to inspect 3D slab · Click card to flip")}
        </p>

        {/* Share on X (copies personalized PNG before opening X) + Save PNG + Flip 3D + Close */}
        <div className="flex w-full max-w-full items-center justify-center gap-1.5">
          <button
            type="button"
            data-testid="victory-card-share-x"
            onClick={() => void handleShareOnX()}
            className={`lore-pressable lore-display inline-flex min-h-11 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 sm:px-3.5 py-2 text-[11px] sm:text-[11.5px] font-bold uppercase tracking-[0.05em] sm:tracking-[0.07em] shadow-[0_8px_20px_rgba(0,0,0,0.7)] transition-[filter,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85 ${cfg.shareButtonClass}`}
          >
            <svg aria-hidden="true" className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="currentColor">
              <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
            </svg>
            <span>Share on X</span>
          </button>

          <button
            type="button"
            data-testid="victory-card-save-png"
            onClick={() => void handleSavePng()}
            disabled={savingPng}
            className="lore-pressable inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#8c6b4d]/60 bg-linear-to-b from-[#26201c]/95 to-[#151217]/95 px-2.5 sm:px-3 py-2 text-[11px] sm:text-[11.5px] font-semibold text-[#f3e6d0] shadow-[0_6px_16px_rgba(0,0,0,0.65)] transition-colors hover:brightness-115 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85 disabled:opacity-60"
            title="Download personalized 3D card PNG"
          >
            {savingPng ? "..." : "PNG"}
          </button>

          <button
            type="button"
            data-testid="victory-card-flip"
            onClick={handleToggleFlip}
            className="lore-pressable inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#8c6b4d]/60 bg-linear-to-b from-[#26201c]/95 to-[#151217]/95 px-2.5 sm:px-3 py-2 text-[11px] sm:text-[11.5px] font-semibold text-[#f3e6d0] shadow-[0_6px_16px_rgba(0,0,0,0.65)] transition-colors hover:brightness-115 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85"
            title="Flip 3D card"
          >
            Flip
          </button>

          <button
            type="button"
            data-testid="victory-card-close"
            onClick={handleClose}
            className="lore-pressable inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-[#15131a]/95 px-2.5 sm:px-3 py-2 text-[11px] sm:text-[11.5px] font-semibold text-[#cbbda9] transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85"
          >
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
});

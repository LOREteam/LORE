"use client";

import React, { useCallback, useEffect, useState } from "react";
import { m, useMotionValue, useSpring, useTransform } from "motion/react";
import { UI_ASSETS } from "../../config/uiAssets";
import { useSound } from "../hooks/useSound";
import { RasterIcon, RasterLayer } from "./ui/RasterAsset";

interface PageBackdropProps {
  motionReady: boolean;
  reducedMotion: boolean;
}

export const PageBackdrop = React.memo(function PageBackdrop({
  motionReady,
  reducedMotion,
}: PageBackdropProps) {
  void motionReady;
  void reducedMotion;

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#1a110b]"
      aria-hidden="true"
    >
      <RasterLayer src={UI_ASSETS.background.lattice} fit="cover" fetchPriority="high" className="bg-cover bg-center" />
    </div>
  );
});

interface ChipSpark {
  id: number;
  cx: string;
  cy: string;
  cr: string;
  color: string;
  size: number;
}

const CRYSTAL_CHIP_SPECS: ReadonlyArray<{ cx: number; cy: number; cr: number }> = [
  { cx: -32, cy: -26, cr: -115 },
  { cx: 34, cy: -28, cr: 110 },
  { cx: -38, cy: 14, cr: -85 },
  { cx: 36, cy: 18, cr: 95 },
  { cx: -12, cy: -42, cr: -140 },
  { cx: 16, cy: -38, cr: 135 },
  { cx: 2, cy: 28, cr: 70 },
];

/**
 * Corner crystals are anchored firmly to their outer viewport corners (`origin-top-left`,
 * `origin-bottom-left`, `origin-bottom-right`) with negative corner bleed and subtle
 * corner-anchored pivot/scale so they NEVER lift off or float away from the screen edge.
 */
const CORNER_CRYSTALS = [
  {
    id: "tl",
    src: UI_ASSETS.background.crystalsTl,
    wrapperClass: "-left-3 -top-2.5 w-[6.6rem] origin-top-left opacity-95",
    rotateSign: 1,
    palette: ["#c084fc", "#e879f9", "#f5d0fe", "#a855f7"],
    sparkOrigin: "left-[56%] top-[56%]",
  },
  {
    id: "bl",
    src: UI_ASSETS.background.crystalsBl,
    wrapperClass: "-bottom-2.5 -left-3 w-[7.1rem] origin-bottom-left opacity-100",
    rotateSign: -1,
    palette: ["#a855f7", "#d8b4fe", "#22d3ee", "#f3e8ff"],
    sparkOrigin: "left-[58%] top-[44%]",
  },
  {
    id: "br",
    src: UI_ASSETS.background.crystalsBr,
    wrapperClass: "-bottom-2.5 -right-3 w-[7.4rem] origin-bottom-right opacity-95",
    rotateSign: 1,
    palette: ["#22d3ee", "#c084fc", "#67e8f9", "#fde68a"],
    sparkOrigin: "left-[42%] top-[44%]",
  },
] as const;

function InteractiveCornerCrystal({
  corner,
  springX,
  springY,
  reducedMotion,
  onChime,
}: {
  corner: (typeof CORNER_CRYSTALS)[number];
  springX: ReturnType<typeof useSpring>;
  springY: ReturnType<typeof useSpring>;
  reducedMotion: boolean;
  onChime: (combo: number) => void;
}) {
  const [sparks, setSparks] = useState<ChipSpark[]>([]);
  const [combo, setCombo] = useState(0);
  const [recoilKey, setRecoilKey] = useState(0);

  // Subtle corner-pinned rotation & gentle zoom (base stays rooted into the viewport edge!)
  const rotate = useTransform(springX, (vx) =>
    reducedMotion ? 0 : vx * 1.35 * corner.rotateSign,
  );
  const scale = useTransform(springY, (vy) =>
    reducedMotion ? 1 : 1.02 + Math.abs(vy) * 0.02,
  );

  const handleClick = useCallback(() => {
    const nextCombo = combo + 1;
    setCombo(nextCombo);
    onChime(nextCombo);
    if (reducedMotion) return;

    setRecoilKey((k) => k + 1);
    const burstId = Date.now() + Math.floor(Math.random() * 1000);
    const created: ChipSpark[] = CRYSTAL_CHIP_SPECS.map((spec, idx) => ({
      id: burstId + idx,
      cx: `${Math.round(spec.cx * (0.8 + Math.random() * 0.45))}px`,
      cy: `${Math.round(spec.cy * (0.8 + Math.random() * 0.45))}px`,
      cr: `${spec.cr}deg`,
      color: corner.palette[idx % corner.palette.length],
      size: 5 + (idx % 3) * 2,
    }));
    setSparks(created);
    window.setTimeout(() => {
      setSparks((prev) => (prev === created ? [] : prev));
    }, 660);
  }, [combo, corner.palette, onChime, reducedMotion]);

  return (
    <m.div
      style={reducedMotion ? undefined : { rotate, scale }}
      className={`pointer-events-auto absolute ${corner.wrapperClass}`}
    >
      <m.button
        key={recoilKey}
        type="button"
        onClick={handleClick}
        aria-label="Tap tabletop crystal cluster"
        tabIndex={-1}
        whileHover={reducedMotion ? undefined : { scale: 1.03 }}
        whileTap={reducedMotion ? undefined : { scale: 0.96 }}
        transition={{ type: "spring", stiffness: 420, damping: 22 }}
        className="relative block w-full cursor-pointer border-0 bg-transparent p-0 focus:outline-none"
      >
        <RasterIcon src={corner.src} alt="" className="h-auto w-full object-contain pointer-events-none select-none" />
        {sparks.length > 0 && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute ${corner.sparkOrigin} z-20`}
          >
            {sparks.map((spark) => (
              <span
                key={spark.id}
                className="lore-crystal-chip absolute left-0 top-0 block"
                style={
                  {
                    width: `${spark.size}px`,
                    height: `${Math.round(spark.size * 1.45)}px`,
                    backgroundColor: spark.color,
                    clipPath: "polygon(50% 0%, 100% 42%, 50% 100%, 0% 42%)",
                    boxShadow: `0 0 8px ${spark.color}`,
                    "--cx": spark.cx,
                    "--cy": spark.cy,
                    "--cr": spark.cr,
                  } as React.CSSProperties
                }
              />
            ))}
          </span>
        )}
      </m.button>
    </m.div>
  );
}

/**
 * Compact, jewel-like hand-painted crystal clusters rooted firmly into the outer viewport corners
 * (corner-anchored subtle perspective motion + clickable crystal sparks, never detaching from edges).
 */
export const ForegroundCrystals = React.memo(function ForegroundCrystals({
  reducedMotion = false,
}: {
  reducedMotion?: boolean;
}) {
  const { playCrystalChime } = useSound();
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const springX = useSpring(rawX, { stiffness: 80, damping: 24, mass: 0.85 });
  const springY = useSpring(rawY, { stiffness: 80, damping: 24, mass: 0.85 });

  useEffect(() => {
    if (reducedMotion || typeof window === "undefined") {
      rawX.set(0);
      rawY.set(0);
      return;
    }
    const finePointer =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    if (!finePointer) return;

    let pendingNx = 0;
    let pendingNy = 0;
    let rafId = 0;
    const flush = () => {
      rafId = 0;
      rawX.set(pendingNx);
      rawY.set(pendingNy);
    };
    const handleMove = (event: PointerEvent) => {
      pendingNx = Math.max(-1, Math.min(1, (event.clientX / Math.max(1, window.innerWidth) - 0.5) * 2));
      pendingNy = Math.max(-1, Math.min(1, (event.clientY / Math.max(1, window.innerHeight) - 0.5) * 2));
      if (rafId === 0) rafId = window.requestAnimationFrame(flush);
    };

    window.addEventListener("pointermove", handleMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", handleMove);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [reducedMotion, rawX, rawY]);

  return (
    <div
      className="pointer-events-none fixed inset-0 z-[45] hidden overflow-hidden lg:block"
      aria-hidden="true"
    >
      {CORNER_CRYSTALS.map((corner) => (
        <InteractiveCornerCrystal
          key={corner.id}
          corner={corner}
          springX={springX}
          springY={springY}
          reducedMotion={reducedMotion}
          onChime={playCrystalChime}
        />
      ))}
    </div>
  );
});

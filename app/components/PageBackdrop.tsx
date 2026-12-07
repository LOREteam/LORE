"use client";

import React from "react";
import { UI_ASSETS } from "../../config/uiAssets";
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

/**
 * Compact, jewel-like hand-painted crystal clusters sitting on the foreground tabletop layer
 * around the outer viewport corners (never blocking interactive controls).
 */
export const ForegroundCrystals = React.memo(function ForegroundCrystals() {
  return (
    <div
      className="pointer-events-none fixed inset-0 z-[45] hidden overflow-hidden lg:block"
      aria-hidden="true"
    >
      {/* Top-left faceted amethyst crystal cluster framing Kael's hood & gothic shield wing */}
      <div className="absolute -left-2 -top-1 w-[6.4rem] opacity-95 drop-shadow-[0_8px_14px_rgba(0,0,0,0.72)]">
        <RasterIcon src={UI_ASSETS.background.crystalsTl} alt="" className="h-auto w-full object-contain" />
      </div>

      {/* Bottom-left volumetric amethyst cluster protruding ABOVE the sidebar's lower-left stone rim */}
      <div className="absolute bottom-1 -left-1.5 w-[6.9rem] opacity-100 drop-shadow-[0_10px_18px_rgba(0,0,0,0.82)]">
        <RasterIcon src={UI_ASSETS.background.crystalsBl} alt="" className="h-auto w-full object-contain" />
      </div>

      {/* Bottom-right compact cyan & amethyst cluster tucked cleanly at the corner */}
      <div className="absolute -bottom-1.5 -right-1.5 w-[7.2rem] opacity-95 drop-shadow-[0_8px_16px_rgba(0,0,0,0.78)]">
        <RasterIcon src={UI_ASSETS.background.crystalsBr} alt="" className="h-auto w-full object-contain" />
      </div>
    </div>
  );
});

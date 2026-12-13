"use client";

import { maintenance } from "../lib/loreTexts";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { motionClass } from "../lib/reducedMotionRuntime";
import Image from "next/image";

export function MaintenanceOverlay() {
  const { reducedMotion } = useReducedMotion();

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-labelledby="maintenance-title"
      aria-describedby="maintenance-description"
      className="fixed inset-0 z-9999 flex items-center justify-center overflow-hidden bg-[#0d0c10] text-[#f3ece1]"
    >
      {/* Zero-blur G2 atmospheric radial gradients (composited transform/opacity only) */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute top-[12%] left-[16%] h-[44%] w-[44%] rounded-full bg-[radial-gradient(circle,rgba(168,85,247,0.20)_0%,rgba(168,85,247,0)_70%)] ${motionClass(reducedMotion, "animate-[orb-drift-1_12s_ease-in-out_infinite]")}`}
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute right-[14%] bottom-[16%] h-[40%] w-[40%] rounded-full bg-[radial-gradient(circle,rgba(217,119,6,0.15)_0%,rgba(217,119,6,0)_70%)] ${motionClass(reducedMotion, "animate-[orb-drift-2_14s_ease-in-out_infinite]")}`}
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute top-1/2 left-1/2 h-[54%] w-[54%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(140,107,77,0.18)_0%,rgba(140,107,77,0)_72%)] ${motionClass(reducedMotion, "animate-crystal-breathe")}`}
      />

      {/* Subtle carved grid pattern */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.03] bg-[linear-gradient(rgba(243,236,225,0.12)_1px,transparent_1px),linear-gradient(90deg,rgba(243,236,225,0.12)_1px,transparent_1px)] bg-[size:60px_60px]"
      />

      {/* Central G2 carved stone card */}
      <div className="relative z-10 mx-4 flex max-w-2xl flex-col items-center justify-center rounded-2xl border border-[#8c6b4d]/40 bg-[#18141d]/92 px-8 py-10 text-center shadow-[0_18px_40px_rgba(0,0,0,0.82)] transition-colors">
        {/* Logo */}
        <div className={`mb-6 ${motionClass(reducedMotion, "animate-float")}`}>
          <Image
            src="/icon-64.png"
            alt="LORE"
            width={64}
            height={64}
            className="h-16 w-16 object-contain drop-shadow-[0_4px_16px_rgba(168,85,247,0.35)]"
          />
        </div>

        {/* Main heading */}
        <h1
          id="maintenance-title"
          className={`lore-display mb-4 text-3xl font-bold uppercase tracking-[0.12em] text-[#f3ece1] transition-colors md:text-4xl [text-shadow:0_2px_24px_rgba(168,85,247,0.28)] ${motionClass(reducedMotion, "animate-[fade-in_0.45s_ease-out_0.1s_both]")}`}
        >
          {maintenance.heading}
        </h1>

        {/* Lore subtext */}
        <p
          id="maintenance-description"
          className={`max-w-[460px] text-base font-medium italic leading-relaxed text-[#dfd4c3] transition-colors md:text-lg ${motionClass(reducedMotion, "animate-[fade-in_0.45s_ease-out_0.2s_both]")}`}
        >
          {maintenance.body}
        </p>

        {/* Animated divider */}
        <div
          aria-hidden="true"
          className={`mt-7 h-px w-32 rounded-full bg-[linear-gradient(90deg,transparent,rgba(217,119,6,0.75),rgba(168,85,247,0.8),transparent)] opacity-80 ${motionClass(reducedMotion, "animate-gradient-x")}`}
        />

        {/* Status indicator */}
        <div className={`mt-7 flex items-center gap-2 transition-colors ${motionClass(reducedMotion, "animate-[fade-in_0.45s_ease-out_0.3s_both]")}`}>
          <span aria-hidden="true" className="relative flex h-2 w-2">
            <span className={`absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-60 ${motionClass(reducedMotion, "animate-ping")}`} />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-400" />
          </span>
          <span className="text-xs font-bold uppercase tracking-[0.15em] text-amber-300">
            {maintenance.status}
          </span>
        </div>
      </div>

      {/* Bottom branding */}
      <div
        className={`absolute right-0 bottom-8 left-0 text-center text-[11px] font-bold uppercase tracking-[0.2em] text-[#cbbda9] transition-colors ${motionClass(reducedMotion, "animate-[fade-in_0.5s_ease-out_0.35s_both]")}`}
      >
        {maintenance.brand}
      </div>
    </div>
  );
}

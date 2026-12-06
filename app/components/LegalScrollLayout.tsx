import Link from "next/link";
import React from "react";
import { UI_ASSETS } from "../../config/uiAssets";
import { RasterIcon, RasterLayer } from "./ui/RasterAsset";

const NAV_LINK_CLASS =
  "lore-display lore-pressable inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#454a54]/55 bg-[#1b1d21]/92 px-4 text-xs font-bold uppercase tracking-[0.05em] text-[#f3ece1] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-colors hover:border-[#636b7a]/70 hover:bg-[#23262c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80";

function BackToLoreLink() {
  return (
    <Link href="/" prefetch className={NAV_LINK_CLASS}>
      <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
      </svg>
      Back to LORE
    </Link>
  );
}

export function LegalSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="lore-display mb-1.5 flex items-center gap-2 text-sm font-black uppercase tracking-[0.06em] text-amber-200">
        <span aria-hidden="true" className="h-2 w-2 rotate-45 bg-amber-400/80" />
        {title}
      </h2>
      {children}
    </section>
  );
}

export const LEGAL_LINK_CLASS =
  "rounded font-bold text-amber-200 underline decoration-amber-300/60 hover:text-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80";

interface LegalScrollLayoutProps {
  titleAccent: string;
  lastUpdated: string;
  siblingHref: "/terms" | "/privacy";
  siblingLabel: string;
  children: React.ReactNode;
}

export function LegalScrollLayout({
  titleAccent,
  lastUpdated,
  siblingHref,
  siblingLabel,
  children,
}: LegalScrollLayoutProps) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#0e1013] text-[#f3ece1]">
      <RasterLayer src={UI_ASSETS.background.lattice} fit="cover" className="fixed inset-0" />
      <div className="relative z-10 mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="mb-6 flex items-center justify-between gap-3">
          <BackToLoreLink />
          <Link
            href={siblingHref}
            prefetch
            className="lore-display lore-pressable inline-flex min-h-11 items-center rounded-xl border border-[#454a54]/55 bg-[#1b1d21]/92 px-3.5 text-xs font-bold uppercase tracking-[0.05em] text-[#cbbda9] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-colors hover:border-[#636b7a]/70 hover:bg-[#23262c] hover:text-[#f3ece1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
          >
            {siblingLabel}
          </Link>
        </div>

        <div className="relative overflow-hidden rounded-2xl border border-[#454a54]/55 bg-[#16181c]/95 px-7 py-9 shadow-[0_24px_60px_rgba(0,0,0,0.78),inset_0_1px_0_rgba(255,255,255,0.08)] sm:px-14 sm:py-11">
          <header className="mb-8 flex flex-wrap items-center gap-4 border-b border-[#454a54]/45 pb-6">
            <RasterIcon
              src={UI_ASSETS.sidebar.kaelHeader}
              alt="LORE"
              className="h-14 w-auto shrink-0 object-contain"
              fallback={
                <span className="lore-display inline-flex h-12 items-center rounded-xl border border-[#454a54]/55 bg-[#1b1d21] px-3 text-lg font-bold tracking-[0.12em] text-[#f3ece1]">
                  LORE
                </span>
              }
            />
            <div>
              <h1 className="lore-display text-2xl font-bold tracking-[0.03em] text-[#f3ece1] sm:text-3xl">
                LORE <span className="text-amber-200">{titleAccent}</span>
              </h1>
              <p className="mt-1 text-xs font-bold uppercase tracking-[0.06em] text-[#cbbda9]">
                Last updated: {lastUpdated}
              </p>
            </div>
          </header>

          <article className="space-y-6 text-[15px] leading-relaxed text-[#ede4d6]">{children}</article>

          <footer className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-[#454a54]/45 pb-1 pt-5">
            <div>
              <div className="inline-flex items-center gap-2">
                <span className="lore-display text-lg font-black tracking-[0.04em] text-[#f3ece1]">LORE</span>
                <span className="text-xs font-bold uppercase tracking-widest text-[#cbbda9]">- mine the chain</span>
              </div>
              <p className="mt-1 text-xs font-semibold text-[#cbbda9]">
                Built on Linea - Powered by Privy - Fully On-Chain
              </p>
            </div>
            <BackToLoreLink />
          </footer>
        </div>
      </div>
    </div>
  );
}

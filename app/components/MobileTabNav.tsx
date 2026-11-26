"use client";

import React from "react";
import type { TabId } from "../lib/types";

const MOBILE_TABS: readonly TabId[] = ["hub", "analytics", "rebate", "rewards", "leaderboards", "whitepaper", "faq"];

interface MobileTabNavProps {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
}

function getTabMeta(tab: TabId) {
  if (tab === "hub") {
    return {
      label: "Hub",
      title: "Hub",
      icon: (
        <path
          d="M4 10.5L12 4l8 6.5M6.5 9.5V19h11V9.5"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ),
    };
  }

  if (tab === "analytics") {
    return {
      label: "Stats",
      title: "Analytics",
      icon: (
        <>
          <path d="M5 18V11" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          <path d="M10 18V7.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          <path d="M15 18v-5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          <path d="M20 18V4.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </>
      ),
    };
  }

  if (tab === "rewards") {
    return {
      label: "XP",
      title: "Rewards & XP",
      icon: (
        <polygon
          points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ),
    };
  }

  if (tab === "rebate") {
    return {
      label: "Safety",
      title: "Safety Pool",
      icon: (
        <>
          <path
            d="M12 3.75c2.25 1.65 4.75 2.45 7.5 2.45v5.35c0 4.35-2.9 8-7.5 9.2-4.6-1.2-7.5-4.85-7.5-9.2V6.2c2.75 0 5.25-.8 7.5-2.45Z"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <path d="M9.25 12.35l1.85 1.85 3.9-4.45" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ),
    };
  }

  if (tab === "leaderboards") {
    return {
      label: "Top",
      title: "Leaderboards",
      icon: (
        <>
          <path d="M6 18.5h12" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          <path d="M8 18.5v-5h3.2v5" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
          <path d="M12.8 18.5V10.5H16v8" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
          <path d="M4.8 18.5v-2.5H8v2.5" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
        </>
      ),
    };
  }

  if (tab === "whitepaper") {
    return {
      label: "Paper",
      title: "White paper",
      icon: (
        <>
          <path d="M6 5.5h8.75a3.25 3.25 0 0 1 3.25 3.25v8.75H9.25A3.25 3.25 0 0 0 6 20.75V5.5Z" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
          <path d="M18 5.5H9.25A3.25 3.25 0 0 0 6 8.75v8.75h8.75A3.25 3.25 0 0 0 18 20.75V5.5Z" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
        </>
      ),
    };
  }

  return {
    label: "FAQ",
    title: "FAQ",
    icon: (
      <>
        <circle cx="12" cy="12" r="8.25" stroke="currentColor" strokeWidth="1.75" />
        <path d="M9.75 9.25a2.5 2.5 0 1 1 4.1 1.95c-.8.62-1.35 1.04-1.35 2.05" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="12" cy="16.6" r="0.95" fill="currentColor" />
      </>
    ),
  };
}

export function MobileTabNav({ activeTab, onTabChange }: MobileTabNavProps) {
  return (
    <div className="lg:hidden">
      <div className="mobile-hud-nav fixed left-1.5 right-[3.875rem] z-[180] sm:left-4 sm:right-[5rem]">
        <div className="no-scrollbar overflow-x-auto overscroll-x-contain">
        <nav
          aria-label="Primary sections"
          className="flex w-max min-w-full items-center justify-between gap-0.5 rounded-2xl border border-white/8 bg-[#070711]/90 p-0.5 shadow-[0_12px_30px_rgba(2,6,23,0.38)] backdrop-blur-xl sm:p-1"
        >
          {MOBILE_TABS.map((tab) => {
            const { label, title, icon } = getTabMeta(tab);
            const active = activeTab === tab;
            return (
              <button
                type="button"
                key={tab}
                onClick={() => onTabChange(tab)}
                aria-label={title}
                aria-current={active ? "page" : undefined}
                aria-pressed={active}
                className={`group flex h-11 min-w-11 flex-1 shrink-0 items-center justify-center gap-1.5 rounded-xl border px-1 text-[9px] font-semibold uppercase tracking-[0.1em] transition-all duration-200 active:scale-95 focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:ring-offset-1 focus-visible:ring-offset-transparent sm:px-2 ${
                  active
                    ? "border-violet-400/35 bg-linear-to-r from-violet-500/26 via-violet-500/18 to-sky-500/18 text-violet-100 shadow-[0_0_0_1px_rgba(167,139,250,0.12),0_8px_18px_rgba(76,29,149,0.18)]"
                    : "border-white/5 bg-white/2 text-slate-400 hover:border-white/10 hover:bg-white/4 hover:text-slate-200"
                }`}
                title={title}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden="true"
                  className={`h-4 w-4 shrink-0 transition-transform duration-200 ${active ? "scale-105" : "group-hover:scale-105"}`}
                >
                  {icon}
                </svg>
                <span className="hidden whitespace-nowrap leading-none min-[430px]:inline">{label}</span>
              </button>
            );
          })}
        </nav>
        </div>
      </div>
    </div>
  );
}

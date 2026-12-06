"use client";

import React from "react";
import type { TabId } from "../lib/types";

const MOBILE_TABS: readonly TabId[] = ["hub", "analytics", "rewards", "leaderboards", "whitepaper", "faq"];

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
      label: "Rewards",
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
      <div className="mobile-hud-nav fixed left-1.5 right-[3.85rem] z-[180] sm:left-4 sm:right-[4.5rem]">
        <nav
          aria-label="Primary sections"
          className="hud-dock grid w-full grid-cols-6 gap-0.5 rounded-2xl border border-[#8c6b4d]/38 bg-[#120e17]/98 p-1 shadow-[0_-8px_24px_rgba(0,0,0,0.65)] backdrop-blur-md"
          style={{
            backgroundColor: "rgba(18, 14, 23, 0.98)",
            borderColor: "rgba(140, 107, 77, 0.38)",
          }}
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
                className={`group flex min-h-11 h-11 w-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl border px-0.5 text-[10.5px] sm:text-[11px] font-semibold tracking-tight leading-none transition-colors duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85 focus-visible:ring-offset-1 focus-visible:ring-offset-[#120e17] ${
                  active
                    ? "border-amber-300/45 bg-linear-to-b from-[#332419]/95 to-[#241929]/95 text-[#fff6e5] shadow-[inset_0_1px_0_rgba(255,232,198,0.16)]"
                    : "border-transparent bg-transparent text-[#d5c7b4] hover:bg-[#f3ece1]/[0.06] hover:text-[#f3ece1]"
                }`}
                title={title}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden="true"
                  className={`h-4 w-4 shrink-0 transition-colors ${active ? "text-amber-300" : "text-current"}`}
                >
                  {icon}
                </svg>
                <span className="max-w-full truncate whitespace-nowrap leading-none">{label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

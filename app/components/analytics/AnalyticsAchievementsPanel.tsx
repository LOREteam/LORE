"use client";

import React, { useMemo, useState } from "react";
import type { AchievementCard } from "../../hooks/useAnalyticsAchievements";
import type { AchievementRarity } from "./analyticsAchievements";
import { getAchievementIconSrc, rarityLabel } from "./analyticsAchievements";
import { RasterIcon } from "../ui/RasterAsset";
import { SubPanelHeader } from "../ui/SecondaryPageHeader";
import { UiBadge } from "../ui/UiBadge";
import { UiButton } from "../ui/UiButton";
import { UiPanel } from "../ui/UiPanel";
import { uiTokens } from "../ui/tokens";

interface AnalyticsAchievementsPanelProps {
  achievementCards: AchievementCard<AchievementRarity>[];
  deposits: unknown[] | null;
  depositsLoading: boolean;
  unlockedCount: number;
  onLoadDeposits?: () => void;
}

type AchievementFilter = "all" | "unlocked" | "locked";

const rarityCardFrameClass: Record<AchievementRarity, string> = {
  common: "border-[#8c6b4d]/45 bg-[#1b1e25]",
  uncommon: "border-emerald-400/38 bg-[#182121]",
  rare: "border-cyan-400/38 bg-[#182027]",
  epic: "border-fuchsia-400/38 bg-[#201b27]",
  legendary: "border-amber-400/45 bg-[#221e19]",
  exotic: "border-orange-400/45 bg-[#231c18]",
  divine: "border-cyan-300/50 bg-[#172128]",
};

const rarityPillClass: Record<AchievementRarity, string> = {
  common: "border-[#8c6b4d]/45 bg-[#242730] text-[#dfd4c3]",
  uncommon: "border-emerald-400/35 bg-emerald-500/[0.12] text-emerald-200",
  rare: "border-cyan-400/35 bg-cyan-500/[0.12] text-cyan-200",
  epic: "border-fuchsia-400/35 bg-fuchsia-500/[0.12] text-fuchsia-200",
  legendary: "border-amber-400/42 bg-amber-500/[0.14] text-amber-200",
  exotic: "border-orange-400/42 bg-orange-500/[0.14] text-orange-200",
  divine: "border-cyan-300/45 bg-cyan-400/[0.16] text-cyan-100",
};

const rarityGlowClass: Record<AchievementRarity, string> = {
  common: "shadow-[inset_0_1px_0_rgba(255,232,198,0.08)]",
  uncommon: "shadow-[inset_0_1px_0_rgba(255,232,198,0.08),0_0_18px_rgba(16,185,129,0.12)]",
  rare: "shadow-[inset_0_1px_0_rgba(255,232,198,0.08),0_0_18px_rgba(34,211,238,0.12)]",
  epic: "shadow-[inset_0_1px_0_rgba(255,232,198,0.08),0_0_22px_rgba(217,70,239,0.14)]",
  legendary: "shadow-[inset_0_1px_0_rgba(255,232,198,0.10),0_0_24px_rgba(251,191,36,0.16)]",
  exotic: "shadow-[inset_0_1px_0_rgba(255,232,198,0.10),0_0_24px_rgba(249,115,22,0.18)]",
  divine: "shadow-[inset_0_1px_0_rgba(255,232,198,0.12),0_0_28px_rgba(34,211,238,0.20)]",
};

const rarityPedestalFrameClass: Record<AchievementRarity, string> = {
  common: "border-[#8c6b4d]/55 bg-linear-to-b from-[#2a2d36] to-[#17191f]",
  uncommon: "border-emerald-400/50 bg-linear-to-b from-[#1e2d2b] to-[#141a1a]",
  rare: "border-cyan-400/50 bg-linear-to-b from-[#1d2b36] to-[#14181f]",
  epic: "border-fuchsia-400/50 bg-linear-to-b from-[#2b2135] to-[#16151d]",
  legendary: "border-amber-300/60 bg-linear-to-b from-[#33291b] to-[#191714]",
  exotic: "border-orange-400/60 bg-linear-to-b from-[#33241c] to-[#1a1514]",
  divine: "border-cyan-300/65 bg-linear-to-b from-[#1f2f39] to-[#141920]",
};

export const AnalyticsAchievementsPanel = React.memo(function AnalyticsAchievementsPanel({
  achievementCards,
  deposits,
  depositsLoading,
  unlockedCount,
  onLoadDeposits,
}: AnalyticsAchievementsPanelProps) {
  const [filter, setFilter] = useState<AchievementFilter>("all");

  const cards = useMemo(
    () =>
      achievementCards.map((achievement) => ({
        ...achievement,
        resolvedIconSrc: achievement.iconSrc || getAchievementIconSrc(achievement.id),
        unlockedDateLabel: achievement.unlocked && achievement.unlockedAt
          ? new Date(achievement.unlockedAt).toLocaleDateString()
          : null,
      })),
    [achievementCards],
  );

  const lockedCount = Math.max(0, cards.length - unlockedCount);

  const filteredCards = useMemo(() => {
    if (filter === "unlocked") return cards.filter((c) => c.unlocked);
    if (filter === "locked") return cards.filter((c) => !c.unlocked);
    return cards;
  }, [cards, filter]);

  const filterOptions: Array<{ id: AchievementFilter; label: string; count: number }> = [
    { id: "all", label: "All", count: cards.length },
    { id: "unlocked", label: "Unlocked", count: unlockedCount },
    { id: "locked", label: "Locked", count: lockedCount },
  ];

  return (
    <UiPanel
      tone="default"
      padding="md"
      className={`${uiTokens.shadow.panelInset} border-[#454a54]/60 bg-[#17191e]/96 px-4 py-3.5`}
    >
      <SubPanelHeader
        title="Achievements"
        subtitle={
          deposits === null || depositsLoading
            ? "Progress fills after My Deposits loads."
            : "Milestones tracked across rounds, streaks, and total LINEA wagered."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {deposits === null && !depositsLoading && onLoadDeposits && (
              <UiButton
                onClick={onLoadDeposits}
                variant="secondary"
                size="sm"
                className="min-h-11 min-w-11 px-3 sm:min-h-9"
              >
                Load Deposit History
              </UiButton>
            )}
            <UiBadge tone="amber" size="sm" pill className="lore-nums tabular-nums">
              {unlockedCount}/{achievementCards.length} Unlocked
            </UiBadge>
          </div>
        }
      />

      {deposits === null && !depositsLoading && onLoadDeposits && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#8c6b4d]/40 bg-[#1f2229]/95 px-3.5 py-2.5 text-xs text-[#dfd4c3]">
          <span>Load your indexed deposit history to compute live milestone progress and unlock earned medallions.</span>
          <UiButton
            onClick={onLoadDeposits}
            variant="secondary"
            size="xs"
            className="min-h-10 min-w-10 px-3 sm:min-h-8"
          >
            Load Deposit History
          </UiButton>
        </div>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter achievements">
        {filterOptions.map((option) => {
          const active = filter === option.id;
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(option.id)}
              className={`inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-semibold transition-colors duration-150 sm:min-h-9 ${uiTokens.focusRing} ${
                active
                  ? "border-amber-400/55 bg-[#29231c] text-amber-200 shadow-[inset_0_1px_0_rgba(251,191,36,0.18)]"
                  : "border-[#454a54]/60 bg-[#1c1f26] text-[#cbbda9] hover:border-[#8c6b4d]/60 hover:bg-[#242831] hover:text-[#f3ece1]"
              }`}
            >
              <span>{option.label}</span>
              <span
                className={`lore-nums tabular-nums rounded px-1.5 py-0.5 text-xs font-bold leading-none ${
                  active ? "bg-amber-400/22 text-amber-100" : "bg-[#f3ece1]/10 text-[#dfd4c3]"
                }`}
              >
                {option.count}
              </span>
            </button>
          );
        })}
      </div>

      <div
        role="region"
        aria-label="Achievements"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      >
        {cards.length === 0 && !depositsLoading ? (
          <div className="col-span-full flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-[#454a54]/55 bg-[#1b1e25]/92 py-8 text-center">
            <svg aria-hidden="true" className="h-8 w-8 text-amber-300/45" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 18.75h-9m9 0a3 3 0 013 3h-15a3 3 0 013-3m9 0v-3.375c0-.621-.503-1.125-1.125-1.125h-.871M7.5 18.75v-3.375c0-.621.504-1.125 1.125-1.125h.872m5.007 0H9.497m5.007 0a7.454 7.454 0 01-.982-3.172M9.497 14.25a7.454 7.454 0 00.981-3.172M5.25 4.236c-.982.143-1.954.317-2.916.52A6.003 6.003 0 007.73 9.728M5.25 4.236V4.5c0 2.108.966 3.99 2.48 5.228M5.25 4.236V2.721C7.456 2.41 9.71 2.25 12 2.25c2.291 0 4.545.16 6.75.47v1.516M7.73 9.728a6.726 6.726 0 002.748 1.35m8.272-6.842V4.5c0 2.108-.966 3.99-2.48 5.228m2.48-5.492a46.32 46.32 0 012.916.52 6.003 6.003 0 01-5.395 4.972m0 0a6.726 6.726 0 01-2.749 1.35m0 0a6.772 6.772 0 01-3.044 0" />
            </svg>
            <span className="text-[13px] text-[#cbbda9]">No achievements available yet</span>
          </div>
        ) : filteredCards.length === 0 ? (
          <div className="col-span-full rounded-xl border border-[#454a54]/55 bg-[#1b1e25]/92 px-4 py-8 text-center text-[13px] text-[#cbbda9]">
            {filter === "unlocked"
              ? "No achievements unlocked yet. Load your deposits or play rounds to start unlocking medallions."
              : "All achievements are unlocked!"}
          </div>
        ) : (
          filteredCards.map((achievement) => (
            <div
              key={achievement.id}
              className={`flex min-w-0 flex-col justify-between rounded-xl border p-3.5 transition-colors duration-200 ${
                achievement.unlocked
                  ? `${rarityGlowClass[achievement.rarity]} ${rarityCardFrameClass[achievement.rarity]}`
                  : "border-[#454a54]/50 bg-[#181a1f]/95"
              }`}
              title={achievement.description}
            >
              <div className="flex min-w-0 items-start gap-3">
                <div
                  className={`relative flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_4px_10px_rgba(0,0,0,0.45)] ${
                    achievement.unlocked
                      ? rarityPedestalFrameClass[achievement.rarity]
                      : "border-[#454a54]/55 bg-[#14161b]"
                  }`}
                >
                  <RasterIcon
                    src={achievement.resolvedIconSrc}
                    alt=""
                    className={`h-10 w-10 transition-opacity duration-200 ${
                      achievement.unlocked
                        ? "drop-shadow-[0_2px_6px_rgba(0,0,0,0.65)]"
                        : "grayscale opacity-55 contrast-95"
                    }`}
                    fallback={
                      <span className="text-xs font-bold uppercase tracking-wider text-[#cbbda9]">
                        {achievement.icon}
                      </span>
                    }
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    className={`line-clamp-2 text-[13px] font-bold leading-snug ${
                      achievement.unlocked ? "text-[#f3ece1]" : "text-[#dfd4c3]"
                    }`}
                  >
                    {achievement.title}
                  </div>
                  <div
                    className={`mt-1 inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${rarityPillClass[achievement.rarity]}`}
                  >
                    {rarityLabel[achievement.rarity]}
                  </div>
                </div>
              </div>

              <div className="mt-2.5 flex min-h-0 flex-col gap-1.5">
                <p className="line-clamp-2 min-h-[2rem] text-xs leading-snug text-[#cbbda9]">
                  {achievement.description}
                </p>
                <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                  <span className={achievement.unlocked ? "text-emerald-300" : "text-[#cbbda9]"}>
                    {achievement.unlocked ? "Unlocked" : "In progress"}
                  </span>
                  <span className="lore-nums tabular-nums text-[#dfd4c3]">
                    {achievement.progressLabel
                      ? `${achievement.progressLabel} · ${Math.round(achievement.progressPct)}%`
                      : `${Math.round(achievement.progressPct)}%`}
                  </span>
                </div>
              </div>

              <div className="mt-1.5 w-full shrink-0">
                <div className="h-1.5 w-full overflow-hidden rounded-full border border-[#454a54]/55 bg-[#121419]">
                  <div
                    className={`h-full shrink-0 rounded-full transition-colors duration-200 ${
                      achievement.unlocked
                        ? "bg-linear-to-r from-emerald-400 via-emerald-300 to-amber-200"
                        : "bg-linear-to-r from-amber-500 via-amber-400 to-[#cbbda9]"
                    }`}
                    style={{
                      width: `${Math.min(100, Math.max(0, Number(achievement.progressPct) || 0))}%`,
                      minWidth: achievement.progressPct > 0 && achievement.progressPct < 100 ? "6px" : undefined,
                    }}
                  />
                </div>
              </div>

              {achievement.unlocked && achievement.unlockedDateLabel && (
                <div className="lore-nums mt-2 shrink-0 text-xs font-medium leading-none tabular-nums text-[#b4a390]">
                  Unlocked {achievement.unlockedDateLabel}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </UiPanel>
  );
});

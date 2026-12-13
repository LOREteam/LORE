"use client";

import React, { useEffect, useMemo, useState } from "react";
import { safeToFixed, shortenAddress } from "../lib/utils";
import type { LeaderboardEntry, LuckyTileEntry } from "../lib/types";
import { fetchWithTimeout } from "../lib/fetchWithTimeout";
import { readJsonResponse } from "../lib/readJsonResponse";
import { loadingQuotes, emptyStates, leaderboardLore } from "../lib/loreTexts";
import { LoreText } from "./LoreText";
import { cn } from "../lib/cn";
import { SecondaryPageHeader, SubPanelHeader } from "./ui/SecondaryPageHeader";
import { UiBadge } from "./ui/UiBadge";
import { UiButton } from "./ui/UiButton";
import { UiPanel } from "./ui/UiPanel";
import { UiSkeleton } from "./ui/UiSkeleton";
import { UiTable, UiTableBody, UiTableHead, UiTableRow } from "./ui/UiTable";
import { UiTabs, type UiTabItem } from "./ui/UiTabs";
import { uiTokens } from "./ui/tokens";
import { RasterIcon } from "./ui/RasterAsset";

type LeaderboardCategory =
  | "all"
  | "biggest-win"
  | "luckiest"
  | "one-tile"
  | "most-wins"
  | "whales"
  | "underdog"
  | "lucky-tile";

const CATEGORY_TABS: readonly UiTabItem<LeaderboardCategory>[] = [
  { id: "all", label: "All" },
  { id: "biggest-win", label: "Biggest Win" },
  { id: "luckiest", label: "Luckiest" },
  { id: "one-tile", label: "Sniper" },
  { id: "most-wins", label: "Most Wins" },
  { id: "whales", label: "Whales" },
  { id: "underdog", label: "Underdog" },
  { id: "lucky-tile", label: "Lucky Tiles" },
];

function RankBadge({ rank }: { rank: number }) {
  if (rank === 1) {
    return (
      <span className="lore-nums inline-flex h-6 min-w-8 items-center justify-center rounded-md border border-amber-400/50 bg-amber-500/18 px-1.5 text-xs font-extrabold tabular-nums text-amber-200">
        #1
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span className="lore-nums inline-flex h-6 min-w-8 items-center justify-center rounded-md border border-violet-300/45 bg-violet-400/16 px-1.5 text-xs font-extrabold tabular-nums text-violet-200">
        #2
      </span>
    );
  }
  if (rank === 3) {
    return (
      <span className="lore-nums inline-flex h-6 min-w-8 items-center justify-center rounded-md border border-emerald-400/42 bg-emerald-500/15 px-1.5 text-xs font-extrabold tabular-nums text-emerald-200">
        #3
      </span>
    );
  }
  return (
    <span className="lore-nums inline-flex h-6 min-w-8 items-center justify-center text-xs font-semibold tabular-nums text-[#cbbda9]">
      #{rank}
    </span>
  );
}

function Section({
  id,
  badge,
  title,
  desc,
  icon: Icon,
  loreTitle,
  loreQuote,
  hidden = false,
  spanFull = false,
  children,
}: {
  id: string;
  badge: string;
  title: string;
  desc: string;
  icon: React.FC<{ className?: string }>;
  loreTitle?: string;
  loreQuote?: string;
  hidden?: boolean;
  spanFull?: boolean;
  children: React.ReactNode;
}) {
  void badge;
  return (
    <section
      id={id}
      hidden={hidden}
      className={cn("min-w-0 scroll-mt-6", spanFull && "xl:col-span-2", hidden && "hidden")}
    >
      <UiPanel tone="default" padding="sm" className="h-full">
        <div className="mb-2 flex items-start gap-2.5">
          <div
            className={cn(
              "relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden border border-[#a58156]/60 bg-gradient-to-b from-[#282a32] to-[#171920] p-1 shadow-[inset_0_1px_0_rgba(255,232,198,0.18),0_4px_10px_rgba(0,0,0,0.55)]",
              uiTokens.radius.sm,
            )}
          >
            <Icon className="h-full w-full object-contain" />
          </div>
          <div className="min-w-0 flex-1">
            <SubPanelHeader
              title={title}
              subtitle={desc}
              className="mb-0"
            />
            {loreTitle && (
              <span className="mt-0.5 block text-xs font-semibold text-amber-300/95">
                {loreTitle}
              </span>
            )}
          </div>
        </div>
        {loreQuote ? (
          <p className="mb-2 text-[12.5px] italic text-[#b4a390]">&ldquo;{loreQuote}&rdquo;</p>
        ) : (
          <div className="mb-2" />
        )}
        {children}
      </UiPanel>
    </section>
  );
}

function LeaderboardTable({
  entries,
  valueLabel,
  valueClass = "text-amber-300",
  normalizedUserAddr,
  tableLabel,
  userRankEntry,
}: {
  entries: LeaderboardEntry[];
  valueLabel: string;
  valueClass?: string;
  normalizedUserAddr: string;
  tableLabel: string;
  userRankEntry?: LeaderboardEntry | null;
}) {
  if (!entries.length) {
    return (
      <UiPanel
        data-testid="leaderboard-empty-state"
        tone="subtle"
        padding="md"
        className="py-8 text-center text-sm italic text-[#cbbda9]"
      >
        <LoreText items={emptyStates.leaderboard} />
      </UiPanel>
    );
  }

  const userAlreadyInTopList = Boolean(
    normalizedUserAddr &&
      entries.some((entry) => entry.address.toLowerCase() === normalizedUserAddr),
  );
  const pinnedUserEntry =
    !userAlreadyInTopList && userRankEntry && userRankEntry.rank > entries.length
      ? userRankEntry
      : null;

  return (
    <UiPanel tone="subtle" padding="none" className="overflow-hidden border-0 bg-transparent">
      <UiTable aria-label={tableLabel} tone="violet" maxHeightClass="max-h-[400px]">
        <table className="w-full text-left">
          <UiTableHead>
            <tr>
              <th className="w-[72px] px-3.5 py-2.5">Rank</th>
              <th className="px-3.5 py-2.5">Miner</th>
              <th className="px-3.5 py-2.5 text-right">{valueLabel}</th>
            </tr>
          </UiTableHead>
          <UiTableBody>
            {entries.map((e, i) => {
              const addressLabel = shortenAddress(e.address);
              const isCurrentUser =
                Boolean(normalizedUserAddr) && e.address.toLowerCase() === normalizedUserAddr;
              return (
                <UiTableRow
                  key={`${e.address}-${e.rank}-${i}`}
                  index={i}
                  className={isCurrentUser ? "bg-amber-500/12!" : undefined}
                >
                  <td className="px-3.5 py-2.5">
                    <RankBadge rank={e.rank} />
                  </td>
                  <td className="px-3.5 py-2.5">
                    <div className="flex min-w-0 items-center gap-1.5 text-sm text-[#f3ece1]" title={addressLabel}>
                      {e.name ? (
                        <>
                          <span className="shrink-0 font-semibold leading-none text-amber-200">
                            {e.name}
                          </span>
                          <UiBadge tone="default" size="xs" className="shrink-0">
                            site
                          </UiBadge>
                          <span className="lore-nums min-w-0 truncate tabular-nums text-[#cbbda9]">{addressLabel}</span>
                        </>
                      ) : (
                        <span className="lore-nums min-w-0 truncate tabular-nums text-[#dfd4c3]">{addressLabel}</span>
                      )}
                      {e.verifiedHuman && (
                        <UiBadge tone="emerald" size="xs" dot className="shrink-0" title="Linea Proof of Humanity (Verax)">
                          Verified Human
                        </UiBadge>
                      )}
                      {isCurrentUser && (
                        <UiBadge tone="amber" size="xs" className="shrink-0">
                          You
                        </UiBadge>
                      )}
                    </div>
                  </td>
                  <td className={cn("lore-nums px-3.5 py-2.5 text-right text-sm font-bold tabular-nums", valueClass)}>
                    {e.value}
                  </td>
                </UiTableRow>
              );
            })}
          </UiTableBody>
        </table>
      </UiTable>
      {pinnedUserEntry && (
        <div
          data-testid="leaderboard-own-rank"
          className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <RankBadge rank={pinnedUserEntry.rank} />
            <div className="flex min-w-0 items-center gap-1.5 text-sm text-[#f3ece1]">
              {pinnedUserEntry.name ? (
                <span className="shrink-0 font-semibold text-amber-200">{pinnedUserEntry.name}</span>
              ) : (
                <span className="lore-nums truncate text-[#dfd4c3]">{shortenAddress(pinnedUserEntry.address)}</span>
              )}
              {pinnedUserEntry.verifiedHuman && (
                <UiBadge tone="emerald" size="xs" dot className="shrink-0" title="Linea Proof of Humanity (Verax)">
                  Verified Human
                </UiBadge>
              )}
              <UiBadge tone="amber" size="xs" className="shrink-0">
                Your rank
              </UiBadge>
            </div>
          </div>
          <span className={cn("lore-nums shrink-0 text-sm font-bold tabular-nums", valueClass)}>
            {pinnedUserEntry.value}
          </span>
        </div>
      )}
    </UiPanel>
  );
}

function LuckyTileGrid({ entries }: { entries: LuckyTileEntry[] }) {
  if (!entries.length) {
    return (
      <UiPanel tone="subtle" padding="md" className="py-8 text-center text-sm italic text-[#cbbda9]">
        <LoreText items={emptyStates.luckyTileGrid} />
      </UiPanel>
    );
  }

  const orderedEntries = [...entries].slice(0, 25).sort((a, b) => a.tileId - b.tileId);
  const maxWins = Math.max(...orderedEntries.map((e) => e.wins), 1);
  const winTiers = Array.from(
    new Set(orderedEntries.map((e) => e.wins).filter((w) => w > 0)),
  ).sort((a, b) => b - a);

  return (
    <UiPanel tone="subtle" padding="md" className="border-[#8c6b4d]/38 bg-[#18141d]/92">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] font-medium text-[#cbbda9]">
          5×5 Mining Grid · Tile # (1–25) win distribution
        </p>
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#b4a390]">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-300" />
            Top tile
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-violet-300" />
            Runner-up
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-300" />
            3rd tier
          </span>
        </div>
      </div>
      <div className="mx-auto grid max-w-3xl grid-cols-5 gap-2 sm:gap-2.5">
        {orderedEntries.map((e) => {
          const tierIndex = e.wins > 0 ? winTiers.indexOf(e.wins) : -1;
          const cellSurfaceClass =
            tierIndex === 0
              ? "border-amber-400/55 bg-linear-to-b from-[#302317] to-[#211812] shadow-[inset_0_1px_0_rgba(253,224,71,0.22),0_6px_14px_rgba(4,2,6,0.44)]"
              : tierIndex === 1
                ? "border-violet-400/45 bg-linear-to-b from-[#261e31] to-[#1b1624] shadow-[inset_0_1px_0_rgba(196,181,253,0.16),0_4px_10px_rgba(4,2,6,0.38)]"
                : tierIndex === 2
                  ? "border-emerald-400/42 bg-linear-to-b from-[#192823] to-[#141e1b] shadow-[inset_0_1px_0_rgba(110,231,183,0.14),0_4px_10px_rgba(4,2,6,0.38)]"
                  : "border-[#8c6b4d]/38 bg-linear-to-b from-[#251e29] to-[#1b171f] shadow-[inset_0_1px_0_rgba(255,232,198,0.07),0_3px_8px_rgba(4,2,6,0.32)] hover:border-[#8c6b4d]/60";
          const tileLabelClass =
            tierIndex === 0
              ? "text-amber-200"
              : tierIndex === 1
                ? "text-violet-200"
                : tierIndex === 2
                  ? "text-emerald-200"
                  : "text-[#dfd4c3]";
          const barFillClass =
            tierIndex === 0
              ? "bg-linear-to-r from-amber-400 to-yellow-300"
              : tierIndex === 1
                ? "bg-linear-to-r from-violet-400 to-fuchsia-300"
                : tierIndex === 2
                  ? "bg-linear-to-r from-emerald-400 to-teal-300"
                  : "bg-linear-to-r from-[#9e7750] to-amber-300/85";

          return (
            <div
              key={e.tileId}
              className={cn(
                "rounded-xl border p-2 text-center transition-colors duration-150 sm:p-2.5",
                cellSurfaceClass,
              )}
            >
              <div className={cn("lore-nums text-xs font-bold tabular-nums", tileLabelClass)}>
                #{e.tileId}
              </div>
              <div className="lore-nums mt-0.5 text-sm font-bold tabular-nums text-[#f3ece1]">
                {e.wins.toLocaleString("en-US")}
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full border border-[#8c6b4d]/25 bg-[#18141d]">
                <div
                  className={cn("h-full w-full origin-left rounded-full transition-transform duration-300", barFillClass)}
                  style={{ transform: `scaleX(${Math.max(0, Math.min(1, e.wins / maxWins))})` }}
                />
              </div>
              <div className="lore-nums mt-1 text-xs font-medium tabular-nums text-[#cbbda9]">
                {safeToFixed(e.pct, 1, "0.0")}%
              </div>
            </div>
          );
        })}
      </div>
    </UiPanel>
  );
}

function LeaderboardMedallionIcon({ src, alt, className }: { src: string; alt: string; className?: string }) {
  return <RasterIcon src={src} alt={alt} className={className} />;
}

const TrophyIcon = ({ className }: { className?: string }) => (
  <LeaderboardMedallionIcon src="/assets/achievements/ach-crown.webp" alt="" className={className} />
);
const SparklesIcon = ({ className }: { className?: string }) => (
  <LeaderboardMedallionIcon src="/assets/achievements/ach-clover-gem.webp" alt="" className={className} />
);
const TargetIcon = ({ className }: { className?: string }) => (
  <LeaderboardMedallionIcon src="/assets/achievements/ach-crosshair.webp" alt="" className={className} />
);
const FireIcon = ({ className }: { className?: string }) => (
  <LeaderboardMedallionIcon src="/assets/achievements/ach-flame.webp" alt="" className={className} />
);
const WhaleIcon = ({ className }: { className?: string }) => (
  <LeaderboardMedallionIcon src="/assets/achievements/ach-leviathan.webp" alt="" className={className} />
);
const UnderdogIcon = ({ className }: { className?: string }) => (
  <LeaderboardMedallionIcon src="/assets/achievements/ach-spark.webp" alt="" className={className} />
);
const GridIcon = ({ className }: { className?: string }) => (
  <LeaderboardMedallionIcon src="/assets/achievements/ach-lattice.webp" alt="" className={className} />
);

export function Leaderboards({
  data,
  loading,
  error,
  refetch,
  walletAddress,
}: {
  data: import("../hooks/useLeaderboards").LeaderboardsData | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
  walletAddress?: string | null;
}) {
  const [activeCategory, setActiveCategory] = useState<LeaderboardCategory>("all");
  const normalizedUserAddr = useMemo(
    () => walletAddress?.trim().toLowerCase() ?? "",
    [walletAddress],
  );
  const [userRanks, setUserRanks] = useState<{
    biggestSingleWin: LeaderboardEntry | null;
    luckiest: LeaderboardEntry | null;
    oneTileWonder: LeaderboardEntry | null;
    mostWins: LeaderboardEntry | null;
    whales: LeaderboardEntry | null;
    underdog: LeaderboardEntry | null;
  } | null>(null);

  const needsOwnRankLookup = useMemo(() => {
    if (!data || !/^0x[0-9a-f]{40}$/.test(normalizedUserAddr)) return false;
    const lists = [
      data.biggestSingleWin,
      data.luckiest,
      data.oneTileWonder,
      data.mostWins,
      data.whales,
      data.underdog,
    ];
    return lists.some(
      (list) =>
        list.length >= 50 &&
        !list.some((entry) => entry.address.toLowerCase() === normalizedUserAddr),
    );
  }, [data, normalizedUserAddr]);

  useEffect(() => {
    if (!needsOwnRankLookup) {
      setUserRanks(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/leaderboards/rank?wallet=${encodeURIComponent(normalizedUserAddr)}`,
          { cache: "no-store" },
        );
        if (!res.ok) return;
        const payload = await readJsonResponse<{
          ranks?: {
            biggestSingleWin: LeaderboardEntry | null;
            luckiest: LeaderboardEntry | null;
            oneTileWonder: LeaderboardEntry | null;
            mostWins: LeaderboardEntry | null;
            whales: LeaderboardEntry | null;
            underdog: LeaderboardEntry | null;
          };
        }>(res);
        if (!cancelled && payload?.ranks) {
          setUserRanks(payload.ranks);
        }
      } catch {
        // Non-critical own-rank lookup; top-50 board stays visible.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [needsOwnRankLookup, normalizedUserAddr]);

  return (
    <div className="w-full flex-1 pb-32 lg:pb-24 animate-fade-in">
      <div className="w-full space-y-3 pt-0.5">
        <SecondaryPageHeader
          title="Leaderboards"
          subtitle="On-chain leaderboards — who won the most, who got luckiest, and which tile wins most often."
          actions={
            !loading && !error && data ? (
              <UiButton
                onClick={() => refetch()}
                variant="secondary"
                size="sm"
                className="min-h-11 min-w-11 px-4"
              >
                Refresh data
              </UiButton>
            ) : undefined
          }
        >
          {loading && (
            <div className="mt-4 space-y-3">
              <div
                role="status"
                aria-live="polite"
                aria-busy="true"
                className="flex items-center gap-2 text-sm text-amber-200"
              >
                <svg aria-hidden="true" className="h-5 w-5 animate-spin text-amber-300" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                <LoreText items={loadingQuotes} />
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {Array.from({ length: 3 }, (_, i) => (
                  <UiSkeleton key={i} className="h-14 w-full" />
                ))}
              </div>
            </div>
          )}

          {error && (
            <UiPanel
              role="alert"
              tone="danger"
              padding="md"
              className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-red-100"
            >
              <span>{error}</span>
              <UiButton
                onClick={() => refetch()}
                variant="danger"
                size="sm"
                uppercase
                className="min-h-11 min-w-11 px-4"
              >
                Retry
              </UiButton>
            </UiPanel>
          )}
        </SecondaryPageHeader>

        {data && (
          <>
            <UiTabs
              idPrefix="leaderboard-category"
              sharedPanelId="leaderboard-category-panel"
              items={CATEGORY_TABS}
              value={activeCategory}
              onChange={setActiveCategory}
              size="sm"
              variant="violet"
              scrollable
              aria-label="Leaderboard categories"
              className="w-full border-[#8c6b4d]/40 bg-[#181a20]/95 [&_[role=tab]]:min-h-11 [&_[role=tab]]:min-w-11"
            />

            <div
              id="leaderboard-category-panel"
              role="tabpanel"
              aria-labelledby={`leaderboard-category-tab-${activeCategory}`}
              className={cn(
                "grid grid-cols-1 gap-3",
                activeCategory === "all" && "xl:grid-cols-2",
              )}
            >
              <Section
                id="biggest-win"
                badge="01"
                title="Biggest single win"
                desc="One claim, one epoch — the largest reward ever taken in a single round."
                icon={TrophyIcon}
                loreTitle={leaderboardLore.biggestWin.title}
                loreQuote={leaderboardLore.biggestWin.quote}
                hidden={activeCategory !== "all" && activeCategory !== "biggest-win"}
              >
                <LeaderboardTable
                  entries={data.biggestSingleWin}
                  valueLabel="LINEA"
                  valueClass="text-amber-300"
                  normalizedUserAddr={normalizedUserAddr}
                  tableLabel="Biggest single win leaderboard"
                  userRankEntry={userRanks?.biggestSingleWin}
                />
              </Section>

              <Section
                id="luckiest"
                badge="02"
                title="Luckiest ratio"
                desc="Best win-to-wager ratio: who turned the smallest total wagered into the biggest winnings."
                icon={SparklesIcon}
                loreTitle={leaderboardLore.luckiest.title}
                loreQuote={leaderboardLore.luckiest.quote}
                hidden={activeCategory !== "all" && activeCategory !== "luckiest"}
              >
                <LeaderboardTable
                  entries={data.luckiest}
                  valueLabel="Ratio"
                  valueClass="text-emerald-300"
                  normalizedUserAddr={normalizedUserAddr}
                  tableLabel="Luckiest ratio leaderboard"
                  userRankEntry={userRanks?.luckiest}
                />
              </Section>

              <Section
                id="one-tile"
                badge="03"
                title="One tile wonder"
                desc="The biggest win from a single tile in a single round. One block, one bet, one payout."
                icon={TargetIcon}
                loreTitle={leaderboardLore.oneTile.title}
                loreQuote={leaderboardLore.oneTile.quote}
                hidden={activeCategory !== "all" && activeCategory !== "one-tile"}
              >
                <LeaderboardTable
                  entries={data.oneTileWonder}
                  valueLabel="LINEA"
                  valueClass="text-cyan-200"
                  normalizedUserAddr={normalizedUserAddr}
                  tableLabel="One tile wonder leaderboard"
                  userRankEntry={userRanks?.oneTileWonder}
                />
              </Section>

              <Section
                id="most-wins"
                badge="04"
                title="Most wins"
                desc="How many times they hit the winning tile and claimed across rounds."
                icon={FireIcon}
                loreTitle={leaderboardLore.mostWins.title}
                loreQuote={leaderboardLore.mostWins.quote}
                hidden={activeCategory !== "all" && activeCategory !== "most-wins"}
              >
                <LeaderboardTable
                  entries={data.mostWins}
                  valueLabel="Wins"
                  valueClass="text-violet-200"
                  normalizedUserAddr={normalizedUserAddr}
                  tableLabel="Most wins leaderboard"
                  userRankEntry={userRanks?.mostWins}
                />
              </Section>

              <Section
                id="whales"
                badge="05"
                title="Whales"
                desc="Total LINEA wagered across all rounds."
                icon={WhaleIcon}
                loreTitle={leaderboardLore.whales.title}
                loreQuote={leaderboardLore.whales.quote}
                hidden={activeCategory !== "all" && activeCategory !== "whales"}
              >
                <LeaderboardTable
                  entries={data.whales}
                  valueLabel="LINEA wagered"
                  valueClass="text-violet-200"
                  normalizedUserAddr={normalizedUserAddr}
                  tableLabel="Whales leaderboard"
                  userRankEntry={userRanks?.whales}
                />
              </Section>

              <Section
                id="underdog"
                badge="06"
                title="Underdog"
                desc="Won when almost nobody had bet on that tile — the smallest pool on the winning tile."
                icon={UnderdogIcon}
                loreTitle={leaderboardLore.underdog.title}
                loreQuote={leaderboardLore.underdog.quote}
                hidden={activeCategory !== "all" && activeCategory !== "underdog"}
              >
                <LeaderboardTable
                  entries={data.underdog}
                  valueLabel="LINEA won"
                  valueClass="text-amber-300"
                  normalizedUserAddr={normalizedUserAddr}
                  tableLabel="Underdog leaderboard"
                  userRankEntry={userRanks?.underdog}
                />
              </Section>

              <Section
                id="lucky-tile"
                badge="07"
                title="Lucky tile"
                desc="Which tile number (1–25) has won the most rounds in the scanned period."
                icon={GridIcon}
                loreTitle={leaderboardLore.luckyTile.title}
                loreQuote={leaderboardLore.luckyTile.quote}
                hidden={activeCategory !== "all" && activeCategory !== "lucky-tile"}
                spanFull={activeCategory === "all"}
              >
                <LuckyTileGrid entries={data.luckyTile} />
              </Section>
            </div>
          </>
        )}

        {!data && !loading && !error && (
          <UiPanel tone="subtle" padding="md" className="py-8 text-center text-sm italic text-[#cbbda9]">
            <LoreText items={emptyStates.leaderboardTab} />
          </UiPanel>
        )}
      </div>
    </div>
  );
}

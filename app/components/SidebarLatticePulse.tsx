"use client";

import React, { useEffect, useState } from "react";
import { cn } from "../lib/cn";
import { RasterLayer } from "./ui/RasterAsset";
import { UI_ASSETS } from "../../config/uiAssets";

function TelemetryTooltip({
  id,
  text,
  align = "center",
}: {
  id?: string;
  text: string;
  align?: "left" | "center" | "right";
}) {
  const posClass =
    align === "left"
      ? "left-0"
      : align === "right"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";
  return (
    <span
      id={id}
      role="tooltip"
      className={cn(
        "pointer-events-none invisible absolute bottom-full mb-1.5 z-50 w-44 rounded-lg border border-amber-300/45 bg-[#12141a]/98 px-2.5 py-1.5 text-[11px] font-medium leading-snug text-[#f2e8d7] opacity-0 shadow-[0_10px_24px_rgba(0,0,0,0.85)] transition-opacity duration-150 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100",
        posClass,
      )}
    >
      {text}
    </span>
  );
}

interface RecentTileHit {
  epoch: string;
  tileId: number;
}

interface SidebarTelemetryResponse {
  onlineCount?: number;
  lineaPriceUsd?: number | null;
  lineaChange24h?: number | null;
  activeMiners?: number;
  totalSeasonXp?: number;
  userXp?: number | null;
  userRank?: number | null;
  recentTiles?: RecentTileHit[];
  coldestTile?: { tileId: number; roundsAgo: number } | null;
  biggestWin?: string | null;
  avgPool?: number | null;
  maxPool?: number | null;
  surgeActiveRounds?: number | null;
}

interface SidebarLatticePulseProps {
  currentEpoch?: bigint | null;
  walletAddress?: string | null;
  isPageVisible?: boolean;
  selectedTiles?: readonly number[];
  onSelectTile?: (tileId: number) => void;
  onOpenRewards?: () => void;
  onOpenLeaderboards?: () => void;
}

const PRESENCE_POLL_MS = 35_000;
const SURGE_PITY_ROUNDS = 120;

function getOrCreateTabSessionId(): string {
  if (typeof window === "undefined") return "ssr";
  try {
    const key = "lore:presence:sid";
    const existing = window.sessionStorage.getItem(key);
    if (existing && /^[a-zA-Z0-9_-]{6,32}$/.test(existing)) return existing;
    const generated = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(key, generated);
    return generated;
  } catch {
    return `t_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function formatCompactCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return Math.round(value).toLocaleString("en-US");
}

function formatCompactPool(value: number | null | undefined): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return value >= 100 ? Math.round(value).toString() : value.toFixed(1).replace(/\.0$/, "");
}

function formatUsdPrice(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1) return `$${value.toFixed(2)}`;
  if (value >= 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(5)}`;
}

export const SidebarLatticePulse = React.memo(function SidebarLatticePulse({
  currentEpoch,
  walletAddress,
  isPageVisible = true,
  selectedTiles,
  onSelectTile,
  onOpenRewards,
  onOpenLeaderboards,
}: SidebarLatticePulseProps) {
  const [data, setData] = useState<SidebarTelemetryResponse>({
    onlineCount: 1,
    activeMiners: 0,
    totalSeasonXp: 0,
    recentTiles: [],
  });

  const epochKey = currentEpoch ? currentEpoch.toString() : "";
  const walletKey = walletAddress?.trim() ?? "";

  useEffect(() => {
    if (!isPageVisible) return;
    let active = true;
    const sid = getOrCreateTabSessionId();

    const syncTelemetry = async () => {
      try {
        const params = new URLSearchParams({ sid });
        if (walletKey) params.set("wallet", walletKey);
        const res = await fetch(`/api/presence?${params.toString()}`, { cache: "no-store" });
        if (!res.ok || !active) return;
        const json = (await res.json()) as SidebarTelemetryResponse;
        let enriched: SidebarTelemetryResponse = json;

        // If local indexer DB has no rows yet (e.g. cold dev clone), hydrate Last 5 / Cold / Max / Surge
        // once from the already-reconciled /api/epochs and /api/live-state endpoints.
        const needsEpochFallback = !Array.isArray(json.recentTiles) || json.recentTiles.length === 0;
        const needsSurgeFallback = json.surgeActiveRounds === null || json.surgeActiveRounds === undefined;
        if (needsEpochFallback || needsSurgeFallback) {
          const [epochsRes, liveRes] = await Promise.all([
            needsEpochFallback ? fetch("/api/epochs", { cache: "no-store" }).catch(() => null) : Promise.resolve(null),
            needsSurgeFallback ? fetch("/api/live-state", { cache: "no-store" }).catch(() => null) : Promise.resolve(null),
          ]);
          if (!active) return;

          if (epochsRes?.ok) {
            const epJson = (await epochsRes.json()) as {
              epochs?: Record<string, { winningTile?: number; totalPool?: string }>;
            };
            const rows = Object.entries(epJson.epochs ?? {})
              .map(([epoch, row]) => ({
                epoch,
                epochNum: Number.parseInt(epoch, 10),
                tileId: Number(row?.winningTile ?? 0),
                poolNum: Number.parseFloat(String(row?.totalPool ?? "0")),
              }))
              .filter((r) => Number.isSafeInteger(r.epochNum) && r.epochNum > 0)
              .sort((a, b) => b.epochNum - a.epochNum);

            const validTiles = rows.filter((r) => Number.isInteger(r.tileId) && r.tileId >= 1 && r.tileId <= 25);
            if (validTiles.length > 0) {
              const fallbackRecent = validTiles.slice(0, 5).map(({ epoch, tileId }) => ({ epoch, tileId }));
              const lastSeen = new Map<number, number>();
              validTiles.forEach((r, idx) => {
                if (!lastSeen.has(r.tileId)) lastSeen.set(r.tileId, idx);
              });
              let bestTile = 1;
              let maxWait = -1;
              for (let t = 1; t <= 25; t += 1) {
                const wait = lastSeen.has(t) ? lastSeen.get(t)! : validTiles.length;
                if (wait > maxWait) {
                  maxWait = wait;
                  bestTile = t;
                }
              }
              let maxPool = 0;
              let sumPool = 0;
              let countPool = 0;
              for (const r of rows) {
                if (Number.isFinite(r.poolNum) && r.poolNum > 0) {
                  sumPool += r.poolNum;
                  countPool += 1;
                  if (r.poolNum > maxPool) maxPool = r.poolNum;
                }
              }
              enriched = {
                ...enriched,
                recentTiles: fallbackRecent,
                coldestTile: { tileId: bestTile, roundsAgo: maxWait },
                maxPool: maxPool > 0 ? maxPool : enriched.maxPool,
                avgPool: countPool > 0 ? sumPool / countPool : enriched.avgPool,
              };
            }
          }

          if (liveRes?.ok) {
            const liveJson = (await liveRes.json()) as { surgeActiveRounds?: string | null };
            const parsedSurge = Number.parseInt(String(liveJson.surgeActiveRounds ?? ""), 10);
            if (Number.isSafeInteger(parsedSurge) && parsedSurge >= 0) {
              enriched = { ...enriched, surgeActiveRounds: parsedSurge };
            }
          }
        }

        if (active) {
          setData((prev) => ({
            ...prev,
            ...enriched,
            onlineCount:
              typeof enriched.onlineCount === "number" && Number.isFinite(enriched.onlineCount)
                ? Math.max(1, Math.floor(enriched.onlineCount))
                : prev.onlineCount ?? 1,
          }));
        }
      } catch {
        // Keep last known values silently.
      }
    };

    void syncTelemetry();
    const timer = window.setInterval(() => {
      void syncTelemetry();
    }, PRESENCE_POLL_MS);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [epochKey, isPageVisible, walletKey]);

  const onlineCount = data.onlineCount ?? 1;
  const activeMiners = data.activeMiners ?? 0;
  const totalSeasonXp = data.totalSeasonXp ?? 0;
  const hasUserXp = typeof data.userXp === "number" && data.userXp > 0;
  const recentTiles = data.recentTiles ?? [];
  const coldest = data.coldestTile ?? null;
  const maxPoolStr = formatCompactPool(data.maxPool);
  const avgPoolStr = formatCompactPool(data.avgPool);
  const change24h = data.lineaChange24h;
  const changeFormatted =
    typeof change24h === "number" && Number.isFinite(change24h)
      ? `${change24h >= 0 ? "+" : ""}${change24h.toFixed(1)}%`
      : null;

  return (
    <div className="sidebar-lattice-pulse relative z-30 shrink-0 overflow-visible px-4.5 xl:px-5 pt-1 pb-0.5 hover:z-40 focus-within:z-40">
      <div className="relative overflow-visible rounded-xl border border-[#7c6143]/60 bg-[#17151c]/95 px-2.5 py-2 shadow-[inset_0_1px_0_rgba(255,226,178,0.16),0_8px_18px_rgba(0,0,0,0.68)]">
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl opacity-90">
          <RasterLayer src={UI_ASSETS.header.panelStone} fit="fill" />
          <div className="absolute inset-0 bg-[#121016]/55" />
        </div>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-4 top-0 z-10 h-px bg-gradient-to-r from-transparent via-amber-300/65 to-transparent"
        />

        {/* Carved Plaque Header: Live Pulse · Online · LINEA Price */}
        <div className="relative z-20 space-y-1">
          <div className="flex items-center justify-between gap-2 text-[11px] leading-none">
            <div className="group relative flex min-w-0 items-center">
              <button
                type="button"
                aria-describedby="lore-pulse-online-tip"
                className="flex min-w-0 items-center gap-1.5 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              >
                <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]" />
                </span>
                <span className="lore-display text-[10.5px] font-bold uppercase tracking-[0.05em] text-amber-200/90">
                  Pulse
                </span>
                <span className="lore-nums font-bold text-[#f5eee2]">{onlineCount}</span>
                <span className="truncate font-medium text-[#cbbda9]">online</span>
              </button>
              <TelemetryTooltip id="lore-pulse-online-tip" align="left" text="Active players currently viewing LORE live." />
            </div>

            <div className="group relative flex shrink-0 items-center">
              <button
                type="button"
                aria-describedby="lore-pulse-price-tip"
                className="lore-nums flex shrink-0 items-baseline gap-1 rounded font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              >
                <span className="text-[10.5px] font-semibold text-[#b8aa96]">LINEA</span>
                <span className="text-[#fff5e4]">{formatUsdPrice(data.lineaPriceUsd)}</span>
                {changeFormatted && (
                  <span
                    className={cn(
                      "text-[10.5px] font-semibold",
                      (change24h ?? 0) >= 0 ? "text-emerald-300" : "text-rose-300",
                    )}
                  >
                    {changeFormatted}
                  </span>
                )}
              </button>
              <TelemetryTooltip id="lore-pulse-price-tip" align="right" text="Live LINEA / USD market price and 24h change." />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] leading-none">
            <div className="group relative flex min-w-0 items-center">
              <button
                type="button"
                aria-describedby="lore-pulse-miners-tip"
                className="lore-nums flex min-w-0 items-center gap-1 rounded text-[#cbbda9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              >
                <span className="font-bold text-[#f3ece1]">{formatCompactCount(activeMiners)}</span>
                <span className="truncate">miners</span>
              </button>
              <TelemetryTooltip id="lore-pulse-miners-tip" align="left" text="Unique wallets that mined during the current season." />
            </div>

            <div className="group relative">
              <button
                type="button"
                onClick={onOpenRewards}
                aria-describedby="lore-pulse-xp-tip"
                className="lore-nums flex shrink-0 items-center gap-1 rounded border border-amber-300/20 bg-amber-500/10 px-1.5 py-0.5 font-bold text-amber-200 transition-colors hover:border-amber-300/45 hover:bg-amber-500/18 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              >
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[#cbbda9]">
                  {hasUserXp ? "Your XP" : "Season XP"}
                </span>
                <span>{formatCompactCount(hasUserXp ? data.userXp! : totalSeasonXp)}</span>
              </button>
              <TelemetryTooltip
                id="lore-pulse-xp-tip"
                align="right"
                text={
                  hasUserXp
                    ? `Your Season XP: ${data.userXp!.toLocaleString("en-US")} (Rank #${data.userRank ?? "—"}) · Total pool XP: ${totalSeasonXp.toLocaleString("en-US")}. Click for Rewards.`
                    : `Total Season XP accumulated across all miners (${totalSeasonXp.toLocaleString("en-US")}). Click to open Rewards & XP.`
                }
              />
            </div>
          </div>
        </div>

        {/* Carved Telemetry Chips: Last 5 Winners + Cold / Top Win / Peak / Surge Odds */}
        <div className="relative z-20 mt-1.5 space-y-1.5 border-t border-[#8c6b4d]/35 pt-1.5">
          <div className="flex items-center gap-1">
            <div className="group relative shrink-0">
              <button
                type="button"
                aria-describedby="lore-pulse-last5-tip"
                className="rounded text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[#b4a48f] underline decoration-dotted decoration-amber-300/40 underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              >
                Last 5
              </button>
              <TelemetryTooltip id="lore-pulse-last5-tip" align="left" text="Last 5 winning tiles on the grid (newest highlighted in gold). Click any tile to select it." />
            </div>
            <div className="grid min-w-0 flex-1 grid-cols-5 gap-1">
              {recentTiles.length > 0
                ? recentTiles.map((hit, idx) => {
                    const isSelected = Boolean(selectedTiles?.includes(hit.tileId));
                    const isNewest = idx === 0;
                    return (
                      <div key={`${hit.epoch}-${hit.tileId}`} className="group relative">
                        <button
                          type="button"
                          onClick={() => onSelectTile?.(hit.tileId)}
                          className={cn(
                            "lore-nums flex min-h-7 w-full items-center justify-center rounded border text-[11px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80",
                            isSelected
                              ? "border-cyan-300/70 bg-cyan-500/22 text-cyan-100"
                              : isNewest
                                ? "border-amber-300/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                                : "border-[#535965]/65 bg-[#1b1e26]/95 text-[#e6dac6] hover:border-amber-300/50 hover:text-[#fff8ec]",
                          )}
                        >
                          #{hit.tileId}
                        </button>
                        <TelemetryTooltip
                          align={idx <= 1 ? "left" : idx >= 3 ? "right" : "center"}
                          text={`Round #${hit.epoch}: winning tile #${hit.tileId}. Click to toggle #${hit.tileId} on the grid.`}
                        />
                      </div>
                    );
                  })
                : Array.from({ length: 5 }, (_, idx) => (
                    <span
                      key={idx}
                      aria-hidden="true"
                      className="flex min-h-7 items-center justify-center rounded border border-[#454a54]/40 bg-[#161920]/90 text-[11px] text-[#7c7368]"
                    >
                      —
                    </span>
                  ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[11px] leading-tight">
            <div className="group relative min-w-0">
              <button
                type="button"
                onClick={() => {
                  if (coldest) onSelectTile?.(coldest.tileId);
                }}
                disabled={!coldest}
                className="lore-nums flex min-h-7 w-full min-w-0 items-center justify-between gap-1 rounded border border-[#564838]/60 bg-[#15171e]/95 px-1.5 py-1 text-left transition-colors hover:border-cyan-300/55 disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              >
                <span className="shrink-0 text-[#b0a08b]">Coldest</span>
                <span className="truncate font-bold text-cyan-200">
                  {coldest ? `#${coldest.tileId} · ${coldest.roundsAgo}r` : "—"}
                </span>
              </button>
              <TelemetryTooltip
                align="left"
                text={
                  coldest
                    ? `Tile #${coldest.tileId} hasn't won for ${coldest.roundsAgo} rounds. Click to select it on the 5×5 grid.`
                    : "Tile with the longest streak without winning."
                }
              />
            </div>

            <div className="group relative min-w-0">
              <button
                type="button"
                onClick={onOpenLeaderboards}
                className="lore-nums flex min-h-7 w-full min-w-0 items-center justify-between gap-1 rounded border border-[#564838]/60 bg-[#15171e]/95 px-1.5 py-1 text-left transition-colors hover:border-amber-300/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              >
                <span className="shrink-0 text-[#b0a08b]">Top Win</span>
                <span className="truncate font-bold text-amber-200">
                  {data.biggestWin ? `${data.biggestWin}` : "—"}
                </span>
              </button>
              <TelemetryTooltip
                align="right"
                text={
                  data.biggestWin
                    ? `Largest single-round win this season: ${data.biggestWin} LINEA. Click to open Leaderboards.`
                    : "Largest single-round payout this season. Click to open Leaderboards."
                }
              />
            </div>

            <div className="group relative min-w-0">
              <button
                type="button"
                aria-describedby="lore-pulse-peak-tip"
                className="lore-nums flex min-h-7 w-full min-w-0 items-center justify-between gap-1 rounded border border-[#564838]/60 bg-[#15171e]/95 px-1.5 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              >
                <span className="shrink-0 text-[#b0a08b]">Peak Pool</span>
                <span className="truncate font-bold text-[#f3ece1]">
                  {maxPoolStr ? `${maxPoolStr} L` : "—"}
                </span>
              </button>
              <TelemetryTooltip
                id="lore-pulse-peak-tip"
                align="left"
                text={
                  maxPoolStr || avgPoolStr
                    ? `Highest single-round total pool: ${maxPoolStr ?? "—"} LINEA (Avg: ${avgPoolStr ?? "—"} LINEA).`
                    : "Highest single-round LINEA pool recorded."
                }
              />
            </div>

            <div className="group relative min-w-0">
              <button
                type="button"
                aria-describedby="lore-pulse-surge-tip"
                className="lore-nums flex min-h-7 w-full min-w-0 items-center justify-between gap-1 rounded border border-[#564838]/60 bg-[#15171e]/95 px-1.5 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              >
                <span className="shrink-0 text-[#b0a08b]">Surge</span>
                <span className="truncate font-bold text-amber-300">
                  {data.surgeActiveRounds !== null && data.surgeActiveRounds !== undefined
                    ? `1/${SURGE_PITY_ROUNDS}`
                    : "—"}
                </span>
              </button>
              <TelemetryTooltip
                id="lore-pulse-surge-tip"
                align="right"
                text={`Constant 1-in-${SURGE_PITY_ROUNDS} Surge Jackpot odds on every active multi-player round (${data.surgeActiveRounds ?? 0} active rounds since last hit).`}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});

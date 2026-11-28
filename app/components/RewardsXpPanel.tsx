"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPublicClient, formatUnits, http, type PublicClient } from "viem";
import { getStableLineaReadRpcs } from "../../config/publicConfig";
import { APP_CHAIN, APP_NETWORK, CONTRACT_ADDRESS, GAME_ABI } from "../lib/constants";
import type { SeasonXpMinerSummary, SeasonXpUserSummary } from "../lib/seasonXp";
import { shortenAddress } from "../lib/utils";
import { UiButton } from "./ui/UiButton";
import { UiPanel } from "./ui/UiPanel";

export interface SeasonXpClaimItem {
  week: number;
  merkleRoot: string;
  totalBudgetWei?: string;
  generatedAt?: number;
  amountWei: string;
  proof: `0x${string}`[];
}

interface SeasonXpApiResponse {
  status: string;
  totalXp: number;
  activeMiners: number;
  leaderboard: SeasonXpMinerSummary[];
  userSummary: SeasonXpUserSummary | null;
  merkleEpoch: {
    week: number;
    merkleRoot: string;
    totalBudgetWei: string;
    generatedAt: number;
  } | null;
  retainedMerkleWeeks?: number[];
  userClaim: SeasonXpClaimItem | null;
  userClaims?: SeasonXpClaimItem[];
}

export interface RewardsXpPanelProps {
  walletAddress?: string | null;
  onClaimSeasonReward?: (claim: SeasonXpClaimItem) => Promise<`0x${string}` | void>;
}

function createSeasonReadClient(): PublicClient | null {
  try {
    const configured =
      APP_NETWORK === "mainnet"
        ? process.env.NEXT_PUBLIC_LINEA_RPCS
        : process.env.NEXT_PUBLIC_LINEA_SEPOLIA_RPCS;
    const urls = getStableLineaReadRpcs(configured, APP_NETWORK);
    if (!urls[0]) return null;
    return createPublicClient({
      chain: APP_CHAIN,
      transport: http(urls[0]),
    });
  } catch {
    return null;
  }
}

export const RewardsXpPanel = React.memo(function RewardsXpPanel({
  walletAddress,
  onClaimSeasonReward,
}: RewardsXpPanelProps) {
  const [data, setData] = useState<SeasonXpApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [claimedWeeks, setClaimedWeeks] = useState<Record<number, boolean>>({});
  const [claimingWeek, setClaimingWeek] = useState<number | null>(null);
  const [claimFeedback, setClaimFeedback] = useState<{
    tone: "success" | "danger";
    message: string;
  } | null>(null);

  const handleRefresh = useCallback(() => {
    setRefreshTick((prev) => prev + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const loadSeasonXp = async () => {
      setLoading(true);
      setError(null);
      try {
        const query = walletAddress ? `?wallet=${encodeURIComponent(walletAddress)}` : "";
        const res = await fetch(`/api/season-xp${query}`, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as SeasonXpApiResponse;
        if (active) setData(json);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Failed to load Season XP");
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadSeasonXp();
    return () => {
      active = false;
    };
  }, [walletAddress, refreshTick]);

  const claimableDrops = useMemo(() => {
    if (data?.userClaims && data.userClaims.length > 0) return data.userClaims;
    return data?.userClaim ? [data.userClaim] : [];
  }, [data]);

  useEffect(() => {
    if (!walletAddress || claimableDrops.length === 0) {
      setClaimedWeeks({});
      return;
    }
    const client = createSeasonReadClient();
    if (!client) return;
    let active = true;
    const checkOnChainClaims = async () => {
      try {
        const results = await Promise.all(
          claimableDrops.map(async (drop) => {
            const isClaimed = await client.readContract({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "seasonWeekClaimed",
              args: [BigInt(drop.week), walletAddress as `0x${string}`],
            });
            return [drop.week, Boolean(isClaimed)] as const;
          }),
        );
        if (!active) return;
        const map: Record<number, boolean> = {};
        for (const [week, claimed] of results) {
          map[week] = claimed;
        }
        setClaimedWeeks(map);
      } catch {
        // Ignore transient RPC read failures; claim simulation will still validate on click.
      }
    };
    void checkOnChainClaims();
    return () => {
      active = false;
    };
  }, [claimableDrops, walletAddress, refreshTick]);

  const handleClaimWeek = useCallback(
    async (drop: SeasonXpClaimItem) => {
      if (!onClaimSeasonReward || claimingWeek !== null) return;
      setClaimingWeek(drop.week);
      setClaimFeedback(null);
      try {
        await onClaimSeasonReward(drop);
        setClaimedWeeks((prev) => ({ ...prev, [drop.week]: true }));
        setClaimFeedback({
          tone: "success",
          message: `Week #${drop.week} Season XP reward claimed on-chain.`,
        });
        setRefreshTick((prev) => prev + 1);
      } catch (err) {
        setClaimFeedback({
          tone: "danger",
          message: err instanceof Error ? err.message : "Season reward claim failed.",
        });
      } finally {
        setClaimingWeek(null);
      }
    },
    [claimingWeek, onClaimSeasonReward],
  );

  const user = data?.userSummary;
  const userClaimDisplay = data?.userClaim
    ? Number(formatUnits(BigInt(data.userClaim.amountWei), 18)).toFixed(2)
    : null;
  const normalizedUserAddr = walletAddress?.trim().toLowerCase() ?? "";

  return (
    <div data-testid="rewards-xp-panel" className="flex-1 overflow-y-auto pb-24 animate-fade-in">
      <div className="mx-auto max-w-4xl space-y-4 px-4 pt-6 md:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-black uppercase tracking-wider text-white">
            Season XP &amp; Weekly Rewards
          </h2>
          <p className="text-xs text-slate-400">
            Activity points, streak multipliers, and weekly Merkle-verified LINEA pool distributions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data?.merkleEpoch ? (
            <span className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 font-mono text-[11px] font-bold text-emerald-200">
              Week #{data.merkleEpoch.week} Merkle Ready
            </span>
          ) : (
            <span className="rounded-full border border-violet-400/25 bg-violet-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-violet-200">
              Season Live · Weekly Snapshot
            </span>
          )}
          <UiButton
            onClick={handleRefresh}
            disabled={loading}
            variant="ghost"
            size="xs"
            className="h-11 min-w-11 px-3"
            aria-label="Refresh Season XP standings"
          >
            {loading ? "Loading..." : "Refresh"}
          </UiButton>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <UiPanel tone="default" padding="md">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Your Season XP</div>
          <div className="lore-nums mt-1 text-2xl font-black text-violet-300">
            {user ? user.xp.toLocaleString() : "—"}
          </div>
          <div className="mt-1 text-[10px] text-slate-500">
            {user?.rank ? `Rank #${user.rank} (${user.estSharePct}% pool share)` : "Connect wallet to track"}
          </div>
        </UiPanel>

        <UiPanel tone="default" padding="md">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Streak Multiplier</div>
          <div className="lore-nums mt-1 text-2xl font-black text-amber-300">
            {user ? `${user.streakMultiplier.toFixed(2)}×` : "1.00×"}
          </div>
          <div className="mt-1 text-[10px] text-slate-500">
            {user ? `${user.streakDays} active tier day(s)` : "Play consecutive rounds & days"}
          </div>
        </UiPanel>

        <UiPanel tone="default" padding="md">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Rare Snipes (5x+)</div>
          <div className="lore-nums mt-1 text-2xl font-black text-cyan-300">
            {user ? user.rareHits : 0}
          </div>
          <div className="mt-1 text-[10px] text-slate-500">
            +150 bonus XP per 5x+ multiplier win
          </div>
        </UiPanel>

        <UiPanel tone="default" padding="md">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Weekly Merkle Drop</div>
          <div className="lore-nums mt-1 text-2xl font-black text-emerald-300">
            {userClaimDisplay ? `${userClaimDisplay} LINEA` : "Pending"}
          </div>
          <div className="mt-1 text-[10px] text-slate-500">
            {data?.userClaim
              ? `Proof verified (${data.userClaim.proof.length} nodes)`
              : "1.95% Retention & Near-Miss Pool"}
          </div>
        </UiPanel>
      </div>

      {claimableDrops.length > 0 && (
        <UiPanel data-testid="season-xp-claim-panel" tone="default" padding="md">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                On-Chain Weekly Rewards (30-Day Merkle History)
              </div>
              <p className="text-[11px] text-slate-400">
                Claim your verified weekly Season XP allocation directly via <span className="font-mono text-emerald-200">claimSeasonReward()</span>.
              </p>
            </div>
          </div>

          {claimFeedback && (
            <div
              role="status"
              className={`mb-2 rounded-lg border px-3 py-2 text-xs ${
                claimFeedback.tone === "success"
                  ? "border-emerald-400/30 bg-emerald-500/12 text-emerald-200"
                  : "border-red-400/30 bg-red-500/12 text-red-200"
              }`}
            >
              {claimFeedback.message}
            </div>
          )}

          <div className="space-y-2">
            {claimableDrops.map((drop) => {
              const amountDisplay = Number(formatUnits(BigInt(drop.amountWei), 18)).toFixed(4);
              const isClaimedOnChain = claimedWeeks[drop.week] === true;
              const isThisClaiming = claimingWeek === drop.week;
              return (
                <div
                  key={drop.week}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-400/20 bg-emerald-500/8 px-3 py-2.5"
                >
                  <div>
                    <div className="font-mono text-xs font-bold text-white">
                      Week #{drop.week} · <span className="text-emerald-300">{amountDisplay} LINEA</span>
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Merkle proof: {drop.proof.length} node(s)
                    </div>
                  </div>

                  {isClaimedOnChain ? (
                    <span
                      data-testid={`season-claim-done-week-${drop.week}`}
                      className="rounded-full border border-emerald-400/35 bg-emerald-500/20 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-emerald-200"
                    >
                      Claimed on-chain
                    </span>
                  ) : (
                    <UiButton
                      data-testid={`claim-season-reward-week-${drop.week}`}
                      onClick={() => handleClaimWeek(drop)}
                      disabled={!walletAddress || !onClaimSeasonReward || claimingWeek !== null}
                      loading={isThisClaiming}
                      variant="primary"
                      size="xs"
                      className="h-9 px-3.5"
                    >
                      {!walletAddress
                        ? "Connect wallet"
                        : isThisClaiming
                          ? "Claiming..."
                          : "Claim Season Reward"}
                    </UiButton>
                  )}
                </div>
              );
            })}
          </div>
        </UiPanel>
      )}

      <UiPanel tone="subtle" padding="md">
        <div className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-300">
          How Season XP &amp; Retention Work (V11 Economy)
        </div>
        <div className="grid grid-cols-1 gap-2 text-xs text-slate-400 md:grid-cols-3">
          <div className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5">
            <span className="font-bold text-white">Round Activity + Volume:</span> +10 XP per epoch played plus up to +250 XP by stake weight.
          </div>
          <div className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5">
            <span className="font-bold text-white">Streaks &amp; Mining Hour:</span> Consecutive tiers scale XP up to 2.00×; Mining Hour rounds grant +50 bonus XP.
          </div>
          <div className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5">
            <span className="font-bold text-white">Near-Miss + Weekly Claim:</span> 0.95% feeds orthogonal neighbors on the 5×5 grid; 1.00% accrues to the weekly Merkle pool.
          </div>
        </div>
      </UiPanel>

      <UiPanel tone="default" padding="md">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="text-xs font-bold uppercase tracking-wider text-white">
            Season XP Leaderboard
          </div>
          <div className="text-[11px] text-slate-400">
            {data ? `${data.activeMiners} active miners · ${data.totalXp.toLocaleString()} total XP` : ""}
          </div>
        </div>

        {loading ? (
          <div className="py-6 text-center text-xs text-slate-500">Loading Season XP standings...</div>
        ) : error ? (
          <div className="py-6 text-center text-xs text-red-400">{error}</div>
        ) : !data || data.leaderboard.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500">
            No indexed Season XP rounds yet. Place bets in upcoming epochs to enter this week&apos;s rankings.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/8 text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-3">Rank</th>
                  <th className="py-2 pr-3">Miner</th>
                  <th className="py-2 pr-3">Rounds</th>
                  <th className="py-2 pr-3">Streak</th>
                  <th className="py-2 pr-3 text-right">Season XP</th>
                  <th className="py-2 text-right">Pool Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {data.leaderboard.map((entry) => {
                  const isCurrentUser = Boolean(normalizedUserAddr) && entry.address.toLowerCase() === normalizedUserAddr;
                  return (
                    <tr
                      key={entry.address}
                      className={isCurrentUser ? "bg-violet-500/12" : "hover:bg-white/[0.02]"}
                    >
                      <td className="py-2 pr-3 font-mono font-bold text-slate-300">#{entry.rank}</td>
                      <td className="py-2 pr-3 font-mono text-violet-200">
                        {shortenAddress(entry.address)}
                        {isCurrentUser && (
                          <span className="ml-1.5 rounded bg-violet-400/20 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-violet-100">
                            You
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-slate-400">{entry.roundsPlayed}</td>
                      <td className="py-2 pr-3 tabular-nums text-amber-300">{entry.streakMultiplier.toFixed(2)}×</td>
                      <td className="py-2 pr-3 text-right font-mono font-bold text-white">
                        {entry.xp.toLocaleString()}
                      </td>
                      <td className="py-2 text-right font-mono text-emerald-300">{entry.estSharePct}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </UiPanel>
      </div>
    </div>
  );
});

"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPublicClient, fallback, http, type PublicClient } from "viem";
import { getStableLineaReadRpcs } from "../../config/publicConfig";
import { APP_CHAIN, APP_NETWORK, CONTRACT_ADDRESS, GAME_ABI } from "../lib/constants";
import type { SeasonXpMinerSummary, SeasonXpPohMetrics, SeasonXpUserSummary } from "../lib/seasonXp";
import type { RewardScanVerificationState, UnclaimedWin } from "../lib/types";
import { formatCompactNumberString } from "../lib/compactNumber";
import { getExplorerTxUrl } from "../lib/explorerLinks";
import { formatLineaWeiAmountDisplay, parseNonNegativeLineaWei } from "../lib/tokenAmountMath";
import { shortenAddress } from "../lib/utils";
import { requestWalletLogin } from "../lib/walletLoginRequest";
import { DEMO_REOPEN_TUTORIAL_EVENT, useDemoMode } from "../hooks/useDemoMode";
import { cn } from "../lib/cn";
import { SecondaryPageHeader, SubPanelHeader } from "./ui/SecondaryPageHeader";
import { UiBadge } from "./ui/UiBadge";
import { UiButton } from "./ui/UiButton";
import { UiPanel } from "./ui/UiPanel";
import { UiSkeleton } from "./ui/UiSkeleton";
import { UiTable, UiTableBody, UiTableHead, UiTableRow } from "./ui/UiTable";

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
  poh?: SeasonXpPohMetrics;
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
  walletAuthenticated?: boolean;
  walletConnected?: boolean;
  embeddedWalletSyncing?: boolean;
  walletSetupCreating?: boolean;
  onCreateEmbeddedWallet?: () => Promise<void>;
  unclaimedWins?: UnclaimedWin[];
  rewardScanState?: RewardScanVerificationState;
  isScanning?: boolean;
  isClaiming?: boolean;
  onScan?: () => void;
  onClaim?: (epochId: string) => void;
  onClaimAll?: () => void;
  vaultBalanceWei?: bigint;
  standingClaimableWei?: bigint;
  unsettledStandingEpochs?: number;
  isVaultBusy?: boolean;
  onClaimAndWithdrawVault?: () => Promise<boolean | void> | void;
  onSettleStandingToVault?: () => Promise<boolean | void> | void;
}

const CLAIM_DISPLAY_DECIMALS = 4;

type ClaimStatusState = "idle" | "loading" | "ready" | "error";

let cachedSeasonReadClient: PublicClient | null = null;

function getSeasonReadClient(): PublicClient | null {
  if (cachedSeasonReadClient) return cachedSeasonReadClient;
  try {
    const configured =
      APP_NETWORK === "mainnet"
        ? process.env.NEXT_PUBLIC_LINEA_RPCS
        : process.env.NEXT_PUBLIC_LINEA_SEPOLIA_RPCS;
    const urls = getStableLineaReadRpcs(configured, APP_NETWORK);
    if (urls.length === 0) return null;
    cachedSeasonReadClient = createPublicClient({
      chain: APP_CHAIN,
      transport: fallback(urls.map((url) => http(url, { timeout: 10_000, retryCount: 1 }))),
    });
    return cachedSeasonReadClient;
  } catch {
    return null;
  }
}

export const RewardsXpPanel = React.memo(function RewardsXpPanel({
  walletAddress,
  onClaimSeasonReward,
  walletAuthenticated = false,
  walletConnected = false,
  embeddedWalletSyncing = false,
  walletSetupCreating = false,
  onCreateEmbeddedWallet,
  unclaimedWins,
  rewardScanState,
  isScanning = false,
  isClaiming = false,
  onScan,
  onClaim,
  onClaimAll,
  vaultBalanceWei = 0n,
  standingClaimableWei = 0n,
  unsettledStandingEpochs = 0,
  isVaultBusy = false,
  onClaimAndWithdrawVault,
  onSettleStandingToVault,
}: RewardsXpPanelProps) {
  const [data, setData] = useState<SeasonXpApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [claimedWeeks, setClaimedWeeks] = useState<Record<number, boolean>>({});
  const [claimingWeek, setClaimingWeek] = useState<number | null>(null);
  const [claimingPhase, setClaimingPhase] = useState<"signing" | "confirming" | null>(null);
  const [claimFeedback, setClaimFeedback] = useState<{
    tone: "success" | "warning" | "danger";
    message: string;
    txHash?: string;
  } | null>(null);
  const [claimStatusState, setClaimStatusState] = useState<ClaimStatusState>("idle");
  const { demoState, setDemoEnabled } = useDemoMode();

  const handleRefresh = useCallback(() => {
    setRefreshTick((prev) => prev + 1);
  }, []);

  const handleOpenGuide = useCallback(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(DEMO_REOPEN_TUTORIAL_EVENT));
    }
  }, []);

  const handleToggleDemo = useCallback(() => {
    setDemoEnabled(!demoState.enabled);
  }, [demoState.enabled, setDemoEnabled]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 5000);
    const loadSeasonXp = async () => {
      setLoading(true);
      setError(null);
      try {
        const query = walletAddress ? `?wallet=${encodeURIComponent(walletAddress)}` : "";
        const res = await fetch(`/api/season-xp${query}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as SeasonXpApiResponse;
        if (active && !controller.signal.aborted) setData(json);
      } catch (err) {
        if (!active) return;
        if (timedOut) {
          setError("Season XP feed timed out — tap Refresh to retry.");
          return;
        }
        if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load Season XP");
      } finally {
        window.clearTimeout(timeoutId);
        if (active) setLoading(false);
      }
    };
    void loadSeasonXp();
    return () => {
      active = false;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [walletAddress, refreshTick]);

  const claimableDrops = useMemo(() => {
    if (data?.userClaims && data.userClaims.length > 0) return data.userClaims;
    return data?.userClaim ? [data.userClaim] : [];
  }, [data]);

  useEffect(() => {
    if (!walletAddress || claimableDrops.length === 0) {
      setClaimedWeeks({});
      setClaimStatusState("idle");
      return;
    }
    const client = getSeasonReadClient();
    if (!client) {
      setClaimStatusState("error");
      return;
    }
    let active = true;
    const checkOnChainClaims = async () => {
      setClaimStatusState("loading");
      try {
        const contracts = claimableDrops.map((drop) => ({
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI,
          functionName: "seasonWeekClaimed" as const,
          args: [BigInt(drop.week), walletAddress as `0x${string}`] as const,
        }));
        let claimedFlags: boolean[];
        try {
          const multicallRes = await client.multicall({
            contracts,
            allowFailure: false,
          });
          claimedFlags = multicallRes.map((entry) => Boolean(entry));
        } catch {
          claimedFlags = await Promise.all(
            contracts.map(async (contractCall) => Boolean(await client.readContract(contractCall))),
          );
        }
        if (!active) return;
        const map: Record<number, boolean> = {};
        for (let i = 0; i < claimableDrops.length; i += 1) {
          map[claimableDrops[i]!.week] = claimedFlags[i] ?? false;
        }
        setClaimedWeeks(map);
        setClaimStatusState("ready");
      } catch {
        if (active) setClaimStatusState("error");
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
      setClaimingPhase("signing");
      setClaimFeedback(null);
      const phaseTimer =
        typeof window !== "undefined"
          ? window.setTimeout(() => setClaimingPhase("confirming"), 1400)
          : null;
      try {
        const txHash = await onClaimSeasonReward(drop);
        if (typeof txHash !== "string" || !txHash.startsWith("0x")) {
          setClaimFeedback({
            tone: "warning",
            message: "Claim was not submitted on-chain. Unlock or connect your wallet and try again.",
          });
          return;
        }
        setClaimingPhase("confirming");
        setClaimedWeeks((prev) => ({ ...prev, [drop.week]: true }));
        setClaimFeedback({
          tone: "success",
          message: `Week #${drop.week} Season XP reward claimed on-chain.`,
          txHash,
        });
        setRefreshTick((prev) => prev + 1);
      } catch (err) {
        setClaimFeedback({
          tone: "danger",
          message: err instanceof Error ? err.message : "Season reward claim failed.",
        });
      } finally {
        if (phaseTimer !== null && typeof window !== "undefined") {
          window.clearTimeout(phaseTimer);
        }
        setClaimingWeek(null);
        setClaimingPhase(null);
      }
    },
    [claimingWeek, onClaimSeasonReward],
  );

  const user = data?.userSummary;
  const normalizedUserAddr = walletAddress?.trim().toLowerCase() ?? "";
  const hasUnclaimedDrop = claimableDrops.some((drop) => claimedWeeks[drop.week] !== true);
  const hasVerifiedUnclaimedDrop = claimStatusState === "ready" && hasUnclaimedDrop;
  const isClaimStatusLoading =
    Boolean(walletAddress) &&
    claimableDrops.length > 0 &&
    (claimStatusState === "loading" || claimStatusState === "idle");
  const totalClaimDropsWei = useMemo(() => {
    if (claimableDrops.length === 0) return null;
    const targetDrops = hasUnclaimedDrop
      ? claimableDrops.filter((drop) => claimedWeeks[drop.week] !== true)
      : claimableDrops;
    return targetDrops.reduce((sum, drop) => sum + BigInt(drop.amountWei), 0n);
  }, [claimableDrops, claimedWeeks, hasUnclaimedDrop]);
  const userClaimDisplay = totalClaimDropsWei !== null
    ? formatLineaWeiAmountDisplay(totalClaimDropsWei, CLAIM_DISPLAY_DECIMALS)
    : null;
  const userClaimFormatted = useMemo(
    () => (userClaimDisplay ? formatCompactNumberString(userClaimDisplay) : null),
    [userClaimDisplay],
  );
  const userXpFormatted = useMemo(
    () => (user ? formatCompactNumberString(user.xp.toLocaleString("en-US")) : null),
    [user],
  );
  const rareHitsFormatted = useMemo(
    () => (user ? formatCompactNumberString(user.rareHits.toLocaleString("en-US")) : null),
    [user],
  );
  const totalSeasonXpFormatted = useMemo(
    () => (data ? formatCompactNumberString(data.totalXp.toLocaleString("en-US")) : null),
    [data],
  );

  const hasEpochRewardsWiring =
    unclaimedWins !== undefined || onScan !== undefined || onClaimAll !== undefined || vaultBalanceWei > 0n || standingClaimableWei > 0n;
  const verifiedWalletWins = useMemo(() => {
    if (!unclaimedWins || !walletAddress) return [];
    if (
      rewardScanState?.walletAddress &&
      rewardScanState.walletAddress.toLowerCase() !== walletAddress.toLowerCase()
    ) {
      return [];
    }
    return unclaimedWins;
  }, [rewardScanState?.walletAddress, unclaimedWins, walletAddress]);
  const totalEpochClaimableWei = useMemo(
    () => verifiedWalletWins.reduce((sum, win) => sum + parseNonNegativeLineaWei(win.amountWei), 0n),
    [verifiedWalletWins],
  );
  const totalVaultAndStandingWei =
    walletConnected && walletAddress ? vaultBalanceWei + standingClaimableWei : 0n;

  return (
    <div data-testid="rewards-xp-panel" className="w-full flex-1 pb-28 lg:pb-24 animate-fade-in">
      <div className="w-full space-y-3 pt-0.5">
        <SecondaryPageHeader
          title="Season XP & Weekly Rewards"
          subtitle="Activity points, streak multipliers, and weekly on-chain verified LINEA reward distributions."
          badge={
            data?.merkleEpoch ? (
              <UiBadge tone="emerald" size="sm" dot>
                Week #{data.merkleEpoch.week} drop ready
              </UiBadge>
            ) : (
              <UiBadge tone="amber" size="sm" dot>
                Season active · Weekly snapshot
              </UiBadge>
            )
          }
          actions={
            <>
              {!walletAddress && (
                <UiButton
                  onClick={() => requestWalletLogin()}
                  variant="primary"
                  size="sm"
                  className="min-h-11 min-w-11 px-4"
                >
                  Connect wallet
                </UiButton>
              )}
              <UiButton
                onClick={handleOpenGuide}
                variant="secondary"
                size="sm"
                data-testid="rewards-tutorial-trigger"
                className="min-h-11 min-w-11 px-3.5"
              >
                Guide
              </UiButton>
              <UiButton
                onClick={handleToggleDemo}
                variant="sky"
                size="sm"
                data-testid="rewards-demo-toggle"
                aria-pressed={demoState.enabled}
                className="min-h-11 min-w-11 px-3.5"
              >
                {demoState.enabled ? "Exit Demo Mode" : "Try Demo Mode"}
              </UiButton>
              <UiButton
                onClick={handleRefresh}
                disabled={loading}
                variant="ghost"
                size="sm"
                className="min-h-11 min-w-11 px-3.5"
                aria-label="Refresh Season XP standings"
              >
                {loading ? "Loading..." : "Refresh"}
              </UiButton>
            </>
          }
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <UiPanel tone="default" padding="md" className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-[13px] font-semibold text-[#cbbda9]">Your Season XP</span>
              {user?.verifiedHuman && (
                <UiBadge tone="emerald" size="xs" dot title="Linea Proof of Humanity (Verax)">
                  Verified Human
                </UiBadge>
              )}
            </div>
            {loading && !data ? (
              <UiSkeleton className="mt-2 h-8 w-24" />
            ) : (
              <div
                className="lore-nums mt-1 min-w-0 truncate text-2xl font-black tabular-nums text-[#f3ece1]"
                title={userXpFormatted ? `${userXpFormatted.full} XP` : undefined}
              >
                {userXpFormatted ? userXpFormatted.compact : walletAddress ? "0" : "—"}
              </div>
            )}
            <div className="mt-1 text-[13px] leading-snug text-[#b4a390]">
              {user?.rank
                ? `Rank #${user.rank} (${user.estSharePct}% pool share)`
                : walletAddress
                  ? "0 XP this season · Place bets to rank"
                  : "Connect wallet to track"}
            </div>
          </UiPanel>

          <UiPanel tone="default" padding="md" className="min-w-0">
            <div className="text-[13px] font-semibold text-[#cbbda9]">Streak multiplier</div>
            {loading && !data ? (
              <UiSkeleton className="mt-2 h-8 w-20" />
            ) : (
              <div className="lore-nums mt-1 min-w-0 truncate text-2xl font-black tabular-nums text-amber-300">
                {user ? `${user.streakMultiplier.toFixed(2)}×` : "1.00×"}
              </div>
            )}
            <div className="mt-1 text-[13px] leading-snug text-[#b4a390]">
              {user
                ? `${user.streakDays} active tier day(s)${
                    user.verifiedHuman && (user.pohMultiplier ?? 1) > 1
                      ? ` · ${(user.pohMultiplier ?? 1).toFixed(2)}× PoH`
                      : ""
                  }`
                : "Consecutive active rounds & days"}
            </div>
          </UiPanel>

          <UiPanel tone="default" padding="md" className="min-w-0">
            <div className="text-[13px] font-semibold text-[#cbbda9]">Rare snipes (5x+)</div>
            {loading && !data ? (
              <UiSkeleton className="mt-2 h-8 w-14" />
            ) : (
              <div
                className="lore-nums mt-1 min-w-0 truncate text-2xl font-black tabular-nums text-violet-200"
                title={rareHitsFormatted ? `${rareHitsFormatted.full} rare snipes` : undefined}
              >
                {rareHitsFormatted ? rareHitsFormatted.compact : 0}
              </div>
            )}
            <div className="mt-1 text-[13px] leading-snug text-[#b4a390]">
              +150 bonus XP per 5x+ multiplier win
            </div>
          </UiPanel>

          <UiPanel
            tone={hasVerifiedUnclaimedDrop ? "success" : "default"}
            padding="md"
            className="min-w-0"
          >
            <div className="text-[13px] font-semibold text-[#cbbda9]">Weekly reward drop</div>
            {loading && !data ? (
              <UiSkeleton className="mt-2 h-8 w-32" />
            ) : (
              <div
                className="lore-nums mt-1 min-w-0 truncate text-2xl font-black tabular-nums text-emerald-300"
                title={userClaimFormatted ? `${userClaimFormatted.full} LINEA` : undefined}
              >
                {userClaimFormatted ? `${userClaimFormatted.compact} LINEA` : "Pending"}
              </div>
            )}
            <div
              className="mt-1 text-[13px] leading-snug text-[#b4a390]"
              title={
                claimableDrops.length > 0
                  ? `${claimableDrops.length} verified weekly drop(s)`
                  : undefined
              }
            >
              {claimableDrops.length > 1
                ? `On-chain verified (${claimableDrops.length} weeks)`
                : claimableDrops.length === 1
                  ? "On-chain verified drop"
                  : "1.00% Weekly Season XP Reward Pool"}
            </div>
          </UiPanel>
        </div>

        {hasEpochRewardsWiring && (
          <UiPanel
            data-testid="epoch-and-vault-rewards-panel"
            tone={verifiedWalletWins.length > 0 || totalVaultAndStandingWei > 0n ? "success" : "default"}
            padding="md"
          >
            <SubPanelHeader
              title="Epoch, Near-Miss & Vault Rewards"
              subtitle="Claim winning round payouts, orthogonal Near-Miss shares, and settled Batch/Vault balances."
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  {walletConnected && walletAddress && onScan && (
                    <UiButton
                      type="button"
                      onClick={onScan}
                      disabled={isScanning}
                      loading={isScanning}
                      variant="secondary"
                      size="sm"
                      className="min-h-11 min-w-11 px-3.5 sm:min-h-9"
                    >
                      {isScanning ? "Scanning..." : "Scan Rewards"}
                    </UiButton>
                  )}
                  {walletConnected && verifiedWalletWins.length > 1 && onClaimAll && (
                    <UiButton
                      type="button"
                      onClick={onClaimAll}
                      disabled={isClaiming}
                      loading={isClaiming}
                      variant="primary"
                      size="sm"
                      className="min-h-11 min-w-11 px-4 sm:min-h-9"
                    >
                      {isClaiming ? "Claiming..." : `Claim All (${verifiedWalletWins.length})`}
                    </UiButton>
                  )}
                </div>
              }
            />

            {!walletAuthenticated && !walletAddress ? (
              <div className="rounded-xl border border-[#454a54]/45 bg-[#1b1d21]/92 px-3.5 py-2.5 text-sm text-[#dfd4c3]">
                Connect your wallet using the header button above to scan and claim round winnings, Near-Miss rewards, and Vault balances.
              </div>
            ) : !walletConnected && !embeddedWalletSyncing && onCreateEmbeddedWallet ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/38 bg-[#241c15] px-3.5 py-3 text-sm text-amber-100">
                <span>Create your embedded LORE wallet to check and receive rewards.</span>
                <UiButton
                  type="button"
                  onClick={() => void onCreateEmbeddedWallet()}
                  disabled={walletSetupCreating}
                  loading={walletSetupCreating}
                  variant="primary"
                  size="sm"
                  className="min-h-11 min-w-11 px-4 sm:min-h-9"
                >
                  {walletSetupCreating ? "Creating..." : "Create wallet"}
                </UiButton>
              </div>
            ) : (
              <div className="space-y-2.5">
                {verifiedWalletWins.length > 0 ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/38 bg-[#172921]/92 px-3.5 py-2.5 text-sm">
                      <span className="font-semibold text-[#f3ece1]">
                        Claimable epoch &amp; Near-Miss wins ({verifiedWalletWins.length} round{verifiedWalletWins.length === 1 ? "" : "s"})
                      </span>
                      <span className="lore-nums font-bold text-emerald-300">
                        {formatLineaWeiAmountDisplay(totalEpochClaimableWei, 4)} LINEA
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {verifiedWalletWins.slice(0, 8).map((win) => (
                        <div
                          key={win.epoch}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[#454a54]/50 bg-[#1b1d21]/95 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="lore-nums font-bold text-[#f3ece1]">Round #{win.epoch}</span>
                            <span className="lore-nums ml-2 font-semibold text-emerald-300">
                              +{formatLineaWeiAmountDisplay(parseNonNegativeLineaWei(win.amountWei), 4)} LINEA
                            </span>
                          </div>
                          {onClaim && (
                            <UiButton
                              type="button"
                              onClick={() => onClaim(win.epoch)}
                              disabled={isClaiming}
                              loading={isClaiming}
                              variant="warning"
                              size="sm"
                              className="min-h-11 min-w-11 px-3 sm:min-h-8"
                            >
                              {isClaiming ? "Claiming..." : "Claim"}
                            </UiButton>
                          )}
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="rounded-xl border border-[#454a54]/45 bg-[#1b1d21]/92 px-3.5 py-2.5 text-[13px] text-[#cbbda9]">
                    {isScanning || rewardScanState?.status === "loading" || rewardScanState?.status === "refreshing"
                      ? "Checking on-chain epoch and Near-Miss rewards..."
                      : rewardScanState?.status === "verified"
                        ? "No unclaimed epoch or Near-Miss rewards found for this wallet."
                        : "Use Scan Rewards to check recent rounds for unclaimed epoch or Near-Miss payouts."}
                  </div>
                )}

                {totalVaultAndStandingWei > 0n && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-400/38 bg-[#162721]/92 px-3.5 py-3 text-sm">
                    <div className="min-w-0">
                      <div className="font-semibold text-emerald-200">
                        Vault{standingClaimableWei > 0n ? " + Batch Order Payouts" : " Balance"}
                      </div>
                      <div className="lore-nums mt-0.5 text-base font-extrabold text-[#f3ece1]">
                        {formatLineaWeiAmountDisplay(totalVaultAndStandingWei, 4)} LINEA
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {unsettledStandingEpochs > 0 && onSettleStandingToVault && (
                        <UiButton
                          type="button"
                          onClick={() => void onSettleStandingToVault()}
                          disabled={isVaultBusy || isClaiming}
                          loading={isVaultBusy}
                          variant="secondary"
                          size="sm"
                          className="min-h-11 min-w-11 px-4 sm:min-h-9"
                        >
                          {isVaultBusy ? "Settling..." : "Compound to Vault"}
                        </UiButton>
                      )}
                      {onClaimAndWithdrawVault && (
                        <UiButton
                          type="button"
                          onClick={() => void onClaimAndWithdrawVault()}
                          disabled={isVaultBusy || isClaiming}
                          loading={isVaultBusy}
                          variant="success"
                          size="sm"
                          className="min-h-11 min-w-11 px-4 sm:min-h-9"
                        >
                          {isVaultBusy ? "Processing..." : "Claim & Withdraw Vault"}
                        </UiButton>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </UiPanel>
        )}

        {claimableDrops.length > 0 && (
          <UiPanel
            data-testid="season-xp-claim-panel"
            tone={hasVerifiedUnclaimedDrop ? "success" : "default"}
            padding="md"
          >
            <SubPanelHeader
              title="On-chain weekly rewards (30-day history)"
              subtitle="Claim your verified weekly Season XP allocation directly on-chain."
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  {hasVerifiedUnclaimedDrop && (
                    <UiBadge tone="emerald" size="xs" dot>
                      Ready to claim
                    </UiBadge>
                  )}
                  {isClaimStatusLoading && (
                    <UiBadge tone="amber" size="xs" aria-busy="true">
                      Verifying...
                    </UiBadge>
                  )}
                  {claimStatusState === "error" && (
                    <UiBadge tone="amber" size="xs">
                      Unverified
                    </UiBadge>
                  )}
                </div>
              }
            />

            {claimStatusState === "error" && (
              <div
                role="alert"
                className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/42 bg-[#2a1f14] px-3 py-2 text-[13px] text-amber-100"
              >
                <span>Unable to verify on-chain claim status right now. Retry before claiming.</span>
                <UiButton onClick={handleRefresh} variant="ghost" size="sm" className="min-h-11 min-w-11 px-3">
                  Retry
                </UiButton>
              </div>
            )}

            {claimFeedback && (
              <div
                role={claimFeedback.tone === "danger" ? "alert" : "status"}
                aria-live={claimFeedback.tone === "danger" ? "assertive" : "polite"}
                className={cn(
                  "mb-3 rounded-lg border px-3 py-2 text-[13px]",
                  claimFeedback.tone === "success"
                    ? "border-emerald-400/38 bg-[#172b23] text-emerald-100"
                    : claimFeedback.tone === "warning"
                      ? "border-amber-400/42 bg-[#2a1f14] text-amber-100"
                      : "border-red-400/42 bg-[#2b1418] text-red-100",
                )}
              >
                {claimFeedback.message}
                {claimFeedback.txHash && getExplorerTxUrl(claimFeedback.txHash) && (
                  <>
                    {" "}
                    <a
                      href={getExplorerTxUrl(claimFeedback.txHash) ?? undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold underline underline-offset-2 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
                    >
                      View on Lineascan ↗
                    </a>
                  </>
                )}
              </div>
            )}

            <div className="space-y-2.5">
              {claimableDrops.map((drop) => {
                const amountDisplay = formatLineaWeiAmountDisplay(
                  BigInt(drop.amountWei),
                  CLAIM_DISPLAY_DECIMALS,
                );
                const amountFormatted = formatCompactNumberString(amountDisplay);
                const isClaimedOnChain = claimedWeeks[drop.week] === true;
                const isThisClaiming = claimingWeek === drop.week;
                return (
                  <div
                    key={drop.week}
                    className={cn(
                      "flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-3 transition-colors duration-150",
                      isClaimedOnChain
                        ? "border-[#454a54]/45 bg-[#1b1d21]"
                        : "border-emerald-400/38 bg-[#172921]/92",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="lore-nums min-w-0 truncate text-sm font-bold tabular-nums text-[#f3ece1]">
                        Week #{drop.week} ·{" "}
                        <span className="text-emerald-300" title={`${amountFormatted.full} LINEA`}>
                          {amountFormatted.compact} LINEA
                        </span>
                      </div>
                      <div
                        className="mt-0.5 text-xs text-[#cbbda9]"
                        title={`Merkle proof: ${drop.proof.length} node(s)`}
                      >
                        On-chain verified drop
                      </div>
                    </div>

                    {isClaimedOnChain ? (
                      <UiBadge
                        data-testid={`season-claim-done-week-${drop.week}`}
                        tone="emerald"
                        size="sm"
                      >
                        Claimed on-chain
                      </UiBadge>
                    ) : (
                      <UiButton
                        data-testid={`claim-season-reward-week-${drop.week}`}
                        aria-busy={isThisClaiming || isClaimStatusLoading || undefined}
                        onClick={() => handleClaimWeek(drop)}
                        disabled={!walletAddress || !onClaimSeasonReward || claimingWeek !== null || isClaimStatusLoading}
                        loading={isThisClaiming}
                        variant="primary"
                        size="md"
                        className="min-h-11 min-w-11 px-5 font-bold"
                      >
                        {!walletAddress
                          ? "Connect wallet"
                          : isThisClaiming
                            ? claimingPhase === "confirming"
                              ? "Confirming..."
                              : "Signing..."
                            : isClaimStatusLoading
                              ? "Verifying..."
                              : "Claim Season Reward"}
                      </UiButton>
                    )}
                  </div>
                );
              })}
            </div>
          </UiPanel>
        )}

        <UiPanel tone="default" padding="md">
          <SubPanelHeader
            title="How Season XP & retention work"
            subtitle="Points accrue automatically from verified on-chain rounds and settle into weekly Merkle drops."
          />
          <div className="grid grid-cols-1 gap-2.5 text-[13px] leading-relaxed text-[#dfd4c3] md:grid-cols-3">
            <div className="rounded-xl border border-[#454a54]/45 bg-[#1b1d21]/92 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
              <span className="font-semibold text-[#f3ece1]">Round Activity + Volume:</span> +10 XP per epoch played plus +1 XP per 100 LINEA staked (up to +250 XP/round).
            </div>
            <div className="rounded-xl border border-[#454a54]/45 bg-[#1b1d21]/92 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
              <span className="font-semibold text-[#f3ece1]">Streaks &amp; Mining Hour:</span> Consecutive tiers scale XP up to 2.00×; Mining Hour rounds grant +50 bonus XP.
            </div>
            <div className="rounded-xl border border-[#454a54]/45 bg-[#1b1d21]/92 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
              <span className="font-semibold text-[#f3ece1]">Near-Miss + Weekly Claim:</span> 0.95% feeds orthogonal neighbors on the 5×5 grid; 1.00% accrues to the weekly reward pool.
            </div>
          </div>
        </UiPanel>

        <UiPanel tone="default" padding="md">
          <SubPanelHeader
            title="Season XP leaderboard"
            actions={
              data && totalSeasonXpFormatted ? (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {data.poh?.enabled && (
                    <UiBadge
                      tone="emerald"
                      size="xs"
                      dot
                      title={`Linea PoH (${data.poh.xpMultiplier.toFixed(2)}× XP): ${data.poh.verifiedMiners}/${data.poh.totalMiners} verified humans · ${data.poh.verifiedUserTransactions}/${data.poh.totalUserTransactions} verified tx (${data.poh.verifiedTxSharePct}%)`}
                    >
                      {data.poh.verifiedUserTransactions.toLocaleString("en-US")} verified tx
                    </UiBadge>
                  )}
                  <div
                    className="lore-nums min-w-0 truncate text-[13px] tabular-nums text-[#cbbda9]"
                    title={`${data.activeMiners.toLocaleString("en-US")} active miners · ${totalSeasonXpFormatted.full} total XP`}
                  >
                    {data.activeMiners.toLocaleString("en-US")} active miners · {totalSeasonXpFormatted.compact} total XP
                  </div>
                </div>
              ) : undefined
            }
          />

          {loading ? (
            <div role="status" aria-live="polite" aria-busy="true" className="space-y-2 py-2">
              {Array.from({ length: 5 }, (_, index) => (
                <div key={index} className="flex items-center gap-3 rounded-lg border border-[#454a54]/38 bg-[#1b1d21] px-3 py-2.5">
                  <UiSkeleton className="h-4 w-8" />
                  <UiSkeleton className="h-4 w-28" />
                  <UiSkeleton className="ml-auto h-4 w-16" />
                  <UiSkeleton className="h-4 w-14" />
                </div>
              ))}
            </div>
          ) : error ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/42 bg-[#251316]/94 px-4 py-3 text-[13px] text-red-100"
            >
              <span>{error}</span>
              <UiButton onClick={handleRefresh} variant="danger" size="sm" uppercase className="min-h-11 min-w-11 px-4">
                Retry
              </UiButton>
            </div>
          ) : !data || data.leaderboard.length === 0 ? (
            <div className="py-6 text-center text-[13px] text-[#cbbda9]">
              No indexed Season XP rounds yet. Place bets in upcoming epochs to enter this week&apos;s rankings.
            </div>
          ) : (
            <UiTable aria-label="Season XP leaderboard" tone="violet" maxHeightClass="max-h-[420px]">
              <table className="w-full text-left text-[13px]">
                <UiTableHead>
                  <tr>
                    <th className="px-3 py-2.5">Rank</th>
                    <th className="px-3 py-2.5">Miner</th>
                    <th className="px-3 py-2.5">Rounds</th>
                    <th className="px-3 py-2.5">Streak</th>
                    <th className="px-3 py-2.5 text-right">Season XP</th>
                    <th className="px-3 py-2.5 text-right">Pool share</th>
                  </tr>
                </UiTableHead>
                <UiTableBody>
                  {data.leaderboard.map((entry, index) => {
                    const addressLabel = shortenAddress(entry.address);
                    const entryXpFormatted = formatCompactNumberString(entry.xp.toLocaleString("en-US"));
                    const isCurrentUser =
                      Boolean(normalizedUserAddr) && entry.address.toLowerCase() === normalizedUserAddr;
                    return (
                      <UiTableRow
                        key={entry.address}
                        index={index}
                        className={isCurrentUser ? "bg-amber-500/12!" : undefined}
                      >
                        <td className="lore-nums px-3 py-2.5 font-bold tabular-nums text-[#dfd4c3]">
                          #{entry.rank}
                        </td>
                        <td className="lore-nums px-3 py-2.5 tabular-nums text-amber-200" title={entry.address}>
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            <span className={entry.name ? "font-semibold text-[#f3ece1]" : undefined}>
                              {entry.name || addressLabel}
                            </span>
                            {entry.verifiedHuman && (
                              <UiBadge tone="emerald" size="xs" dot title="Linea Proof of Humanity (Verax)">
                                Verified Human
                              </UiBadge>
                            )}
                            {isCurrentUser && (
                              <UiBadge tone="amber" size="xs">
                                You
                              </UiBadge>
                            )}
                          </span>
                        </td>
                        <td className="lore-nums px-3 py-2.5 tabular-nums text-[#dfd4c3]">
                          {entry.roundsPlayed.toLocaleString("en-US")}
                        </td>
                        <td className="lore-nums px-3 py-2.5 tabular-nums text-amber-300">
                          {entry.streakMultiplier.toFixed(2)}×
                          {entry.verifiedHuman && (entry.pohMultiplier ?? 1) > 1 ? (
                            <span className="ml-1 text-emerald-300" title="Linea Proof of Humanity XP multiplier">
                              · {(entry.pohMultiplier ?? 1).toFixed(2)}×
                            </span>
                          ) : null}
                        </td>
                        <td
                          className="lore-nums max-w-[8.5rem] truncate px-3 py-2.5 text-right font-bold tabular-nums text-[#f3ece1]"
                          title={`${entryXpFormatted.full} XP`}
                        >
                          {entryXpFormatted.compact}
                        </td>
                        <td className="lore-nums px-3 py-2.5 text-right tabular-nums text-emerald-300">
                          {entry.estSharePct}%
                        </td>
                      </UiTableRow>
                    );
                  })}
                </UiTableBody>
              </table>
            </UiTable>
          )}
        </UiPanel>
      </div>
    </div>
  );
});

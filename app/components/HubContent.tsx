"use client";

import React from "react";
import Image from "next/image";
import { parseUnits } from "viem";
import { usePublicClient } from "wagmi";
import type { AutoMinePhase } from "../hooks/useMining.types";
import type { RewardScanVerificationState } from "../lib/types";
import { useManualBetForm } from "../hooks/useManualBetForm";
import { useDemoHubSimulation } from "../hooks/useDemoMode";
import { getMiningHourBannerPresentation, getMiningHourStatus, type MiningHourConfig } from "../lib/miningHour";
import {
  APP_CHAIN_ID,
  CONTRACT_ADDRESS,
  CONTRACT_REQUIRES_EPOCH_BOUND_BETS,
  GRID_SIZE,
  GAME_ABI,
} from "../lib/constants";
import {
  buildHubFeeEstimatePlan,
  collectHubFeeEstimate,
  getHubReadOnlyPresentation,
  HUB_FEE_ESTIMATE_DEBOUNCE_MS,
  normalizeHubFeeEstimateTiles,
} from "../lib/hubFeeEstimate";
import { HubGameBoard } from "./HubGameBoard";
import { HubSidePanel } from "./HubSidePanel";

interface TileViewRow {
  tileId: number;
  users: number;
  poolDisplay: string;
  hasMyBet: boolean;
}

interface RunningParams {
  betStr: string;
  blocks: number;
  rounds: number;
}

interface UnclaimedWin {
  epoch: string;
  amountWei: string;
}

interface HubContentProps {
  autoMinePhase: AutoMinePhase;
  autoMineProgress: string | null;
  readOnlyReason?: string | null;
  chatOpen: boolean;
  formattedBalance: string | null;
  walletAuthenticated: boolean;
  walletConnected: boolean;
  embeddedWalletSyncing: boolean;
  walletSetupCreating: boolean;
  walletSetupError: string | null;
  onCreateEmbeddedWallet: () => Promise<void>;
  onOpenWalletSettings: () => void;
  formattedEthBalance: string | null;
  gridDisplayEpoch: string | null;
  gridSelectedTiles: number[];
  handleAutoMineWithGuard: (betStr: string, blocks: number, rounds: number) => Promise<void>;
  handleManualMineWithGuard: (betAmountStr: string) => Promise<void>;
  handleReinvestWithGuard?: (betAmountStr: string) => Promise<void>;
  isReinvesting?: boolean;
  isAnalyzing: boolean;
  isAutoMining: boolean;
  isClaiming: boolean;
  isDeepScanning: boolean;
  isPending: boolean;
  isRevealing: boolean;
  isScanning: boolean;
  rewardScanState: RewardScanVerificationState;
  coldBootDefaults: boolean;
  liveStateReady: boolean;
  isDailyJackpot: boolean;
  isWeeklyJackpot: boolean;
  jackpotAmount?: number;
  jackpotFallbackAmount?: number;
  dailyJackpotFallbackAmount?: number;
  weeklyJackpotFallbackAmount?: number;
  lowEthBalance: boolean;
  onClaim: (epochId: string) => void;
  onClaimAll: () => void;
  onQuickPickTiles: (tileIds: number[]) => void;
  onScan: () => void;
  onTileClick: (tileId: number) => void;
  reducedMotion: boolean;
  runningParams: RunningParams | null;
  selectedTilesCount: number;
  showSelectionOnGrid: boolean;
  tileViewData: TileViewRow[];
  unclaimedWins: UnclaimedWin[];
  walletAddress?: string | null;
  winningTileId: number | null;
  hasMyWinningBet: boolean;
  alreadyBetInCurrentRound?: boolean;
  rolloverAmount?: number;
}

export const HubContent = React.memo(function HubContent({
  autoMinePhase,
  autoMineProgress,
  readOnlyReason = null,
  chatOpen,
  formattedBalance,
  walletAuthenticated,
  walletConnected,
  embeddedWalletSyncing,
  walletSetupCreating,
  walletSetupError,
  onCreateEmbeddedWallet,
  onOpenWalletSettings,
  formattedEthBalance,
  gridDisplayEpoch,
  gridSelectedTiles,
  handleAutoMineWithGuard,
  handleManualMineWithGuard,
  handleReinvestWithGuard,
  isReinvesting = false,
  isAnalyzing,
  isAutoMining,
  isClaiming,
  isDeepScanning,
  isPending,
  isRevealing,
  isScanning,
  rewardScanState,
  coldBootDefaults,
  liveStateReady,
  isDailyJackpot,
  isWeeklyJackpot,
  jackpotAmount,
  jackpotFallbackAmount,
  dailyJackpotFallbackAmount,
  weeklyJackpotFallbackAmount,
  lowEthBalance,
  onClaim,
  onClaimAll,
  onQuickPickTiles,
  onScan,
  onTileClick,
  reducedMotion,
  runningParams,
  selectedTilesCount,
  showSelectionOnGrid,
  tileViewData,
  unclaimedWins,
  walletAddress,
  winningTileId,
  hasMyWinningBet,
  alreadyBetInCurrentRound = false,
  rolloverAmount = 0,
}: HubContentProps) {
  const publicClient = usePublicClient({ chainId: APP_CHAIN_ID });
  const readOnlyPresentation = getHubReadOnlyPresentation(readOnlyReason);
  const demo = useDemoHubSimulation();
  const isDemoActive = demo.demoState.enabled;
  const effectiveFormattedBalance = isDemoActive ? demo.demoState.balance.toFixed(2) : formattedBalance;
  const effectiveWalletConnected = isDemoActive ? true : walletConnected;
  const effectiveWalletAuthenticated = isDemoActive ? true : walletAuthenticated;
  const effectiveLiveStateReady = isDemoActive ? true : liveStateReady;
  const effectiveColdBootDefaults = isDemoActive ? false : coldBootDefaults;
  const effectiveGridDisplayEpoch = isDemoActive ? String(demo.demoState.round) : gridDisplayEpoch;
  const effectiveTileViewData = isDemoActive ? demo.tileViewData : tileViewData;
  const effectiveSelectedTiles = isDemoActive ? demo.selectedTiles : gridSelectedTiles;
  const effectiveSelectedTilesCount = isDemoActive ? demo.selectedTiles.length : selectedTilesCount;
  const effectiveWinningTileId = isDemoActive ? demo.winningTileId : winningTileId;
  const effectiveIsRevealing = isDemoActive ? demo.isRevealing : isRevealing;
  const effectiveHasMyWinningBet = isDemoActive ? demo.hasMyWinningBet : hasMyWinningBet;
  const effectiveIsAutoMining = isDemoActive ? false : isAutoMining;
  const effectiveIsPending = isDemoActive ? false : isPending;
  const manualBetForm = useManualBetForm({
    formattedBalance: effectiveFormattedBalance,
    walletConnected: effectiveWalletConnected,
    liveStateReady: effectiveLiveStateReady,
    readOnlyReason: readOnlyPresentation?.text ?? null,
    selectedTilesCount: effectiveSelectedTilesCount,
    isPending: effectiveIsPending,
    isRevealing: effectiveIsRevealing,
    alreadyBetInCurrentRound: isDemoActive ? false : alreadyBetInCurrentRound,
    isAutoMining: effectiveIsAutoMining,
  });
  const [feeEstimate, setFeeEstimate] = React.useState<string | null>(null);
  const [feeEstimateUnavailable, setFeeEstimateUnavailable] = React.useState(false);
  const [miningHourConfig, setMiningHourConfig] = React.useState<MiningHourConfig | null>(null);
  const [miningHourNowMs, setMiningHourNowMs] = React.useState<number>(() => Date.now());

  React.useEffect(() => {
    let active = true;
    const loadMiningHour = async () => {
      try {
        const res = await fetch("/api/mining-hour", { cache: "no-store" });
        if (!res.ok) return;
        const payload = (await res.json()) as { config?: MiningHourConfig };
        if (active && payload?.config) {
          setMiningHourConfig(payload.config);
          setMiningHourNowMs(Date.now());
        }
      } catch {
        // ignore non-critical Mining Hour banner fetch failures
      }
    };
    void loadMiningHour();
    const poll = window.setInterval(loadMiningHour, 60_000);
    return () => {
      active = false;
      window.clearInterval(poll);
    };
  }, []);

  React.useEffect(() => {
    if (!miningHourConfig?.enabled) return;
    const tick = window.setInterval(() => {
      setMiningHourNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(tick);
  }, [miningHourConfig?.enabled]);

  const miningHourBanner = React.useMemo(
    () => getMiningHourBannerPresentation(getMiningHourStatus(miningHourConfig, miningHourNowMs)),
    [miningHourConfig, miningHourNowMs],
  );
  const selectedTilesKey = effectiveSelectedTiles.join(",");
  const selectedTilesForEstimate = React.useMemo(
    () => normalizeHubFeeEstimateTiles(selectedTilesKey, GRID_SIZE),
    [selectedTilesKey],
  );

  React.useEffect(() => {
    if (isDemoActive || !publicClient || !walletAddress || !walletConnected || !liveStateReady || selectedTilesForEstimate.length === 0) {
      setFeeEstimate(null);
      setFeeEstimateUnavailable(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const amount = parseUnits(manualBetForm.betAmount || "0", 18);
          const estimatePlan = buildHubFeeEstimatePlan({
            requiresEpochBoundBets: CONTRACT_REQUIRES_EPOCH_BOUND_BETS,
            gridDisplayEpoch,
            selectedTiles: selectedTilesForEstimate,
            amount,
          });
          const nextFeeEstimate = await collectHubFeeEstimate({
            estimateGas: () => publicClient.estimateContractGas({
              account: walletAddress as `0x${string}`,
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: estimatePlan.functionName,
              args: estimatePlan.args,
            } as never),
            estimateFeesPerGas: () => publicClient.estimateFeesPerGas(),
          });
          if (!cancelled) {
            setFeeEstimate(nextFeeEstimate);
            setFeeEstimateUnavailable(false);
          }
        } catch {
          if (!cancelled) {
            setFeeEstimate(null);
            setFeeEstimateUnavailable(true);
          }
        }
      })();
    }, HUB_FEE_ESTIMATE_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    gridDisplayEpoch,
    isDemoActive,
    liveStateReady,
    manualBetForm.betAmount,
    publicClient,
    selectedTilesForEstimate,
    walletAddress,
    walletConnected,
  ]);

  const effectiveOnTileClick = isDemoActive ? demo.toggleTile : onTileClick;
  const effectiveOnQuickPickTiles = isDemoActive ? demo.quickPickTiles : onQuickPickTiles;
  const effectiveHandleManualMine = isDemoActive ? demo.placeDemoBet : handleManualMineWithGuard;
  const effectiveShowSelectionOnGrid = isDemoActive ? !demo.isRevealing : showSelectionOnGrid;

  return (
    <>
      <section
        aria-label="Mining game stage"
        className="gameplay-stage relative overflow-hidden rounded-[1.35rem] border border-violet-300/14 bg-[#05040b]/58 p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_24px_80px_rgba(0,0,0,0.34)] max-[899px]:mb-20 min-[900px]:backdrop-blur-md"
      >
        <Image
          src="/jackpot-og-weekly-painted.png"
          alt=""
          fill
          priority
          sizes="100vw"
          quality={85}
          className="pointer-events-none object-cover"
          style={{ objectPosition: "center 42%" }}
          aria-hidden="true"
        />
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(5,4,11,0.74),rgba(5,4,11,0.86))]" />
        {readOnlyPresentation && (
          <div
            data-testid={readOnlyPresentation.testId}
            className="relative z-10 mb-1.5 rounded-xl border border-amber-300/24 bg-amber-400/10 px-3 py-2 text-[10px] font-bold uppercase tracking-[0.08em] text-amber-100"
          >
            {readOnlyPresentation.text}
          </div>
        )}
        {(miningHourBanner || isDemoActive) && (
          <div className="relative z-10 mb-1 flex flex-wrap items-center justify-between gap-1.5 px-0.5">
            {miningHourBanner && (
              <div
                data-testid="mining-hour-banner"
                className={`flex flex-wrap items-center gap-2 rounded-xl border px-2.5 py-1 text-[10px] ${
                  miningHourBanner.phase === "live"
                    ? "border-emerald-400/35 bg-emerald-500/12 text-emerald-100"
                    : "border-violet-400/30 bg-violet-500/12 text-violet-100"
                }`}
              >
                <span
                  className={`rounded-md px-1.5 py-0.5 font-bold uppercase tracking-wider ${
                    miningHourBanner.phase === "live"
                      ? "bg-emerald-400/20 text-emerald-200"
                      : "bg-violet-400/20 text-violet-200"
                  }`}
                >
                  {miningHourBanner.badge}
                </span>
                <span className="font-bold text-white">{miningHourBanner.title}</span>
                <span className="hidden text-gray-300 sm:inline">· {miningHourBanner.bonusNote}</span>
                <span className="rounded bg-black/30 px-1.5 py-0.5 font-mono font-semibold text-white">
                  {miningHourBanner.countdownText}
                </span>
              </div>
            )}
            {isDemoActive && (
              <div
                data-testid="demo-mode-banner"
                className="flex flex-1 flex-wrap items-center justify-between gap-1.5 rounded-xl border border-cyan-300/30 bg-cyan-500/12 px-2.5 py-1 text-[10px] text-cyan-100"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-cyan-400/20 px-1.5 py-0.5 font-bold uppercase tracking-wider text-cyan-200">
                    Demo Mode · Virtual LINEA
                  </span>
                  <span className="font-mono font-semibold text-white">
                    {demo.demoState.balance.toFixed(2)} LINEA
                  </span>
                  <span className="text-cyan-200/80">
                    R#{demo.demoState.round} · {demo.isRevealing ? "Revealing..." : `${demo.timeLeft}s`}
                  </span>
                  {demo.lastResult && (
                    <span className="rounded bg-black/30 px-1.5 py-0.5 font-mono text-[9.5px] text-gray-200">
                      Last R#{demo.lastResult.round} (#{demo.lastResult.winningTileId + 1}):{" "}
                      {demo.lastResult.totalStaked > 0
                        ? demo.lastResult.won
                          ? `+${demo.lastResult.payout.toFixed(2)} LINEA`
                          : "Missed"
                        : "No bet"}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="demo-reveal-now"
                    onClick={demo.triggerReveal}
                    disabled={demo.isRevealing}
                    className="rounded-md border border-cyan-300/30 bg-cyan-400/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-100 hover:bg-cyan-400/25 disabled:opacity-50"
                  >
                    Reveal Now
                  </button>
                  <button
                    type="button"
                    data-testid="demo-reset-balance"
                    onClick={demo.resetDemoBalance}
                    className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-gray-200 hover:bg-white/10"
                  >
                    Reset 1,000
                  </button>
                  <button
                    type="button"
                    data-testid="demo-exit"
                    onClick={() => demo.setDemoEnabled(false)}
                    className="rounded-md border border-rose-300/30 bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-100 hover:bg-rose-500/25"
                  >
                    Exit Demo
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_44%_22%,rgba(167,139,250,0.12),transparent_38%),radial-gradient(circle_at_82%_78%,rgba(34,211,238,0.08),transparent_34%),linear-gradient(135deg,rgba(255,255,255,0.04),transparent_32%)]" />
        <div className="relative z-10 grid grid-cols-1 gap-2 min-[900px]:grid-cols-12">
          <HubGameBoard
            gridDisplayEpoch={effectiveGridDisplayEpoch}
            coldBootDefaults={effectiveColdBootDefaults}
            liveStateReady={effectiveLiveStateReady}
            betPerTile={Number.parseFloat(manualBetForm.betAmount.replace(",", ".")) || 10}
            rolloverAmount={isDemoActive ? 0 : rolloverAmount}
            tileViewData={effectiveTileViewData}
            gridSelectedTiles={effectiveSelectedTiles}
            winningTileId={effectiveWinningTileId}
            isRevealing={effectiveIsRevealing}
            isAnalyzing={isAnalyzing}
            reducedMotion={reducedMotion}
            showSelectionOnGrid={effectiveShowSelectionOnGrid}
            onTileClick={effectiveOnTileClick}
            walletAddress={walletAddress}
            walletAuthenticated={effectiveWalletAuthenticated}
            walletConnected={effectiveWalletConnected}
            embeddedWalletSyncing={isDemoActive ? false : embeddedWalletSyncing}
            walletSetupCreating={walletSetupCreating}
            walletSetupError={walletSetupError}
            onCreateEmbeddedWallet={onCreateEmbeddedWallet}
            onOpenWalletSettings={onOpenWalletSettings}
            formattedBalance={effectiveFormattedBalance}
            formattedEthBalance={formattedEthBalance}
            lowEthBalance={isDemoActive ? false : lowEthBalance}
            isDailyJackpot={isDailyJackpot}
            isWeeklyJackpot={isWeeklyJackpot}
            jackpotAmount={jackpotAmount}
            jackpotFallbackAmount={jackpotFallbackAmount}
            dailyJackpotFallbackAmount={dailyJackpotFallbackAmount}
            weeklyJackpotFallbackAmount={weeklyJackpotFallbackAmount}
            hasMyWinningBet={effectiveHasMyWinningBet}
            unclaimedWins={unclaimedWins}
            rewardScanState={rewardScanState}
            isScanning={isScanning}
            isDeepScanning={isDeepScanning}
            isClaiming={isClaiming}
            onScan={onScan}
            onClaim={onClaim}
            onClaimAll={onClaimAll}
          />

          <HubSidePanel
            chatOpen={chatOpen}
            coldBootDefaults={effectiveColdBootDefaults}
            formattedBalance={effectiveFormattedBalance}
            walletAuthenticated={effectiveWalletAuthenticated}
            walletConnected={effectiveWalletConnected}
            embeddedWalletSyncing={isDemoActive ? false : embeddedWalletSyncing}
            walletSetupCreating={walletSetupCreating}
            walletSetupError={walletSetupError}
            onCreateEmbeddedWallet={onCreateEmbeddedWallet}
            liveStateReady={effectiveLiveStateReady}
            readOnlyReason={readOnlyPresentation?.text ?? null}
            tileViewData={effectiveTileViewData}
            gridSelectedTiles={effectiveSelectedTiles}
            selectedTilesCount={effectiveSelectedTilesCount}
            feeEstimate={isDemoActive ? null : feeEstimate}
            feeEstimateUnavailable={isDemoActive ? false : feeEstimateUnavailable}
            isPending={effectiveIsPending}
            isRevealing={effectiveIsRevealing}
            isAnalyzing={isAnalyzing}
            isAutoMining={effectiveIsAutoMining}
            manualBetForm={manualBetForm}
            handleManualMineWithGuard={effectiveHandleManualMine}
            handleReinvestWithGuard={isDemoActive ? undefined : handleReinvestWithGuard}
            isReinvesting={isDemoActive ? false : isReinvesting}
            unclaimedRewardCount={isDemoActive ? 0 : unclaimedWins.length}
            onQuickPickTiles={effectiveOnQuickPickTiles}
            autoMinePhase={autoMinePhase}
            autoMineProgress={autoMineProgress}
            runningParams={runningParams}
            lowEthBalance={isDemoActive ? false : lowEthBalance}
            handleAutoMineWithGuard={handleAutoMineWithGuard}
          />
        </div>
      </section>
    </>
  );
});

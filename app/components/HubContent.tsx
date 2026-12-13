"use client";

import React from "react";
import { parseUnits } from "viem";
import { usePublicClient } from "wagmi";
import type { AutoMinePhase, ManualBetLifecycleStage } from "../hooks/useMining.types";
import type { RecentWin } from "../hooks/useRecentWins";
import type { RewardScanVerificationState } from "../lib/types";
import { formatLineaWeiAmountDisplay } from "../lib/tokenAmountMath";
import { useManualBetForm } from "../hooks/useManualBetForm";
import { useDemoHubSimulation } from "../hooks/useDemoMode";
import { useSound } from "../hooks/useSound";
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
import { PanelErrorBoundary } from "./PanelErrorBoundary";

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
  tokenBalanceWei?: bigint | null;
  currentAllowance?: bigint | null;
  manualBetStage?: ManualBetLifecycleStage | null;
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
  recentWins?: RecentWin[];
  demoSimulation?: ReturnType<typeof useDemoHubSimulation>;
  actualCurrentEpoch?: bigint | null;
  vaultProps?: import("./BatchOrderPanel").BatchAndVaultViewProps | null;
}

const MiningHourBanner = React.memo(function MiningHourBanner({
  config,
}: {
  config: MiningHourConfig | null;
}) {
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());

  React.useEffect(() => {
    if (!config?.enabled) return;
    setNowMs(Date.now());
    const tick = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      setNowMs(Date.now());
    }, 1000);
    const handleVisibility = () => {
      if (!document.hidden) setNowMs(Date.now());
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [config?.enabled]);

  const banner = React.useMemo(
    () => getMiningHourBannerPresentation(getMiningHourStatus(config, nowMs)),
    [config, nowMs],
  );

  if (!banner) return null;

  return (
    <div
      data-testid="mining-hour-banner"
      className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-1.5 text-xs ${
        banner.phase === "live"
          ? "border-emerald-400/35 bg-emerald-500/12 text-emerald-100"
          : "border-amber-400/30 bg-amber-500/12 text-amber-100"
      }`}
    >
      <span
        className={`rounded-md px-2 py-0.5 text-xs font-bold ${
          banner.phase === "live"
            ? "bg-emerald-400/20 text-emerald-200"
            : "bg-amber-400/20 text-amber-200"
        }`}
      >
        {banner.badge}
      </span>
      <span className="font-semibold text-[#f3f1ee]">{banner.title}</span>
      <span className="hidden text-slate-300 sm:inline">· {banner.bonusNote}</span>
      <span className="lore-nums rounded bg-black/35 px-2 py-0.5 font-semibold text-[#f3f1ee]">
        {banner.countdownText}
      </span>
    </div>
  );
});

export const HubContent = React.memo(function HubContent({
  autoMinePhase,
  autoMineProgress,
  readOnlyReason = null,
  chatOpen,
  formattedBalance,
  tokenBalanceWei = null,
  currentAllowance = null,
  manualBetStage = null,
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
  recentWins = [],
  demoSimulation,
  actualCurrentEpoch = null,
  vaultProps = null,
}: HubContentProps) {
  const publicClient = usePublicClient({ chainId: APP_CHAIN_ID });
  const readOnlyPresentation = getHubReadOnlyPresentation(readOnlyReason);
  const fallbackDemo = useDemoHubSimulation({ passive: Boolean(demoSimulation) });
  const demo = demoSimulation ?? fallbackDemo;
  const { play: playDemoSound } = useSound();
  const isDemoActive = demo.demoState.enabled;
  const handleToggleDemoMode = React.useCallback(() => {
    demo.setDemoEnabled(!demo.demoState.enabled);
  }, [demo]);

  const prevDemoRevealingRef = React.useRef(false);
  React.useEffect(() => {
    if (!isDemoActive) {
      prevDemoRevealingRef.current = false;
      return;
    }
    const justStarted = demo.isRevealing && !prevDemoRevealingRef.current;
    prevDemoRevealingRef.current = demo.isRevealing;
    if (!justStarted) return;
    playDemoSound("reveal");
    if (demo.hasMyWinningBet) playDemoSound("myWin");
    else playDemoSound("win");
  }, [demo.hasMyWinningBet, demo.isRevealing, isDemoActive, playDemoSound]);

  const prevDemoTimeLeftRef = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (!isDemoActive || demo.isRevealing) {
      prevDemoTimeLeftRef.current = null;
      return;
    }
    if (
      prevDemoTimeLeftRef.current !== null &&
      demo.timeLeft < prevDemoTimeLeftRef.current &&
      demo.timeLeft > 0 &&
      demo.timeLeft <= 5
    ) {
      playDemoSound("tick");
    }
    prevDemoTimeLeftRef.current = demo.timeLeft;
  }, [demo.isRevealing, demo.timeLeft, isDemoActive, playDemoSound]);

  const handlePlaceDemoBetWithSound = React.useCallback(
    async (betAmountStr: string) => {
      const placed = await demo.placeDemoBet(betAmountStr);
      if (placed) {
        playDemoSound("bet");
      }
    },
    [demo, playDemoSound],
  );

  React.useEffect(() => {
    if (isDemoActive && isAutoMining) {
      void handleAutoMineWithGuard(
        runningParams?.betStr ?? "1",
        runningParams?.blocks ?? 1,
        runningParams?.rounds ?? 1,
      );
    }
  }, [handleAutoMineWithGuard, isAutoMining, isDemoActive, runningParams]);

  const effectiveHandleAutoMine = React.useCallback(
    async (betStr: string, blocks: number, rounds: number) => {
      if (isDemoActive) return;
      await handleAutoMineWithGuard(betStr, blocks, rounds);
    },
    [handleAutoMineWithGuard, isDemoActive],
  );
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
  const effectiveBalanceWei = isDemoActive
    ? null
    : vaultProps?.vaultBalanceWei !== undefined && vaultProps?.vaultBalanceWei !== null
      ? (tokenBalanceWei ?? 0n) + vaultProps.vaultBalanceWei
      : tokenBalanceWei;
  const manualBetForm = useManualBetForm({
    formattedBalance: effectiveFormattedBalance,
    balanceWei: effectiveBalanceWei,
    walletConnected: effectiveWalletConnected,
    liveStateReady: effectiveLiveStateReady,
    readOnlyReason: readOnlyPresentation?.text ?? null,
    selectedTilesCount: effectiveSelectedTilesCount,
    isPending: effectiveIsPending,
    isRevealing: effectiveIsRevealing,
    alreadyBetInCurrentRound: isDemoActive ? false : alreadyBetInCurrentRound,
    isAutoMining: effectiveIsAutoMining,
    demoMode: isDemoActive,
  });
  const [feeEstimate, setFeeEstimate] = React.useState<string | null>(null);
  const [feeEstimateUnavailable, setFeeEstimateUnavailable] = React.useState(false);
  const [miningHourConfig, setMiningHourConfig] = React.useState<MiningHourConfig | null>(null);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    let active = true;
    let currentController: AbortController | null = null;
    let poll: number | null = null;
    const isVisible = () => typeof document === "undefined" || document.visibilityState === "visible";

    const loadMiningHour = async () => {
      if (!isVisible()) return;
      currentController?.abort();
      const controller = new AbortController();
      currentController = controller;
      try {
        const res = await fetch("/api/mining-hour", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) return;
        const payload = (await res.json()) as { config?: MiningHourConfig };
        if (active && !controller.signal.aborted && payload?.config) {
          setMiningHourConfig(payload.config);
        }
      } catch {
        // ignore abort / non-critical Mining Hour banner fetch failures
      }
    };

    const syncPolling = () => {
      if (!isVisible()) {
        currentController?.abort();
        if (poll !== null) {
          window.clearInterval(poll);
          poll = null;
        }
        return;
      }
      void loadMiningHour();
      if (poll === null) {
        poll = window.setInterval(() => {
          void loadMiningHour();
        }, 60_000);
      }
    };

    syncPolling();
    document.addEventListener("visibilitychange", syncPolling);
    return () => {
      active = false;
      currentController?.abort();
      if (poll !== null) {
        window.clearInterval(poll);
      }
      document.removeEventListener("visibilitychange", syncPolling);
    };
  }, []);
  const selectedTilesKey = effectiveSelectedTiles.join(",");
  const selectedTilesForEstimate = React.useMemo(
    () => normalizeHubFeeEstimateTiles(selectedTilesKey, GRID_SIZE),
    [selectedTilesKey],
  );

  const needsFirstApproval = React.useMemo(() => {
    if (isDemoActive || typeof currentAllowance !== "bigint" || effectiveSelectedTilesCount <= 0) return false;
    if (manualBetForm.betAmountError !== null) return false;
    try {
      const amountWei = parseUnits((manualBetForm.betAmount || "0").replace(",", ".").trim(), 18);
      const totalWei = amountWei * BigInt(effectiveSelectedTilesCount);
      const vaultBal = vaultProps?.vaultBalanceWei ?? 0n;
      const walletShortfall = totalWei > vaultBal ? totalWei - vaultBal : 0n;
      return walletShortfall > 0n && currentAllowance < walletShortfall;
    } catch {
      return false;
    }
  }, [
    currentAllowance,
    effectiveSelectedTilesCount,
    isDemoActive,
    manualBetForm.betAmount,
    manualBetForm.betAmountError,
    vaultProps?.vaultBalanceWei,
  ]);

  React.useEffect(() => {
    if (
      isDemoActive ||
      !publicClient ||
      !walletAddress ||
      !walletConnected ||
      !liveStateReady ||
      selectedTilesForEstimate.length === 0
    ) {
      setFeeEstimate(null);
      setFeeEstimateUnavailable(false);
      return;
    }
    // T-42: Mark fee estimate unavailable (not perpetually "Calculating...") when estimation is
    // skipped for 2-step approval, insufficient balance, already-bet round, or invalid amount.
    if (
      needsFirstApproval ||
      manualBetForm.manualInsufficient ||
      alreadyBetInCurrentRound ||
      Boolean(manualBetForm.betAmountError)
    ) {
      setFeeEstimate(null);
      setFeeEstimateUnavailable(true);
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
    alreadyBetInCurrentRound,
    gridDisplayEpoch,
    isDemoActive,
    liveStateReady,
    manualBetForm.betAmount,
    manualBetForm.betAmountError,
    manualBetForm.manualInsufficient,
    needsFirstApproval,
    publicClient,
    selectedTilesForEstimate,
    walletAddress,
    walletConnected,
  ]);

  const effectiveOnTileClick = isDemoActive ? demo.toggleTile : onTileClick;
  const effectiveOnQuickPickTiles = isDemoActive ? demo.quickPickTiles : onQuickPickTiles;
  const effectiveHandleManualMine = isDemoActive ? handlePlaceDemoBetWithSound : handleManualMineWithGuard;
  const effectiveShowSelectionOnGrid = isDemoActive ? !demo.isRevealing : showSelectionOnGrid;

  const unclaimedRewardAmountDisplay = React.useMemo(() => {
    if (isDemoActive || unclaimedWins.length === 0) return null;
    const sumWei = unclaimedWins.reduce((acc, w) => {
      try {
        return acc + BigInt(w.amountWei);
      } catch {
        return acc;
      }
    }, 0n);
    return sumWei > 0n ? formatLineaWeiAmountDisplay(sumWei) : null;
  }, [isDemoActive, unclaimedWins]);

  const setDemoEnabled = demo.setDemoEnabled;
  const handleExitDemo = React.useCallback(() => {
    setDemoEnabled(false);
  }, [setDemoEnabled]);
  const demoControls = React.useMemo(
    () =>
      isDemoActive
        ? {
            balance: demo.demoState.balance,
            round: demo.demoState.round,
            timeLeft: demo.timeLeft,
            isRevealing: demo.isRevealing,
            lastResult: demo.lastResult,
            notice: demo.demoNotice,
            onRevealNow: demo.triggerReveal,
            onResetBalance: demo.resetDemoBalance,
            onExitDemo: handleExitDemo,
          }
        : null,
    [
      isDemoActive,
      demo.demoState.balance,
      demo.demoState.round,
      demo.timeLeft,
      demo.isRevealing,
      demo.lastResult,
      demo.demoNotice,
      demo.triggerReveal,
      demo.resetDemoBalance,
      handleExitDemo,
    ],
  );

  return (
    <>
      <section
        aria-label="Mining game stage"
        className="gameplay-stage relative max-[899px]:mb-4 max-[899px]:pb-44 sm:max-[899px]:pb-40 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col"
      >
        {readOnlyPresentation && (
          <div
            data-testid={readOnlyPresentation.testId}
            className="relative z-10 mb-2 shrink-0 rounded-xl border border-amber-400/34 bg-amber-500/12 px-3.5 py-1.5 text-[13px] font-semibold text-amber-100"
          >
            {readOnlyPresentation.text}
          </div>
        )}
        {miningHourConfig?.enabled && (
          <div className="relative z-10 mb-1.5 flex shrink-0 flex-wrap items-center justify-between gap-2">
            <MiningHourBanner config={miningHourConfig} />
          </div>
        )}
        <div className="relative z-10 grid grid-cols-1 gap-2.5 min-[900px]:grid-cols-12 lg:min-h-0 lg:flex-1">
          <PanelErrorBoundary panelName="Mining Grid" fallbackClassName="min-[900px]:col-span-8">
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
            isDailyJackpot={isDemoActive ? false : isDailyJackpot}
            isWeeklyJackpot={isDemoActive ? false : isWeeklyJackpot}
            jackpotAmount={isDemoActive ? 0 : jackpotAmount}
            jackpotFallbackAmount={isDemoActive ? 0 : jackpotFallbackAmount}
            dailyJackpotFallbackAmount={isDemoActive ? 0 : dailyJackpotFallbackAmount}
            weeklyJackpotFallbackAmount={isDemoActive ? 0 : weeklyJackpotFallbackAmount}
            hasMyWinningBet={effectiveHasMyWinningBet}
            unclaimedWins={unclaimedWins}
            rewardScanState={rewardScanState}
            isScanning={isScanning}
            isDeepScanning={isDeepScanning}
            isClaiming={isClaiming}
            onScan={onScan}
            onClaim={onClaim}
            onClaimAll={onClaimAll}
            vaultBalanceWei={isDemoActive ? 0n : vaultProps?.vaultBalanceWei ?? 0n}
            standingClaimableWei={
              isDemoActive
                ? 0n
                : (vaultProps?.totalClaimable?.standingWin ?? 0n) +
                  (vaultProps?.totalClaimable?.standingNearMiss ?? 0n)
            }
            isVaultBusy={isDemoActive ? false : vaultProps?.isBusy ?? false}
            onClaimAndWithdrawVault={isDemoActive ? undefined : vaultProps?.onClaimAndWithdrawAll}
            recentWins={isDemoActive ? demo.recentWins : recentWins}
            demoMode={isDemoActive}
            onToggleDemo={handleToggleDemoMode}
          />
          </PanelErrorBoundary>

          <PanelErrorBoundary panelName="Betting Console" fallbackClassName="min-[900px]:col-span-4">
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
            rolloverAmount={isDemoActive ? 0 : rolloverAmount}
            feeEstimate={isDemoActive ? null : feeEstimate}
            feeEstimateUnavailable={isDemoActive ? false : feeEstimateUnavailable}
            needsApproval={isDemoActive ? false : needsFirstApproval}
            manualBetStage={isDemoActive ? null : manualBetStage}
            isPending={effectiveIsPending}
            isRevealing={effectiveIsRevealing}
            isAnalyzing={isAnalyzing}
            isAutoMining={effectiveIsAutoMining}
            walletAddress={walletAddress}
            recentWins={isDemoActive ? demo.recentWins : recentWins}
            manualBetForm={manualBetForm}
            handleManualMineWithGuard={effectiveHandleManualMine}
            handleReinvestWithGuard={isDemoActive ? undefined : handleReinvestWithGuard}
            isReinvesting={isDemoActive ? false : isReinvesting}
            unclaimedRewardCount={isDemoActive ? 0 : unclaimedWins.length}
            unclaimedRewardAmountDisplay={isDemoActive ? null : unclaimedRewardAmountDisplay}
            alreadyBetInCurrentRound={isDemoActive ? false : alreadyBetInCurrentRound}
            onQuickPickTiles={effectiveOnQuickPickTiles}
            autoMinePhase={isDemoActive ? "idle" : autoMinePhase}
            autoMineProgress={isDemoActive ? null : autoMineProgress}
            runningParams={isDemoActive ? null : runningParams}
            lowEthBalance={isDemoActive ? false : lowEthBalance}
            handleAutoMineWithGuard={effectiveHandleAutoMine}
            vaultProps={isDemoActive ? null : vaultProps}
            actualCurrentEpoch={actualCurrentEpoch}
            tokenBalanceWei={isDemoActive ? null : tokenBalanceWei}
            demoControls={demoControls}
          />
          </PanelErrorBoundary>
        </div>
      </section>
    </>
  );
});

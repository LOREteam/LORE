"use client";

import React from "react";
export { runWalletSetupAttempt } from "../lib/walletSetup";
import { formatUnits, parseUnits } from "viem";
import type { AutoMinePhase, ManualBetLifecycleStage } from "../hooks/useMining.types";
import type { RecentWin } from "../hooks/useRecentWins";
import type { DemoRoundResult } from "../hooks/useDemoMode";
import type { ManualBetFormState } from "../hooks/useManualBetForm";
import { useAutoMinerForm } from "../hooks/useAutoMinerForm";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { GRID_SIZE, MIN_BET_PER_TILE_LINEA } from "../lib/constants";
import { getHubFeeEstimateLabel } from "../lib/hubFeeEstimate";
import { normalizeDecimalInput, validateBetAmount } from "../lib/utils";
import { cn } from "../lib/cn";
import { requestWalletLogin } from "../lib/walletLoginRequest";
import {
  AutoMinerPanel,
  BatchOrderPanel,
  ManualBetPanel,
  PARCHMENT_BET_AUTO_SRC,
  PARCHMENT_BET_CHAT_SRC,
  PARCHMENT_BET_MANUAL_SRC,
  StoneConsoleBackdrop,
  deriveAutoMinerAction,
  deriveManualMiningAction,
  deriveWalletCta,
  getManualPendingStageLabel,
  pickColdestTiles,
  type AutoMinerFormState,
  type BatchAndVaultViewProps,
} from "./BetPanel";
import { UiButton } from "./ui/UiButton";
import { UI_ASSETS } from "../../config/uiAssets";
import { dispatchOpenVictoryCard } from "../lib/kaelPreferences";
import { RasterLayer } from "./ui/RasterAsset";

type BetModeTabId = "manual" | "auto" | "batch";
type ConsoleTabId = BetModeTabId | "chat";

const CONSOLE_TAB_ORDER: Record<ConsoleTabId, number> = {
  manual: 0,
  auto: 1,
  batch: 2,
  chat: 3,
};

const BET_MODE_HINTS: Record<BetModeTabId, string> = {
  manual: "1 round · Pick tiles on grid & bet from Vault or Wallet",
  auto: "Funds stay in wallet · Random tiles each round while tab stays open",
  batch: "1 on-chain tx · Up to ~77% gas saved · Runs offline with Solo Guard",
};

interface RunningParams {
  betStr: string;
  blocks: number;
  rounds: number;
}

interface TileViewRow {
  tileId: number;
  users: number;
  poolDisplay: string;
  hasMyBet: boolean;
}

export interface HubDemoControls {
  balance: number;
  round: number;
  timeLeft: number;
  isRevealing: boolean;
  lastResult: DemoRoundResult | null;
  notice?: string | null;
  onRevealNow: () => void;
  onResetBalance: () => void;
  onExitDemo: () => void;
}

interface HubSidePanelProps {
  chatOpen: boolean;
  coldBootDefaults: boolean;
  formattedBalance: string | null;
  walletAuthenticated: boolean;
  walletConnected: boolean;
  embeddedWalletSyncing: boolean;
  walletSetupCreating: boolean;
  walletSetupError: string | null;
  onCreateEmbeddedWallet: () => Promise<void>;
  liveStateReady: boolean;
  readOnlyReason?: string | null;
  tileViewData?: TileViewRow[];
  gridSelectedTiles: number[];
  selectedTilesCount: number;
  rolloverAmount?: number;
  feeEstimate: string | null;
  feeEstimateUnavailable: boolean;
  needsApproval?: boolean;
  manualBetStage?: ManualBetLifecycleStage | null;
  isPending: boolean;
  isRevealing: boolean;
  isAnalyzing: boolean;
  isAutoMining: boolean;
  manualBetForm: ManualBetFormState;
  handleManualMineWithGuard: (betAmountStr: string) => Promise<void>;
  handleReinvestWithGuard?: (betAmountStr: string) => Promise<void>;
  isReinvesting?: boolean;
  unclaimedRewardCount?: number;
  unclaimedRewardAmountDisplay?: string | null;
  alreadyBetInCurrentRound?: boolean;
  onQuickPickTiles: (tileIds: number[]) => void;
  autoMinePhase: AutoMinePhase;
  autoMineProgress: string | null;
  runningParams: RunningParams | null;
  lowEthBalance: boolean;
  handleAutoMineWithGuard: (betStr: string, blocks: number, rounds: number) => Promise<void>;
  vaultProps?: BatchAndVaultViewProps | null;
  actualCurrentEpoch?: bigint | null;
  tokenBalanceWei?: bigint | null;
  walletAddress?: string | null;
  recentWins?: RecentWin[];
  demoControls?: HubDemoControls | null;
}

export const HubSidePanel = React.memo(function HubSidePanel({
  chatOpen,
  coldBootDefaults,
  formattedBalance,
  walletAuthenticated,
  walletConnected,
  embeddedWalletSyncing,
  walletSetupCreating,
  walletSetupError,
  onCreateEmbeddedWallet,
  liveStateReady,
  readOnlyReason = null,
  tileViewData,
  gridSelectedTiles,
  selectedTilesCount,
  rolloverAmount = 0,
  feeEstimate,
  feeEstimateUnavailable,
  needsApproval = false,
  manualBetStage = null,
  isPending,
  isRevealing,
  isAnalyzing,
  isAutoMining,
  manualBetForm,
  handleManualMineWithGuard,
  handleReinvestWithGuard,
  isReinvesting = false,
  unclaimedRewardCount = 0,
  unclaimedRewardAmountDisplay = null,
  alreadyBetInCurrentRound = false,
  onQuickPickTiles,
  autoMinePhase,
  autoMineProgress,
  runningParams,
  lowEthBalance,
  handleAutoMineWithGuard,
  vaultProps = null,
  actualCurrentEpoch = null,
  tokenBalanceWei = null,
  walletAddress = null,
  recentWins = [],
  demoControls = null,
}: HubSidePanelProps) {
  const isDemoMode = Boolean(demoControls);
  const autoMinerClaimableRewardsWei = React.useMemo(() => {
    const tc = vaultProps?.totalClaimable;
    if (!tc) return null;
    return tc.activeBetWin + tc.activeBetNearMiss + tc.standingWin + tc.standingNearMiss;
  }, [vaultProps?.totalClaimable]);

  const autoMinerForm = useAutoMinerForm({
    isAutoMining,
    isPending,
    isRevealing,
    isAnalyzing,
    demoMode: isDemoMode,
    liveStateReady,
    readOnlyReason,
    formattedBalance,
    balanceWei: tokenBalanceWei,
    vaultBalanceWei: vaultProps?.vaultBalanceWei ?? null,
    claimableRewardsWei: autoMinerClaimableRewardsWei,
    walletConnected,
    runningParams,
    lowEthForGas: lowEthBalance,
  });
  const actionInFlightRef = React.useRef(false);
  const handleManualAction = React.useCallback(async (betAmount: string) => {
    if (actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    try {
      await handleManualMineWithGuard(betAmount);
    } finally {
      actionInFlightRef.current = false;
    }
  }, [handleManualMineWithGuard]);
  const handleReinvestAction = React.useCallback(async (betAmount: string) => {
    if (!handleReinvestWithGuard || actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    try {
      await handleReinvestWithGuard(betAmount);
    } finally {
      actionInFlightRef.current = false;
    }
  }, [handleReinvestWithGuard]);
  const handleAutoAction = React.useCallback(async (betSize: string, targets: number, cycles: number) => {
    if (isAutoMining) {
      await handleAutoMineWithGuard(betSize, targets, cycles);
      return;
    }
    if (isDemoMode || actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    try {
      await handleAutoMineWithGuard(betSize, targets, cycles);
    } finally {
      actionInFlightRef.current = false;
    }
  }, [handleAutoMineWithGuard, isAutoMining, isDemoMode]);
  const [activeMode, setActiveMode] = React.useState<"manual" | "auto" | "batch">("manual");
  const [isDesktopRail, setIsDesktopRail] = React.useState(false);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const syncDesktopRail = () => {
      setIsDesktopRail(window.innerWidth >= 900);
    };
    syncDesktopRail();
    window.addEventListener("resize", syncDesktopRail);
    return () => window.removeEventListener("resize", syncDesktopRail);
  }, []);

  const requestChatOpenChange = React.useCallback((nextOpen: boolean) => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent("lore:set-chat-open", { detail: nextOpen }));
  }, []);

  const wasAutoActiveRef = React.useRef(false);
  React.useEffect(() => {
    const autoActiveNow = isAutoMining || autoMinePhase === "retry-wait" || autoMinePhase === "session-expired";
    if (autoActiveNow && !wasAutoActiveRef.current) {
      setActiveMode("auto");
      if (chatOpen) {
        requestChatOpenChange(false);
      }
    }
    wasAutoActiveRef.current = autoActiveNow;
  }, [autoMinePhase, chatOpen, isAutoMining, requestChatOpenChange]);

  const canRenderEmbeddedChatSlot = isDesktopRail;
  const isEmbeddedChatActive = chatOpen && canRenderEmbeddedChatSlot;
  const selectedConsoleTab: ConsoleTabId = isEmbeddedChatActive ? "chat" : activeMode;
  const { reducedMotion } = useReducedMotion();
  const consoleShellRef = React.useRef<HTMLDivElement | null>(null);
  const consoleSheenBarRef = React.useRef<HTMLDivElement | null>(null);
  const consoleEdgeFlashRef = React.useRef<HTMLDivElement | null>(null);
  const manualPanelRef = React.useRef<HTMLDivElement | null>(null);
  const autoPanelRef = React.useRef<HTMLDivElement | null>(null);
  const batchPanelRef = React.useRef<HTMLDivElement | null>(null);
  const chatSlotRef = React.useRef<HTMLDivElement | null>(null);
  const betModeTabRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const prevTabRef = React.useRef<ConsoleTabId>(selectedConsoleTab);
  const activeAnimationsRef = React.useRef<Animation[]>([]);
  const latestChatStateRef = React.useRef({ chatOpen, isDesktopRail });
  latestChatStateRef.current = { chatOpen, isDesktopRail };

  const hasOngoingBatch = Boolean(vaultProps?.standingOrder);
  const [visitedBatchMode, setVisitedBatchMode] = React.useState<boolean>(() => hasOngoingBatch);
  React.useEffect(() => {
    if (activeMode === "batch" || hasOngoingBatch) {
      setVisitedBatchMode(true);
    }
  }, [activeMode, hasOngoingBatch]);
  const shouldMountBatchPanel = activeMode === "batch" || hasOngoingBatch || visitedBatchMode;

  React.useLayoutEffect(() => {
    const prevTab = prevTabRef.current;
    if (prevTab === selectedConsoleTab) return;
    prevTabRef.current = selectedConsoleTab;

    for (const anim of activeAnimationsRef.current) {
      anim.cancel();
    }
    activeAnimationsRef.current = [];

    const prefersOsReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion || prefersOsReducedMotion) {
      return;
    }

    const panelEl =
      selectedConsoleTab === "manual"
        ? manualPanelRef.current
        : selectedConsoleTab === "auto"
          ? autoPanelRef.current
          : selectedConsoleTab === "batch"
            ? batchPanelRef.current
            : chatSlotRef.current;

    const dir = CONSOLE_TAB_ORDER[selectedConsoleTab] > CONSOLE_TAB_ORDER[prevTab] ? 1 : -1;
    const nextIsChat = selectedConsoleTab === "chat";
    const startedAnimations: Animation[] = [];
    let chatPortalRaf = 0;

    const animatePanelIn = (target: HTMLElement) => {
      if (typeof target.animate !== "function") return;
      startedAnimations.push(
        target.animate(
          [
            {
              opacity: 0,
              transform: `translate3d(${dir * 26}px, ${nextIsChat ? 10 : -8}px, 0) scale(0.968)`,
            },
            {
              opacity: 1,
              transform: "translate3d(0, 0, 0) scale(1)",
            },
          ],
          { duration: 280, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        ),
      );
    };

    if (panelEl) {
      animatePanelIn(panelEl);
    }
    if (nextIsChat && typeof window !== "undefined") {
      chatPortalRaf = window.requestAnimationFrame(() => {
        const portaledChat = chatSlotRef.current?.querySelector<HTMLElement>("#lore-chat-panel");
        if (portaledChat) {
          animatePanelIn(portaledChat);
        }
      });
    }

    const shellEl = consoleShellRef.current;
    if (shellEl && typeof shellEl.animate === "function") {
      startedAnimations.push(
        shellEl.animate(
          [
            { transform: `translate3d(${dir * 6}px, ${nextIsChat ? 5 : -4}px, 0) scale(0.988)` },
            { transform: "translate3d(0, 0, 0) scale(1)" },
          ],
          { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        ),
      );
    }

    const sheenBarEl = consoleSheenBarRef.current;
    if (sheenBarEl && typeof sheenBarEl.animate === "function") {
      startedAnimations.push(
        sheenBarEl.animate(
          [
            {
              opacity: 0,
              transform:
                dir > 0
                  ? "translate3d(-115%, 0, 0) skewX(-14deg)"
                  : "translate3d(215%, 0, 0) skewX(-14deg)",
            },
            { opacity: 1, offset: 0.38 },
            {
              opacity: 0,
              transform:
                dir > 0
                  ? "translate3d(215%, 0, 0) skewX(-14deg)"
                  : "translate3d(-115%, 0, 0) skewX(-14deg)",
            },
          ],
          { duration: 310, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        ),
      );
    }

    const edgeFlashEl = consoleEdgeFlashRef.current;
    if (edgeFlashEl && typeof edgeFlashEl.animate === "function") {
      startedAnimations.push(
        edgeFlashEl.animate(
          [
            { opacity: 0, transform: "scaleX(0.35)" },
            { opacity: 1, transform: "scaleX(1)", offset: 0.32 },
            { opacity: 0, transform: "scaleX(1.04)" },
          ],
          { duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        ),
      );
    }

    activeAnimationsRef.current = startedAnimations;

    return () => {
      if (chatPortalRaf) window.cancelAnimationFrame(chatPortalRaf);
      for (const anim of startedAnimations) {
        anim.cancel();
      }
    };
  }, [reducedMotion, selectedConsoleTab]);

  // Keep ChatWidget portal target synchronized cleanly when crossing 900px or mounting/unmounting
  React.useEffect(() => {
    if (typeof window === "undefined" || !chatOpen) return;
    window.dispatchEvent(new Event("lore:sync-chat-portal"));
  }, [chatOpen, isDesktopRail, canRenderEmbeddedChatSlot, isEmbeddedChatActive]);

  React.useEffect(() => {
    return () => {
      if (latestChatStateRef.current.chatOpen && typeof window !== "undefined") {
        window.requestAnimationFrame(() => {
          window.dispatchEvent(new Event("lore:sync-chat-portal"));
        });
      }
    };
  }, []);

  const handleBetModeChange = React.useCallback(
    (nextMode: BetModeTabId) => {
      setActiveMode(nextMode);
      if (chatOpen) {
        requestChatOpenChange(false);
      }
    },
    [chatOpen, requestChatOpenChange],
  );

  const handleToggleConsoleChat = React.useCallback(() => {
    requestChatOpenChange(!chatOpen);
  }, [chatOpen, requestChatOpenChange]);

  const handleQuickPickColdest = React.useCallback(() => {
    if (!onQuickPickTiles) return;
    onQuickPickTiles(pickColdestTiles(tileViewData ?? [], 5));
  }, [onQuickPickTiles, tileViewData]);

  const handleClearSelectedTiles = React.useCallback(() => {
    onQuickPickTiles?.([]);
  }, [onQuickPickTiles]);

  const betPanelRef = React.useRef<HTMLDivElement | null>(null);
  const [betPanelInView, setBetPanelInView] = React.useState(false);
  React.useEffect(() => {
    if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
    const target = betPanelRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setBetPanelInView(window.innerWidth < 900 && entry.isIntersecting && entry.intersectionRatio >= 0.08);
      },
      { threshold: [0, 0.08, 0.25, 0.5] },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  const [demoBalanceDelta, setDemoBalanceDelta] = React.useState<{
    key: number;
    direction: "up" | "down";
    label: string;
  } | null>(null);
  const prevDemoBalanceRef = React.useRef<number | null>(null);
  const demoDeltaSeqRef = React.useRef(0);

  React.useEffect(() => {
    if (!demoControls) {
      prevDemoBalanceRef.current = null;
      setDemoBalanceDelta(null);
      return;
    }
    const prev = prevDemoBalanceRef.current;
    prevDemoBalanceRef.current = demoControls.balance;
    if (prev === null) return;
    const diff = demoControls.balance - prev;
    if (Math.abs(diff) < 0.0001) return;
    demoDeltaSeqRef.current += 1;
    setDemoBalanceDelta({
      key: demoDeltaSeqRef.current,
      direction: diff > 0 ? "up" : "down",
      label: `${diff > 0 ? "+" : "-"}${Math.abs(diff).toFixed(2)}`,
    });
    const timer = window.setTimeout(() => setDemoBalanceDelta(null), 1450);
    return () => window.clearTimeout(timer);
  }, [demoControls]);

  const handleWalletSetup = React.useCallback(() => {
    if (actionInFlightRef.current || walletSetupCreating) return;
    void onCreateEmbeddedWallet();
  }, [onCreateEmbeddedWallet, walletSetupCreating]);

  void rolloverAmount;

  const consoleBackdropSrc =
    selectedConsoleTab === "auto" || selectedConsoleTab === "batch"
      ? PARCHMENT_BET_AUTO_SRC
      : selectedConsoleTab === "chat"
        ? PARCHMENT_BET_CHAT_SRC
        : PARCHMENT_BET_MANUAL_SRC;

  return (
    <>
      <div
        ref={betPanelRef}
        id="bet-panel"
        className={cn(
          "gameplay-action-rail min-[900px]:col-span-4 min-w-0 flex flex-col gap-1.5",
          isEmbeddedChatActive
            ? "min-[900px]:self-stretch lg:h-full lg:min-h-0 lg:max-h-full lg:pb-[3.1rem]"
            : cn(
                "min-[900px]:self-start min-[900px]:max-h-[calc(100dvh-11.25rem)] min-[900px]:overflow-y-auto no-scrollbar min-[900px]:pb-1",
                demoControls ? "lg:pb-16" : "lg:pb-14",
              ),
        )}
      >
        {/* Carved Neutral Dark-Grey Stone Console Tablet — 3-slice unstretched corners per mode */}
        <div
          className={cn(
            "relative flex w-full min-w-0 max-w-full flex-col",
            isEmbeddedChatActive && "min-[900px]:min-h-0 min-[900px]:flex-1",
          )}
        >
          <div className="relative z-20 -mb-[3px] shrink-0 px-0.5 min-[1540px]:px-[1.5%]">
            <div className="grid w-full grid-cols-3 min-[900px]:grid-cols-[1.16fr_1.32fr_0.86fr_0.86fr] items-end gap-[3px]">
              <div role="tablist" aria-label="Betting mode" className="contents">
                {(
                  [
                    {
                      id: "manual" as const,
                      label: "Manual Bet",
                      dot: false,
                      pulseDot: false,
                    },
                    {
                      id: "auto" as const,
                      label: "Auto-Miner",
                      dot: isAutoMining || autoMinePhase === "retry-wait" || autoMinePhase === "session-expired",
                      pulseDot: isAutoMining && !reducedMotion,
                    },
                    {
                      id: "batch" as const,
                      label: "Batch",
                      dot: hasOngoingBatch,
                      pulseDot: hasOngoingBatch && !vaultProps?.isSoloStandingPaused && !reducedMotion,
                    },
                  ] as const
                ).map((tab, index, arr) => {
                  // Only highlight the bet-mode tab when Chat is NOT active (fixes blue highlight bleed on Batch!)
                  const isTabActive = !isEmbeddedChatActive && activeMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        betModeTabRefs.current[index] = el;
                      }}
                      id={`bet-mode-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={isTabActive}
                      aria-controls={`bet-mode-panel-${tab.id}`}
                      tabIndex={isTabActive || (isEmbeddedChatActive && activeMode === tab.id) ? 0 : -1}
                      onClick={() => handleBetModeChange(tab.id)}
                      onKeyDown={(e) => {
                        let nextIdx: number | null = null;
                        if (e.key === "ArrowRight") nextIdx = (index + 1) % arr.length;
                        else if (e.key === "ArrowLeft") nextIdx = (index - 1 + arr.length) % arr.length;
                        else if (e.key === "Home") nextIdx = 0;
                        else if (e.key === "End") nextIdx = arr.length - 1;
                        if (nextIdx === null) return;
                        e.preventDefault();
                        const nextTab = arr[nextIdx];
                        if (!nextTab) return;
                        betModeTabRefs.current[nextIdx]?.focus();
                        handleBetModeChange(nextTab.id);
                      }}
                      className={cn(
                        "lore-display group relative inline-flex w-full min-w-0 items-center justify-center gap-1 overflow-visible border-0 bg-transparent px-1 min-[1540px]:px-2 text-[9.5px] xl:text-[10px] min-[1540px]:text-[11px] font-bold uppercase tracking-[0.015em] min-[1540px]:tracking-[0.025em] whitespace-nowrap select-none touch-manipulation transition-[transform,filter,color] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85 rounded-t-[10px] max-[899px]:min-h-11",
                        isTabActive
                          ? "z-10 h-[35px] text-[#fff6df]"
                          : "z-0 h-[31px] text-[#b8aa96] hover:text-[#f5ebda] hover:brightness-110",
                      )}
                    >
                      <RasterLayer
                        src={isTabActive ? UI_ASSETS.betPanel.tabStoneActiveGold : UI_ASSETS.betPanel.tabStoneIdle}
                        fit="fill"
                      />
                      {tab.dot && (
                        <span
                          aria-hidden="true"
                          className={cn(
                            "relative z-10 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300",
                            tab.pulseDot && "animate-synced-pulse",
                          )}
                        />
                      )}
                      <span className="relative z-10 truncate [text-shadow:0_1px_2px_rgba(0,0,0,0.92)]">
                        {tab.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              <button
                id="bet-mode-chat-toggle"
                type="button"
                aria-pressed={chatOpen}
                aria-label={chatOpen ? "Close Miner Chat" : "Open Miner Chat"}
                onClick={handleToggleConsoleChat}
                className={cn(
                  "lore-display group relative hidden min-[900px]:inline-flex w-full min-w-0 items-center justify-center gap-1 overflow-visible border-0 bg-transparent px-1.5 min-[1540px]:px-2 text-[10px] min-[1540px]:text-[11px] font-bold uppercase tracking-[0.025em] whitespace-nowrap select-none touch-manipulation transition-[transform,filter,color] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/85 rounded-t-[10px]",
                  chatOpen
                    ? "z-10 h-[35px] text-cyan-50"
                    : "z-0 h-[31px] text-[#b8aa96] hover:text-cyan-100 hover:brightness-110",
                )}
              >
                <RasterLayer
                  src={chatOpen ? UI_ASSETS.betPanel.tabStoneActiveCyan : UI_ASSETS.betPanel.tabStoneIdle}
                  fit="fill"
                />
                <span className="relative z-10 truncate [text-shadow:0_1px_2px_rgba(0,0,0,0.92)]">Chat</span>
                {chatOpen && (
                  <span
                    aria-hidden="true"
                    className="relative z-10 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-300 shadow-[0_0_6px_rgba(103,232,249,0.95)]"
                  />
                )}
              </button>
            </div>
          </div>

          <div
            ref={consoleShellRef}
            className={cn(
              "ui-stone-console relative z-10 flex w-full min-w-0 max-w-full box-border flex-col overflow-visible border-0 bg-transparent px-[9.5%] pt-[7.5%] pb-[8%]",
              isEmbeddedChatActive
                ? cn(
                    "min-[900px]:min-h-0 min-[900px]:flex-1 min-[900px]:px-[6.5%] min-[900px]:pt-[4.25%] min-[900px]:pb-[4.75%]",
                    demoControls ? "min-[900px]:min-h-[20rem]" : "min-[900px]:min-h-[26rem]",
                  )
                : "min-[900px]:px-[9%] min-[900px]:pt-[5.8%] min-[900px]:pb-[6.2%] min-[900px]:min-h-[20rem]",
            )}
          >
            <StoneConsoleBackdrop
              mode={selectedConsoleTab}
              src={consoleBackdropSrc}
              fallbackSrc={UI_ASSETS.betPanel.parchmentBet}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-[5.5%] z-20 overflow-hidden rounded-2xl"
            >
              <div
                ref={consoleEdgeFlashRef}
                className={cn(
                  "absolute inset-x-4 top-0 h-[2px] opacity-0 bg-gradient-to-r from-transparent to-transparent",
                  selectedConsoleTab === "chat"
                    ? "via-cyan-300/85 shadow-[0_0_12px_rgba(56,232,255,0.7)]"
                    : "via-amber-300/85 shadow-[0_0_12px_rgba(251,191,36,0.7)]",
                )}
              />
              <div
                ref={consoleSheenBarRef}
                className={cn(
                  "absolute inset-y-0 left-0 w-1/2 opacity-0 bg-gradient-to-r from-transparent to-transparent",
                  selectedConsoleTab === "chat"
                    ? "via-cyan-300/35"
                    : selectedConsoleTab === "auto"
                      ? "via-amber-300/32"
                      : "via-amber-200/30",
                )}
              />
            </div>

            <div className="relative z-10 flex w-full min-w-0 max-w-full min-h-0 box-border flex-1 flex-col">
              {!isEmbeddedChatActive && (
                <div
                  data-testid="bet-mode-hint"
                  className="mb-1.5 rounded-lg border border-[#454a54]/45 bg-[#15181e]/88 px-2.5 py-1 text-[11px] font-medium leading-snug text-[#d7c8b2]"
                >
                  {BET_MODE_HINTS[activeMode]}
                </div>
              )}

              {((isAutoMining && selectedConsoleTab !== "auto") || (hasOngoingBatch && selectedConsoleTab !== "batch")) && (
                <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                  {isAutoMining && selectedConsoleTab !== "auto" && (
                    <button
                      type="button"
                      onClick={() => handleBetModeChange("auto")}
                      className="inline-flex max-[899px]:min-h-11 min-[900px]:min-h-8 flex-1 items-center justify-between gap-2 rounded-lg border border-cyan-400/45 bg-cyan-500/12 px-2.5 py-1 text-[11px] font-bold text-cyan-100 transition-colors hover:bg-cyan-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 touch-manipulation"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <span className="relative flex h-2 w-2 shrink-0">
                          {!reducedMotion && (
                            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan-400 opacity-75" />
                          )}
                          <span className="relative inline-flex h-2 w-2 rounded-full bg-cyan-300" />
                        </span>
                        <span className="truncate">Auto Bot LIVE</span>
                      </span>
                      <span className="lore-nums shrink-0 text-[11px] font-semibold text-cyan-200">
                        {autoMineProgress ?? "Running"}
                      </span>
                    </button>
                  )}
                  {hasOngoingBatch && selectedConsoleTab !== "batch" && (
                    <button
                      type="button"
                      onClick={() => handleBetModeChange("batch")}
                      className={cn(
                        "inline-flex max-[899px]:min-h-11 min-[900px]:min-h-8 flex-1 items-center justify-between gap-2 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 touch-manipulation",
                        vaultProps?.isSoloStandingPaused
                          ? "border-amber-400/45 bg-amber-500/12 text-amber-100 hover:bg-amber-500/20 focus-visible:ring-amber-300"
                          : "border-emerald-400/45 bg-emerald-500/12 text-emerald-100 hover:bg-emerald-500/20 focus-visible:ring-emerald-300",
                      )}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <span className="relative flex h-2 w-2 shrink-0">
                          {!vaultProps?.isSoloStandingPaused && !reducedMotion && (
                            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                          )}
                          <span
                            className={cn(
                              "relative inline-flex h-2 w-2 rounded-full",
                              vaultProps?.isSoloStandingPaused ? "bg-amber-400" : "bg-emerald-300",
                            )}
                          />
                        </span>
                        <span className="truncate">
                          {vaultProps?.isSoloStandingPaused ? "Batch PAUSED · Solo Guard" : "Batch LIVE"}
                        </span>
                      </span>
                      <span className="lore-nums shrink-0 text-[11px] font-semibold">
                        #{vaultProps?.standingOrder?.startEpoch.toString()}→#{vaultProps?.standingOrder?.endEpoch.toString()}
                      </span>
                    </button>
                  )}
                </div>
              )}

              <div
                ref={manualPanelRef}
                id="bet-mode-panel-manual"
                role="tabpanel"
                aria-labelledby="bet-mode-tab-manual"
                hidden={isEmbeddedChatActive || activeMode !== "manual"}
                className={!isEmbeddedChatActive && activeMode === "manual" ? "flex min-w-0 w-full flex-1 flex-col" : "hidden"}
              >
                <ManualBetPanel
                  coldBootDefaults={coldBootDefaults}
                  demoMode={isDemoMode}
                  formattedBalance={formattedBalance}
                  walletAuthenticated={walletAuthenticated}
                  walletConnected={walletConnected}
                  embeddedWalletSyncing={embeddedWalletSyncing}
                  walletSetupCreating={walletSetupCreating}
                  liveStateReady={liveStateReady}
                  readOnlyReason={readOnlyReason}
                  tileViewData={tileViewData}
                  selectedTilesCount={selectedTilesCount}
                  feeEstimate={feeEstimate}
                  feeEstimateUnavailable={feeEstimateUnavailable}
                  needsApproval={needsApproval}
                  lowEthForGas={lowEthBalance}
                  manualBetStage={manualBetStage}
                  isPending={isPending}
                  isRevealing={isRevealing}
                  isAutoMining={isAutoMining}
                  mobileActionDocked={!betPanelInView && !chatOpen && activeMode === "manual"}
                  hideHeaderTitle
                  manualBetForm={manualBetForm}
                  onMine={handleManualAction}
                  onReinvest={handleReinvestWithGuard ? handleReinvestAction : undefined}
                  isReinvesting={isReinvesting}
                  unclaimedRewardCount={unclaimedRewardCount}
                  unclaimedRewardAmountDisplay={unclaimedRewardAmountDisplay}
                  onQuickPickTiles={onQuickPickTiles}
                  onWalletSetup={handleWalletSetup}
                  vaultProps={vaultProps}
                  walletBalanceWei={tokenBalanceWei}
                />
              </div>

              <div
                ref={autoPanelRef}
                id="bet-mode-panel-auto"
                role="tabpanel"
                aria-labelledby="bet-mode-tab-auto"
                hidden={isEmbeddedChatActive || activeMode !== "auto"}
                className={!isEmbeddedChatActive && activeMode === "auto" ? "flex min-w-0 w-full flex-1 flex-col" : "hidden"}
              >
                <AutoMinerPanel
                  form={autoMinerForm}
                  coldBootDefaults={coldBootDefaults}
                  demoMode={isDemoMode}
                  isAutoMining={isAutoMining}
                  isPending={isPending}
                  isRevealing={isRevealing}
                  liveStateReady={liveStateReady}
                  readOnlyReason={readOnlyReason}
                  autoMinePhase={autoMinePhase}
                  autoMineProgress={autoMineProgress}
                  walletAuthenticated={walletAuthenticated}
                  walletConnected={walletConnected}
                  embeddedWalletSyncing={embeddedWalletSyncing}
                  walletSetupCreating={walletSetupCreating}
                  lowEthForGas={lowEthBalance}
                  mobileActionDocked={!betPanelInView && !chatOpen && activeMode === "auto"}
                  hideHeaderTitle
                  recentWins={recentWins}
                  walletAddress={walletAddress}
                  tileViewData={tileViewData}
                  vaultProps={vaultProps}
                  walletBalanceWei={tokenBalanceWei}
                  onToggle={handleAutoAction}
                  onWalletSetup={handleWalletSetup}
                  onSwitchToManual={isDemoMode ? () => handleBetModeChange("manual") : undefined}
                />
              </div>

              <div
                ref={batchPanelRef}
                id="bet-mode-panel-batch"
                role="tabpanel"
                aria-labelledby="bet-mode-tab-batch"
                hidden={isEmbeddedChatActive || activeMode !== "batch"}
                className={!isEmbeddedChatActive && activeMode === "batch" ? "flex min-w-0 w-full flex-1 flex-col" : "hidden"}
              >
                {shouldMountBatchPanel && (
                  <BatchOrderPanel
                    selectedTiles={gridSelectedTiles}
                    formattedBalance={formattedBalance}
                    demoMode={isDemoMode}
                    onQuickPickTiles={onQuickPickTiles}
                    walletAuthenticated={walletAuthenticated}
                    walletConnected={walletConnected}
                    embeddedWalletSyncing={embeddedWalletSyncing}
                    walletSetupCreating={walletSetupCreating}
                    onWalletSetup={handleWalletSetup}
                    liveStateReady={liveStateReady}
                    isPending={isPending}
                    isAutoMining={isAutoMining}
                    lowEthForGas={lowEthBalance}
                    readOnlyReason={readOnlyReason}
                    alreadyBetInCurrentRound={alreadyBetInCurrentRound}
                    actualCurrentEpoch={actualCurrentEpoch}
                    vaultProps={vaultProps}
                    walletBalanceWei={tokenBalanceWei}
                    dockedOnMobile={!betPanelInView && !chatOpen && activeMode === "batch"}
                    onSwitchToManual={isDemoMode ? () => handleBetModeChange("manual") : undefined}
                  />
                )}
              </div>

              <div
                id="bet-mode-panel-chat"
                role="region"
                aria-label="Miner Chat panel"
                hidden={!isEmbeddedChatActive}
                className={isEmbeddedChatActive ? "flex min-w-0 w-full max-w-full min-h-0 flex-1 flex-col" : "hidden"}
              >
                {canRenderEmbeddedChatSlot && (
                  <div
                    ref={chatSlotRef}
                    id="chat-panel-slot"
                    className={
                      isEmbeddedChatActive
                        ? cn(
                            "flex min-w-0 w-full max-w-full min-h-0 flex-1 flex-col overflow-hidden min-[900px]:max-lg:h-[calc(100dvh-15.5rem)] lg:h-[calc(100dvh-12.25rem)] lg:max-h-full empty:items-center empty:justify-center empty:rounded-xl empty:border empty:border-[#454a54]/45 empty:bg-[#16181c]/90 empty:text-xs empty:font-semibold empty:text-[#cbbda9] empty:before:content-['Loading_Miner_Chat...'] empty:before:animate-pulse",
                            demoControls ? "min-[900px]:min-h-[17.5rem]" : "min-[900px]:min-h-[24rem]",
                          )
                        : "hidden"
                    }
                  />
                )}
              </div>
            </div>
          </div>
        </div>

      {demoControls && (
          <div
            data-testid="demo-mode-banner"
            className="hud-glass relative flex shrink-0 flex-col gap-1.5 overflow-hidden rounded-xl border-0 bg-transparent px-4 py-2.5 sm:px-5 sm:py-3"
          >
            <RasterLayer src={UI_ASSETS.header.panelStone} fit="fill" />
            <div className="relative z-10 flex flex-wrap items-center justify-between gap-1.5 px-0.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="lore-display shrink-0 rounded-md border border-amber-400/45 bg-gradient-to-b from-[#392a1a] to-[#231910] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.05em] text-amber-200 shadow-[inset_0_1px_0_rgba(255,232,175,0.22)]">
                  Demo
                </span>
                <span className="lore-nums lore-stone-text truncate text-xs font-semibold">
                  R#{demoControls.round} · {demoControls.isRevealing ? "Revealing..." : `${demoControls.timeLeft} blk`}
                </span>
              </div>
              <div className="flex min-w-0 items-center">
                <span
                  key={demoBalanceDelta ? `demo-bal-${demoBalanceDelta.key}` : "demo-bal-steady"}
                  className={cn(
                    "lore-nums lore-stone-text truncate text-[13px] font-bold tabular-nums",
                    demoBalanceDelta
                      ? demoBalanceDelta.direction === "down"
                        ? "animate-balance-flash-down"
                        : "animate-balance-flash-up"
                      : "",
                  )}
                  title={`${demoControls.balance.toFixed(2)} LINEA`}
                >
                  {demoControls.balance.toFixed(2)}{" "}
                  <span className="text-[10.5px] font-semibold text-amber-200/90">LINEA</span>
                </span>
                {demoBalanceDelta && (
                  <span
                    aria-hidden="true"
                    className={`ml-1.5 inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10.5px] font-bold ${
                      demoBalanceDelta.direction === "down"
                        ? "border border-red-400/40 bg-[#2a1216] text-red-200"
                        : "border border-emerald-400/40 bg-[#0f241f] text-emerald-200"
                    }`}
                  >
                    {demoBalanceDelta.label}
                  </span>
                )}
              </div>
            </div>

            {demoControls.lastResult && (
              <div className="relative z-10 flex items-center justify-center">
                {demoControls.lastResult.won ? (
                  <button
                    type="button"
                    data-testid="demo-win-card-badge"
                    onClick={() =>
                      dispatchOpenVictoryCard({
                        kind: "regular",
                        amountText: demoControls.lastResult!.payout.toFixed(2),
                        epoch: String(demoControls.lastResult!.round),
                        tileId: demoControls.lastResult!.winningTileId + 1,
                      })
                    }
                    className="lore-nums w-full cursor-pointer truncate rounded-lg border border-emerald-400/55 bg-emerald-950/75 px-2.5 py-1 text-center text-[11px] font-bold text-emerald-200 transition-colors hover:bg-emerald-900/80"
                    title="Open 3D Victory Card"
                  >
                    R#{demoControls.lastResult.round} (#{demoControls.lastResult.winningTileId + 1}): +{demoControls.lastResult.payout.toFixed(2)} LINEA · 3D Card
                  </button>
                ) : (
                  <span className="lore-nums w-full truncate rounded-lg border border-[#454a54]/50 bg-[#14171d]/88 px-2.5 py-1 text-center text-[11px] font-semibold text-[#cbbda9]">
                    R#{demoControls.lastResult.round} (#{demoControls.lastResult.winningTileId + 1}):{" "}
                    {demoControls.lastResult.totalStaked > 0 ? "Missed" : "No bet"}
                  </span>
                )}
              </div>
            )}

            {demoControls.notice && (
              <p
                role="status"
                aria-live="polite"
                className="relative z-10 rounded-lg border border-amber-400/35 bg-amber-950/55 px-2.5 py-1 text-[11px] font-medium leading-snug text-amber-100"
              >
                {demoControls.notice}
              </p>
            )}

            <div className="relative z-10 grid grid-cols-3 gap-1.5">
              <button
                type="button"
                data-testid="demo-reveal-now"
                onClick={demoControls.onRevealNow}
                disabled={demoControls.isRevealing}
                className="lore-pressable lore-display relative inline-flex min-h-11 min-[900px]:min-h-7 items-center justify-center overflow-hidden rounded-lg border border-cyan-300/40 bg-transparent px-2 py-1 text-[10.5px] font-bold uppercase tracking-[0.04em] text-[#f5fbfd] shadow-[inset_0_1px_0_rgba(207,250,254,0.28),0_3px_6px_rgba(0,0,0,0.62)] transition-[filter,transform] hover:brightness-115 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RasterLayer src={UI_ASSETS.betPanel.btnStonePrimary} fallbackSrc={UI_ASSETS.betPanel.btnStone} fit="fill" />
                <span className="lore-stone-text relative z-10">Reveal</span>
              </button>
              <button
                type="button"
                data-testid="demo-reset-balance"
                onClick={demoControls.onResetBalance}
                className="lore-pressable lore-display relative inline-flex min-h-11 min-[900px]:min-h-7 items-center justify-center overflow-hidden rounded-lg border border-amber-300/45 bg-transparent px-2 py-1 text-[10.5px] font-bold uppercase tracking-[0.04em] text-[#fff8e8] shadow-[inset_0_1px_0_rgba(254,240,138,0.3),0_3px_6px_rgba(0,0,0,0.62)] transition-[filter,transform] hover:brightness-115 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              >
                <RasterLayer src={UI_ASSETS.betPanel.btnStoneGold} fallbackSrc={UI_ASSETS.betPanel.btnStone} fit="fill" />
                <span className="lore-stone-text relative z-10">Reset</span>
              </button>
              <button
                type="button"
                data-testid="demo-exit"
                onClick={demoControls.onExitDemo}
                className="lore-pressable lore-display relative inline-flex min-h-11 min-[900px]:min-h-7 items-center justify-center overflow-hidden rounded-lg border border-red-300/45 bg-transparent px-2 py-1 text-[10.5px] font-bold uppercase tracking-[0.04em] text-red-50 shadow-[inset_0_1px_0_rgba(255,210,210,0.25),0_3px_6px_rgba(0,0,0,0.62)] transition-[filter,transform] hover:brightness-115 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
              >
                <RasterLayer src={UI_ASSETS.betPanel.btnStoneRed} fallbackSrc={UI_ASSETS.betPanel.btnStone} fit="fill" />
                <span className="lore-stone-text relative z-10">Exit</span>
              </button>
            </div>
          </div>
        )}

        {walletSetupError && (
          <p role="alert" className="hidden min-[900px]:block px-1 text-center text-xs font-semibold text-red-300">
            {walletSetupError}
          </p>
        )}

        <div className="h-4 min-[900px]:hidden" aria-hidden="true" />
      </div>

      <MobileMiningActionBar
        activeMode={activeMode}
        onActiveModeChange={setActiveMode}
        betPanelInView={betPanelInView}
        hasOngoingBatch={hasOngoingBatch}
        isSoloStandingPaused={Boolean(vaultProps?.isSoloStandingPaused)}
        autoMinePhase={autoMinePhase}
        autoMinerForm={autoMinerForm}
        chatOpen={chatOpen}
        coldBootDefaults={coldBootDefaults}
        demoMode={isDemoMode}
        feeEstimate={feeEstimate}
        feeEstimateUnavailable={feeEstimateUnavailable}
        needsApproval={needsApproval}
        manualBetStage={manualBetStage}
        gridSelectedTiles={gridSelectedTiles}
        isAutoMining={isAutoMining}
        isPending={isPending}
        isRevealing={isRevealing}
        liveStateReady={liveStateReady}
        lowEthBalance={lowEthBalance}
        manualBetForm={manualBetForm}
        onAutoAction={handleAutoAction}
        onManualAction={handleManualAction}
        onReinvestAction={handleReinvestWithGuard ? handleReinvestAction : undefined}
        isReinvesting={isReinvesting}
        unclaimedRewardCount={unclaimedRewardCount}
        unclaimedRewardAmountDisplay={unclaimedRewardAmountDisplay}
        alreadyBetInCurrentRound={alreadyBetInCurrentRound}
        onClearTiles={handleClearSelectedTiles}
        onQuickPickColdest={handleQuickPickColdest}
        readOnlyReason={readOnlyReason}
        selectedTilesCount={selectedTilesCount}
        walletAuthenticated={walletAuthenticated}
        walletConnected={walletConnected}
        embeddedWalletSyncing={embeddedWalletSyncing}
        walletSetupCreating={walletSetupCreating}
        walletSetupError={walletSetupError}
        onWalletSetup={handleWalletSetup}
      />
    </>
  );
});

export function formatExactMobileBetTotal(
  rawAmount: string,
  selectedTilesCount: number,
  minAmount?: number,
): string | null {
  if (!Number.isSafeInteger(selectedTilesCount) || selectedTilesCount < 0 || selectedTilesCount > GRID_SIZE) return null;
  const normalized = normalizeDecimalInput(rawAmount.trim());
  if (validateBetAmount(normalized, minAmount) !== null) return null;
  try {
    const totalWei = parseUnits(normalized, 18) * BigInt(selectedTilesCount);
    return formatUnits(totalWei, 18);
  } catch {
    return null;
  }
}

export function summarizeMobileTileSelection(rawTileIds: readonly number[]): {
  compactLabel: string;
  count: number;
  fullLabel: string;
} {
  const tileIds = [...new Set(rawTileIds)]
    .filter((tileId) => Number.isSafeInteger(tileId) && tileId >= 1 && tileId <= GRID_SIZE)
    .sort((left, right) => left - right);
  if (tileIds.length === 0) {
    return {
      compactLabel: "Tap tiles to select",
      count: 0,
      fullLabel: "No tiles selected",
    };
  }
  const visibleTileIds = tileIds.slice(0, 4);
  const hiddenCount = tileIds.length - visibleTileIds.length;
  return {
    compactLabel: `${visibleTileIds.map((tileId) => `#${tileId}`).join(", ")}${hiddenCount > 0 ? ` +${hiddenCount}` : ""}`,
    count: tileIds.length,
    fullLabel: `Selected tiles ${tileIds.join(", ")}`,
  };
}

function useVisualViewportKeyboardInset(): number {
  const [keyboardInset, setKeyboardInset] = React.useState(0);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const visualViewport = window.visualViewport;
    if (!visualViewport) return;

    let frameId = 0;
    const measure = () => {
      const activeElement = document.activeElement;
      const textEntryFocused = activeElement instanceof HTMLInputElement
        || activeElement instanceof HTMLTextAreaElement
        || (activeElement instanceof HTMLElement && activeElement.isContentEditable);
      const occludedBottom = Math.max(0, window.innerHeight - visualViewport.height - visualViewport.offsetTop);
      const keyboardOpen = window.innerWidth < 900 && textEntryFocused && occludedBottom >= 80;
      setKeyboardInset(keyboardOpen ? Math.round(occludedBottom) : 0);
    };
    const scheduleMeasure = () => {
      window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(measure);
    };

    measure();
    visualViewport.addEventListener("resize", scheduleMeasure);
    visualViewport.addEventListener("scroll", scheduleMeasure);
    window.addEventListener("focusin", scheduleMeasure);
    window.addEventListener("focusout", scheduleMeasure);
    return () => {
      window.cancelAnimationFrame(frameId);
      visualViewport.removeEventListener("resize", scheduleMeasure);
      visualViewport.removeEventListener("scroll", scheduleMeasure);
      window.removeEventListener("focusin", scheduleMeasure);
      window.removeEventListener("focusout", scheduleMeasure);
    };
  }, []);

  return keyboardInset;
}

function compactManualActionLabel(label: string): string {
  if (label.startsWith("BET ON ")) return label.replace("BET ON ", "BET ");
  if (label === "LOGIN TO BET") return "LOGIN · BET";
  if (label === "BET PENDING") return "PENDING";
  if (label === "BETTING PAUSED") return "PAUSED";
  if (label === "CREATING WALLET...") return "CREATING...";
  return label;
}

function compactAutoActionLabel(label: string): string {
  if (label === "START BOT") return "START BOT";
  if (label === "RE-LOGIN WALLET") return "RE-LOGIN";
  if (label === "DEMO MANUAL ONLY") return "DEMO ONLY";
  if (label === "LOGIN TO START") return "LOGIN · BOT";
  if (label === "TX PENDING") return "PENDING";
  if (label === "BETTING PAUSED") return "PAUSED";
  if (label === "CREATING WALLET...") return "CREATING...";
  return label;
}

function MobileMiningActionBar({
  activeMode = "manual",
  onActiveModeChange,
  betPanelInView = false,
  hasOngoingBatch = false,
  isSoloStandingPaused = false,
  autoMinePhase,
  autoMinerForm,
  chatOpen,
  coldBootDefaults,
  demoMode = false,
  feeEstimate,
  feeEstimateUnavailable,
  needsApproval = false,
  manualBetStage = null,
  gridSelectedTiles,
  isAutoMining,
  isPending,
  isRevealing,
  liveStateReady,
  lowEthBalance,
  manualBetForm,
  onAutoAction,
  onManualAction,
  onReinvestAction,
  isReinvesting = false,
  unclaimedRewardCount = 0,
  unclaimedRewardAmountDisplay = null,
  alreadyBetInCurrentRound = false,
  onClearTiles,
  onQuickPickColdest,
  readOnlyReason,
  selectedTilesCount,
  walletAuthenticated,
  walletConnected,
  embeddedWalletSyncing,
  walletSetupCreating,
  walletSetupError,
  onWalletSetup,
}: {
  activeMode?: BetModeTabId;
  onActiveModeChange?: (mode: BetModeTabId) => void;
  betPanelInView?: boolean;
  hasOngoingBatch?: boolean;
  isSoloStandingPaused?: boolean;
  autoMinePhase: AutoMinePhase;
  autoMinerForm: AutoMinerFormState;
  chatOpen: boolean;
  coldBootDefaults: boolean;
  demoMode?: boolean;
  feeEstimate: string | null;
  feeEstimateUnavailable: boolean;
  needsApproval?: boolean;
  manualBetStage?: ManualBetLifecycleStage | null;
  gridSelectedTiles: number[];
  isAutoMining: boolean;
  isPending: boolean;
  isRevealing: boolean;
  liveStateReady: boolean;
  lowEthBalance: boolean;
  manualBetForm: ManualBetFormState;
  onAutoAction: (betSize: string, targets: number, cycles: number) => Promise<void>;
  onManualAction: (betAmount: string) => Promise<void>;
  onReinvestAction?: (betAmount: string) => Promise<void>;
  isReinvesting?: boolean;
  unclaimedRewardCount?: number;
  unclaimedRewardAmountDisplay?: string | null;
  alreadyBetInCurrentRound?: boolean;
  onClearTiles?: () => void;
  onQuickPickColdest?: () => void;
  readOnlyReason?: string | null;
  selectedTilesCount: number;
  walletAuthenticated: boolean;
  walletConnected: boolean;
  embeddedWalletSyncing: boolean;
  walletSetupCreating: boolean;
  walletSetupError: string | null;
  onWalletSetup: () => void;
}) {
  const keyboardInset = useVisualViewportKeyboardInset();
  const selection = summarizeMobileTileSelection(gridSelectedTiles);
  const exactTotal = formatExactMobileBetTotal(
    manualBetForm.betAmount,
    selectedTilesCount,
    MIN_BET_PER_TILE_LINEA,
  );
  const manualAction = deriveManualMiningAction({
    coldBootDefaults,
    isDisabled: manualBetForm.isDisabled,
    isPending,
    liveStateReady,
    readOnlyReason,
    selectedTilesCount,
    walletAuthenticated,
    walletConnected,
    embeddedWalletSyncing,
    walletSetupCreating,
  });
  const manualWalletCta = deriveWalletCta({ walletAuthenticated, walletConnected, embeddedWalletSyncing, walletSetupCreating });
  const autoAction = deriveAutoMinerAction({
    autoMinePhase,
    coldBootDefaults,
    demoMode,
    isAutoMining,
    isDisabled: autoMinerForm.isDisabled,
    isPending,
    liveStateReady,
    lowEthForGas: lowEthBalance,
    readOnlyReason,
    walletAuthenticated,
    walletConnected,
    embeddedWalletSyncing,
    walletSetupCreating,
  });
  const autoWalletCta = deriveWalletCta({ walletAuthenticated, walletConnected, embeddedWalletSyncing, walletSetupCreating });
  const mobileWalletStatus = walletSetupError ?? (walletSetupCreating ? "Creating wallet..." : null);
  const isManualMode = activeMode === "manual";
  const isAutoMode = activeMode === "auto";
  const isBatchMode = activeMode === "batch";
  const visibleStatus = isManualMode
    ? manualBetForm.betAmountError
      ?? (walletConnected && lowEthBalance && !manualBetForm.manualInsufficient ? "Low ETH for gas" : null)
      ?? (manualAction.disabled ? manualBetForm.disabledReason : null)
      ?? "Amount per tile"
    : isAutoMode
      ? (autoAction.disabled && !isAutoMining ? autoMinerForm.disabledReason : null)
        ?? `${autoMinerForm.displayTargets} tiles × ${autoMinerForm.displayBetSize} LINEA · ${autoMinerForm.displayCycles} rds`
      : demoMode
        ? "Batch requires a live wallet"
        : hasOngoingBatch
          ? isSoloStandingPaused
            ? "Solo Guard active — 0% loss until opponent joins"
            : "On-chain Batch order is running"
          : selectedTilesCount === 0
            ? "Tap tiles on grid or Pick Cold 5"
            : "1 tx on-chain · ~77% less gas · Runs offline";

  const scrollToBetPanel = React.useCallback(() => {
    document.getElementById("bet-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  if (chatOpen || betPanelInView) return null;

  return (
    <div
      data-testid="mobile-mining-action-bar"
      data-active-mode={activeMode}
      className="mobile-mine-action fixed left-1.5 right-1.5 z-[190] min-[900px]:hidden sm:left-4 sm:right-4"
      style={keyboardInset > 0
        ? { bottom: `calc(${keyboardInset}px + max(0.55rem, env(safe-area-inset-bottom)))` }
        : undefined}
    >
      <div className="rounded-2xl border border-[#8c6b4d]/48 bg-[#17191f]/98 p-2 shadow-[inset_0_1px_0_rgba(255,232,198,0.1),0_14px_34px_rgba(0,0,0,0.78)]">
        <div className="mb-1.5 flex min-w-0 items-center justify-between gap-2 px-0.5">
          {onActiveModeChange && !demoMode ? (
            <div role="group" aria-label="Mobile betting mode" className="flex shrink-0 items-center gap-1">
              {(["manual", "auto", "batch"] as const).map((modeId) => {
                const selected = activeMode === modeId;
                const modeLabel = modeId === "manual" ? "Manual" : modeId === "auto" ? "Auto" : "Batch";
                return (
                  <button
                    key={modeId}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onActiveModeChange(modeId)}
                    className={cn(
                      "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border px-2.5 text-[11px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 touch-manipulation select-none",
                      selected
                        ? "border-amber-300/60 bg-[#2a241c] text-amber-100"
                        : "border-white/12 bg-white/[0.04] text-slate-300 hover:text-white",
                    )}
                  >
                    {modeLabel}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="min-w-0" aria-label={selection.fullLabel}>
              <div className="text-xs font-semibold leading-none text-slate-300">
                {selection.count} selected
              </div>
              <div className="mt-0.5 truncate text-xs font-bold leading-none text-violet-200" title={selection.fullLabel}>
                {selection.compactLabel}
              </div>
            </div>
          )}

          {isManualMode ? (
            <div className="flex min-w-0 items-center gap-1.5">
              {selection.count === 0 && onQuickPickColdest && !isPending && !isAutoMining ? (
                <button
                  type="button"
                  onClick={onQuickPickColdest}
                  className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-cyan-300/40 bg-cyan-500/12 px-2.5 text-[11px] font-bold text-cyan-100 transition-colors hover:bg-cyan-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                >
                  Cold 5
                </button>
              ) : selection.count > 0 && onClearTiles && !isPending && !isAutoMining ? (
                <button
                  type="button"
                  onClick={onClearTiles}
                  className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg px-2 text-xs font-semibold text-violet-300 underline underline-offset-2 transition-colors hover:bg-white/[0.06] hover:text-violet-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                >
                  Clear
                </button>
              ) : null}
              <div className="min-w-0 text-right">
                <div className="text-[11px] font-semibold leading-none text-slate-300">
                  {selection.count} sel &middot; Total
                </div>
                <output
                  aria-label="Exact total stake"
                  className={cn(
                    "lore-nums no-scrollbar mt-0.5 block max-w-[7.5rem] overflow-x-auto whitespace-nowrap text-[13px] font-extrabold leading-none tabular-nums",
                    exactTotal === null || manualBetForm.manualInsufficient ? "text-red-300" : "text-amber-200",
                  )}
                >
                  {exactTotal ?? "Unavailable"} LINEA
                </output>
              </div>
            </div>
          ) : isAutoMode ? (
            <button
              type="button"
              onClick={scrollToBetPanel}
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-sky-400/30 bg-sky-500/12 px-2.5 py-1 text-[11px] font-bold text-sky-200 transition-colors hover:bg-sky-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
            >
              Settings &darr;
            </button>
          ) : (
            <div className="flex shrink-0 items-center gap-1.5">
              {selection.count === 0 && onQuickPickColdest && !hasOngoingBatch && (
                <button
                  type="button"
                  onClick={onQuickPickColdest}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-cyan-300/40 bg-cyan-500/12 px-2.5 text-[11px] font-bold text-cyan-100 hover:bg-cyan-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                >
                  Cold 5
                </button>
              )}
              <button
                type="button"
                onClick={scrollToBetPanel}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-amber-300/35 bg-amber-500/12 px-2.5 py-1 text-[11px] font-bold text-amber-200 transition-colors hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              >
                Rounds &darr;
              </button>
            </div>
          )}
        </div>

        <div className={isManualMode ? "grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] items-end gap-1.5" : "grid grid-cols-1 gap-1.5"}>
          <label
            hidden={!isManualMode}
            style={!isManualMode ? { display: "none" } : undefined}
            className={cn("min-w-0", !isManualMode && "hidden")}
          >
            <span className="mb-0.5 block truncate px-0.5 text-[11px] font-semibold leading-none text-slate-300">
              Amount / tile
            </span>
            <input
              id="mobile-bet-amount-per-tile"
              aria-label="Manual bet amount per tile"
              aria-invalid={manualBetForm.betAmountError ? true : undefined}
              aria-describedby={manualBetForm.betAmountError ? "mobile-bet-amount-error" : undefined}
              type="text"
              inputMode="decimal"
              value={manualBetForm.betAmount}
              onChange={(event) => manualBetForm.setBetAmount(event.target.value.slice(0, 20))}
              disabled={Boolean(readOnlyReason) || isPending || isAutoMining}
              maxLength={20}
              className={cn(
                "lore-nums h-11 w-full rounded-xl border bg-[#1f2227] px-2.5 text-sm font-bold tabular-nums text-[#f3f1ee] outline-none transition focus-visible:border-amber-300/70 focus-visible:ring-2 focus-visible:ring-amber-300/40",
                manualBetForm.betAmountError ? "border-red-400/45" : "border-[#454a54]/55",
              )}
            />
          </label>

          <UiButton
            data-testid="mobile-manual-bet-action"
            aria-label={manualAction.label}
            aria-busy={isPending || undefined}
            aria-describedby={manualAction.disabled && manualBetForm.disabledReason ? "mobile-manual-bet-disabled-reason" : undefined}
            onClick={() => {
              if (manualWalletCta === "login") {
                requestWalletLogin();
                return;
              }
              if (manualWalletCta === "create") {
                onWalletSetup();
                return;
              }
              if (manualWalletCta === "ready") void onManualAction(manualBetForm.betAmount);
            }}
            disabled={manualAction.disabled}
            variant={manualAction.variant}
            size="sm"
            hidden={!isManualMode}
            style={!isManualMode ? { display: "none" } : undefined}
            className={cn("h-11 min-w-0 whitespace-nowrap rounded-xl px-2 text-xs font-bold leading-tight", !isManualMode && "hidden")}
          >
            {isPending ? getManualPendingStageLabel(manualBetStage) : compactManualActionLabel(manualAction.label)}
          </UiButton>

          <UiButton
            data-testid="mobile-auto-miner-action"
            aria-label={autoAction.label}
            aria-busy={isPending || undefined}
            aria-describedby={autoAction.disabled && autoMinerForm.disabledReason && !isAutoMining ? "mobile-auto-miner-disabled-reason" : undefined}
            onClick={() => {
              if (isAutoMining) {
                void onAutoAction(autoMinerForm.betSize, autoMinerForm.targets, autoMinerForm.cycles);
                return;
              }
              if (autoMinePhase === "session-expired") {
                requestWalletLogin();
                return;
              }
              if (demoMode) return;
              if (autoWalletCta === "login") {
                requestWalletLogin();
                return;
              }
              if (autoWalletCta === "create") {
                onWalletSetup();
                return;
              }
              if (autoWalletCta === "ready") void onAutoAction(autoMinerForm.betSize, autoMinerForm.targets, autoMinerForm.cycles);
            }}
            disabled={autoAction.disabled}
            variant={autoAction.variant === "primary" ? "sky" : autoAction.variant}
            size="sm"
            hidden={!isAutoMode}
            style={!isAutoMode ? { display: "none" } : undefined}
            className={cn("h-11 min-w-0 whitespace-nowrap rounded-xl px-2 text-xs font-bold leading-tight", !isAutoMode && "hidden")}
          >
            {compactAutoActionLabel(autoAction.label)}
          </UiButton>

          <UiButton
            data-testid="mobile-batch-bet-action"
            onClick={() => {
              if (demoMode) return;
              if (manualWalletCta === "login") {
                requestWalletLogin();
                return;
              }
              if (manualWalletCta === "create") {
                onWalletSetup();
                return;
              }
              if (!hasOngoingBatch && selectedTilesCount === 0 && onQuickPickColdest) {
                onQuickPickColdest();
                return;
              }
              scrollToBetPanel();
            }}
            disabled={demoMode || Boolean(readOnlyReason) || manualWalletCta === "creating" || manualWalletCta === "syncing"}
            variant={demoMode ? "locked" : hasOngoingBatch ? "success" : "primary"}
            size="sm"
            hidden={!isBatchMode}
            style={!isBatchMode ? { display: "none" } : undefined}
            className={cn("h-11 min-w-0 whitespace-nowrap rounded-xl px-2 text-xs font-bold leading-tight", !isBatchMode && "hidden")}
          >
            {demoMode
              ? "DEMO MANUAL ONLY"
              : readOnlyReason
                ? "PAUSED"
                : manualWalletCta === "login"
                  ? "LOGIN · BATCH"
                  : manualWalletCta === "create"
                    ? "CREATE WALLET"
                    : manualWalletCta === "creating"
                      ? "CREATING..."
                      : manualWalletCta === "syncing"
                        ? "SYNCING..."
                        : hasOngoingBatch
                          ? "MANAGE ACTIVE BATCH ↓"
                          : selectedTilesCount === 0
                            ? "PICK COLD 5 TILES"
                            : `CONFIGURE BATCH (${selectedTilesCount} TILES) ↓`}
          </UiButton>
        </div>

        {isManualMode && onReinvestAction && walletConnected && unclaimedRewardCount > 0 && selectedTilesCount > 0 && !isAutoMining && (
          <div className="mt-1.5">
            <UiButton
              data-testid="mobile-reinvest-bet-action"
              onClick={() => void onReinvestAction(manualBetForm.betAmount)}
              disabled={isReinvesting || isPending || isRevealing || Boolean(readOnlyReason) || alreadyBetInCurrentRound || Boolean(manualBetForm.betAmountError)}
              loading={isReinvesting}
              variant="success"
              size="sm"
              fullWidth
              className="h-11 rounded-xl text-xs font-bold"
            >
              {isReinvesting
                ? "Reinvesting..."
                : unclaimedRewardAmountDisplay
                  ? `Reinvest & Bet (+${unclaimedRewardAmountDisplay} LINEA)`
                  : `Reinvest & Bet (${unclaimedRewardCount} win${unclaimedRewardCount === 1 ? "" : "s"})`}
            </UiButton>
          </div>
        )}

        <div className="mt-1 flex min-h-3 items-center justify-between gap-2 px-0.5 text-xs font-medium text-slate-400">
          <span id="mobile-bet-amount-error" role={manualBetForm.betAmountError ? "alert" : undefined} className={manualBetForm.betAmountError ? "truncate text-red-300" : "truncate"}>
            {isManualMode && visibleStatus === "Amount per tile" ? "Tap tiles to add or remove" : visibleStatus}
          </span>
          {mobileWalletStatus && (
            <span
              id="mobile-wallet-setup-status"
              role={walletSetupError ? "alert" : "status"}
              aria-live="polite"
              aria-atomic="true"
              aria-busy={walletSetupCreating || undefined}
              className={walletSetupError ? "truncate text-red-300" : "truncate text-amber-200"}
            >
              {mobileWalletStatus}
            </span>
          )}
          {isManualMode && walletConnected && selectedTilesCount > 0 && (
            <span className={demoMode ? "shrink-0 text-amber-200" : "lore-nums shrink-0 text-sky-200"}>
              {demoMode ? (
                <>Demo &middot; no gas</>
              ) : needsApproval ? (
                <>Approve + bet (2 steps)</>
              ) : !feeEstimate && (manualBetForm.manualInsufficient || Boolean(manualBetForm.betAmountError)) ? (
                <>Fee —</>
              ) : (
                <>Fee {getHubFeeEstimateLabel(feeEstimate, feeEstimateUnavailable)}</>
              )}
            </span>
          )}
        </div>
        {manualAction.disabled && manualBetForm.disabledReason && (
          <span id="mobile-manual-bet-disabled-reason" className="sr-only">{manualBetForm.disabledReason}</span>
        )}
        {autoAction.disabled && autoMinerForm.disabledReason && !isAutoMining && (
          <span id="mobile-auto-miner-disabled-reason" className="sr-only">{autoMinerForm.disabledReason}</span>
        )}
      </div>
    </div>
  );
}

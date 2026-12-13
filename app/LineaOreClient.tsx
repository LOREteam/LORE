"use client";
import React, { useState, useCallback, useMemo } from "react";
import dynamic from "next/dynamic";
import { LazyMotion, MotionConfig, domAnimation } from "motion/react";
import { Sidebar } from "./components/Sidebar";
import { Header } from "./components/Header";
import { MobileTabNav } from "./components/MobileTabNav";
import { PageTabContent } from "./components/PageTabContent";
import { WalletShell } from "./components/WalletShell";
import { OfflineBanner } from "./components/OfflineBanner";
import { NoticeStack } from "./components/NoticeStack";
import { ForegroundCrystals, PageBackdrop } from "./components/PageBackdrop";
import { CrystalRainOverlay } from "./components/CrystalRainOverlay";
import { VictoryCard3DModal } from "./components/VictoryCard3DModal";
import { FloatingActions } from "./components/FloatingActions";
import type { ChatQuickBetProps } from "./components/chat/ChatWindow";
import type { LiveStateApiResponse } from "./hooks/useGameLiveStateSnapshot";
import type { RecentWin } from "./hooks/useRecentWins";
import { useLineaOreClientRuntime } from "./hooks/useLineaOreClientRuntime";
import type { TabId } from "./lib/types";

const MAIN_SECTION_LABELS: Record<TabId, string> = {
  hub: "Mining Hub",
  analytics: "Analytics",
  rewards: "Rewards & XP",
  leaderboards: "Leaderboards",
  whitepaper: "White Paper",
  faq: "FAQ",
};

const LazyFirstVisitTutorial = dynamic(
  () => import("./components/FirstVisitTutorial").then((mod) => mod.FirstVisitTutorial),
  { ssr: false },
);

interface LineaOreClientProps {
  initialLiveState?: LiveStateApiResponse | null;
  initialNowMs?: number;
  initialRecentWins?: RecentWin[];
  initialTab?: TabId;
}

export default function LineaOreClient({
  initialLiveState = null,
  initialNowMs = 0,
  initialRecentWins = [],
  initialTab = "hub",
}: LineaOreClientProps) {
  const {
    uiHydrated,
    motionReady,
    reducedMotion,
    notices,
    dismissNotice,
    activeTab,
    handleTabChange,
    realTotalStaked,
    linePath,
    sidebarProps,
    headerProps,
    walletShellProps,
    pageTabContentProps,
    floatingActionsProps,
  } = useLineaOreClientRuntime({
    initialLiveState,
    initialRecentWins,
    initialTab,
  });

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const openMobileSidebar = useCallback(() => setMobileSidebarOpen(true), []);
  const closeMobileSidebar = useCallback(() => setMobileSidebarOpen(false), []);
  const handleGoToHub = useCallback(() => handleTabChange("hub"), [handleTabChange]);
  const isHubTab = activeTab === "hub";
  const hubProps = pageTabContentProps?.hubProps;
  const chatQuickBet = useMemo<ChatQuickBetProps | undefined>(() => {
    if (!hubProps || typeof hubProps.handleManualMineWithGuard !== "function") return undefined;
    const demoSim = hubProps.demoSimulation;
    const isDemo = Boolean(demoSim?.demoState.enabled);
    return {
      activeTab,
      onGoToHub: handleGoToHub,
      selectedTilesCount: isDemo ? demoSim!.selectedTiles.length : hubProps.selectedTilesCount,
      formattedBalance: isDemo ? demoSim!.demoState.balance.toFixed(2) : hubProps.formattedBalance,
      tokenBalanceWei: isDemo ? null : (hubProps.tokenBalanceWei ?? null),
      alreadyBetInCurrentRound: isDemo ? false : Boolean(hubProps.alreadyBetInCurrentRound),
      demoMode: isDemo,
      handleManualMineWithGuard: isDemo
        ? async (betStr: string) => {
            await demoSim!.placeDemoBet(betStr);
          }
        : hubProps.handleManualMineWithGuard,
      onQuickPickTiles: isDemo ? demoSim!.quickPickTiles : hubProps.onQuickPickTiles,
      tileViewData: isDemo ? demoSim!.tileViewData : hubProps.tileViewData,
      isPending: isDemo ? false : hubProps.isPending,
      isRevealing: isDemo ? demoSim!.isRevealing : hubProps.isRevealing,
      isAutoMining: isDemo ? false : hubProps.isAutoMining,
      liveStateReady: isDemo ? true : hubProps.liveStateReady,
      coldBootDefaults: isDemo ? false : hubProps.coldBootDefaults,
      walletAuthenticated: isDemo ? true : hubProps.walletAuthenticated,
      walletConnected: isDemo ? true : hubProps.walletConnected,
      embeddedWalletSyncing: isDemo ? false : hubProps.embeddedWalletSyncing,
      walletSetupCreating: hubProps.walletSetupCreating,
      readOnlyReason: hubProps.readOnlyReason ?? null,
      onCreateEmbeddedWallet: hubProps.onCreateEmbeddedWallet,
    };
  }, [activeTab, handleGoToHub, hubProps]);

  return (
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion={reducedMotion ? "always" : "user"}>
      <div
        className="min-h-dvh w-full flex flex-col overflow-x-clip bg-background text-[#f3f1ee] lg:h-dvh lg:flex-row lg:overflow-hidden"
        data-ui-hydrated={uiHydrated ? "true" : "false"}
      >
        <a
          href="#lore-main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[450] focus:rounded-lg focus:border focus:border-amber-300/75 focus:bg-[#16181c] focus:px-3.5 focus:py-2 focus:text-sm focus:font-semibold focus:text-[#f3ece1] focus:shadow-[0_12px_28px_rgba(0,0,0,0.65)]"
        >
          Skip to main content
        </a>
        <NoticeStack notices={notices} onDismiss={dismissNotice} />
        <CrystalRainOverlay reducedMotion={reducedMotion} />
        <VictoryCard3DModal reducedMotion={reducedMotion} />
        <OfflineBanner />
        <PageBackdrop motionReady={motionReady} reducedMotion={reducedMotion} />
        {ForegroundCrystals ? <ForegroundCrystals reducedMotion={reducedMotion} /> : null}

      <Sidebar {...sidebarProps} mobileOpen={mobileSidebarOpen} onMobileClose={closeMobileSidebar} />

      <main
        aria-label={MAIN_SECTION_LABELS[activeTab]}
        id="lore-main-content"
        tabIndex={-1}
        data-hub-locked={isHubTab ? "true" : undefined}
        className={`relative z-10 flex min-w-0 flex-1 flex-col overflow-visible p-2 sm:p-3 min-[900px]:pb-20 lg:pl-7 lg:pr-5 xl:pl-10 xl:pr-6 lg:overflow-x-hidden focus:outline-none ${
          isHubTab
            ? "pb-[calc(11.5rem+env(safe-area-inset-bottom))] lg:h-dvh lg:overflow-hidden lg:py-2.5 lg:pt-2.5 lg:pb-2.5"
            : "pb-[calc(5.25rem+env(safe-area-inset-bottom))] lg:h-dvh lg:overflow-y-auto lg:py-3 lg:pt-3 lg:pb-6"
        }`}
      >
        <div className={`mx-auto flex w-full max-w-[1680px] flex-1 flex-col ${isHubTab ? "lg:min-h-0" : ""}`}>
        {/* Mobile top bar */}
        <div className="mb-2 flex items-center justify-between gap-2 lg:hidden">
          <button
            type="button"
            onClick={openMobileSidebar}
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#454a54]/50 bg-[#1f2227] text-[#f3ece1] transition-colors hover:border-[#636a78]/75 hover:bg-[#2a2e35] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
            aria-label="Open sidebar menu"
            aria-expanded={mobileSidebarOpen}
            aria-controls="lore-sidebar"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>
          <div className="flex items-center gap-2">
            <span className="lore-display text-lg font-black leading-none tracking-[0.06em]">
              <span className="text-[#f3f1ee]">L</span>
              <span className="text-violet-400">ORE</span>
            </span>
          </div>
          <span className="text-xs font-medium text-[#cbbda9]">{MAIN_SECTION_LABELS[activeTab]}</span>
        </div>
        <MobileTabNav activeTab={activeTab} onTabChange={handleTabChange} />
        <Header
          activeTab={activeTab}
          initialNowMs={initialNowMs}
          realTotalStaked={realTotalStaked}
          linePath={linePath}
          {...headerProps}
        />

        <WalletShell
          {...walletShellProps}
        />

        <PageTabContent {...pageTabContentProps} />
        <LazyFirstVisitTutorial activeTab={activeTab} onTabChange={handleTabChange} />
        </div>

      </main>
        <FloatingActions {...floatingActionsProps} quickBet={chatQuickBet} />
      </div>
    </MotionConfig>
    </LazyMotion>
  );
}

"use client";

import React from "react";
import dynamic from "next/dynamic";
import { HubContent } from "./HubContent";
import type { Leaderboards } from "./Leaderboards";
import type { LeaderboardsContainerProps } from "./LeaderboardsContainer";
import type { AnalyticsContainerProps } from "./AnalyticsContainer";
import type { FAQ } from "./FAQ";
import type { WhitePaper } from "./WhitePaper";
import type { SeasonXpClaimItem } from "./RewardsXpPanel";
import type { TabId } from "../lib/types";
import { isChunkLoadLikeErrorMessage } from "../lib/chunkReloadRecovery";

declare const __webpack_require__: unknown;

const TabPanelFallback = () => (
  <div
    role="status"
    aria-live="polite"
    aria-busy="true"
    className="animate-pulse rounded-2xl border border-[#8c6b4d]/38 bg-[#18141d]/94 p-6 text-sm font-semibold text-[#cbbda9] shadow-[inset_0_1px_0_rgba(255,232,198,0.08),0_12px_28px_rgba(4,2,6,0.48)]"
  >
    Loading panel...
  </div>
);

async function loadStaticTabWithRetry<T>(loader: () => Promise<T>): Promise<T> {
  try {
    return await loader();
  } catch (error) {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    const isChunkLoadError = isChunkLoadLikeErrorMessage(message);
    if (!isChunkLoadError || typeof window === "undefined") {
      throw error;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 150));
    return loader();
  }
}

const loadAnalytics = () => loadStaticTabWithRetry(() => import("./AnalyticsContainer")).then((mod) => mod.AnalyticsContainer);
const loadRewardsXpPanel = () => loadStaticTabWithRetry(() => import("./RewardsXpPanel")).then((mod) => mod.RewardsXpPanel);
const loadLeaderboards = () => loadStaticTabWithRetry(() => import("./LeaderboardsContainer")).then((mod) => mod.LeaderboardsContainer);
const loadFAQ = () => loadStaticTabWithRetry(() => import("./FAQ")).then((mod) => mod.FAQ);
const loadWhitePaper = () => loadStaticTabWithRetry(() => import("./WhitePaper")).then((mod) => mod.WhitePaper);

const prefetchedTabs = new Set<TabId>();

export function prefetchTabPanel(tab: TabId): void {
  if (typeof window === "undefined" || prefetchedTabs.has(tab)) return;
  if (tab === "analytics") {
    prefetchedTabs.add(tab);
    void loadAnalytics().catch(() => {
      prefetchedTabs.delete(tab);
    });
  } else if (tab === "rewards") {
    prefetchedTabs.add(tab);
    void loadRewardsXpPanel().catch(() => {
      prefetchedTabs.delete(tab);
    });
  } else if (tab === "leaderboards") {
    prefetchedTabs.add(tab);
    void loadLeaderboards().catch(() => {
      prefetchedTabs.delete(tab);
    });
  } else if (tab === "faq") {
    prefetchedTabs.add(tab);
    void loadFAQ().catch(() => {
      prefetchedTabs.delete(tab);
    });
  } else if (tab === "whitepaper") {
    prefetchedTabs.add(tab);
    void loadWhitePaper().catch(() => {
      prefetchedTabs.delete(tab);
    });
  }
}

const LazyAnalytics = dynamic(loadAnalytics, {
  loading: TabPanelFallback,
});
const LazyRewardsXpPanel = dynamic(loadRewardsXpPanel, {
  loading: TabPanelFallback,
});
const LazyLeaderboards = dynamic(loadLeaderboards, {
  loading: TabPanelFallback,
});
const LazyFAQ = dynamic(loadFAQ, {
  loading: TabPanelFallback,
});
const LazyWhitePaper = dynamic(loadWhitePaper, {
  loading: TabPanelFallback,
});

type SyncPublicPanels = {
  Leaderboards: typeof Leaderboards;
  FAQ: typeof FAQ;
  WhitePaper: typeof WhitePaper;
};

let cachedSyncPublicPanels: SyncPublicPanels | null | undefined;

function getNodeSsrPublicPanels(): SyncPublicPanels | null {
  if (typeof window !== "undefined" || typeof __webpack_require__ !== "undefined") {
    return null;
  }
  if (cachedSyncPublicPanels !== undefined) {
    return cachedSyncPublicPanels;
  }
  try {
    const getBuiltin = (process as unknown as {
      getBuiltinModule?: (id: string) => { createRequire?: (url: string) => (specifier: string) => Record<string, unknown> } | undefined;
    }).getBuiltinModule;
    const req = getBuiltin?.("node:module")?.createRequire?.(import.meta.url);
    if (!req) {
      cachedSyncPublicPanels = null;
      return null;
    }
    const leaderboardsMod = req("./Leaderboards");
    const faqMod = req("./FAQ");
    const whitePaperMod = req("./WhitePaper");
    cachedSyncPublicPanels = {
      Leaderboards: (leaderboardsMod.Leaderboards ?? (leaderboardsMod.default as Record<string, unknown> | undefined)?.Leaderboards ?? leaderboardsMod.default) as typeof Leaderboards,
      FAQ: (faqMod.FAQ ?? (faqMod.default as Record<string, unknown> | undefined)?.FAQ ?? faqMod.default) as typeof FAQ,
      WhitePaper: (whitePaperMod.WhitePaper ?? (whitePaperMod.default as Record<string, unknown> | undefined)?.WhitePaper ?? whitePaperMod.default) as typeof WhitePaper,
    };
    return cachedSyncPublicPanels;
  } catch {
    cachedSyncPublicPanels = null;
    return null;
  }
}

interface PageTabPanelsProps {
  activeTab: string;
  analyticsProps: AnalyticsContainerProps;
  hubProps: React.ComponentProps<typeof HubContent>;
  leaderboardsProps: LeaderboardsContainerProps & Partial<React.ComponentProps<typeof Leaderboards>>;
  rewardsProps?: {
    walletAddress?: string | null;
    onClaimSeasonReward?: (claim: SeasonXpClaimItem) => Promise<`0x${string}` | void>;
  };
}

const NOOP_LEADERBOARDS_REFETCH = () => {};

export const PageTabPanels = React.memo(function PageTabPanels({
  activeTab,
  analyticsProps,
  hubProps,
  leaderboardsProps,
  rewardsProps,
}: PageTabPanelsProps) {
  let activePanel: React.ReactNode = null;
  const syncPublicPanels =
    activeTab === "leaderboards" || activeTab === "faq" || activeTab === "whitepaper"
      ? getNodeSsrPublicPanels()
      : null;

  switch (activeTab) {
    case "hub":
      activePanel = <HubContent {...hubProps} />;
      break;
    case "analytics":
      activePanel = <LazyAnalytics {...analyticsProps} />;
      break;
    case "rewards":
      activePanel = (
        <LazyRewardsXpPanel
          walletAddress={rewardsProps?.walletAddress ?? analyticsProps.walletAddress ?? hubProps.walletAddress}
          onClaimSeasonReward={rewardsProps?.onClaimSeasonReward}
          walletAuthenticated={hubProps.walletAuthenticated}
          walletConnected={hubProps.walletConnected}
          embeddedWalletSyncing={hubProps.embeddedWalletSyncing}
          walletSetupCreating={hubProps.walletSetupCreating}
          onCreateEmbeddedWallet={hubProps.onCreateEmbeddedWallet}
          unclaimedWins={hubProps.unclaimedWins}
          rewardScanState={hubProps.rewardScanState}
          isScanning={hubProps.isScanning}
          isClaiming={hubProps.isClaiming}
          onScan={hubProps.onScan}
          onClaim={hubProps.onClaim}
          onClaimAll={hubProps.onClaimAll}
          vaultBalanceWei={hubProps.vaultProps?.vaultBalanceWei ?? 0n}
          standingClaimableWei={
            (hubProps.vaultProps?.totalClaimable?.standingWin ?? 0n) +
            (hubProps.vaultProps?.totalClaimable?.standingNearMiss ?? 0n)
          }
          unsettledStandingEpochs={hubProps.vaultProps?.totalClaimable?.unsettledStandingEpochs ?? 0}
          isVaultBusy={hubProps.vaultProps?.isBusy ?? false}
          onClaimAndWithdrawVault={hubProps.vaultProps?.onClaimAndWithdrawAll}
          onSettleStandingToVault={
            hubProps.vaultProps
              ? () =>
                  hubProps.vaultProps!.onSettleStandingOrder(
                    Math.min(250, hubProps.vaultProps!.totalClaimable?.unsettledStandingEpochs ?? 250),
                  )
              : undefined
          }
        />
      );
      break;
    case "leaderboards": {
      if (syncPublicPanels?.Leaderboards) {
        const SsrLeaderboards = syncPublicPanels.Leaderboards;
        activePanel = (
          <SsrLeaderboards
            data={leaderboardsProps.data ?? null}
            loading={leaderboardsProps.loading ?? false}
            error={leaderboardsProps.error ?? null}
            refetch={leaderboardsProps.refetch ?? NOOP_LEADERBOARDS_REFETCH}
            walletAddress={leaderboardsProps.walletAddress}
          />
        );
      } else {
        activePanel = (
          <LazyLeaderboards
            activeTab={activeTab}
            isPageVisible={leaderboardsProps.isPageVisible}
            walletAddress={leaderboardsProps.walletAddress}
          />
        );
      }
      break;
    }
    case "whitepaper": {
      const WhitePaperComponent = syncPublicPanels?.WhitePaper ?? LazyWhitePaper;
      activePanel = <WhitePaperComponent />;
      break;
    }
    case "faq": {
      const FAQComponent = syncPublicPanels?.FAQ ?? LazyFAQ;
      activePanel = <FAQComponent />;
      break;
    }
    default:
      activePanel = null;
      break;
  }

  return <>{activePanel}</>;
});

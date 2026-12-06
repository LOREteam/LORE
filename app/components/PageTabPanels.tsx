"use client";

import React, { useEffect } from "react";
import dynamic from "next/dynamic";
import { HubContent } from "./HubContent";
import type { Leaderboards } from "./Leaderboards";
import type { Analytics } from "./Analytics";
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

const loadAnalytics = () => loadStaticTabWithRetry(() => import("./Analytics")).then((mod) => mod.Analytics);
const loadRewardsXpPanel = () => loadStaticTabWithRetry(() => import("./RewardsXpPanel")).then((mod) => mod.RewardsXpPanel);
const loadLeaderboards = () => loadStaticTabWithRetry(() => import("./Leaderboards")).then((mod) => mod.Leaderboards);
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
  analyticsProps: React.ComponentProps<typeof Analytics>;
  hubProps: React.ComponentProps<typeof HubContent>;
  leaderboardsProps: React.ComponentProps<typeof Leaderboards>;
  rewardsProps?: {
    walletAddress?: string | null;
    onClaimSeasonReward?: (claim: SeasonXpClaimItem) => Promise<`0x${string}` | void>;
  };
}

export const PageTabPanels = React.memo(function PageTabPanels({
  activeTab,
  analyticsProps,
  hubProps,
  leaderboardsProps,
  rewardsProps,
}: PageTabPanelsProps) {
  useEffect(() => {
    const warmSecondaryPanels = () => {
      prefetchTabPanel("analytics");
      prefetchTabPanel("rewards");
      prefetchTabPanel("leaderboards");
    };
    if (typeof window !== "undefined" && "requestIdleCallback" in window) {
      const idleId = window.requestIdleCallback(warmSecondaryPanels, { timeout: 1800 });
      return () => window.cancelIdleCallback(idleId);
    }
    const timer = globalThis.setTimeout(warmSecondaryPanels, 600);
    return () => globalThis.clearTimeout(timer);
  }, []);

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
        />
      );
      break;
    case "leaderboards": {
      const LeaderboardsComponent = syncPublicPanels?.Leaderboards ?? LazyLeaderboards;
      activePanel = <LeaderboardsComponent {...leaderboardsProps} />;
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

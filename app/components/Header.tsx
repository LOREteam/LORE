"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { m } from "motion/react";
import dynamic from "next/dynamic";
import {
  COUNTDOWN_ZERO_WINDOW_MS,
  deriveRoundPresentation,
  KEEPER_DELAY_THRESHOLD_MS,
  normalizeRoundEpochEndMs,
} from "../lib/roundPresentation";
import type { CurrentRoundEvidence } from "../lib/currentRoundEvidence";
import { formatTime } from "../lib/utils";
import { formatCompactTokenDisplay } from "../lib/compactNumber";
import { usePrivyLoginAccessibility } from "../hooks/usePrivyLoginAccessibility";
import { WALLET_LOGIN_REQUEST_EVENT } from "../lib/walletLoginRequest";
import { WinsTicker } from "./WinsTicker";
import type { JackpotHistoryEntry } from "../hooks/useJackpotHistory";
import type { RecentWin } from "../hooks/useRecentWins";
import { HeaderJackpots } from "./header/HeaderJackpots";
import { HeaderPoolChart } from "./header/HeaderPoolChart";
import { HeaderWalletCard } from "./header/HeaderWalletCard";
import type { JackpotDisplayInfo } from "./header/types";
import type { TabId } from "../lib/types";
import { UI_ASSETS } from "../../config/uiAssets";
import { dispatchKaelReaction } from "../lib/kaelPreferences";
import { OdometerNumber } from "./OdometerNumber";
import { preloadRasterAssets, RasterIcon, RasterLayer } from "./ui/RasterAsset";

const MAX_BROWSER_TIMEOUT_MS = 2_147_483_647;
const UTC_HMS_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZone: "UTC",
});
// Exact measured inner crystal slanted edges [topPct, botPct] for solid timer-bar-*.webp (640x104)
const TIMER_BAR_LEFT_EDGE: readonly [number, number] = [15.85, 1.65];
const TIMER_BAR_RIGHT_EDGE: readonly [number, number] = [98.1, 84.25];
const DEMO_JACKPOT_INFO: JackpotDisplayInfo = {
  dailyPool: 1250,
  weeklyPool: 14800,
  lastDailyDay: 0,
  lastWeeklyWeek: 0,
  lastDailyJackpotEpoch: null,
  lastWeeklyJackpotEpoch: null,
  lastDailyJackpotAmount: 0,
  lastWeeklyJackpotAmount: 0,
  surgeActiveRounds: 42,
  grandActiveRounds: 1440,
};

function interpolateTimerSeam(ratio: number): readonly [number, number] {
  const clamped = Math.min(1, Math.max(0, ratio));
  if (clamped <= 0) return [0, 0];
  if (clamped >= 1) return [100, 100];
  return [
    Number((TIMER_BAR_LEFT_EDGE[0] + (TIMER_BAR_RIGHT_EDGE[0] - TIMER_BAR_LEFT_EDGE[0]) * clamped).toFixed(2)),
    Number((TIMER_BAR_LEFT_EDGE[1] + (TIMER_BAR_RIGHT_EDGE[1] - TIMER_BAR_LEFT_EDGE[1]) * clamped).toFixed(2)),
  ];
}

const PrivyModalStatusBridge = dynamic(() => import("./PrivyModalStatusBridge"), { ssr: false });

interface HeaderProps {
  activeTab?: TabId;
  initialNowMs?: number;
  actualCurrentEpoch?: bigint;
  gridDisplayEpoch?: string | null;
  currentRoundEvidence: CurrentRoundEvidence;
  visualEpoch: string | null;
  isRevealing: boolean;
  coldBootDefaults?: boolean;
  liveStateReady?: boolean;
  timerReady?: boolean;
  timeLeft: number;
  realTotalStaked: number;
  rolloverAmount: number;
  jackpotInfo: JackpotDisplayInfo | null;
  linePath: string;
  embeddedWalletAddress: string | null;
  embeddedWalletSyncing?: boolean;
  privyEthBalance: string;
  privyEthBalanceStatus?: React.ComponentProps<typeof HeaderWalletCard>["privyEthBalanceStatus"];
  privyTokenBalance: string;
  privyTokenBalanceStatus?: React.ComponentProps<typeof HeaderWalletCard>["privyTokenBalanceStatus"];
  onOpenWalletSettings: () => void;
  muted: boolean;
  onToggleMute: () => void;
  recentWins?: RecentWin[];
  jackpotHistory?: JackpotHistoryEntry[];
  showWinsTicker?: boolean;
  reducedMotion?: boolean;
  isPageVisible?: boolean;
  epochDurationChange?: {
    current: number | null;
    next: number;
    eta: number | null;
    effectiveFromEpoch: string | null;
  } | null;
  epochBlocksChange?: {
    current: number | null;
    next: number;
    eta: number | null;
    effectiveFromEpoch: string | null;
  } | null;
  demoRound?: {
    round: number;
    timeLeft: number;
    isRevealing: boolean;
    durationSec?: number;
  } | null;
}

export const Header = React.memo(function Header({
  activeTab,
  initialNowMs = 0,
  actualCurrentEpoch,
  gridDisplayEpoch = null,
  currentRoundEvidence,
  visualEpoch,
  isRevealing,
  coldBootDefaults = false,
  liveStateReady = true,
  timerReady = true,
  timeLeft,
  realTotalStaked,
  rolloverAmount,
  jackpotInfo,
  linePath,
  embeddedWalletAddress,
  embeddedWalletSyncing = false,
  privyEthBalance,
  privyEthBalanceStatus,
  privyTokenBalance,
  privyTokenBalanceStatus,
  onOpenWalletSettings,
  muted,
  onToggleMute,
  recentWins = [],
  jackpotHistory = [],
  showWinsTicker = false,
  reducedMotion = false,
  isPageVisible = true,
  epochDurationChange = null,
  epochBlocksChange = null,
  demoRound = null,
}: HeaderProps) {
  const { ready: privyReady, login, logout, authenticated } = usePrivy();
  const [privyModalStatus, setPrivyModalStatus] = useState({ isOpen: false, ready: false });
  const [hydrated, setHydrated] = useState(false);
  const [roundNowMs, setRoundNowMs] = useState(() =>
    Number.isSafeInteger(initialNowMs) && initialNowMs > 0 ? initialNowMs : 0,
  );
  const [embeddedAddressCopied, setEmbeddedAddressCopied] = useState(false);
  const mountedRef = useRef(false);
  const handlePrivyModalStatusChange = useCallback((isOpen: boolean) => {
    setPrivyModalStatus((current) =>
      current.ready && current.isOpen === isOpen ? current : { isOpen, ready: true },
    );
  }, []);
  const privyLogin = usePrivyLoginAccessibility({
    authenticated,
    login,
    modalOpen: privyModalStatus.isOpen,
    ready: privyReady && privyModalStatus.ready,
  });

  useEffect(() => {
    const handleWalletLoginRequest = () => {
      if (!authenticated) {
        const trigger = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
        privyLogin.requestLogin(trigger);
      }
    };
    window.addEventListener(WALLET_LOGIN_REQUEST_EVENT, handleWalletLoginRequest);
    return () => window.removeEventListener(WALLET_LOGIN_REQUEST_EVENT, handleWalletLoginRequest);
  }, [authenticated, privyLogin]);

  useEffect(() => {
    mountedRef.current = true;
    setHydrated(true);
    const runPreload = () => {
      preloadRasterAssets([
        UI_ASSETS.header.crestForge,
        UI_ASSETS.header.crestMoon,
        UI_ASSETS.header.bannerForge,
        UI_ASSETS.header.bannerMoon,
        UI_ASSETS.header.timerBarEmpty,
        UI_ASSETS.header.timerBarLit,
        UI_ASSETS.header.timerBarUrgent,
        UI_ASSETS.header.panelStone,
        UI_ASSETS.header.panelWallet,
        UI_ASSETS.header.statusMining,
        UI_ASSETS.header.statusSealing,
        UI_ASSETS.header.statusKeeper,
        UI_ASSETS.betPanel.btnStoneConnect,
        UI_ASSETS.betPanel.tabStoneIdle,
        UI_ASSETS.betPanel.tabStoneActiveGold,
        UI_ASSETS.betPanel.tabStoneActiveCyan,
      ]);
    };
    const idleApi = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let cancelPreload: () => void;
    if (typeof idleApi.requestIdleCallback === "function") {
      const idleId = idleApi.requestIdleCallback(runPreload, { timeout: 2000 });
      cancelPreload = () => idleApi.cancelIdleCallback?.(idleId);
    } else {
      const timerId = window.setTimeout(runPreload, 1200);
      cancelPreload = () => window.clearTimeout(timerId);
    }
    return () => {
      mountedRef.current = false;
      cancelPreload();
    };
  }, []);

  useEffect(() => {
    if (!embeddedAddressCopied) return;
    const timeoutId = window.setTimeout(() => setEmbeddedAddressCopied(false), 1400);
    return () => window.clearTimeout(timeoutId);
  }, [embeddedAddressCopied]);

  const effectiveEpochEndMs = normalizeRoundEpochEndMs(currentRoundEvidence.effectiveEpochEndTime);
  const hasBlockEvidence =
    typeof currentRoundEvidence.currentBlock === "bigint" &&
    currentRoundEvidence.currentBlock > 0n &&
    typeof currentRoundEvidence.epochEndBlock === "bigint" &&
    currentRoundEvidence.epochEndBlock > 0n;

  useEffect(() => {
    if (!isPageVisible || isRevealing || hasBlockEvidence || effectiveEpochEndMs === null) return;

    const now = Date.now();
    setRoundNowMs(now);

    const transitionTargets = [
      effectiveEpochEndMs - COUNTDOWN_ZERO_WINDOW_MS + 1,
      effectiveEpochEndMs,
      effectiveEpochEndMs + COUNTDOWN_ZERO_WINDOW_MS + 1,
      effectiveEpochEndMs + KEEPER_DELAY_THRESHOLD_MS + 1,
    ];
    const timeoutIds = transitionTargets.flatMap((targetMs) => {
      const delayMs = targetMs - now;
      if (delayMs < 0 || delayMs >= MAX_BROWSER_TIMEOUT_MS) return [];
      return [
        window.setTimeout(() => {
          setRoundNowMs(Date.now());
        }, delayMs + 1),
      ];
    });

    return () => {
      timeoutIds.forEach((timeoutId) => window.clearTimeout(timeoutId));
    };
  }, [effectiveEpochEndMs, hasBlockEvidence, isPageVisible, isRevealing]);

  const roundPresentation = useMemo(
    () =>
      deriveRoundPresentation({
        actualCurrentEpoch,
        gridDisplayEpoch,
        visualEpoch,
        isRevealing,
        liveStateReady,
        timerReady,
        timeLeft,
        currentRoundEvidence,
        nowMs: roundNowMs,
      }),
    [
      actualCurrentEpoch,
      currentRoundEvidence,
      gridDisplayEpoch,
      isRevealing,
      liveStateReady,
      timeLeft,
      timerReady,
      visualEpoch,
      roundNowMs,
    ],
  );
  const isHubTab = !activeTab || activeTab === "hub";
  const isNonHubTab = Boolean(activeTab && activeTab !== "hub");
  const isDemoRoundActive = Boolean(demoRound);
  const demoDurationSec = Math.max(1, demoRound?.durationSec ?? 15);
  const showNumericTimer = isDemoRoundActive || roundPresentation.timerDisplay === "countdown";
  const epochHeadingLabel = isDemoRoundActive ? "Demo" : roundPresentation.epochHeading;
  const displayedEpoch = isDemoRoundActive ? String(demoRound!.round) : roundPresentation.epoch;
  const epochTextTone = isDemoRoundActive
    ? "text-amber-200"
    : roundPresentation.accent === "amber"
      ? "text-amber-200"
      : roundPresentation.accent === "danger"
        ? "text-rose-200"
        : roundPresentation.accent === "muted"
          ? "text-[#dfd4c3]"
          : "text-[#fff8ec]";
  const statusClass = isDemoRoundActive
    ? "text-amber-300"
    : roundPresentation.accent === "danger"
      ? "text-red-300"
      : roundPresentation.accent === "amber"
        ? "text-amber-300"
        : roundPresentation.accent === "muted"
          ? "text-[#cbbda9]"
          : "text-emerald-300";

  const epochDurationEta = epochDurationChange?.eta ?? null;
  const epochDurationEtaLabel = useMemo(() => {
    if (!epochDurationEta) return null;
    return `${UTC_HMS_FORMATTER.format(new Date(epochDurationEta * 1000))} UTC`;
  }, [epochDurationEta]);
  const epochBlocksEta = epochBlocksChange?.eta ?? null;
  const epochBlocksEtaLabel = useMemo(() => {
    if (!epochBlocksEta) return null;
    return `${UTC_HMS_FORMATTER.format(new Date(epochBlocksEta * 1000))} UTC`;
  }, [epochBlocksEta]);
  const showBlockCountdown =
    isDemoRoundActive ||
    (roundPresentation.timerMode === "blocks" &&
      roundPresentation.timerDisplay === "countdown" &&
      roundPresentation.blocksLeft !== null);
  const blocksLeftVal = isDemoRoundActive ? Math.max(0, demoRound!.timeLeft) : (roundPresentation.blocksLeft ?? 0);
  const totalBlocksVal = isDemoRoundActive ? demoDurationSec : roundPresentation.totalBlocks;
  const blockRangeTitle = isDemoRoundActive
    ? `Demo round #${demoRound!.round} (${blocksLeftVal} of ${demoDurationSec} blocks left)`
    : roundPresentation.currentBlock && roundPresentation.targetBlock
      ? `Block #${roundPresentation.currentBlock} -> #${roundPresentation.targetBlock}${
          totalBlocksVal !== null ? ` (${blocksLeftVal} of ${totalBlocksVal} blocks left)` : ""
        }`
      : roundPresentation.nextEpoch
        ? `Next round #${roundPresentation.nextEpoch}`
        : undefined;
  const blockToneColor = isDemoRoundActive
    ? demoRound!.isRevealing
      ? "text-amber-300"
      : blocksLeftVal <= 3
        ? "text-red-400"
        : blocksLeftVal <= 5
          ? "text-amber-300"
          : "text-[#f3f1ee]"
    : roundPresentation.accent === "danger"
      ? "text-red-300"
      : roundPresentation.accent === "amber" || roundPresentation.timerStalled
        ? "text-amber-300"
        : blocksLeftVal <= 1
          ? "text-red-400"
          : blocksLeftVal <= 3
            ? "text-amber-300"
            : "text-[#f3f1ee]";
  const handleLogout = useCallback(() => {
    void logout();
  }, [logout]);
  const handleCopyEmbeddedAddress = useCallback(() => {
    if (!embeddedWalletAddress) return;
    void navigator.clipboard
      .writeText(embeddedWalletAddress)
      .then(() => {
        if (mountedRef.current) {
          setEmbeddedAddressCopied(true);
        }
      })
      .catch(() => {});
  }, [embeddedWalletAddress]);
  const activeJackpotInfo = isDemoRoundActive ? DEMO_JACKPOT_INFO : jackpotInfo;
  const effectiveRolloverAmount = isDemoRoundActive ? 0 : rolloverAmount;
  const effectiveLiveStateReady = isDemoRoundActive ? true : liveStateReady;
  const effectiveColdBootDefaults = isDemoRoundActive ? false : coldBootDefaults;
  const mobileDisplayRollover =
    effectiveRolloverAmount > 0
      ? effectiveRolloverAmount
      : !effectiveLiveStateReady && effectiveColdBootDefaults && realTotalStaked > 0
        ? realTotalStaked
        : 0;
  const mobileTotalPoolDisplay = useMemo(
    () => formatCompactTokenDisplay(realTotalStaked, { decimals: 2 }),
    [realTotalStaked],
  );
  const mobileRolloverDisplay = useMemo(
    () => formatCompactTokenDisplay(mobileDisplayRollover, { decimals: 2 }),
    [mobileDisplayRollover],
  );

  const statusVisualKind: StatusMedallionKind = isDemoRoundActive
    ? demoRound!.isRevealing
      ? "sealing"
      : "mining"
    : roundPresentation.showSettlementIndicator
      ? roundPresentation.kind === "keeper-delayed" || roundPresentation.accent === "danger"
        ? "keeper"
        : "sealing"
      : roundPresentation.showMiningIndicator
        ? "mining"
        : "keeper";

  const statusVisualTone: StatusMedallionTone = isDemoRoundActive
    ? "amber"
    : roundPresentation.accent === "danger"
      ? "danger"
      : roundPresentation.accent === "amber"
        ? "amber"
        : roundPresentation.accent === "muted"
          ? "muted"
          : "emerald";

  const tensionNotifiedEpochRef = useRef<string | null>(null);
  const currentTensionEpochKey = isDemoRoundActive
    ? `demo:${demoRound?.round ?? 0}`
    : (displayedEpoch ?? null);
  const isFinalTenSeconds = isDemoRoundActive
    ? Boolean(demoRound && !demoRound.isRevealing && demoRound.timeLeft > 0 && demoRound.timeLeft <= 5)
    : Boolean(
        showBlockCountdown
          ? blocksLeftVal > 0 && blocksLeftVal <= 5
          : showNumericTimer && timeLeft > 0 && timeLeft <= 10,
      );

  useEffect(() => {
    if (!isFinalTenSeconds || !currentTensionEpochKey || !isPageVisible) return;
    if (tensionNotifiedEpochRef.current === currentTensionEpochKey) return;
    tensionNotifiedEpochRef.current = currentTensionEpochKey;
    dispatchKaelReaction({ kind: "tension" });
  }, [currentTensionEpochKey, isFinalTenSeconds, isPageVisible]);

  return (
    <>
      <PrivyModalStatusBridge onChange={handlePrivyModalStatusChange} />

      <header className="grid grid-cols-1 min-[900px]:grid-cols-12 gap-1.5 sm:gap-2.5 min-[900px]:gap-3 mb-2 sm:mb-2.5 items-stretch">
        {isHubTab && <h1 className="sr-only">LORE Mining Hub</h1>}
        <div className="min-[900px]:col-span-8 flex flex-col gap-1.5 sm:gap-2 min-w-0">
          <div className={isNonHubTab ? "max-[899px]:hidden" : undefined}>
            {activeJackpotInfo ? (
              <HeaderJackpots
                jackpotInfo={activeJackpotInfo}
                historyReady={hydrated}
                initialNowMs={initialNowMs}
                isPageVisible={isPageVisible}
                jackpotHistory={jackpotHistory}
                reducedMotion={reducedMotion}
              />
            ) : (
              <div
                data-testid="header-jackpots-skeleton"
                aria-hidden="true"
                className="grid grid-cols-2 gap-1.5 sm:gap-2.5"
              >
                {[UI_ASSETS.header.bannerForge, UI_ASSETS.header.bannerMoon].map((bannerSrc, idx) => (
                  <div
                    key={idx}
                    className="jackpot-vault-card relative overflow-visible border-0 bg-transparent"
                  >
                    <div className="pointer-events-none absolute inset-0 overflow-visible">
                      <RasterLayer src={bannerSrc} fit="fill" />
                    </div>
                    <div className="relative z-30 flex min-h-[2.45rem] items-center gap-2 px-2.5 py-1 sm:min-h-[5.25rem] sm:py-2 sm:pl-2.5 sm:pr-9">
                      <div className="hidden sm:block -my-3 -ml-2.5 h-[5rem] w-[5rem] shrink-0" />
                      <div className="flex min-w-0 flex-1 flex-col items-center gap-1">
                        <span className="h-3 w-20 sm:h-3.5 sm:w-24 animate-pulse rounded bg-[#f3ece1]/14" />
                        <span className="h-4 w-20 sm:h-5 sm:w-28 animate-pulse rounded bg-[#f3ece1]/18" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 min-[900px]:grid-cols-12 gap-1.5 sm:gap-2.5 items-stretch">
            {/* Unified Solid Carved Dark-Grey Stone Slab: Epoch + Volumetric 3D Crystals + Modern Status Medallion */}
            <div className="hud-glass relative min-[900px]:col-span-7 min-[900px]:min-h-[5.25rem] flex flex-col justify-between border-0 bg-transparent overflow-visible drop-shadow-[0_8px_14px_rgba(0,0,0,0.68)]">
              <RasterLayer src={UI_ASSETS.header.panelStone} fit="fill" />
              <div className={`relative z-10 grid grid-cols-[4.15rem_minmax(0,1fr)_4.35rem] sm:grid-cols-[4.55rem_minmax(0,1fr)_4.65rem] items-center px-2.5 py-1.5 sm:px-3.5 sm:py-2 ${showWinsTicker ? "shrink-0" : "flex-1"}`}>
                {/* LEFT - Epoch carved directly on stone */}
                <div className="relative flex min-w-0 flex-col items-center justify-center pr-2 pl-1">
                  <div className="lore-display text-[11px] font-semibold tracking-[0.04em] text-[#d7c8b2] leading-none mb-1">
                    {epochHeadingLabel}
                  </div>
                  <span
                    key={isDemoRoundActive ? `demo:${displayedEpoch ?? ""}` : `${roundPresentation.kind}:${roundPresentation.epoch ?? ""}`}
                    data-testid="header-epoch-value"
                    className={`lore-hud-number lore-stone-text max-w-full truncate whitespace-nowrap text-center text-[19px] sm:text-[21px] font-bold leading-none ${epochTextTone}`}
                    title={
                      displayedEpoch
                        ? `${epochHeadingLabel} #${displayedEpoch}`
                        : roundPresentation.statusDescription
                    }
                  >
                    {displayedEpoch ? `#${displayedEpoch}` : "Sync"}
                  </span>
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute right-0 top-1 bottom-1 w-px bg-gradient-to-b from-transparent via-[#9b7c4c]/55 to-transparent"
                  />
                </div>

                {/* CENTER - Block / Timer Countdown (gold-framed crystalline energy fuse bar) */}
                <div className="flex flex-col items-center justify-center px-1.5 min-w-0">
                  {showBlockCountdown ? (
                    <div className="flex w-full items-center justify-center gap-2 sm:gap-2.5 px-0.5" data-testid="header-blocks-countdown">
                      <div
                        className="flex shrink-0 flex-col items-start justify-center"
                        title={blockRangeTitle}
                      >
                        <span className="lore-display text-[11px] font-semibold tracking-[0.03em] text-[#d7c8b2] leading-none mb-1">
                          {isDemoRoundActive ? "Blocks left" : roundPresentation.timerHeading}
                        </span>
                        <span
                          className={`lore-nums lore-stone-text inline-flex items-baseline gap-0.5 text-[17px] sm:text-[19px] font-bold leading-none tabular-nums ${blockToneColor}`}
                          title={blockRangeTitle}
                        >
                          {isDemoRoundActive ? (
                            demoRound!.isRevealing ? (
                              <>
                                <span>0</span>
                                <span className="text-[13px] font-semibold text-[#cbbda9]">/ {demoDurationSec}</span>
                              </>
                            ) : (
                              <>
                                <span>{blocksLeftVal}</span>
                                <span className="text-[13px] font-semibold text-[#cbbda9]">/ {demoDurationSec}</span>
                              </>
                            )
                          ) : roundPresentation.phase === "countdown-zero" ? (
                            <>
                              <span>0</span>
                              <span className="text-[13px] font-semibold text-[#cbbda9]">
                                {totalBlocksVal !== null ? `/ ${totalBlocksVal}` : "blk"}
                              </span>
                            </>
                          ) : (
                            <>
                              <span>{blocksLeftVal}</span>
                              <span className="text-[13px] font-semibold text-[#cbbda9]">
                                {totalBlocksVal !== null ? `/ ${totalBlocksVal}` : blocksLeftVal === 1 ? "blk" : "blks"}
                              </span>
                            </>
                          )}
                        </span>
                      </div>
                      <CrystalFuseTimerBar
                        remaining={blocksLeftVal}
                        total={totalBlocksVal}
                        isSealing={isDemoRoundActive ? demoRound!.isRevealing : roundPresentation.phase === "countdown-zero"}
                        reducedMotion={reducedMotion}
                        isPageVisible={isPageVisible}
                        title={blockRangeTitle}
                      />
                    </div>
                  ) : (
                    <>
                      <div
                        className="max-w-full truncate px-1 text-xs font-medium text-[#d7c8b2] mb-0.5"
                        title={roundPresentation.nextEpoch ? `Next round #${roundPresentation.nextEpoch}` : undefined}
                      >
                        {roundPresentation.timerHeading}
                      </div>
                      <div
                        className={`lore-nums w-[5.75rem] h-[1.5rem] flex items-center justify-center font-black leading-none tabular-nums transition-colors duration-200 ${
                          roundPresentation.accent === "danger"
                            ? "text-red-300"
                            : roundPresentation.accent === "amber"
                              ? "text-amber-300"
                              : !showNumericTimer
                                ? "text-[#cbbda9]"
                                : roundPresentation.timerStalled
                                  ? "text-amber-300"
                                  : timeLeft <= 10
                                    ? "text-red-400"
                                    : "text-[#f3f1ee]"
                        }`}
                      >
                        {showNumericTimer ? (
                          <span className="lore-hud-number text-[1.35rem]">{formatTime(timeLeft)}</span>
                        ) : (
                          <span className="lore-hud-number text-[1.35rem]">--:--</span>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {/* RIGHT - Modern Animated Medallion + Status */}
                <div className="relative flex min-h-10 sm:min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 pl-2 pr-1 py-0.5">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-0 top-1 bottom-1 w-px bg-gradient-to-b from-transparent via-[#9b7c4c]/55 to-transparent"
                  />
                  <RoundStatusMedallion
                    kind={statusVisualKind}
                    tone={statusVisualTone}
                    animate={hydrated && !reducedMotion && isPageVisible}
                  />
                  {isDemoRoundActive ? (
                    <span
                      aria-live="polite"
                      aria-atomic="true"
                      className="max-w-full whitespace-normal px-0.5 text-center text-[11px] font-bold leading-tight text-amber-300"
                      title="Practice mode with virtual LINEA"
                    >
                      {demoRound!.isRevealing ? "Revealing" : "Practice"}
                    </span>
                  ) : (
                    <span
                      aria-live="polite"
                      aria-atomic="true"
                      className={`max-w-full whitespace-normal px-0.5 text-center text-[11px] font-bold leading-tight ${statusClass}`}
                      title={roundPresentation.statusDescription}
                    >
                      {roundPresentation.statusLabel}
                    </span>
                  )}
                </div>
              </div>

              {!isNonHubTab && (
                <div
                  data-testid="header-mobile-pool-strip"
                  className="relative z-10 flex items-center justify-between gap-2 border-t border-[#454a54]/45 px-3 py-1 text-xs sm:hidden"
                >
                  <span className="lore-display text-[11px] font-semibold tracking-[0.03em] text-[#dfd4c3]">
                    Total pool
                  </span>
                  <div className="flex min-w-0 items-baseline gap-1.5">
                    {effectiveLiveStateReady || effectiveColdBootDefaults ? (
                      <span
                        className="lore-hud-number lore-stone-text truncate text-[13px] font-bold text-[#fff8ec]"
                        title={`${mobileTotalPoolDisplay.full} LINEA`}
                      >
                        <OdometerNumber
                          value={mobileTotalPoolDisplay.compact}
                          tone="gold"
                          reducedMotion={reducedMotion}
                        />{" "}
                        <span className="lore-display text-[11px] font-bold text-amber-200">LINEA</span>
                      </span>
                    ) : (
                      <span className="inline-block h-3.5 w-16 animate-pulse rounded bg-white/10" />
                    )}
                    {mobileDisplayRollover > 0 && (
                      <span
                        className="lore-hud-number shrink-0 text-[11px] font-bold text-emerald-300"
                        title={`Rollover +${mobileRolloverDisplay.full} LINEA`}
                      >
                        +{mobileRolloverDisplay.compact} rollover
                      </span>
                    )}
                  </div>
                </div>
              )}

              {epochDurationChange && (
                <div className="border-t border-[#454a54]/45 bg-[#1b1d21]/75 px-2 py-1">
                  <div className="px-1 text-center text-xs font-medium leading-tight text-amber-200">
                    Duration scheduled: {epochDurationChange.current ?? "?"}s {"->"} {epochDurationChange.next}s
                    {epochDurationChange.effectiveFromEpoch ? ` from #${epochDurationChange.effectiveFromEpoch}` : ""}
                    {epochDurationEtaLabel ? ` (ETA ${epochDurationEtaLabel})` : ""}
                  </div>
                </div>
              )}

              {epochBlocksChange && (
                <div className="border-t border-[#454a54]/45 bg-[#1b1d21]/75 px-2 py-1">
                  <div className="px-1 text-center text-xs font-medium leading-tight text-amber-200">
                    Round length scheduled: {epochBlocksChange.current ?? "?"} {"->"} {epochBlocksChange.next} blocks
                    {epochBlocksEtaLabel ? ` (ETA ${epochBlocksEtaLabel})` : ""}
                  </div>
                </div>
              )}

              {showWinsTicker && (
                <div className="flex min-h-[1.9rem] items-center border-t border-[#454a54]/45 pl-3.5 pr-2">
                  <WinsTicker wins={recentWins} reducedMotion={reducedMotion} />
                </div>
              )}
            </div>

            <HeaderPoolChart
              className={isNonHubTab ? "max-[899px]:hidden" : "max-[639px]:hidden"}
              coldBootDefaults={isDemoRoundActive ? false : coldBootDefaults}
              hideMuteButton
              hydrated={hydrated}
              isPageVisible={isPageVisible}
              linePath={linePath}
              liveStateReady={isDemoRoundActive ? true : liveStateReady}
              muted={muted}
              onToggleMute={onToggleMute}
              realTotalStaked={realTotalStaked}
              reducedMotion={reducedMotion}
              rolloverAmount={isDemoRoundActive ? 0 : rolloverAmount}
              visualEpoch={isDemoRoundActive ? `demo-${demoRound!.round}` : visualEpoch}
            />
          </div>
        </div>

        <HeaderWalletCard
          authenticated={authenticated}
          loginState={privyLogin.uiState}
          embeddedWalletAddress={embeddedWalletAddress}
          embeddedWalletSyncing={embeddedWalletSyncing}
          embeddedAddressCopied={embeddedAddressCopied}
          onCopyEmbeddedAddress={handleCopyEmbeddedAddress}
          onLogin={privyLogin.requestLogin}
          onLogout={handleLogout}
          onOpenWalletSettings={onOpenWalletSettings}
          privyEthBalance={privyEthBalance}
          privyEthBalanceStatus={privyEthBalanceStatus}
          privyTokenBalance={privyTokenBalance}
          privyTokenBalanceStatus={privyTokenBalanceStatus}
          muted={muted}
          onToggleMute={onToggleMute}
        />
      </header>
    </>
  );
});

const CrystalFuseTimerBar = React.memo(function CrystalFuseTimerBar({
  remaining,
  total,
  isSealing,
  reducedMotion,
  isPageVisible = true,
  title,
}: {
  remaining: number;
  total: number | null;
  isSealing: boolean;
  reducedMotion: boolean;
  isPageVisible?: boolean;
  title?: string;
}) {
  const safeTotal = total !== null && total > 0 ? total : Math.max(10, remaining);
  const discreteRatio = isSealing ? 0 : Math.min(1, Math.max(0, remaining / safeTotal));

  // Direct DOM-ref 60fps burn (ZERO React setState per animation frame!)
  const smoothRatioRef = useRef(discreteRatio);
  const lastRemainingRef = useRef(remaining);
  const lastTickTimeRef = useRef<number>(0);
  const cadenceMsRef = useRef<number>(1000);
  const litClipRef = useRef<HTMLDivElement | null>(null);
  const shimmerClipRef = useRef<HTMLDivElement | null>(null);
  const frontierRef = useRef<HTMLDivElement | null>(null);
  const frontierGlowLineRef = useRef<SVGLineElement | null>(null);
  const frontierCoreLineRef = useRef<SVGLineElement | null>(null);

  const [isUrgent, setIsUrgent] = useState(() => !isSealing && discreteRatio > 0 && discreteRatio <= 0.28);
  const urgentRef = useRef(isUrgent);

  const applyRatioToDom = useCallback((ratioVal: number, sealing: boolean) => {
    const active = !sealing && ratioVal > 0.002;
    const [seamTop, seamBot] = interpolateTimerSeam(ratioVal);
    const clipPath = !active
      ? `polygon(0% 0%, ${TIMER_BAR_LEFT_EDGE[0]}% 0%, ${TIMER_BAR_LEFT_EDGE[1]}% 100%, 0% 100%)`
      : ratioVal >= 0.998
        ? "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)"
        : `polygon(0% 0%, ${seamTop}% 0%, ${seamBot}% 100%, 0% 100%)`;

    const edgeXTop = Number((seamTop + (seamBot - seamTop) * 0.18).toFixed(2));
    const edgeXBot = Number((seamTop + (seamBot - seamTop) * 0.82).toFixed(2));
    const leftInnerTop = Number(
      (TIMER_BAR_LEFT_EDGE[0] + (TIMER_BAR_LEFT_EDGE[1] - TIMER_BAR_LEFT_EDGE[0]) * 0.18).toFixed(2),
    );
    const leftInnerBot = Number(
      (TIMER_BAR_LEFT_EDGE[0] + (TIMER_BAR_LEFT_EDGE[1] - TIMER_BAR_LEFT_EDGE[0]) * 0.82).toFixed(2),
    );
    const rightInnerTop =
      ratioVal >= 0.998
        ? Number((TIMER_BAR_RIGHT_EDGE[0] + (TIMER_BAR_RIGHT_EDGE[1] - TIMER_BAR_RIGHT_EDGE[0]) * 0.18).toFixed(2))
        : edgeXTop;
    const rightInnerBot =
      ratioVal >= 0.998
        ? Number((TIMER_BAR_RIGHT_EDGE[0] + (TIMER_BAR_RIGHT_EDGE[1] - TIMER_BAR_RIGHT_EDGE[0]) * 0.82).toFixed(2))
        : edgeXBot;
    const shimmerClipPath = `polygon(${leftInnerTop}% 20%, ${rightInnerTop}% 20%, ${rightInnerBot}% 80%, ${leftInnerBot}% 80%)`;
    const seamSlantDx = String(Number((edgeXBot - edgeXTop).toFixed(2)));

    if (litClipRef.current) {
      litClipRef.current.style.clipPath = clipPath;
      litClipRef.current.style.opacity = active ? "1" : "0";
    }
    if (shimmerClipRef.current) {
      shimmerClipRef.current.style.clipPath = shimmerClipPath;
    }
    if (frontierRef.current) {
      const showFrontier = !sealing && ratioVal > 0.015 && ratioVal < 0.992;
      frontierRef.current.style.opacity = showFrontier ? "1" : "0";
      if (showFrontier) {
        frontierRef.current.style.transform = `translate3d(${edgeXTop}%, 0, 0)`;
        frontierGlowLineRef.current?.setAttribute("x2", seamSlantDx);
        frontierCoreLineRef.current?.setAttribute("x2", seamSlantDx);
      }
    }

    const nextUrgent = !sealing && ratioVal > 0 && ratioVal <= 0.28;
    if (nextUrgent !== urgentRef.current) {
      urgentRef.current = nextUrgent;
      setIsUrgent(nextUrgent);
    }
  }, []);

  useEffect(() => {
    if (reducedMotion || !isPageVisible || isSealing || remaining <= 0) {
      smoothRatioRef.current = discreteRatio;
      lastRemainingRef.current = remaining;
      applyRatioToDom(discreteRatio, isSealing);
      return;
    }

    const now = performance.now();
    const prevRem = lastRemainingRef.current;
    const isNewRoundReset = remaining > prevRem + 1 || discreteRatio > smoothRatioRef.current + 0.08;

    if (prevRem > remaining && lastTickTimeRef.current > 0) {
      const elapsed = now - lastTickTimeRef.current;
      const perUnit = elapsed / Math.max(1, prevRem - remaining);
      if (perUnit >= 650 && perUnit <= 2800) {
        cadenceMsRef.current = cadenceMsRef.current * 0.45 + perUnit * 0.55;
      }
    }
    lastRemainingRef.current = remaining;
    lastTickTimeRef.current = now;

    const startRatio = isNewRoundReset
      ? discreteRatio
      : Math.min(discreteRatio, Math.max(smoothRatioRef.current, discreteRatio - 1 / safeTotal));
    const endRatio = Math.max(0, (remaining - 1) / safeTotal);
    const spanMs = Math.max(700, Math.min(2600, cadenceMsRef.current));

    smoothRatioRef.current = startRatio;
    applyRatioToDom(startRatio, false);

    let rafId = 0;
    const step = (ts: number) => {
      const t = Math.min(1, Math.max(0, (ts - now) / spanMs));
      const next = startRatio + (endRatio - startRatio) * t;
      smoothRatioRef.current = next;
      applyRatioToDom(next, false);
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      }
    };
    rafId = requestAnimationFrame(step);

    return () => cancelAnimationFrame(rafId);
  }, [remaining, safeTotal, discreteRatio, isSealing, reducedMotion, isPageVisible, applyRatioToDom]);

  const initialRatio = reducedMotion || isSealing ? discreteRatio : smoothRatioRef.current;
  const isActive = !isSealing && initialRatio > 0.002;
  const [seamTop, seamBot] = interpolateTimerSeam(initialRatio);
  const initialClipPath = !isActive
    ? `polygon(0% 0%, ${TIMER_BAR_LEFT_EDGE[0]}% 0%, ${TIMER_BAR_LEFT_EDGE[1]}% 100%, 0% 100%)`
    : initialRatio >= 0.998
      ? "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)"
      : `polygon(0% 0%, ${seamTop}% 0%, ${seamBot}% 100%, 0% 100%)`;

  const activeSpriteSrc = isUrgent ? UI_ASSETS.header.timerBarUrgent : UI_ASSETS.header.timerBarLit;
  const edgeXTop = Number((seamTop + (seamBot - seamTop) * 0.18).toFixed(2));
  const edgeXBot = Number((seamTop + (seamBot - seamTop) * 0.82).toFixed(2));
  const leftInnerTop = Number(
    (TIMER_BAR_LEFT_EDGE[0] + (TIMER_BAR_LEFT_EDGE[1] - TIMER_BAR_LEFT_EDGE[0]) * 0.18).toFixed(2),
  );
  const leftInnerBot = Number(
    (TIMER_BAR_LEFT_EDGE[0] + (TIMER_BAR_LEFT_EDGE[1] - TIMER_BAR_LEFT_EDGE[0]) * 0.82).toFixed(2),
  );
  const rightInnerTop =
    initialRatio >= 0.998
      ? Number((TIMER_BAR_RIGHT_EDGE[0] + (TIMER_BAR_RIGHT_EDGE[1] - TIMER_BAR_RIGHT_EDGE[0]) * 0.18).toFixed(2))
      : edgeXTop;
  const rightInnerBot =
    initialRatio >= 0.998
      ? Number((TIMER_BAR_RIGHT_EDGE[0] + (TIMER_BAR_RIGHT_EDGE[1] - TIMER_BAR_RIGHT_EDGE[0]) * 0.82).toFixed(2))
      : edgeXBot;
  const initialShimmerClip = `polygon(${leftInnerTop}% 20%, ${rightInnerTop}% 20%, ${rightInnerBot}% 80%, ${leftInnerBot}% 80%)`;
  const seamSlantDx = Number((edgeXBot - edgeXTop).toFixed(2));
  const showInitialFrontier = !isSealing && initialRatio > 0.015 && initialRatio < 0.992;

  return (
    <div
      className="relative flex min-w-0 flex-1 items-center pl-0.5 pr-1"
      aria-hidden="true"
      title={title}
    >
      <div className="relative aspect-[640/104] w-full max-w-[23.5rem] max-h-[2.55rem] select-none overflow-visible">
        <RasterLayer
          src={UI_ASSETS.header.timerBarEmpty}
          fit="fill"
          className={isSealing && !reducedMotion ? "animate-pulse" : undefined}
        />

        <div
          ref={litClipRef}
          className="pointer-events-none absolute inset-0 overflow-hidden"
          style={{ clipPath: initialClipPath, opacity: isActive ? 1 : 0 }}
        >
          <RasterLayer src={activeSpriteSrc} fit="fill" />
        </div>

        {!reducedMotion && isPageVisible && isActive && !isSealing && (
          <div
            ref={shimmerClipRef}
            className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
            style={{ clipPath: initialShimmerClip }}
          >
            <div
              className="lore-timer-shimmer pointer-events-none absolute inset-y-[18%] -left-1/3 w-1/3"
              style={{
                background: isUrgent
                  ? "linear-gradient(108deg, transparent 0%, rgba(255,247,196,0.34) 48%, rgba(255,255,255,0.48) 52%, transparent 100%)"
                  : "linear-gradient(108deg, transparent 0%, rgba(207,250,254,0.28) 48%, rgba(255,255,255,0.44) 52%, transparent 100%)",
              }}
            />
          </div>
        )}

        <div
          ref={frontierRef}
          className="pointer-events-none absolute inset-0 z-20"
          style={{
            opacity: showInitialFrontier ? 1 : 0,
            transform: `translate3d(${edgeXTop}%, 0, 0)`,
          }}
        >
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="h-full w-full overflow-visible"
          >
            <line
              ref={frontierGlowLineRef}
              x1={0}
              x2={seamSlantDx}
              y1="18"
              y2="82"
              stroke={isUrgent ? "#fbbf24" : "#38e8ff"}
              strokeWidth="4.5"
              strokeOpacity="0.38"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            <line
              ref={frontierCoreLineRef}
              x1={0}
              x2={seamSlantDx}
              y1="18"
              y2="82"
              stroke={isUrgent ? "#fef3c7" : "#d6fcff"}
              strokeWidth="1.25"
              strokeOpacity="0.82"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </div>
      </div>
    </div>
  );
});

type StatusMedallionKind = "mining" | "sealing" | "keeper";
type StatusMedallionTone = "emerald" | "amber" | "danger" | "muted";

const MEDALLION_PULSE_ANIMATE: Record<StatusMedallionKind, { scale: number[] }> = {
  sealing: { scale: [1, 1.06, 1] },
  mining: { scale: [1, 1.04, 1] },
  keeper: { scale: [1, 1.03, 1] },
};
const MEDALLION_PULSE_TRANSITION = {
  sealing: { duration: 1.5, repeat: Infinity, ease: "easeInOut" as const },
  default: { duration: 2.3, repeat: Infinity, ease: "easeInOut" as const },
};
const MEDALLION_ORBIT_ANIMATE = { rotate: 360 } as const;
const MEDALLION_ORBIT_TRANSITION = {
  sealing: { duration: 3.2, repeat: Infinity, ease: "linear" as const },
  default: { duration: 6.5, repeat: Infinity, ease: "linear" as const },
};

const RoundStatusMedallion = React.memo(function RoundStatusMedallion({
  kind,
  tone,
  animate,
}: {
  kind: StatusMedallionKind;
  tone: StatusMedallionTone;
  animate: boolean;
}) {
  const spriteSrc =
    kind === "mining"
      ? UI_ASSETS.header.statusMining
      : kind === "sealing"
        ? UI_ASSETS.header.statusSealing
        : UI_ASSETS.header.statusKeeper;

  const ringClass =
    tone === "danger"
      ? "border-red-400/55 bg-[#2a1518]/85 shadow-[0_0_10px_rgba(248,113,113,0.38)]"
      : tone === "amber"
        ? "border-amber-300/55 bg-[#261e13]/85 shadow-[0_0_10px_rgba(251,191,36,0.36)]"
        : tone === "muted"
          ? "border-[#454a54]/60 bg-[#1b1d21]/90"
          : "border-emerald-400/50 bg-[#14231e]/85 shadow-[0_0_10px_rgba(52,211,153,0.38)]";

  const orbitAccentClass =
    tone === "danger"
      ? "border-t-red-300/80 border-r-amber-300/40"
      : tone === "amber"
        ? "border-t-amber-200/85 border-r-amber-400/45"
        : tone === "muted"
          ? "border-t-[#9ca3af]/45 border-r-transparent"
          : "border-t-emerald-300/85 border-r-cyan-300/50";

  const iconFallback = (
    <StatusMedallionVectorFallback kind={kind} tone={tone} />
  );

  if (!animate) {
    return (
      <div
        aria-hidden="true"
        className={`relative flex h-7 w-7 sm:h-7.5 sm:w-7.5 shrink-0 items-center justify-center rounded-full border ${ringClass}`}
      >
        <RasterIcon
          src={spriteSrc}
          alt=""
          className="h-6 w-6 sm:h-6.5 sm:w-6.5 object-contain drop-shadow-[0_2px_4px_rgba(0,0,0,0.7)]"
          fallback={iconFallback}
        />
      </div>
    );
  }

  return (
    <m.div
      aria-hidden="true"
      animate={MEDALLION_PULSE_ANIMATE[kind]}
      transition={kind === "sealing" ? MEDALLION_PULSE_TRANSITION.sealing : MEDALLION_PULSE_TRANSITION.default}
      className={`relative flex h-7 w-7 sm:h-7.5 sm:w-7.5 shrink-0 items-center justify-center rounded-full border ${ringClass}`}
    >
      <m.span
        aria-hidden="true"
        animate={MEDALLION_ORBIT_ANIMATE}
        transition={kind === "sealing" ? MEDALLION_ORBIT_TRANSITION.sealing : MEDALLION_ORBIT_TRANSITION.default}
        className={`pointer-events-none absolute -inset-0.5 rounded-full border border-transparent ${orbitAccentClass}`}
      />
      <RasterIcon
        src={spriteSrc}
        alt=""
        className="relative z-10 h-6 w-6 sm:h-6.5 sm:w-6.5 object-contain drop-shadow-[0_2px_4px_rgba(0,0,0,0.7)]"
        fallback={iconFallback}
      />
    </m.div>
  );
});

function StatusMedallionVectorFallback({
  kind,
  tone,
}: {
  kind: StatusMedallionKind;
  tone: StatusMedallionTone;
}) {
  const colorClass =
    tone === "danger"
      ? "text-red-300"
      : tone === "amber"
        ? "text-amber-300"
        : tone === "muted"
          ? "text-[#cbbda9]"
          : "text-emerald-300";

  if (kind === "sealing") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`h-4 w-4 ${colorClass}`}>
        <path d="M7 4h10M7 20h10M8 4c0 4 4 5.5 4 8s-4 4-4 8M16 4c0 4-4 5.5-4 8s4 4 4 8" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="12" cy="12" r="1.5" fill="currentColor" className="text-amber-300" />
      </svg>
    );
  }

  if (kind === "keeper") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`h-4 w-4 ${colorClass}`}>
        <circle cx="12" cy="12" r="7.5" stroke="currentColor" strokeWidth="1.8" />
        <path d="M12 8v4.5l3 1.8" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`h-4 w-4 ${colorClass}`}>
      <path d="M5 19L15.5 8.5M9 4.5a10.5 10.5 0 0110.5 10.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 4.5L19.5 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="text-amber-300" />
      <path d="M16.5 17.5L19 15l2.5 2.5L19 20l-2.5-2.5z" fill="currentColor" className="text-cyan-300" />
    </svg>
  );
}

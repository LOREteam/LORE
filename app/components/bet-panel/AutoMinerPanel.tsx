"use client";

import React from "react";
import { formatUnits } from "viem";
import type { AutoMinePhase } from "../../hooks/useMining.types";
import type { RecentWin } from "../../hooks/useRecentWins";
import { GRID_SIZE } from "../../lib/constants";
import { commitAutoMinerIntegerDraft } from "../../hooks/useAutoMinerForm";
import { formatHubCompactAmount } from "../../lib/hubNumbers";
import { requestWalletLogin } from "../../lib/walletLoginRequest";
import { cn } from "../../lib/cn";
import { VaultCompactBar, type BatchAndVaultViewProps } from "../BatchOrderPanel";
import { UiButton } from "../ui/UiButton";
import { uiTokens } from "../ui/tokens";
import { UI_ASSETS } from "../../../config/uiAssets";
import { RasterLayer } from "../ui/RasterAsset";
import {
  ACTION_BUTTON_CLASS,
  AUTO_MINER_ROUND_PRESETS,
  AUTO_MINER_SLIDER_MAX_ROUNDS,
  AUTO_MINER_TILE_PRESETS,
  type AutoMinerFormState,
  BTN_STONE_PRIMARY_SRC,
  BTN_STONE_RED_SRC,
  type BetPanelTileView,
  PANEL_CARD_CLASS,
  PANEL_TITLE,
  PANEL_TITLEBAR_CLASS,
  READOUT_BAR_CLASS,
  READOUT_LABEL_CLASS,
  READOUT_VALUE_CLASS,
  SmallInput,
  type WalletCta,
  cyclesToSliderStep,
  deriveAutoMinerAction,
  deriveWalletCta,
  formatPanelNumber,
  getAutoMinePhaseMeta,
  getStoneCtaPresentation,
  sliderStepToCycles,
} from "./betPanelHelpers";

export interface AutoMinerProps {
  form: AutoMinerFormState;
  autoMinePhase: AutoMinePhase;
  isAutoMining: boolean;
  isPending: boolean;
  isRevealing: boolean;
  coldBootDefaults?: boolean;
  demoMode?: boolean;
  liveStateReady?: boolean;
  readOnlyReason?: string | null;
  autoMineProgress?: string | null;
  walletAuthenticated?: boolean;
  walletConnected: boolean;
  embeddedWalletSyncing?: boolean;
  walletSetupCreating?: boolean;
  lowEthForGas?: boolean;
  chatOpen?: boolean;
  mobileActionDocked?: boolean;
  hideHeaderTitle?: boolean;
  recentWins?: RecentWin[];
  walletAddress?: string | null;
  tileViewData?: BetPanelTileView[];
  vaultProps?: BatchAndVaultViewProps | null;
  walletBalanceWei?: bigint | null;
  onToggle: (betStr: string, blocks: number, rounds: number) => void;
  onWalletSetup?: () => void;
  onSwitchToManual?: () => void;
}

export type DispatchAutoWalletCtaFn = (
  walletCta: WalletCta,
  onWalletSetup: (() => void) | undefined,
  onReady: () => void,
) => void;

export interface AutoMinerPanelBodyProps extends AutoMinerProps {
  onDispatchWalletCta: DispatchAutoWalletCtaFn;
  primaryCtaDockHiddenClass?: string | false;
}

export const AutoMinerPanelBody = React.memo(function AutoMinerPanelBody({
  form,
  autoMinePhase,
  isAutoMining,
  isPending,
  coldBootDefaults = false,
  demoMode = false,
  liveStateReady = true,
  readOnlyReason = null,
  autoMineProgress,
  walletAuthenticated = false,
  walletConnected,
  embeddedWalletSyncing = false,
  walletSetupCreating = false,
  lowEthForGas,
  chatOpen = false,
  hideHeaderTitle = false,
  onDispatchWalletCta,
  primaryCtaDockHiddenClass = false,
  onSwitchToManual,
  recentWins = [],
  walletAddress = null,
  tileViewData,
  vaultProps = null,
  walletBalanceWei = null,
  onToggle,
  onWalletSetup,
}: AutoMinerPanelBodyProps) {
  const {
    betSize,
    setBetSize,
    targets,
    cycles,
    displayBetSize,
    displayTargets,
    displayCycles,
    totalCost,
    betSizeError,
    balance,
    insufficientBalance,
    disabledReason,
    isDisabled,
    handleTargetsChange,
    handleCyclesChange,
  } = form;
  const committedTargetsForStart = () =>
    commitAutoMinerIntegerDraft(form.targetsInput ?? String(targets), 1, GRID_SIZE);
  const committedCyclesForStart = () =>
    commitAutoMinerIntegerDraft(form.cyclesInput ?? String(cycles), 1, AUTO_MINER_SLIDER_MAX_ROUNDS);

  void chatOpen;
  const compact = isAutoMining;
  const phaseMeta = getAutoMinePhaseMeta(autoMinePhase);
  const phaseProgressText = autoMineProgress ?? phaseMeta.defaultProgress;
  const showAutoMineProgress = Boolean(phaseProgressText) && (
    isAutoMining ||
    autoMinePhase === "retry-wait" ||
    autoMinePhase === "session-expired"
  );
  const compactProgressMatch = phaseProgressText?.match(/^(\d+)\s*\/\s*(\d+)\s*-\s*(.+)$/i);
  const compactProgressCurrent = compactProgressMatch ? Number(compactProgressMatch[1]) : null;
  const compactProgressTotal = compactProgressMatch ? Number(compactProgressMatch[2]) : null;
  const compactProgressDetail = compactProgressMatch ? compactProgressMatch[3] : phaseProgressText;
  const autoReinvestEnabled = Boolean(form.autoReinvest);
  const effectiveRequiredCost =
    autoReinvestEnabled && typeof form.requiredStartCost === "number"
      ? form.requiredStartCost
      : totalCost;
  const effectiveAvailBalance = React.useMemo(() => {
    if (autoReinvestEnabled && typeof form.effectiveBalanceWei === "bigint") {
      const parsed = Number.parseFloat(formatUnits(form.effectiveBalanceWei, 18));
      if (Number.isFinite(parsed)) return parsed;
    }
    return balance;
  }, [autoReinvestEnabled, balance, form.effectiveBalanceWei]);
  const lineaDeficit =
    insufficientBalance && effectiveAvailBalance !== null
      ? Math.max(0, effectiveRequiredCost - effectiveAvailBalance)
      : 0;
  const displayCycleCount = Math.max(1, Number(displayCycles) || 1);
  const totalCostDisplay = formatPanelNumber(totalCost, 2, "0.00");
  const requiredCostDisplay = formatPanelNumber(effectiveRequiredCost, 2, "0.00");
  const totalCostWholeDisplay = formatPanelNumber(totalCost, 0, "0");
  const costPerRoundDisplay = formatPanelNumber(totalCost / displayCycleCount, 2, "0.00");
  const totalCostCompact = formatHubCompactAmount(totalCostDisplay);
  const totalCostWholeCompact = formatHubCompactAmount(totalCostWholeDisplay);
  const costPerRoundCompact = formatHubCompactAmount(costPerRoundDisplay);
  const balanceDisplay = formatPanelNumber(effectiveAvailBalance, 2, "0.00");
  const lineaDeficitDisplay = formatPanelNumber(lineaDeficit, 2, "0.00");
  const autoAction = deriveAutoMinerAction({
    autoMinePhase,
    coldBootDefaults,
    demoMode,
    isAutoMining,
    isDisabled,
    isPending,
    liveStateReady,
    lowEthForGas,
    readOnlyReason,
    walletAuthenticated,
    walletConnected,
    embeddedWalletSyncing,
    walletSetupCreating,
  });
  const walletCta = deriveWalletCta({ walletConnected, walletAuthenticated, embeddedWalletSyncing, walletSetupCreating });
  const autoMinerStatusText =
    demoMode && !isAutoMining
      ? "Auto-Miner requires a live wallet (switch to Manual for Demo bets)"
      : !liveStateReady && !coldBootDefaults
        ? "Waiting for live epoch sync"
        : lowEthForGas
          ? "Top up ETH in the Privy wallet for gas"
        : null;
  const autoMinerAnnouncement = autoMinePhase !== "idle"
    ? `Auto-miner ${phaseMeta.label}. ${phaseMeta.detail ?? ""}`
    : autoMinerStatusText ?? "";
  const autoButtonDescriptionId =
    autoAction.disabled && disabledReason && !isAutoMining ? "auto-miner-disabled-reason" : undefined;
  const handleAutoActionClick = () => {
    if (isAutoMining) {
      onToggle(betSize, targets, cycles);
      return;
    }
    if (autoMinePhase === "session-expired") {
      requestWalletLogin();
      return;
    }
    if (demoMode) return;
    onDispatchWalletCta(walletCta, onWalletSetup, () => {
      form.handleTargetsBlur?.();
      form.handleCyclesBlur?.();
      onToggle(betSize, committedTargetsForStart(), committedCyclesForStart());
    });
  };

  const vaultDisplay = React.useMemo(() => {
    if (!vaultProps || typeof vaultProps.vaultBalanceWei !== "bigint") return null;
    const parsed = Number.parseFloat(formatUnits(vaultProps.vaultBalanceWei, 18));
    return Number.isFinite(parsed) ? formatPanelNumber(parsed, 2, "0.00") : null;
  }, [vaultProps]);
  const walletOnlyDisplay = React.useMemo(() => {
    if (typeof walletBalanceWei !== "bigint") return null;
    const parsed = Number.parseFloat(formatUnits(walletBalanceWei, 18));
    return Number.isFinite(parsed) ? formatPanelNumber(parsed, 2, "0.00") : null;
  }, [walletBalanceWei]);

  const autoStoneCta = getStoneCtaPresentation({
    variant: autoAction.variant,
    disabled: autoAction.disabled,
  });

  const sliderDisabled = demoMode || Boolean(readOnlyReason) || isPending || isAutoMining;
  const targetsClamped = Math.min(GRID_SIZE, Math.max(1, Number(displayTargets) || 1));
  const cyclesSliderClamped = cyclesToSliderStep(Number(displayCycles) || 1);
  const targetsRatio = Math.min(1, Math.max(0, (targetsClamped - 1) / Math.max(1, GRID_SIZE - 1)));
  const cyclesRatio = Math.min(
    1,
    Math.max(0, (cyclesSliderClamped - 1) / Math.max(1, AUTO_MINER_SLIDER_MAX_ROUNDS - 1)),
  );
  const targetsFillWidth = `calc(8.5px + (100% - 17px) * ${targetsRatio})`;
  const cyclesFillWidth = `calc(8.5px + (100% - 17px) * ${cyclesRatio})`;

  return (
    <div className={`${PANEL_CARD_CLASS} control-panel-auto`}>
      <div className="min-w-0 w-full max-w-full">
        <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {autoMinerAnnouncement}
        </span>

        {compact ? (
          <div className="mb-2 flex flex-col gap-2">
            {/* Live pulsing status + round progress bar */}
            <div className="rounded-xl border border-cyan-400/35 bg-[#12151c]/95 px-2.5 py-2 shadow-[inset_0_1px_0_rgba(56,232,255,0.12)]">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-cyan-200">
                  <span className="relative flex h-2 w-2 shrink-0">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan-400 opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-cyan-300" />
                  </span>
                  BOT ACTIVE
                </span>
                <span className="lore-nums rounded border border-cyan-400/30 bg-cyan-500/12 px-1.5 py-0.5 text-xs font-bold text-cyan-100">
                  {compactProgressCurrent !== null && compactProgressTotal !== null
                    ? `${compactProgressCurrent} / ${compactProgressTotal} rnd`
                    : `${displayCycles} rds`}
                </span>
              </div>
              {compactProgressCurrent !== null && compactProgressTotal !== null && compactProgressTotal > 0 && (
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full border border-white/10 bg-[#0c0e12]">
                  <div
                    className="h-full w-full origin-left rounded-full bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400 transition-transform duration-300"
                    style={{
                      transform: `scaleX(${Math.min(1, Math.max(0.04, compactProgressCurrent / compactProgressTotal))})`,
                    }}
                  />
                </div>
              )}
              {(compactProgressDetail || phaseMeta.detail) && (
                <p className="mt-1 truncate text-xs font-medium text-[#cbbda9]" title={phaseProgressText || ""}>
                  {compactProgressDetail ?? phaseMeta.detail}
                </p>
              )}
            </div>

            {/* 2x2 Compact Bot Telemetry Grid */}
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              <div className="rounded-lg border border-[#454a54]/45 bg-[#15181f]/95 px-2.5 py-1.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-[#9e9689]">Per Round</div>
                <div className="lore-nums font-bold text-[#f3ece1]">
                  {displayTargets}×{displayBetSize} <span className="text-[#cbbda9]">({costPerRoundCompact.display} L)</span>
                </div>
              </div>
              <div className="rounded-lg border border-[#454a54]/45 bg-[#15181f]/95 px-2.5 py-1.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-[#9e9689]">Reserved Budget</div>
                <div
                  title={totalCostWholeCompact.isCompact ? totalCostWholeCompact.exactWithUnit : undefined}
                  className="lore-nums font-bold text-amber-200"
                >
                  {totalCostWholeCompact.display} <span className="text-[#cbbda9]">LINEA</span>
                </div>
              </div>
              <div className="rounded-lg border border-[#454a54]/45 bg-[#15181f]/95 px-2.5 py-1.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-[#9e9689]">Current Round Tiles</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                  {(() => {
                    const activeTiles = (tileViewData ?? []).filter((t) => t.hasMyBet).map((t) => t.tileId);
                    if (activeTiles.length === 0) {
                      return <span className="lore-nums font-bold text-cyan-200">Random {displayTargets}/rnd</span>;
                    }
                    const shown = activeTiles.slice(0, 4);
                    const rest = activeTiles.length - shown.length;
                    return (
                      <>
                        {shown.map((id) => (
                          <span key={id} className="lore-nums rounded border border-cyan-400/35 bg-cyan-500/15 px-1 py-0.5 text-xs font-bold leading-none text-cyan-100">
                            #{id}
                          </span>
                        ))}
                        {rest > 0 && <span className="lore-nums text-xs font-bold text-[#cbbda9]">+{rest}</span>}
                      </>
                    );
                  })()}
                </div>
              </div>
              <div className="rounded-lg border border-[#454a54]/45 bg-[#15181f]/95 px-2.5 py-1.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-[#9e9689]">Bot State</div>
                <div className="truncate font-bold text-emerald-300">{phaseMeta.label}</div>
              </div>
            </div>

            {/* Recent Winning Rounds Mini-Feed */}
            <div className="rounded-lg border border-[#454a54]/45 bg-[#12141a]/95 px-2.5 py-1.5">
              <div className="mb-1 flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-[#9e9689]">
                <span>Recent Winning Rounds</span>
                {walletAddress && <span className="text-amber-200/80">Live feed</span>}
              </div>
              {recentWins.length > 0 ? (
                <div className="space-y-1">
                  {recentWins.slice(0, 4).map((w, idx) => {
                    const isMine = Boolean(
                      walletAddress && w.user.toLowerCase() === walletAddress.toLowerCase(),
                    );
                    return (
                      <div
                        key={`${w.epoch}-${w.user}-${idx}`}
                        className={cn(
                          "lore-nums flex items-center justify-between gap-2 rounded px-1.5 py-0.5 text-xs",
                          isMine ? "border border-amber-400/35 bg-amber-500/12 text-amber-100" : "bg-white/[0.03] text-[#dfd4c3]",
                        )}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <span className="font-bold text-[#cbbda9]">#{w.epoch}</span>
                          {w.tileId ? (
                            <span className="rounded bg-[#222630] px-1 text-xs font-bold text-cyan-200">
                              T{w.tileId}
                            </span>
                          ) : null}
                          {isMine && (
                            <span className="rounded bg-amber-400/25 px-1 text-xs font-extrabold uppercase text-amber-200">
                              YOU
                            </span>
                          )}
                        </span>
                        <span className="shrink-0 font-bold text-emerald-300">+{w.amount} LINEA</span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs italic text-[#8e8579]">Waiting for next resolved round...</p>
              )}
            </div>
          </div>
        ) : (
          <>
            {!hideHeaderTitle ? (
              <div className={PANEL_TITLEBAR_CLASS}>
                <div className="h-3.5 w-1 shrink-0 rounded-full bg-cyan-400" />
                <span className={`${PANEL_TITLE} whitespace-nowrap`}>Auto-Miner</span>
                <span className="shrink-0 whitespace-nowrap rounded-md border border-[#454a54]/55 bg-[#1f2227] px-1.5 py-0.5 text-xs font-bold leading-none text-cyan-200">
                  1-click
                </span>
                {autoMinePhase !== "idle" && (
                  <span className="ml-auto shrink-0 rounded-md border border-[#454a54]/55 bg-[#252830] px-2 py-0.5 text-xs font-semibold leading-none text-[#f3ece1]">
                    {phaseMeta.label}
                  </span>
                )}
              </div>
            ) : autoMinePhase !== "idle" ? (
              <div className="mb-1 flex items-center justify-end">
                <span className="shrink-0 rounded-md border border-[#454a54]/55 bg-[#252830] px-2 py-0.5 text-xs font-semibold leading-none text-[#f3ece1]">
                  {phaseMeta.label}
                </span>
              </div>
            ) : null}

            <div className="mb-1 grid w-full min-w-0 max-w-full grid-cols-3 gap-1.5">
              <SmallInput
                label="Bet Size"
                value={displayBetSize}
                onChange={setBetSize}
                disabled={sliderDisabled}
                inputMode="decimal"
                errorText={betSizeError}
              />
              <SmallInput
                label="Targets"
                value={form.targetsInput ?? String(displayTargets)}
                onChange={handleTargetsChange}
                onBlur={form.handleTargetsBlur}
                disabled={sliderDisabled}
                inputMode="numeric"
              />
              <SmallInput
                label="Rounds"
                value={form.cyclesInput ?? String(displayCycles)}
                onChange={handleCyclesChange}
                onBlur={form.handleCyclesBlur}
                disabled={sliderDisabled}
                inputMode="numeric"
              />
            </div>

            <div className="mb-1 flex w-full min-w-0 max-w-full box-border flex-col gap-1.5 rounded-lg border border-[#454a54]/45 bg-[#16181c]/92 px-2.5 py-1.5">
              <div className="min-w-0 w-full">
                <div className="mb-0.5 flex items-center justify-between gap-2 text-xs font-semibold">
                  <span className="truncate text-[#cbbda9]">Tiles per round</span>
                  <span className="lore-nums shrink-0 font-bold text-cyan-200">{targetsClamped} / {GRID_SIZE}</span>
                </div>
                <div className="relative flex min-h-11 min-[900px]:min-h-6 w-full items-center">
                  <div className="pointer-events-none absolute inset-x-0 h-2 overflow-hidden rounded-full border border-[#454a54]/50 bg-[#101215] shadow-inner">
                    <div
                      className="h-full rounded-full shadow-[0_0_10px_rgba(56,232,255,0.65)]"
                      style={{
                        width: targetsFillWidth,
                        background: "linear-gradient(90deg, #22d3ee 0%, #38bdf8 45%, #818cf8 78%, #a855f7 100%)",
                      }}
                    />
                  </div>
                  <input
                    type="range"
                    aria-label="Target tiles slider"
                    min={1}
                    max={GRID_SIZE}
                    step={1}
                    value={targetsClamped}
                    disabled={sliderDisabled}
                    onChange={(e) =>
                      form.setTargetsValue
                        ? form.setTargetsValue(Number(e.target.value))
                        : handleTargetsChange(e.target.value)
                    }
                    className="lore-slider relative z-10 w-full"
                  />
                </div>
                <div className="mt-1 grid w-full min-w-0 grid-cols-3 gap-1 min-[900px]:grid-cols-6">
                  {AUTO_MINER_TILE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={sliderDisabled}
                      aria-pressed={targetsClamped === preset}
                      onClick={() =>
                        form.setTargetsValue
                          ? form.setTargetsValue(preset)
                          : handleTargetsChange(String(preset))
                      }
                      className={cn(
                        "lore-pressable lore-nums max-[899px]:min-h-11 min-[900px]:h-6 w-full min-w-0 rounded-md border px-1 text-xs font-bold leading-none transition-[border-color,color,filter] disabled:pointer-events-none disabled:opacity-45 touch-manipulation select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85 focus-visible:ring-offset-1 focus-visible:ring-offset-[#16181c]",
                        targetsClamped === preset
                          ? "border-cyan-300/70 bg-linear-to-b from-[#1e3a48] to-[#132530] text-cyan-50 shadow-[inset_0_1px_0_rgba(165,243,252,0.32),0_2px_4px_rgba(0,0,0,0.55)]"
                          : "border-[#635a50]/55 bg-linear-to-b from-[#2b2d34] to-[#1a1c21] text-[#d5c8b5] shadow-[inset_0_1px_0_rgba(255,240,210,0.12),0_2px_4px_rgba(0,0,0,0.5)] hover:border-amber-300/50 hover:text-white hover:brightness-110",
                      )}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="min-w-0 w-full">
                <div className="mb-0.5 flex items-center justify-between gap-2 text-xs font-semibold">
                  <span className="truncate text-[#cbbda9]">Rounds</span>
                  <span className="lore-nums shrink-0 font-bold text-amber-200">
                    {cyclesSliderClamped.toLocaleString("en-US")} / {AUTO_MINER_SLIDER_MAX_ROUNDS.toLocaleString("en-US")}
                  </span>
                </div>
                <div className="relative flex min-h-11 min-[900px]:min-h-6 w-full items-center">
                  <div className="pointer-events-none absolute inset-x-0 h-2 overflow-hidden rounded-full border border-[#454a54]/50 bg-[#101215] shadow-inner">
                    <div
                      className="h-full rounded-full shadow-[0_0_10px_rgba(168,85,247,0.6)]"
                      style={{
                        width: cyclesFillWidth,
                        background: "linear-gradient(90deg, #22d3ee 0%, #6366f1 55%, #c084fc 100%)",
                      }}
                    />
                  </div>
                  <input
                    type="range"
                    aria-label="Cycles slider"
                    min={1}
                    max={AUTO_MINER_SLIDER_MAX_ROUNDS}
                    step={1}
                    value={cyclesSliderClamped}
                    aria-valuetext={`${cyclesSliderClamped} rounds`}
                    disabled={sliderDisabled}
                    onChange={(e) => {
                      const nextVal = sliderStepToCycles(Number(e.target.value));
                      if (form.setCyclesValue) {
                        form.setCyclesValue(nextVal);
                      } else {
                        handleCyclesChange(String(nextVal));
                      }
                    }}
                    className="lore-slider relative z-10 w-full"
                  />
                </div>
                <div className="mt-1 grid w-full min-w-0 grid-cols-3 gap-1 min-[900px]:grid-cols-6">
                  {AUTO_MINER_ROUND_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={sliderDisabled}
                      aria-pressed={cyclesSliderClamped === preset}
                      onClick={() =>
                        form.setCyclesValue
                          ? form.setCyclesValue(preset)
                          : handleCyclesChange(String(preset))
                      }
                      className={cn(
                        "lore-pressable lore-nums max-[899px]:min-h-11 min-[900px]:h-6 w-full min-w-0 rounded-md border px-0.5 text-xs font-bold leading-none transition-[border-color,color,filter] disabled:pointer-events-none disabled:opacity-45 touch-manipulation select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85 focus-visible:ring-offset-1 focus-visible:ring-offset-[#16181c]",
                        cyclesSliderClamped === preset
                          ? "border-amber-300/70 bg-linear-to-b from-[#443118] to-[#2b1e0e] text-[#fff8ec] shadow-[inset_0_1px_0_rgba(255,243,209,0.3),0_2px_4px_rgba(0,0,0,0.55)]"
                          : "border-[#635a50]/55 bg-linear-to-b from-[#2b2d34] to-[#1a1c21] text-[#d5c8b5] shadow-[inset_0_1px_0_rgba(255,240,210,0.12),0_2px_4px_rgba(0,0,0,0.5)] hover:border-amber-300/50 hover:text-white hover:brightness-110",
                      )}
                    >
                      {preset === 1000 ? "1,000" : preset}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {typeof form.setAutoReinvest === "function" && (
              <div className="mb-1 flex items-center justify-between gap-2 rounded-lg border border-[#454a54]/45 bg-[#16181c]/92 px-2.5 py-1">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#f3ece1]">Auto-reinvest rewards (Vault)</div>
                  <div className="truncate text-[11px] font-medium text-[#b4a390]">
                    {autoReinvestEnabled
                      ? "Compounds via Vault · from 1 round"
                      : "Requires full upfront budget across all rounds"}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoReinvestEnabled}
                  aria-label="Auto-reinvest rewards via Vault"
                  disabled={sliderDisabled}
                  onClick={() => form.setAutoReinvest?.(!autoReinvestEnabled)}
                  className={cn(
                    "relative inline-flex min-h-11 min-w-11 min-[900px]:min-h-6 shrink-0 items-center justify-center rounded-full disabled:opacity-45 touch-manipulation select-none",
                    uiTokens.focusRing,
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "relative inline-flex h-6 w-11 items-center rounded-full border transition-colors duration-150",
                      autoReinvestEnabled
                        ? "border-emerald-400/60 bg-emerald-500/35"
                        : "border-[#565c68]/70 bg-[#22262e]",
                    )}
                  >
                    <span
                      className={cn(
                        "inline-block h-4 w-4 rounded-full transition-transform duration-150",
                        autoReinvestEnabled
                          ? "translate-x-5.5 bg-emerald-300 shadow-[0_0_8px_rgba(52,211,153,0.6)]"
                          : "translate-x-1 bg-[#cbbda9]",
                      )}
                    />
                  </span>
                </button>
              </div>
            )}

            {insufficientBalance && (
              <div className="mb-1.5 flex w-full min-w-0 items-start gap-2 rounded-lg border border-red-400/35 bg-red-500/12 px-2.5 py-1.5">
                <svg aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-red-300" viewBox="0 0 20 20" fill="currentColor">
                  <path
                    fillRule="evenodd"
                    d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z"
                    clipRule="evenodd"
                  />
                </svg>
                <span className="lore-nums min-w-0 text-xs font-semibold leading-snug text-red-200">
                  Need {requiredCostDisplay}, have {balanceDisplay}; top up {lineaDeficitDisplay} LINEA
                </span>
              </div>
            )}
          </>
        )}

        {showAutoMineProgress && !compact && phaseProgressText && (
            <div className="relative mb-1.5 w-full min-w-0 overflow-hidden rounded-lg border border-cyan-400/30 bg-[#16181c]/90 p-2">
              <div className="relative space-y-0.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <div className="h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-300" />
                  <span className="truncate text-xs font-bold text-cyan-200" title={phaseProgressText || ""}>
                    {phaseProgressText}
                  </span>
                </div>
                {phaseMeta.detail && (
                  <p className="text-xs font-medium leading-snug text-[#cbbda9]">
                    {phaseMeta.detail}
                  </p>
                )}
              </div>
            </div>
        )}

        {autoMinerStatusText && !isAutoMining && (
          <div
            className={`mb-1.5 w-full min-w-0 border border-amber-400/30 bg-amber-500/10 px-2.5 py-1 ${uiTokens.radius.sm}`}
          >
            <div className="min-w-0">
              <span className="block text-xs font-medium leading-snug text-amber-200/95">
                {autoMinerStatusText}
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="min-w-0 w-full max-w-full">
        {!demoMode && !compact && vaultProps && walletConnected && (
          <VaultCompactBar
            vaultProps={vaultProps}
            walletBalanceWei={walletBalanceWei}
            walletConnected={walletConnected}
            disabled={!liveStateReady || isPending || isAutoMining || Boolean(readOnlyReason)}
          />
        )}
        {!compact && (
          <div
            className={`${READOUT_BAR_CLASS} ${
              insufficientBalance ? "border-red-400/45 bg-red-500/12" : "border-[#454a54]/45 bg-[#16181c]/95"
            }`}
          >
            <div className="min-w-0 shrink overflow-hidden">
              <div className={READOUT_LABEL_CLASS}>
                Reserved ·{" "}
                <span
                  title={costPerRoundCompact.isCompact ? costPerRoundCompact.exactWithUnit : undefined}
                  className="lore-nums font-semibold text-[#cbbda9]"
                >
                  {costPerRoundCompact.display}/rnd
                </span>
              </div>
              {walletConnected && (vaultDisplay !== null || walletOnlyDisplay !== null) && (
                <div className="lore-nums truncate text-[11px] font-medium text-[#b4a390]">
                  Avail: Vault {vaultDisplay ?? "0.00"} + Wallet {walletOnlyDisplay ?? balanceDisplay} L
                </div>
              )}
            </div>
            {totalCostCompact.isCompact ? (
              <span
                title={totalCostCompact.exactWithUnit}
                className={`${READOUT_VALUE_CLASS} ${insufficientBalance ? "text-red-200" : "text-[#f3ece1]"}`}
              >
                <span aria-hidden="true">{totalCostCompact.display} LINEA</span>
                <span className="sr-only">{totalCostDisplay} LINEA</span>
              </span>
            ) : (
              <span className={`${READOUT_VALUE_CLASS} ${insufficientBalance ? "text-red-200" : "text-[#f3ece1]"}`}>
                {totalCostDisplay} LINEA
              </span>
            )}
          </div>
        )}

        <UiButton
          data-testid="auto-miner-action"
          aria-busy={isPending || undefined}
          aria-describedby={autoButtonDescriptionId}
          onClick={handleAutoActionClick}
          disabled={autoAction.disabled}
          variant={autoAction.variant}
          size="sm"
          fullWidth
          className={cn(
            ACTION_BUTTON_CLASS,
            autoStoneCta.className,
            primaryCtaDockHiddenClass,
          )}
        >
          <RasterLayer
            src={
              autoAction.variant === "danger"
                ? BTN_STONE_RED_SRC
                : !autoAction.disabled && autoAction.variant === "primary"
                  ? BTN_STONE_PRIMARY_SRC
                  : autoStoneCta.spriteSrc
            }
            fallbackSrc={UI_ASSETS.betPanel.btnStone}
            fit="fill"
          />
          <span className="lore-display lore-stone-text relative z-10">{autoAction.label}</span>
        </UiButton>

        {demoMode && onSwitchToManual && (
          <button
            type="button"
            data-testid="auto-demo-switch-manual"
            onClick={onSwitchToManual}
            className={cn(
              "lore-display lore-pressable mt-1.5 flex w-full min-h-11 min-[900px]:min-h-7.5 items-center justify-center gap-1.5 rounded-lg border border-amber-300/45 bg-linear-to-b from-[#332413] to-[#21170c] px-3 py-1 text-[11px] font-bold uppercase tracking-[0.05em] text-amber-100 shadow-[inset_0_1px_0_rgba(254,240,138,0.24)] transition-[border-color,filter] hover:border-amber-300/75 hover:brightness-112",
              uiTokens.focusRing,
            )}
          >
            <span>Practice in Manual Bet</span>
            <span aria-hidden="true">&rarr;</span>
          </button>
        )}

        {autoAction.disabled && disabledReason && !isAutoMining && !demoMode && (
          <p id="auto-miner-disabled-reason" className="mt-1 text-center text-xs font-medium leading-tight text-[#cbbda9]">
            {disabledReason}
          </p>
        )}
      </div>
    </div>
  );
});

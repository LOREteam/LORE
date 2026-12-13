"use client";

import React from "react";
import type { ManualBetLifecycleStage } from "../../hooks/useMining.types";
import {
  LAST_BET_KEY,
  LAST_BET_UPDATED_EVENT,
  LEGACY_LAST_BET_KEY,
  readStoredLastBet,
} from "../../hooks/useMiningGuards";
import type { ManualBetFormState } from "../../hooks/useManualBetForm";
import { getExplorerTxUrl } from "../../lib/explorerLinks";
import { formatHubCompactAmount } from "../../lib/hubNumbers";
import { cn } from "../../lib/cn";
import { UiButton } from "../ui/UiButton";
import { UiInput } from "../ui/UiInput";
import { UI_ASSETS } from "../../../config/uiAssets";
import { preloadRasterAssets, RasterLayer } from "../ui/RasterAsset";
import { VaultCompactBar, type BatchAndVaultViewProps } from "../BatchOrderPanel";
import {
  ACTION_BUTTON_CLASS,
  BTN_STONE_GOLD_SRC,
  BTN_STONE_PRIMARY_SRC,
  BTN_STONE_RED_SRC,
  type BetPanelTileView,
  FIELD_LABEL,
  MANUAL_STAKE_PRESETS,
  PANEL_CARD_CLASS,
  PANEL_INPUT_CLASS,
  PANEL_TITLE,
  PANEL_TITLEBAR_CLASS,
  PARCHMENT_BET_AUTO_SRC,
  PARCHMENT_BET_CHAT_SRC,
  PARCHMENT_BET_MANUAL_SRC,
  QUICK_BUTTON_CLASS,
  READOUT_BAR_CLASS,
  READOUT_LABEL_CLASS,
  READOUT_VALUE_CLASS,
  type WalletCta,
  deriveManualMiningAction,
  deriveWalletCta,
  getManualPendingStageLabel,
  getStoneCtaPresentation,
  getStoneGoldCtaPresentation,
  pickColdestTiles,
  scaleManualBetAmount,
} from "./betPanelHelpers";

export interface ManualBetProps {
  formattedBalance: string | null;
  walletAuthenticated?: boolean;
  walletConnected: boolean;
  embeddedWalletSyncing?: boolean;
  walletSetupCreating?: boolean;
  coldBootDefaults?: boolean;
  demoMode?: boolean;
  liveStateReady?: boolean;
  readOnlyReason?: string | null;
  tileViewData?: readonly BetPanelTileView[];
  selectedTilesCount: number;
  feeEstimate: string | null;
  feeEstimateUnavailable: boolean;
  needsApproval?: boolean;
  lowEthForGas?: boolean;
  manualBetStage?: ManualBetLifecycleStage | null;
  isPending: boolean;
  isRevealing: boolean;
  isAutoMining: boolean;
  chatOpen?: boolean;
  mobileActionDocked?: boolean;
  hideHeaderTitle?: boolean;
  manualBetForm: ManualBetFormState;
  onMine: (betAmount: string) => void;
  onReinvest?: (betAmount: string) => Promise<void> | void;
  isReinvesting?: boolean;
  unclaimedRewardCount?: number;
  unclaimedRewardAmountDisplay?: string | null;
  onQuickPickTiles: (tileIds: number[]) => void;
  onWalletSetup?: () => void;
  vaultProps?: BatchAndVaultViewProps | null;
  walletBalanceWei?: bigint | null;
}

export type DispatchWalletCtaFn = (
  walletCta: WalletCta,
  onWalletSetup: (() => void) | undefined,
  onReady: () => void,
) => void;

export interface ManualBetPanelBodyProps extends ManualBetProps {
  onDispatchWalletCta: DispatchWalletCtaFn;
  primaryCtaDockHiddenClass?: string | false;
}

export const ManualBetPanelBody = React.memo(function ManualBetPanelBody({
  walletAuthenticated = false,
  walletConnected,
  embeddedWalletSyncing = false,
  walletSetupCreating = false,
  coldBootDefaults = false,
  demoMode = false,
  liveStateReady = true,
  readOnlyReason = null,
  tileViewData,
  selectedTilesCount,
  feeEstimate,
  feeEstimateUnavailable,
  needsApproval = false,
  lowEthForGas = false,
  manualBetStage = null,
  isPending,
  isRevealing,
  isAutoMining,
  chatOpen = false,
  hideHeaderTitle = false,
  onDispatchWalletCta,
  primaryCtaDockHiddenClass = false,
  manualBetForm,
  onMine,
  onReinvest,
  isReinvesting = false,
  unclaimedRewardCount = 0,
  unclaimedRewardAmountDisplay = null,
  onQuickPickTiles,
  onWalletSetup,
  vaultProps = null,
  walletBalanceWei = null,
}: ManualBetPanelBodyProps) {
  const {
    betAmount,
    setBetAmount,
    totalBetDisplay,
    betAmountError,
    balanceDisplay,
    lineaDeficitDisplay,
    manualInsufficient,
    disabledReason,
    isDisabled,
  } = manualBetForm;
  const [lastBet, setLastBet] = React.useState<{ tiles: number[]; amount: string } | null>(null);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const runPreload = () => {
      preloadRasterAssets([
        UI_ASSETS.betPanel.parchmentBet,
        PARCHMENT_BET_MANUAL_SRC,
        PARCHMENT_BET_AUTO_SRC,
        PARCHMENT_BET_CHAT_SRC,
        UI_ASSETS.betPanel.btnStone,
        UI_ASSETS.betPanel.btnChip,
        BTN_STONE_PRIMARY_SRC,
        BTN_STONE_RED_SRC,
        BTN_STONE_GOLD_SRC,
      ]);
    };
    const idleApi = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof idleApi.requestIdleCallback === "function") {
      const idleId = idleApi.requestIdleCallback(runPreload, { timeout: 2000 });
      return () => idleApi.cancelIdleCallback?.(idleId);
    }
    const timerId = window.setTimeout(runPreload, 1500);
    return () => window.clearTimeout(timerId);
  }, []);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const syncLastBet = () => {
      setLastBet(readStoredLastBet(window.localStorage));
    };
    const handleStorage = (event: StorageEvent) => {
      if (
        event.key !== null &&
        event.key !== LAST_BET_KEY &&
        event.key !== LEGACY_LAST_BET_KEY
      ) {
        return;
      }
      syncLastBet();
    };
    syncLastBet();
    window.addEventListener(LAST_BET_UPDATED_EVENT, syncLastBet);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(LAST_BET_UPDATED_EVENT, syncLastBet);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  const manualStatusText =
    !liveStateReady && !coldBootDefaults
      ? "Waiting for live epoch sync"
      : null;
  const manualAnnouncement = isPending
    ? `${getManualPendingStageLabel(manualBetStage)}.`
    : manualStatusText ?? readOnlyReason ?? "";
  const stageExplorerUrl = manualBetStage?.txHash ? getExplorerTxUrl(manualBetStage.txHash) : null;
  const quickPickDisabled = Boolean(readOnlyReason) || !liveStateReady || isPending || isRevealing || isAutoMining;
  const betInputDisabled = Boolean(readOnlyReason) || isPending;
  const manualAction = deriveManualMiningAction({
    coldBootDefaults,
    isDisabled,
    isPending,
    liveStateReady,
    readOnlyReason,
    selectedTilesCount,
    walletAuthenticated,
    walletConnected,
    embeddedWalletSyncing,
    walletSetupCreating,
  });
  const walletCta = deriveWalletCta({ walletConnected, walletAuthenticated, embeddedWalletSyncing, walletSetupCreating });
  const manualButtonDescriptionId = readOnlyReason
    ? "manual-bet-readonly-reason"
    : manualInsufficient
      ? "manual-bet-insufficient-reason"
      : betAmountError
        ? "bet-amount-per-tile-error"
        : manualStatusText
          ? "manual-bet-status"
          : disabledReason && !isPending
            ? "manual-bet-disabled-reason"
            : undefined;
  const handleColdestPick = React.useCallback(() => {
    onQuickPickTiles(pickColdestTiles(tileViewData, 5));
  }, [onQuickPickTiles, tileViewData]);
  const handleRepeatLast = React.useCallback(() => {
    if (!lastBet) return;
    onQuickPickTiles(lastBet.tiles);
    setBetAmount(lastBet.amount);
  }, [lastBet, onQuickPickTiles, setBetAmount]);
  const handleManualActionClick = () => {
    onDispatchWalletCta(walletCta, onWalletSetup, () => onMine(betAmount));
  };

  const manualStoneCta = getStoneCtaPresentation({
    variant: manualAction.variant,
    disabled: manualAction.disabled,
  });
  const reinvestDisabled =
    Boolean(readOnlyReason) ||
    isPending ||
    isReinvesting ||
    disabledReason === "Already bet in this round" ||
    isAutoMining ||
    selectedTilesCount === 0 ||
    Boolean(betAmountError) ||
    (!liveStateReady && !coldBootDefaults);
  const reinvestStoneCta = getStoneGoldCtaPresentation(reinvestDisabled);

  void chatOpen;

  const totalBetCompact = formatHubCompactAmount(totalBetDisplay);

  return (
    <div
      className={cn(
        PANEL_CARD_CLASS,
        "control-panel-manual",
      )}
    >
      <div className="min-w-0 w-full max-w-full">
        <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {manualAnnouncement}
        </span>

        {!hideHeaderTitle && (
          <div className={PANEL_TITLEBAR_CLASS}>
            <div className="h-3.5 w-1 shrink-0 rounded-full bg-amber-300/85" />
            <span className={PANEL_TITLE}>Manual Bet</span>
          </div>
        )}

        <div className="mb-1.5 min-w-0 w-full max-w-full">
          <label
            htmlFor="bet-amount-per-tile"
            className={FIELD_LABEL}
          >
            Amount per tile
          </label>
          <div className="relative min-w-0 w-full max-w-full">
            <UiInput
              id="bet-amount-per-tile"
              type="text"
              inputMode="decimal"
              value={betAmount}
              onChange={(e) => setBetAmount(e.target.value.slice(0, 20))}
              disabled={betInputDisabled}
              maxLength={20}
              tone={betAmountError ? "danger" : "default"}
              errorText={betAmountError ?? undefined}
              wrapperClassName="w-full min-w-0 max-w-full"
              className={`${PANEL_INPUT_CLASS} pr-15`}
            />
            <span
              aria-hidden="true"
              className="lore-display pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold tracking-[0.06em] text-amber-300/90"
            >
              LINEA
            </span>
          </div>
          <div className="mt-1.5 grid w-full min-w-0 max-w-full grid-cols-3 gap-1.5">
            <button
              type="button"
              disabled={betInputDisabled}
              onClick={() => setBetAmount(scaleManualBetAmount(betAmount, 0.5))}
              className="lore-pressable lore-nums relative h-11 min-w-0 min-[900px]:h-7.5 w-full overflow-hidden rounded-lg border border-[#454a54]/50 bg-[#1f2227]/95 px-1 text-[12px] font-bold text-[#f3ece1] hover:border-[#68707e]/80 hover:bg-[#2a2e35] hover:brightness-110 disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85 focus-visible:ring-offset-1 focus-visible:ring-offset-[#16181c]"
            >
              <RasterLayer src={UI_ASSETS.betPanel.btnChip} fit="fill" />
              <span className="lore-stone-text relative z-10">0.5&times;</span>
            </button>
            <button
              type="button"
              disabled={betInputDisabled}
              onClick={() => setBetAmount(scaleManualBetAmount(betAmount, 2))}
              className="lore-pressable lore-nums relative h-11 min-w-0 min-[900px]:h-7.5 w-full overflow-hidden rounded-lg border border-[#454a54]/50 bg-[#1f2227]/95 px-1 text-[12px] font-bold text-[#f3ece1] hover:border-[#68707e]/80 hover:bg-[#2a2e35] hover:brightness-110 disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85 focus-visible:ring-offset-1 focus-visible:ring-offset-[#16181c]"
            >
              <RasterLayer src={UI_ASSETS.betPanel.btnChip} fit="fill" />
              <span className="lore-stone-text relative z-10">2&times;</span>
            </button>
            {MANUAL_STAKE_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={betInputDisabled}
                onClick={() => setBetAmount(preset)}
                className={cn(
                  "lore-pressable lore-nums relative h-11 min-w-0 min-[900px]:h-7.5 w-full overflow-hidden rounded-lg px-1 text-[12px] font-bold hover:brightness-110 disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85 focus-visible:ring-offset-1 focus-visible:ring-offset-[#16181c]",
                  betAmount === preset
                    ? "border border-amber-300/65 bg-[#2a2e35] text-[#fff8ec] shadow-[inset_0_1px_0_rgba(255,243,209,0.28)]"
                    : "border border-[#454a54]/50 bg-[#1f2227]/95 text-[#f3ece1] hover:border-[#68707e]/80 hover:bg-[#2a2e35]",
                )}
              >
                {betAmount !== preset && <RasterLayer src={UI_ASSETS.betPanel.btnChip} fit="fill" />}
                <span className="lore-stone-text relative z-10">{preset}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mb-1.5 grid w-full min-w-0 max-w-full grid-cols-2 gap-1.5">
          <button
            type="button"
            data-testid="quick-pick-coldest-5"
            disabled={quickPickDisabled}
            onClick={handleColdestPick}
            title="Pick the 5 tiles with the lowest staked LINEA (highest multiplier)"
            className={`${QUICK_BUTTON_CLASS} relative overflow-hidden hover:brightness-110`}
          >
            <RasterLayer src={UI_ASSETS.betPanel.btnChip} fit="fill" />
            <span className="lore-stone-text relative z-10">Coldest 5</span>
          </button>
          <button
            type="button"
            data-testid="quick-pick-repeat-last"
            disabled={quickPickDisabled || !lastBet}
            onClick={handleRepeatLast}
            title={lastBet ? `Repeat last bet (${lastBet.tiles.length} tiles × ${lastBet.amount} LINEA)` : "No previous manual bet saved yet"}
            className={`${QUICK_BUTTON_CLASS} relative overflow-hidden hover:brightness-110`}
          >
            <RasterLayer src={UI_ASSETS.betPanel.btnChip} fit="fill" />
            <span className="lore-stone-text relative z-10">Repeat Last</span>
          </button>
        </div>

        {manualStatusText && (
          <div id="manual-bet-status" className="mb-1.5 flex w-full min-w-0 items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-1">
            <span className="truncate text-xs font-semibold text-amber-200">
              {manualStatusText}
            </span>
          </div>
        )}

        {isRevealing && !isPending && !demoMode && !manualStatusText && (
          <div
            role="status"
            aria-live="polite"
            className="mb-1.5 flex w-full min-w-0 items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-1"
          >
            <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-amber-300" aria-hidden="true" />
            <span className="truncate text-xs font-semibold text-amber-100">
              Finalizing round (~2–4s) — next round opens automatically
            </span>
          </div>
        )}

        {selectedTilesCount > 0 && walletConnected && (
          <div className="mb-1 flex min-h-4 w-full min-w-0 items-center justify-between gap-2 px-0.5 text-xs font-semibold text-[#cbbda9]">
            <span>Bet network fee</span>
            <span
              className={demoMode ? "text-amber-200" : "lore-nums text-sky-200"}
              title={
                demoMode
                  ? "Simulated off-chain demo bet — no gas fee required."
                  : needsApproval
                    ? "First bet approves LINEA spending (step 1/2), then places your bet (step 2/2)."
                    : undefined
              }
            >
              {demoMode
                ? "Simulated (no gas)"
                : needsApproval
                  ? "Approve + bet (2 steps)"
                  : feeEstimate
                    ? `~${feeEstimate} ETH`
                    : manualInsufficient || Boolean(betAmountError)
                      ? "—"
                      : feeEstimateUnavailable
                        ? "Unavailable"
                        : "Calculating..."}
            </span>
          </div>
        )}

        {walletConnected && lowEthForGas && !manualInsufficient && !readOnlyReason && (
          <div id="manual-bet-low-eth-warning" className="mb-1.5 w-full min-w-0 rounded-lg border border-amber-400/35 bg-amber-500/12 px-2.5 py-1">
            <span className="block text-xs font-semibold leading-snug text-amber-200">
              Low ETH for gas — top up ETH in Wallet Settings before betting
            </span>
          </div>
        )}

        {readOnlyReason && (
          <div id="manual-bet-readonly-reason" className="mb-1.5 w-full min-w-0 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-1">
            <span className="block text-xs font-semibold leading-snug text-amber-200">
              {readOnlyReason}
            </span>
          </div>
        )}

        {manualInsufficient && (
          <div id="manual-bet-insufficient-reason" className="mb-1.5 flex w-full min-w-0 items-start gap-2 rounded-lg border border-red-400/35 bg-red-500/12 px-2.5 py-1.5">
            <svg aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-red-300" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
            </svg>
            <div className="min-w-0">
              <span className="block text-xs font-bold text-red-200">Insufficient LINEA</span>
              <span className="lore-nums mt-0.5 block text-xs font-semibold leading-snug text-red-200/90">
                Need {totalBetDisplay}, have {balanceDisplay}; top up {lineaDeficitDisplay} LINEA
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="min-w-0 w-full max-w-full">
        <div
          className={`${READOUT_BAR_CLASS} ${
            manualInsufficient ? "border-red-400/45 bg-red-500/12" : "border-[#454a54]/45 bg-[#16181c]/95"
          }`}
        >
          <div className="flex min-w-0 shrink items-center gap-1.5 overflow-hidden">
            <span className={READOUT_LABEL_CLASS}>
              {selectedTilesCount} selected
            </span>
            <button
              type="button"
              data-testid="quick-pick-clear"
              disabled={quickPickDisabled || selectedTilesCount === 0}
              onClick={() => onQuickPickTiles([])}
              className="lore-pressable inline-flex shrink-0 items-center justify-center rounded-md border border-[#454a54]/55 bg-[#252830] max-[899px]:min-h-11 max-[899px]:min-w-11 max-[899px]:px-3 max-[899px]:-my-2 min-[900px]:px-1.5 min-[900px]:py-0.5 text-xs font-bold leading-none text-[#f3ece1] transition-colors hover:border-[#68707e]/80 hover:bg-[#2f333d] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85 disabled:pointer-events-none disabled:opacity-35 touch-manipulation select-none"
            >
              Clear
            </button>
          </div>
          {totalBetCompact.isCompact ? (
            <span
              title={totalBetCompact.exactWithUnit}
              className={`${READOUT_VALUE_CLASS} ${manualInsufficient ? "text-red-200" : "text-[#f3ece1]"}`}
            >
              <span aria-hidden="true">{totalBetCompact.display} LINEA</span>
              <span className="sr-only">{totalBetDisplay} LINEA</span>
            </span>
          ) : (
            <span className={`${READOUT_VALUE_CLASS} ${manualInsufficient ? "text-red-200" : "text-[#f3ece1]"}`}>
              {totalBetDisplay} LINEA
            </span>
          )}
        </div>

        <UiButton
          data-testid="manual-bet-action"
          aria-busy={isPending || undefined}
          aria-describedby={manualButtonDescriptionId}
          onClick={handleManualActionClick}
          disabled={manualAction.disabled}
          variant={manualAction.variant}
          size="sm"
          fullWidth
          className={cn(
            ACTION_BUTTON_CLASS,
            manualStoneCta.className,
            primaryCtaDockHiddenClass,
          )}
        >
          <RasterLayer
            src={
              !manualAction.disabled && manualAction.variant === "primary"
                ? BTN_STONE_PRIMARY_SRC
                : manualStoneCta.spriteSrc
            }
            fallbackSrc={UI_ASSETS.betPanel.btnStone}
            fit="fill"
          />
          <span className="lore-display lore-stone-text relative z-10 flex items-center justify-center gap-2">
            {isPending ? (
              <>
                <svg aria-hidden="true" className="h-3.5 w-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                <span>{manualBetStage?.step === "preparing" ? "Preparing bet..." : getManualPendingStageLabel(manualBetStage)}</span>
              </>
            ) : (
              manualAction.label
            )}
          </span>
        </UiButton>

        {manualBetStage && (manualBetStage.step === "preparing" || manualBetStage.step === "settling" || manualBetStage.step === "approving" || manualBetStage.step === "signing" || stageExplorerUrl) && (
          <div
            role="status"
            aria-live="polite"
            className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-1 text-xs font-semibold text-cyan-100"
          >
            <span className="truncate">
              {manualBetStage.step === "preparing"
                ? "Preparing bet..."
                : manualBetStage.step === "settling"
                  ? "Waking dormant round..."
                  : manualBetStage.step === "approving"
                    ? "Approving LINEA (1/2)..."
                    : manualBetStage.step === "signing"
                      ? "Confirm in wallet..."
                      : manualBetStage.step === "confirmed"
                        ? "Bet confirmed on-chain"
                        : "Confirming bet on Linea..."}
            </span>
            {stageExplorerUrl && (
              <a
                href={stageExplorerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center font-bold text-amber-200 underline underline-offset-2 hover:text-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 max-[899px]:min-h-11 max-[899px]:px-1.5 touch-manipulation"
              >
                Lineascan ↗
              </a>
            )}
          </div>
        )}

        {walletCta === "ready" && onReinvest && unclaimedRewardCount > 0 && (
          <UiButton
            data-testid="reinvest-rewards-action"
            aria-busy={isReinvesting || undefined}
            onClick={() => onReinvest(betAmount)}
            disabled={reinvestDisabled}
            variant="success"
            size="sm"
            fullWidth
            className={cn(
              "lore-display lore-pressable relative mt-1.5 min-h-9 max-[899px]:min-h-11 overflow-visible rounded-lg border-0 bg-transparent text-xs font-bold touch-manipulation",
              reinvestStoneCta.className,
            )}
          >
            <RasterLayer
              src={!reinvestDisabled ? BTN_STONE_GOLD_SRC : UI_ASSETS.betPanel.btnStone}
              fallbackSrc={UI_ASSETS.betPanel.btnStone}
              fit="fill"
            />
            <span className="lore-stone-text relative z-10 flex items-center justify-center gap-1.5">
              {isReinvesting && (
                <svg className="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3.5" className="opacity-30" />
                  <path d="M4 12a8 8 0 0 1 8-8" stroke="currentColor" strokeWidth="3.5" className="opacity-90" />
                </svg>
              )}
              <span>
                {isReinvesting
                  ? "Reinvesting..."
                  : unclaimedRewardAmountDisplay
                    ? `Reinvest & Bet (+${unclaimedRewardAmountDisplay} LINEA)`
                    : `Reinvest & Bet (${unclaimedRewardCount} reward${unclaimedRewardCount === 1 ? "" : "s"})`}
              </span>
            </span>
          </UiButton>
        )}

        {!demoMode && vaultProps && (
          <VaultCompactBar
            vaultProps={vaultProps}
            walletBalanceWei={walletBalanceWei}
            walletConnected={walletConnected}
            disabled={!liveStateReady || isPending || isAutoMining || Boolean(readOnlyReason)}
          />
        )}

        {!demoMode && vaultProps && walletConnected && (
          <p className="mt-1 text-center text-[11px] leading-snug text-[#cbbda9]/85">
            {(vaultProps.vaultBalanceWei ?? 0n) > 0n
              ? "Vault-first (0 approve) · First bet after round close receives 0.05% resolve gas rebate"
              : "Deposit into Vault for 1-click bets · First bet after round close receives 0.05% gas rebate"}
          </p>
        )}

        {disabledReason && !isPending && !readOnlyReason && !manualInsufficient && !betAmountError && !manualStatusText && (
          <p id="manual-bet-disabled-reason" className="mt-1.5 text-center text-xs font-medium text-[#cbbda9]">
            {disabledReason}
          </p>
        )}
      </div>
    </div>
  );
});

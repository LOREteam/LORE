"use client";

import React from "react";
import type { AutoMinePhase, ManualBetLifecycleStage } from "../hooks/useMining.types";
import type { RecentWin } from "../hooks/useRecentWins";
import {
  LAST_BET_KEY,
  LAST_BET_UPDATED_EVENT,
  LEGACY_LAST_BET_KEY,
  readStoredLastBet,
} from "../hooks/useMiningGuards";
import { GRID_SIZE, MIN_BET_PER_TILE_LINEA } from "../lib/constants";
import { getExplorerTxUrl } from "../lib/explorerLinks";
import {
  AUTO_MINER_MAX_UI_ROUNDS,
  commitAutoMinerIntegerDraft,
  useAutoMinerForm,
} from "../hooks/useAutoMinerForm";
import type { ManualBetFormState } from "../hooks/useManualBetForm";
import { computeMaxPerTileWei, formatDecimalTextFixed } from "../lib/balanceFormatting";
import { formatHubCompactAmount } from "../lib/hubNumbers";
import { safeParseFloat } from "../lib/utils";
import { requestWalletLogin } from "../lib/walletLoginRequest";
import { cn } from "../lib/cn";
import { UiButton } from "./ui/UiButton";
import { UiInput } from "./ui/UiInput";
import { uiTokens } from "./ui/tokens";
import { UI_ASSETS } from "../../config/uiAssets";
import { preloadRasterAssets, RasterLayer } from "./ui/RasterAsset";
import { BatchOrderPanel, VaultCompactBar, type BatchAndVaultViewProps } from "./BatchOrderPanel";
export { BatchOrderPanel, VaultCompactBar, type BatchAndVaultViewProps };

export const BTN_STONE_PRIMARY_SRC = "/assets/ui/btn-stone-primary.webp";
export const BTN_STONE_RED_SRC = "/assets/ui/btn-stone-red.webp";
export const BTN_STONE_GOLD_SRC = "/assets/ui/btn-stone-gold.webp";
export const PARCHMENT_BET_MANUAL_SRC = "/assets/ui/parchment-bet-manual.webp";
export const PARCHMENT_BET_AUTO_SRC = "/assets/ui/parchment-bet-auto.webp";
export const PARCHMENT_BET_CHAT_SRC = "/assets/ui/parchment-bet-chat.webp";

export type StoneConsoleMode = "manual" | "auto" | "batch" | "chat";

export const StoneConsoleBackdrop = React.memo(function StoneConsoleBackdrop({
  mode,
  src: explicitSrc,
  fallbackSrc = UI_ASSETS.betPanel.parchmentBet,
  className,
}: {
  mode?: StoneConsoleMode;
  src?: string;
  fallbackSrc?: string;
  className?: string;
}) {
  const resolvedPrimarySrc =
    explicitSrc ??
    (mode === "auto" || mode === "batch"
      ? PARCHMENT_BET_AUTO_SRC
      : mode === "chat"
        ? PARCHMENT_BET_CHAT_SRC
        : PARCHMENT_BET_MANUAL_SRC);
  const [failedPrimary, setFailedPrimary] = React.useState(false);

  React.useEffect(() => {
    setFailedPrimary(false);
  }, [resolvedPrimarySrc]);

  const activeSrc = !failedPrimary ? resolvedPrimarySrc : fallbackSrc;
  const bgStyle = React.useMemo(
    () => ({ backgroundImage: `url("${activeSrc}")` }),
    [activeSrc],
  );

  return (
    <div
      aria-hidden="true"
      data-console-backdrop={mode ?? "custom"}
      className={cn(
        "pointer-events-none absolute inset-0 z-0 flex flex-col overflow-hidden select-none",
        className,
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={activeSrc}
        alt=""
        aria-hidden="true"
        draggable={false}
        onError={() => {
          if (!failedPrimary && fallbackSrc && fallbackSrc !== resolvedPrimarySrc) {
            setFailedPrimary(true);
          }
        }}
        className="pointer-events-none absolute h-0 w-0 opacity-0"
      />
      <div
        data-console-slice="top"
        className="relative z-[1] h-9 w-full shrink-0 overflow-hidden bg-top bg-no-repeat bg-[length:100%_auto]"
        style={bgStyle}
      />
      <div
        data-console-slice="middle"
        className="relative -my-px min-h-0 w-full flex-1 overflow-hidden"
      >
        <div
          className="absolute inset-x-0 -top-[max(2.25rem,14%)] -bottom-[max(2.25rem,14%)] bg-center bg-no-repeat bg-[length:100%_100%]"
          style={bgStyle}
        />
      </div>
      <div
        data-console-slice="bottom"
        className="relative z-[1] h-9 w-full shrink-0 overflow-hidden bg-bottom bg-no-repeat bg-[length:100%_auto]"
        style={bgStyle}
      />
    </div>
  );
});

export const AUTO_MINER_SLIDER_MAX_ROUNDS = AUTO_MINER_MAX_UI_ROUNDS;
const AUTO_MINER_TILE_PRESETS = [1, 3, 5, 10, 15, 25] as const;
const AUTO_MINER_ROUND_PRESETS = [10, 50, 100, 250, 500, 1000] as const;

export function sliderStepToCycles(step: number): number {
  return Math.min(
    AUTO_MINER_SLIDER_MAX_ROUNDS,
    Math.max(1, Math.round(Number.isFinite(step) ? step : 1)),
  );
}

export function cyclesToSliderStep(cycles: number): number {
  return Math.min(
    AUTO_MINER_SLIDER_MAX_ROUNDS,
    Math.max(1, Math.floor(Number.isFinite(cycles) ? cycles : 1)),
  );
}

export interface BetPanelTileView {
  tileId: number;
  users: number;
  poolDisplay: string;
  hasMyBet: boolean;
}

const MANUAL_STAKE_PRESETS = ["1", "2", "5", "50"] as const;

export function pickRandomTiles(
  count: number,
  randomFn: () => number = Math.random,
): number[] {
  const safeCount = Math.max(1, Math.min(GRID_SIZE, Math.floor(count)));
  const pool = Array.from({ length: GRID_SIZE }, (_, index) => index + 1);
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(randomFn() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, safeCount).sort((a, b) => a - b);
}

export function computeMaxPerTileAmount(
  balance: number | null | undefined,
  selectedTilesCount: number,
  balanceWei?: bigint | null,
): string | null {
  if (typeof balanceWei === "bigint") return computeMaxPerTileWei(balanceWei, selectedTilesCount, 18, 4);
  if (typeof balance !== "number" || !Number.isFinite(balance) || balance <= 0) return null;
  const divisor = Math.max(1, selectedTilesCount);
  const perTile = Math.floor((balance / divisor) * 10_000) / 10_000;
  return perTile > 0 ? String(perTile) : null;
}

export function pickColdestTiles(
  tileViewData: readonly BetPanelTileView[] | undefined,
  count = 5,
  randomFn: () => number = Math.random,
): number[] {
  const safeCount = Math.max(1, Math.min(GRID_SIZE, Math.floor(count)));
  if (!tileViewData || tileViewData.length === 0) {
    const fallback = Array.from({ length: GRID_SIZE }, (_, index) => index + 1);
    for (let i = fallback.length - 1; i > 0; i -= 1) {
      const j = Math.floor(randomFn() * (i + 1));
      [fallback[i], fallback[j]] = [fallback[j], fallback[i]];
    }
    return fallback.slice(0, safeCount).sort((a, b) => a - b);
  }

  const ranked = tileViewData
    .filter((row) => Number.isSafeInteger(row.tileId) && row.tileId >= 1 && row.tileId <= GRID_SIZE)
    .map((row) => ({
      tileId: row.tileId,
      pool: safeParseFloat(row.poolDisplay),
      users: Number.isFinite(row.users) ? row.users : 0,
      tieBreaker: randomFn(),
    }))
    .sort((left, right) => {
      if (left.pool !== right.pool) return left.pool - right.pool;
      if (left.users !== right.users) return left.users - right.users;
      if (left.tieBreaker !== right.tieBreaker) return left.tieBreaker - right.tieBreaker;
      return left.tileId - right.tileId;
    });

  return ranked
    .slice(0, safeCount)
    .map((item) => item.tileId)
    .sort((a, b) => a - b);
}

export function scaleManualBetAmount(rawAmount: string, factor: number): string {
  const current = safeParseFloat(rawAmount);
  const base = current > 0 ? current : 10;
  const scaled = Math.max(MIN_BET_PER_TILE_LINEA, base * factor);
  const rounded = Math.round(scaled * 10_000) / 10_000;
  return String(rounded);
}

const PANEL_CARD_CLASS =
  "control-panel flex flex-1 h-full w-full min-w-0 max-w-full box-border flex-col justify-between gap-1.5 border-0 bg-transparent p-0 text-[#f3ece1]";
const PANEL_TITLEBAR_CLASS =
  "bet-panel-titlebar mb-1.5 flex h-5 w-full min-w-0 items-center gap-2 whitespace-nowrap border-b border-[#454a54]/45 pb-1";
const PANEL_TITLE = "lore-display lore-stone-text text-[12px] font-bold uppercase tracking-[0.06em] text-[#f3ece1]";
const FIELD_LABEL = "mb-0.5 block w-full min-w-0 truncate px-0.5 text-xs font-semibold text-[#cbbda9]";
const PANEL_INPUT_CLASS =
  "console-input lore-nums h-11 min-[900px]:h-8.5 w-full min-w-0 max-w-full box-border rounded-lg px-2.5 text-[14px] font-bold text-[#f3ece1] shadow-[inset_0_2px_6px_rgba(0,0,0,0.82)] border border-[#454a54]/50 focus:border-[#78808f]";
const READOUT_BAR_CLASS =
  "console-readout mb-1.5 flex h-8 w-full min-w-0 max-w-full box-border items-center justify-between gap-1.5 overflow-hidden rounded-lg border px-2.5 transition-colors duration-150";
const READOUT_LABEL_CLASS = "min-w-0 truncate text-xs font-semibold text-[#cbbda9]";
const READOUT_VALUE_CLASS = "lore-nums shrink-0 whitespace-nowrap text-xs font-bold";
const ACTION_BUTTON_CLASS =
  "lore-pressable relative w-full min-w-0 max-w-full box-border overflow-visible rounded-lg border-0 bg-transparent h-11 min-[900px]:h-9.5 px-3 text-[13px] font-bold uppercase tracking-[0.05em]";
const QUICK_BUTTON_CLASS =
  "lore-pressable console-chip h-11 min-[900px]:h-7.5 w-full min-w-0 max-w-full box-border truncate rounded-lg border border-[#454a54]/45 bg-[#1f2227]/90 px-2 text-xs font-bold text-[#f3ece1] hover:border-[#636a78]/75 hover:bg-[#2a2e35] disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85 focus-visible:ring-offset-1 focus-visible:ring-offset-[#16181c]";

export type MiningActionVariant = "primary" | "danger" | "locked" | "pending";

export function getStoneCtaPresentation({
  variant,
  disabled,
}: {
  variant: MiningActionVariant;
  disabled: boolean;
}): {
  spriteSrc: string;
  fallbackSrc?: string;
  className: string;
} {
  if (!disabled && variant === "primary") {
    return {
      spriteSrc: BTN_STONE_PRIMARY_SRC,
      fallbackSrc: UI_ASSETS.betPanel.btnStone,
      className:
        "!border-0 !bg-transparent hover:!border-0 hover:!bg-transparent text-[#fff9ef] shadow-none drop-shadow-[0_4px_10px_rgba(0,0,0,0.55)] hover:brightness-112",
    };
  }
  if (variant === "danger") {
    return {
      spriteSrc: BTN_STONE_RED_SRC,
      fallbackSrc: UI_ASSETS.betPanel.btnStone,
      className:
        "!border-0 !bg-transparent hover:!border-0 hover:!bg-transparent text-red-50 shadow-none drop-shadow-[0_4px_10px_rgba(0,0,0,0.55)] hover:brightness-112",
    };
  }
  if (variant === "pending") {
    return {
      spriteSrc: UI_ASSETS.betPanel.btnStone,
      className:
        "!border-0 !bg-transparent hover:!border-0 hover:!bg-transparent text-amber-100 shadow-none drop-shadow-[0_4px_10px_rgba(0,0,0,0.55)]",
    };
  }
  return {
    spriteSrc: UI_ASSETS.betPanel.btnStone,
    className:
      "!border-0 !bg-transparent hover:!border-0 hover:!bg-transparent text-[#cbbda9] shadow-none drop-shadow-[0_3px_8px_rgba(0,0,0,0.5)] disabled:opacity-75",
  };
}

export function getStoneGoldCtaPresentation(disabled: boolean): {
  spriteSrc: string;
  fallbackSrc?: string;
  className: string;
} {
  if (!disabled) {
    return {
      spriteSrc: BTN_STONE_GOLD_SRC,
      fallbackSrc: UI_ASSETS.betPanel.btnStone,
      className:
        "!border-0 !bg-transparent hover:!border-0 hover:!bg-transparent text-amber-50 shadow-none drop-shadow-[0_4px_10px_rgba(0,0,0,0.55)] hover:brightness-112",
    };
  }
  return {
    spriteSrc: UI_ASSETS.betPanel.btnStone,
    className:
      "!border-0 !bg-transparent hover:!border-0 hover:!bg-transparent text-[#cbbda9] shadow-none drop-shadow-[0_3px_8px_rgba(0,0,0,0.5)] disabled:opacity-75",
  };
}

export type AutoMinerFormState = ReturnType<typeof useAutoMinerForm>;

interface ManualMiningActionInput {
  coldBootDefaults: boolean;
  embeddedWalletSyncing?: boolean;
  walletSetupCreating?: boolean;
  isDisabled: boolean;
  isPending: boolean;
  liveStateReady: boolean;
  readOnlyReason?: string | null;
  selectedTilesCount: number;
  walletAuthenticated?: boolean;
  walletConnected: boolean;
}

type WalletCta = "create" | "creating" | "login" | "ready" | "syncing";

export function deriveWalletCta({
  embeddedWalletSyncing = false,
  walletSetupCreating = false,
  walletAuthenticated = false,
  walletConnected,
}: Pick<ManualMiningActionInput, "embeddedWalletSyncing" | "walletSetupCreating" | "walletAuthenticated" | "walletConnected">): WalletCta {
  if (walletConnected) return "ready";
  if (!walletAuthenticated) return "login";
  if (walletSetupCreating) return "creating";
  return embeddedWalletSyncing ? "syncing" : "create";
}

export function deriveManualMiningAction({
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
}: ManualMiningActionInput): {
  disabled: boolean;
  label: string;
  variant: MiningActionVariant;
} {
  const syncing = !liveStateReady && !coldBootDefaults;
  const walletCta = deriveWalletCta({ walletConnected, walletAuthenticated, embeddedWalletSyncing, walletSetupCreating });
  const disabled = Boolean(readOnlyReason) || walletCta === "creating" || walletCta === "syncing" || (walletCta === "ready" && isDisabled);
  const variant: MiningActionVariant = walletCta === "login" || walletCta === "create"
    ? "primary"
    : isPending || syncing || walletCta === "creating" || walletCta === "syncing"
    ? "pending"
    : disabled
      ? "locked"
      : "primary";
  const label = isPending
    ? "BET PENDING"
    : readOnlyReason
        ? "BETTING PAUSED"
        : walletCta === "login"
          ? "LOGIN TO BET"
          : walletCta === "create"
            ? "CREATE WALLET"
            : walletCta === "creating"
              ? "CREATING WALLET..."
              : walletCta === "syncing" || syncing
              ? "SYNCING..."
          : selectedTilesCount > 0
            ? `BET ON ${selectedTilesCount} ${selectedTilesCount === 1 ? "TILE" : "TILES"}`
            : "SELECT TILES";
  return { disabled, label, variant };
}

interface AutoMinerActionInput {
  autoMinePhase: AutoMinePhase;
  coldBootDefaults: boolean;
  demoMode?: boolean;
  embeddedWalletSyncing?: boolean;
  walletSetupCreating?: boolean;
  isAutoMining: boolean;
  isDisabled: boolean;
  isPending: boolean;
  liveStateReady: boolean;
  lowEthForGas?: boolean;
  readOnlyReason?: string | null;
  walletAuthenticated?: boolean;
  walletConnected: boolean;
}

export function deriveAutoMinerAction({
  autoMinePhase,
  coldBootDefaults,
  demoMode = false,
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
}: AutoMinerActionInput): {
  disabled: boolean;
  label: string;
  variant: MiningActionVariant;
} {
  if (isAutoMining) {
    return { disabled: false, label: "STOP BOT", variant: "danger" };
  }
  if (demoMode) {
    return { disabled: true, label: "DEMO MANUAL ONLY", variant: "locked" };
  }
  const walletCta = deriveWalletCta({ walletConnected, walletAuthenticated, embeddedWalletSyncing, walletSetupCreating });
  const disabled = (Boolean(readOnlyReason) && !isAutoMining) || walletCta === "creating" || walletCta === "syncing" || (walletCta === "ready" && (
    isDisabled || autoMinePhase === "retry-wait" || autoMinePhase === "session-expired"
  ));
  const label = isPending
    ? "TX PENDING"
    : readOnlyReason
      ? "BETTING PAUSED"
      : autoMinePhase === "retry-wait"
        ? "RESUME PENDING"
        : autoMinePhase === "session-expired"
          ? "SESSION EXPIRED"
          : walletCta === "login"
              ? "LOGIN TO START"
              : walletCta === "create"
                ? "CREATE WALLET"
                : walletCta === "creating"
                  ? "CREATING WALLET..."
                  : walletCta === "syncing" || (!liveStateReady && !coldBootDefaults)
                  ? "SYNCING..."
              : lowEthForGas
                ? "LOW ETH FOR GAS"
                : "START BOT";
  const variant: MiningActionVariant = walletCta === "login" || walletCta === "create"
    ? "primary"
    : autoMinePhase === "session-expired"
      ? "danger"
      : isPending || walletCta === "creating" || walletCta === "syncing" || autoMinePhase === "retry-wait" || (!liveStateReady && !coldBootDefaults)
        ? "pending"
        : disabled
          ? "locked"
          : "primary";
  return { disabled, label, variant };
}

function formatPanelNumber(value: number | null | undefined, fractionDigits: number, fallback: string) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return formatDecimalTextFixed(String(value), fractionDigits) ?? fallback;
}

function getAutoMinePhaseMeta(phase: AutoMinePhase) {
  switch (phase) {
    case "starting":
      return {
        label: "Starting",
        badgeClass: "text-sky-200",
        defaultProgress: "Bootstrapping wallet, allowance, and tab lock...",
        detail: "Preparing the wallet path before the first automated round.",
      };
    case "restoring":
      return {
        label: "Restoring",
        badgeClass: "text-amber-200",
        defaultProgress: "Restoring saved auto-miner session...",
        detail: "Recovering the previous run after reload, reconnect, or temporary RPC trouble.",
      };
    case "running":
      return {
        label: "Running",
        badgeClass: "text-emerald-200",
        defaultProgress: "Waiting for the next ready epoch and placing bets automatically.",
        detail: "The bot will handle the next eligible round without manual input.",
      };
    case "retry-wait":
      return {
        label: "Recovery queued",
        badgeClass: "text-amber-200",
        defaultProgress: "Auto-miner is paused while the previous run settles. It will resume automatically.",
        detail: "Prevents duplicate bot loops after reloads, reconnects, or temporary RPC trouble.",
      };
    case "session-expired":
      return {
        label: "Session Expired",
        badgeClass: "text-red-200",
        defaultProgress: "Log out, log in again, then reload this page to resume.",
        detail: "The embedded wallet session expired and needs a fresh login.",
      };
    case "idle":
    default:
      return {
        label: "Idle",
        badgeClass: "text-slate-400",
        defaultProgress: null,
        detail: null,
      };
  }
}

export function getManualPendingStageLabel(stage?: ManualBetLifecycleStage | null): string {
  if (stage?.step === "settling") return "Waking round...";
  if (stage?.step === "approving") return "Approving LINEA 1/2";
  if (stage?.step === "signing") return stage.hadApproval ? "Signing bet 2/2" : "Signing bet...";
  if (stage?.step === "confirming") return "Confirming...";
  return "Confirming...";
}

interface ManualBetProps {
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

export const ManualBetPanel = React.memo(function ManualBetPanel({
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
  mobileActionDocked = false,
  hideHeaderTitle = false,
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
}: ManualBetProps) {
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
    if (walletCta === "login") {
      requestWalletLogin();
      return;
    }
    if (walletCta === "create") {
      onWalletSetup?.();
      return;
    }
    if (walletCta === "ready") onMine(betAmount);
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

        {selectedTilesCount > 0 && walletConnected && (
          <div className="mb-1 flex min-h-4 w-full min-w-0 items-center justify-between gap-2 px-0.5 text-xs font-semibold text-[#cbbda9]">
            <span>Bet network fee</span>
            <span
              className={demoMode ? "text-amber-200" : "lore-nums text-sky-200"}
              title={
                demoMode
                  ? "Simulated off-chain demo bet — no gas fee required."
                  : feeEstimateUnavailable && needsApproval
                    ? "First bet approves LINEA spending (step 1/2), then places your bet (step 2/2)."
                    : undefined
              }
            >
              {demoMode
                ? "Simulated (no gas)"
                : feeEstimate
                  ? `~${feeEstimate} ETH`
                  : feeEstimateUnavailable
                    ? needsApproval
                      ? "Approve + bet (2 steps)"
                      : "Unavailable"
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
            <svg className="mt-0.5 h-4 w-4 shrink-0 text-red-300" viewBox="0 0 20 20" fill="currentColor">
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
          aria-describedby={manualButtonDescriptionId}
          onClick={handleManualActionClick}
          disabled={manualAction.disabled}
          variant={manualAction.variant}
          size="sm"
          fullWidth
          className={cn(
            ACTION_BUTTON_CLASS,
            manualStoneCta.className,
            mobileActionDocked && "max-[899px]:hidden",
          )}
        >
          <RasterLayer
            src={
              !manualAction.disabled && manualAction.variant === "primary"
                ? "/assets/ui/btn-stone-primary.webp"
                : manualStoneCta.spriteSrc
            }
            fallbackSrc={UI_ASSETS.betPanel.btnStone}
            fit="fill"
          />
          <span className="lore-display lore-stone-text relative z-10 flex items-center justify-center gap-2">
            {isPending ? (
              <>
                <svg className="h-3.5 w-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                <span>{getManualPendingStageLabel(manualBetStage)}</span>
              </>
            ) : (
              manualAction.label
            )}
          </span>
        </UiButton>

        {stageExplorerUrl && manualBetStage && (
          <div
            role="status"
            aria-live="polite"
            className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-1 text-xs font-semibold text-cyan-100"
          >
            <span className="truncate">
              {manualBetStage.step === "settling"
                ? "Waking dormant round..."
                : manualBetStage.step === "approving"
                  ? "Approving LINEA (1/2)..."
                  : manualBetStage.step === "confirmed"
                    ? "Bet confirmed on-chain"
                    : "Confirming bet on Linea..."}
            </span>
            <a
              href={stageExplorerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 font-bold text-amber-200 underline underline-offset-2 hover:text-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
            >
              Lineascan ↗
            </a>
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
              "lore-display lore-pressable relative mt-1.5 min-h-9 overflow-visible rounded-lg border-0 bg-transparent text-xs font-bold",
              reinvestStoneCta.className,
            )}
          >
            <RasterLayer
              src={!reinvestDisabled ? "/assets/ui/btn-stone-gold.webp" : UI_ASSETS.betPanel.btnStone}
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

        {disabledReason && !isPending && !readOnlyReason && !manualInsufficient && !betAmountError && !manualStatusText && (
          <p id="manual-bet-disabled-reason" className="mt-1.5 text-center text-xs font-medium text-[#cbbda9]">
            {disabledReason}
          </p>
        )}
      </div>
    </div>
  );
});

interface AutoMinerProps {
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
  onToggle: (betStr: string, blocks: number, rounds: number) => void;
  onWalletSetup?: () => void;
}

export const AutoMinerPanel = React.memo(function AutoMinerPanel({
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
  mobileActionDocked = false,
  hideHeaderTitle = false,
  recentWins = [],
  walletAddress = null,
  tileViewData,
  onToggle,
  onWalletSetup,
}: AutoMinerProps) {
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
  const lineaDeficit = insufficientBalance && balance !== null ? Math.max(0, totalCost - balance) : 0;
  const displayCycleCount = Math.max(1, Number(displayCycles) || 1);
  const totalCostDisplay = formatPanelNumber(totalCost, 2, "0.00");
  const totalCostWholeDisplay = formatPanelNumber(totalCost, 0, "0");
  const costPerRoundDisplay = formatPanelNumber(totalCost / displayCycleCount, 2, "0.00");
  const totalCostCompact = formatHubCompactAmount(totalCostDisplay);
  const totalCostWholeCompact = formatHubCompactAmount(totalCostWholeDisplay);
  const costPerRoundCompact = formatHubCompactAmount(costPerRoundDisplay);
  const balanceDisplay = formatPanelNumber(balance, 2, "0.00");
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
    if (demoMode) return;
    if (walletCta === "login") {
      requestWalletLogin();
      return;
    }
    if (walletCta === "create") {
      onWalletSetup?.();
      return;
    }
    if (walletCta === "ready") {
      form.handleTargetsBlur?.();
      form.handleCyclesBlur?.();
      onToggle(betSize, committedTargetsForStart(), committedCyclesForStart());
    }
  };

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

            <div className="mb-1.5 grid w-full min-w-0 max-w-full grid-cols-3 gap-1.5">
              <SmallInput
                label="Bet Size"
                value={displayBetSize}
                onChange={setBetSize}
                disabled={sliderDisabled}
                inputMode="decimal"
                errorText={betSizeError}
                accent="sky"
                compact
              />
              <SmallInput
                label="Targets"
                value={form.targetsInput ?? String(displayTargets)}
                onChange={handleTargetsChange}
                onBlur={form.handleTargetsBlur}
                disabled={sliderDisabled}
                inputMode="numeric"
                accent="sky"
                compact
              />
              <SmallInput
                label="Rounds"
                value={form.cyclesInput ?? String(displayCycles)}
                onChange={handleCyclesChange}
                onBlur={form.handleCyclesBlur}
                disabled={sliderDisabled}
                inputMode="numeric"
                accent="sky"
                compact
              />
            </div>

            <div className="mb-1.5 flex w-full min-w-0 max-w-full box-border flex-col gap-2 rounded-lg border border-[#454a54]/45 bg-[#16181c]/92 px-2.5 py-2">
              <div className="min-w-0 w-full">
                <div className="mb-0.5 flex items-center justify-between gap-2 text-xs font-semibold">
                  <span className="truncate text-[#cbbda9]">Tiles per round</span>
                  <span className="lore-nums shrink-0 font-bold text-cyan-200">{targetsClamped} / {GRID_SIZE}</span>
                </div>
                <div className="relative flex h-4.5 w-full items-center">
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
                        "lore-pressable lore-nums max-[899px]:min-h-11 min-[900px]:h-6 w-full min-w-0 rounded-md border px-1 text-xs font-bold leading-none transition-colors disabled:pointer-events-none disabled:opacity-45 touch-manipulation select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85 focus-visible:ring-offset-1 focus-visible:ring-offset-[#16181c]",
                        targetsClamped === preset
                          ? "border-cyan-300/65 bg-[#2a2e35] text-cyan-50 shadow-[inset_0_1px_0_rgba(165,243,252,0.22)]"
                          : "border-[#454a54]/50 bg-[#1f2227] text-[#cbbda9] hover:border-[#68707e]/80 hover:bg-[#2a2e35] hover:text-[#f3ece1]",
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
                <div className="relative flex h-4.5 w-full items-center">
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
                        "lore-pressable lore-nums max-[899px]:min-h-11 min-[900px]:h-6 w-full min-w-0 rounded-md border px-0.5 text-xs font-bold leading-none transition-colors disabled:pointer-events-none disabled:opacity-45 touch-manipulation select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/85 focus-visible:ring-offset-1 focus-visible:ring-offset-[#16181c]",
                        cyclesSliderClamped === preset
                          ? "border-amber-300/65 bg-[#2a2e35] text-[#fff8ec] shadow-[inset_0_1px_0_rgba(255,243,209,0.24)]"
                          : "border-[#454a54]/50 bg-[#1f2227] text-[#cbbda9] hover:border-[#68707e]/80 hover:bg-[#2a2e35] hover:text-[#f3ece1]",
                      )}
                    >
                      {preset === 1000 ? "1,000" : preset}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {insufficientBalance && (
              <div className="mb-1.5 flex w-full min-w-0 items-start gap-2 rounded-lg border border-red-400/35 bg-red-500/12 px-2.5 py-1.5">
                <svg className="mt-0.5 h-4 w-4 shrink-0 text-red-300" viewBox="0 0 20 20" fill="currentColor">
                  <path
                    fillRule="evenodd"
                    d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z"
                    clipRule="evenodd"
                  />
                </svg>
                <span className="lore-nums min-w-0 text-xs font-semibold leading-snug text-red-200">
                  Need {totalCostDisplay}, have {balanceDisplay}; top up {lineaDeficitDisplay} LINEA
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
          aria-describedby={autoButtonDescriptionId}
          onClick={handleAutoActionClick}
          disabled={autoAction.disabled}
          variant={autoAction.variant}
          size="sm"
          fullWidth
          className={cn(
            ACTION_BUTTON_CLASS,
            autoStoneCta.className,
            mobileActionDocked && "max-[899px]:hidden",
          )}
        >
          <RasterLayer
            src={
              autoAction.variant === "danger"
                ? "/assets/ui/btn-stone-red.webp"
                : !autoAction.disabled && autoAction.variant === "primary"
                  ? "/assets/ui/btn-stone-primary.webp"
                  : autoStoneCta.spriteSrc
            }
            fallbackSrc={UI_ASSETS.betPanel.btnStone}
            fit="fill"
          />
          <span className="lore-display lore-stone-text relative z-10">{autoAction.label}</span>
        </UiButton>

        {autoAction.disabled && disabledReason && !isAutoMining && !demoMode && (
          <p id="auto-miner-disabled-reason" className="mt-1 text-center text-xs font-medium leading-tight text-[#cbbda9]">
            {disabledReason}
          </p>
        )}
      </div>
    </div>
  );
});

const SmallInput = React.memo(function SmallInput({
  label,
  value,
  onChange,
  onBlur,
  disabled,
  type = "text",
  inputMode,
  errorText,
  min,
  max,
  className = "",
  accent = "violet",
  compact = false,
  tabIndex,
}: {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  onBlur?: () => void;
  disabled: boolean;
  type?: string;
  inputMode?: "decimal" | "numeric";
  errorText?: string | null;
  min?: number;
  max?: number;
  className?: string;
  accent?: "violet" | "sky";
  compact?: boolean;
  tabIndex?: number;
}) {
  const inputId = `small-input-${label.toLowerCase().replace(/\s+/g, "-")}`;
  const inputAccent =
    accent === "sky"
      ? "border-[#454a54]/50 focus:border-[#78808f]"
      : "border-[#454a54]/50 focus:border-amber-300/65";

  return (
    <div className={cn("min-w-0 w-full max-w-full", className)}>
      <label htmlFor={inputId} className={`${FIELD_LABEL} ${compact ? "pt-0" : "pt-0.5"}`}>
        {label}
      </label>
      <UiInput
        id={inputId}
        type={type}
        inputMode={inputMode}
        value={String(value)}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        disabled={disabled}
        min={min}
        max={max}
        tabIndex={tabIndex}
        tone={errorText ? "danger" : "default"}
        errorText={errorText ?? undefined}
        wrapperClassName="w-full min-w-0 max-w-full"
        className={cn(
          PANEL_INPUT_CLASS,
          inputAccent,
        )}
      />
    </div>
  );
});

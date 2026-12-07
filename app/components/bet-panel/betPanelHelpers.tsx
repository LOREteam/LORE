"use client";

import React from "react";
import type { AutoMinePhase, ManualBetLifecycleStage } from "../../hooks/useMining.types";
import { GRID_SIZE, MIN_BET_PER_TILE_LINEA } from "../../lib/constants";
import {
  AUTO_MINER_MAX_UI_ROUNDS,
  useAutoMinerForm,
} from "../../hooks/useAutoMinerForm";
import { formatDecimalTextFixed } from "../../lib/balanceFormatting";
import { cn } from "../../lib/cn";
import { safeParseFloat } from "../../lib/utils";
import { UiInput } from "../ui/UiInput";
import { UI_ASSETS } from "../../../config/uiAssets";

export const BTN_STONE_PRIMARY_SRC = UI_ASSETS.betPanel.btnStonePrimary;
export const BTN_STONE_RED_SRC = UI_ASSETS.betPanel.btnStoneRed;
export const BTN_STONE_GOLD_SRC = UI_ASSETS.betPanel.btnStoneGold;
export const PARCHMENT_BET_MANUAL_SRC = UI_ASSETS.betPanel.parchmentBetManual;
export const PARCHMENT_BET_AUTO_SRC = UI_ASSETS.betPanel.parchmentBetAuto;
export const PARCHMENT_BET_CHAT_SRC = UI_ASSETS.betPanel.parchmentBetChat;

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
export const AUTO_MINER_TILE_PRESETS = [1, 3, 5, 10, 15, 25] as const;
export const AUTO_MINER_ROUND_PRESETS = [10, 50, 100, 250, 500, 1000] as const;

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

export const MANUAL_STAKE_PRESETS = ["1", "2", "5", "50"] as const;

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

export const PANEL_CARD_CLASS =
  "control-panel flex flex-1 h-full w-full min-w-0 max-w-full box-border flex-col justify-between gap-1.5 border-0 bg-transparent p-0 text-[#f3ece1]";
export const PANEL_TITLEBAR_CLASS =
  "bet-panel-titlebar mb-1.5 flex h-5 w-full min-w-0 items-center gap-2 whitespace-nowrap border-b border-[#454a54]/45 pb-1";
export const PANEL_TITLE = "lore-display lore-stone-text text-[12px] font-bold uppercase tracking-[0.06em] text-[#f3ece1]";
export const FIELD_LABEL = "mb-0.5 block w-full min-w-0 truncate px-0.5 text-xs font-semibold text-[#cbbda9]";
export const PANEL_INPUT_CLASS =
  "console-input lore-nums h-11 min-[900px]:h-8.5 w-full min-w-0 max-w-full box-border rounded-lg px-2.5 text-[14px] font-bold text-[#f3ece1] shadow-[inset_0_2px_6px_rgba(0,0,0,0.82)] border border-[#454a54]/50 focus:border-[#78808f]";
export const READOUT_BAR_CLASS =
  "console-readout mb-1.5 flex h-8 w-full min-w-0 max-w-full box-border items-center justify-between gap-1.5 overflow-hidden rounded-lg border px-2.5 transition-colors duration-150";
export const READOUT_LABEL_CLASS = "min-w-0 truncate text-xs font-semibold text-[#cbbda9]";
export const READOUT_VALUE_CLASS = "lore-nums shrink-0 whitespace-nowrap text-xs font-bold";
export const ACTION_BUTTON_CLASS =
  "lore-pressable relative w-full min-w-0 max-w-full box-border overflow-visible rounded-lg border-0 bg-transparent h-11 min-[900px]:h-9.5 px-3 text-[13px] font-bold uppercase tracking-[0.05em]";
export const QUICK_BUTTON_CLASS =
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

export type WalletCta = "create" | "creating" | "login" | "ready" | "syncing";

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

export function formatPanelNumber(value: number | null | undefined, fractionDigits: number, fallback: string) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return formatDecimalTextFixed(String(value), fractionDigits) ?? fallback;
}

export function getAutoMinePhaseMeta(phase: AutoMinePhase) {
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


export const SmallInput = React.memo(function SmallInput({
  label,
  value,
  onChange,
  onBlur,
  disabled,
  inputMode,
  errorText,
  className = "",
}: {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  onBlur?: () => void;
  disabled: boolean;
  inputMode?: "decimal" | "numeric";
  errorText?: string | null;
  className?: string;
}) {
  const inputId = `small-input-${label.toLowerCase().replace(/\s+/g, "-")}`;

  return (
    <div className={cn("min-w-0 w-full max-w-full", className)}>
      <label htmlFor={inputId} className={`${FIELD_LABEL} pt-0`}>
        {label}
      </label>
      <UiInput
        id={inputId}
        type="text"
        inputMode={inputMode}
        value={String(value)}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        disabled={disabled}
        tone={errorText ? "danger" : "default"}
        errorText={errorText ?? undefined}
        wrapperClassName="w-full min-w-0 max-w-full"
        className={cn(
          PANEL_INPUT_CLASS,
          "border-[#454a54]/50 focus:border-[#78808f]",
        )}
      />
    </div>
  );
});

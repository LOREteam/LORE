"use client";

import React, { useEffect, useRef, useState } from "react";
import { getExplorerAddressUrl } from "../../lib/explorerLinks";
import { formatCompactNumberString } from "../../lib/compactNumber";
import { shortenAddress } from "../../lib/utils";
import { useDemoMode } from "../../hooks/useDemoMode";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import {
  PRIVY_LOGIN_ACCESSIBLE_NAME,
  type PrivyLoginUiState,
} from "../../hooks/usePrivyLoginAccessibility";
import {
  UNKNOWN_WALLET_BALANCE_DATA_STATUS,
  type WalletBalanceDataStatus,
} from "../../lib/walletBalanceDataStatus";
import { UiButton } from "../ui/UiButton";
import { UI_ASSETS } from "../../../config/uiAssets";
import { RasterLayer } from "../ui/RasterAsset";
import { uiTokens } from "../ui/tokens";

const LOW_ETH_GAS_THRESHOLD = 0.0005;

interface HeaderWalletCardProps {
  authenticated: boolean;
  loginState: PrivyLoginUiState;
  embeddedWalletAddress: string | null;
  embeddedWalletSyncing: boolean;
  embeddedAddressCopied: boolean;
  onCopyEmbeddedAddress: () => void;
  onLogin: (trigger: HTMLButtonElement, focusFallback?: HTMLElement | null) => void;
  onLogout: () => void;
  onOpenWalletSettings: () => void;
  privyEthBalance: string;
  privyEthBalanceStatus?: WalletBalanceDataStatus;
  privyTokenBalance: string;
  privyTokenBalanceStatus?: WalletBalanceDataStatus;
  muted?: boolean;
  onToggleMute?: () => void;
}

function HeaderWalletUtilityBar({
  demoEnabled,
  onToggleDemo,
  muted,
  onToggleMute,
  reducedMotion,
  onToggleMotion,
}: {
  demoEnabled: boolean;
  onToggleDemo: () => void;
  muted: boolean;
  onToggleMute?: () => void;
  reducedMotion: boolean;
  onToggleMotion: () => void;
}) {
  return (
    <div
      role="group"
      aria-label="Miner vault quick switches"
      className="grid w-full grid-cols-[minmax(0,1.28fr)_minmax(0,1.04fr)_minmax(0,0.74fr)] gap-1.5"
    >
      {/* Forged Demo relic switch */}
      <button
        type="button"
        data-testid="wallet-demo-toggle"
        onClick={onToggleDemo}
        aria-pressed={demoEnabled}
        aria-label={demoEnabled ? "Disable Demo Mode" : "Enable Demo Mode"}
        title={demoEnabled ? "Demo Mode ON — click for live chain" : "Practice in Demo Mode (1,000 virtual LINEA)"}
        className={`lore-display lore-pressable touch-manipulation select-none group relative inline-flex min-h-11 min-w-11 min-[900px]:min-h-7 min-[900px]:min-w-0 min-[900px]:h-7 items-center justify-center gap-1.5 overflow-hidden rounded-lg border px-2 text-xs min-[900px]:text-[10.5px] font-bold uppercase tracking-[0.05em] whitespace-nowrap transition-[border-color,box-shadow,filter,transform] duration-150 ${uiTokens.focusRing} ${
          demoEnabled
            ? "border-amber-300/80 bg-linear-to-b from-[#4c3314] via-[#34210c] to-[#231508] text-amber-100 shadow-[inset_0_1px_0_rgba(254,240,138,0.42),0_0_12px_rgba(245,158,11,0.32),0_3px_6px_rgba(0,0,0,0.7)] hover:brightness-112"
            : "border-[#8c6b4d]/50 bg-linear-to-b from-[#262329] via-[#1c1a20] to-[#131217] text-[#dfd1bc] shadow-[inset_0_1px_0_rgba(255,232,198,0.14),0_3px_6px_rgba(0,0,0,0.68)] hover:border-amber-300/55 hover:text-[#fff6e5] hover:brightness-110"
        }`}
      >
        <RasterLayer
          src={demoEnabled ? UI_ASSETS.betPanel.btnStoneGold : UI_ASSETS.betPanel.btnChip}
          fit="fill"
          className={demoEnabled ? "opacity-75" : "opacity-55"}
        />
        <span
          aria-hidden="true"
          className={`relative z-10 h-2 w-2 shrink-0 transition-transform duration-150 ${
            demoEnabled
              ? "scale-110 bg-amber-300 shadow-[0_0_8px_rgba(251,191,36,0.95)]"
              : "bg-[#8c6b4d]/70 group-hover:bg-amber-300/75"
          }`}
          style={{ clipPath: "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)" }}
        />
        <span className="lore-stone-text relative z-10">{demoEnabled ? "Exit Demo" : "Demo"}</span>
      </button>

      {/* Forged Sound chime relic switch */}
      <button
        type="button"
        data-testid="wallet-sound-toggle"
        onClick={() => onToggleMute?.()}
        aria-pressed={!muted}
        aria-label={muted ? "Unmute sounds" : "Mute sounds"}
        title={muted ? "Unmute sounds" : "Mute sounds"}
        className={`lore-display lore-pressable touch-manipulation select-none group relative inline-flex min-h-11 min-w-11 min-[900px]:min-h-7 min-[900px]:min-w-0 min-[900px]:h-7 items-center justify-center gap-1 overflow-hidden rounded-lg border px-2 text-xs min-[900px]:text-[10.5px] font-bold uppercase tracking-[0.05em] transition-[border-color,box-shadow,filter,transform] duration-150 ${uiTokens.focusRing} ${
          !muted
            ? "border-amber-300/65 bg-linear-to-b from-[#36291c] via-[#251d16] to-[#18130f] text-[#fff4de] shadow-[inset_0_1px_0_rgba(254,240,138,0.28),0_0_10px_rgba(245,158,11,0.22),0_3px_6px_rgba(0,0,0,0.68)] hover:brightness-112"
            : "border-[#8c6b4d]/45 bg-linear-to-b from-[#232127] via-[#1a181e] to-[#121116] text-[#bfb2a0] shadow-[inset_0_1px_0_rgba(255,232,198,0.1),0_3px_6px_rgba(0,0,0,0.68)] hover:border-[#b08962]/65 hover:text-[#f3ece1] hover:brightness-110"
        }`}
      >
        <RasterLayer
          src={UI_ASSETS.betPanel.btnChip}
          fit="fill"
          className={!muted ? "opacity-65" : "opacity-48"}
        />
        {muted ? (
          <svg aria-hidden="true" className="relative z-10 h-3.5 w-3.5 shrink-0 text-[#9c9082] group-hover:text-[#dfd1bc]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
          </svg>
        ) : (
          <svg aria-hidden="true" className="relative z-10 h-3.5 w-3.5 shrink-0 text-amber-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.536 8.464a5 5 0 010 7.072M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
          </svg>
        )}
        <span className="lore-stone-text relative z-10 truncate">Sound</span>
      </button>

      {/* Forged Arcane FX crystal switch */}
      <button
        type="button"
        data-testid="wallet-fx-toggle"
        onClick={onToggleMotion}
        aria-pressed={!reducedMotion}
        aria-label={reducedMotion ? "Enable motion effects" : "Reduce motion effects"}
        title={reducedMotion ? "Motion effects OFF — click to enable" : "Motion effects ON — click to reduce"}
        className={`lore-display lore-pressable touch-manipulation select-none group relative inline-flex min-h-11 min-w-11 min-[900px]:min-h-7 min-[900px]:min-w-0 min-[900px]:h-7 items-center justify-center gap-1 overflow-hidden rounded-lg border px-2 text-xs min-[900px]:text-[10.5px] font-bold uppercase tracking-[0.05em] transition-[border-color,box-shadow,filter,transform] duration-150 ${uiTokens.focusRing} ${
          !reducedMotion
            ? "border-cyan-300/60 bg-linear-to-b from-[#1a2c38] via-[#15202b] to-[#101620] text-cyan-50 shadow-[inset_0_1px_0_rgba(165,243,252,0.28),0_0_10px_rgba(34,211,238,0.24),0_3px_6px_rgba(0,0,0,0.68)] hover:brightness-114"
            : "border-[#8c6b4d]/45 bg-linear-to-b from-[#232127] via-[#1a181e] to-[#121116] text-[#bfb2a0] shadow-[inset_0_1px_0_rgba(255,232,198,0.1),0_3px_6px_rgba(0,0,0,0.68)] hover:border-cyan-300/45 hover:text-[#f3ece1] hover:brightness-110"
        }`}
      >
        <RasterLayer
          src={UI_ASSETS.betPanel.btnChip}
          fit="fill"
          className={!reducedMotion ? "opacity-55" : "opacity-48"}
        />
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="currentColor"
          className={`relative z-10 h-3 w-3 shrink-0 transition-colors ${
            !reducedMotion
              ? "text-cyan-300"
              : "text-[#8c8276] group-hover:text-cyan-200/75"
          }`}
        >
          <path d="M8 1.2 9.65 6.35 14.8 8 9.65 9.65 8 14.8 6.35 9.65 1.2 8 6.35 6.35 8 1.2Z" />
        </svg>
        <span className="lore-stone-text relative z-10 truncate">FX</span>
      </button>
    </div>
  );
}

function HeaderWalletActionPills({
  onLogout,
  onOpenWalletSettings,
}: Pick<HeaderWalletCardProps, "onLogout" | "onOpenWalletSettings">) {
  const [confirmLogout, setConfirmLogout] = useState(false);

  useEffect(() => {
    if (!confirmLogout) return;
    const timeoutId = window.setTimeout(() => setConfirmLogout(false), 3500);
    return () => window.clearTimeout(timeoutId);
  }, [confirmLogout]);

  return (
    <div className="flex w-full items-center gap-1.5">
      <button
        type="button"
        onClick={() => {
          setConfirmLogout(false);
          onOpenWalletSettings();
        }}
        aria-label="Settings"
        title="Wallet settings"
        className={`lore-display lore-stone-text lore-pressable touch-manipulation select-none relative inline-flex h-11 min-w-11 flex-1 min-[900px]:h-7.5 items-center justify-center gap-1.5 overflow-hidden rounded-md border border-[#454a54]/55 bg-[#23262c] px-3 text-xs font-bold uppercase tracking-[0.05em] text-[#f3ece1] shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] hover:brightness-115 ${uiTokens.focusRing}`}
      >
        <RasterLayer src={UI_ASSETS.betPanel.btnChip} fallbackSrc={UI_ASSETS.sidebar.navStone} fit="fill" />
        <svg
          aria-hidden="true"
          className="relative z-10 h-3.5 w-3.5 shrink-0 text-[#dfd4c3]"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
        <span className="relative z-10">Settings</span>
      </button>
      <button
        type="button"
        data-testid="wallet-logout-button"
        onClick={() => {
          if (!confirmLogout) {
            setConfirmLogout(true);
            return;
          }
          setConfirmLogout(false);
          onLogout();
        }}
        aria-label={confirmLogout ? "Confirm log out" : "Log out"}
        title={confirmLogout ? "Tap again to confirm log out" : "Log out (tap twice to confirm)"}
        className={`lore-display lore-pressable touch-manipulation select-none relative inline-flex h-11 min-w-11 min-[900px]:h-7.5 min-[900px]:min-w-[4.4rem] items-center justify-center overflow-hidden rounded-md border px-3 text-xs font-bold uppercase tracking-[0.05em] transition-[transform,filter,border-color,background-color] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 focus-visible:ring-offset-1 focus-visible:ring-offset-[#161114] ${
          confirmLogout
            ? "border-red-300/85 bg-[#5c1d22] text-red-50 ring-1 ring-red-400/45 shadow-[inset_0_1px_0_rgba(254,226,226,0.34)] hover:brightness-115"
            : "border-red-400/55 bg-[#3d171b] text-red-100 shadow-[inset_0_1px_0_rgba(254,202,202,0.22)] hover:border-red-300/75 hover:brightness-112"
        }`}
      >
        <RasterLayer
          src={UI_ASSETS.betPanel.btnStoneRed}
          fallbackSrc={UI_ASSETS.betPanel.btnChip}
          fit="fill"
          className={confirmLogout ? "opacity-92 brightness-110" : "opacity-88"}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[1] bg-gradient-to-b from-red-500/20 via-red-950/32 to-black/38"
        />
        <span className="lore-stone-text relative z-10 text-red-50">
          {confirmLogout ? "Sure?" : "Out"}
        </span>
      </button>
    </div>
  );
}

interface BalanceDeltaIndicator {
  key: number;
  direction: "up" | "down";
  label: string;
}

function parseNumericBalanceValue(raw: string): number | null {
  const cleaned = raw.replace(/,/g, "").trim();
  if (!cleaned || cleaned === "—" || cleaned === "Unavailable" || cleaned === "Error") return null;
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatBalanceDeltaLabel(diff: number, decimals: number): string {
  const sign = diff > 0 ? "+" : "-";
  const abs = Math.abs(diff);
  if (abs < Math.pow(10, -decimals)) {
    return `${sign}<${Math.pow(10, -decimals).toFixed(decimals)}`;
  }
  return `${sign}${abs.toFixed(decimals).replace(/\.?0+$/, (m) => (m.startsWith(".") ? "" : m))}`;
}

function useBalanceDeltaIndicator(rawValue: string, decimals: number): BalanceDeltaIndicator | null {
  const prevValueRef = useRef<number | null>(null);
  const seqRef = useRef(0);
  const [delta, setDelta] = useState<BalanceDeltaIndicator | null>(null);

  useEffect(() => {
    const parsed = parseNumericBalanceValue(rawValue);
    if (parsed === null) return;
    const prev = prevValueRef.current;
    prevValueRef.current = parsed;
    if (prev === null) return;

    const diff = parsed - prev;
    if (Math.abs(diff) < 1e-8) return;

    seqRef.current += 1;
    setDelta({
      key: seqRef.current,
      direction: diff > 0 ? "up" : "down",
      label: formatBalanceDeltaLabel(diff, decimals),
    });

    const timer = window.setTimeout(() => {
      setDelta(null);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [rawValue, decimals]);

  return delta;
}

type HeaderWalletBalanceState = "error" | "loading" | "refreshing" | "ready" | "stale" | "unavailable";

export function formatHeaderWalletBalanceUpdatedAt(updatedAt: number | null): string | null {
  if (!updatedAt || !Number.isSafeInteger(updatedAt) || updatedAt <= 0) return null;
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.toISOString().slice(11, 16)} UTC`;
}

export function getHeaderWalletBalancePresentation(
  asset: "ETH" | "LINEA",
  value: string,
  status: WalletBalanceDataStatus,
): {
  state: HeaderWalletBalanceState;
  text: string;
  suffix: string;
  label: string;
} {
  const hasKnownValue = Boolean(value.trim() && value !== "—");
  if (status.error) {
    return {
      state: "error",
      text: hasKnownValue ? value : "Error",
      suffix: asset,
      label: hasKnownValue
        ? `${asset} balance RPC error; showing last known ${value}`
        : `${asset} balance unavailable after RPC error`,
    };
  }
  if (status.fetching && hasKnownValue) {
    return {
      state: "refreshing",
      text: value,
      suffix: asset,
      label: `${asset} balance refreshing; showing last known ${value}`,
    };
  }
  if (status.fetching) {
    return { state: "loading", text: "", suffix: asset, label: `${asset} balance loading` };
  }
  if (status.stale && hasKnownValue) {
    return {
      state: "stale",
      text: value,
      suffix: asset,
      label: `${asset} balance stale; showing last known ${value}`,
    };
  }
  if (!value.trim() || value === "—") {
    return { state: "unavailable", text: "Unavailable", suffix: asset, label: `${asset} balance unavailable` };
  }
  return { state: "ready", text: value, suffix: asset, label: `${asset} balance ${value}` };
}

export const HeaderWalletCard = React.memo(function HeaderWalletCard({
  authenticated,
  loginState,
  embeddedWalletAddress,
  embeddedWalletSyncing,
  embeddedAddressCopied,
  onCopyEmbeddedAddress,
  onLogin,
  onLogout,
  onOpenWalletSettings,
  privyEthBalance,
  privyEthBalanceStatus = UNKNOWN_WALLET_BALANCE_DATA_STATUS,
  privyTokenBalance,
  privyTokenBalanceStatus = UNKNOWN_WALLET_BALANCE_DATA_STATUS,
  muted = false,
  onToggleMute,
}: HeaderWalletCardProps) {
  const { demoState, setDemoEnabled } = useDemoMode();
  const { reducedMotion, setReducedMotion } = useReducedMotion();

  const explorerAddressUrl = getExplorerAddressUrl(embeddedWalletAddress);
  const ethBalancePresentation = getHeaderWalletBalancePresentation("ETH", privyEthBalance, privyEthBalanceStatus);
  const tokenBalancePresentation = getHeaderWalletBalancePresentation("LINEA", privyTokenBalance, privyTokenBalanceStatus);
  const tokenCompact = formatCompactNumberString(tokenBalancePresentation.text);
  const ethCompact = formatCompactNumberString(ethBalancePresentation.text);

  const tokenTitle = tokenCompact.isCompact
    ? `${tokenCompact.full} LINEA — ${tokenBalancePresentation.label}`
    : tokenBalancePresentation.label;
  const ethTitle = ethCompact.isCompact
    ? `${ethCompact.full} ETH — ${ethBalancePresentation.label}`
    : ethBalancePresentation.label;

  const parsedEth = parseNumericBalanceValue(privyEthBalance);
  const hasKnownEthReading =
    parsedEth !== null &&
    (ethBalancePresentation.state === "ready" ||
      ethBalancePresentation.state === "refreshing" ||
      ethBalancePresentation.state === "stale");
  const isLowEth = hasKnownEthReading && parsedEth < LOW_ETH_GAS_THRESHOLD;

  const tokenDelta = useBalanceDeltaIndicator(privyTokenBalance, 2);
  const ethDelta = useBalanceDeltaIndicator(privyEthBalance, 4);
  const hasDownPulse = tokenDelta?.direction === "down" || ethDelta?.direction === "down";
  const hasUpPulse = !hasDownPulse && (tokenDelta?.direction === "up" || ethDelta?.direction === "up");
  const ethBalanceClass = ethBalancePresentation.state === "error"
    ? "font-semibold text-red-200"
    : ethBalancePresentation.state === "unavailable"
      ? "font-semibold text-amber-200"
      : ethBalancePresentation.state === "stale"
        ? "text-amber-200/90"
        : "text-sky-200";
  const tokenBalanceClass = tokenBalancePresentation.state === "error"
    ? "text-red-200"
    : tokenBalancePresentation.state === "unavailable"
      ? "text-amber-200/90"
      : tokenBalancePresentation.state === "stale"
        ? "text-amber-100"
        : "text-[#f3f1ee]";
  const showLoginReload = Boolean(
    loginState.error && (loginState.error.includes("still loading") || loginState.error.includes("timed out")),
  );

  return (
    <div
      id="header-wallet-card"
      data-privy-login-focus-root
      role="group"
      aria-label={authenticated ? "Wallet account" : "Wallet login"}
      tabIndex={-1}
      className={`hud-glass relative min-[900px]:col-span-4 min-[900px]:h-full min-w-0 flex flex-col justify-between border-0 bg-transparent transition-colors duration-200 overflow-visible ${
        hasDownPulse
          ? "ring-1 ring-red-400/70 rounded-xl"
          : hasUpPulse
            ? "ring-1 ring-emerald-400/70 rounded-xl"
            : ""
      }`}
    >
      <RasterLayer
        src={UI_ASSETS.header.panelWallet}
        fallbackSrc={UI_ASSETS.header.panelStone}
        fit="fill"
      />
      <div className="relative z-10 flex flex-1 flex-col justify-between gap-1 sm:gap-1.5 px-3 py-2 sm:px-[1.125rem] sm:pt-[1.05rem] sm:pb-3 min-[900px]:px-[1.375rem] min-[900px]:pt-[1.125rem] min-[900px]:pb-2.5">
        {!authenticated ? (
          <div className="flex h-full flex-col justify-between gap-1 sm:gap-1.5">
            <span id="header-privy-login-status" className="sr-only" role="status" aria-live="polite" aria-atomic="true">
              {loginState.statusAnnouncement}
            </span>

            {/* Guest Top Strip */}
            <div className="hidden sm:flex w-full items-center justify-between gap-2 border-b border-[#454a54]/45 px-0.5 pb-1">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    demoState.enabled
                      ? "bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.85)]"
                      : "bg-[#6b7280]"
                  }`}
                />
                <span className="lore-display truncate text-xs font-bold uppercase tracking-[0.06em] text-[#f3ece1]">
                  Guest Miner
                </span>
              </span>
              <span className="shrink-0 rounded border border-[#454a54]/55 bg-[#1b1d21]/92 px-1.5 py-0.5 text-xs font-bold tracking-[0.04em] text-[#cbbda9]">
                Linea L2
              </span>
            </div>

            {/* Guest Concise Vault Status + Tactile Stone Login CTA */}
            <div className="flex flex-col items-center justify-center gap-1 sm:gap-1.5">
              <p className="hidden sm:block w-full min-w-0 truncate text-center text-xs font-medium leading-tight text-[#dfd4c3]">
                1,000 virtual LINEA in Demo or connect wallet
              </p>
              <UiButton
                id="header-privy-login-trigger"
                onClick={(event) => onLogin(event.currentTarget, event.currentTarget.closest<HTMLElement>("[data-privy-login-focus-root]"))}
                aria-label={PRIVY_LOGIN_ACCESSIBLE_NAME}
                aria-describedby="header-privy-login-status"
                aria-haspopup="dialog"
                aria-expanded={loginState.modalOpen}
                aria-busy={loginState.busy}
                disabled={loginState.disabled}
                title={
                  !loginState.error && loginState.modalOpen
                    ? "Wallet login dialog is open"
                    : loginState.error
                      ? loginState.error
                      : loginState.busy
                        ? "Wallet login is still loading"
                        : "Open wallet login"
                }
                variant={!loginState.disabled ? "primary" : "pending"}
                size="md"
                fullWidth
                className="lore-pressable relative h-11 min-h-11 min-[900px]:h-9 min-[900px]:min-h-9 overflow-visible rounded-lg !border-0 !bg-transparent hover:!bg-transparent hover:brightness-112 px-4 py-1.5 text-[13px] font-bold"
              >
                <RasterLayer
                  src={!loginState.disabled ? UI_ASSETS.betPanel.btnStoneConnect : UI_ASSETS.betPanel.btnStone}
                  fallbackSrc={UI_ASSETS.betPanel.btnStone}
                  fit="fill"
                />
                <span
                  className={`lore-display lore-stone-text relative z-10 tracking-[0.06em] ${
                    !loginState.disabled
                      ? "text-[#fff5dc] [text-shadow:0_2px_4px_rgba(0,0,0,0.94),0_0_12px_rgba(251,191,36,0.28)]"
                      : "text-[#dfd4c3]"
                  }`}
                >
                  {loginState.buttonText}
                </span>
              </UiButton>

              {loginState.error && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex min-h-8 w-full items-center justify-center gap-2 rounded-md border border-red-400/35 bg-[#231619]/90 px-2 py-1"
                >
                  <p className="min-w-0 truncate text-center text-xs font-medium leading-tight text-red-200">
                    {loginState.error}
                  </p>
                  {showLoginReload && (
                    <button
                      type="button"
                      onClick={() => window.location.reload()}
                      aria-label="Reload page to retry wallet login"
                      title="Reload page to retry wallet login"
                      className="touch-manipulation select-none inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-red-400/35 bg-[#34161a] px-2.5 py-1 text-xs font-semibold text-red-100 outline-none transition-colors hover:border-red-300/50 hover:bg-[#451c21] focus-visible:ring-2 focus-visible:ring-red-400 focus-visible:ring-offset-1 focus-visible:ring-offset-[#161114]"
                    >
                      Reload
                    </button>
                  )}
                </div>
              )}
            </div>

            <HeaderWalletUtilityBar
              demoEnabled={demoState.enabled}
              onToggleDemo={() => setDemoEnabled(!demoState.enabled)}
              muted={muted}
              onToggleMute={onToggleMute}
              reducedMotion={reducedMotion}
              onToggleMotion={() => setReducedMotion(!reducedMotion)}
            />
          </div>
        ) : embeddedWalletAddress ? (
          <div className="flex flex-1 flex-col justify-between gap-1 sm:gap-1.5">
            {/* Authenticated Top Strip: Identity + Gas Readiness */}
            <div className="flex w-full items-center justify-between gap-1.5 border-b border-[#454a54]/45 px-0.5 pb-1">
              <div className="flex min-w-0 items-center gap-1">
                <span
                  className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-emerald-400"
                  title="Privy wallet active"
                >
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.75)]" />
                  <span className="sr-only">Active</span>
                </span>
                <button
                  type="button"
                  onClick={onCopyEmbeddedAddress}
                  aria-label={embeddedAddressCopied ? "Privy wallet address copied" : "Copy Privy wallet address"}
                  className={
                    embeddedAddressCopied
                      ? `group touch-manipulation select-none inline-flex min-h-11 min-[900px]:min-h-6 min-w-0 items-center gap-1 rounded px-1 text-xs lore-nums font-bold leading-tight text-emerald-200 transition-colors duration-150 ${uiTokens.focusRing}`
                      : `group touch-manipulation select-none inline-flex min-h-11 min-[900px]:min-h-6 min-w-0 items-center gap-1 rounded px-1 text-xs lore-nums font-bold leading-tight text-[#f3ece1] transition-colors hover:text-emerald-200 ${uiTokens.focusRing}`
                  }
                  title={embeddedAddressCopied ? "Copied" : "Copy address"}
                >
                  <span className="truncate">{embeddedAddressCopied ? "Copied" : shortenAddress(embeddedWalletAddress)}</span>
                  {embeddedAddressCopied ? (
                    <svg aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-emerald-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  ) : (
                    <svg aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[#b8bec9] transition-colors group-hover:text-emerald-200" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <rect x="9" y="9" width="13" height="13" rx="2" />
                      <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
                    </svg>
                  )}
                </button>
                {explorerAddressUrl && (
                  <a
                    href={explorerAddressUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`touch-manipulation select-none inline-flex min-h-11 min-w-11 min-[900px]:min-h-6 min-[900px]:min-w-6 shrink-0 items-center justify-center rounded text-[#b8bec9] transition-colors hover:text-amber-200 ${uiTokens.focusRing}`}
                    aria-label="Open Privy wallet address in explorer"
                    title="Open wallet in explorer"
                  >
                    <svg aria-hidden="true" className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                      <path d="M14 3h7v7" />
                      <path d="M10 14 21 3" />
                      <path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5" />
                    </svg>
                  </a>
                )}
              </div>

              {hasKnownEthReading ? (
                <span
                  title={isLowEth ? "Low Linea ETH for gas (< 0.0005 ETH)" : "Linea L2 gas ready"}
                  className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-xs min-[900px]:text-[11px] font-bold leading-none ${
                    isLowEth
                      ? "border-amber-400/45 bg-[#2b2216] text-amber-200"
                      : "border-emerald-400/35 bg-[#16251f] text-emerald-200"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${isLowEth ? "bg-amber-400" : "bg-emerald-400"}`}
                  />
                  {isLowEth ? "Low ETH" : "Gas OK"}
                </span>
              ) : (
                <span className="shrink-0 rounded border border-[#454a54]/55 bg-[#1b1d21]/92 px-1.5 py-0.5 text-xs min-[900px]:text-[11px] font-bold leading-none text-[#cbbda9]">
                  Linea
                </span>
              )}
            </div>

            {/* Middle Strip: Two-Column Recessed Dark-Grey Stone Balance Slots */}
            <div className="grid w-full grid-cols-2 gap-1.5">
              <div className="relative flex min-w-0 flex-col justify-center rounded-md border border-[#454a54]/45 bg-[#1b1d21]/92 px-2.5 py-1 shadow-[inset_0_1px_2px_rgba(0,0,0,0.55)]">
                <span className="lore-display text-[11px] font-bold uppercase tracking-[0.05em] text-[#b4bcc8] leading-none">
                  LINEA
                </span>
                <div
                  key={tokenDelta ? `tok-${tokenDelta.key}` : "tok-steady"}
                  aria-label={tokenBalancePresentation.label}
                  className={`relative mt-0.5 flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1 lore-nums lore-stone-text text-[14.5px] sm:text-[15.5px] font-bold leading-tight tracking-tight ${tokenBalanceClass} ${
                    tokenDelta
                      ? tokenDelta.direction === "down"
                        ? "animate-balance-flash-down"
                        : "animate-balance-flash-up"
                      : ""
                  }`}
                  data-balance-state={tokenBalancePresentation.state}
                  title={tokenTitle}
                >
                  {tokenBalancePresentation.state === "loading" ? (
                    <span className="inline-block h-3.5 w-14 animate-pulse rounded bg-white/10" />
                  ) : (
                    tokenCompact.compact
                  )}
                  <span className="lore-display shrink-0 text-[11px] font-bold text-amber-300"> {tokenBalancePresentation.suffix}</span>
                  {tokenDelta && (
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute -top-4 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold shadow-lg ${
                        tokenDelta.direction === "down"
                          ? "animate-balance-delta-down border border-red-400/40 bg-[#2a1216] text-red-200"
                          : "animate-balance-delta-up border border-emerald-400/40 bg-[#13241f] text-emerald-200"
                      }`}
                    >
                      {tokenDelta.label} LINEA
                    </span>
                  )}
                  {tokenBalancePresentation.state === "refreshing" && <span className="sr-only">Refreshing</span>}
                  {tokenBalancePresentation.state === "stale" && (
                    <span className="shrink-0 whitespace-nowrap text-[11px] font-semibold text-amber-200">Stale</span>
                  )}
                  {tokenBalancePresentation.state === "error" && (
                    <span className="shrink-0 whitespace-nowrap text-[11px] font-semibold text-red-200">RPC error</span>
                  )}
                </div>
              </div>

              <div className="relative flex min-w-0 flex-col justify-center rounded-md border border-[#454a54]/45 bg-[#1b1d21]/92 px-2.5 py-1 shadow-[inset_0_1px_2px_rgba(0,0,0,0.55)]">
                <span className="lore-display text-[11px] font-bold uppercase tracking-[0.05em] text-[#b4bcc8] leading-none">
                  Gas
                </span>
                <div
                  key={ethDelta ? `eth-${ethDelta.key}` : "eth-steady"}
                  aria-label={ethBalancePresentation.label}
                  className={`relative mt-0.5 flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1 lore-nums text-[13.5px] sm:text-[14.5px] font-bold leading-tight ${ethBalanceClass} ${
                    ethDelta
                      ? ethDelta.direction === "down"
                        ? "animate-balance-flash-down"
                        : "animate-balance-flash-up"
                      : ""
                  }`}
                  data-balance-state={ethBalancePresentation.state}
                  title={ethTitle}
                >
                  {ethBalancePresentation.state === "loading" ? (
                    <span className="inline-block h-3.5 w-12 animate-pulse rounded bg-white/10" />
                  ) : (
                    ethCompact.compact
                  )}
                  <span className="shrink-0 text-[11px] font-semibold text-[#cbbda9]"> {ethBalancePresentation.suffix}</span>
                  {ethDelta && (
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute -top-4 right-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold shadow-lg ${
                        ethDelta.direction === "down"
                          ? "animate-balance-delta-down border border-amber-400/40 bg-[#281e12] text-amber-200"
                          : "animate-balance-delta-up border border-emerald-400/40 bg-[#13241f] text-emerald-200"
                      }`}
                    >
                      {ethDelta.label} ETH
                    </span>
                  )}
                  {ethBalancePresentation.state === "refreshing" && <span className="sr-only">Refreshing</span>}
                  {ethBalancePresentation.state === "stale" && (
                    <span className="shrink-0 whitespace-nowrap text-[11px] font-semibold text-amber-200">Stale</span>
                  )}
                  {ethBalancePresentation.state === "error" && (
                    <span className="shrink-0 whitespace-nowrap text-[11px] font-semibold text-red-200">RPC error</span>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom Utility & Action Bar */}
            <div className="flex w-full flex-col gap-1.5">
              <HeaderWalletUtilityBar
                demoEnabled={demoState.enabled}
                onToggleDemo={() => setDemoEnabled(!demoState.enabled)}
                muted={muted}
                onToggleMute={onToggleMute}
                reducedMotion={reducedMotion}
                onToggleMotion={() => setReducedMotion(!reducedMotion)}
              />
              <HeaderWalletActionPills onLogout={onLogout} onOpenWalletSettings={onOpenWalletSettings} />
            </div>
          </div>
        ) : (
          <div className="flex flex-1 flex-col justify-between gap-1.5">
            <div className="flex items-center justify-between gap-1.5 border-b border-[#454a54]/45 px-0.5 pb-1">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${embeddedWalletSyncing ? "bg-amber-300" : "bg-amber-400"}`}
                />
                <span className={`text-xs font-semibold ${embeddedWalletSyncing ? "text-amber-200" : "text-amber-300"}`}>
                  {embeddedWalletSyncing ? "Syncing" : "Not created"}
                </span>
              </span>
              <span className="rounded border border-[#454a54]/55 bg-[#1b1d21]/92 px-1.5 py-0.5 text-xs font-bold text-[#cbbda9]">
                Linea
              </span>
            </div>
            <p className="rounded-md border border-[#454a54]/45 bg-[#1b1d21]/90 px-2.5 py-1.5 text-center text-xs leading-snug text-[#dfd4c3]">
              {embeddedWalletSyncing
                ? "Restoring embedded wallet session..."
                : "Create embedded wallet in Settings to play and receive rewards."}
            </p>
            <div className="flex w-full flex-col gap-1.5">
              <HeaderWalletUtilityBar
                demoEnabled={demoState.enabled}
                onToggleDemo={() => setDemoEnabled(!demoState.enabled)}
                muted={muted}
                onToggleMute={onToggleMute}
                reducedMotion={reducedMotion}
                onToggleMotion={() => setReducedMotion(!reducedMotion)}
              />
              <HeaderWalletActionPills onLogout={onLogout} onOpenWalletSettings={onOpenWalletSettings} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

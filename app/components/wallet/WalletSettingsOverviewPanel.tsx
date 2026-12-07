"use client";

import React from "react";
import { getAddress } from "viem";
import type { SoundName } from "../../hooks/useSound";
import { SOUND_LABELS, useSound } from "../../hooks/useSound";
import { DEMO_REOPEN_TUTORIAL_EVENT, useDemoMode } from "../../hooks/useDemoMode";
import { shortenAddress } from "../../lib/utils";
import { UiButton } from "../ui/UiButton";
import { UiPanel } from "../ui/UiPanel";
import { uiTokens } from "../ui/tokens";

interface WalletSettingsOverviewPanelProps {
  connectedWalletAddress?: string | null;
  embeddedWalletAddress?: string | null;
  connectedResolverRewards: string;
  connectedResolverRewardsWei: bigint;
  embeddedResolverRewards: string;
  embeddedResolverRewardsWei: bigint;
  isClaimingConnectedResolverRewards: boolean;
  isClaimingEmbeddedResolverRewards: boolean;
  onClaimConnectedResolverRewards: () => void;
  onClaimEmbeddedResolverRewards: () => void;
  soundSettings?: Partial<Record<SoundName, boolean>>;
  onSoundSettingChange?: (name: SoundName, enabled: boolean) => void;
  reducedMotion: boolean;
  onReducedMotionChange?: (enabled: boolean) => void;
  onCloseModal?: () => void;
}

export function WalletSettingsOverviewPanel({
  connectedWalletAddress,
  embeddedWalletAddress,
  connectedResolverRewards,
  connectedResolverRewardsWei,
  embeddedResolverRewards,
  embeddedResolverRewardsWei,
  isClaimingConnectedResolverRewards,
  isClaimingEmbeddedResolverRewards,
  onClaimConnectedResolverRewards,
  onClaimEmbeddedResolverRewards,
  soundSettings,
  onSoundSettingChange,
  reducedMotion,
  onReducedMotionChange,
  onCloseModal,
}: WalletSettingsOverviewPanelProps) {
  const { demoState, setDemoEnabled, resetDemoBalance } = useDemoMode();
  const { previewSound, muted: soundMuted } = useSound();
  const normalizeWalletAddress = (address: string | null | undefined) => {
    if (!address) return null;
    try {
      return getAddress(address).toLowerCase();
    } catch {
      return null;
    }
  };
  const normalizedConnectedWallet = normalizeWalletAddress(connectedWalletAddress);
  const normalizedEmbeddedWallet = normalizeWalletAddress(embeddedWalletAddress);
  const animationEnabled = !reducedMotion;
  const showConnectedResolverRow = Boolean(connectedWalletAddress);
  const showEmbeddedResolverRow =
    Boolean(embeddedWalletAddress) &&
    normalizedEmbeddedWallet !== null &&
    normalizedEmbeddedWallet !== normalizedConnectedWallet;
  const connectedResolverClaimLabel = isClaimingConnectedResolverRewards
    ? "Claiming connected wallet resolver rewards"
    : connectedResolverRewardsWei <= 0n
      ? "No connected wallet resolver rewards to claim"
      : `Claim ${connectedResolverRewards} LINEA resolver rewards from connected wallet`;
  const embeddedResolverClaimLabel = isClaimingEmbeddedResolverRewards
    ? "Claiming Privy wallet resolver rewards"
    : embeddedResolverRewardsWei <= 0n
      ? "No Privy wallet resolver rewards to claim"
      : `Claim ${embeddedResolverRewards} LINEA resolver rewards from Privy wallet`;

  return (
    <>
      {(showConnectedResolverRow || showEmbeddedResolverRow) && (
        <UiPanel tone="subtle" padding="sm" className="animate-slide-up" style={{ animationDelay: "0.01s" }}>
          {(isClaimingConnectedResolverRewards || isClaimingEmbeddedResolverRewards) && (
            <span className="sr-only" role="status" aria-live="polite">
              {isClaimingConnectedResolverRewards ? connectedResolverClaimLabel : embeddedResolverClaimLabel}
            </span>
          )}
          <div className="flex items-baseline justify-between gap-2 mb-1">
            <span className="text-xs text-slate-300 font-semibold uppercase tracking-wider">Vault & Rewards</span>
            <span className="text-xs text-slate-400">Vault + pending payouts</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed mb-2">
            Includes Vault deposits, Batch refunds, resolver fees, and unsettled round/Batch payouts. Claiming settles pending payouts and withdraws the full Vault balance to your wallet.
          </p>
          <div className="space-y-2">
            {showConnectedResolverRow && connectedWalletAddress && (
              <div className="rounded-lg border border-white/6 bg-black/15 px-3 py-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-300 font-semibold">Connected wallet</div>
                    <div className="text-xs text-slate-400 truncate font-mono">{shortenAddress(connectedWalletAddress)}</div>
                  </div>
                  <div className="text-right">
                    <div className="lore-nums tabular-nums text-xs font-bold text-emerald-400">{connectedResolverRewards} LINEA</div>
                    <div className="text-xs text-slate-400">Vault + payouts</div>
                  </div>
                </div>
                <div className="mt-2 flex justify-end">
                  <UiButton
                    variant="success"
                    size="xs"
                    uppercase
                    loading={isClaimingConnectedResolverRewards}
                    disabled={connectedResolverRewardsWei <= 0n}
                    aria-label={connectedResolverClaimLabel}
                    title={connectedResolverClaimLabel}
                    onClick={onClaimConnectedResolverRewards}
                  >
                    Withdraw & Claim Connected
                  </UiButton>
                </div>
              </div>
            )}

            {showEmbeddedResolverRow && embeddedWalletAddress && (
              <div className="rounded-lg border border-white/6 bg-black/15 px-3 py-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-300 font-semibold">Privy wallet</div>
                    <div className="text-xs text-slate-400 truncate font-mono">{shortenAddress(embeddedWalletAddress)}</div>
                  </div>
                  <div className="text-right">
                    <div className="lore-nums tabular-nums text-xs font-bold text-emerald-400">{embeddedResolverRewards} LINEA</div>
                    <div className="text-xs text-slate-400">Vault + payouts</div>
                  </div>
                </div>
                <div className="mt-2 flex justify-end">
                  <UiButton
                    variant="success"
                    size="xs"
                    uppercase
                    loading={isClaimingEmbeddedResolverRewards}
                    disabled={embeddedResolverRewardsWei <= 0n}
                    aria-label={embeddedResolverClaimLabel}
                    title={embeddedResolverClaimLabel}
                    onClick={onClaimEmbeddedResolverRewards}
                  >
                    Withdraw & Claim Privy
                  </UiButton>
                </div>
              </div>
            )}
          </div>
        </UiPanel>
      )}

      {soundSettings && onSoundSettingChange && (
        <UiPanel tone="subtle" padding="sm" className="animate-slide-up" style={{ animationDelay: "0.02s" }}>
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <span className="text-[13px] font-semibold text-[#f3f1ee]">Sound effects</span>
              <span className="text-xs text-slate-400">{soundMuted ? "muted in header" : "active"}</span>
            </div>
            <UiButton
              type="button"
              variant="secondary"
              size="xs"
              data-testid="settings-test-sound"
              onClick={() => previewSound("myWin")}
              className="min-h-8 max-[899px]:min-h-11 px-2.5 text-xs font-semibold touch-manipulation"
            >
              Test sound
            </UiButton>
          </div>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {(["bet", "autoBet", "reveal", "win", "myWin", "tick"] as SoundName[]).map((name) => {
              const checked = soundSettings[name] !== false;
              return (
                <label
                  key={name}
                  className={`flex min-h-9 max-[899px]:min-h-11 cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 transition-colors touch-manipulation group ${
                    checked
                      ? "border-violet-400/35 bg-violet-500/[0.10] hover:border-violet-400/50"
                      : "border-white/[0.08] bg-[#0b0c15] hover:border-white/16"
                  }`}
                >
                  <span className="text-xs font-medium text-slate-200 group-hover:text-white">{SOUND_LABELS[name]}</span>
                  <span className="relative inline-flex shrink-0 items-center">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const nextEnabled = e.target.checked;
                        onSoundSettingChange(name, nextEnabled);
                        if (nextEnabled && !soundMuted) previewSound(name);
                      }}
                      className="peer sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={`flex h-5 w-9 items-center rounded-full border p-0.5 transition-colors duration-150 peer-focus-visible:ring-2 peer-focus-visible:ring-violet-400 ${
                        checked
                          ? "border-violet-400/55 bg-violet-500/35"
                          : "border-white/15 bg-[#151724]"
                      }`}
                    >
                      <span
                        className={`block h-3.5 w-3.5 rounded-full transition-transform duration-150 ${
                          checked
                            ? "translate-x-4 bg-violet-200"
                            : "translate-x-0 bg-slate-500"
                        }`}
                      />
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </UiPanel>
      )}

      {onReducedMotionChange && (
        <UiPanel tone="subtle" padding="sm" className="animate-slide-up" style={{ animationDelay: "0.035s" }}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[13px] text-[#f3f1ee] font-semibold mb-1">Animation</div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Full visual effects, particles, winner highlights, and transitions across the site.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={animationEnabled}
              aria-label={animationEnabled ? "Disable animation effects" : "Enable animation effects"}
              onClick={() => onReducedMotionChange(animationEnabled)}
              className={`relative mt-0.5 flex h-7 w-12 shrink-0 items-center rounded-full border p-0.5 transition-colors duration-150 touch-manipulation select-none after:content-[''] after:absolute after:-inset-x-1 after:-inset-y-2 ${uiTokens.focusRing} ${
                animationEnabled
                  ? "border-emerald-400/55 bg-emerald-500/30"
                  : "border-white/20 bg-[#151724]"
              }`}
            >
              <span
                className={`block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-150 ${
                  animationEnabled ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>
        </UiPanel>
      )}

      <UiPanel tone="subtle" padding="sm" className="animate-slide-up" style={{ animationDelay: "0.04s" }}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13px] text-cyan-300 font-semibold mb-1">Demo Mode</div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Practice rounds on the Hub with virtual LINEA ({demoState.balance.toFixed(2)} available) and zero on-chain transactions.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <UiButton
                type="button"
                variant="ghost"
                size="xs"
                data-testid="settings-demo-reset"
                onClick={resetDemoBalance}
                className="min-h-9 max-[899px]:min-h-11 text-xs touch-manipulation"
              >
                Reset 1,000 Virtual LINEA
              </UiButton>
              <UiButton
                type="button"
                variant="secondary"
                size="xs"
                data-testid="settings-replay-tutorial"
                onClick={() => {
                  onCloseModal?.();
                  if (typeof window !== "undefined") {
                    window.dispatchEvent(new CustomEvent(DEMO_REOPEN_TUTORIAL_EVENT));
                  }
                }}
                className="min-h-9 max-[899px]:min-h-11 text-xs touch-manipulation"
              >
                Replay 3-Step Guide
              </UiButton>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            data-testid="settings-demo-switch"
            aria-checked={demoState.enabled}
            aria-label={demoState.enabled ? "Disable Demo Mode" : "Enable Demo Mode"}
            onClick={() => setDemoEnabled(!demoState.enabled)}
            className={`relative mt-0.5 flex h-7 w-12 shrink-0 items-center rounded-full border p-0.5 transition-colors duration-150 touch-manipulation select-none after:content-[''] after:absolute after:-inset-x-1 after:-inset-y-2 ${uiTokens.focusRing} ${
              demoState.enabled
                ? "border-cyan-400/55 bg-cyan-500/30"
                : "border-white/20 bg-[#151724]"
            }`}
          >
            <span
              className={`block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-150 ${
                demoState.enabled ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </UiPanel>
    </>
  );
}

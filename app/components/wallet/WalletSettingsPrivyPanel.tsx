"use client";

import React from "react";
import { shortenAddress } from "../../lib/utils";
import { UiButton } from "../ui/UiButton";
import { UiPanel } from "../ui/UiPanel";
import type { WalletTransferFeedback } from "../../hooks/useWalletActions";
import { WalletTransferRow } from "./WalletTransferRow";
import { TransferFeedbackBanner } from "./WalletSettingsTransferPanels";

interface WalletSettingsPrivyPanelProps {
  embeddedWalletAddress: string | null;
  externalWalletAddress: string | null;
  embeddedAddressCopied: boolean;
  depositEthAmount: string;
  depositTokenAmount: string;
  isDepositingEth: boolean;
  isDepositingToken: boolean;
  onCopyEmbeddedAddress: () => void;
  onExportEmbeddedWallet: () => void;
  onCreateEmbeddedWallet: () => void;
  walletSetupCreating: boolean;
  walletSetupError: string | null;
  onDepositEthAmountChange: (value: string) => void;
  onDepositTokenAmountChange: (value: string) => void;
  onDepositEthToEmbedded: () => void;
  onDepositTokenToEmbedded: () => void;
  depositFeedback?: WalletTransferFeedback | null;
  exportKeyError?: string | null;
  externalWalletWrongNetwork?: boolean;
  isSwitchingNetwork?: boolean;
  targetChainName?: string;
  onSwitchNetwork?: () => void;
}

export const WalletSettingsPrivyPanel = React.memo(function WalletSettingsPrivyPanel({
  embeddedWalletAddress,
  externalWalletAddress,
  embeddedAddressCopied,
  depositEthAmount,
  depositTokenAmount,
  isDepositingEth,
  isDepositingToken,
  onCopyEmbeddedAddress,
  onExportEmbeddedWallet,
  onCreateEmbeddedWallet,
  walletSetupCreating,
  walletSetupError,
  onDepositEthAmountChange,
  onDepositTokenAmountChange,
  onDepositEthToEmbedded,
  onDepositTokenToEmbedded,
  depositFeedback = null,
  exportKeyError = null,
  externalWalletWrongNetwork = false,
  isSwitchingNetwork = false,
  targetChainName = "Linea",
  onSwitchNetwork,
}: WalletSettingsPrivyPanelProps) {
  return (
    <UiPanel tone="accent" className="animate-slide-up" style={{ animationDelay: "0.1s" }}>
      <div className="flex items-center justify-between mb-2">
        <div className="text-[11px] text-slate-300 font-bold uppercase tracking-widest">Privy Embedded Wallet</div>
        <span className="text-[10px] font-bold uppercase tracking-widest flex items-center gap-1 text-emerald-400">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-synced-pulse" aria-hidden="true" />
          All bets
        </span>
      </div>

      {embeddedWalletAddress ? (
        <>
          <p className="text-[11px] text-slate-400 mb-2">All bets go through this wallet. Deposit LINEA and ETH (for gas) here.</p>
          <div className="text-xs text-white font-mono break-all mb-3 bg-black/20 px-2.5 py-2 rounded-lg border border-white/6">
            {embeddedWalletAddress}
          </div>
          <div className="flex flex-wrap gap-2">
            <UiButton
              onClick={onCopyEmbeddedAddress}
              variant="ghost"
              uppercase
              size="sm"
              className="min-h-11 sm:min-h-9"
              aria-label={embeddedAddressCopied ? "Privy wallet address copied" : "Copy Privy wallet address"}
              title={embeddedAddressCopied ? "Privy wallet address copied" : "Copy Privy wallet address"}
            >
              {embeddedAddressCopied ? "Copied" : "Copy"}
            </UiButton>
          </div>

          <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/6 p-3">
            <div className="mb-1 text-[11px] font-bold uppercase tracking-widest text-amber-300">Security action</div>
            <p className="mb-2 text-[11px] leading-relaxed text-amber-100/80">
              Export reveals the private key for this embedded wallet. Use it only when you are ready to store or import it safely.
            </p>
            <UiButton onClick={onExportEmbeddedWallet} variant="warning" uppercase size="sm" className="min-h-11 sm:min-h-9">
              Export Key
            </UiButton>
            {exportKeyError && (
              <p role="alert" className="mt-2 text-[11px] font-medium text-red-300">
                Export failed: {exportKeyError}
              </p>
            )}
          </div>

          <div className="mt-3 rounded-lg border border-violet-500/15 bg-black/20 p-3">
            <div className="text-[11px] text-slate-300 font-bold uppercase tracking-widest mb-1.5">Quick top-up from external wallet</div>
            <div className="mb-2 grid gap-1 text-[11px] text-slate-400 sm:grid-cols-2">
              <div className="min-w-0">
                From external: <span className="font-mono text-slate-300">{externalWalletAddress ? shortenAddress(externalWalletAddress) : "none"}</span>
              </div>
              <div className="min-w-0">
                To Privy: <span className="font-mono text-slate-300">{shortenAddress(embeddedWalletAddress)}</span>
              </div>
            </div>

            {externalWalletAddress && externalWalletWrongNetwork && onSwitchNetwork && (
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/40 bg-amber-500/12 px-2.5 py-2 text-[11px] text-amber-100">
                <span>External wallet is on the wrong network.</span>
                <UiButton
                  type="button"
                  size="xs"
                  variant="warning"
                  uppercase
                  loading={isSwitchingNetwork}
                  disabled={isSwitchingNetwork}
                  onClick={onSwitchNetwork}
                >
                  {isSwitchingNetwork ? "Switching..." : `Switch to ${targetChainName}`}
                </UiButton>
              </div>
            )}

            <div className="space-y-2">
              <WalletTransferRow
                assetLabel="ETH"
                assetVariant="secondary"
                value={depositEthAmount}
                onChange={onDepositEthAmountChange}
                placeholder="ETH amount"
                buttonLabel="Send ETH"
                onSubmit={onDepositEthToEmbedded}
                disabled={isDepositingEth || !externalWalletAddress || !embeddedWalletAddress}
                loading={isDepositingEth}
                buttonVariant="secondary"
              />
              <WalletTransferRow
                assetLabel="LINEA"
                assetVariant="success"
                value={depositTokenAmount}
                onChange={onDepositTokenAmountChange}
                placeholder="LINEA amount"
                buttonLabel="Send LINEA"
                onSubmit={onDepositTokenToEmbedded}
                disabled={isDepositingToken || !externalWalletAddress || !embeddedWalletAddress}
                loading={isDepositingToken}
                buttonVariant="success"
              />
            </div>
            <TransferFeedbackBanner feedback={depositFeedback} />
            <p className="mt-2 text-[10px] leading-relaxed text-slate-400">
              Send at least the LINEA deficit shown in Manual Bet or Auto-Miner. Use the live ETH fee estimate shown before a bet and keep extra ETH for a possible first approval.
            </p>
          </div>
        </>
      ) : (
        <>
          <p className="text-xs text-slate-400 mb-2">Not created yet.</p>
          {walletSetupError && (
            <p role="alert" className="mb-2 text-xs font-medium text-red-300">
              {walletSetupError}
            </p>
          )}
          {walletSetupCreating && (
            <p role="status" aria-live="polite" aria-busy="true" className="mb-2 text-xs font-medium text-violet-200">
              Creating your wallet…
            </p>
          )}
          <UiButton
            onClick={() => void onCreateEmbeddedWallet()}
            disabled={walletSetupCreating}
            loading={walletSetupCreating}
            aria-busy={walletSetupCreating || undefined}
            variant="success"
            size="sm"
            uppercase
            className="min-h-11 sm:min-h-9"
          >
            {walletSetupCreating ? "Creating wallet..." : "Create Privy Wallet"}
          </UiButton>
        </>
      )}

      <p className="text-[11px] text-slate-400 mt-3">
        To own your key - <span className="text-white font-semibold">Export</span> and import into MetaMask.
      </p>
    </UiPanel>
  );
});

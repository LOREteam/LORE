"use client";

import React, { useState } from "react";
import { createPortal } from "react-dom";
import { downloadLogs } from "../lib/logger";
import { UiButton } from "./ui/UiButton";
import { uiTokens } from "./ui/tokens";
import { cn } from "../lib/cn";
import { WalletSettingsDeepScanPanel } from "./wallet/WalletSettingsDeepScanPanel";
import { WalletSettingsOverviewPanel } from "./wallet/WalletSettingsOverviewPanel";
import { WalletSettingsPendingTxPanel } from "./wallet/WalletSettingsPendingTxPanel";
import { WalletSettingsPrivyPanel } from "./wallet/WalletSettingsPrivyPanel";
import { WalletSettingsTransferPanels } from "./wallet/WalletSettingsTransferPanels";
import type { WalletSettingsModalProps } from "./wallet/types";
import { useDialogFocusTrap } from "../hooks/useDialogFocusTrap";

type WalletSettingsSection = "all" | "overview" | "privy" | "transfer" | "scan";

const SECTIONS: Array<{ id: WalletSettingsSection; label: string }> = [
  { id: "all" as const, label: "All" },
  { id: "overview" as const, label: "General" },
  { id: "privy" as const, label: "Privy" },
  { id: "transfer" as const, label: "Transfer" },
  { id: "scan" as const, label: "Scan" },
];

const LOCAL_PENDING_STORAGE_PREFIXES = [
  "lineaore:pending-mining-tx",
  "lineaore:pending-mining-approval",
] as const;

export function hasStoredLocalPendingMiningOrApproval(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const storage = window.localStorage;
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (
        key &&
        LOCAL_PENDING_STORAGE_PREFIXES.some((prefix) => key === prefix || key.startsWith(`${prefix}:`))
      ) {
        const raw = storage.getItem(key);
        if (raw && raw.trim().length > 0 && raw.trim() !== "null" && raw.trim() !== "{}") {
          return true;
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

export const WalletSettingsModal = React.memo(function WalletSettingsModal({
  isOpen,
  onClose,
  connectedWalletAddress,
  embeddedWalletAddress,
  externalWalletAddress,
  formattedLineaBalance,
  formattedEthBalance,
  withdrawAmount,
  withdrawEthAmount,
  depositEthAmount,
  depositTokenAmount,
  isWithdrawing,
  isWithdrawingEth,
  isDepositingEth,
  isDepositingToken,
  onWithdrawAmountChange,
  onWithdrawEthAmountChange,
  onDepositEthAmountChange,
  onDepositTokenAmountChange,
  onCreateEmbeddedWallet,
  walletSetupCreating,
  walletSetupError,
  onCopyEmbeddedAddress,
  embeddedAddressCopied = false,
  onExportEmbeddedWallet,
  onWithdrawToExternal,
  onWithdrawEthToExternal,
  onDepositEthToEmbedded,
  onDepositTokenToEmbedded,
  walletTransfers,
  walletTransfersLoading,
  onLoadWalletTransfers,
  deepScanWins,
  deepScanScanning,
  deepScanClaiming,
  deepScanProgress,
  onDeepScan,
  onDeepScanStop,
  onDeepClaimOne,
  onDeepClaimAll,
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
  reducedMotion = false,
  onReducedMotionChange,
  pendingTransactionStatus,
  isRefreshingPendingTx,
  isCancellingPendingTx,
  isReconcilingPendingTx,
  hasPendingMiningApproval = false,
  onRefreshPendingTx,
  onCancelPendingTx,
  onReconcilePendingTx,
  withdrawFeedback,
  depositFeedback,
  exportKeyError,
  lineaBalanceWei,
  ethBalanceWei,
  minEthWithdrawReserveWei,
  minEthForGas,
  externalWalletWrongNetwork,
  isSwitchingNetwork,
  targetChainName,
  onSwitchNetwork,
}: WalletSettingsModalProps) {
  const hasAuthenticatedWallet = Boolean(
    connectedWalletAddress || embeddedWalletAddress || externalWalletAddress,
  );
  const [activeSection, setActiveSection] = useState<WalletSettingsSection>(() =>
    hasAuthenticatedWallet ? "all" : "overview",
  );
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [hasLocalPendingState, setHasLocalPendingState] = useState(false);
  const refreshLocalPendingState = React.useCallback(() => {
    setHasLocalPendingState(hasStoredLocalPendingMiningOrApproval());
  }, []);

  React.useEffect(() => {
    if (!isOpen) return;
    refreshLocalPendingState();
  }, [hasPendingMiningApproval, isOpen, isReconcilingPendingTx, pendingTransactionStatus, refreshLocalPendingState]);

  const handleReconcileWithLocalRefresh = React.useCallback(async () => {
    if (!onReconcilePendingTx) return;
    try {
      await onReconcilePendingTx();
    } finally {
      refreshLocalPendingState();
    }
  }, [onReconcilePendingTx, refreshLocalPendingState]);

  const dialogRef = useDialogFocusTrap<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const effectiveHasLocalPendingState = hasLocalPendingState || hasPendingMiningApproval;
  const hasPendingBlockage =
    Boolean(pendingTransactionStatus && pendingTransactionStatus.nonceGap > 0) ||
    effectiveHasLocalPendingState ||
    isRefreshingPendingTx ||
    isCancellingPendingTx ||
    Boolean(isReconcilingPendingTx);
  const showAdvancedDiagnostics = advancedOpen || hasPendingBlockage;

  const overviewPanelNode = (
    <WalletSettingsOverviewPanel
      connectedWalletAddress={connectedWalletAddress}
      embeddedWalletAddress={embeddedWalletAddress}
      connectedResolverRewards={connectedResolverRewards}
      connectedResolverRewardsWei={connectedResolverRewardsWei}
      embeddedResolverRewards={embeddedResolverRewards}
      embeddedResolverRewardsWei={embeddedResolverRewardsWei}
      isClaimingConnectedResolverRewards={isClaimingConnectedResolverRewards}
      isClaimingEmbeddedResolverRewards={isClaimingEmbeddedResolverRewards}
      onClaimConnectedResolverRewards={onClaimConnectedResolverRewards}
      onClaimEmbeddedResolverRewards={onClaimEmbeddedResolverRewards}
      soundSettings={soundSettings}
      onSoundSettingChange={onSoundSettingChange}
      reducedMotion={reducedMotion}
      onReducedMotionChange={onReducedMotionChange}
      onCloseModal={onClose}
    />
  );

  const advancedDiagnosticsNode = (
    <div className="rounded-xl border border-[#8c6b4d]/38 bg-[#18141d]/94 shadow-[inset_0_1px_0_rgba(255,232,198,0.06)]">
      <button
        type="button"
        onClick={() => setAdvancedOpen((prev) => !prev)}
        aria-expanded={showAdvancedDiagnostics}
        aria-controls={showAdvancedDiagnostics ? "wallet-settings-advanced-diagnostics" : undefined}
        className={cn(
          "flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors duration-150",
          uiTokens.focusRing,
          "text-[#dfd4c3] hover:bg-[#221b24]/80 hover:text-[#f3ece1]",
        )}
      >
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-[13px] font-semibold text-[#f3ece1]">Advanced</span>
          <span className="truncate text-xs text-[#cbbda9]">
            Nonce &amp; stuck transaction diagnostics
          </span>
          {hasPendingBlockage && (
            <span className="shrink-0 rounded-md border border-amber-400/45 bg-amber-500/18 px-2 py-0.5 text-xs font-semibold text-amber-100">
              Action needed
            </span>
          )}
        </span>
        <svg
          aria-hidden="true"
          className={cn(
            "h-4 w-4 shrink-0 text-[#cbbda9] transition-transform duration-150",
            showAdvancedDiagnostics && "rotate-180",
          )}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {showAdvancedDiagnostics && (
        <div
          id="wallet-settings-advanced-diagnostics"
          className="border-t border-[#8c6b4d]/28 p-2.5 sm:p-3"
        >
          <WalletSettingsPendingTxPanel
            pendingTransactionStatus={pendingTransactionStatus}
            hasLocalPendingState={effectiveHasLocalPendingState}
            isRefreshingPendingTx={isRefreshingPendingTx}
            isCancellingPendingTx={isCancellingPendingTx}
            isReconcilingPendingTx={isReconcilingPendingTx}
            onRefreshPendingTx={onRefreshPendingTx}
            onCancelPendingTx={onCancelPendingTx}
            onReconcilePendingTx={onReconcilePendingTx ? handleReconcileWithLocalRefresh : undefined}
          />
        </div>
      )}
    </div>
  );

  const modalNode = (
    <div className="fixed inset-0 z-[320] flex items-start justify-center p-2 animate-fade-in sm:p-4">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/84"
        onClick={onClose}
      />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="wallet-settings-title"
        aria-describedby="wallet-settings-description"
        tabIndex={-1}
        className={`relative flex max-h-[calc(100dvh-1rem)] w-full max-w-2xl flex-col ${uiTokens.radius.lg} ${uiTokens.modalSurface} animate-slide-up overflow-hidden sm:max-h-[calc(100dvh-2rem)]`}
      >
        <div className="relative z-10 flex shrink-0 items-center justify-between gap-3 border-b border-[#8c6b4d]/38 bg-linear-to-b from-[#241c25] to-[#1a151e] px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="min-w-0">
            <h2 id="wallet-settings-title" className="lore-display flex items-center gap-2 text-lg font-bold text-[#f3ece1]">
              <svg aria-hidden="true" className="h-5 w-5 shrink-0 text-amber-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              Wallet settings
            </h2>
            <p id="wallet-settings-description" className="mt-0.5 text-[13px] text-[#cbbda9]">
              Manage Privy wallet, export keys, withdraw
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <UiButton
              onClick={downloadLogs}
              variant="ghost"
              size="sm"
              aria-label="Export support logs"
              title="Export support logs"
              className="min-h-11 min-w-11 px-3 text-xs sm:min-h-9 sm:min-w-0"
            >
              <svg aria-hidden="true" className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              <span className="hidden sm:inline">Export Logs</span>
            </UiButton>
            <UiButton
              onClick={onClose}
              variant="secondary"
              size="sm"
              className="min-h-11 min-w-11 px-3.5 text-xs sm:min-h-9 sm:min-w-0"
            >
              Close
            </UiButton>
          </div>
        </div>

        {/* Section navigation */}
        <div className="no-scrollbar relative z-10 shrink-0 overflow-x-auto border-b border-[#8c6b4d]/32 bg-[#1a1520] px-3 py-2.5 sm:px-5">
          <div className="flex min-w-max items-center gap-1 rounded-xl border border-[#8c6b4d]/38 bg-[#18141d] p-1 sm:w-full sm:min-w-0">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveSection(s.id)}
                aria-pressed={activeSection === s.id}
                className={cn(
                  "min-h-11 min-w-11 shrink-0 rounded-lg border px-3.5 py-2 text-[13px] font-semibold transition-colors duration-150 select-none touch-manipulation sm:flex-1",
                  uiTokens.focusRing,
                  activeSection === s.id
                    ? "border-amber-300/50 bg-[#2b2129] text-[#f3ece1] shadow-[inset_0_1px_0_rgba(255,232,198,0.12)]"
                    : "border-transparent bg-transparent text-[#cbbda9] hover:bg-[#f3ece1]/[0.06] hover:text-[#f3ece1]",
                )}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 sm:p-5">
          {activeSection === "overview" && (
            <>
              {overviewPanelNode}
              {advancedDiagnosticsNode}
            </>
          )}

          {(activeSection === "all" || activeSection === "privy") && (
            <WalletSettingsPrivyPanel
              embeddedWalletAddress={embeddedWalletAddress}
              externalWalletAddress={externalWalletAddress}
              embeddedAddressCopied={embeddedAddressCopied}
              depositEthAmount={depositEthAmount}
              depositTokenAmount={depositTokenAmount}
              isDepositingEth={isDepositingEth}
              isDepositingToken={isDepositingToken}
              onCopyEmbeddedAddress={onCopyEmbeddedAddress}
              onExportEmbeddedWallet={onExportEmbeddedWallet}
              onCreateEmbeddedWallet={onCreateEmbeddedWallet}
              walletSetupCreating={walletSetupCreating}
              walletSetupError={walletSetupError}
              onDepositEthAmountChange={onDepositEthAmountChange}
              onDepositTokenAmountChange={onDepositTokenAmountChange}
              onDepositEthToEmbedded={onDepositEthToEmbedded}
              onDepositTokenToEmbedded={onDepositTokenToEmbedded}
              depositFeedback={depositFeedback}
              exportKeyError={exportKeyError}
              externalWalletWrongNetwork={externalWalletWrongNetwork}
              isSwitchingNetwork={isSwitchingNetwork}
              targetChainName={targetChainName}
              onSwitchNetwork={onSwitchNetwork}
            />
          )}

          {(activeSection === "all" || activeSection === "transfer") && (
            <WalletSettingsTransferPanels
              embeddedWalletAddress={embeddedWalletAddress}
              externalWalletAddress={externalWalletAddress}
              formattedLineaBalance={formattedLineaBalance}
              formattedEthBalance={formattedEthBalance}
              withdrawAmount={withdrawAmount}
              withdrawEthAmount={withdrawEthAmount}
              isWithdrawing={isWithdrawing}
              isWithdrawingEth={isWithdrawingEth}
              walletTransfers={walletTransfers}
              walletTransfersLoading={walletTransfersLoading}
              onWithdrawAmountChange={onWithdrawAmountChange}
              onWithdrawEthAmountChange={onWithdrawEthAmountChange}
              onWithdrawToExternal={onWithdrawToExternal}
              onWithdrawEthToExternal={onWithdrawEthToExternal}
              onLoadWalletTransfers={onLoadWalletTransfers}
              withdrawFeedback={withdrawFeedback}
              lineaBalanceWei={lineaBalanceWei}
              ethBalanceWei={ethBalanceWei}
              minEthWithdrawReserveWei={minEthWithdrawReserveWei}
              minEthForGas={minEthForGas}
            />
          )}

          {activeSection === "all" && overviewPanelNode}

          {(activeSection === "all" || activeSection === "scan") && (
            <WalletSettingsDeepScanPanel
              deepScanWins={deepScanWins}
              deepScanScanning={deepScanScanning}
              deepScanClaiming={deepScanClaiming}
              deepScanProgress={deepScanProgress}
              onDeepScan={onDeepScan}
              onDeepScanStop={onDeepScanStop}
              onDeepClaimOne={onDeepClaimOne}
              onDeepClaimAll={onDeepClaimAll}
            />
          )}

          {activeSection === "all" && advancedDiagnosticsNode}
        </div>
      </div>
    </div>
  );

  if (typeof document !== "undefined" && typeof HTMLElement !== "undefined" && document.body instanceof HTMLElement) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
});

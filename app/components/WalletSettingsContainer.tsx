"use client";

import React from "react";
import type { PublicClient } from "viem";
import type { useWriteContract } from "wagmi";
import type { WagmiBalanceLike } from "../lib/balanceFormatting";
import { useWalletActions } from "../hooks/useWalletActions";
import { useWalletAncillaryData } from "../hooks/useWalletAncillaryData";
import { WalletSettingsModal } from "./WalletSettingsModal";
import type { WalletSettingsModalProps } from "./wallet/types";

type NotifyFn = (message: string, tone?: "info" | "success" | "warning" | "danger") => void;
type WriteContractAsyncFn = ReturnType<typeof useWriteContract>["writeContractAsync"];
type SilentSendFn = (
  tx: { to: `0x${string}`; data?: `0x${string}`; value?: bigint; gas?: bigint; nonce?: number; feeMode?: "normal" | "keeper" },
  gasOverrides?: { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint; gasPrice?: bigint },
) => Promise<`0x${string}`>;
type ExternalSendFn = (tx: { to: `0x${string}`; data?: `0x${string}`; value?: bigint; gas?: bigint }) => Promise<`0x${string}`>;

export interface WalletSettingsContainerProps {
  isOpen: boolean;
  onClose: () => void;
  connectedWalletAddress?: string | null;
  embeddedWalletAddress: string | null;
  externalWalletAddress: string | null;
  formattedLineaBalance: string | null;
  formattedEthBalance: string | null;
  onCreateEmbeddedWallet: () => Promise<void>;
  walletSetupCreating: WalletSettingsModalProps["walletSetupCreating"];
  walletSetupError: WalletSettingsModalProps["walletSetupError"];
  onCopyEmbeddedAddress: () => void;
  embeddedAddressCopied?: boolean;
  onExportEmbeddedWallet: () => void;
  soundSettings?: WalletSettingsModalProps["soundSettings"];
  onSoundSettingChange?: WalletSettingsModalProps["onSoundSettingChange"];
  reducedMotion?: boolean;
  onReducedMotionChange?: (value: boolean) => void;
  exportKeyError?: string | null;
  lineaBalanceWei?: bigint | null;
  ethBalanceWei?: bigint | null;
  minEthWithdrawReserveWei: bigint;
  minEthForGas: number;
  externalWalletWrongNetwork?: boolean;
  isSwitchingNetwork?: boolean;
  targetChainName?: string;
  onSwitchNetwork?: () => void;
  embeddedTokenBalance: WagmiBalanceLike;
  embeddedEthBalance: WagmiBalanceLike;
  writeContractAsync: WriteContractAsyncFn;
  sendTransactionSilent?: SilentSendFn;
  sendTransactionFromExternal: ExternalSendFn;
  publicClient?: PublicClient;
  refetchEmbeddedEthBalance: () => Promise<unknown> | unknown;
  refetchEmbeddedTokenBalance: () => Promise<unknown> | unknown;
  notify: NotifyFn;
  openWalletSettings: () => void;
  isPageVisible: boolean;
  onRewardClaimed?: () => void;
}

export const WalletSettingsContainer = React.memo(function WalletSettingsContainer({
  isOpen,
  onClose,
  connectedWalletAddress,
  embeddedWalletAddress,
  externalWalletAddress,
  formattedLineaBalance,
  formattedEthBalance,
  onCreateEmbeddedWallet,
  walletSetupCreating,
  walletSetupError,
  onCopyEmbeddedAddress,
  embeddedAddressCopied = false,
  onExportEmbeddedWallet,
  soundSettings,
  onSoundSettingChange,
  reducedMotion = false,
  onReducedMotionChange,
  exportKeyError,
  lineaBalanceWei,
  ethBalanceWei,
  minEthWithdrawReserveWei,
  minEthForGas,
  externalWalletWrongNetwork,
  isSwitchingNetwork,
  targetChainName,
  onSwitchNetwork,
  embeddedTokenBalance,
  embeddedEthBalance,
  writeContractAsync,
  sendTransactionSilent,
  sendTransactionFromExternal,
  publicClient,
  refetchEmbeddedEthBalance,
  refetchEmbeddedTokenBalance,
  notify,
  openWalletSettings,
  isPageVisible,
  onRewardClaimed,
}: WalletSettingsContainerProps) {
  const walletData = useWalletAncillaryData({
    embeddedWalletAddress,
    externalWalletAddress,
    notify,
    sendTransactionSilent,
    writeContractAsync: writeContractAsync as (args: unknown) => Promise<`0x${string}`>,
    onRewardClaimed,
  });

  const walletActions = useWalletActions({
    connectedWalletAddress,
    embeddedWalletAddress,
    externalWalletAddress,
    embeddedTokenBalance,
    embeddedEthBalance,
    writeContractAsync,
    sendTransactionSilent,
    sendTransactionFromExternal,
    publicClient,
    refetchEmbeddedEthBalance,
    refetchEmbeddedTokenBalance,
    walletTransfersEnabled: Boolean(walletData.walletTransfers),
    fetchWalletTransfers: walletData.fetchWalletTransfers,
    notify,
    onOpenWalletSettings: openWalletSettings,
    isPageVisible,
    minEthForGas,
    minEthWithdrawReserveWei,
  });

  return (
    <WalletSettingsModal
      isOpen={isOpen}
      onClose={onClose}
      connectedWalletAddress={connectedWalletAddress}
      embeddedWalletAddress={embeddedWalletAddress}
      externalWalletAddress={externalWalletAddress}
      formattedLineaBalance={formattedLineaBalance}
      formattedEthBalance={formattedEthBalance}
      withdrawAmount={walletActions.withdrawAmount}
      withdrawEthAmount={walletActions.withdrawEthAmount}
      depositEthAmount={walletActions.depositEthAmount}
      depositTokenAmount={walletActions.depositTokenAmount}
      isWithdrawing={walletActions.isWithdrawing}
      isWithdrawingEth={walletActions.isWithdrawingEth}
      isDepositingEth={walletActions.isDepositingEth}
      isDepositingToken={walletActions.isDepositingToken}
      onWithdrawAmountChange={walletActions.setWithdrawAmount}
      onWithdrawEthAmountChange={walletActions.setWithdrawEthAmount}
      onDepositEthAmountChange={walletActions.setDepositEthAmount}
      onDepositTokenAmountChange={walletActions.setDepositTokenAmount}
      onCreateEmbeddedWallet={onCreateEmbeddedWallet}
      walletSetupCreating={walletSetupCreating}
      walletSetupError={walletSetupError}
      onCopyEmbeddedAddress={onCopyEmbeddedAddress}
      embeddedAddressCopied={embeddedAddressCopied}
      onExportEmbeddedWallet={onExportEmbeddedWallet}
      onWithdrawToExternal={walletActions.handleWithdrawToExternal}
      onWithdrawEthToExternal={walletActions.handleWithdrawEthToExternal}
      onDepositEthToEmbedded={walletActions.handleDepositEthToEmbedded}
      onDepositTokenToEmbedded={walletActions.handleDepositTokenToEmbedded}
      walletTransfers={walletData.walletTransfers}
      walletTransfersLoading={walletData.walletTransfersLoading}
      onLoadWalletTransfers={walletData.fetchWalletTransfers}
      deepScanWins={walletData.deepScanWins}
      deepScanScanning={walletData.deepScanScanning}
      deepScanClaiming={walletData.deepScanClaiming}
      deepScanProgress={walletData.deepScanProgress}
      onDeepScan={walletData.deepScan}
      onDeepScanStop={walletData.deepScanStop}
      onDeepClaimOne={walletData.deepClaimOne}
      onDeepClaimAll={walletData.claimAllDeep}
      connectedResolverRewards={walletActions.connectedResolverRewards}
      connectedResolverRewardsWei={walletActions.connectedResolverRewardsWei}
      embeddedResolverRewards={walletActions.embeddedResolverRewards}
      embeddedResolverRewardsWei={walletActions.embeddedResolverRewardsWei}
      isClaimingConnectedResolverRewards={walletActions.isClaimingConnectedResolverRewards}
      isClaimingEmbeddedResolverRewards={walletActions.isClaimingEmbeddedResolverRewards}
      onClaimConnectedResolverRewards={walletActions.handleClaimConnectedResolverRewards}
      onClaimEmbeddedResolverRewards={walletActions.handleClaimEmbeddedResolverRewards}
      soundSettings={soundSettings}
      onSoundSettingChange={onSoundSettingChange}
      reducedMotion={reducedMotion}
      onReducedMotionChange={onReducedMotionChange}
      pendingTransactionStatus={walletActions.pendingTransactionStatus}
      isRefreshingPendingTx={walletActions.isRefreshingPendingTx}
      isCancellingPendingTx={walletActions.isCancellingPendingTx}
      isReconcilingPendingTx={walletActions.isReconcilingPendingTx}
      hasPendingMiningApproval={walletActions.hasPendingMiningApproval}
      onRefreshPendingTx={walletActions.refreshPendingTransactionStatus}
      onCancelPendingTx={walletActions.cancelPendingTransaction}
      onReconcilePendingTx={walletActions.reconcilePendingMiningTx}
      withdrawFeedback={walletActions.withdrawFeedback}
      depositFeedback={walletActions.depositFeedback}
      exportKeyError={exportKeyError}
      lineaBalanceWei={lineaBalanceWei}
      ethBalanceWei={ethBalanceWei}
      minEthWithdrawReserveWei={minEthWithdrawReserveWei}
      minEthForGas={minEthForGas}
      externalWalletWrongNetwork={externalWalletWrongNetwork}
      isSwitchingNetwork={isSwitchingNetwork}
      targetChainName={targetChainName}
      onSwitchNetwork={onSwitchNetwork}
    />
  );
});

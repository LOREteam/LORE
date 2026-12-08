"use client";

import React from "react";
import { useAnalyticsAncillaryData } from "../hooks/useAnalyticsAncillaryData";
import { useWalletTransfers } from "../hooks/useWalletTransfers";
import { Analytics } from "./Analytics";

type AnalyticsProps = React.ComponentProps<typeof Analytics>;

export interface AnalyticsContainerProps {
  walletAddress?: string;
  externalWalletAddress?: string | null;
  isPageVisible?: boolean;
  historyViewData: AnalyticsProps["historyViewData"];
  historyError: AnalyticsProps["historyError"];
  historyLoading: AnalyticsProps["historyLoading"];
  historyRefreshing: AnalyticsProps["historyRefreshing"];
  onRefreshHistory?: AnalyticsProps["onRefreshHistory"];
}

export const AnalyticsContainer = React.memo(function AnalyticsContainer({
  walletAddress,
  externalWalletAddress = null,
  isPageVisible = true,
  historyViewData,
  historyError,
  historyLoading,
  historyRefreshing,
  onRefreshHistory,
}: AnalyticsContainerProps) {
  const analyticsData = useAnalyticsAncillaryData({
    activeTab: "analytics",
    isPageVisible,
    embeddedWalletAddress: walletAddress,
  });

  const {
    data: walletTransfers,
    loading: walletTransfersLoading,
    fetch: fetchWalletTransfers,
  } = useWalletTransfers(walletAddress, externalWalletAddress);

  return (
    <Analytics
      walletAddress={walletAddress}
      historyViewData={historyViewData}
      historyError={historyError}
      historyLoading={historyLoading}
      historyRefreshing={historyRefreshing}
      onRefreshHistory={onRefreshHistory}
      deposits={analyticsData.deposits}
      depositsLoading={analyticsData.depositsLoading}
      depositsMetadataLoading={analyticsData.depositsMetadataLoading}
      depositsLastLoadedAt={analyticsData.depositsLastLoadedAt}
      depositReadState={analyticsData.depositsReadState}
      depositsError={analyticsData.depositsError}
      totalDeposited={analyticsData.totalDeposited}
      onLoadDeposits={analyticsData.fetchDeposits}
      onRefreshDeposits={analyticsData.refreshDeposits}
      jackpotHistory={analyticsData.jackpotHistory}
      jackpotHistoryLoading={analyticsData.jackpotHistoryLoading}
      jackpotHistoryError={analyticsData.jackpotHistoryError}
      onRefreshJackpotHistory={analyticsData.refreshJackpotHistory}
      walletTransfers={walletTransfers}
      walletTransfersLoading={walletTransfersLoading}
      onLoadWalletTransfers={fetchWalletTransfers}
    />
  );
});

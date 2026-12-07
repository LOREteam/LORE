"use client";

import React from "react";
import { requestWalletLogin } from "../lib/walletLoginRequest";
import { BatchOrderPanel, VaultCompactBar, type BatchAndVaultViewProps } from "./BatchOrderPanel";
import type { WalletCta } from "./bet-panel/betPanelHelpers";
import { ManualBetPanelBody, type ManualBetProps } from "./bet-panel/ManualBetPanel";
import { AutoMinerPanelBody, type AutoMinerProps } from "./bet-panel/AutoMinerPanel";

export * from "./bet-panel/betPanelHelpers";
export { BatchOrderPanel, VaultCompactBar, type BatchAndVaultViewProps };
export type { ManualBetProps, AutoMinerProps };

function dispatchDesktopWalletCta(
  walletCta: WalletCta,
  onWalletSetup: (() => void) | undefined,
  onReady: () => void,
) {
  if (walletCta === "login") {
    requestWalletLogin();
    return;
  }
  if (walletCta === "create") {
    onWalletSetup?.();
    return;
  }
  if (walletCta === "ready") {
    onReady();
  }
}

function getPrimaryCtaDockHiddenClass(mobileActionDocked?: boolean) {
  return mobileActionDocked && "max-[899px]:hidden";
}

export const ManualBetPanel = React.memo(function ManualBetPanel(props: ManualBetProps) {
  return (
    <ManualBetPanelBody
      {...props}
      onDispatchWalletCta={dispatchDesktopWalletCta}
      primaryCtaDockHiddenClass={getPrimaryCtaDockHiddenClass(props.mobileActionDocked)}
    />
  );
});

export const AutoMinerPanel = React.memo(function AutoMinerPanel(props: AutoMinerProps) {
  return (
    <AutoMinerPanelBody
      {...props}
      onDispatchWalletCta={dispatchDesktopWalletCta}
      primaryCtaDockHiddenClass={getPrimaryCtaDockHiddenClass(props.mobileActionDocked)}
    />
  );
});

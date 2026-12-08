"use client";

import React from "react";
import dynamic from "next/dynamic";
import type { BackupGate } from "./BackupGate";
import type { WalletSettingsContainerProps } from "./WalletSettingsContainer";

const LazyBackupGate = dynamic(() => import("./BackupGate").then((mod) => mod.BackupGate));
const LazyWalletSettingsContainer = dynamic(
  () => import("./WalletSettingsContainer").then((mod) => mod.WalletSettingsContainer),
);

interface WalletShellProps {
  backupGateVersion: number;
  backupProps: Omit<React.ComponentProps<typeof BackupGate>, "key">;
  showBackupGate: boolean;
  showWalletSettings: boolean;
  walletSettingsProps: WalletSettingsContainerProps;
}

export const WalletShell = React.memo(function WalletShell({
  backupGateVersion,
  backupProps,
  showBackupGate,
  showWalletSettings,
  walletSettingsProps,
}: WalletShellProps) {
  return (
    <>
      {showWalletSettings && <LazyWalletSettingsContainer {...walletSettingsProps} />}
      {showBackupGate && <LazyBackupGate key={backupGateVersion} {...backupProps} />}
    </>
  );
});

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { encodeFunctionData, parseUnits } from "viem";
import { useAccount, useSwitchChain, useWriteContract } from "wagmi";
import { getConfiguredReadOnlyMode } from "../../config/publicConfig";
import { APP_CHAIN_ID, APP_CHAIN_NAME, CONTRACT_ADDRESS, GAME_ABI, TX_RECEIPT_TIMEOUT_MS } from "../lib/constants";
import { acquireEoaNonceLockLease } from "../lib/eoaNonceLock";
import { buildLineaOreClientRuntimeViewProps } from "../lib/buildLineaOreClientRuntimeViewProps";
import { createLineaOreClientSectionStabilizers } from "../lib/lineaOreClientSectionBuilders";
import { isUserRejection } from "../lib/utils";
import { type LiveStateApiResponse } from "./useGameLiveStateSnapshot";
import { DEMO_ROUND_DURATION_SEC, useDemoHubSimulation } from "./useDemoMode";
import { useLineaOreClientBaseState } from "./useLineaOreClientBaseState";
import { useLineaOreHubRuntime } from "./useLineaOreHubRuntime";
import { useLineaOreWalletRuntime } from "./useLineaOreWalletRuntime";
import { createChainSwitchingWriteForwarder } from "./usePageMiningOptions";
import { usePageAncillaryData } from "./usePageAncillaryData";
import { createWalletSetupGuard, WALLET_SETUP_ERROR, type WalletSetupState } from "../lib/walletSetup";
import type { RecentWin } from "./useRecentWins";
import type { TabId } from "../lib/types";

export { createChainSwitchingWriteForwarder };

const MIN_ETH_FOR_GAS = 0.0005;
const MIN_ETH_WITHDRAW_RESERVE_WEI = parseUnits("0.0005", 18);
const READ_ONLY_REASON = "Maintenance mode: betting is temporarily paused. Existing data remains visible.";

interface UseLineaOreClientRuntimeOptions {
  initialLiveState?: LiveStateApiResponse | null;
  initialRecentWins?: RecentWin[];
  initialTab?: TabId;
}

export function useLineaOreClientRuntime({
  initialLiveState = null,
  initialRecentWins = [],
  initialTab = "hub",
}: UseLineaOreClientRuntimeOptions) {
  const { chainId: wagmiChainId } = useAccount();
  const { switchChainAsync, isPending: isSwitchChainPending } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();
  const { getAccessToken, logout } = usePrivy();
  const handleLogout = useCallback(() => {
    void logout();
  }, [logout]);
  const [isSwitchingExternalChain, setIsSwitchingExternalChain] = useState(false);
  const baseState = useLineaOreClientBaseState({
    initialLiveState,
    initialTab,
  });
  const { uiHydrated, motion, sound, wallet, shell, gameData, normalizedEmbeddedAddress, publicClient } =
    baseState;
  const demoSimulation = useDemoHubSimulation();
  const isDemoActive = demoSimulation.demoState.enabled;
  const readOnlyReason = getConfiguredReadOnlyMode() ? READ_ONLY_REASON : null;
  const activeExternalChainId = wallet.externalWalletChainId ?? (!normalizedEmbeddedAddress ? (wagmiChainId ?? null) : null);
  const externalWalletWrongNetwork = Boolean(
    (wallet.externalWalletAddress || gameData.address) &&
    activeExternalChainId !== null &&
    activeExternalChainId !== APP_CHAIN_ID,
  );
  const wrongNetwork = Boolean(!normalizedEmbeddedAddress && externalWalletWrongNetwork);
  const isSwitchingNetwork = isSwitchChainPending || isSwitchingExternalChain;

  const { externalWalletAddress, switchExternalWalletChain } = wallet;
  const notifyFn = shell.notify;

  const ensureExternalWalletOnAppChain = useCallback(async () => {
    try {
      await switchChainAsync({ chainId: APP_CHAIN_ID });
    } catch (switchErr) {
      if (isUserRejection(switchErr)) throw switchErr;
      if (externalWalletAddress) {
        await switchExternalWalletChain();
        return;
      }
      throw switchErr;
    }
  }, [externalWalletAddress, switchChainAsync, switchExternalWalletChain]);

  const handleSwitchNetwork = useCallback(() => {
    if (isSwitchingNetwork) return;
    setIsSwitchingExternalChain(true);
    void ensureExternalWalletOnAppChain()
      .then(() => {
        notifyFn(`Switched wallet network to ${APP_CHAIN_NAME}.`, "success");
      })
      .catch((error: unknown) => {
        if (isUserRejection(error)) {
          notifyFn("Network switch cancelled in wallet.", "info");
          return;
        }
        const message = error instanceof Error && error.message.trim()
          ? error.message.trim()
          : `Failed to switch wallet to ${APP_CHAIN_NAME}.`;
        notifyFn(message, "warning");
      })
      .finally(() => {
        setIsSwitchingExternalChain(false);
      });
  }, [ensureExternalWalletOnAppChain, isSwitchingNetwork, notifyFn]);

  const forwardWriteContractAsync = useCallback(
    async (args: unknown) => {
      const forward = createChainSwitchingWriteForwarder({
        hasEmbeddedWallet: Boolean(normalizedEmbeddedAddress),
        activeExternalChainId,
        appChainId: APP_CHAIN_ID,
        ensureExternalWalletOnAppChain,
        writeContractAsync: (txArgs: unknown) => writeContractAsync(txArgs as never),
      });
      return forward(args);
    },
    [activeExternalChainId, ensureExternalWalletOnAppChain, normalizedEmbeddedAddress, writeContractAsync],
  );
  const walletSetupIdentity = wallet.authenticated
    ? `${wallet.externalWalletAddress?.toLowerCase() ?? "no-external"}:${normalizedEmbeddedAddress?.toLowerCase() ?? "no-embedded"}`
    : null;
  const createEmbeddedWalletRef = useRef(wallet.createEmbeddedWallet);
  const [walletSetupState, setWalletSetupState] = useState<WalletSetupState>("idle");
  const walletSetupGuardRef = useRef<ReturnType<typeof createWalletSetupGuard> | null>(null);
  const walletSetupIdentityRef = useRef<string | null | undefined>(undefined);
  createEmbeddedWalletRef.current = wallet.createEmbeddedWallet;
  if (!walletSetupGuardRef.current) {
    walletSetupGuardRef.current = createWalletSetupGuard({
      onCreateEmbeddedWallet: () => createEmbeddedWalletRef.current(),
      onStateChange: setWalletSetupState,
    });
  }
  const onCreateEmbeddedWallet = useCallback(() => walletSetupGuardRef.current!.run(), []);
  const walletSetupCreating = walletSetupState === "creating";
  const walletSetupError = walletSetupState === "error"
    ? WALLET_SETUP_ERROR
    : null;

  useEffect(() => {
    const identityChanged = walletSetupIdentityRef.current !== undefined
      && walletSetupIdentityRef.current !== walletSetupIdentity;
    if (!wallet.authenticated || identityChanged || normalizedEmbeddedAddress || wallet.embeddedWalletSyncing) {
      walletSetupGuardRef.current?.reset();
    }
    walletSetupIdentityRef.current = walletSetupIdentity;
  }, [normalizedEmbeddedAddress, wallet.authenticated, wallet.embeddedWalletSyncing, walletSetupIdentity]);


  const refetchGameTokenBalance = gameData.refetchTokenBalance;
  const hubScanRewardsRef = useRef<(() => Promise<void>) | null>(null);
  const handleAncillaryRewardClaimed = useCallback(() => {
    void refetchGameTokenBalance();
    void hubScanRewardsRef.current?.();
  }, [refetchGameTokenBalance]);

  const ancillaryState = usePageAncillaryData({
    initialRecentWins,
  });

  const walletRuntime = useLineaOreWalletRuntime({
    address: gameData.address,
    normalizedEmbeddedAddress,
    formattedLineaBalance: gameData.formattedLineaBalance,
    embeddedTokenBalance: gameData.tokenBalance,
    embeddedTokenPending: gameData.tokenBalancePending,
    embeddedTokenStatus: gameData.tokenBalanceStatus,
    refetchEmbeddedTokenBalance: gameData.refetchTokenBalance,
    isPageVisible: shell.isPageVisible,
    embeddedWalletAddress: wallet.embeddedWalletAddress,
    externalWalletAddress: wallet.externalWalletAddress,
    writeContractAsync: forwardWriteContractAsync as typeof writeContractAsync,
    sendTransactionSilent: wallet.sendTransactionSilent,
    sendTransactionFromExternal: wallet.sendTransactionFromExternal,
    publicClient,
    notify: shell.notify,
    openWalletSettings: shell.openWalletSettings,
    minEthForGas: MIN_ETH_FOR_GAS,
    minEthWithdrawReserveWei: MIN_ETH_WITHDRAW_RESERVE_WEI,
    onRewardClaimed: handleAncillaryRewardClaimed,
  });

  const isTimeLeftZero = gameData.timeLeft <= 0;
  const alreadyBetInCurrentRound = useMemo(() => {
    const roundEnded = gameData.blocksLeft != null ? gameData.blocksLeft <= 0 : isTimeLeftZero;
    if (gameData.isRevealing || roundEnded) return false;
    if (
      gameData.actualCurrentEpoch !== undefined &&
      gameData.gridDisplayEpoch !== null &&
      gameData.gridDisplayEpoch !== gameData.actualCurrentEpoch.toString()
    ) {
      return false;
    }
    return gameData.tileViewData.some((tile) => tile.hasMyBet);
  }, [gameData.actualCurrentEpoch, gameData.blocksLeft, gameData.gridDisplayEpoch, gameData.isRevealing, gameData.tileViewData, isTimeLeftZero]);

  const exportEmbeddedWalletFn = wallet.exportEmbeddedWallet;
  const [exportKeyError, setExportKeyError] = useState<string | null>(null);
  const onExportEmbeddedWallet = useCallback(async () => {
    setExportKeyError(null);
    try {
      await exportEmbeddedWalletFn();
    } catch (error: unknown) {
      const message = error instanceof Error && error.message.trim()
        ? error.message.trim()
        : "Unable to open key export modal right now.";
      if (!/cancel|closed|dismiss/i.test(message)) {
        setExportKeyError(message);
        notifyFn(`Export key failed: ${message}`, "danger");
      }
      throw error;
    }
  }, [exportEmbeddedWalletFn, notifyFn]);

  const hubRuntime = useLineaOreHubRuntime({
    activeTab: shell.activeTab,
    isPageVisible: shell.isPageVisible,
    embeddedWalletAddress: wallet.embeddedWalletAddress,
    embeddedWalletReady: wallet.embeddedWalletReady,
    ensureEmbeddedWallet: wallet.ensureEmbeddedWallet,
    getAccessToken,
    notify: shell.notify,
    playSound: sound.play,
    refetchAllowance: gameData.refetchAllowance,
    refetchEpoch: gameData.refetchEpoch,
    refetchGridEpochData: gameData.refetchGridEpochData,
    refetchTileData: gameData.refetchTileData,
    refetchTokenBalance: gameData.refetchTokenBalance,
    refetchUserBets: gameData.refetchUserBets,
    sendTransactionSilent: wallet.sendTransactionSilent,
    writeContractAsync: forwardWriteContractAsync,
    actualCurrentEpoch: gameData.actualCurrentEpoch,
    gridDisplayEpoch: gameData.gridDisplayEpoch,
    alreadyBetInCurrentRound,
    isRevealing: gameData.isRevealing,
    liveStateReady: gameData.liveStateReady,
    timeLeft: gameData.timeLeft,
    blocksLeft: gameData.blocksLeft,
    visualEpoch: gameData.visualEpoch,
    currentEpochResolved: gameData.currentEpochResolved,
    embeddedEthBalance: walletRuntime.embeddedEthBalance,
    historyViewData: gameData.historyViewData,
    publicClient,
    syncHotTiles: shell.syncHotTiles,
    winningTileId: gameData.winningTileId,
    hasMyWinningBet: gameData.hasMyWinningBet,
    address: gameData.address,
    embeddedTokenBalance: walletRuntime.embeddedTokenBalance,
    openWalletSettings: shell.openWalletSettings,
    minEthForGas: MIN_ETH_FOR_GAS,
    readOnlyReason,
    wrongNetwork,
    getExternalWalletProvider: wallet.getExternalWalletProvider,
    getEmbeddedWalletProvider: wallet.getEmbeddedWalletProvider,
  });
  hubScanRewardsRef.current = hubRuntime.scanRewards;


  const seasonClaimInFlightRef = useRef(false);
  const connectedAddress = gameData.address;
  const refetchTokenBalance = gameData.refetchTokenBalance;
  const notify = shell.notify;
  const embeddedWalletReady = wallet.embeddedWalletReady;
  const sendTransactionSilent = wallet.sendTransactionSilent;

  const claimSeasonReward = useCallback(
    async (claim: { week: number; amountWei: string; proof: `0x${string}`[]; toVault?: boolean }) => {
      if (seasonClaimInFlightRef.current) {
        throw new Error("A Season XP reward claim is already in progress.");
      }
      const useSilent = Boolean(embeddedWalletReady && normalizedEmbeddedAddress);
      const actor = useSilent ? normalizedEmbeddedAddress : (connectedAddress ?? normalizedEmbeddedAddress);
      if (!actor) {
        throw new Error("Connect or initialize a wallet before claiming Season XP rewards.");
      }
      if (!publicClient) {
        throw new Error("Blockchain RPC client is not ready yet.");
      }
      seasonClaimInFlightRef.current = true;
      try {
        let hash: `0x${string}`;
        let claimLease: { release: () => void } | null = null;
        try {
          claimLease = await acquireEoaNonceLockLease({ chainId: APP_CHAIN_ID, actor });
          const weekArg = BigInt(claim.week);
          const amountArg = BigInt(claim.amountWei);
          const toVaultArg = Boolean(claim.toVault);
          const data = encodeFunctionData({
            abi: GAME_ABI,
            functionName: "claimSeasonReward",
            args: [weekArg, amountArg, claim.proof, toVaultArg],
          });
          await publicClient.simulateContract({
            address: CONTRACT_ADDRESS,
            abi: GAME_ABI,
            functionName: "claimSeasonReward",
            args: [weekArg, amountArg, claim.proof, toVaultArg],
            account: actor,
          });
          let gas = 180_000n;
          try {
            const estimated = await publicClient.estimateGas({
              account: actor,
              to: CONTRACT_ADDRESS,
              data,
            });
            gas = estimated + 25_000n;
          } catch {
            // Keep conservative fallback gas limit after simulation succeeds
          }
          if (useSilent && sendTransactionSilent) {
            hash = await sendTransactionSilent({
              to: CONTRACT_ADDRESS,
              data,
              gas,
            });
          } else {
            hash = await forwardWriteContractAsync({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "claimSeasonReward",
              args: [weekArg, amountArg, claim.proof, toVaultArg],
              chainId: APP_CHAIN_ID,
              gas,
            });
          }
        } finally {
          claimLease?.release();
        }
        const receipt = await publicClient.waitForTransactionReceipt({
          hash,
          timeout: TX_RECEIPT_TIMEOUT_MS,
        });
        if (receipt.status !== "success") {
          throw new Error(`Season XP claim reverted on-chain (tx: ${hash})`);
        }
        void refetchTokenBalance();
        notify(`Week #${claim.week} Season XP reward claimed!`, "success");
        return hash;
      } finally {
        seasonClaimInFlightRef.current = false;
      }
    },
    [
      connectedAddress,
      embeddedWalletReady,
      forwardWriteContractAsync,
      normalizedEmbeddedAddress,
      notify,
      publicClient,
      refetchTokenBalance,
      sendTransactionSilent,
    ],
  );

  const sectionStabilizersRef = useRef<ReturnType<typeof createLineaOreClientSectionStabilizers> | null>(null);
  if (!sectionStabilizersRef.current) {
    sectionStabilizersRef.current = createLineaOreClientSectionStabilizers();
  }

  const viewProps = useMemo(
    () =>
      buildLineaOreClientRuntimeViewProps({
        baseState,
        ancillaryState,
        walletRuntime,
        hubRuntime,
        readOnlyReason,
        alreadyBetInCurrentRound,
        onCreateEmbeddedWallet,
        onExportEmbeddedWallet,
        onLogout: handleLogout,
        walletSetupCreating,
        walletSetupError,
        onClaimSeasonReward: claimSeasonReward,
        wrongNetwork,
        externalWalletWrongNetwork,
        targetChainName: APP_CHAIN_NAME,
        isSwitchingNetwork,
        onSwitchNetwork: handleSwitchNetwork,
        exportKeyError,
        minEthWithdrawReserveWei: MIN_ETH_WITHDRAW_RESERVE_WEI,
        minEthForGas: MIN_ETH_FOR_GAS,
        demoSimulation,
        demoRound: isDemoActive
          ? {
              round: demoSimulation.demoState.round,
              timeLeft: demoSimulation.timeLeft,
              isRevealing: demoSimulation.isRevealing,
              durationSec: DEMO_ROUND_DURATION_SEC,
            }
          : null,
        sectionStabilizers: sectionStabilizersRef.current!,
      }),
    [
      alreadyBetInCurrentRound,
      ancillaryState,
      baseState,
      claimSeasonReward,
      demoSimulation,
      exportKeyError,
      handleSwitchNetwork,
      handleLogout,
      hubRuntime,
      isDemoActive,
      isSwitchingNetwork,
      onCreateEmbeddedWallet,
      onExportEmbeddedWallet,
      readOnlyReason,
      walletRuntime,
      walletSetupCreating,
      walletSetupError,
      externalWalletWrongNetwork,
      wrongNetwork,
    ],
  );

  return useMemo(
    () => ({
      uiHydrated,
      motionReady: motion.motionReady,
      reducedMotion: motion.reducedMotion,
      notices: shell.notices,
      dismissNotice: shell.dismissNotice,
      activeTab: shell.activeTab,
      handleTabChange: shell.handleTabChange,
      realTotalStaked: isDemoActive ? demoSimulation.totalPool : gameData.realTotalStaked,
      linePath: "",
      ...viewProps,
    }),
    [
      demoSimulation.totalPool,
      gameData.realTotalStaked,
      isDemoActive,
      motion.motionReady,
      motion.reducedMotion,
      shell.activeTab,
      shell.dismissNotice,
      shell.handleTabChange,
      shell.notices,
      uiHydrated,
      viewProps,
    ],
  );
}

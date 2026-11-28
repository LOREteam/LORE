"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { encodeFunctionData, parseUnits } from "viem";
import { useWriteContract } from "wagmi";
import { getConfiguredReadOnlyMode } from "../../config/publicConfig";
import { APP_CHAIN_ID, CONTRACT_ADDRESS, GAME_ABI, TX_RECEIPT_TIMEOUT_MS } from "../lib/constants";
import { buildLineaOreClientRuntimeViewProps } from "../lib/buildLineaOreClientRuntimeViewProps";
import { type LiveStateApiResponse } from "./useGameLiveStateSnapshot";
import { useLineaOreClientBaseState } from "./useLineaOreClientBaseState";
import { useLineaOreHubRuntime } from "./useLineaOreHubRuntime";
import { useLineaOreWalletRuntime } from "./useLineaOreWalletRuntime";
import { usePageAncillaryData } from "./usePageAncillaryData";
import { createWalletSetupGuard, WALLET_SETUP_ERROR, type WalletSetupState } from "../lib/walletSetup";
import type { RecentWin } from "./useRecentWins";
import type { TabId } from "../lib/types";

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
  const { writeContractAsync } = useWriteContract();
  const { getAccessToken } = usePrivy();
  const baseState = useLineaOreClientBaseState({
    initialLiveState,
    initialTab,
  });
  const { uiHydrated, motion, sound, wallet, shell, gameData, chart, normalizedEmbeddedAddress, publicClient } =
    baseState;
  const readOnlyReason = getConfiguredReadOnlyMode() ? READ_ONLY_REASON : null;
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


  const ancillaryState = usePageAncillaryData({
    activeTab: shell.activeTab,
    isPageVisible: shell.isPageVisible,
    embeddedWalletAddress: wallet.embeddedWalletAddress,
    externalWalletAddress: wallet.externalWalletAddress,
    initialRecentWins,
    notify: shell.notify,
    sendTransactionSilent: wallet.sendTransactionSilent,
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
    writeContractAsync,
    sendTransactionSilent: wallet.sendTransactionSilent,
    sendTransactionFromExternal: wallet.sendTransactionFromExternal,
    publicClient,
    walletTransfers: ancillaryState.walletTransfers,
    fetchWalletTransfers: ancillaryState.fetchWalletTransfers,
    notify: shell.notify,
    openWalletSettings: shell.openWalletSettings,
    minEthForGas: MIN_ETH_FOR_GAS,
    minEthWithdrawReserveWei: MIN_ETH_WITHDRAW_RESERVE_WEI,
  });

  const alreadyBetInCurrentRound = useMemo(() => {
    if (gameData.isRevealing || gameData.timeLeft <= 0) return false;
    if (
      gameData.actualCurrentEpoch !== undefined &&
      gameData.gridDisplayEpoch !== null &&
      gameData.gridDisplayEpoch !== gameData.actualCurrentEpoch.toString()
    ) {
      return false;
    }
    return gameData.tileViewData.some((tile) => tile.hasMyBet);
  }, [gameData.actualCurrentEpoch, gameData.gridDisplayEpoch, gameData.isRevealing, gameData.tileViewData, gameData.timeLeft]);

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
    refetchUserBets: gameData.refetchUserBets,
    sendTransactionSilent: wallet.sendTransactionSilent,
    writeContractAsync: (args: unknown) => writeContractAsync(args as never),
    actualCurrentEpoch: gameData.actualCurrentEpoch,
    gridDisplayEpoch: gameData.gridDisplayEpoch,
    alreadyBetInCurrentRound,
    isRevealing: gameData.isRevealing,
    liveStateReady: gameData.liveStateReady,
    timeLeft: gameData.timeLeft,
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
  });


  const claimSeasonReward = useCallback(
    async (claim: { week: number; amountWei: string; proof: `0x${string}`[] }) => {
      const actor = gameData.address ?? normalizedEmbeddedAddress;
      if (!actor) {
        throw new Error("Connect or initialize a wallet before claiming Season XP rewards.");
      }
      if (!publicClient) {
        throw new Error("Blockchain RPC client is not ready yet.");
      }
      const weekArg = BigInt(claim.week);
      const amountArg = BigInt(claim.amountWei);
      const data = encodeFunctionData({
        abi: GAME_ABI,
        functionName: "claimSeasonReward",
        args: [weekArg, amountArg, claim.proof],
      });
      await publicClient.simulateContract({
        address: CONTRACT_ADDRESS,
        abi: GAME_ABI,
        functionName: "claimSeasonReward",
        args: [weekArg, amountArg, claim.proof],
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
      let hash: `0x${string}`;
      if (wallet.embeddedWalletReady && wallet.sendTransactionSilent) {
        hash = await wallet.sendTransactionSilent({
          to: CONTRACT_ADDRESS,
          data,
          gas,
        });
      } else {
        hash = await writeContractAsync({
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI,
          functionName: "claimSeasonReward",
          args: [weekArg, amountArg, claim.proof],
          chainId: APP_CHAIN_ID,
          gas,
        });
      }
      await publicClient.waitForTransactionReceipt({
        hash,
        timeout: TX_RECEIPT_TIMEOUT_MS,
      });
      void gameData.refetchTokenBalance();
      shell.notify(`Week #${claim.week} Season XP reward claimed!`, "success");
      return hash;
    },
    [
      gameData,
      normalizedEmbeddedAddress,
      publicClient,
      shell,
      wallet.embeddedWalletReady,
      wallet.sendTransactionSilent,
      writeContractAsync,
    ],
  );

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
        walletSetupCreating,
        walletSetupError,
        onClaimSeasonReward: claimSeasonReward,
      }),
    [alreadyBetInCurrentRound, ancillaryState, baseState, claimSeasonReward, hubRuntime, onCreateEmbeddedWallet, readOnlyReason, walletRuntime, walletSetupCreating, walletSetupError],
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
      realTotalStaked: gameData.realTotalStaked,
      linePath: chart.linePath,
      ...viewProps,
    }),
    [
      chart.linePath,
      gameData.realTotalStaked,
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

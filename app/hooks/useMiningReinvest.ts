"use client";

import { useCallback, useRef, useState } from "react";
import { encodeFunctionData, maxUint256, type PublicClient } from "viem";
import {
  APP_CHAIN_ID,
  CONTRACT_ADDRESS,
  GAME_ABI,
  LINEA_TOKEN_ADDRESS,
  TOKEN_ABI,
  TX_RECEIPT_TIMEOUT_MS,
} from "../lib/constants";
import { acquireEoaNonceLockLease } from "../lib/eoaNonceLock";
import { log } from "../lib/logger";
import { tileIdsToMask } from "../lib/tileMask";
import { parsePositiveLineaAmountWei } from "../lib/tokenAmountMath";
import { isUserRejection } from "../lib/utils";
import { normalizeTiles } from "./useMining.shared";
import type { SilentSendFn } from "./useMining.types";
import type { UnclaimedWin } from "../lib/types";

type NotifyFn = (message: string, tone?: "info" | "success" | "warning" | "danger") => void;

interface UseMiningReinvestOptions {
  address?: `0x${string}`;
  embeddedWalletAddress?: string | null;
  embeddedWalletReady: boolean;
  publicClient?: PublicClient;
  sendTransactionSilent?: SilentSendFn;
  writeContractAsync?: (args: unknown) => Promise<`0x${string}`>;
  actualCurrentEpoch: bigint | null | undefined;
  timeLeft?: number;
  alreadyBetThisEpoch?: boolean;
  selectedTiles: number[];
  unclaimedWins: readonly UnclaimedWin[];
  isPending: boolean;
  isAutoMining: boolean;
  liveStateReady: boolean;
  readOnlyReason?: string | null;
  onOpenWalletSettings: () => void;
  notify: NotifyFn;
  onReinvestSuccess: (claimedEpochIds: string[]) => void;
}

export function useMiningReinvest({
  address,
  embeddedWalletAddress,
  embeddedWalletReady,
  publicClient,
  sendTransactionSilent,
  writeContractAsync,
  actualCurrentEpoch,
  timeLeft = 1,
  alreadyBetThisEpoch = false,
  selectedTiles,
  unclaimedWins,
  isPending,
  isAutoMining,
  liveStateReady,
  readOnlyReason = null,
  onOpenWalletSettings,
  notify,
  onReinvestSuccess,
}: UseMiningReinvestOptions) {
  const [isReinvesting, setIsReinvesting] = useState(false);
  const inFlightRef = useRef(false);

  const handleReinvestWithGuard = useCallback(
    async (betAmountStr: string) => {
      const actor = (embeddedWalletReady ? embeddedWalletAddress : null) ?? address ?? embeddedWalletAddress ?? null;
      if (!actor) {
        notify("Connect a wallet first.", "warning");
        onOpenWalletSettings();
        return;
      }
      const readOnlyBlockReason = readOnlyReason?.trim() ? readOnlyReason.trim() : null;
      if (readOnlyBlockReason) {
        notify(readOnlyBlockReason, "warning");
        return;
      }
      if (!liveStateReady || actualCurrentEpoch == null) {
        notify("Live epoch is still syncing.", "warning");
        return;
      }
      if (isAutoMining || isPending || inFlightRef.current) {
        notify("Wait for the current mining transaction to finish.", "info");
        return;
      }
      if (alreadyBetThisEpoch) {
        notify("You already placed a bet in this round. Wait for the next round to reinvest.", "info");
        return;
      }
      const normalizedTiles = normalizeTiles(selectedTiles);
      if (normalizedTiles.length === 0) {
        notify("Select at least one tile to reinvest into.", "warning");
        return;
      }
      if (unclaimedWins.length === 0) {
        notify("No unclaimed rewards available to reinvest.", "info");
        return;
      }
      const amountWei = parsePositiveLineaAmountWei(betAmountStr);
      if (!amountWei) {
        notify("Enter a valid positive bet amount.", "warning");
        return;
      }
      if (!publicClient) {
        notify("Blockchain RPC client is not ready yet.", "warning");
        return;
      }

      const useSilent = Boolean(embeddedWalletReady && sendTransactionSilent);
      if (!useSilent && !writeContractAsync) {
        notify("Wallet signer is unavailable. Reconnect and retry.", "warning");
        return;
      }

      const actorAddr = actor as `0x${string}`;
      const tileMask = tileIdsToMask(normalizedTiles);
      const claimEpochs = unclaimedWins.map((entry) => BigInt(entry.epoch));
      const totalCostWei = amountWei * BigInt(normalizedTiles.length);
      const totalClaimableWei = unclaimedWins.reduce((sum, entry) => {
        try {
          return sum + BigInt(entry.amountWei || "0");
        } catch {
          return sum;
        }
      }, 0n);
      const netPullWei = totalCostWei > totalClaimableWei ? totalCostWei - totalClaimableWei : 0n;

      inFlightRef.current = true;
      setIsReinvesting(true);
      let lease: { release: () => void } | null = null;
      try {
        lease = await acquireEoaNonceLockLease({
          chainId: APP_CHAIN_ID,
          actor: actorAddr.toLowerCase(),
        });

        if (netPullWei > 0n) {
          const currentAllowance = (await publicClient.readContract({
            address: LINEA_TOKEN_ADDRESS,
            abi: TOKEN_ABI,
            functionName: "allowance",
            args: [actorAddr, CONTRACT_ADDRESS],
          })) as bigint;
          if (currentAllowance < netPullWei) {
            notify("Approving LINEA allowance for reinvest delta...", "info");
            const approveData = encodeFunctionData({
              abi: TOKEN_ABI,
              functionName: "approve",
              args: [CONTRACT_ADDRESS, maxUint256],
            });
            const approveHash = useSilent && sendTransactionSilent
              ? await sendTransactionSilent({
                  to: LINEA_TOKEN_ADDRESS,
                  data: approveData,
                  gas: 90_000n,
                })
              : await writeContractAsync!({
                  address: LINEA_TOKEN_ADDRESS,
                  abi: TOKEN_ABI,
                  functionName: "approve",
                  args: [CONTRACT_ADDRESS, maxUint256],
                  chainId: APP_CHAIN_ID,
                });
            await publicClient.waitForTransactionReceipt({
              hash: approveHash,
              timeout: TX_RECEIPT_TIMEOUT_MS,
            });
          }
        }

        const targetEpoch = timeLeft === 0 ? actualCurrentEpoch + 1n : actualCurrentEpoch;
        const data = encodeFunctionData({
          abi: GAME_ABI,
          functionName: "reinvestBetsBitmapForEpoch",
          args: [targetEpoch, tileMask, amountWei, claimEpochs],
        });

        await publicClient.simulateContract({
          address: CONTRACT_ADDRESS,
          abi: GAME_ABI,
          functionName: "reinvestBetsBitmapForEpoch",
          args: [targetEpoch, tileMask, amountWei, claimEpochs],
          account: actorAddr,
        });

        let gas = 420_000n;
        try {
          const estimated = await publicClient.estimateGas({
            account: actorAddr,
            to: CONTRACT_ADDRESS,
            data,
          });
          gas = estimated + 80_000n;
        } catch {
          // Keep conservative fallback gas limit after simulation succeeds
        }

        notify("Submitting reinvest & bet transaction...", "info");
        const hash = useSilent && sendTransactionSilent
          ? await sendTransactionSilent({
              to: CONTRACT_ADDRESS,
              data,
              gas,
            })
          : await writeContractAsync!({
              address: CONTRACT_ADDRESS,
              abi: GAME_ABI,
              functionName: "reinvestBetsBitmapForEpoch",
              args: [targetEpoch, tileMask, amountWei, claimEpochs],
              chainId: APP_CHAIN_ID,
              gas,
            });

        await publicClient.waitForTransactionReceipt({
          hash,
          timeout: TX_RECEIPT_TIMEOUT_MS,
        });
        notify(
          `Reinvested ${claimEpochs.length} reward epoch(s) into ${normalizedTiles.length} tile(s).`,
          "success",
        );
        onReinvestSuccess(unclaimedWins.map((entry) => entry.epoch));
      } catch (err) {
        if (isUserRejection(err)) {
          notify("Reinvest transaction rejected in wallet.", "info");
        } else {
          log.warn("Reinvest", "reinvestBetsBitmapForEpoch failed", err);
          notify(err instanceof Error ? err.message : "Reinvest transaction failed.", "danger");
        }
      } finally {
        lease?.release();
        inFlightRef.current = false;
        setIsReinvesting(false);
      }
    },
    [
      actualCurrentEpoch,
      address,
      alreadyBetThisEpoch,
      embeddedWalletAddress,
      embeddedWalletReady,
      isAutoMining,
      isPending,
      liveStateReady,
      notify,
      onOpenWalletSettings,
      onReinvestSuccess,
      publicClient,
      readOnlyReason,
      selectedTiles,
      sendTransactionSilent,
      timeLeft,
      unclaimedWins,
      writeContractAsync,
    ],
  );

  return {
    isReinvesting,
    handleReinvestWithGuard,
  };
}

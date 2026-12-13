"use client";

import React from "react";
import { formatUnits, parseUnits } from "viem";
import { GRID_SIZE, MIN_BET_PER_TILE_LINEA, CONTRACT_ADDRESS } from "../lib/constants";
import type { StandingOrderSnapshot, TotalClaimableSnapshot, VaultActionKind } from "../hooks/useVaultAndStandingOrder";
import { normalizeDecimalInput, validateBetAmount } from "../lib/utils";
import { getExplorerAddressUrl } from "../lib/explorerLinks";
import { isLineaFeePolicyError } from "../lib/lineaFees";
import { requestWalletLogin } from "../lib/walletLoginRequest";
import { deriveWalletCta } from "./bet-panel/betPanelHelpers";
import { UiButton } from "./ui/UiButton";
import { UiInput } from "./ui/UiInput";
import { uiTokens } from "./ui/tokens";
import { RasterLayer } from "./ui/RasterAsset";
import { UI_ASSETS } from "../../config/uiAssets";
import { pickRandomTileIds } from "../lib/tileMask";
import { cn } from "../lib/cn";
import {
  readTokenApprovalMode,
  writeTokenApprovalMode,
  type TokenApprovalMode,
} from "../lib/approvalPolicy";

const BATCH_ROUND_PRESETS_100 = [5, 10, 25, 50, 100] as const;
const BATCH_ROUND_PRESETS_1000 = [5, 25, 100, 250, 500, 1000] as const;
const BATCH_TILE_PRESETS = [1, 3, 5, 10, 15, 25] as const;
export const SETTLE_CHUNK_BACKOFF_STEPS = [250, 100, 50] as const;

export async function settleStandingOrderWithChunkBackoff(
  onSettle: (maxEpochs?: number) => Promise<boolean>,
  maxEpochs: number,
  onProgress?: (note: string | null) => void,
): Promise<{ settled: boolean; chunkUsed: number | null; shouldOfferSmallerChunk: boolean }> {
  const chunks = SETTLE_CHUNK_BACKOFF_STEPS
    .map((step) => Math.min(Math.max(1, maxEpochs), step))
    .filter((step, idx, arr) => step > 0 && arr.indexOf(step) === idx);

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i]!;
    const startedAt = Date.now();
    try {
      if (i > 0) {
        onProgress?.(`Gas/fee cap hit — retrying smaller chunk (${chunk} rounds)...`);
      }
      const ok = await onSettle(chunk);
      if (ok) {
        onProgress?.(i > 0 ? `Settled ${chunk} rounds to Vault.` : null);
        return { settled: true, chunkUsed: chunk, shouldOfferSmallerChunk: false };
      }
      const elapsedMs = Date.now() - startedAt;
      if (elapsedMs < 200 && i + 1 < chunks.length) {
        continue;
      }
      return { settled: false, chunkUsed: null, shouldOfferSmallerChunk: chunk > 50 };
    } catch (error) {
      const feePolicyHit =
        isLineaFeePolicyError(error) ||
        (error instanceof Error &&
          (error.name === "LineaFeePolicyError" ||
            /fee|gas|cap|limit|exceed/i.test(`${error.name} ${error.message}`)));
      if (feePolicyHit && i + 1 < chunks.length) {
        continue;
      }
      throw error;
    }
  }
  return { settled: false, chunkUsed: null, shouldOfferSmallerChunk: false };
}

export interface BatchAndVaultViewProps {
  vaultBalanceWei: bigint | null;
  standingOrder: StandingOrderSnapshot | null;
  totalClaimable: TotalClaimableSnapshot | null;
  isSoloStandingPaused: boolean;
  maxStandingEpochs?: number;
  activeAction: VaultActionKind | null;
  isBusy: boolean;
  onDepositToVault: (amountWei: bigint) => Promise<boolean>;
  onWithdrawFromVault: (amountWei: bigint) => Promise<boolean>;
  onClaimAndWithdrawAll: () => Promise<boolean>;
  onPlaceStandingOrder: (
    tileIds: number[],
    amountPerTileWei: bigint,
    numEpochs: number,
    expectedEpoch?: bigint,
  ) => Promise<boolean>;
  onCancelStandingOrder: (withdrawToWallet: boolean) => Promise<boolean>;
  onSettleStandingOrder: (maxEpochs?: number) => Promise<boolean>;
}

function fmtWei(wei: bigint | null | undefined): string {
  if (wei === null || wei === undefined) return "0.00";
  const val = Number.parseFloat(formatUnits(wei, 18));
  if (!Number.isFinite(val)) return "0.00";
  return val >= 1000 ? val.toFixed(1) : val >= 1 ? val.toFixed(2) : val.toFixed(4);
}

function countMaskBits(mask: number): number {
  let x = mask >>> 0;
  let c = 0;
  while (x > 0) {
    c += x & 1;
    x >>>= 1;
  }
  return c;
}

export const VaultCompactBar = React.memo(function VaultCompactBar({
  vaultProps,
  walletBalanceWei,
  walletConnected,
  disabled = false,
}: {
  vaultProps?: BatchAndVaultViewProps | null;
  walletBalanceWei?: bigint | null;
  walletConnected: boolean;
  disabled?: boolean;
}) {
  const [expandedMode, setExpandedMode] = React.useState<"deposit" | "withdraw" | null>(null);
  const [amountInput, setAmountInput] = React.useState("");
  const [approvalMode, setApprovalMode] = React.useState<TokenApprovalMode>("unlimited");

  React.useEffect(() => {
    setApprovalMode(readTokenApprovalMode());
  }, []);

  if (!vaultProps || !walletConnected) return null;

  const vaultBal = vaultProps.vaultBalanceWei ?? 0n;
  const claimableBonus =
    (vaultProps.totalClaimable?.activeBetWin ?? 0n) +
    (vaultProps.totalClaimable?.activeBetNearMiss ?? 0n) +
    (vaultProps.totalClaimable?.standingWin ?? 0n) +
    (vaultProps.totalClaimable?.standingNearMiss ?? 0n);

  const parsedAmountWei = (() => {
    try {
      const clean = normalizeDecimalInput(amountInput.trim());
      if (!clean) return 0n;
      const parsed = parseUnits(clean, 18);
      return parsed > 0n ? parsed : 0n;
    } catch {
      return 0n;
    }
  })();

  const toggleMode = (mode: "deposit" | "withdraw") => {
    setExpandedMode((prev) => {
      if (prev === mode) return null;
      setAmountInput("");
      return mode;
    });
  };

  const inlineAmountError =
    expandedMode === "withdraw" && parsedAmountWei > vaultBal
      ? "Exceeds Vault balance"
      : expandedMode === "deposit" &&
          typeof walletBalanceWei === "bigint" &&
          parsedAmountWei > walletBalanceWei
        ? "Exceeds wallet balance"
        : null;

  const handleConfirm = async () => {
    if (parsedAmountWei <= 0n || inlineAmountError || vaultProps.isBusy) return;
    const ok =
      expandedMode === "deposit"
        ? await vaultProps.onDepositToVault(parsedAmountWei)
        : await vaultProps.onWithdrawFromVault(parsedAmountWei);
    if (ok) {
      setAmountInput("");
      setExpandedMode(null);
    }
  };

  return (
    <div
      data-testid="vault-compact-bar"
      className="mb-1.5 rounded-lg border border-[#454a54]/50 bg-[#14171c]/90 px-2.5 py-1.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <span className="font-semibold text-[#cbbda9]">Vault: </span>
          <span className="lore-nums font-bold text-[#f3ece1]">{fmtWei(vaultBal)} LINEA</span>
          {claimableBonus > 0n && (
            <span className="ml-1.5 text-xs font-semibold text-emerald-300">
              (+{fmtWei(claimableBonus)} claimable)
            </span>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1">
          <button
            type="button"
            disabled={disabled || vaultProps.isBusy}
            onClick={() => toggleMode("deposit")}
            className={cn(
              "rounded border border-[#565c68]/70 bg-[#22262e] px-2 py-0.5 text-xs font-bold uppercase text-[#f3ece1] transition-colors duration-150 hover:bg-[#2c313b] disabled:opacity-45 touch-manipulation select-none max-[899px]:min-h-11 max-[899px]:px-3",
              uiTokens.focusRing,
            )}
          >
            Deposit
          </button>
          <button
            type="button"
            disabled={disabled || vaultProps.isBusy || vaultBal === 0n}
            onClick={() => toggleMode("withdraw")}
            className={cn(
              "rounded border border-[#565c68]/70 bg-[#22262e] px-2 py-0.5 text-xs font-bold uppercase text-[#cbbda9] transition-colors duration-150 hover:bg-[#2c313b] disabled:opacity-45 touch-manipulation select-none max-[899px]:min-h-11 max-[899px]:px-3",
              uiTokens.focusRing,
            )}
          >
            Withdraw
          </button>
          {(vaultProps.totalClaimable?.unsettledStandingEpochs ?? 0) > 0 && (
            <button
              type="button"
              disabled={disabled || vaultProps.isBusy}
              onClick={() =>
                void vaultProps.onSettleStandingOrder(
                  Math.min(250, vaultProps.totalClaimable?.unsettledStandingEpochs ?? 250),
                )
              }
              title="Compound settled Batch rewards directly into Vault for Auto-Miner (keeps Vault slot warm)"
              className={cn(
                "rounded border border-cyan-400/45 bg-cyan-500/15 px-2 py-0.5 text-xs font-bold uppercase text-cyan-200 transition-colors duration-150 hover:bg-cyan-500/25 disabled:opacity-45 touch-manipulation select-none max-[899px]:min-h-11 max-[899px]:px-3",
                uiTokens.focusRing,
              )}
            >
              To Vault
            </button>
          )}
          {claimableBonus > 0n && (
            <button
              type="button"
              disabled={disabled || vaultProps.isBusy}
              onClick={() => void vaultProps.onClaimAndWithdrawAll()}
              className={cn(
                "rounded border border-emerald-400/45 bg-emerald-500/15 px-2 py-0.5 text-xs font-bold uppercase text-emerald-200 transition-colors duration-150 hover:bg-emerald-500/25 disabled:opacity-45 touch-manipulation select-none max-[899px]:min-h-11 max-[899px]:px-3",
                uiTokens.focusRing,
              )}
            >
              Claim All
            </button>
          )}
        </div>
      </div>

      {expandedMode && (
        <div className="mt-1.5 border-t border-[#454a54]/35 pt-1.5">
          <div className="flex items-start gap-1.5">
            <UiInput
              type="text"
              inputMode="decimal"
              aria-label={expandedMode === "deposit" ? "Vault deposit amount in LINEA" : "Vault withdraw amount in LINEA"}
              tone={inlineAmountError ? "danger" : "default"}
              errorText={inlineAmountError ?? undefined}
              value={amountInput}
              placeholder="0.00"
              onChange={(e) => setAmountInput(e.target.value)}
              disabled={vaultProps.isBusy}
              wrapperClassName="min-w-0 flex-1"
              className="h-8 max-[899px]:h-11 rounded border-[#454a54]/60 bg-[#0e1014] px-2 py-1 text-xs font-bold text-[#f3ece1]"
            />
            <button
              type="button"
              disabled={vaultProps.isBusy}
              onClick={() => {
                const maxWei = expandedMode === "deposit" ? (walletBalanceWei ?? 0n) : vaultBal;
                setAmountInput(formatUnits(maxWei, 18));
              }}
              title={
                expandedMode === "withdraw"
                  ? "Withdraw full Vault balance (or use Warm MAX to keep 1 wei and save ~17k gas on next bet)"
                  : undefined
              }
              className={cn(
                "h-8 rounded border border-[#454a54]/60 bg-[#1f2227] px-2 text-xs font-bold text-amber-200 transition-colors duration-150 hover:bg-[#2a2e35] touch-manipulation select-none max-[899px]:min-h-11 max-[899px]:px-3",
                uiTokens.focusRing,
              )}
            >
              MAX
            </button>
            {expandedMode === "withdraw" && vaultBal > 1n && (
              <button
                type="button"
                disabled={vaultProps.isBusy}
                onClick={() => {
                  setAmountInput(formatUnits(vaultBal - 1n, 18));
                }}
                title="Leaves 1 wei in Vault so storage stays warm (-17,100 gas on your next bet)"
                className={cn(
                  "h-8 rounded border border-emerald-400/40 bg-emerald-500/12 px-2 text-xs font-bold text-emerald-200 transition-colors duration-150 hover:bg-emerald-500/22 touch-manipulation select-none max-[899px]:min-h-11 max-[899px]:px-2.5",
                  uiTokens.focusRing,
                )}
              >
                -1w
              </button>
            )}
            <button
              type="button"
              aria-busy={vaultProps.isBusy || undefined}
              disabled={
                vaultProps.isBusy ||
                parsedAmountWei <= 0n ||
                Boolean(inlineAmountError)
              }
              onClick={() => void handleConfirm()}
              className={cn(
                "h-8 rounded border border-amber-400/50 bg-amber-500/20 px-2.5 text-xs font-bold uppercase text-amber-100 transition-colors duration-150 hover:bg-amber-500/30 disabled:opacity-45 touch-manipulation select-none max-[899px]:min-h-11 max-[899px]:px-3",
                uiTokens.focusRing,
              )}
            >
              {vaultProps.isBusy
                ? vaultProps.activeAction === "deposit"
                  ? "Depositing..."
                  : vaultProps.activeAction === "withdraw"
                    ? "Withdrawing..."
                    : "Confirming..."
                : expandedMode === "deposit"
                  ? "Deposit"
                  : "Withdraw"}
            </button>
          </div>
          {expandedMode === "deposit" && (
            <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-[#9e9689]">
              <span>Approval cap:</span>
              <button
                type="button"
                onClick={() => {
                  const next: TokenApprovalMode = approvalMode === "unlimited" ? "exact" : "unlimited";
                  setApprovalMode(next);
                  writeTokenApprovalMode(next);
                }}
                className={cn(
                  "rounded border border-[#454a54]/60 bg-[#1a1d23] px-2 py-0.5 max-[899px]:min-h-11 max-[899px]:px-3 text-xs font-semibold text-[#efe5d5] transition-colors duration-150 hover:border-amber-300/50 touch-manipulation",
                  uiTokens.focusRing,
                )}
              >
                {approvalMode === "unlimited" ? "Unlimited (1-time gas)" : "Exact amount only"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

export const BatchOrderPanel = React.memo(function BatchOrderPanel({
  vaultProps,
  actualCurrentEpoch,
  walletBalanceWei,
  formattedBalance,
  walletAuthenticated = false,
  walletConnected,
  embeddedWalletSyncing = false,
  walletSetupCreating = false,
  onWalletSetup,
  liveStateReady,
  readOnlyReason = null,
  selectedTiles,
  onQuickPickTiles,
  lowEthForGas = false,
  isPending = false,
  isAutoMining = false,
  demoMode = false,
  alreadyBetInCurrentRound = false,
  dockedOnMobile = false,
  onSwitchToManual,
}: {
  vaultProps?: BatchAndVaultViewProps | null;
  actualCurrentEpoch?: bigint | null;
  walletBalanceWei?: bigint | null;
  formattedBalance: string | null;
  walletAuthenticated?: boolean;
  walletConnected: boolean;
  embeddedWalletSyncing?: boolean;
  walletSetupCreating?: boolean;
  onWalletSetup?: () => void;
  liveStateReady: boolean;
  readOnlyReason?: string | null;
  selectedTiles: number[];
  onQuickPickTiles: (tiles: number[]) => void;
  lowEthForGas?: boolean;
  isPending?: boolean;
  isAutoMining?: boolean;
  demoMode?: boolean;
  alreadyBetInCurrentRound?: boolean;
  dockedOnMobile?: boolean;
  onSwitchToManual?: () => void;
}) {
  const maxEpochs = Math.max(2, vaultProps?.maxStandingEpochs ?? 1000);
  const roundPresets = maxEpochs >= 1000 ? BATCH_ROUND_PRESETS_1000 : BATCH_ROUND_PRESETS_100;
  const [amountPerTileStr, setAmountPerTileStr] = React.useState("1");
  const [numEpochs, setNumEpochs] = React.useState(10);
  const [numEpochsInput, setNumEpochsInput] = React.useState("10");
  const [startNextRound, setStartNextRound] = React.useState(false);
  const [placeStage, setPlaceStage] = React.useState<"signing" | "confirming" | null>(null);
  const [lastOrderConfirmed, setLastOrderConfirmed] = React.useState(false);
  const [settleProgressNote, setSettleProgressNote] = React.useState<string | null>(null);
  const [showSmallerChunkFallback, setShowSmallerChunkFallback] = React.useState(false);
  const contractExplorerUrl = getExplorerAddressUrl(CONTRACT_ADDRESS);
  const isPlacingOrder = vaultProps?.activeAction === "place-order";
  const isSettlingOrder = vaultProps?.activeAction === "settle-order";
  const isCancellingOrder = vaultProps?.activeAction === "cancel-order";

  const commitNumEpochs = React.useCallback(
    (nextValue: number) => {
      const clamped = Math.max(2, Math.min(maxEpochs, Math.trunc(nextValue)));
      setNumEpochs(clamped);
      setNumEpochsInput(String(clamped));
      return clamped;
    },
    [maxEpochs],
  );

  React.useEffect(() => {
    if (!isPlacingOrder) {
      setPlaceStage(null);
      return;
    }
    setPlaceStage("signing");
    const timer = window.setTimeout(() => {
      setPlaceStage("confirming");
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [isPlacingOrder]);

  React.useEffect(() => {
    if (alreadyBetInCurrentRound) {
      setStartNextRound(true);
    }
  }, [alreadyBetInCurrentRound]);

  React.useEffect(() => {
    setNumEpochs((prev) => {
      const clamped = Math.max(2, Math.min(maxEpochs, prev));
      setNumEpochsInput(String(clamped));
      return clamped;
    });
  }, [maxEpochs]);

  const amountError = validateBetAmount(amountPerTileStr, MIN_BET_PER_TILE_LINEA);
  let perTileWei = 0n;
  if (!amountError) {
    try {
      perTileWei = parseUnits(normalizeDecimalInput(amountPerTileStr.trim()), 18);
    } catch {
      perTileWei = 0n;
    }
  }

  const tileCount = selectedTiles.length;
  const costPerRoundWei = perTileWei * BigInt(tileCount);
  const totalPrepaidWei = costPerRoundWei * BigInt(numEpochs);
  const vaultBalWei = vaultProps?.vaultBalanceWei ?? 0n;
  const vaultAppliedWei = totalPrepaidWei <= vaultBalWei ? totalPrepaidWei : vaultBalWei;
  const walletNeededWei = totalPrepaidWei > vaultBalWei ? totalPrepaidWei - vaultBalWei : 0n;
  const insufficientTotal =
    walletNeededWei > 0n &&
    (typeof walletBalanceWei !== "bigint" || walletNeededWei > walletBalanceWei);

  const activeOrder = vaultProps?.standingOrder ?? null;
  const currentEp = actualCurrentEpoch ?? 0n;
  const hasOngoingOrder =
    Boolean(activeOrder && activeOrder.tileMask > 0 && currentEp > 0n && activeOrder.endEpoch >= currentEp);

  const roundsPlayed = activeOrder && currentEp > 0n
    ? currentEp <= activeOrder.startEpoch
      ? 0
      : Number(
          (currentEp > activeOrder.endEpoch ? activeOrder.endEpoch - activeOrder.startEpoch + 1n : currentEp - activeOrder.startEpoch),
        )
    : 0;
  const totalOrderRounds = activeOrder
    ? Number(activeOrder.endEpoch - activeOrder.startEpoch + 1n)
    : 0;
  const remainingOrderRounds = Math.max(0, totalOrderRounds - roundsPlayed);
  const refundableOrderRounds = activeOrder && currentEp > 0n
    ? currentEp < activeOrder.startEpoch
      ? totalOrderRounds
      : vaultProps?.isSoloStandingPaused
        ? Math.max(0, Number(activeOrder.endEpoch - currentEp + 1n))
        : Math.max(0, Number(activeOrder.endEpoch - currentEp))
    : remainingOrderRounds;
  const orderCostPerRoundWei = activeOrder
    ? BigInt(countMaskBits(activeOrder.tileMask)) * activeOrder.amountPerTileWei
    : 0n;
  const lockedRemainingWei = orderCostPerRoundWei * BigInt(refundableOrderRounds);

  const unsettledWin =
    (vaultProps?.totalClaimable?.standingWin ?? 0n) +
    (vaultProps?.totalClaimable?.standingNearMiss ?? 0n);
  const unsettledCount = vaultProps?.totalClaimable?.unsettledStandingEpochs ?? 0;
  // T-43: Contract reverts with UnsettledStandingOrder() if >250 prior rounds remain unsettled.
  const needsSettleBeforeNewOrder = !hasOngoingOrder && unsettledCount > 250;

  const walletCta = deriveWalletCta({
    walletConnected,
    walletAuthenticated,
    embeddedWalletSyncing,
    walletSetupCreating,
  });

  const canPlace =
    Boolean(vaultProps) &&
    !demoMode &&
    walletCta === "ready" &&
    liveStateReady &&
    !readOnlyReason &&
    !lowEthForGas &&
    !isPending &&
    !isAutoMining &&
    !vaultProps?.isBusy &&
    !hasOngoingOrder &&
    !needsSettleBeforeNewOrder &&
    tileCount > 0 &&
    perTileWei > 0n &&
    numEpochs >= 2 &&
    numEpochs <= maxEpochs &&
    !insufficientTotal;

  const isAuthActionable =
    !demoMode && !readOnlyReason && !isPending && !vaultProps?.isBusy && (walletCta === "login" || walletCta === "create");
  const primaryButtonEnabled = canPlace || isAuthActionable;

  const batchDisabledReason = demoMode
    ? "Batch orders require a live wallet (switch to Manual Bet for Demo Mode)"
    : readOnlyReason
      ? readOnlyReason
      : isAutoMining
        ? "Stop Auto-Miner before placing an on-chain Batch order"
        : isPlacingOrder
          ? null
          : isPending || vaultProps?.isBusy
            ? "Wait for the current transaction to finish"
            : walletCta === "creating"
              ? "Creating your embedded LORE wallet..."
              : walletCta === "syncing"
                ? "Syncing embedded wallet session..."
                : walletCta !== "ready"
                  ? null
                  : !liveStateReady
                    ? "Waiting for live epoch sync..."
                    : lowEthForGas
                      ? "Low ETH for gas — top up ETH in Wallet Settings"
                      : hasOngoingOrder
                        ? "An active Batch order is already running"
                        : needsSettleBeforeNewOrder
                          ? `Previous Batch order has ${unsettledCount} unsettled rounds (>250). Click 'Settle to Vault' first.`
                          : tileCount === 0
                            ? "Select at least 1 tile on the 5×5 grid (or tap Shuffle)"
                            : amountError
                              ? amountError
                              : insufficientTotal
                                ? `Insufficient LINEA — need ${fmtWei(totalPrepaidWei)} LINEA across Vault + Wallet`
                                : !vaultProps
                                  ? "Batch contract controls are loading..."
                                  : null;

  const handleSettleClick = React.useCallback(
    async (explicitCap?: number) => {
      if (!vaultProps || vaultProps.isBusy) return;
      setShowSmallerChunkFallback(false);
      if (typeof explicitCap === "number") {
        setSettleProgressNote(`Settling up to ${explicitCap} rounds to Vault...`);
        const ok = await vaultProps.onSettleStandingOrder(Math.min(maxEpochs, explicitCap));
        setSettleProgressNote(ok ? `Settled up to ${explicitCap} rounds to Vault.` : null);
        return;
      }
      const res = await settleStandingOrderWithChunkBackoff(
        vaultProps.onSettleStandingOrder,
        maxEpochs,
        setSettleProgressNote,
      );
      if (!res.settled && res.shouldOfferSmallerChunk) {
        setShowSmallerChunkFallback(true);
      }
    },
    [maxEpochs, vaultProps],
  );

  const handlePrimaryBatchClick = React.useCallback(async () => {
    if (demoMode) return;
    if (walletCta === "login") {
      requestWalletLogin();
      return;
    }
    if (walletCta === "create") {
      onWalletSetup?.();
      return;
    }
    if (!canPlace || !vaultProps) return;
    setLastOrderConfirmed(false);
    const parsedDraft = Number.parseInt(numEpochsInput, 10);
    const committedEpochs = commitNumEpochs(Number.isFinite(parsedDraft) ? parsedDraft : numEpochs);
    const targetEp = startNextRound && currentEp > 0n ? currentEp + 1n : undefined;
    const ok = await vaultProps.onPlaceStandingOrder(selectedTiles, perTileWei, committedEpochs, targetEp);
    if (ok) {
      setLastOrderConfirmed(true);
    }
  }, [
    canPlace,
    commitNumEpochs,
    currentEp,
    demoMode,
    numEpochs,
    numEpochsInput,
    onWalletSetup,
    perTileWei,
    selectedTiles,
    startNextRound,
    vaultProps,
    walletCta,
  ]);

  const estimatedManualPerRoundGas = 108_000 + Math.max(1, tileCount) * 6_200;
  const estimatedBatchGas = 263_000 + Math.max(1, tileCount) * 5_200;
  const amortizedGasPerRound = numEpochs > 1 ? Math.round(estimatedBatchGas / numEpochs) : estimatedManualPerRoundGas;
  const estimatedGasSavingsPct =
    numEpochs > 1
      ? Math.max(50, Math.min(98, Math.round((1 - amortizedGasPerRound / estimatedManualPerRoundGas) * 100)))
      : 0;

  return (
    <div data-testid="batch-order-panel" className="flex flex-1 flex-col justify-between gap-2 text-[#f3ece1]">
      <VaultCompactBar
        vaultProps={vaultProps}
        walletBalanceWei={walletBalanceWei}
        walletConnected={walletConnected}
        disabled={!liveStateReady || isPending || isAutoMining || Boolean(readOnlyReason)}
      />

      {hasOngoingOrder && activeOrder ? (
        <div className="flex flex-col gap-2 rounded-xl border border-amber-400/35 bg-[#161920]/95 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="lore-display text-xs font-bold uppercase tracking-wider text-amber-200">
              Active Batch Order
            </span>
            <span className="lore-nums rounded bg-[#232730] px-2 py-0.5 text-xs font-bold text-[#f3ece1]">
              #{activeOrder.startEpoch.toString()} → #{activeOrder.endEpoch.toString()}
            </span>
          </div>

          {vaultProps?.isSoloStandingPaused && (
            <div
              data-testid="solo-standing-pause-badge"
              className="rounded-lg border border-amber-400/45 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-100"
            >
              Waiting for opponents — balance protected (0% loss, round paused until a 2nd player joins).
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5 text-xs">
            <div className="rounded-lg border border-[#454a54]/45 bg-[#111317] px-2.5 py-1.5">
              <div className="text-[#cbbda9]">Progress</div>
              <div className="lore-nums font-bold text-[#f3ece1]">
                {roundsPlayed} / {totalOrderRounds} rnd ({remainingOrderRounds} left)
              </div>
            </div>
            <div className="rounded-lg border border-[#454a54]/45 bg-[#111317] px-2.5 py-1.5">
              <div className="text-[#cbbda9]">Refundable</div>
              <div className="lore-nums font-bold text-[#f3ece1]">{fmtWei(lockedRemainingWei)} LINEA</div>
            </div>
          </div>

          {(unsettledWin > 0n || unsettledCount > 0) && (
            <div className="flex flex-col gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-emerald-200">
                  Winnings ({unsettledCount} rnd): <strong className="lore-nums">{fmtWei(unsettledWin)} LINEA</strong>
                </span>
                <button
                  type="button"
                  aria-busy={isSettlingOrder || undefined}
                  disabled={vaultProps?.isBusy}
                  onClick={() => void handleSettleClick()}
                  className={cn(
                    "rounded border border-emerald-400/50 bg-emerald-500/20 px-2 py-0.5 text-xs font-bold uppercase text-emerald-100 transition-colors duration-150 hover:bg-emerald-500/30 disabled:opacity-45 touch-manipulation select-none max-[899px]:min-h-11 max-[899px]:px-3",
                    uiTokens.focusRing,
                  )}
                >
                  {isSettlingOrder ? "Settling..." : "Settle to Vault"}
                </button>
              </div>
              <BatchSettleFeedback
                settleProgressNote={settleProgressNote}
                showSmallerChunkFallback={showSmallerChunkFallback && !vaultProps?.isBusy}
                onSettleChunk={handleSettleClick}
                progressClassName="text-emerald-100/90"
              />
            </div>
          )}

          <UiButton
            data-testid="batch-stop-withdraw"
            aria-busy={isCancellingOrder || undefined}
            variant="danger"
            size="sm"
            fullWidth
            disabled={vaultProps?.isBusy}
            onClick={() => void vaultProps?.onCancelStandingOrder(true)}
            className="lore-pressable relative min-h-11 min-[900px]:min-h-0 min-[900px]:h-10 overflow-hidden rounded-lg border-0 bg-transparent text-xs font-bold uppercase tracking-wider"
          >
            <RasterLayer src={UI_ASSETS.betPanel.btnStoneRed} fallbackSrc={UI_ASSETS.betPanel.btnStone} fit="fill" />
            <span className="lore-display lore-stone-text relative z-10 flex items-center justify-center gap-1.5">
              {isCancellingOrder && (
                <svg aria-hidden="true" className="h-3.5 w-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
              )}
              <span>{isCancellingOrder ? "Stopping & Refunding..." : "Stop & Withdraw Unused (100%)"}</span>
            </span>
          </UiButton>
          {contractExplorerUrl && (
            <div className="flex items-center justify-between text-[11px] text-[#b4a390]">
              <span>On-chain Batch standing order</span>
              <a
                href={contractExplorerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-amber-200 underline underline-offset-2 hover:text-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              >
                Contract on Lineascan ↗
              </a>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-1 flex-col justify-between gap-2">
          <div>
            {(unsettledCount > 0 || unsettledWin > 0n) && (
              <div
                data-testid="batch-unsettled-banner"
                className={cn(
                  "mb-2 flex flex-col gap-1.5 rounded-lg border px-2.5 py-2 text-xs",
                  needsSettleBeforeNewOrder
                    ? "border-amber-400/55 bg-amber-500/15"
                    : "border-emerald-400/35 bg-emerald-500/10",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={cn("font-semibold", needsSettleBeforeNewOrder ? "text-amber-100" : "text-emerald-200")}>
                    {needsSettleBeforeNewOrder
                      ? `Settle required (${unsettledCount} unsettled rounds > 250)`
                      : `Previous Batch (${unsettledCount} rnd): `}
                    {!needsSettleBeforeNewOrder && (
                      <strong className="lore-nums">{fmtWei(unsettledWin)} LINEA</strong>
                    )}
                  </span>
                  <button
                    type="button"
                    data-testid="batch-settle-before-new"
                    aria-busy={isSettlingOrder || undefined}
                    disabled={vaultProps?.isBusy}
                    onClick={() => void handleSettleClick()}
                    className={cn(
                      "shrink-0 rounded border px-2 py-0.5 text-xs font-bold uppercase transition-colors duration-150 disabled:opacity-45 touch-manipulation select-none max-[899px]:min-h-11 max-[899px]:px-3",
                      uiTokens.focusRing,
                      needsSettleBeforeNewOrder
                        ? "border-amber-300/60 bg-amber-500/25 text-amber-50 hover:bg-amber-500/35"
                        : "border-emerald-400/50 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/30",
                    )}
                  >
                    {isSettlingOrder ? "Settling..." : "Settle to Vault"}
                  </button>
                </div>
                <BatchSettleFeedback
                  settleProgressNote={settleProgressNote}
                  showSmallerChunkFallback={showSmallerChunkFallback && !vaultProps?.isBusy}
                  onSettleChunk={handleSettleClick}
                  progressClassName="text-amber-100/90"
                />
              </div>
            )}
            <div className="mb-1 flex items-center justify-between gap-2 px-0.5 text-xs font-semibold text-[#cbbda9]">
              <span className="flex items-center gap-1.5">
                <span>Tiles ({tileCount}/{GRID_SIZE})</span>
                <button
                  type="button"
                  aria-label="Pick random tiles"
                  title="Pick random tiles"
                  onClick={() => onQuickPickTiles(pickRandomTileIds(Math.max(1, tileCount)))}
                  className={cn(
                    "lore-pressable inline-flex h-6 max-[899px]:min-h-11 max-[899px]:px-3 items-center gap-1 rounded-md border border-amber-300/45 bg-linear-to-b from-[#3d2c17] to-[#261b0e] px-2 text-xs font-bold text-amber-100 shadow-[inset_0_1px_0_rgba(254,240,138,0.22),0_2px_4px_rgba(0,0,0,0.48)] transition-[border-color,filter] duration-150 hover:border-amber-300/70 hover:brightness-112 touch-manipulation select-none",
                    uiTokens.focusRing,
                  )}
                >
                  Shuffle
                </button>
              </span>
              <span className="lore-nums text-xs font-bold text-amber-200">
                {tileCount} / {GRID_SIZE}
              </span>
            </div>

            <div className="relative mb-1 flex h-4.5 max-[899px]:h-11 w-full items-center">
              <div className="pointer-events-none absolute inset-x-0 h-2 overflow-hidden rounded-full border border-[#454a54]/50 bg-[#101215] shadow-inner">
                <div
                  className="h-full rounded-full shadow-[0_0_10px_rgba(251,191,36,0.55)]"
                  style={{
                    width: `calc(8.5px + (100% - 17px) * ${Math.min(1, Math.max(0, (Math.max(1, tileCount) - 1) / Math.max(1, GRID_SIZE - 1)))})`,
                    background: "linear-gradient(90deg, #f59e0b 0%, #fbbf24 55%, #fef08a 100%)",
                  }}
                />
              </div>
              <input
                type="range"
                aria-label="Batch tiles count slider"
                min={1}
                max={GRID_SIZE}
                step={1}
                value={Math.max(1, tileCount)}
                onChange={(e) => {
                  const cnt = Number.parseInt(e.target.value, 10);
                  if (Number.isFinite(cnt)) onQuickPickTiles(pickRandomTileIds(cnt));
                }}
                className="lore-slider relative z-10 w-full"
              />
            </div>

            <div className="mb-1.5 grid grid-cols-6 max-[420px]:grid-cols-3 gap-1">
              {BATCH_TILE_PRESETS.map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => onQuickPickTiles(pickRandomTileIds(cnt))}
                  className={cn(
                    "lore-pressable lore-nums rounded-md border py-0.5 max-[899px]:min-h-11 text-xs font-bold transition-[border-color,color,filter] duration-150 touch-manipulation select-none",
                    uiTokens.focusRing,
                    tileCount === cnt
                      ? "border-amber-300/70 bg-linear-to-b from-[#443118] to-[#2b1e0e] text-[#fff8ec] shadow-[inset_0_1px_0_rgba(255,243,209,0.28),0_2px_4px_rgba(0,0,0,0.55)]"
                      : "border-[#635a50]/55 bg-linear-to-b from-[#2b2d34] to-[#1a1c21] text-[#d5c8b5] shadow-[inset_0_1px_0_rgba(255,240,210,0.12),0_2px_4px_rgba(0,0,0,0.5)] hover:border-amber-300/55 hover:text-white hover:brightness-110",
                  )}
                >
                  {cnt}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 items-start gap-2">
              <div className="min-w-0">
                <label htmlFor="batch-bet-per-tile" className="mb-0.5 block whitespace-nowrap px-0.5 text-xs font-semibold text-[#cbbda9]">
                  Per Tile (LINEA)
                </label>
                <UiInput
                  id="batch-bet-per-tile"
                  type="text"
                  inputMode="decimal"
                  tone={amountError ? "danger" : "default"}
                  value={amountPerTileStr}
                  onChange={(e) => setAmountPerTileStr(e.target.value)}
                  errorText={amountError ?? undefined}
                  className="console-input lore-nums h-8.5 max-[899px]:h-11 w-full rounded-lg border-[#454a54]/50 px-2.5 text-sm font-bold text-[#f3ece1]"
                />
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="batch-num-epochs"
                  title={maxEpochs > 2 ? `Contract enforces a maximum of ${maxEpochs} rounds per Batch order` : undefined}
                  className="mb-0.5 block whitespace-nowrap px-0.5 text-xs font-semibold text-[#cbbda9]"
                >
                  Rounds (2–{maxEpochs})
                </label>
                <UiInput
                  id="batch-num-epochs"
                  type="text"
                  inputMode="numeric"
                  value={numEpochsInput}
                  onChange={(e) => {
                    // T-43: Allow typing multi-digit values (`10`, `100`, `1000`) freely; clamp >=2 on blur.
                    const digits = e.target.value.replace(/\D/g, "").slice(0, 4);
                    setNumEpochsInput(digits);
                    const v = Number.parseInt(digits, 10);
                    if (Number.isFinite(v) && v >= 2) {
                      const clamped = Math.min(maxEpochs, v);
                      setNumEpochs(clamped);
                      if (v > maxEpochs) setNumEpochsInput(String(clamped));
                    }
                  }}
                  onBlur={() => {
                    const v = Number.parseInt(numEpochsInput, 10);
                    commitNumEpochs(Number.isFinite(v) ? v : 2);
                  }}
                  className="console-input lore-nums h-8.5 max-[899px]:h-11 w-full rounded-lg border-[#454a54]/50 px-2.5 text-sm font-bold text-[#f3ece1]"
                />
              </div>
            </div>

            <div className="relative mt-1.5 flex h-4.5 max-[899px]:h-11 w-full items-center">
              <div className="pointer-events-none absolute inset-x-0 h-2 overflow-hidden rounded-full border border-[#454a54]/50 bg-[#101215] shadow-inner">
                <div
                  className="h-full rounded-full shadow-[0_0_10px_rgba(251,191,36,0.5)]"
                  style={{
                    width: `calc(8.5px + (100% - 17px) * ${Math.min(1, Math.max(0, (numEpochs - 2) / Math.max(1, maxEpochs - 2)))})`,
                    background: "linear-gradient(90deg, #f59e0b 0%, #fbbf24 60%, #fde68a 100%)",
                  }}
                />
              </div>
              <input
                type="range"
                aria-label="Batch rounds slider"
                min={2}
                max={maxEpochs}
                step={1}
                value={numEpochs}
                onChange={(e) => {
                  const v = Number.parseInt(e.target.value, 10);
                  if (Number.isFinite(v)) commitNumEpochs(v);
                }}
                className="lore-slider relative z-10 w-full"
              />
            </div>

            <div className="mt-1 flex items-center justify-between gap-1">
              {roundPresets.map((rnd) => (
                <button
                  key={rnd}
                  type="button"
                  onClick={() => commitNumEpochs(rnd)}
                  className={cn(
                    "lore-pressable lore-nums flex-1 rounded-md border py-1 max-[899px]:min-h-11 text-xs font-bold transition-[border-color,color,filter] duration-150 touch-manipulation select-none",
                    uiTokens.focusRing,
                    numEpochs === rnd
                      ? "border-amber-300/70 bg-linear-to-b from-[#443118] to-[#2b1e0e] text-[#fff8ec] shadow-[inset_0_1px_0_rgba(255,243,209,0.28),0_2px_4px_rgba(0,0,0,0.55)]"
                      : "border-[#635a50]/55 bg-linear-to-b from-[#2b2d34] to-[#1a1c21] text-[#d5c8b5] shadow-[inset_0_1px_0_rgba(255,240,210,0.12),0_2px_4px_rgba(0,0,0,0.5)] hover:border-amber-300/55 hover:text-white hover:brightness-110",
                  )}
                >
                  {rnd}x
                </button>
              ))}
            </div>

            <div className="mt-1.5 flex items-center justify-between gap-1.5 px-0.5">
              <label
                className={cn(
                  "flex items-center gap-1.5 text-xs text-[#cbbda9] max-[899px]:min-h-11 touch-manipulation",
                  demoMode ? "cursor-not-allowed opacity-70" : "cursor-pointer",
                )}
              >
                <input
                  type="checkbox"
                  checked={!demoMode && startNextRound}
                  disabled={demoMode}
                  onChange={(e) => setStartNextRound(e.target.checked)}
                  className="accent-amber-400"
                />
                {demoMode
                  ? "Start from next round (live wallet only)"
                  : `Start from next round (#${currentEp > 0n ? (currentEp + 1n).toString() : "—"})`}
              </label>
              <span
                className="group relative inline-flex shrink-0"
              >
                <button
                  type="button"
                  aria-label="Explain Start from next round"
                  aria-describedby="batch-start-next-round-tip"
                  className={cn(
                    "inline-flex h-5 w-5 max-[899px]:h-11 max-[899px]:w-11 items-center justify-center rounded-full border border-[#565c68]/70 bg-[#1c1f26] text-xs font-bold text-[#cbbda9] transition-colors duration-150 hover:border-amber-300/70 hover:text-amber-200 touch-manipulation select-none",
                    uiTokens.focusRing,
                  )}
                >
                  ?
                </button>
                <span
                  id="batch-start-next-round-tip"
                  role="tooltip"
                  className="pointer-events-none invisible absolute right-0 bottom-6 z-50 w-56 rounded-lg border border-amber-300/45 bg-[#12141a]/98 p-2 text-xs font-medium leading-snug text-[#efe5d5] opacity-0 shadow-xl transition-opacity duration-150 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100"
                >
                  Unchecked: joins the current open round immediately. Checked: starts next round (use if you already bet this round or the round is about to end).
                </span>
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <div className="rounded-lg border border-[#454a54]/50 bg-[#14171c]/95 px-2.5 py-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-[#cbbda9]">Prepaid Total ({numEpochs} × {fmtWei(costPerRoundWei)})</span>
                <span className="lore-nums shrink-0 whitespace-nowrap font-bold text-[#f3ece1]">{fmtWei(totalPrepaidWei)} LINEA</span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
                <span className="text-[#9e9689]">
                  Vault: {fmtWei(vaultAppliedWei)} · Wallet: {fmtWei(walletNeededWei)}{" "}
                  <span className="whitespace-nowrap">(Bal: {formattedBalance ?? "—"})</span>
                </span>
                <span className="whitespace-nowrap font-semibold text-emerald-300">
                  ~{estimatedGasSavingsPct}% gas saved (~{(amortizedGasPerRound / 1000).toFixed(1)}k/rnd)
                </span>
              </div>
              <p className="mt-1 border-t border-white/[0.06] pt-1 text-xs leading-snug text-[#9e9689]">
                Solo Guard: lone batch rounds pause automatically until a 2nd player joins — cancel anytime for a 100% refund of unplayed rounds.
              </p>
            </div>

            {unsettledCount > 0 && (
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  aria-busy={isSettlingOrder || undefined}
                  disabled={vaultProps?.isBusy}
                  onClick={() => void handleSettleClick()}
                  className={cn(
                    "rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 max-[899px]:min-h-11 text-xs font-bold text-emerald-200 transition-colors duration-150 hover:bg-emerald-500/25 touch-manipulation select-none",
                    uiTokens.focusRing,
                  )}
                >
                  {isSettlingOrder
                    ? "Settling to Vault..."
                    : unsettledCount > 250
                      ? `Settle next 250 of ${unsettledCount} finished rounds (${fmtWei(unsettledWin)} LINEA) → Vault`
                      : `Settle ${unsettledCount} finished rounds (${fmtWei(unsettledWin)} LINEA) → Vault`}
                </button>
                <BatchSettleFeedback
                  settleProgressNote={settleProgressNote}
                  showSmallerChunkFallback={showSmallerChunkFallback && !vaultProps?.isBusy}
                  onSettleChunk={handleSettleClick}
                  progressClassName="px-1 text-emerald-200"
                  fallbackClassName="px-1"
                />
              </div>
            )}

            <UiButton
              data-testid="batch-place-order"
              aria-busy={isPlacingOrder || undefined}
              aria-describedby={!primaryButtonEnabled && batchDisabledReason ? "batch-order-disabled-reason" : undefined}
              variant="primary"
              size="sm"
              fullWidth
              disabled={!primaryButtonEnabled}
              onClick={() => void handlePrimaryBatchClick()}
              className={cn(
                "lore-pressable relative min-h-11 min-[900px]:min-h-0 min-[900px]:h-10 overflow-hidden rounded-lg border-0 bg-transparent text-xs font-bold uppercase tracking-wider",
                dockedOnMobile && "max-[899px]:hidden",
              )}
            >
              <RasterLayer
                src={primaryButtonEnabled ? UI_ASSETS.betPanel.btnStonePrimary : UI_ASSETS.betPanel.btnStone}
                fallbackSrc={UI_ASSETS.betPanel.btnStone}
                fit="fill"
              />
              <span className="lore-display lore-stone-text relative z-10 flex items-center justify-center gap-2">
                {isPlacingOrder && (
                  <svg aria-hidden="true" className="h-3.5 w-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                )}
                <span>
                  {isPlacingOrder
                    ? placeStage === "confirming"
                      ? "Confirming Batch..."
                      : "Signing Batch..."
                    : demoMode
                      ? "Unavailable in Demo"
                      : readOnlyReason
                        ? "Betting Paused"
                        : walletCta === "login"
                          ? "Login to Bet"
                          : walletCta === "create"
                            ? "Create Wallet"
                            : walletCta === "creating"
                              ? "Creating Wallet..."
                              : walletCta === "syncing"
                                ? "Syncing..."
                                : !liveStateReady
                                  ? "Syncing..."
                                  : lowEthForGas
                                    ? "Low ETH for Gas"
                                    : insufficientTotal
                                      ? "Insufficient LINEA"
                                      : tileCount === 0
                                        ? "Select Tiles on Grid"
                                        : `Prepay ${numEpochs} Rounds`}
                </span>
              </span>
            </UiButton>

            {(isPlacingOrder || lastOrderConfirmed) && (
              <div
                role="status"
                aria-live="polite"
                className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-1 text-xs font-semibold text-cyan-100"
              >
                <span className="truncate">
                  {isPlacingOrder
                    ? placeStage === "confirming"
                      ? "Confirming Batch order on Linea..."
                      : "Confirm signature in your wallet..."
                    : "Batch order submitted on Linea"}
                </span>
                {contractExplorerUrl && (
                  <a
                    href={contractExplorerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center font-bold text-amber-200 underline underline-offset-2 hover:text-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 max-[899px]:min-h-11 max-[899px]:px-1.5 touch-manipulation"
                  >
                    Lineascan ↗
                  </a>
                )}
              </div>
            )}

            {demoMode && onSwitchToManual && (
              <button
                type="button"
                data-testid="batch-demo-switch-manual"
                onClick={onSwitchToManual}
                className={cn(
                  "lore-display lore-pressable mt-1 flex w-full min-h-11 min-[900px]:min-h-7.5 items-center justify-center gap-1.5 rounded-lg border border-amber-300/45 bg-linear-to-b from-[#332413] to-[#21170c] px-3 py-1 text-[11px] font-bold uppercase tracking-[0.05em] text-amber-100 shadow-[inset_0_1px_0_rgba(254,240,138,0.24)] transition-[border-color,filter] hover:border-amber-300/75 hover:brightness-112",
                  uiTokens.focusRing,
                )}
              >
                <span>Practice in Manual Bet</span>
                <span aria-hidden="true">&rarr;</span>
              </button>
            )}

            {!primaryButtonEnabled && batchDisabledReason && !demoMode && (
              <p
                id="batch-order-disabled-reason"
                className="mt-1 text-center text-xs font-medium leading-snug text-[#cbbda9]"
              >
                {batchDisabledReason}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
});

function BatchSettleFeedback({
  settleProgressNote,
  showSmallerChunkFallback,
  onSettleChunk,
  progressClassName,
  fallbackClassName,
}: {
  settleProgressNote: string | null;
  showSmallerChunkFallback: boolean;
  onSettleChunk: (cap: number) => Promise<void>;
  progressClassName?: string;
  fallbackClassName?: string;
}) {
  if (!settleProgressNote && !showSmallerChunkFallback) return null;
  return (
    <>
      {settleProgressNote && (
        <p role="status" aria-live="polite" className={cn("text-[11px] font-medium", progressClassName)}>
          {settleProgressNote}
        </p>
      )}
      {showSmallerChunkFallback && (
        <div className={cn("flex flex-wrap items-center gap-1.5 pt-0.5", fallbackClassName)}>
          <span className="text-[11px] text-amber-200">Fee cap hit? Try smaller chunk:</span>
          {[100, 50].map((cap) => (
            <button
              key={cap}
              type="button"
              onClick={() => void onSettleChunk(cap)}
              className={cn(
                "rounded border border-amber-300/45 bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-100 hover:bg-amber-500/25 max-[899px]:min-h-11 max-[899px]:px-2.5",
                uiTokens.focusRing,
              )}
            >
              Settle {cap}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

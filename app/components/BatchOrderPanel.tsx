"use client";

import React from "react";
import { formatUnits, parseUnits } from "viem";
import { GRID_SIZE, MIN_BET_PER_TILE_LINEA } from "../lib/constants";
import type { StandingOrderSnapshot, TotalClaimableSnapshot, VaultActionKind } from "../hooks/useVaultAndStandingOrder";
import { normalizeDecimalInput, validateBetAmount } from "../lib/utils";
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
              {vaultProps.isBusy ? "..." : expandedMode === "deposit" ? "Deposit" : "Withdraw"}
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
  walletConnected,
  liveStateReady,
  readOnlyReason = null,
  selectedTiles,
  onQuickPickTiles,
  lowEthForGas = false,
  isPending = false,
  isAutoMining = false,
  demoMode = false,
  alreadyBetInCurrentRound = false,
}: {
  vaultProps?: BatchAndVaultViewProps | null;
  actualCurrentEpoch?: bigint | null;
  walletBalanceWei?: bigint | null;
  formattedBalance: string | null;
  walletConnected: boolean;
  liveStateReady: boolean;
  readOnlyReason?: string | null;
  selectedTiles: number[];
  onQuickPickTiles: (tiles: number[]) => void;
  lowEthForGas?: boolean;
  isPending?: boolean;
  isAutoMining?: boolean;
  demoMode?: boolean;
  alreadyBetInCurrentRound?: boolean;
}) {
  const maxEpochs = Math.max(2, vaultProps?.maxStandingEpochs ?? 1000);
  const roundPresets = maxEpochs >= 1000 ? BATCH_ROUND_PRESETS_1000 : BATCH_ROUND_PRESETS_100;
  const [amountPerTileStr, setAmountPerTileStr] = React.useState("1");
  const [numEpochs, setNumEpochs] = React.useState(10);
  const [startNextRound, setStartNextRound] = React.useState(false);

  React.useEffect(() => {
    if (alreadyBetInCurrentRound) {
      setStartNextRound(true);
    }
  }, [alreadyBetInCurrentRound]);

  React.useEffect(() => {
    setNumEpochs((prev) => Math.max(2, Math.min(maxEpochs, prev)));
  }, [maxEpochs]);

  const amountError = validateBetAmount(amountPerTileStr, MIN_BET_PER_TILE_LINEA);
  const perTileWei = React.useMemo(() => {
    if (amountError) return 0n;
    try {
      return parseUnits(normalizeDecimalInput(amountPerTileStr.trim()), 18);
    } catch {
      return 0n;
    }
  }, [amountError, amountPerTileStr]);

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

  const canPlace =
    Boolean(vaultProps) &&
    !demoMode &&
    walletConnected &&
    liveStateReady &&
    !readOnlyReason &&
    !lowEthForGas &&
    !isPending &&
    !isAutoMining &&
    !vaultProps?.isBusy &&
    !hasOngoingOrder &&
    tileCount > 0 &&
    perTileWei > 0n &&
    numEpochs >= 2 &&
    numEpochs <= maxEpochs &&
    !insufficientTotal;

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
            <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs">
              <span className="font-semibold text-emerald-200">
                Winnings ({unsettledCount} rnd): <strong className="lore-nums">{fmtWei(unsettledWin)} LINEA</strong>
              </span>
              <button
                type="button"
                disabled={vaultProps?.isBusy}
                onClick={() => void vaultProps?.onSettleStandingOrder(Math.min(maxEpochs, 250))}
                className={cn(
                  "rounded border border-emerald-400/50 bg-emerald-500/20 px-2 py-0.5 text-xs font-bold uppercase text-emerald-100 transition-colors duration-150 hover:bg-emerald-500/30 disabled:opacity-45 touch-manipulation select-none max-[899px]:min-h-11 max-[899px]:px-3",
                  uiTokens.focusRing,
                )}
              >
                Settle to Vault
              </button>
            </div>
          )}

          <UiButton
            data-testid="batch-stop-withdraw"
            variant="danger"
            size="sm"
            fullWidth
            disabled={vaultProps?.isBusy}
            onClick={() => void vaultProps?.onCancelStandingOrder(true)}
            className="lore-pressable relative h-10 overflow-hidden rounded-lg border-0 bg-transparent text-xs font-bold uppercase tracking-wider"
          >
            <RasterLayer src={UI_ASSETS.betPanel.btnStoneRed} fallbackSrc={UI_ASSETS.betPanel.btnStone} fit="fill" />
            <span className="lore-display lore-stone-text relative z-10">
              {vaultProps?.activeAction === "cancel-order" ? "Stopping..." : "Stop & Withdraw Unused (100%)"}
            </span>
          </UiButton>
        </div>
      ) : (
        <div className="flex flex-1 flex-col justify-between gap-2">
          <div>
            <div className="mb-1 flex items-center justify-between gap-2 px-0.5 text-xs font-semibold text-[#cbbda9]">
              <span className="flex items-center gap-1.5">
                <span>Tiles ({tileCount}/{GRID_SIZE})</span>
                <button
                  type="button"
                  aria-label="Pick random tiles"
                  title="Pick random tiles"
                  onClick={() => onQuickPickTiles(pickRandomTileIds(Math.max(1, tileCount)))}
                  className={cn(
                    "inline-flex h-6 max-[899px]:min-h-11 max-[899px]:px-3 items-center gap-1 rounded border border-amber-300/40 bg-amber-500/12 px-2 text-xs font-bold text-amber-200 transition-colors duration-150 hover:bg-amber-500/22 touch-manipulation select-none",
                    uiTokens.focusRing,
                  )}
                >
                  Shuffle
                </button>
              </span>
              <span className="lore-nums text-xs font-bold text-amber-200">
                {Math.max(1, tileCount)} / {GRID_SIZE}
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
                    "lore-nums rounded border py-0.5 max-[899px]:min-h-11 text-xs font-bold transition-colors duration-150 touch-manipulation select-none",
                    uiTokens.focusRing,
                    tileCount === cnt
                      ? "border-amber-300/70 bg-amber-500/20 text-amber-100"
                      : "border-[#454a54]/50 bg-[#1f2227] text-[#f3ece1] hover:border-amber-300/60",
                  )}
                >
                  {cnt}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="batch-bet-per-tile" className="mb-0.5 block px-0.5 text-xs font-semibold text-[#cbbda9]">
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

              <div>
                <label htmlFor="batch-num-epochs" className="mb-0.5 flex items-center justify-between px-0.5 text-xs font-semibold text-[#cbbda9]">
                  <span>Rounds (2–{maxEpochs})</span>
                  {maxEpochs > 2 && (
                    <span
                      className="text-xs font-medium text-[#9e9689]"
                      title={`Contract enforces a maximum of ${maxEpochs} rounds per Batch order`}
                    >
                      cap {maxEpochs}
                    </span>
                  )}
                </label>
                <UiInput
                  id="batch-num-epochs"
                  type="number"
                  min={2}
                  max={maxEpochs}
                  value={numEpochs}
                  onChange={(e) => {
                    const v = Number.parseInt(e.target.value, 10);
                    if (Number.isFinite(v)) setNumEpochs(Math.max(2, Math.min(maxEpochs, v)));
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
                  if (Number.isFinite(v)) setNumEpochs(Math.max(2, Math.min(maxEpochs, v)));
                }}
                className="lore-slider relative z-10 w-full"
              />
            </div>

            <div className="mt-1 flex items-center justify-between gap-1">
              {roundPresets.map((rnd) => (
                <button
                  key={rnd}
                  type="button"
                  onClick={() => setNumEpochs(rnd)}
                  className={cn(
                    "lore-nums flex-1 rounded-md border py-1 max-[899px]:min-h-11 text-xs font-bold transition-colors duration-150 touch-manipulation select-none",
                    uiTokens.focusRing,
                    numEpochs === rnd
                      ? "border-amber-300/70 bg-amber-500/20 text-amber-100"
                      : "border-[#454a54]/50 bg-[#1c1f24] text-[#cbbda9] hover:text-[#f3ece1]",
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
              <button
                type="button"
                disabled={vaultProps?.isBusy}
                onClick={() => void vaultProps?.onSettleStandingOrder(Math.min(maxEpochs, 250))}
                className={cn(
                  "rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 max-[899px]:min-h-11 text-xs font-bold text-emerald-200 transition-colors duration-150 hover:bg-emerald-500/25 touch-manipulation select-none",
                  uiTokens.focusRing,
                )}
              >
                {unsettledCount > 250
                  ? `Settle next 250 of ${unsettledCount} finished rounds (${fmtWei(unsettledWin)} LINEA) → Vault`
                  : `Settle ${unsettledCount} finished rounds (${fmtWei(unsettledWin)} LINEA) → Vault`}
              </button>
            )}

            <UiButton
              data-testid="batch-place-order"
              variant="primary"
              size="sm"
              fullWidth
              disabled={!canPlace}
              onClick={() => {
                const targetEp = startNextRound && currentEp > 0n ? currentEp + 1n : undefined;
                void vaultProps?.onPlaceStandingOrder(selectedTiles, perTileWei, numEpochs, targetEp);
              }}
              className="lore-pressable relative min-h-11 min-[900px]:min-h-0 min-[900px]:h-10 overflow-hidden rounded-lg border-0 bg-transparent text-xs font-bold uppercase tracking-wider"
            >
              <RasterLayer
                src={canPlace ? UI_ASSETS.betPanel.btnStonePrimary : UI_ASSETS.betPanel.btnStone}
                fallbackSrc={UI_ASSETS.betPanel.btnStone}
                fit="fill"
              />
              <span className="lore-display lore-stone-text relative z-10">
                {vaultProps?.activeAction === "place-order"
                  ? "Signing Batch..."
                  : demoMode
                    ? "Unavailable in Demo"
                    : insufficientTotal
                      ? "Insufficient LINEA"
                      : tileCount === 0
                        ? "Select Tiles on Grid"
                        : `Prepay ${numEpochs} Rounds`}
              </span>
            </UiButton>
          </div>
        </div>
      )}
    </div>
  );
});

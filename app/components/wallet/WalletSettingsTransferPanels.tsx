"use client";

import React, { useState } from "react";
import { getAddress, isAddress, parseUnits } from "viem";
import { getExplorerTxUrl } from "../../lib/explorerLinks";
import { shortenAddress } from "../../lib/utils";
import { computeMaxWithdrawableEth, formatUnitsFloor } from "../../lib/balanceFormatting";
import type { WalletTransfersSummary } from "../../hooks/useWalletTransfers";
import type { WalletTransferFeedback } from "../../hooks/useWalletActions";
import { UiButton } from "../ui/UiButton";
import { UiInput } from "../ui/UiInput";
import { UiPanel } from "../ui/UiPanel";
import { uiTokens } from "../ui/tokens";
import { WalletTransferRow } from "./WalletTransferRow";

const DEFAULT_ETH_RESERVE_WEI = parseUnits("0.0005", 18);

function parsePositiveTransferBalance(formatted: string | null): string | null {
  if (!formatted) return null;
  const cleaned = formatted.replace(/,/g, "").trim();
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned) > 0 ? cleaned : null;
}

function parseFormattedWei(formatted: string | null): bigint | null {
  const cleaned = parsePositiveTransferBalance(formatted);
  if (!cleaned) return null;
  try {
    return parseUnits(cleaned, 18);
  } catch {
    return null;
  }
}

export function TransferFeedbackBanner({ feedback }: { feedback: WalletTransferFeedback | null | undefined }) {
  if (!feedback) return null;
  const isAlert = feedback.tone === "danger" || feedback.tone === "warning";
  const txUrl = feedback.txHash ? getExplorerTxUrl(feedback.txHash) : null;
  const toneClass =
    feedback.tone === "danger"
      ? "border-red-400/35 bg-red-500/10 text-red-100"
      : feedback.tone === "warning"
        ? "border-amber-300/35 bg-amber-400/10 text-amber-100"
        : feedback.tone === "success"
          ? "border-emerald-400/35 bg-emerald-500/10 text-emerald-100"
          : "border-sky-300/30 bg-sky-400/10 text-sky-100";
  return (
    <div
      role={isAlert ? "alert" : "status"}
      aria-live={feedback.tone === "danger" ? "assertive" : "polite"}
      className={`mt-2 rounded-lg border px-3 py-2 text-xs leading-relaxed ${toneClass}`}
    >
      {feedback.message}
      {txUrl && (
        <>
          {" "}
          <a
            href={txUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold underline underline-offset-2 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
          >
            View on Lineascan ↗
          </a>
        </>
      )}
    </div>
  );
}

interface WalletSettingsTransferPanelsProps {
  embeddedWalletAddress: string | null;
  externalWalletAddress: string | null;
  formattedLineaBalance: string | null;
  formattedEthBalance: string | null;
  withdrawAmount: string;
  withdrawEthAmount: string;
  isWithdrawing: boolean;
  isWithdrawingEth: boolean;
  walletTransfers: WalletTransfersSummary | null;
  walletTransfersLoading: boolean;
  onWithdrawAmountChange: (value: string) => void;
  onWithdrawEthAmountChange: (value: string) => void;
  onWithdrawToExternal: (recipient?: string) => void;
  onWithdrawEthToExternal: (recipient?: string) => void;
  onLoadWalletTransfers: () => void;
  withdrawFeedback?: WalletTransferFeedback | null;
  lineaBalanceWei?: bigint | null;
  ethBalanceWei?: bigint | null;
  minEthWithdrawReserveWei?: bigint;
  minEthForGas?: number;
}

export const WalletSettingsTransferPanels = React.memo(function WalletSettingsTransferPanels({
  embeddedWalletAddress,
  externalWalletAddress,
  formattedLineaBalance,
  formattedEthBalance,
  withdrawAmount,
  withdrawEthAmount,
  isWithdrawing,
  isWithdrawingEth,
  walletTransfers,
  walletTransfersLoading,
  onWithdrawAmountChange,
  onWithdrawEthAmountChange,
  onWithdrawToExternal,
  onWithdrawEthToExternal,
  onLoadWalletTransfers,
  withdrawFeedback = null,
  lineaBalanceWei,
  ethBalanceWei,
  minEthWithdrawReserveWei,
  minEthForGas,
}: WalletSettingsTransferPanelsProps) {
  const [customRecipient, setCustomRecipient] = useState("");
  const [useCustomRecipient, setUseCustomRecipient] = useState(false);
  const [pendingWithdrawConfirm, setPendingWithdrawConfirm] = useState<{
    asset: "ETH" | "LINEA";
    amount: string;
    recipient: string;
    recipientArg?: string;
  } | null>(null);

  const showCustomRecipientInput = !externalWalletAddress || useCustomRecipient;
  const trimmedCustomRecipient = customRecipient.trim();
  const normalizedCustomRecipient = isAddress(trimmedCustomRecipient) ? getAddress(trimmedCustomRecipient) : null;
  const isCustomSelfSend = Boolean(
    normalizedCustomRecipient &&
    embeddedWalletAddress &&
    normalizedCustomRecipient.toLowerCase() === embeddedWalletAddress.toLowerCase(),
  );
  const effectiveRecipient = showCustomRecipientInput
    ? (isCustomSelfSend ? null : normalizedCustomRecipient)
    : externalWalletAddress;
  const recipientArg = showCustomRecipientInput ? (effectiveRecipient ?? undefined) : undefined;
  const customRecipientError = showCustomRecipientInput && trimmedCustomRecipient.length > 0
    ? !normalizedCustomRecipient
      ? "Enter a valid 0x Linea address."
      : isCustomSelfSend
        ? "Recipient must differ from your Privy wallet."
        : null
    : null;

  const transferHistoryLoadLabel = walletTransfersLoading ? "Loading LINEA transfer history" : "Load LINEA transfer history";
  const transferHistoryStatus = walletTransfers?.dataStatus;
  const transferHistoryIsPartial = walletTransfers?.scanCoverage === "partial";
  const transferHistoryProvenanceLabel = walletTransfers && walletTransfers.dataStatus !== "error"
    ? [
        transferHistoryIsPartial
          ? "Partial history: totals are observed lower bounds."
          : walletTransfers.scanCoverage === "full"
            ? "Full history range checked."
            : null,
        walletTransfers.historyRowsTruncated
          ? transferHistoryIsPartial
            ? "Saved transfer list is capped; totals are observed lower bounds."
            : "Saved transfer list is capped; totals reflect the full last check."
          : null,
        walletTransfers.updatedAt !== null
          ? `Last checked ${new Date(walletTransfers.updatedAt).toLocaleString()}.`
          : null,
      ].filter((message): message is string => Boolean(message)).join(" ")
    : null;

  const reserveWei = minEthWithdrawReserveWei ?? DEFAULT_ETH_RESERVE_WEI;
  const reserveLabel = minEthForGas ?? 0.0005;
  const ethMaxState = computeMaxWithdrawableEth(
    ethBalanceWei !== undefined ? ethBalanceWei : parseFormattedWei(formattedEthBalance),
    reserveWei,
    6,
  );
  const maxEthAmount = ethMaxState.amount;
  const maxLineaAmount = lineaBalanceWei !== undefined
    ? (typeof lineaBalanceWei === "bigint" ? formatUnitsFloor(lineaBalanceWei, 18, 6) : null)
    : parsePositiveTransferBalance(formattedLineaBalance);

  return (
    <>
      <UiPanel tone="default" className="animate-slide-up" style={{ animationDelay: "0.15s" }}>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <div className="text-[11px] text-slate-300 font-bold uppercase tracking-widest">
            {externalWalletAddress && !useCustomRecipient ? "Withdraw to Deposit Wallet" : "Withdraw Funds"}
          </div>
          {externalWalletAddress && (
            <button
              type="button"
              onClick={() => {
                setPendingWithdrawConfirm(null);
                setUseCustomRecipient((prev) => !prev);
              }}
              className={`min-h-8 rounded px-1.5 text-[11px] font-semibold text-violet-300 hover:text-violet-200 underline underline-offset-2 transition-colors ${uiTokens.focusRing}`}
            >
              {useCustomRecipient ? "Use connected wallet" : "Custom address"}
            </button>
          )}
        </div>
        {showCustomRecipientInput ? (
          <div className="mb-2.5 space-y-1">
            <label htmlFor="withdraw-recipient-address" className="block text-xs text-slate-300">
              Recipient Linea Address
            </label>
            <UiInput
              id="withdraw-recipient-address"
              type="text"
              value={customRecipient}
              onChange={(event) => {
                setPendingWithdrawConfirm(null);
                setCustomRecipient(event.target.value);
              }}
              placeholder="0x... Linea wallet address"
              autoComplete="off"
              spellCheck={false}
              tone={customRecipientError ? "danger" : effectiveRecipient ? "success" : "default"}
              className="font-mono text-xs placeholder:text-slate-400"
            />
            {customRecipientError ? (
              <div className="text-[11px] text-rose-300">{customRecipientError}</div>
            ) : effectiveRecipient ? (
              <div className="text-[11px] text-emerald-300">
                To: <span className="font-mono">{shortenAddress(effectiveRecipient)}</span>
              </div>
            ) : (
              <div className="text-[11px] text-slate-400">
                Enter any Linea 0x address to withdraw ETH or LINEA without connecting an external wallet.
              </div>
            )}
          </div>
        ) : (
          <div className="text-xs text-slate-300 mb-1">To: {externalWalletAddress ? shortenAddress(externalWalletAddress) : "none"}</div>
        )}
        <div className="text-xs text-slate-300 mb-1">
          LINEA Balance: <span className="lore-nums tabular-nums text-white font-semibold">{formattedLineaBalance == null ? "Unavailable" : `${formattedLineaBalance} LINEA`}</span>
        </div>
        <div className="text-xs text-slate-300 mb-2">
          ETH Balance: <span className="lore-nums tabular-nums text-white font-semibold">{formattedEthBalance == null ? "Unavailable" : `${formattedEthBalance} ETH`}</span>
          {ethMaxState.belowReserve && (
            <span className="ml-1.5 text-[11px] font-medium text-amber-300">({reserveLabel} ETH kept for gas)</span>
          )}
        </div>
        <div className="space-y-2">
          <WalletTransferRow
            assetLabel="ETH"
            assetVariant="secondary"
            value={withdrawEthAmount}
            onChange={(value) => {
              if (pendingWithdrawConfirm?.asset === "ETH") setPendingWithdrawConfirm(null);
              onWithdrawEthAmountChange(value);
            }}
            placeholder="ETH amount"
            buttonLabel="Send ETH"
            onSubmit={() => {
              const trimmed = withdrawEthAmount.replace(",", ".").trim();
              if (!effectiveRecipient || !trimmed || !(Number(trimmed) > 0)) {
                onWithdrawEthToExternal(recipientArg);
                return;
              }
              setPendingWithdrawConfirm({
                asset: "ETH",
                amount: trimmed,
                recipient: effectiveRecipient,
                recipientArg,
              });
            }}
            disabled={isWithdrawingEth || !effectiveRecipient || !embeddedWalletAddress}
            loading={isWithdrawingEth}
            buttonVariant="secondary"
            onFillMax={() => {
              if (maxEthAmount) {
                if (pendingWithdrawConfirm?.asset === "ETH") setPendingWithdrawConfirm(null);
                onWithdrawEthAmountChange(maxEthAmount);
              }
            }}
            maxDisabled={isWithdrawingEth || !maxEthAmount || !embeddedWalletAddress}
            maxTitle={ethMaxState.belowReserve ? `${reserveLabel} ETH kept for gas` : undefined}
          />
          <WalletTransferRow
            assetLabel="LINEA"
            assetVariant="sky"
            value={withdrawAmount}
            onChange={(value) => {
              if (pendingWithdrawConfirm?.asset === "LINEA") setPendingWithdrawConfirm(null);
              onWithdrawAmountChange(value);
            }}
            placeholder="LINEA amount"
            buttonLabel="Send LINEA"
            onSubmit={() => {
              const trimmed = withdrawAmount.replace(",", ".").trim();
              if (!effectiveRecipient || !trimmed || !(Number(trimmed) > 0)) {
                onWithdrawToExternal(recipientArg);
                return;
              }
              setPendingWithdrawConfirm({
                asset: "LINEA",
                amount: trimmed,
                recipient: effectiveRecipient,
                recipientArg,
              });
            }}
            disabled={isWithdrawing || !effectiveRecipient || !embeddedWalletAddress}
            loading={isWithdrawing}
            buttonVariant="sky"
            onFillMax={() => {
              if (maxLineaAmount) {
                if (pendingWithdrawConfirm?.asset === "LINEA") setPendingWithdrawConfirm(null);
                onWithdrawAmountChange(maxLineaAmount);
              }
            }}
            maxDisabled={isWithdrawing || !maxLineaAmount || !embeddedWalletAddress}
          />
        </div>
        {pendingWithdrawConfirm && (
          <div
            role="region"
            aria-label={`Confirm ${pendingWithdrawConfirm.asset} withdrawal`}
            data-testid="withdraw-confirm-step"
            className="mt-2.5 rounded-xl border border-amber-400/45 bg-amber-500/10 p-3 text-xs text-amber-100"
          >
            <div className="font-bold text-amber-200">
              Confirm silent withdrawal: <span className="lore-nums text-white">{pendingWithdrawConfirm.amount} {pendingWithdrawConfirm.asset}</span>
            </div>
            <div className="mt-1 break-all text-[11.5px] text-slate-200">
              Recipient: <span className="font-mono text-amber-100">{pendingWithdrawConfirm.recipient}</span>
            </div>
            <div className="mt-2.5 flex items-center gap-2">
              <UiButton
                data-testid="withdraw-confirm-submit"
                variant={pendingWithdrawConfirm.asset === "ETH" ? "secondary" : "sky"}
                size="sm"
                className="min-h-9 flex-1 text-xs font-bold"
                loading={pendingWithdrawConfirm.asset === "ETH" ? isWithdrawingEth : isWithdrawing}
                disabled={isWithdrawingEth || isWithdrawing}
                onClick={() => {
                  const current = pendingWithdrawConfirm;
                  setPendingWithdrawConfirm(null);
                  if (current.asset === "ETH") {
                    onWithdrawEthToExternal(current.recipientArg);
                  } else {
                    onWithdrawToExternal(current.recipientArg);
                  }
                }}
              >
                Confirm &amp; Send {pendingWithdrawConfirm.asset}
              </UiButton>
              <UiButton
                data-testid="withdraw-confirm-cancel"
                variant="ghost"
                size="sm"
                className="min-h-9 px-3 text-xs font-semibold"
                disabled={isWithdrawingEth || isWithdrawing}
                onClick={() => setPendingWithdrawConfirm(null)}
              >
                Cancel
              </UiButton>
            </div>
          </div>
        )}
        <TransferFeedbackBanner feedback={withdrawFeedback} />
      </UiPanel>

      {embeddedWalletAddress && (
        <UiPanel tone="default" className="animate-slide-up" style={{ animationDelay: "0.2s" }}>
          <div className="text-[11px] text-slate-300 font-bold uppercase tracking-widest mb-1">LINEA Transfer History</div>
          {externalWalletAddress && (
            <div className="text-[11px] text-slate-400 mb-3">
              Deposits and withdrawals between your wallets only (game rewards stay claimable in-app)
            </div>
          )}

          {walletTransfers === null ? (
            <>
              {walletTransfersLoading && (
                <span className="sr-only" role="status" aria-live="polite">
                  {transferHistoryLoadLabel}
                </span>
              )}
              <UiButton
                onClick={onLoadWalletTransfers}
                disabled={walletTransfersLoading}
                variant="secondary"
                size="md"
                uppercase
                fullWidth
                loading={walletTransfersLoading}
                className="min-h-11 text-[11px]"
                aria-label={transferHistoryLoadLabel}
                title={transferHistoryLoadLabel}
              >
                {walletTransfersLoading ? "Loading..." : "Load History"}
              </UiButton>
            </>
          ) : (
            <>
              {walletTransfers.statusMessage && (
                <div
                  role="status"
                  aria-live="polite"
                  className={`mb-3 rounded-lg border px-3 py-2 text-xs leading-relaxed ${
                    transferHistoryStatus === "error"
                      ? "border-red-400/35 bg-red-500/10 text-red-100"
                      : transferHistoryIsPartial
                        ? "border-amber-300/35 bg-amber-400/10 text-amber-100"
                        : "border-sky-300/30 bg-sky-400/10 text-sky-100"
                  }`}
                >
                  {walletTransfers.statusMessage}
                </div>
              )}
              {transferHistoryProvenanceLabel && (
                <div
                  role="status"
                  aria-live="polite"
                  className={`mb-3 rounded-lg border px-3 py-2 text-xs leading-relaxed ${
                    transferHistoryIsPartial
                      ? "border-amber-300/35 bg-amber-400/10 text-amber-100"
                      : "border-sky-300/30 bg-sky-400/10 text-sky-100"
                  }`}
                >
                  {transferHistoryProvenanceLabel}
                </div>
              )}
              {walletTransfers.dataStatus === "error" ? (
                <div role="status" aria-live="polite" className="mb-3 rounded-lg border border-red-400/35 bg-red-500/10 px-3 py-2 text-center text-xs text-red-100">
                  Transfer totals unavailable until a successful refresh.
                </div>
              ) : (
                <div className="flex gap-3 mb-3">
                  <div className="flex-1 rounded-lg bg-emerald-500/6 border border-emerald-500/20 p-2.5 text-center">
                    <div className="text-[11px] text-slate-300 font-bold uppercase tracking-widest mb-0.5">
                      {transferHistoryIsPartial ? "Observed deposits" : "Deposited"}
                    </div>
                    <div className="lore-nums tabular-nums text-sm font-bold text-emerald-400">{walletTransfers.totalInDisplay}</div>
                    <div className="text-[11px] text-slate-400">{transferHistoryIsPartial ? "LINEA · lower bound" : "LINEA"}</div>
                  </div>
                  <div className="flex-1 rounded-lg bg-red-500/6 border border-red-500/20 p-2.5 text-center">
                    <div className="text-[11px] text-slate-300 font-bold uppercase tracking-widest mb-0.5">
                      {transferHistoryIsPartial ? "Observed withdrawals" : "Withdrawn"}
                    </div>
                    <div className="lore-nums tabular-nums text-sm font-bold text-red-400">{walletTransfers.totalOutDisplay}</div>
                    <div className="text-[11px] text-slate-400">{transferHistoryIsPartial ? "LINEA · lower bound" : "LINEA"}</div>
                  </div>
                </div>
              )}

              {walletTransfers.dataStatus === "error" ? (
                <UiButton
                  onClick={onLoadWalletTransfers}
                  disabled={walletTransfersLoading}
                  variant="secondary"
                  size="md"
                  fullWidth
                  loading={walletTransfersLoading}
                  aria-label={transferHistoryLoadLabel}
                  title={transferHistoryLoadLabel}
                >
                  Try again
                </UiButton>
              ) : walletTransfers.transfers.length > 0 ? (
                <div role="list" aria-label="LINEA transfer history" className="max-h-[180px] overflow-y-auto rounded-lg border border-white/4 divide-y divide-white/4">
                  {walletTransfers.transfers.map((transfer, index) => (
                    <WalletTransferHistoryRow key={`${transfer.txHash}-${index}`} transfer={transfer} />
                  ))}
                </div>
              ) : (
                <div role="status" aria-live="polite" className="text-center py-3 text-xs text-gray-300 italic">
                  {transferHistoryIsPartial
                    ? "No transfers were observed in this partial scan; more may exist. Try again for a fresh check."
                    : "No verified LINEA transfers were found for this wallet pair."}
                </div>
              )}
            </>
          )}
        </UiPanel>
      )}
    </>
  );
});

const WalletTransferHistoryRow = React.memo(function WalletTransferHistoryRow({
  transfer,
}: {
  transfer: NonNullable<WalletTransfersSummary["transfers"]>[number];
}) {
  const isInbound = transfer.direction === "in";
  const txUrl = getExplorerTxUrl(transfer.txHash);
  const explorerLabel = `Open ${isInbound ? "inbound" : "outbound"} LINEA transfer on Lineascan`;

  return (
    <div role="listitem" className="flex items-center justify-between px-3 py-2 hover:bg-white/2">
      <div className="flex items-center gap-2">
        <span className={`text-[11px] font-bold uppercase tracking-wider ${isInbound ? "text-emerald-400" : "text-red-400"}`}>
          {isInbound ? "IN" : "OUT"}
        </span>
        {txUrl ? (
          <a
            href={txUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={explorerLabel}
            title={explorerLabel}
            className="inline-flex min-h-11 items-center rounded px-1 text-[11px] font-mono text-violet-300 transition-colors hover:text-violet-200 focus-visible:ring-2 focus-visible:ring-violet-300/70"
          >
            {transfer.txHash.slice(0, 8)}...{transfer.txHash.slice(-4)}
          </a>
        ) : (
          <span className="text-[11px] font-mono text-gray-300">pending</span>
        )}
      </div>
      <span className={`lore-nums tabular-nums text-xs font-bold ${isInbound ? "text-emerald-400" : "text-red-400"}`}>
        {isInbound ? "+" : "-"}{transfer.amount} <span className="text-slate-400 text-[11px]">LINEA</span>
      </span>
    </div>
  );
});

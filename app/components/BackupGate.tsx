"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getAddress } from "viem";
import { useDialogFocusTrap } from "../hooks/useDialogFocusTrap";
import { uiTokens } from "./ui/tokens";

const STORAGE_KEY = "lineaore:privy-backup-confirmed";

function getPerAddressBackupKey(normalizedAddress: `0x${string}`) {
  return `${STORAGE_KEY}:${normalizedAddress}`;
}

export function normalizeBackupAddress(address: string | null | undefined): `0x${string}` | null {
  if (!address) return null;
  try {
    return getAddress(address).toLowerCase() as `0x${string}`;
  } catch {
    return null;
  }
}

export function getBackupGateActionState(checked: boolean, isExporting: boolean) {
  return {
    exportDisabled: isExporting,
    exportLabel: isExporting ? "Opening..." : "Export private key",
    continueDisabled: !checked,
  } as const;
}

export function getBackupConfirmedAddress(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return null;
    const normalizedAddress = normalizeBackupAddress(raw);
    if (normalizedAddress) return normalizedAddress;
    window.localStorage.removeItem(STORAGE_KEY);
    return null;
  } catch {
    return null;
  }
}

export function setBackupConfirmed(address: string): void {
  const normalizedAddress = normalizeBackupAddress(address);
  if (!normalizedAddress) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, normalizedAddress);
    window.localStorage.setItem(getPerAddressBackupKey(normalizedAddress), "1");
  } catch {
    /* ignore */
  }
}

export function isBackupConfirmedFor(embeddedWalletAddress: string | null): boolean {
  if (!embeddedWalletAddress) return true;
  const normalizedAddress = normalizeBackupAddress(embeddedWalletAddress);
  if (!normalizedAddress) return false;
  if (typeof window !== "undefined") {
    try {
      if (window.localStorage.getItem(getPerAddressBackupKey(normalizedAddress)) === "1") {
        return true;
      }
    } catch {
      /* ignore */
    }
  }
  const confirmed = getBackupConfirmedAddress();
  return confirmed === normalizedAddress;
}

interface BackupGateProps {
  embeddedWalletAddress: string | null;
  onExportPrivateKey: () => void | Promise<void>;
  onConfirm: () => void;
  onLogout?: () => void;
  exportError?: string | null;
}

export function BackupGate({
  embeddedWalletAddress,
  onExportPrivateKey,
  onConfirm,
  onLogout,
  exportError = null,
}: BackupGateProps) {
  const [checked, setChecked] = useState(false);
  const [confirmingAlreadySaved, setConfirmingAlreadySaved] = useState(false);
  const [alreadySavedChecked, setAlreadySavedChecked] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [localExportError, setLocalExportError] = useState<string | null>(null);
  const mountedRef = useRef(false);
  const exportInFlightRef = useRef(false);
  const isVisible = Boolean(embeddedWalletAddress && !isBackupConfirmedFor(embeddedWalletAddress));
  const actionState = getBackupGateActionState(checked, isExporting);
  const dialogRef = useDialogFocusTrap<HTMLDivElement>(isVisible);
  const visibleExportError = localExportError ?? exportError;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isVisible) return;
    document.documentElement.dataset.backupGateOpen = "true";
    return () => {
      delete document.documentElement.dataset.backupGateOpen;
    };
  }, [isVisible]);

  const handleExport = useCallback(async () => {
    if (exportInFlightRef.current) return;
    exportInFlightRef.current = true;
    if (mountedRef.current) {
      setIsExporting(true);
      setLocalExportError(null);
    }
    try {
      await onExportPrivateKey();
    } catch (error) {
      const message = error instanceof Error ? error.message.trim() : "";
      if (mountedRef.current && message && !/cancel|closed|dismiss/i.test(message)) {
        setLocalExportError(message);
      }
    } finally {
      exportInFlightRef.current = false;
      if (mountedRef.current) {
        setIsExporting(false);
      }
    }
  }, [onExportPrivateKey]);

  const handleContinue = useCallback(() => {
    if (!embeddedWalletAddress || !checked) return;
    setBackupConfirmed(embeddedWalletAddress);
    onConfirm();
  }, [embeddedWalletAddress, checked, onConfirm]);

  const handleAlreadySaved = useCallback(() => {
    setConfirmingAlreadySaved((prev) => !prev);
  }, []);

  const handleConfirmAlreadySaved = useCallback(() => {
    if (!embeddedWalletAddress || !alreadySavedChecked) return;
    setBackupConfirmed(embeddedWalletAddress);
    onConfirm();
  }, [alreadySavedChecked, embeddedWalletAddress, onConfirm]);

  if (!isVisible) return null;

  const modalNode = (
    <div className="fixed inset-0 z-[360] flex items-center justify-center p-4 bg-black/95 animate-fade-in">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="backup-gate-title"
        aria-describedby="backup-gate-description"
        tabIndex={-1}
        className="relative max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl border-2 border-[#8c6b4d]/55 bg-linear-to-b from-[#221b24] to-[#17131c] shadow-[inset_0_1px_0_rgba(255,232,198,0.12),0_24px_64px_rgba(0,0,0,0.82)] animate-slide-up"
      >
        <div className="p-6 sm:p-8 space-y-5">
          <div className="flex items-center justify-center gap-2 text-amber-300">
            <svg className="w-10 h-10 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
            </svg>
            <h2 id="backup-gate-title" className="lore-display text-xl font-black uppercase tracking-wider text-[#fff8ec]">
              Save your wallet
            </h2>
          </div>

          <p id="backup-gate-description" className="text-sm text-[#dfd4c3] leading-relaxed text-center">
            Your Privy wallet normally returns when you sign in with the same enabled method that created it (email or your external wallet) while that method remains available. <span className="text-amber-200 font-semibold">A private-key backup is your independent recovery route</span> if that access changes. We cannot reset or recover the key for you.
          </p>

          <p className="text-xs text-[#cbbda9] text-center">
            Export the key, copy it to a safe place (password manager or paper), then confirm below.
          </p>

          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={handleExport}
              disabled={actionState.exportDisabled}
              className={`min-h-11 w-full px-4 py-3 rounded-xl border-2 border-amber-400/55 bg-amber-500/14 text-amber-200 font-bold uppercase tracking-widest text-sm hover:bg-amber-500/24 hover:border-amber-300/70 transition-colors duration-200 disabled:opacity-50 flex items-center justify-center gap-2 ${uiTokens.focusRing} focus-visible:ring-violet-400`}
            >
              {actionState.exportDisabled ? (
                <>
                  <svg aria-hidden="true" className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                  {actionState.exportLabel}
                </>
              ) : (
                <>{actionState.exportLabel}</>
              )}
            </button>

            {visibleExportError && (
              <p role="alert" className="text-xs font-medium text-red-200">
                Export failed: {visibleExportError}
              </p>
            )}

            <label className="flex min-h-11 items-start gap-3 py-1 cursor-pointer group">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => setChecked(e.target.checked)}
                className="mt-0.5 h-4.5 w-4.5 shrink-0 rounded border-2 border-amber-400/60 bg-black/40 accent-amber-400 focus:ring-amber-400/60"
              />
              <span className="text-xs leading-relaxed text-[#dfd4c3] group-hover:text-[#f3ece1]">
                I have copied or saved my private key in a safe place and understand that anyone with it can control my funds.
              </span>
            </label>

            <button
              type="button"
              onClick={handleContinue}
              disabled={actionState.continueDisabled}
              className={`min-h-11 w-full px-4 py-3 rounded-xl bg-emerald-500/20 border-2 border-emerald-400/55 text-emerald-200 font-bold uppercase tracking-widest text-sm hover:bg-emerald-500/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-200 ${uiTokens.focusRing} focus-visible:ring-violet-400`}
            >
              I&apos;ve saved it, continue
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#8c6b4d]/28">
              <button
                type="button"
                data-testid="backup-gate-already-saved"
                aria-expanded={confirmingAlreadySaved}
                onClick={handleAlreadySaved}
                className="inline-flex min-h-11 items-center justify-center rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#dfd4c3] underline underline-offset-2 transition-colors hover:text-[#fff8ec] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              >
                I already saved my key
              </button>
              {onLogout && (
                <button
                  type="button"
                  data-testid="backup-gate-logout"
                  onClick={onLogout}
                  className="inline-flex min-h-11 items-center justify-center rounded-lg border border-red-400/45 bg-red-500/14 px-3 py-1.5 text-xs font-semibold text-red-100 transition-colors hover:bg-red-500/24 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
                >
                  Log out
                </button>
              )}
            </div>

            {confirmingAlreadySaved && (
              <div
                role="region"
                aria-label="Confirm existing key backup"
                className="space-y-2.5 rounded-xl border border-amber-400/40 bg-[#261c17]/95 p-3"
              >
                <p className="text-xs leading-relaxed text-amber-100">
                  Only skip export if you already exported and stored the private key for{" "}
                  <span className="font-semibold text-white">this specific wallet</span> on another device. LORE cannot recover lost keys.
                </p>
                <label className="flex min-h-11 cursor-pointer items-start gap-2.5 py-1">
                  <input
                    type="checkbox"
                    data-testid="backup-gate-already-saved-checkbox"
                    checked={alreadySavedChecked}
                    onChange={(e) => setAlreadySavedChecked(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-2 border-amber-400/60 bg-black/40 accent-amber-400 focus:ring-amber-400/60"
                  />
                  <span className="text-xs leading-snug text-[#efe5d5]">
                    I confirm I already backed up this wallet&apos;s private key elsewhere.
                  </span>
                </label>
                <button
                  type="button"
                  data-testid="backup-gate-already-saved-confirm"
                  onClick={handleConfirmAlreadySaved}
                  disabled={!alreadySavedChecked}
                  className={`min-h-11 w-full rounded-lg border border-amber-300/55 bg-amber-500/20 px-3 py-2 text-xs font-bold uppercase tracking-wider text-amber-100 transition-colors hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-40 ${uiTokens.focusRing}`}
                >
                  Confirm existing backup &amp; continue
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document !== "undefined" && typeof HTMLElement !== "undefined" && document.body instanceof HTMLElement) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
}

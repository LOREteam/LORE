"use client";

import { maxUint256 } from "viem";

export type TokenApprovalMode = "unlimited" | "exact";

const APPROVAL_MODE_STORAGE_KEY = "lore:token-approval-mode:v1";

export function readTokenApprovalMode(): TokenApprovalMode {
  if (typeof window === "undefined") return "unlimited";
  try {
    const raw = window.localStorage.getItem(APPROVAL_MODE_STORAGE_KEY);
    return raw === "exact" ? "exact" : "unlimited";
  } catch {
    return "unlimited";
  }
}

export function writeTokenApprovalMode(mode: TokenApprovalMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(APPROVAL_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or privacy-mode failures.
  }
}

export function resolvePreferredApprovalAmount(
  requiredAmount: bigint,
  mode: TokenApprovalMode = readTokenApprovalMode(),
): bigint {
  return mode === "exact" ? requiredAmount : maxUint256;
}

"use client";

import type { GasOverrides, SilentSendFn } from "../hooks/useMining.types";

export type SessionExecutionTransportKind = "privy-embedded" | "erc7715-session" | "custom";

export interface SessionExecutionTxRequest {
  to: `0x${string}`;
  data?: `0x${string}`;
  value?: bigint;
  gas?: bigint;
  nonce?: number;
}

/**
 * Transport-agnostic session signer contract for headless / Auto-Miner execution.
 * Decouples mining execution loops from Privy-specific `sendTransactionSilent` so
 * future MetaMask ERC-7715 Advanced Permissions (or other session keys) plug in cleanly.
 */
export interface SessionExecutionTransport {
  readonly kind: SessionExecutionTransportKind;
  isReady: () => boolean;
  sendTransaction: (tx: SessionExecutionTxRequest, gasOverrides?: GasOverrides) => Promise<`0x${string}`>;
  refreshSession?: () => Promise<void>;
  isSessionExpiredError?: (error: unknown) => boolean;
}

export interface Erc7715SessionPermissionContext {
  permissionId: string;
  account: `0x${string}`;
  chainId: number;
  expiresAtMs?: number;
  revoked?: boolean;
}

export class Erc7715SessionExpiredError extends Error {
  constructor(message = "ERC-7715 session permission is missing, expired, or revoked.") {
    super(message);
    this.name = "Erc7715SessionExpiredError";
  }
}

export function isPrivySessionExpiredError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const message = error.message.toLowerCase();
  return (
    error.name === "PrivyApiError" ||
    message.includes("valid access token") ||
    message.includes("signing keys") ||
    message.includes("authorization signatures") ||
    message.includes("unexpected error occurred")
  );
}

export function isErc7715SessionExpiredError(error: unknown): boolean {
  if (error instanceof Erc7715SessionExpiredError) return true;
  if (!(error instanceof Error)) return false;
  const message = error.message.toLowerCase();
  return (
    message.includes("permission expired") ||
    message.includes("permission revoked") ||
    message.includes("erc-7715") ||
    message.includes("erc7715") ||
    message.includes("session permission")
  );
}

export function createPrivySilentSessionTransport({
  readSilentSend,
  refreshSession,
}: {
  readSilentSend: () => SilentSendFn | undefined;
  refreshSession?: () => Promise<void>;
}): SessionExecutionTransport {
  return {
    kind: "privy-embedded",
    isReady: () => Boolean(readSilentSend()),
    sendTransaction: async (tx, gasOverrides) => {
      const silentSend = readSilentSend();
      if (!silentSend) {
        throw new Error("Privy wallet not ready");
      }
      return silentSend(tx, gasOverrides);
    },
    ...(refreshSession ? { refreshSession } : {}),
    isSessionExpiredError: isPrivySessionExpiredError,
  };
}

export function createErc7715SessionTransport({
  getActivePermission,
  submitWithPermission,
  refreshPermission,
  now = () => Date.now(),
}: {
  getActivePermission: () => Erc7715SessionPermissionContext | null | undefined;
  submitWithPermission: (
    permission: Erc7715SessionPermissionContext,
    tx: SessionExecutionTxRequest,
    gasOverrides?: GasOverrides,
  ) => Promise<`0x${string}`>;
  refreshPermission?: () => Promise<void>;
  now?: () => number;
}): SessionExecutionTransport {
  const readValidPermission = (): Erc7715SessionPermissionContext | null => {
    const permission = getActivePermission();
    if (!permission || permission.revoked) return null;
    if (permission.expiresAtMs !== undefined && permission.expiresAtMs <= now()) {
      return null;
    }
    return permission;
  };

  return {
    kind: "erc7715-session",
    isReady: () => readValidPermission() !== null,
    sendTransaction: async (tx, gasOverrides) => {
      const permission = readValidPermission();
      if (!permission) {
        throw new Erc7715SessionExpiredError();
      }
      return submitWithPermission(permission, tx, gasOverrides);
    },
    ...(refreshPermission ? { refreshSession: refreshPermission } : {}),
    isSessionExpiredError: isErc7715SessionExpiredError,
  };
}

export function resolveSessionExecutionTransport({
  readSessionTransport,
  readSilentSend,
  refreshSession,
}: {
  readSessionTransport?: () => SessionExecutionTransport | null | undefined;
  readSilentSend?: () => SilentSendFn | undefined;
  refreshSession?: () => Promise<void>;
}): SessionExecutionTransport | null {
  const explicit = readSessionTransport?.();
  if (explicit) return explicit;
  if (!readSilentSend) return null;
  if (!readSilentSend()) return null;
  return createPrivySilentSessionTransport({ readSilentSend, refreshSession });
}

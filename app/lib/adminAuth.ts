import { type Address } from "viem";
import {
  buildWalletAuthMessage,
  createWalletAuthNonce,
  getWalletAuthProofTtlMs,
  isWalletAuthIssuedAtValid,
  normalizeWalletAuthAddress,
  parseWalletAuthMessage,
  type WalletAuthMessageFields,
} from "./walletSignatureAuth";

export const ADMIN_AUTH_HEADER = "LORE Admin Verification";
const ADMIN_AUTH_PURPOSE = "Purpose: Verify wallet ownership for LORE admin diagnostics.";
export const ADMIN_AUTH_PROOF_TTL_MS = 5 * 60 * 1000;
export const ADMIN_AUTH_SESSION_IDLE_TTL_MS = 15 * 60 * 1000;
export const ADMIN_AUTH_SESSION_ABSOLUTE_TTL_MS = 8 * 60 * 60 * 1000;
const configuredAdminWallet = normalizeAdminAuthAddress(process.env.NEXT_PUBLIC_ADMIN_WALLET_ADDRESS);
export const ADMIN_AUTH_WALLET = configuredAdminWallet;
export const ADMIN_AUTH_WALLET_CONFIGURED = Boolean(ADMIN_AUTH_WALLET);

export type AdminAuthMessageFields = WalletAuthMessageFields;

export function normalizeAdminAuthAddress(value: unknown): Address | "" {
  return normalizeWalletAuthAddress(value);
}

export function createAdminAuthNonce() {
  return createWalletAuthNonce();
}

export function buildAdminAuthMessage(fields: AdminAuthMessageFields) {
  return buildWalletAuthMessage(ADMIN_AUTH_HEADER, ADMIN_AUTH_PURPOSE, fields);
}

export function parseAdminAuthMessage(message: string): AdminAuthMessageFields | null {
  return parseWalletAuthMessage(ADMIN_AUTH_HEADER, ADMIN_AUTH_PURPOSE, message);
}

export function isAdminAuthIssuedAtValid(
  issuedAt: string,
  now = Date.now(),
  ttlMs = ADMIN_AUTH_PROOF_TTL_MS,
) {
  return isWalletAuthIssuedAtValid(issuedAt, now, ttlMs);
}

export function getAdminAuthProofTtlMs(
  issuedAt: string,
  now = Date.now(),
  ttlMs = ADMIN_AUTH_PROOF_TTL_MS,
): number | null {
  return getWalletAuthProofTtlMs(issuedAt, now, ttlMs);
}

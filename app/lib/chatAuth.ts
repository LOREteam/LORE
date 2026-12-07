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

export const CHAT_AUTH_HEADER = "LORE Chat Verification";
const CHAT_AUTH_PURPOSE = "Purpose: Verify wallet ownership for chat actions.";
export const CHAT_AUTH_PROOF_TTL_MS = 5 * 60 * 1000;
export const CHAT_AUTH_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type ChatAuthMessageFields = WalletAuthMessageFields;

export function normalizeChatAuthAddress(value: unknown): Address | "" {
  return normalizeWalletAuthAddress(value);
}

export function createChatAuthNonce() {
  return createWalletAuthNonce();
}

export function buildChatAuthMessage(fields: ChatAuthMessageFields) {
  return buildWalletAuthMessage(CHAT_AUTH_HEADER, CHAT_AUTH_PURPOSE, fields);
}

export function parseChatAuthMessage(message: string): ChatAuthMessageFields | null {
  return parseWalletAuthMessage(CHAT_AUTH_HEADER, CHAT_AUTH_PURPOSE, message);
}

export function isChatAuthIssuedAtValid(
  issuedAt: string,
  now = Date.now(),
  ttlMs = CHAT_AUTH_PROOF_TTL_MS,
) {
  return isWalletAuthIssuedAtValid(issuedAt, now, ttlMs);
}

export function getChatAuthProofTtlMs(
  issuedAt: string,
  now = Date.now(),
  ttlMs = CHAT_AUTH_PROOF_TTL_MS,
): number | null {
  return getWalletAuthProofTtlMs(issuedAt, now, ttlMs);
}

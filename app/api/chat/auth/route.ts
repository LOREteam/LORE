import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { APP_CHAIN_ID } from "../../../lib/constants";
import {
  CHAT_AUTH_PROOF_TTL_MS,
  getChatAuthProofTtlMs,
  isChatAuthIssuedAtValid,
  normalizeChatAuthAddress,
  parseChatAuthMessage,
} from "../../../lib/chatAuth";
import { getWalletAuthReplayLockTtlMs } from "../../../lib/walletSignatureAuth";
import { getStableLineaReadRpcs } from "../../../../config/publicConfig";
import { APP_CHAIN, APP_NETWORK } from "../../_lib/dataBridge";
import {
  ChatSignatureRpcQuorumError,
  createChatSignatureRpcWitnesses,
  verifyChatWalletMessage,
} from "../../_lib/chatSignatureVerification";
import { applyNoStoreHeaders } from "../../_lib/responseHeaders";
import { logRouteError } from "../../_lib/routeError";
import { enforceSharedRateLimit } from "../../_lib/sharedRateLimit";
import { acquireExternalExpiringLock, requiresExternalSharedLock } from "../../_lib/externalRateLimit";
import { clearChatSession, issueChatSession, readChatSession, revokeChatSession } from "../../_lib/chatSession";
import {
  acquireExpiringLock,
  getMetaBigInt,
  getMetaJson,
  hasActiveExpiringLock,
} from "../../../../server/storage";
import { readBoundedJsonBody } from "../../_lib/boundedJsonBody";
import { getTrustedAuthOrigin, isSameOriginBrowserRequest, isTrustedAuthUri } from "../../_lib/trustedAuthOrigin";

const MAX_REQUEST_BODY_BYTES = 8_192;
// Allow 64-byte EIP-2098, 65-byte ECDSA, and bounded EIP-1271 / ERC-6492 smart-wallet signatures up to 2,048 bytes.
const CHAT_SIGNATURE_HEX_RE = /^0x(?:[a-fA-F0-9]{2}){64,2048}$/;

const CHAT_AUTH_RPC_INPUT = [
  process.env.KEEPER_RPC_URL,
  APP_NETWORK === "mainnet"
    ? process.env.NEXT_PUBLIC_LINEA_RPCS
    : process.env.NEXT_PUBLIC_LINEA_SEPOLIA_RPCS,
].filter((value): value is string => Boolean(value)).join(",");
const CHAT_AUTH_RPC_WITNESSES = createChatSignatureRpcWitnesses({
  rpcUrls: getStableLineaReadRpcs(CHAT_AUTH_RPC_INPUT, APP_NETWORK),
  chain: APP_CHAIN,
});

type ChatAuthPayload = {
  action?: unknown;
  authAddress?: unknown;
  authMessage?: unknown;
  authSignature?: unknown;
};

const CHAT_SIGNATURE_PINNED_BLOCK_MAX_AGE_MS = 5 * 60_000;
const FAILED_SIGNATURE_CACHE_TTL_MS = 60_000;
const FAILED_SIGNATURE_CACHE_MAX_ENTRIES = 512;
const failedChatSignatureCache = new Map<string, number>();

function buildFailedSignatureKey(address: string, message: string, signature: string) {
  return createHash("sha256")
    .update(`${address.toLowerCase()}:${message}:${signature.toLowerCase()}`)
    .digest("hex");
}

function isRecentlyFailedChatSignature(key: string, now = Date.now()): boolean {
  const expiresAt = failedChatSignatureCache.get(key);
  if (expiresAt === undefined) return false;
  if (expiresAt <= now) {
    failedChatSignatureCache.delete(key);
    return false;
  }
  return true;
}

function markFailedChatSignature(key: string, now = Date.now()): void {
  if (failedChatSignatureCache.has(key)) {
    failedChatSignatureCache.delete(key);
  } else if (failedChatSignatureCache.size >= FAILED_SIGNATURE_CACHE_MAX_ENTRIES) {
    const oldestKey = failedChatSignatureCache.keys().next().value;
    if (oldestKey !== undefined) failedChatSignatureCache.delete(oldestKey);
  }
  failedChatSignatureCache.set(key, now + FAILED_SIGNATURE_CACHE_TTL_MS);
}

function readFreshPinnedSignatureBlockNumber(): bigint | undefined {
  try {
    const lastIndexedBlock = getMetaBigInt("lastIndexedBlock");
    if (lastIndexedBlock === null || lastIndexedBlock <= 0n) return undefined;
    const status = getMetaJson<{ lastHeartbeatAt?: number; completedAt?: number }>("indexerRunStatus");
    const lastActivityAt = status?.lastHeartbeatAt ?? status?.completedAt ?? 0;
    if (!Number.isSafeInteger(lastActivityAt) || Date.now() - lastActivityAt > CHAT_SIGNATURE_PINNED_BLOCK_MAX_AGE_MS) {
      return undefined;
    }
    return lastIndexedBlock;
  } catch {
    return undefined;
  }
}

function buildProofKey(address: string, nonce: string, uri: string) {
  return createHash("sha256")
    .update(`${address.toLowerCase()}:${nonce}:${uri}`)
    .digest("hex");
}

function buildLegacyProofKey(address: string, nonce: string, signature: string) {
  return createHash("sha256")
    .update(`${address.toLowerCase()}:${nonce}:${signature}`)
    .digest("hex");
}

function isLocalChatProofAlreadyUsed(address: string, nonce: string, uri: string, signature: string) {
  if (requiresExternalSharedLock()) return false;
  const proofKey = buildProofKey(address, nonce, uri);
  const legacyKey = buildLegacyProofKey(address, nonce, signature);
  return (
    hasActiveExpiringLock(`chat-auth:${proofKey}`) ||
    hasActiveExpiringLock(`chat-auth:${legacyKey}`)
  );
}

async function verifyChatSignature(address: `0x${string}`, message: string, signature: `0x${string}`) {
  const blockNumber = readFreshPinnedSignatureBlockNumber();
  return verifyChatWalletMessage({
    address,
    message,
    signature,
    rpcWitnesses: CHAT_AUTH_RPC_WITNESSES,
    ...(blockNumber !== undefined ? { blockNumber } : {}),
  });
}

async function consumeChatProof(
  address: string,
  nonce: string,
  uri: string,
  signature: string,
  ttlMs: number,
) {
  const proofKey = buildProofKey(address, nonce, uri);
  const lockTtlMs = getWalletAuthReplayLockTtlMs(ttlMs);
  if (requiresExternalSharedLock()) {
    return acquireExternalExpiringLock(`chat-auth:${proofKey}`, lockTtlMs);
  }
  return [
    buildLegacyProofKey(address, nonce, signature),
    proofKey,
  ].every((key) => acquireExpiringLock(`chat-auth:${key}`, nonce, lockTtlMs));
}

export async function POST(request: NextRequest) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-chat-auth",
    limit: 12,
    windowMs: 60_000,
  });
  if (rateLimited) return applyNoStoreHeaders(rateLimited, { varyCookie: true });
  if (!isSameOriginBrowserRequest(request)) {
    return applyNoStoreHeaders(NextResponse.json({ error: "Forbidden cross-origin auth request" }, { status: 403 }), { varyCookie: true });
  }

  try {
    const parsedBody = await readBoundedJsonBody<ChatAuthPayload>(request, MAX_REQUEST_BODY_BYTES);
    if (!parsedBody.ok && parsedBody.reason === "too-large") {
      return applyNoStoreHeaders(NextResponse.json({ error: "Auth payload too large" }, { status: 413 }), { varyCookie: true });
    }
    if (!parsedBody.ok && parsedBody.reason === "unsupported-content-type") {
      return applyNoStoreHeaders(NextResponse.json({ error: "Auth payload must be JSON" }, { status: 415 }), { varyCookie: true });
    }
    const body = parsedBody.ok ? parsedBody.value : null;
    if (!body || typeof body !== "object") {
      return applyNoStoreHeaders(NextResponse.json({ error: "Invalid auth payload" }, { status: 400 }), { varyCookie: true });
    }
    if (body.action === "refresh") {
      const session = readChatSession(request);
      if (!session) {
        const response = applyNoStoreHeaders(
          NextResponse.json({ error: "Chat auth required" }, { status: 401 }),
          { varyCookie: true },
        );
        clearChatSession(response);
        return response;
      }
      const response = applyNoStoreHeaders(NextResponse.json({ ok: true }), { varyCookie: true });
      const expiresAt = issueChatSession(response, session.address, session.absoluteExpiresAt);
      if (expiresAt === null) {
        const unauthorized = applyNoStoreHeaders(
          NextResponse.json({ error: "Chat auth required" }, { status: 401 }),
          { varyCookie: true },
        );
        clearChatSession(unauthorized);
        return unauthorized;
      }
      response.headers.set("x-chat-session-expires-at", String(expiresAt));
      response.headers.set("x-chat-session-address", session.address);
      return response;
    }

    const authAddress = normalizeChatAuthAddress(body.authAddress);
    const authMessage = typeof body.authMessage === "string" ? body.authMessage : "";
    const authSignature = typeof body.authSignature === "string" ? body.authSignature : "";

    if (!authAddress) {
      return applyNoStoreHeaders(NextResponse.json({ error: "Invalid auth address" }, { status: 400 }), { varyCookie: true });
    }
    if (!CHAT_SIGNATURE_HEX_RE.test(authSignature)) {
      return applyNoStoreHeaders(NextResponse.json({ error: "Invalid signature" }, { status: 400 }), { varyCookie: true });
    }

    const fields = parseChatAuthMessage(authMessage);
    if (!fields || fields.address !== authAddress) {
      return applyNoStoreHeaders(NextResponse.json({ error: "Invalid auth message" }, { status: 400 }), { varyCookie: true });
    }
    if (fields.chainId !== APP_CHAIN_ID) {
      return applyNoStoreHeaders(NextResponse.json({ error: "Invalid auth chain" }, { status: 400 }), { varyCookie: true });
    }

    const trustedOrigin = getTrustedAuthOrigin(request.url);
    if (!trustedOrigin || !isTrustedAuthUri(fields.uri, trustedOrigin, "/chat")) {
      return applyNoStoreHeaders(NextResponse.json({ error: "Invalid auth origin" }, { status: 400 }), { varyCookie: true });
    }
    if (!isChatAuthIssuedAtValid(fields.issuedAt, Date.now(), CHAT_AUTH_PROOF_TTL_MS)) {
      return applyNoStoreHeaders(NextResponse.json({ error: "Expired auth proof" }, { status: 401 }), { varyCookie: true });
    }
    if (isLocalChatProofAlreadyUsed(authAddress, fields.nonce, fields.uri, authSignature)) {
      return applyNoStoreHeaders(NextResponse.json({ error: "Auth proof already used" }, { status: 409 }), { varyCookie: true });
    }

    // Prevent RPC amplification by short-circuiting replayed invalid signatures before hitting RPC witnesses (T-30).
    const failedSigKey = buildFailedSignatureKey(authAddress, authMessage, authSignature);
    if (isRecentlyFailedChatSignature(failedSigKey)) {
      return applyNoStoreHeaders(NextResponse.json({ error: "Signature verification failed" }, { status: 401 }), { varyCookie: true });
    }

    const verified = await verifyChatSignature(authAddress, authMessage, authSignature as `0x${string}`);
    if (!verified) {
      markFailedChatSignature(failedSigKey);
      return applyNoStoreHeaders(NextResponse.json({ error: "Signature verification failed" }, { status: 401 }), { varyCookie: true });
    }

    const ttlMs = getChatAuthProofTtlMs(fields.issuedAt);
    if (ttlMs === null) {
      return applyNoStoreHeaders(NextResponse.json({ error: "Expired auth proof" }, { status: 401 }), { varyCookie: true });
    }
    const consumed = await consumeChatProof(authAddress, fields.nonce, fields.uri, authSignature, ttlMs);
    if (!consumed) {
      const response = applyNoStoreHeaders(NextResponse.json({ error: "Auth proof already used" }, { status: 409 }), { varyCookie: true });
      clearChatSession(response);
      return response;
    }

    const response = applyNoStoreHeaders(NextResponse.json({ ok: true }), { varyCookie: true });
    const expiresAt = issueChatSession(response, authAddress);
    if (expiresAt === null) {
      clearChatSession(response);
      return applyNoStoreHeaders(NextResponse.json({ error: "Chat auth required" }, { status: 401 }), { varyCookie: true });
    }
    response.headers.set("x-chat-session-expires-at", String(expiresAt));
    response.headers.set("x-chat-session-address", authAddress);
    return response;
  } catch (error) {
    logRouteError("api/chat/auth", error);
    if (error instanceof ChatSignatureRpcQuorumError) {
      return applyNoStoreHeaders(
        NextResponse.json({ error: "Wallet signature verification unavailable" }, { status: 503 }),
        { varyCookie: true },
      );
    }
    const response = applyNoStoreHeaders(NextResponse.json({ error: "Internal error" }, { status: 500 }), { varyCookie: true });
    clearChatSession(response);
    return response;
  }
}

export async function GET(request: NextRequest) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-chat-auth-refresh",
    limit: 60,
    windowMs: 60_000,
  });
  if (rateLimited) return applyNoStoreHeaders(rateLimited, { varyCookie: true });
  if (!isSameOriginBrowserRequest(request, undefined, { stateChanging: true })) {
    return applyNoStoreHeaders(NextResponse.json({ error: "Forbidden cross-origin auth request" }, { status: 403 }), { varyCookie: true });
  }

  const session = readChatSession(request);
  if (!session) {
    return applyNoStoreHeaders(
      NextResponse.json({ error: "Chat auth required" }, { status: 401 }),
      { varyCookie: true },
    );
  }

  const response = applyNoStoreHeaders(NextResponse.json({ ok: true }), { varyCookie: true });
  response.headers.set("x-chat-session-expires-at", String(session.expiresAt));
  response.headers.set("x-chat-session-address", session.address);
  return response;
}

export async function DELETE(request: NextRequest) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-chat-auth-logout",
    limit: 30,
    windowMs: 60_000,
  });
  if (rateLimited) return applyNoStoreHeaders(rateLimited, { varyCookie: true });
  if (!isSameOriginBrowserRequest(request)) {
    return applyNoStoreHeaders(NextResponse.json({ error: "Forbidden cross-origin auth request" }, { status: 403 }), { varyCookie: true });
  }

  const response = applyNoStoreHeaders(NextResponse.json({ ok: true }), { varyCookie: true });
  revokeChatSession(request);
  clearChatSession(response);
  return response;
}

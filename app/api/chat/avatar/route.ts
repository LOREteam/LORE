import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getChatMessages, getChatProfile } from "../../../../server/storage";
import { applyNoStoreHeaders } from "../../_lib/responseHeaders";
import { logRouteError } from "../../_lib/routeError";
import { enforceSharedRateLimit } from "../../_lib/sharedRateLimit";
import { isSupportedChatAvatarDataUrl } from "../../../lib/chatAvatar";
import { normalizeChatAuthAddress } from "../../../lib/chatAuth";

export const runtime = "nodejs";

const AVATAR_HASH_RE = /^[0-9a-f]{16}$/;
const MESSAGE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const DATA_URL_PARTS_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([a-z0-9+/=]+)$/i;
const AVATAR_IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";
const MAX_AVATAR_CACHE_ENTRIES = 128;

type DecodedAvatarEntry = {
  mime: string;
  body: Buffer;
};

const decodedAvatarCache = new Map<string, DecodedAvatarEntry>();

function hashAvatarDataUrl(dataUrl: string): string {
  return createHash("sha256").update(dataUrl).digest("hex").slice(0, 16);
}

function getCachedDecodedAvatar(key: string): DecodedAvatarEntry | null {
  const hit = decodedAvatarCache.get(key);
  if (!hit) return null;
  decodedAvatarCache.delete(key);
  decodedAvatarCache.set(key, hit);
  return hit;
}

function setCachedDecodedAvatar(key: string, entry: DecodedAvatarEntry) {
  if (decodedAvatarCache.has(key)) {
    decodedAvatarCache.delete(key);
  } else if (decodedAvatarCache.size >= MAX_AVATAR_CACHE_ENTRIES) {
    const oldest = decodedAvatarCache.keys().next().value;
    if (oldest !== undefined) decodedAvatarCache.delete(oldest);
  }
  decodedAvatarCache.set(key, entry);
}

function decodeAvatarEntry(dataUrl: string): DecodedAvatarEntry | null {
  if (!isSupportedChatAvatarDataUrl(dataUrl)) return null;
  const match = DATA_URL_PARTS_RE.exec(dataUrl);
  if (!match) return null;
  const rawMime = match[1].toLowerCase();
  const mime = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
  const body = Buffer.from(match[2], "base64");
  if (body.byteLength === 0) return null;
  return { mime, body };
}

function resolveAvatarDataUrl(wallet: string, expectedHash: string, messageId: string | null): string | null {
  const profile = getChatProfile(wallet);
  if (profile?.customAvatar && hashAvatarDataUrl(profile.customAvatar) === expectedHash) {
    return profile.customAvatar;
  }
  const messages = getChatMessages();
  if (messageId) {
    const matchedById = messages.find(
      (msg) =>
        msg.id === messageId &&
        msg.sender.toLowerCase() === wallet &&
        typeof msg.senderAvatar === "string" &&
        msg.senderAvatar.startsWith("data:image/") &&
        hashAvatarDataUrl(msg.senderAvatar) === expectedHash,
    );
    if (matchedById?.senderAvatar) return matchedById.senderAvatar;
  }
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (
      msg &&
      msg.sender.toLowerCase() === wallet &&
      typeof msg.senderAvatar === "string" &&
      msg.senderAvatar.startsWith("data:image/") &&
      hashAvatarDataUrl(msg.senderAvatar) === expectedHash
    ) {
      return msg.senderAvatar;
    }
  }
  return null;
}

function matchesIfNoneMatch(headerValue: string | null, etag: string): boolean {
  if (!headerValue) return false;
  return headerValue
    .split(",")
    .map((part) => part.trim())
    .some((part) => part === "*" || part === etag || part === `W/${etag}`);
}

export async function GET(request: NextRequest) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-chat-avatar-read",
    limit: 120,
    windowMs: 60_000,
  });
  if (rateLimited) return applyNoStoreHeaders(rateLimited);

  try {
    const { searchParams } = new URL(request.url);
    const wallet = normalizeChatAuthAddress(searchParams.get("wallet"));
    const version = searchParams.get("v")?.trim() ?? "";
    const rawMsgId = searchParams.get("msg")?.trim() ?? "";
    const messageId = rawMsgId && MESSAGE_ID_RE.test(rawMsgId) ? rawMsgId : null;

    if (!wallet || !AVATAR_HASH_RE.test(version)) {
      return applyNoStoreHeaders(NextResponse.json({ error: "Invalid avatar query" }, { status: 400 }));
    }

    const etag = `"${version}"`;
    if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          "Cache-Control": AVATAR_IMMUTABLE_CACHE_CONTROL,
          ETag: etag,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const cacheKey = `${wallet}:${version}`;
    let decoded = getCachedDecodedAvatar(cacheKey);
    if (!decoded) {
      const dataUrl = resolveAvatarDataUrl(wallet, version, messageId);
      if (!dataUrl) {
        return applyNoStoreHeaders(NextResponse.json({ error: "Avatar not found" }, { status: 404 }));
      }
      decoded = decodeAvatarEntry(dataUrl);
      if (!decoded) {
        return applyNoStoreHeaders(NextResponse.json({ error: "Avatar not found" }, { status: 404 }));
      }
      setCachedDecodedAvatar(cacheKey, decoded);
    }

    return new NextResponse(new Uint8Array(decoded.body), {
      status: 200,
      headers: {
        "Content-Type": decoded.mime,
        "Cache-Control": AVATAR_IMMUTABLE_CACHE_CONTROL,
        ETag: etag,
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
      },
    });
  } catch (error) {
    logRouteError("api/chat/avatar", error, { method: "GET" });
    return applyNoStoreHeaders(NextResponse.json({ error: "Internal error" }, { status: 500 }));
  }
}

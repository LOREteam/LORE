import { NextRequest, NextResponse } from "next/server";
import {
  getBetRowsByEpochs,
  getChatMessages,
  getMetaJsonMap,
  getMetaNumber,
  getRecentEpochs,
  insertChatMessage,
  patchMetaJsonMap,
  runChatTransaction,
  setMetaNumber,
} from "../../../../server/storage";
import {
  BOT_SENDER_ADDRESS,
  BOT_SENDER_NAME,
  evaluateBotEpochAnnouncements,
} from "../../../lib/chatBotAnnouncements";
import { clearChatSession, readChatSession } from "../../_lib/chatSession";
import { applyNoStoreHeaders, jsonNoStore } from "../../_lib/responseHeaders";
import { createRouteCache } from "../../_lib/routeCache";
import { startVersionedInflightBuild } from "../../_lib/versionedRouteCache";
import {
  beginRouteMetric,
  failRouteMetric,
  finishRouteMetric,
  markRouteCacheHit,
  markRouteInflightJoin,
  markRouteStaleServed,
} from "../../_lib/runtimeMetrics";
import { enforceSharedRateLimit } from "../../_lib/sharedRateLimit";
import { sanitizeChatAvatarValue } from "../../../lib/chatAvatar";
import { normalizeChatAuthAddress } from "../../../lib/chatAuth";
import { logRouteError } from "../../_lib/routeError";
import { readBoundedJsonBody } from "../../_lib/boundedJsonBody";
import { isSameOriginBrowserRequest } from "../../_lib/trustedAuthOrigin";

const MAX_TEXT_LENGTH = 280;
const MAX_NAME_LENGTH = 20;
const MAX_AVATAR_LENGTH = 8_000;
const MAX_REQUEST_BODY_BYTES = 16_384;
const CHAT_MESSAGES_CACHE_MS = 1_000;
const MAX_CHAT_CACHE_ENTRIES = 4;
const ROUTE_METRIC_KEY = "api/chat/messages";

const CHAT_BADGES_META_KEY = "chat:badges:v1";
const VALID_BADGE_ID_RE = /^[a-z0-9_]{3,32}$/;

type ChatMessagePayload = {
  text?: unknown;
  sender?: unknown;
  senderName?: unknown;
  senderAvatar?: unknown;
  senderBadgeId?: unknown;
};

type ChatMessageWithBadge = ReturnType<typeof getChatMessages>[number] & {
  senderBadgeId?: string | null;
};

type ChatMessagesPayload = {
  messages: ChatMessageWithBadge[];
  error?: string;
};

type ChatMessageWritePayload = {
  ok: true;
  message: ReturnType<typeof insertChatMessage>;
};

const chatMessagesRouteCache = createRouteCache<ChatMessagesPayload>(MAX_CHAT_CACHE_ENTRIES);

function invalidateCachedChatMessages(cacheKey: string) {
  chatMessagesRouteCache.invalidate(cacheKey);
}

function compareMessageIdAsc(leftId: string | undefined, rightId: string | undefined) {
  const left = leftId ?? "";
  const right = rightId ?? "";
  if (/^\d+$/.test(left) && /^\d+$/.test(right)) {
    if (left.length !== right.length) return left.length - right.length;
    return left < right ? -1 : left > right ? 1 : 0;
  }
  return left.localeCompare(right);
}

function sortChatMessagesAsc<T extends { timestamp: number; id?: string }>(rows: T[]) {
  return rows.toSorted((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
    return compareMessageIdAsc(a.id, b.id);
  });
}

export async function POST(request: NextRequest) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-chat-messages",
    limit: 12,
    windowMs: 60_000,
  });
  if (rateLimited) return applyNoStoreHeaders(rateLimited, { varyCookie: true });
  if (!isSameOriginBrowserRequest(request)) {
    return applyNoStoreHeaders(NextResponse.json({ error: "Forbidden cross-origin request" }, { status: 403 }), { varyCookie: true });
  }

  const metric = beginRouteMetric(ROUTE_METRIC_KEY);
  const cacheKey = "latest";
  try {
    const parsedBody = await readBoundedJsonBody<ChatMessagePayload>(request, MAX_REQUEST_BODY_BYTES);
    if (!parsedBody.ok && parsedBody.reason === "too-large") {
      failRouteMetric(metric, 413);
      return applyNoStoreHeaders(NextResponse.json({ error: "Message payload too large" }, { status: 413 }), { varyCookie: true });
    }
    if (!parsedBody.ok && parsedBody.reason === "unsupported-content-type") {
      failRouteMetric(metric, 415);
      return applyNoStoreHeaders(NextResponse.json({ error: "Message payload must be JSON" }, { status: 415 }), { varyCookie: true });
    }
    const body = parsedBody.ok ? parsedBody.value : null;
    if (!body || typeof body !== "object") {
      failRouteMetric(metric, 400);
      return applyNoStoreHeaders(NextResponse.json({ error: "Invalid message payload" }, { status: 400 }), { varyCookie: true });
    }

    const text = typeof body.text === "string" ? body.text.trim() : "";
    const sender = normalizeChatAuthAddress(body.sender);

    if (!text) {
      failRouteMetric(metric, 400);
      return applyNoStoreHeaders(NextResponse.json({ error: "Message text is required" }, { status: 400 }), { varyCookie: true });
    }
    if (text.length > MAX_TEXT_LENGTH) {
      failRouteMetric(metric, 400);
      return applyNoStoreHeaders(NextResponse.json({ error: "Message text is too long" }, { status: 400 }), { varyCookie: true });
    }
    if (!sender) {
      failRouteMetric(metric, 400);
      return applyNoStoreHeaders(NextResponse.json({ error: "Invalid sender" }, { status: 400 }), { varyCookie: true });
    }

    const session = readChatSession(request);
    if (!session || session.address !== sender) {
      failRouteMetric(metric, 401);
      const response = applyNoStoreHeaders(NextResponse.json({ error: "Chat auth required" }, { status: 401 }), { varyCookie: true });
      clearChatSession(response);
      return response;
    }

    const senderName = typeof body.senderName === "string" ? body.senderName.trim() : null;
    if (senderName !== null && senderName.length > MAX_NAME_LENGTH) {
      failRouteMetric(metric, 400);
      return applyNoStoreHeaders(NextResponse.json({ error: "Sender name is too long" }, { status: 400 }), { varyCookie: true });
    }
    const senderAvatar = sanitizeChatAvatarValue(body.senderAvatar, MAX_AVATAR_LENGTH);
    const rawBadgeId = typeof body.senderBadgeId === "string" ? body.senderBadgeId.trim() : "";
    const senderBadgeId = VALID_BADGE_ID_RE.test(rawBadgeId) ? rawBadgeId : null;

    const message = insertChatMessage({
      sender,
      senderName,
      senderAvatar,
      text,
      timestamp: Date.now(),
    });
    if (senderBadgeId) {
      patchMetaJsonMap(CHAT_BADGES_META_KEY, { [sender]: senderBadgeId });
    }
    const responseMessage: ChatMessageWithBadge = senderBadgeId
      ? { ...message, senderBadgeId }
      : message;

    invalidateCachedChatMessages(cacheKey);

    finishRouteMetric(metric, 200);
    return applyNoStoreHeaders(NextResponse.json({ ok: true, message: responseMessage } satisfies ChatMessageWritePayload), { varyCookie: true });
  } catch (error) {
    logRouteError(ROUTE_METRIC_KEY, error, { method: "POST" });
    invalidateCachedChatMessages(cacheKey);
    failRouteMetric(metric, 500);
    return applyNoStoreHeaders(NextResponse.json({ error: "Internal error" }, { status: 500 }), { varyCookie: true });
  }
}

const CHAT_BOT_ANNOUNCED_EPOCH_META_KEY = "chat:bot:last-announced-epoch:v1";
const CHAT_BOT_SYNC_MIN_INTERVAL_MS = 10_000;
let lastBotSyncCheckedAt = 0;

function syncBotChatAnnouncements() {
  const now = Date.now();
  if (now - lastBotSyncCheckedAt < CHAT_BOT_SYNC_MIN_INTERVAL_MS) {
    return;
  }
  lastBotSyncCheckedAt = now;
  try {
    const epochs = getRecentEpochs(30);
    const epochKeys = Object.keys(epochs)
      .map((key) => Number.parseInt(key, 10))
      .filter((n) => Number.isSafeInteger(n) && n > 0)
      .sort((a, b) => a - b);
    if (epochKeys.length === 0) return;

    const latestEpoch = epochKeys[epochKeys.length - 1]!;
    const initialCursor = getMetaNumber(CHAT_BOT_ANNOUNCED_EPOCH_META_KEY);
    if (initialCursor !== null && Number.isSafeInteger(initialCursor) && latestEpoch <= initialCursor) {
      return;
    }

    runChatTransaction(() => {
      const storedCursor = getMetaNumber(CHAT_BOT_ANNOUNCED_EPOCH_META_KEY);
      const alreadyAnnouncedEpoch =
        storedCursor !== null && Number.isSafeInteger(storedCursor) && storedCursor >= 0
          ? storedCursor
          : Math.max(0, latestEpoch - 1);

      if (latestEpoch <= alreadyAnnouncedEpoch) {
        if (storedCursor === null) {
          setMetaNumber(CHAT_BOT_ANNOUNCED_EPOCH_META_KEY, latestEpoch);
        }
        return;
      }

      const recentEpochsSlice = epochKeys.slice(-25);
      const recentEpochsMap: typeof epochs = {};
      for (const ep of recentEpochsSlice) {
        const key = String(ep);
        if (epochs[key]) recentEpochsMap[key] = epochs[key];
      }
      const bets = getBetRowsByEpochs(recentEpochsSlice);
      const { messages, latestEpoch: nextCursor } = evaluateBotEpochAnnouncements({
        epochs: recentEpochsMap,
        bets,
        alreadyAnnouncedEpoch,
      });

      for (const item of messages) {
        insertChatMessage({
          sender: BOT_SENDER_ADDRESS,
          senderName: BOT_SENDER_NAME,
          senderAvatar: null,
          text: item.text,
          timestamp: item.timestamp,
        });
      }
      if (nextCursor > alreadyAnnouncedEpoch) {
        setMetaNumber(CHAT_BOT_ANNOUNCED_EPOCH_META_KEY, nextCursor);
      }
    });
  } catch {
    // Non-critical bot announcement failure must never block chat reads
  }
}

export async function GET(request: NextRequest) {
  const metric = beginRouteMetric(ROUTE_METRIC_KEY);
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-chat-messages-read",
    limit: 60,
    windowMs: 60_000,
  });
  if (rateLimited) {
    failRouteMetric(metric, 429);
    return applyNoStoreHeaders(rateLimited);
  }

  const cacheKey = "latest";
  const now = Date.now();
  const cached = chatMessagesRouteCache.getFresh(cacheKey, now);
  if (cached) {
    markRouteCacheHit(ROUTE_METRIC_KEY);
    finishRouteMetric(metric, 200);
    return jsonNoStore(cached);
  }
  const staleCache = chatMessagesRouteCache.getStale(cacheKey);

  try {
    const inflight = chatMessagesRouteCache.getInflight(cacheKey);
    const payload = inflight
      ? (markRouteInflightJoin(ROUTE_METRIC_KEY), await inflight)
      : await (() => {
          const { requestPromise } = startVersionedInflightBuild({
            cache: chatMessagesRouteCache,
            cacheKey,
            ttlMs: CHAT_MESSAGES_CACHE_MS,
            build: async () => {
              syncBotChatAnnouncements();
              const badgesMap = getMetaJsonMap(CHAT_BADGES_META_KEY);
              const messages: ChatMessageWithBadge[] = sortChatMessagesAsc(getChatMessages()).map((msg) => {
                const rawBadge = badgesMap[msg.sender.toLowerCase()];
                return typeof rawBadge === "string" && VALID_BADGE_ID_RE.test(rawBadge)
                  ? { ...msg, senderBadgeId: rawBadge }
                  : msg;
              });
              return { messages };
            },
            toPayload: (result) => result,
          });
          return requestPromise;
        })();

    finishRouteMetric(metric, 200);
    return jsonNoStore(payload);
  } catch (error) {
    logRouteError(ROUTE_METRIC_KEY, error, { method: "GET" });
    if (staleCache) {
      markRouteStaleServed(ROUTE_METRIC_KEY);
      finishRouteMetric(metric, 200);
      return jsonNoStore(staleCache);
    }
    failRouteMetric(metric, 500);
    return jsonNoStore({ messages: [], error: "Internal error" }, 500);
  }
}

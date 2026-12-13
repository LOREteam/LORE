import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createRouteCache } from "../_lib/routeCache";
import { logRouteError } from "../_lib/routeError";
import { applyNoStoreHeaders } from "../_lib/responseHeaders";
import { acquireResponseConcurrencySlot } from "../_lib/responseConcurrencyBudget";
import { getClientIdentity } from "../_lib/clientIdentity";
import { setLiveStreamSubscriberCount, touchOnlinePresence } from "../_lib/onlinePresence";
import { enforceSharedRateLimit } from "../_lib/sharedRateLimit";
import {
  getSharedLiveStatePayload,
  type LiveStatePayload,
} from "../live-state/shared";

export const dynamic = "force-dynamic";

const STREAM_POLL_INTERVAL_MS = 2_000;
const STREAM_HEARTBEAT_INTERVAL_MS = 15_000;
const STREAM_MAX_LIFETIME_MS = 5 * 60_000;
const SHARED_SNAPSHOT_TTL_MS = 1_500;
const SHARED_SNAPSHOT_CACHE_KEY = "sse-live-state";
const STREAM_GLOBAL_BUDGET_KEY = "api-live-stream-global";
const MAX_CONCURRENT_SSE_STREAMS_GLOBAL = 250;
const MAX_CONCURRENT_SSE_STREAMS_PER_CLIENT = 3;

type SerializedLiveFrame = {
  stateSignature: string;
  headBlock: string | null;
  frameBytes: Uint8Array;
  headFrameBytes: Uint8Array | null;
};

type StreamSubscriber = {
  lastStateSignature: string;
  lastHeadBlock: string | null;
  expiresAt: number;
  presenceKey: string;
  enqueue: (bytes: Uint8Array) => boolean;
  close: () => void;
};

const sharedEncoder = new TextEncoder();
const HEARTBEAT_FRAME_BYTES = sharedEncoder.encode(": heartbeat\n\n");
const sharedStreamCache = createRouteCache<SerializedLiveFrame>(2);
let sharedInflight: Promise<SerializedLiveFrame> | null = null;
const activeSubscribers = new Set<StreamSubscriber>();
let sharedPollTimer: ReturnType<typeof setInterval> | null = null;
let sharedHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
let sharedBroadcastInFlight = false;

function serializeLiveStateFrame(payload: LiveStatePayload): SerializedLiveFrame {
  const { fetchedAt: _fetchedAt, currentBlock, ...stableStateFields } = payload;
  void _fetchedAt;
  const stateSignature = createHash("sha256")
    .update(JSON.stringify(stableStateFields))
    .digest("base64url");
  const headBlock = currentBlock ?? null;
  const fullJson = JSON.stringify(payload);
  const frameBytes = sharedEncoder.encode(`event: live-state\ndata: ${fullJson}\n\n`);
  const headFrameBytes = headBlock !== null
    ? sharedEncoder.encode(
        `event: head\ndata: ${JSON.stringify({ currentBlock: headBlock, fetchedAt: payload.fetchedAt })}\n\n`,
      )
    : null;
  return { stateSignature, headBlock, frameBytes, headFrameBytes };
}

async function readSharedLiveFrame(): Promise<SerializedLiveFrame> {
  const now = Date.now();
  const cached = sharedStreamCache.getFresh(SHARED_SNAPSHOT_CACHE_KEY, now);
  if (cached) return cached;
  if (!sharedInflight) {
    sharedInflight = getSharedLiveStatePayload(SHARED_SNAPSHOT_TTL_MS)
      .then((payload) => {
        const frame = serializeLiveStateFrame(payload);
        sharedStreamCache.set(SHARED_SNAPSHOT_CACHE_KEY, frame, SHARED_SNAPSHOT_TTL_MS);
        return frame;
      })
      .finally(() => {
        sharedInflight = null;
      });
  }
  return sharedInflight;
}

function stopSharedBroadcasterIfIdle() {
  if (activeSubscribers.size > 0) return;
  if (sharedPollTimer) {
    clearInterval(sharedPollTimer);
    sharedPollTimer = null;
  }
  if (sharedHeartbeatTimer) {
    clearInterval(sharedHeartbeatTimer);
    sharedHeartbeatTimer = null;
  }
}

async function broadcastSharedSnapshot() {
  if (activeSubscribers.size === 0 || sharedBroadcastInFlight) return;
  sharedBroadcastInFlight = true;
  try {
    const frame = await readSharedLiveFrame();
    const now = Date.now();
    for (const subscriber of [...activeSubscribers]) {
      if (now >= subscriber.expiresAt) {
        subscriber.close();
        continue;
      }
      if (subscriber.lastStateSignature !== frame.stateSignature) {
        if (subscriber.enqueue(frame.frameBytes)) {
          subscriber.lastStateSignature = frame.stateSignature;
          subscriber.lastHeadBlock = frame.headBlock;
        }
      } else if (frame.headFrameBytes && subscriber.lastHeadBlock !== frame.headBlock) {
        if (subscriber.enqueue(frame.headFrameBytes)) {
          subscriber.lastHeadBlock = frame.headBlock;
        }
      }
    }
  } catch (err) {
    logRouteError("api/live-stream", err, { phase: "broadcast-snapshot" });
  } finally {
    sharedBroadcastInFlight = false;
    stopSharedBroadcasterIfIdle();
  }
}

function broadcastSharedHeartbeat() {
  if (activeSubscribers.size === 0) {
    stopSharedBroadcasterIfIdle();
    return;
  }
  const now = Date.now();
  for (const subscriber of [...activeSubscribers]) {
    if (now >= subscriber.expiresAt) {
      subscriber.close();
      continue;
    }
    if (subscriber.enqueue(HEARTBEAT_FRAME_BYTES)) {
      touchOnlinePresence(subscriber.presenceKey);
    }
  }
  stopSharedBroadcasterIfIdle();
}

function ensureSharedBroadcasterStarted() {
  if (!sharedPollTimer) {
    sharedPollTimer = setInterval(() => {
      void broadcastSharedSnapshot();
    }, STREAM_POLL_INTERVAL_MS);
  }
  if (!sharedHeartbeatTimer) {
    sharedHeartbeatTimer = setInterval(broadcastSharedHeartbeat, STREAM_HEARTBEAT_INTERVAL_MS);
  }
}

export async function GET(request: NextRequest) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-live-stream",
    limit: 60,
    windowMs: 60_000,
  });
  if (rateLimited) {
    return applyNoStoreHeaders(rateLimited);
  }

  const releaseGlobalSlot = acquireResponseConcurrencySlot(
    STREAM_GLOBAL_BUDGET_KEY,
    MAX_CONCURRENT_SSE_STREAMS_GLOBAL,
  );
  if (!releaseGlobalSlot) {
    return applyNoStoreHeaders(
      NextResponse.json(
        { error: "Live stream capacity is busy", retryAfter: 3 },
        { status: 503, headers: { "Retry-After": "3" } },
      ),
    );
  }

  const baseKey = getClientIdentity(request).key;
  const clientKey = `api-live-stream-client:${baseKey}`;
  const releaseClientSlot = acquireResponseConcurrencySlot(
    clientKey,
    MAX_CONCURRENT_SSE_STREAMS_PER_CLIENT,
  );
  if (!releaseClientSlot) {
    releaseGlobalSlot();
    return applyNoStoreHeaders(
      NextResponse.json(
        { error: "Too many concurrent live streams", retryAfter: 3 },
        { status: 429, headers: { "Retry-After": "3" } },
      ),
    );
  }

  let slotsReleased = false;
  const releaseSlots = () => {
    if (slotsReleased) return;
    slotsReleased = true;
    releaseClientSlot();
    releaseGlobalSlot();
  };

  let cleanup = releaseSlots;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let subscriber: StreamSubscriber | null = null;

      const closeStream = () => {
        if (closed) return;
        closed = true;
        request.signal.removeEventListener("abort", closeStream);
        if (subscriber) {
          activeSubscribers.delete(subscriber);
          setLiveStreamSubscriberCount(activeSubscribers.size);
          subscriber = null;
          stopSharedBroadcasterIfIdle();
        }
        releaseSlots();
        try {
          controller.close();
        } catch {
          // ignore already-closed controller
        }
      };

      const safeEnqueue = (bytes: Uint8Array): boolean => {
        if (closed || request.signal.aborted) {
          closeStream();
          return false;
        }
        try {
          controller.enqueue(bytes);
          return true;
        } catch {
          closeStream();
          return false;
        }
      };

      cleanup = closeStream;
      if (request.signal.aborted) {
        closeStream();
        return;
      }
      request.signal.addEventListener("abort", closeStream, { once: true });

      let initialStateSignature = "";
      let initialHeadBlock: string | null = null;
      try {
        const initialFrame = await readSharedLiveFrame();
        if (closed || request.signal.aborted) {
          closeStream();
          return;
        }
        if (!safeEnqueue(initialFrame.frameBytes)) {
          return;
        }
        initialStateSignature = initialFrame.stateSignature;
        initialHeadBlock = initialFrame.headBlock;
      } catch (err) {
        logRouteError("api/live-stream", err, { phase: "initial-snapshot" });
      }

      if (closed || request.signal.aborted) {
        closeStream();
        return;
      }

      subscriber = {
        lastStateSignature: initialStateSignature,
        lastHeadBlock: initialHeadBlock,
        expiresAt: Date.now() + STREAM_MAX_LIFETIME_MS,
        presenceKey: baseKey,
        enqueue: safeEnqueue,
        close: closeStream,
      };
      activeSubscribers.add(subscriber);
      setLiveStreamSubscriberCount(activeSubscribers.size);
      touchOnlinePresence(baseKey);
      ensureSharedBroadcasterStarted();
    },
    cancel() {
      cleanup();
    },
  });

  const response = applyNoStoreHeaders(
    new NextResponse(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "X-Accel-Buffering": "no",
      },
    }),
  );
  response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, no-transform");
  return response;
}

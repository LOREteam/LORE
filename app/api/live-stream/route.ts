import { NextRequest } from "next/server";
import { createRouteCache } from "../_lib/routeCache";
import { logRouteError } from "../_lib/routeError";
import { applyNoStoreHeaders } from "../_lib/responseHeaders";
import { enforceSharedRateLimit } from "../_lib/sharedRateLimit";
import {
  getLiveStatePayloadWithSnapshotFallback,
  type LiveStatePayload,
} from "../live-state/shared";

export const dynamic = "force-dynamic";

const STREAM_POLL_INTERVAL_MS = 2_000;
const STREAM_HEARTBEAT_INTERVAL_MS = 15_000;
const STREAM_MAX_LIFETIME_MS = 5 * 60_000;
const SHARED_SNAPSHOT_TTL_MS = 1_500;
const SHARED_SNAPSHOT_CACHE_KEY = "sse-live-state";

const sharedStreamCache = createRouteCache<LiveStatePayload>(2);
let sharedInflight: Promise<LiveStatePayload> | null = null;

async function readSharedLiveState(): Promise<LiveStatePayload> {
  const now = Date.now();
  const cached = sharedStreamCache.getFresh(SHARED_SNAPSHOT_CACHE_KEY, now);
  if (cached) return cached;
  if (!sharedInflight) {
    sharedInflight = getLiveStatePayloadWithSnapshotFallback()
      .then((payload) => {
        sharedStreamCache.set(SHARED_SNAPSHOT_CACHE_KEY, payload, SHARED_SNAPSHOT_TTL_MS);
        return payload;
      })
      .finally(() => {
        sharedInflight = null;
      });
  }
  return sharedInflight;
}

function getPayloadSignature(payload: LiveStatePayload): string {
  const { fetchedAt, ...rest } = payload;
  void fetchedAt;
  return JSON.stringify(rest);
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

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let lastSignature = "";
      let pollTimer: ReturnType<typeof setInterval> | null = null;
      let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
      let maxLifetimeTimer: ReturnType<typeof setTimeout> | null = null;

      const closeStream = () => {
        if (closed) return;
        closed = true;
        if (pollTimer) clearInterval(pollTimer);
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        if (maxLifetimeTimer) clearTimeout(maxLifetimeTimer);
        try {
          controller.close();
        } catch {
          // ignore already-closed controller
        }
      };

      cleanup = closeStream;
      request.signal.addEventListener("abort", closeStream, { once: true });

      const pushSnapshot = async (force = false) => {
        if (closed || request.signal.aborted) return;
        try {
          const payload = await readSharedLiveState();
          if (closed || request.signal.aborted) return;
          const signature = getPayloadSignature(payload);
          if (!force && signature === lastSignature) return;
          lastSignature = signature;
          controller.enqueue(
            encoder.encode(`event: live-state\ndata: ${JSON.stringify(payload)}\n\n`),
          );
        } catch (err) {
          logRouteError("api/live-stream", err, { phase: "push-snapshot" });
        }
      };

      await pushSnapshot(true);
      if (closed || request.signal.aborted) return;

      pollTimer = setInterval(() => {
        void pushSnapshot(false);
      }, STREAM_POLL_INTERVAL_MS);

      heartbeatTimer = setInterval(() => {
        if (closed || request.signal.aborted) return;
        try {
          controller.enqueue(encoder.encode(": heartbeat\n\n"));
        } catch {
          closeStream();
        }
      }, STREAM_HEARTBEAT_INTERVAL_MS);

      maxLifetimeTimer = setTimeout(closeStream, STREAM_MAX_LIFETIME_MS);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

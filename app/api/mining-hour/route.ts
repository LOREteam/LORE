import { NextRequest, NextResponse } from "next/server";
import { readAdminSession } from "../_lib/adminSession";
import { readBoundedJsonBody } from "../_lib/boundedJsonBody";
import { applyNoStoreHeaders } from "../_lib/responseHeaders";
import { createRouteCache } from "../_lib/routeCache";
import { logRouteError } from "../_lib/routeError";
import { enforceSharedRateLimit } from "../_lib/sharedRateLimit";
import { isSameOriginBrowserRequest } from "../_lib/trustedAuthOrigin";
import {
  getMiningHourStatus,
  MINING_HOUR_EPOCHS_META_KEY,
  MINING_HOUR_META_KEY,
  MINING_HOUR_WINDOWS_META_KEY,
  normalizeMiningHourConfig,
  normalizeMiningHourEpochIds,
  upsertMiningHourWindow,
  type MiningHourConfig,
} from "../../lib/miningHour";
import { getMetaJson, setMetaJson } from "../../../server/storage";

const MINING_HOUR_CACHE_TTL_MS = 3_000;
const MINING_HOUR_CACHE_KEY = "config";
const miningHourCache = createRouteCache<MiningHourConfig>(2);

interface MiningHourUpdateBody {
  action?: "save" | "start_now" | "disable";
  enabled?: boolean;
  title?: string;
  startsAtIso?: string;
  durationMinutes?: number;
  bonusNote?: string;
  epochIds?: Array<number | string>;
}

function readStoredMiningHourConfig(): MiningHourConfig {
  const cached = miningHourCache.getFresh(MINING_HOUR_CACHE_KEY, Date.now());
  if (cached) return cached;
  const stored = getMetaJson<MiningHourConfig>(MINING_HOUR_META_KEY);
  const normalized = normalizeMiningHourConfig(stored);
  miningHourCache.set(MINING_HOUR_CACHE_KEY, normalized, MINING_HOUR_CACHE_TTL_MS);
  return normalized;
}

export async function GET(request: NextRequest) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-mining-hour",
    limit: 120,
    windowMs: 60_000,
  });
  if (rateLimited) return applyNoStoreHeaders(rateLimited);

  const now = Date.now();
  try {
    const config = readStoredMiningHourConfig();
    return applyNoStoreHeaders(
      NextResponse.json({
        status: "ok",
        config,
        session: getMiningHourStatus(config, now),
      }),
    );
  } catch (error) {
    logRouteError("api/mining-hour", error, { phase: "read" });
    return applyNoStoreHeaders(
      NextResponse.json({ error: "Mining hour status is temporarily unavailable" }, { status: 503 }),
    );
  }
}

export async function POST(request: NextRequest) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-mining-hour-write",
    limit: 30,
    windowMs: 60_000,
  });
  if (rateLimited) return applyNoStoreHeaders(rateLimited, { varyCookie: true });

  let adminSession;
  try {
    adminSession = await readAdminSession(request, undefined, { throwOnStoreError: true });
  } catch {
    return applyNoStoreHeaders(
      NextResponse.json({ error: "Admin session store unavailable" }, { status: 503 }),
      { varyCookie: true },
    );
  }
  if (!adminSession) {
    return applyNoStoreHeaders(
      NextResponse.json({ error: "Admin auth required" }, { status: 401 }),
      { varyCookie: true },
    );
  }

  if (!isSameOriginBrowserRequest(request)) {
    return applyNoStoreHeaders(
      NextResponse.json({ error: "Forbidden cross-origin admin request" }, { status: 403 }),
      { varyCookie: true },
    );
  }

  const parsed = await readBoundedJsonBody<MiningHourUpdateBody>(request, 8_192);
  if (!parsed.ok) {
    const status =
      parsed.reason === "too-large" ? 413 : parsed.reason === "unsupported-content-type" ? 415 : 400;
    return applyNoStoreHeaders(
      NextResponse.json({ error: `Invalid mining hour payload (${parsed.reason})` }, { status }),
      { varyCookie: true },
    );
  }

  const body = parsed.value ?? {};
  const now = Date.now();
  try {
    const current = normalizeMiningHourConfig(getMetaJson<MiningHourConfig>(MINING_HOUR_META_KEY), now);

    let nextInput: Partial<MiningHourConfig>;
    if (body.action === "start_now") {
      nextInput = {
        ...current,
        enabled: true,
        title: body.title ?? current.title,
        bonusNote: body.bonusNote ?? current.bonusNote,
        durationMinutes: body.durationMinutes ?? current.durationMinutes,
        startsAtIso: new Date(now).toISOString(),
        updatedAt: now,
      };
    } else if (body.action === "disable") {
      nextInput = {
        ...current,
        enabled: false,
        updatedAt: now,
      };
    } else {
      nextInput = {
        ...current,
        enabled: body.enabled ?? current.enabled,
        title: body.title ?? current.title,
        startsAtIso: body.startsAtIso ?? current.startsAtIso,
        durationMinutes: body.durationMinutes ?? current.durationMinutes,
        bonusNote: body.bonusNote ?? current.bonusNote,
        updatedAt: now,
      };
    }

    const nextConfig = normalizeMiningHourConfig(nextInput, now);
    setMetaJson(MINING_HOUR_META_KEY, nextConfig);
    if (nextConfig.enabled) {
      const status = getMiningHourStatus(nextConfig, now);
      if (status.startsAtMs && status.endsAtMs) {
        const nextWindows = upsertMiningHourWindow(
          getMetaJson(MINING_HOUR_WINDOWS_META_KEY),
          { startsAtMs: status.startsAtMs, endsAtMs: status.endsAtMs },
        );
        setMetaJson(MINING_HOUR_WINDOWS_META_KEY, nextWindows);
      }
    }
    if (Array.isArray(body.epochIds) && body.epochIds.length > 0) {
      const mergedEpochs = normalizeMiningHourEpochIds([
        ...normalizeMiningHourEpochIds(getMetaJson(MINING_HOUR_EPOCHS_META_KEY)),
        ...normalizeMiningHourEpochIds(body.epochIds),
      ]);
      setMetaJson(MINING_HOUR_EPOCHS_META_KEY, mergedEpochs);
    }
    miningHourCache.set(MINING_HOUR_CACHE_KEY, nextConfig, MINING_HOUR_CACHE_TTL_MS);

    return applyNoStoreHeaders(
      NextResponse.json({
        status: "ok",
        config: nextConfig,
        session: getMiningHourStatus(nextConfig, now),
      }),
      { varyCookie: true },
    );
  } catch (error) {
    logRouteError("api/mining-hour", error, { phase: "write" });
    return applyNoStoreHeaders(
      NextResponse.json({ error: "Mining hour update failed" }, { status: 503 }),
      { varyCookie: true },
    );
  }
}

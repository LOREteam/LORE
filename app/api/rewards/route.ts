import { getAddress } from "viem";
import { applyNoStoreHeaders } from "../_lib/responseHeaders";
import { createRouteCache } from "../_lib/routeCache";
import {
  beginRouteMetric,
  failRouteMetric,
  finishRouteMetric,
  markRouteCacheHit,
  markRouteInflightJoin,
  markRouteStaleServed,
} from "../_lib/runtimeMetrics";
import { logRouteError } from "../_lib/routeError";
import { acquireResponseConcurrencySlot } from "../_lib/responseConcurrencyBudget";
import { enforceSharedRateLimit } from "../_lib/sharedRateLimit";
import { RewardRow, loadRewardMapsForUserEpochs } from "../_lib/rewardSummary";
import { readBoundedJsonBody } from "../_lib/boundedJsonBody";
import {
  buildPublicReadModelFailure,
  createPublicReadModelJsonResponse,
  parsePublicRewardsEpochs,
} from "../_lib/publicReadModelPolicy";
import { getPublicReadModelRevision } from "../../../server/storage";

type RewardsRequest = {
  user?: unknown;
  epochs?: unknown;
};

const MAX_REQUEST_BODY_BYTES = 16_384;
const REWARDS_ROUTE_CACHE_MS = 15_000;
const MAX_REWARDS_CACHE_ENTRIES = 200;
const REWARDS_CONCURRENCY_BUDGET_KEY = "api-rewards-build";
const MAX_CONCURRENT_REWARDS_BUILDS = 6;
const ROUTE_METRIC_KEY = "api/rewards";

type RewardsPayload = {
  rewards: Record<string, RewardRow>;
  error?: string;
};
const rewardsRouteCache = createRouteCache<RewardsPayload>(MAX_REWARDS_CACHE_ENTRIES);

function jsonNoStore(payload: RewardsPayload | { error: string }, status = 200) {
  return createPublicReadModelJsonResponse(payload, status);
}

async function buildRewardsPayload(user: string, epochs: number[]): Promise<RewardsPayload> {
  if (epochs.length === 0) {
    return { rewards: {} };
  }

  const { rewards } = await loadRewardMapsForUserEpochs(user, epochs);
  return { rewards };
}

export async function POST(request: Request) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-rewards",
    limit: 20,
    windowMs: 60_000,
  });
  if (rateLimited) return applyNoStoreHeaders(rateLimited);

  let staleCache: RewardsPayload | null = null;
  const metric = beginRouteMetric(ROUTE_METRIC_KEY);

  try {
    const parsedBody = await readBoundedJsonBody<RewardsRequest>(request, MAX_REQUEST_BODY_BYTES);
    if (!parsedBody.ok && parsedBody.reason === "too-large") {
      failRouteMetric(metric, 413);
      return jsonNoStore({ error: "Rewards payload too large" }, 413);
    }
    if (!parsedBody.ok && parsedBody.reason === "unsupported-content-type") {
      failRouteMetric(metric, 415);
      return jsonNoStore({ error: "Rewards payload must be JSON" }, 415);
    }
    const body = parsedBody.ok ? parsedBody.value : null;
    if (!body || typeof body !== "object") {
      failRouteMetric(metric, 400);
      return jsonNoStore({ error: "Invalid rewards payload" }, 400);
    }

    let user: `0x${string}`;
    try {
      user = getAddress(typeof body.user === "string" ? body.user : "").toLowerCase() as `0x${string}`;
    } catch {
      failRouteMetric(metric, 400);
      return jsonNoStore({ error: "Missing or invalid user" }, 400);
    }

    const parsedEpochs = parsePublicRewardsEpochs(body.epochs);
    if (!parsedEpochs.ok) {
      failRouteMetric(metric, 400);
      return jsonNoStore({ error: parsedEpochs.error }, 400);
    }
    const epochs = parsedEpochs.epochs;
    let readModelRevision = "0";
    try {
      readModelRevision = getPublicReadModelRevision();
    } catch {
      readModelRevision = `dirty-${Date.now()}`;
    }
    const cacheKey = `${readModelRevision}:${user}:${epochs.toSorted((a, b) => a - b).join(",")}`;
    const now = Date.now();
    const cached = rewardsRouteCache.getFresh(cacheKey, now);
    if (cached) {
      markRouteCacheHit(ROUTE_METRIC_KEY);
      finishRouteMetric(metric, 200);
      return jsonNoStore(cached);
    }
    staleCache = rewardsRouteCache.getStale(cacheKey);

    const inflight = rewardsRouteCache.getInflight(cacheKey);
    let payload: RewardsPayload;
    if (inflight) {
      markRouteInflightJoin(ROUTE_METRIC_KEY);
      payload = await inflight;
    } else {
      const releaseBuildSlot = acquireResponseConcurrencySlot(
        REWARDS_CONCURRENCY_BUDGET_KEY,
        MAX_CONCURRENT_REWARDS_BUILDS,
      );
      if (!releaseBuildSlot) {
        if (staleCache) {
          markRouteStaleServed(ROUTE_METRIC_KEY);
          finishRouteMetric(metric, 200);
          return jsonNoStore(staleCache);
        }
        failRouteMetric(metric, 503);
        const busyResponse = jsonNoStore({ error: "Rewards service is busy" }, 503);
        busyResponse.headers.set("Retry-After", "2");
        return busyResponse;
      }
      const writeVersion = rewardsRouteCache.beginWrite(cacheKey);
      const requestPromise: Promise<RewardsPayload> = buildRewardsPayload(user, epochs)
        .then((result) => {
          return rewardsRouteCache.setIfLatest(cacheKey, result, REWARDS_ROUTE_CACHE_MS, writeVersion);
        })
        .finally(() => {
          releaseBuildSlot();
          rewardsRouteCache.finishWrite(cacheKey, writeVersion);
          rewardsRouteCache.clearInflight(cacheKey, requestPromise);
        });
      payload = await rewardsRouteCache.setInflight(cacheKey, requestPromise);
    }

    finishRouteMetric(metric, 200);
    return jsonNoStore(payload);
  } catch (error) {
    logRouteError(ROUTE_METRIC_KEY, error);
    if (staleCache) {
      markRouteStaleServed(ROUTE_METRIC_KEY);
      finishRouteMetric(metric, 200);
      return jsonNoStore(staleCache);
    }
    failRouteMetric(metric, 500);
    return jsonNoStore(buildPublicReadModelFailure({ rewards: {} }), 500);
  }
}

import { NextRequest, NextResponse } from "next/server";
import { getAddress } from "viem";
import {
  getLeaderboardReadModel,
  getMetaJson,
  getPublicReadModelRevision,
  getRecentEpochs,
  getSeasonXpDataRevision,
} from "../../../server/storage";
import { getClientIdentity } from "../_lib/clientIdentity";
import { getCachedLineaPrice } from "../_lib/lineaPrice";
import { touchOnlineSessionPresence } from "../_lib/onlinePresence";
import { applyNoStoreHeaders } from "../_lib/responseHeaders";
import { getSharedSeasonXpBoard, type CachedSeasonXpBoard } from "../_lib/seasonXpBoardCache";
import { enforceSharedRateLimit } from "../_lib/sharedRateLimit";

export const dynamic = "force-dynamic";

const TELEMETRY_CACHE_TTL_MS = 45_000;
const LIVE_STATE_SNAPSHOT_META_KEY = "snapshot:live-state:v1";

interface CachedSidebarEpochStats {
  revision: string;
  builtAt: number;
  recentTiles: Array<{ epoch: string; tileId: number }>;
  coldestTile: { tileId: number; roundsAgo: number } | null;
  biggestWin: string | null;
  avgPool: number | null;
  maxPool: number | null;
}

interface SidebarTelemetrySnapshot extends CachedSidebarEpochStats {
  activeMiners: number;
  totalSeasonXp: number;
  userSummaryByWallet: CachedSeasonXpBoard["userSummaryByWallet"];
  surgeActiveRounds: number | null;
}

let cachedEpochStats: CachedSidebarEpochStats | null = null;
let epochStatsInflight: { revision: string; promise: Promise<CachedSidebarEpochStats | null> } | null = null;

function getSafePublicReadModelRevision(): string {
  try {
    return getPublicReadModelRevision();
  } catch {
    return "0";
  }
}

function parsePoolNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  if (/^\d{15,}$/.test(trimmed)) {
    try {
      return Number(BigInt(trimmed)) / 1e18;
    } catch {
      return 0;
    }
  }
  const num = Number.parseFloat(trimmed);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function readSurgeActiveRounds(): number | null {
  try {
    const snap = getMetaJson<{ payload?: { surgeActiveRounds?: string | null } }>(
      LIVE_STATE_SNAPSHOT_META_KEY,
    );
    const raw = snap?.payload?.surgeActiveRounds;
    if (!raw) return null;
    const parsed = Number.parseInt(String(raw), 10);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  } catch {
    return null;
  }
}

async function getSidebarEpochStats(
  now: number,
  revision = getSafePublicReadModelRevision(),
): Promise<CachedSidebarEpochStats> {
  if (
    cachedEpochStats &&
    cachedEpochStats.revision === revision &&
    now - cachedEpochStats.builtAt < TELEMETRY_CACHE_TTL_MS
  ) {
    return cachedEpochStats;
  }

  const epochs = await Promise.resolve().then(() => getRecentEpochs(200));
  const sortedEpochs = Object.entries(epochs)
    .map(([epoch, row]) => ({
      epoch,
      epochNum: Number.parseInt(epoch, 10),
      winningTile: row.winningTile,
      poolNum: parsePoolNumber(row.totalPool),
    }))
    .filter((entry) => Number.isSafeInteger(entry.epochNum) && entry.epochNum > 0)
    .sort((a, b) => b.epochNum - a.epochNum);

  const validTileEpochs = sortedEpochs.filter(
    (entry) => Number.isInteger(entry.winningTile) && entry.winningTile >= 1 && entry.winningTile <= 25,
  );

  const recentTiles = validTileEpochs.slice(0, 5).map(({ epoch, winningTile }) => ({
    epoch,
    tileId: winningTile,
  }));

  // Coldest tile: which tile (1..25) has waited the most resolved rounds since its last win
  let coldestTile: { tileId: number; roundsAgo: number } | null = null;
  if (validTileEpochs.length > 0) {
    const lastSeenIdx = new Map<number, number>();
    for (let i = 0; i < validTileEpochs.length; i += 1) {
      const tile = validTileEpochs[i]!.winningTile;
      if (!lastSeenIdx.has(tile)) {
        lastSeenIdx.set(tile, i);
        if (lastSeenIdx.size === 25) break;
      }
    }
    let bestTile = 1;
    let maxWait = -1;
    for (let tileId = 1; tileId <= 25; tileId += 1) {
      const wait = lastSeenIdx.has(tileId) ? lastSeenIdx.get(tileId)! : validTileEpochs.length;
      if (wait > maxWait) {
        maxWait = wait;
        bestTile = tileId;
      }
    }
    coldestTile = { tileId: bestTile, roundsAgo: maxWait };
  }

  // Avg & Max pool across funded epochs
  let poolSum = 0;
  let poolCount = 0;
  let maxPool = 0;
  for (const entry of sortedEpochs) {
    if (entry.poolNum > 0) {
      poolSum += entry.poolNum;
      poolCount += 1;
      if (entry.poolNum > maxPool) maxPool = entry.poolNum;
    }
  }
  const avgPool = poolCount > 0 ? poolSum / poolCount : null;

  // Biggest single win from leaderboard read model
  let biggestWin: string | null = null;
  try {
    const lb = getLeaderboardReadModel();
    const top = lb?.biggestSingleWin?.[0];
    if (top?.value && top.value !== "0") {
      biggestWin = top.value;
    }
  } catch {
    biggestWin = null;
  }

  cachedEpochStats = {
    revision,
    builtAt: now,
    recentTiles,
    coldestTile,
    biggestWin,
    avgPool,
    maxPool: maxPool > 0 ? maxPool : null,
  };
  return cachedEpochStats;
}

async function getSidebarTelemetry(): Promise<SidebarTelemetrySnapshot> {
  const now = Date.now();
  const revision = getSafePublicReadModelRevision();
  const currentInflight =
    epochStatsInflight && epochStatsInflight.revision === revision ? epochStatsInflight.promise : null;
  const epochStatsPromise =
    currentInflight ??
    (() => {
      const promise = getSidebarEpochStats(now, revision)
        .catch(() => (cachedEpochStats?.revision === revision ? cachedEpochStats : null))
        .finally(() => {
          if (epochStatsInflight?.promise === promise) {
            epochStatsInflight = null;
          }
        });
      epochStatsInflight = { revision, promise };
      return promise;
    })();
  const xpBoardPromise = getSharedSeasonXpBoard(getSeasonXpDataRevision(), now).catch(() => null);
  const [epochStats, xpBoard] = await Promise.all([epochStatsPromise, xpBoardPromise]);
  return {
    revision: epochStats?.revision ?? revision,
    builtAt: epochStats?.builtAt ?? now,
    recentTiles: epochStats?.recentTiles ?? [],
    coldestTile: epochStats?.coldestTile ?? null,
    biggestWin: epochStats?.biggestWin ?? null,
    avgPool: epochStats?.avgPool ?? null,
    maxPool: epochStats?.maxPool ?? null,
    activeMiners: xpBoard?.activeMiners ?? 0,
    totalSeasonXp: xpBoard?.totalXp ?? 0,
    userSummaryByWallet: xpBoard?.userSummaryByWallet ?? new Map(),
    surgeActiveRounds: readSurgeActiveRounds(),
  };
}

export async function GET(request: NextRequest) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-presence",
    limit: 60,
    windowMs: 60_000,
  });
  if (rateLimited) {
    return applyNoStoreHeaders(rateLimited);
  }

  const clientId = request.nextUrl.searchParams.get("sid")?.trim();
  const baseKey = getClientIdentity(request).key;
  const safeSid = clientId && /^[a-zA-Z0-9_-]{4,32}$/.test(clientId) ? clientId : null;
  const onlineCount = touchOnlineSessionPresence(baseKey, safeSid);

  const rawWallet = request.nextUrl.searchParams.get("wallet")?.trim() ?? "";
  let normalizedWallet: string | null = null;
  if (rawWallet) {
    try {
      normalizedWallet = getAddress(rawWallet).toLowerCase();
    } catch {
      normalizedWallet = null;
    }
  }

  const [price, telemetry] = await Promise.all([
    getCachedLineaPrice(1_200),
    getSidebarTelemetry().catch(() => null),
  ]);

  const userXpInfo = normalizedWallet && telemetry ? telemetry.userSummaryByWallet.get(normalizedWallet) ?? null : null;

  return applyNoStoreHeaders(
    NextResponse.json({
      onlineCount,
      lineaPriceUsd: price?.usd ?? null,
      lineaChange24h: price?.change24h ?? null,
      activeMiners: telemetry?.activeMiners ?? 0,
      totalSeasonXp: telemetry?.totalSeasonXp ?? 0,
      userXp: userXpInfo?.xp ?? null,
      userRank: userXpInfo?.rank ?? null,
      recentTiles: telemetry?.recentTiles ?? [],
      coldestTile: telemetry?.coldestTile ?? null,
      biggestWin: telemetry?.biggestWin ?? null,
      avgPool: telemetry?.avgPool ?? null,
      maxPool: telemetry?.maxPool ?? null,
      surgeActiveRounds: telemetry?.surgeActiveRounds ?? null,
      ts: Date.now(),
    }),
  );
}

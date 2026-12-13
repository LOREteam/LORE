import { NextRequest, NextResponse } from "next/server";
import { getAddress } from "viem";
import {
  getChatProfiles,
  getMetaJson,
  getPublicReadModelRevision,
  getSeasonXpDataRevision,
  pruneSeasonData,
  runInTransaction,
  setMetaJson,
} from "../../../server/storage";
import { sanitizePublicLeaderboardName } from "../_lib/publicReadModelPolicy";
import { readAdminSession } from "../_lib/adminSession";
import { readBoundedJsonBody } from "../_lib/boundedJsonBody";
import { applyNoStoreHeaders } from "../_lib/responseHeaders";
import { logRouteError } from "../_lib/routeError";
import { enforceSharedRateLimit } from "../_lib/sharedRateLimit";
import { isSameOriginBrowserRequest } from "../_lib/trustedAuthOrigin";
import {
  getSharedSeasonXpBoard,
  invalidateSharedSeasonXpBoardCache,
  type CachedSeasonXpBoard,
} from "../_lib/seasonXpBoardCache";
import { checkLineaPohAddress, getLineaPohConfig } from "../_lib/lineaPoh";
import {
  buildSeasonMerkleSnapshot,
  pruneSeasonMerkleHistory,
  SEASON_MERKLE_HISTORY_META_KEY,
  SEASON_MERKLE_META_KEY,
  SEASON_MERKLE_RETENTION_MS,
  upsertSeasonMerkleSnapshotHistory,
  type SeasonMerkleSnapshot,
  type SeasonXpUserSummary,
} from "../../lib/seasonXp";

export const dynamic = "force-dynamic";

async function resolveCachedUserSummary(
  board: CachedSeasonXpBoard,
  normalizedWallet: `0x${string}` | null,
  onFreshPohVerified?: () => Promise<CachedSeasonXpBoard | null>,
): Promise<{ userSummary: SeasonXpUserSummary | null; refreshedBoard: CachedSeasonXpBoard | null }> {
  if (!normalizedWallet) return { userSummary: null, refreshedBoard: null };
  const hit = board.userSummaryByWallet.get(normalizedWallet);
  const pohConfig = getLineaPohConfig();
  if (hit) {
    if (pohConfig.enabled && !hit.verifiedHuman) {
      const isVerifiedHuman = await checkLineaPohAddress(normalizedWallet, { config: pohConfig });
      if (isVerifiedHuman && onFreshPohVerified) {
        const rebuilt = await onFreshPohVerified();
        const rebuiltHit = rebuilt?.userSummaryByWallet.get(normalizedWallet);
        if (rebuilt && rebuiltHit) {
          return { userSummary: rebuiltHit, refreshedBoard: rebuilt };
        }
      }
    }
    return { userSummary: hit, refreshedBoard: null };
  }
  const isVerifiedHuman = pohConfig.enabled ? await checkLineaPohAddress(normalizedWallet, { config: pohConfig }) : false;
  return {
    userSummary: {
      address: normalizedWallet,
      xp: 0,
      rank: null,
      roundsPlayed: 0,
      wins: 0,
      rareHits: 0,
      streakDays: 0,
      streakMultiplier: 1.0,
      estSharePct: 0,
      ...(isVerifiedHuman ? { verifiedHuman: true, pohMultiplier: pohConfig.xpMultiplier } : {}),
    },
    refreshedBoard: null,
  };
}

function readRetainedMerkleSnapshots(now = Date.now()): SeasonMerkleSnapshot[] {
  const latest = getMetaJson<SeasonMerkleSnapshot>(SEASON_MERKLE_META_KEY);
  const history = getMetaJson<SeasonMerkleSnapshot[]>(SEASON_MERKLE_HISTORY_META_KEY);
  const combined: unknown[] = [];
  if (Array.isArray(history)) combined.push(...history);
  if (latest) combined.push(latest);
  return pruneSeasonMerkleHistory(combined, now, SEASON_MERKLE_RETENTION_MS);
}

export async function GET(request: NextRequest) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-season-xp",
    limit: 60,
    windowMs: 60_000,
  });
  if (rateLimited) return applyNoStoreHeaders(rateLimited);

  const rawWallet = request.nextUrl.searchParams.get("wallet")?.trim() ?? "";
  let normalizedWallet: `0x${string}` | null = null;
  if (rawWallet) {
    try {
      normalizedWallet = getAddress(rawWallet).toLowerCase() as `0x${string}`;
    } catch {
      return applyNoStoreHeaders(
        NextResponse.json({ error: "Invalid ?wallet=0x... address" }, { status: 400 }),
      );
    }
  }

  const now = Date.now();
  let board: CachedSeasonXpBoard;
  let retainedSnapshots: SeasonMerkleSnapshot[];
  try {
    getPublicReadModelRevision();
    board = await getSharedSeasonXpBoard(getSeasonXpDataRevision(), now);
    retainedSnapshots = readRetainedMerkleSnapshots(now);
  } catch (error) {
    logRouteError("api/season-xp", error, { phase: "read" });
    return applyNoStoreHeaders(
      NextResponse.json({ error: "Season XP data is temporarily unavailable" }, { status: 503 }),
    );
  }
  const snapshot = retainedSnapshots[0] ?? null;
  const userClaims = normalizedWallet
    ? retainedSnapshots
        .filter((entry) => Boolean(entry.allocations[normalizedWallet]))
        .map((entry) => ({
          week: entry.week,
          merkleRoot: entry.merkleRoot,
          totalBudgetWei: entry.totalBudgetWei,
          generatedAt: entry.generatedAt,
          amountWei: entry.allocations[normalizedWallet]!.amountWei,
          proof: entry.allocations[normalizedWallet]!.proof,
        }))
    : [];
  const userClaim = userClaims[0] ?? null;

  const { userSummary, refreshedBoard } = await resolveCachedUserSummary(
    board,
    normalizedWallet,
    async () => {
      invalidateSharedSeasonXpBoardCache();
      return getSharedSeasonXpBoard(getSeasonXpDataRevision(), Date.now(), { forceFresh: true });
    },
  );
  const effectiveBoard = refreshedBoard ?? board;

  const leaderboardAddresses = [...new Set(effectiveBoard.leaderboard.map((row) => row.address.toLowerCase()))];
  const chatProfiles = leaderboardAddresses.length > 0 ? getChatProfiles(leaderboardAddresses) : {};
  const enrichedLeaderboard = effectiveBoard.leaderboard.map((row) => {
    const profile = chatProfiles[row.address.toLowerCase()];
    const safeName = profile ? sanitizePublicLeaderboardName(profile.name) : undefined;
    return safeName ? { ...row, name: safeName } : row;
  });

  const payload = {
    status: "ok",
    totalXp: effectiveBoard.totalXp,
    activeMiners: effectiveBoard.activeMiners,
    leaderboard: enrichedLeaderboard,
    userSummary,
    poh: effectiveBoard.pohMetrics,
    merkleEpoch: snapshot
      ? {
          week: snapshot.week,
          merkleRoot: snapshot.merkleRoot,
          totalBudgetWei: snapshot.totalBudgetWei,
          generatedAt: snapshot.generatedAt,
        }
      : null,
    retainedMerkleWeeks: retainedSnapshots.map((entry) => entry.week),
    userClaim,
    userClaims,
  };

  return applyNoStoreHeaders(NextResponse.json(payload));
}

interface SeasonXpPostBody {
  action?: "publish" | "prune-season";
  week?: number;
  totalBudgetWei?: string;
  maxEpoch?: number;
}

export async function POST(request: NextRequest) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-season-xp-write",
    limit: 20,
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

  const parsed = await readBoundedJsonBody<SeasonXpPostBody>(request, 4_096);
  if (!parsed.ok) {
    const status =
      parsed.reason === "too-large" ? 413 : parsed.reason === "unsupported-content-type" ? 415 : 400;
    return applyNoStoreHeaders(
      NextResponse.json({ error: `Invalid payload (${parsed.reason})` }, { status }),
      { varyCookie: true },
    );
  }

  if (parsed.value?.action === "prune-season") {
    const maxEpoch = parsed.value.maxEpoch;
    if (maxEpoch !== undefined && (!Number.isSafeInteger(maxEpoch) || maxEpoch < 1)) {
      return applyNoStoreHeaders(
        NextResponse.json({ error: "Invalid maxEpoch" }, { status: 400 }),
        { varyCookie: true },
      );
    }
    try {
      const pruned = pruneSeasonData({ maxEpoch });
      invalidateSharedSeasonXpBoardCache();
      return applyNoStoreHeaders(
        NextResponse.json({
          status: "ok",
          action: "pruned",
          ...pruned,
        }),
        { varyCookie: true },
      );
    } catch (error) {
      logRouteError("api/season-xp", error, { phase: "prune" });
      return applyNoStoreHeaders(
        NextResponse.json({ error: "Season prune failed" }, { status: 503 }),
        { varyCookie: true },
      );
    }
  }

  const week = parsed.value?.week ?? 1;
  if (!Number.isSafeInteger(week) || week < 1) {
    return applyNoStoreHeaders(
      NextResponse.json({ error: "Invalid week number" }, { status: 400 }),
      { varyCookie: true },
    );
  }
  const rawBudget = parsed.value?.totalBudgetWei ?? "0";
  let budgetWei = 0n;
  try {
    budgetWei = /^\d+$/.test(rawBudget) ? BigInt(rawBudget) : 0n;
  } catch {
    budgetWei = 0n;
  }

  try {
    const now = Date.now();
    getPublicReadModelRevision();
    const board = await getSharedSeasonXpBoard(getSeasonXpDataRevision(), now, { forceFresh: true });
    const snapshot = buildSeasonMerkleSnapshot({
      week,
      miners: board.allMiners,
      totalBudgetWei: budgetWei,
      now,
    });
    if (!snapshot) {
      return applyNoStoreHeaders(
        NextResponse.json({ error: "Unable to build weekly Season XP Merkle snapshot" }, { status: 400 }),
        { varyCookie: true },
      );
    }

    const nextHistory = runInTransaction(() => {
      const existingHistory = getMetaJson<SeasonMerkleSnapshot[]>(SEASON_MERKLE_HISTORY_META_KEY);
      const existingLatest = getMetaJson<SeasonMerkleSnapshot>(SEASON_MERKLE_META_KEY);
      const baseHistory = Array.isArray(existingHistory)
        ? existingHistory
        : existingLatest
          ? [existingLatest]
          : [];
      const updatedHistory = upsertSeasonMerkleSnapshotHistory(baseHistory, snapshot, now, SEASON_MERKLE_RETENTION_MS);
      setMetaJson(SEASON_MERKLE_META_KEY, snapshot);
      setMetaJson(SEASON_MERKLE_HISTORY_META_KEY, updatedHistory);
      return updatedHistory;
    }, "season_xp_merkle_snapshot");
    invalidateSharedSeasonXpBoardCache();
    return applyNoStoreHeaders(
      NextResponse.json({
        status: "ok",
        week: snapshot.week,
        merkleRoot: snapshot.merkleRoot,
        totalBudgetWei: snapshot.totalBudgetWei,
        recipientsCount: Object.keys(snapshot.allocations).length,
        retainedMerkleSnapshots: nextHistory.length,
      }),
      { varyCookie: true },
    );
  } catch (error) {
    logRouteError("api/season-xp", error, { phase: "write" });
    return applyNoStoreHeaders(
      NextResponse.json({ error: "Season XP snapshot write failed" }, { status: 503 }),
      { varyCookie: true },
    );
  }
}

export async function DELETE(request: NextRequest) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-season-xp-write",
    limit: 20,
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

  const rawMaxEpoch = request.nextUrl.searchParams.get("maxEpoch");
  let maxEpoch: number | undefined;
  if (rawMaxEpoch !== null && rawMaxEpoch.trim() !== "") {
    const trimmedMax = rawMaxEpoch.trim();
    const parsedMax = /^[1-9]\d*$/.test(trimmedMax) ? Number(trimmedMax) : Number.NaN;
    if (!Number.isSafeInteger(parsedMax) || parsedMax < 1) {
      return applyNoStoreHeaders(
        NextResponse.json({ error: "Invalid maxEpoch query param" }, { status: 400 }),
        { varyCookie: true },
      );
    }
    maxEpoch = parsedMax;
  }

  try {
    const pruned = pruneSeasonData({ maxEpoch });
    invalidateSharedSeasonXpBoardCache();
    return applyNoStoreHeaders(
      NextResponse.json({
        status: "ok",
        action: "pruned",
        ...pruned,
      }),
      { varyCookie: true },
    );
  } catch (error) {
    logRouteError("api/season-xp", error, { phase: "delete-prune" });
    return applyNoStoreHeaders(
      NextResponse.json({ error: "Season prune failed" }, { status: 503 }),
      { varyCookie: true },
    );
  }
}

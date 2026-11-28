import { NextRequest, NextResponse } from "next/server";
import { getAddress } from "viem";
import {
  getBetRowsByEpochs,
  getEpochMap,
  getMetaJson,
  pruneSeasonData,
  setMetaJson,
} from "../../../server/storage";
import { readAdminSession } from "../_lib/adminSession";
import { readBoundedJsonBody } from "../_lib/boundedJsonBody";
import { applyNoStoreHeaders } from "../_lib/responseHeaders";
import { logRouteError } from "../_lib/routeError";
import { enforceSharedRateLimit } from "../_lib/sharedRateLimit";
import {
  MINING_HOUR_EPOCHS_META_KEY,
  normalizeMiningHourEpochIds,
} from "../../lib/miningHour";
import {
  buildSeasonMerkleSnapshot,
  computeSeasonXpBoard,
  pruneSeasonMerkleHistory,
  SEASON_MERKLE_HISTORY_META_KEY,
  SEASON_MERKLE_META_KEY,
  SEASON_MERKLE_RETENTION_MS,
  upsertSeasonMerkleSnapshotHistory,
  type SeasonMerkleSnapshot,
} from "../../lib/seasonXp";

export const dynamic = "force-dynamic";

function loadCurrentSeasonXpBoard(walletAddress: string | null) {
  const epochs = getEpochMap();
  const epochKeys = Object.keys(epochs)
    .map((key) => Number.parseInt(key, 10))
    .filter((n) => Number.isSafeInteger(n) && n > 0)
    .sort((a, b) => a - b);
  const bets = epochKeys.length > 0 ? getBetRowsByEpochs(epochKeys) : [];
  const miningHourEpochs = normalizeMiningHourEpochIds(getMetaJson(MINING_HOUR_EPOCHS_META_KEY));
  const miningHourEpochSet = new Set<string>(miningHourEpochs);
  return computeSeasonXpBoard({
    epochs,
    bets,
    targetAddress: walletAddress,
    miningHourEpochSet,
  });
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

  let board;
  let retainedSnapshots: SeasonMerkleSnapshot[];
  try {
    board = loadCurrentSeasonXpBoard(normalizedWallet);
    retainedSnapshots = readRetainedMerkleSnapshots(Date.now());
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

  return applyNoStoreHeaders(
    NextResponse.json({
      status: "ok",
      totalXp: board.totalXp,
      activeMiners: board.activeMiners,
      leaderboard: board.leaderboard,
      userSummary: board.userSummary,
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
    }),
  );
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

  if (!(await readAdminSession(request))) {
    return applyNoStoreHeaders(
      NextResponse.json({ error: "Admin auth required" }, { status: 401 }),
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
    const board = loadCurrentSeasonXpBoard(null);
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

    const existingHistory = getMetaJson<SeasonMerkleSnapshot[]>(SEASON_MERKLE_HISTORY_META_KEY);
    const existingLatest = getMetaJson<SeasonMerkleSnapshot>(SEASON_MERKLE_META_KEY);
    const baseHistory = Array.isArray(existingHistory)
      ? existingHistory
      : existingLatest
        ? [existingLatest]
        : [];
    const nextHistory = upsertSeasonMerkleSnapshotHistory(baseHistory, snapshot, now, SEASON_MERKLE_RETENTION_MS);

    setMetaJson(SEASON_MERKLE_META_KEY, snapshot);
    setMetaJson(SEASON_MERKLE_HISTORY_META_KEY, nextHistory);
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

  if (!(await readAdminSession(request))) {
    return applyNoStoreHeaders(
      NextResponse.json({ error: "Admin auth required" }, { status: 401 }),
      { varyCookie: true },
    );
  }

  const rawMaxEpoch = request.nextUrl.searchParams.get("maxEpoch");
  let maxEpoch: number | undefined;
  if (rawMaxEpoch !== null && rawMaxEpoch.trim() !== "") {
    const parsedMax = Number.parseInt(rawMaxEpoch.trim(), 10);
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

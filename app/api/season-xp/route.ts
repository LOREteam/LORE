import { NextRequest, NextResponse } from "next/server";
import { getAddress } from "viem";
import { getBetRowsByEpochs, getEpochMap, getMetaJson, setMetaJson } from "../../../server/storage";
import { readAdminSession } from "../_lib/adminSession";
import { readBoundedJsonBody } from "../_lib/boundedJsonBody";
import { applyNoStoreHeaders } from "../_lib/responseHeaders";
import { logRouteError } from "../_lib/routeError";
import { enforceSharedRateLimit } from "../_lib/sharedRateLimit";
import {
  buildSeasonMerkleSnapshot,
  computeSeasonXpBoard,
  SEASON_MERKLE_META_KEY,
  type SeasonMerkleSnapshot,
} from "../../lib/seasonXp";

export const dynamic = "force-dynamic";

function loadCurrentSeasonXpBoard(walletAddress: string | null) {
  const epochs = getEpochMap();
  const epochKeys = Object.keys(epochs)
    .map((key) => Number.parseInt(key, 10))
    .filter((n) => Number.isSafeInteger(n) && n > 0)
    .sort((a, b) => a - b)
    .slice(-500);
  const bets = epochKeys.length > 0 ? getBetRowsByEpochs(epochKeys) : [];
  return computeSeasonXpBoard({
    epochs,
    bets,
    targetAddress: walletAddress,
  });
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
  let snapshot: SeasonMerkleSnapshot | null;
  try {
    board = loadCurrentSeasonXpBoard(normalizedWallet);
    snapshot = getMetaJson<SeasonMerkleSnapshot>(SEASON_MERKLE_META_KEY);
  } catch (error) {
    logRouteError("api/season-xp", error, { phase: "read" });
    return applyNoStoreHeaders(
      NextResponse.json({ error: "Season XP data is temporarily unavailable" }, { status: 503 }),
    );
  }
  const userClaim =
    snapshot && normalizedWallet && snapshot.allocations[normalizedWallet]
      ? {
          week: snapshot.week,
          merkleRoot: snapshot.merkleRoot,
          amountWei: snapshot.allocations[normalizedWallet].amountWei,
          proof: snapshot.allocations[normalizedWallet].proof,
        }
      : null;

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
      userClaim,
    }),
  );
}

interface PublishSeasonBody {
  week?: number;
  totalBudgetWei?: string;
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

  const parsed = await readBoundedJsonBody<PublishSeasonBody>(request, 4_096);
  if (!parsed.ok) {
    const status =
      parsed.reason === "too-large" ? 413 : parsed.reason === "unsupported-content-type" ? 415 : 400;
    return applyNoStoreHeaders(
      NextResponse.json({ error: `Invalid payload (${parsed.reason})` }, { status }),
      { varyCookie: true },
    );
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
    const board = loadCurrentSeasonXpBoard(null);
    const snapshot = buildSeasonMerkleSnapshot({
      week,
      miners: board.leaderboard,
      totalBudgetWei: budgetWei,
    });
    if (!snapshot) {
      return applyNoStoreHeaders(
        NextResponse.json({ error: "Unable to build weekly Season XP Merkle snapshot" }, { status: 400 }),
        { varyCookie: true },
      );
    }

    setMetaJson(SEASON_MERKLE_META_KEY, snapshot);
    return applyNoStoreHeaders(
      NextResponse.json({
        status: "ok",
        week: snapshot.week,
        merkleRoot: snapshot.merkleRoot,
        totalBudgetWei: snapshot.totalBudgetWei,
        recipientsCount: Object.keys(snapshot.allocations).length,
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

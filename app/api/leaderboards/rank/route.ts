import { NextResponse } from "next/server";
import { applyNoStoreHeaders } from "../../_lib/responseHeaders";
import { enforceSharedRateLimit } from "../../_lib/sharedRateLimit";
import { logRouteError } from "../../_lib/routeError";
import { sanitizePublicLeaderboardName } from "../../_lib/publicReadModelPolicy";
import { getChatProfiles, getLeaderboardUserRanks } from "../../../../server/storage";
import type { LeaderboardEntry } from "../../../lib/types";

const WALLET_REGEX = /^0x[0-9a-fA-F]{40}$/;

function attachName(
  entry: LeaderboardEntry | null,
  safeName: string | null | undefined,
): LeaderboardEntry | null {
  if (!entry) return null;
  return safeName ? { ...entry, name: safeName } : entry;
}

export async function GET(request: Request) {
  const rateLimited = await enforceSharedRateLimit(request, {
    bucket: "api-leaderboards-rank",
    limit: 30,
    windowMs: 60_000,
  });
  if (rateLimited) return applyNoStoreHeaders(rateLimited);

  const url = new URL(request.url);
  const rawWallet = url.searchParams.get("wallet")?.trim() ?? "";
  if (!WALLET_REGEX.test(rawWallet)) {
    return applyNoStoreHeaders(
      NextResponse.json({ error: "Invalid wallet address" }, { status: 400 }),
    );
  }

  const wallet = rawWallet.toLowerCase();
  try {
    const rawRanks = getLeaderboardUserRanks(wallet);
    if (!rawRanks) {
      return applyNoStoreHeaders(
        NextResponse.json({
          wallet,
          ranks: {
            biggestSingleWin: null,
            luckiest: null,
            oneTileWonder: null,
            mostWins: null,
            whales: null,
            underdog: null,
          },
        }),
      );
    }

    const profiles = getChatProfiles([wallet]);
    const safeName = sanitizePublicLeaderboardName(profiles[wallet]?.name);

    return applyNoStoreHeaders(
      NextResponse.json({
        wallet,
        ranks: {
          biggestSingleWin: attachName(rawRanks.biggestSingleWin, safeName),
          luckiest: attachName(rawRanks.luckiest, safeName),
          oneTileWonder: attachName(rawRanks.oneTileWonder, safeName),
          mostWins: attachName(rawRanks.mostWins, safeName),
          whales: attachName(rawRanks.whales, safeName),
          underdog: attachName(rawRanks.underdog, safeName),
        },
      }),
    );
  } catch (error) {
    logRouteError("api/leaderboards/rank", error);
    return applyNoStoreHeaders(
      NextResponse.json({ error: "User leaderboard rank is temporarily unavailable" }, { status: 500 }),
    );
  }
}

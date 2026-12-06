import {
  getBetRowsByEpochs,
  getEpochMap,
  getMetaJson,
} from "../../../server/storage";
import { createRouteCache } from "./routeCache";
import { MINING_HOUR_EPOCHS_META_KEY, normalizeMiningHourEpochIds } from "../../lib/miningHour";
import {
  computeSeasonXpBoard,
  type SeasonXpMinerSummary,
  type SeasonXpUserSummary,
} from "../../lib/seasonXp";

const SEASON_XP_BOARD_CACHE_MS = 5 * 60_000;
const SEASON_XP_BOARD_SWR_MIN_INTERVAL_MS = 30_000;
const SEASON_XP_EPOCH_BATCH_SIZE = 200;

export type CachedSeasonXpBoard = {
  totalXp: number;
  activeMiners: number;
  leaderboard: SeasonXpMinerSummary[];
  allMiners: SeasonXpMinerSummary[];
  userSummaryByWallet: Map<string, SeasonXpUserSummary>;
};

const seasonXpBoardCache = createRouteCache<CachedSeasonXpBoard>(8);
const seasonXpBoardInflight = new Map<string, Promise<CachedSeasonXpBoard>>();
let seasonXpCacheGeneration = 0;
let lastSeasonXpBoardEntry: { entry: CachedSeasonXpBoard; builtAt: number; generation: number } | null = null;
let backgroundRefreshKey: string | null = null;

function yieldEventLoop() {
  return new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

async function computeSharedSeasonXpBoardAsync(): Promise<CachedSeasonXpBoard> {
  const epochs = getEpochMap();
  const epochKeys = Object.keys(epochs)
    .map((key) => Number.parseInt(key, 10))
    .filter((n) => Number.isSafeInteger(n) && n > 0)
    .sort((a, b) => a - b);
  await yieldEventLoop();

  const bets: ReturnType<typeof getBetRowsByEpochs> = [];
  for (let offset = 0; offset < epochKeys.length; offset += SEASON_XP_EPOCH_BATCH_SIZE) {
    const batch = epochKeys.slice(offset, offset + SEASON_XP_EPOCH_BATCH_SIZE);
    bets.push(...getBetRowsByEpochs(batch));
    if (offset + SEASON_XP_EPOCH_BATCH_SIZE < epochKeys.length) {
      await yieldEventLoop();
    }
  }
  const miningHourEpochs = normalizeMiningHourEpochIds(getMetaJson(MINING_HOUR_EPOCHS_META_KEY));
  const miningHourEpochSet = new Set<string>(miningHourEpochs);
  await yieldEventLoop();

  const computed = computeSeasonXpBoard({
    epochs,
    bets,
    targetAddress: null,
    miningHourEpochSet,
  });

  const userSummaryByWallet = new Map<string, SeasonXpUserSummary>();
  for (const miner of computed.allMiners) {
    userSummaryByWallet.set(miner.address.toLowerCase(), { ...miner, rank: miner.rank });
  }

  return {
    totalXp: computed.totalXp,
    activeMiners: computed.activeMiners,
    leaderboard: computed.leaderboard,
    allMiners: computed.allMiners,
    userSummaryByWallet,
  };
}

export async function getSharedSeasonXpBoard(
  revision: string,
  now = Date.now(),
  options: { forceFresh?: boolean } = {},
): Promise<CachedSeasonXpBoard> {
  const boardCacheKey = `${seasonXpCacheGeneration}:${revision}`;
  const cachedBoard = seasonXpBoardCache.getFresh(boardCacheKey, now);
  if (cachedBoard) return cachedBoard;
  const inflight = seasonXpBoardInflight.get(boardCacheKey);
  if (inflight) return inflight;

  if (
    !options.forceFresh &&
    lastSeasonXpBoardEntry &&
    lastSeasonXpBoardEntry.generation === seasonXpCacheGeneration &&
    now - lastSeasonXpBoardEntry.builtAt < SEASON_XP_BOARD_SWR_MIN_INTERVAL_MS
  ) {
    if (backgroundRefreshKey !== boardCacheKey) {
      backgroundRefreshKey = boardCacheKey;
      const bgGen = seasonXpCacheGeneration;
      void computeSharedSeasonXpBoardAsync()
        .then((entry) => {
          if (bgGen === seasonXpCacheGeneration) {
            seasonXpBoardCache.set(boardCacheKey, entry, SEASON_XP_BOARD_CACHE_MS);
            lastSeasonXpBoardEntry = { entry, builtAt: Date.now(), generation: bgGen };
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (backgroundRefreshKey === boardCacheKey) {
            backgroundRefreshKey = null;
          }
        });
    }
    return lastSeasonXpBoardEntry.entry;
  }

  const expectedGen = seasonXpCacheGeneration;
  const task = (async () => {
    const entry = await computeSharedSeasonXpBoardAsync();
    if (expectedGen === seasonXpCacheGeneration) {
      seasonXpBoardCache.set(boardCacheKey, entry, SEASON_XP_BOARD_CACHE_MS);
      lastSeasonXpBoardEntry = { entry, builtAt: Date.now(), generation: expectedGen };
    }
    return entry;
  })();

  seasonXpBoardInflight.set(boardCacheKey, task);
  try {
    return await task;
  } finally {
    if (seasonXpBoardInflight.get(boardCacheKey) === task) {
      seasonXpBoardInflight.delete(boardCacheKey);
    }
  }
}

export function invalidateSharedSeasonXpBoardCache(): void {
  seasonXpCacheGeneration += 1;
  lastSeasonXpBoardEntry = null;
  backgroundRefreshKey = null;
}

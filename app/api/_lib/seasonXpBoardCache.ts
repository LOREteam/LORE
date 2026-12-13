import {
  getBetCountsByEpoch,
  getBetRowsByEpochs,
  getEpochMap,
  getMetaJson,
  getMetaNumber,
  type BetStorageRow,
} from "../../../server/storage";
import { createRouteCache } from "./routeCache";
import { getLineaPohConfig, resolveLineaPohStatuses } from "./lineaPoh";
import { MINING_HOUR_EPOCHS_META_KEY, normalizeMiningHourEpochIds } from "../../lib/miningHour";
import {
  scoreSeasonXpFromEpochSummaries,
  summarizeSeasonXpEpoch,
  type SeasonXpEpochSummary,
  type SeasonXpMinerSummary,
  type SeasonXpPohMetrics,
  type SeasonXpUserSummary,
} from "../../lib/seasonXp";

const SEASON_XP_BOARD_CACHE_MS = 5 * 60_000;
const SEASON_XP_BOARD_SWR_MIN_INTERVAL_MS = 30_000;
const SEASON_XP_EPOCH_BATCH_SIZE = 200;
const MAX_RESOLVED_EPOCH_XP_CACHE_ENTRIES = 20_000;
export const SEASON_START_EPOCH_META_KEY = "season:current-start-epoch:v1";

function getConfiguredSeasonStartEpoch(): number {
  const raw = getMetaNumber(SEASON_START_EPOCH_META_KEY);
  return raw !== null && Number.isSafeInteger(raw) && raw > 0 ? raw : 1;
}

export type CachedSeasonXpBoard = {
  totalXp: number;
  activeMiners: number;
  leaderboard: SeasonXpMinerSummary[];
  allMiners: SeasonXpMinerSummary[];
  userSummaryByWallet: Map<string, SeasonXpUserSummary>;
  pohMetrics: SeasonXpPohMetrics;
};

const seasonXpBoardCache = createRouteCache<CachedSeasonXpBoard>(8);
const seasonXpBoardInflight = new Map<string, Promise<CachedSeasonXpBoard>>();
const resolvedEpochXpCache = new Map<string, { fingerprint: string; summary: SeasonXpEpochSummary }>();

function rememberResolvedEpochXp(epochKey: string, entry: { fingerprint: string; summary: SeasonXpEpochSummary }) {
  if (resolvedEpochXpCache.has(epochKey)) {
    resolvedEpochXpCache.delete(epochKey);
  }
  resolvedEpochXpCache.set(epochKey, entry);
  while (resolvedEpochXpCache.size > MAX_RESOLVED_EPOCH_XP_CACHE_ENTRIES) {
    const oldestKey = resolvedEpochXpCache.keys().next().value;
    if (oldestKey === undefined) break;
    resolvedEpochXpCache.delete(oldestKey);
  }
}
let seasonXpCacheGeneration = 0;
let lastSeasonXpBoardEntry: {
  entry: CachedSeasonXpBoard;
  builtAt: number;
  generation: number;
  seasonStartEpoch: number;
  pohSignature: string;
} | null = null;
let backgroundRefreshKey: string | null = null;

function yieldEventLoop() {
  return new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

async function computeSharedSeasonXpBoardAsync(seasonStartEpoch: number): Promise<CachedSeasonXpBoard> {
  const epochs = getEpochMap();
  const betCountsByEpoch = getBetCountsByEpoch();
  for (const cachedEpochKey of resolvedEpochXpCache.keys()) {
    if (!(cachedEpochKey in epochs)) {
      resolvedEpochXpCache.delete(cachedEpochKey);
    }
  }

  const epochKeys = Object.keys(epochs)
    .map((key) => Number.parseInt(key, 10))
    .filter((n) => Number.isSafeInteger(n) && n >= seasonStartEpoch)
    .sort((a, b) => a - b);

  const epochSummaries: SeasonXpEpochSummary[] = [];
  const dirtyEpochNums: number[] = [];
  const resolvedFingerprintByKey = new Map<string, string>();

  for (const epochNum of epochKeys) {
    const epochKey = String(epochNum);
    const betCount = betCountsByEpoch.get(epochKey) ?? 0;
    if (betCount <= 0) continue;

    const epochRow = epochs[epochKey];
    if (epochRow && Number.isSafeInteger(epochRow.winningTile) && epochRow.winningTile >= 1) {
      const fingerprint = `${epochRow.winningTile}|${epochRow.rewardPool ?? ""}|${epochRow.totalPool ?? ""}|${epochRow.resolvedBlock ?? ""}|${betCount}`;
      const cached = resolvedEpochXpCache.get(epochKey);
      if (cached && cached.fingerprint === fingerprint) {
        epochSummaries.push(cached.summary);
        continue;
      }
      resolvedFingerprintByKey.set(epochKey, fingerprint);
    }
    dirtyEpochNums.push(epochNum);
  }
  await yieldEventLoop();

  for (let offset = 0; offset < dirtyEpochNums.length; offset += SEASON_XP_EPOCH_BATCH_SIZE) {
    const batch = dirtyEpochNums.slice(offset, offset + SEASON_XP_EPOCH_BATCH_SIZE);
    const batchBets = getBetRowsByEpochs(batch);
    const betsByEpoch = new Map<string, BetStorageRow[]>();
    for (const bet of batchBets) {
      let list = betsByEpoch.get(bet.epoch);
      if (!list) {
        list = [];
        betsByEpoch.set(bet.epoch, list);
      }
      list.push(bet);
    }
    for (const epochNum of batch) {
      const epochKey = String(epochNum);
      const epochBets = betsByEpoch.get(epochKey);
      if (!epochBets || epochBets.length === 0) continue;
      const summary = summarizeSeasonXpEpoch(epochKey, epochs[epochKey], epochBets);
      epochSummaries.push(summary);
      const fingerprint = resolvedFingerprintByKey.get(epochKey);
      if (fingerprint) {
        rememberResolvedEpochXp(epochKey, { fingerprint, summary });
      }
    }
    if (offset + SEASON_XP_EPOCH_BATCH_SIZE < dirtyEpochNums.length) {
      await yieldEventLoop();
    }
  }

  const miningHourEpochs = normalizeMiningHourEpochIds(getMetaJson(MINING_HOUR_EPOCHS_META_KEY));
  const miningHourEpochSet = new Set<string>(miningHourEpochs);
  await yieldEventLoop();

  const pohConfig = getLineaPohConfig();
  let verifiedHumanAddresses: ReadonlySet<string> | undefined;
  if (pohConfig.enabled) {
    const uniqueMinerAddresses = new Set<string>();
    for (const summary of epochSummaries) {
      for (const contribution of summary.users.values()) {
        uniqueMinerAddresses.add(contribution.address);
      }
    }
    verifiedHumanAddresses = await resolveLineaPohStatuses([...uniqueMinerAddresses], { config: pohConfig });
  }

  const computed = scoreSeasonXpFromEpochSummaries({
    epochs,
    epochSummaries,
    targetAddress: null,
    miningHourEpochSet,
    verifiedHumanAddresses,
    pohEnabled: pohConfig.enabled,
    pohXpMultiplier: pohConfig.xpMultiplier,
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
    pohMetrics: computed.pohMetrics,
  };
}

export async function getSharedSeasonXpBoard(
  revision: string,
  now = Date.now(),
  options: { forceFresh?: boolean } = {},
): Promise<CachedSeasonXpBoard> {
  const seasonStartEpoch = getConfiguredSeasonStartEpoch();
  const pohConfig = getLineaPohConfig();
  const pohSignature = pohConfig.enabled ? `on:${pohConfig.xpMultiplier}:${pohConfig.apiBaseUrl ?? ""}` : "off";
  const boardCacheKey = `${seasonXpCacheGeneration}:${seasonStartEpoch}:${pohSignature}:${revision}`;
  const cachedBoard = seasonXpBoardCache.getFresh(boardCacheKey, now);
  if (cachedBoard) return cachedBoard;
  const inflight = seasonXpBoardInflight.get(boardCacheKey);
  if (inflight) return inflight;

  if (
    !options.forceFresh &&
    lastSeasonXpBoardEntry &&
    lastSeasonXpBoardEntry.generation === seasonXpCacheGeneration &&
    lastSeasonXpBoardEntry.seasonStartEpoch === seasonStartEpoch &&
    lastSeasonXpBoardEntry.pohSignature === pohSignature &&
    now - lastSeasonXpBoardEntry.builtAt < SEASON_XP_BOARD_SWR_MIN_INTERVAL_MS
  ) {
    if (backgroundRefreshKey !== boardCacheKey) {
      backgroundRefreshKey = boardCacheKey;
      const bgGen = seasonXpCacheGeneration;
      void computeSharedSeasonXpBoardAsync(seasonStartEpoch)
        .then((entry) => {
          if (bgGen === seasonXpCacheGeneration) {
            seasonXpBoardCache.set(boardCacheKey, entry, SEASON_XP_BOARD_CACHE_MS);
            lastSeasonXpBoardEntry = { entry, builtAt: Date.now(), generation: bgGen, seasonStartEpoch, pohSignature };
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
    const entry = await computeSharedSeasonXpBoardAsync(seasonStartEpoch);
    if (expectedGen === seasonXpCacheGeneration) {
      seasonXpBoardCache.set(boardCacheKey, entry, SEASON_XP_BOARD_CACHE_MS);
      lastSeasonXpBoardEntry = { entry, builtAt: Date.now(), generation: expectedGen, seasonStartEpoch, pohSignature };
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
  resolvedEpochXpCache.clear();
}

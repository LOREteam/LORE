import {
  getBetCountsByEpoch,
  getBetRowsByEpochs,
  getEpochMap,
  getMetaJson,
  getMetaNumber,
  type BetStorageRow,
} from "../../../server/storage";
import { createRouteCache } from "./routeCache";
import { publicClient } from "./dataBridge";
import { getLineaPohConfig, resolveLineaPohStatuses } from "./lineaPoh";
import { MINING_HOUR_EPOCHS_META_KEY, normalizeMiningHourEpochIds } from "../../lib/miningHour";
import {
  scoreSeasonXpFromEpochSummaries,
  summarizeSeasonXpEpoch,
  type BlockTimestampSample,
  type SeasonXpEpochSummary,
  type SeasonXpMinerSummary,
  type SeasonXpPohMetrics,
  type SeasonXpUserSummary,
} from "../../lib/seasonXp";

const SEASON_XP_BOARD_CACHE_MS = 5 * 60_000;
const SEASON_XP_BOARD_SWR_MIN_INTERVAL_MS = 30_000;
const SEASON_XP_EPOCH_BATCH_SIZE = 200;
const MAX_RESOLVED_EPOCH_XP_CACHE_ENTRIES = 20_000;
const MAX_BLOCK_TIMESTAMP_SAMPLES = 24;
const MAX_CACHED_BLOCK_TIMESTAMPS = 5_000;
const BLOCK_TIMESTAMP_RPC_TIMEOUT_MS = 1_500;
const BLOCK_TIMESTAMP_FAILURE_COOLDOWN_MS = 60_000;
const MIN_REAL_CHAIN_BLOCK_FOR_TIMESTAMP_RPC = 1_000_000;
export const SEASON_START_EPOCH_META_KEY = "season:current-start-epoch:v1";

const blockTimestampCache = new Map<number, number>();
let blockTimestampRpcCooldownUntil = 0;

function rememberBlockTimestamp(blockNumber: number, timestampSec: number) {
  if (!Number.isSafeInteger(blockNumber) || blockNumber <= 0 || !Number.isFinite(timestampSec) || timestampSec <= 0) {
    return;
  }
  if (blockTimestampCache.has(blockNumber)) {
    blockTimestampCache.delete(blockNumber);
  }
  blockTimestampCache.set(blockNumber, timestampSec);
  while (blockTimestampCache.size > MAX_CACHED_BLOCK_TIMESTAMPS) {
    const oldestKey = blockTimestampCache.keys().next().value;
    if (oldestKey === undefined) break;
    blockTimestampCache.delete(oldestKey);
  }
}

async function fetchBlockTimestampDefault(blockNumber: number): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const blockPromise = publicClient.getBlock({ blockNumber: BigInt(blockNumber) });
    const timeoutPromise = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), BLOCK_TIMESTAMP_RPC_TIMEOUT_MS);
    });
    const block = await Promise.race([blockPromise, timeoutPromise]);
    if (!block || typeof block.timestamp !== "bigint") return null;
    const ts = Number(block.timestamp);
    return Number.isFinite(ts) && ts > 0 ? ts : null;
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function resolveBoardBlockTimestamps(
  epochSummaries: readonly SeasonXpEpochSummary[],
  customResolver?: (blockNumber: number) => Promise<number | null>,
): Promise<{ blockTimestamps: Map<number, number>; timestampSamples: BlockTimestampSample[] }> {
  const anchorSet = new Set<number>();
  let maxBlock = 0;
  for (const summary of epochSummaries) {
    if (summary.resolvedBlockNumber !== null && summary.resolvedBlockNumber > 0) {
      anchorSet.add(summary.resolvedBlockNumber);
      if (summary.resolvedBlockNumber > maxBlock) maxBlock = summary.resolvedBlockNumber;
    }
    for (const contrib of summary.users.values()) {
      if (contrib.minBlockNumber !== null && contrib.minBlockNumber > 0) {
        anchorSet.add(contrib.minBlockNumber);
        if (contrib.minBlockNumber > maxBlock) maxBlock = contrib.minBlockNumber;
      }
    }
  }

  const blockTimestamps = new Map<number, number>();
  const timestampSamples: BlockTimestampSample[] = [];
  if (anchorSet.size === 0) {
    return { blockTimestamps, timestampSamples };
  }

  const sortedAnchors = [...anchorSet].sort((a, b) => a - b);
  const selectedAnchors: number[] = [];
  if (customResolver) {
    selectedAnchors.push(...sortedAnchors);
  } else if (sortedAnchors.length <= MAX_BLOCK_TIMESTAMP_SAMPLES) {
    selectedAnchors.push(...sortedAnchors);
  } else {
    for (let i = 0; i < MAX_BLOCK_TIMESTAMP_SAMPLES; i += 1) {
      const idx = Math.round((i / (MAX_BLOCK_TIMESTAMP_SAMPLES - 1)) * (sortedAnchors.length - 1));
      const candidate = sortedAnchors[idx]!;
      if (selectedAnchors[selectedAnchors.length - 1] !== candidate) {
        selectedAnchors.push(candidate);
      }
    }
  }

  const shouldQueryRpc = Boolean(customResolver) || (
    maxBlock >= MIN_REAL_CHAIN_BLOCK_FOR_TIMESTAMP_RPC &&
    Date.now() >= blockTimestampRpcCooldownUntil
  );

  const missingToFetch: number[] = [];
  for (const blockNumber of sortedAnchors) {
    if (customResolver) break;
    const cached = blockTimestampCache.get(blockNumber);
    if (cached !== undefined) {
      blockTimestamps.set(blockNumber, cached);
    }
  }
  for (const blockNumber of selectedAnchors) {
    const cached = customResolver ? undefined : blockTimestampCache.get(blockNumber);
    if (cached !== undefined) {
      timestampSamples.push({ blockNumber, timestampSec: cached });
    } else if (shouldQueryRpc) {
      missingToFetch.push(blockNumber);
    }
  }

  if (missingToFetch.length > 0) {
    const resolver = customResolver ?? fetchBlockTimestampDefault;
    let successes = 0;
    const settled = await Promise.allSettled(
      missingToFetch.map(async (blockNumber) => ({
        blockNumber,
        timestampSec: await resolver(blockNumber),
      })),
    );
    for (const outcome of settled) {
      if (outcome.status === "fulfilled" && outcome.value.timestampSec !== null) {
        const { blockNumber, timestampSec } = outcome.value;
        successes += 1;
        if (!customResolver) {
          rememberBlockTimestamp(blockNumber, timestampSec);
        }
        blockTimestamps.set(blockNumber, timestampSec);
        timestampSamples.push({ blockNumber, timestampSec });
      }
    }
    if (!customResolver && successes === 0) {
      blockTimestampRpcCooldownUntil = Date.now() + BLOCK_TIMESTAMP_FAILURE_COOLDOWN_MS;
    }
  }

  timestampSamples.sort((a, b) => a.blockNumber - b.blockNumber);
  return { blockTimestamps, timestampSamples };
}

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

async function computeSharedSeasonXpBoardAsync(
  seasonStartEpoch: number,
  options: { resolveBlockTimestamp?: (blockNumber: number) => Promise<number | null> } = {},
): Promise<CachedSeasonXpBoard> {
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

  const { blockTimestamps, timestampSamples } = await resolveBoardBlockTimestamps(
    epochSummaries,
    options.resolveBlockTimestamp,
  );

  const pohConfig = getLineaPohConfig();
  let verifiedHumanAddresses: ReadonlySet<string> | undefined;
  if (pohConfig.enabled) {
    // Prioritize miners by estimated raw XP descending so top contenders resolve first and never drop at an arbitrary unsorted cap.
    const rawScoreByLower = new Map<string, number>();
    const checksumByLower = new Map<string, string>();
    for (const summary of epochSummaries) {
      const miningHourBonus = miningHourEpochSet.has(summary.epochKey) ? 50 : 0;
      for (const [userKey, contribution] of summary.users) {
        checksumByLower.set(userKey, contribution.address);
        const stakeBonus = Math.min(250, Math.max(0, Math.floor(contribution.totalStakeNum / 100)));
        const winBonus = contribution.hasWinningTileBet ? 30 : 0;
        rawScoreByLower.set(
          userKey,
          (rawScoreByLower.get(userKey) ?? 0) + 10 + stakeBonus + miningHourBonus + winBonus,
        );
      }
    }
    const prioritizedMiners = [...checksumByLower.entries()]
      .sort(
        (a, b) =>
          (rawScoreByLower.get(b[0]) ?? 0) - (rawScoreByLower.get(a[0]) ?? 0) ||
          a[0].localeCompare(b[0]),
      )
      .map(([, checksum]) => checksum);
    verifiedHumanAddresses = await resolveLineaPohStatuses(prioritizedMiners, {
      config: pohConfig,
      maxLookups: Math.max(1, prioritizedMiners.length),
    });
  }

  const computed = scoreSeasonXpFromEpochSummaries({
    epochs,
    epochSummaries,
    targetAddress: null,
    miningHourEpochSet,
    verifiedHumanAddresses,
    pohEnabled: pohConfig.enabled,
    pohXpMultiplier: pohConfig.xpMultiplier,
    blockTimestamps,
    timestampSamples,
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
  options: {
    forceFresh?: boolean;
    resolveBlockTimestamp?: (blockNumber: number) => Promise<number | null>;
  } = {},
): Promise<CachedSeasonXpBoard> {
  const seasonStartEpoch = getConfiguredSeasonStartEpoch();
  const pohConfig = getLineaPohConfig();
  const pohSignature = pohConfig.enabled ? `on:${pohConfig.xpMultiplier}:${pohConfig.apiBaseUrl ?? ""}` : "off";
  const boardCacheKey = `${seasonXpCacheGeneration}:${seasonStartEpoch}:${pohSignature}:${revision}`;
  if (!options.resolveBlockTimestamp) {
    const cachedBoard = seasonXpBoardCache.getFresh(boardCacheKey, now);
    if (cachedBoard) return cachedBoard;
    const inflight = seasonXpBoardInflight.get(boardCacheKey);
    if (inflight) return inflight;
  }

  if (
    !options.forceFresh &&
    !options.resolveBlockTimestamp &&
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
    const entry = await computeSharedSeasonXpBoardAsync(seasonStartEpoch, {
      resolveBlockTimestamp: options.resolveBlockTimestamp,
    });
    if (expectedGen === seasonXpCacheGeneration && !options.resolveBlockTimestamp) {
      seasonXpBoardCache.set(boardCacheKey, entry, SEASON_XP_BOARD_CACHE_MS);
      lastSeasonXpBoardEntry = { entry, builtAt: Date.now(), generation: expectedGen, seasonStartEpoch, pohSignature };
    }
    return entry;
  })();

  if (!options.resolveBlockTimestamp) {
    seasonXpBoardInflight.set(boardCacheKey, task);
  }
  try {
    return await task;
  } finally {
    if (!options.resolveBlockTimestamp && seasonXpBoardInflight.get(boardCacheKey) === task) {
      seasonXpBoardInflight.delete(boardCacheKey);
    }
  }
}

export function invalidateSharedSeasonXpBoardCache(): void {
  seasonXpCacheGeneration += 1;
  lastSeasonXpBoardEntry = null;
  backgroundRefreshKey = null;
  resolvedEpochXpCache.clear();
  blockTimestampCache.clear();
  blockTimestampRpcCooldownUntil = 0;
}

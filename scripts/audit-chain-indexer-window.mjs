import "dotenv/config";
import { createRequire } from "node:module";
import { isAbsolute, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  createPublicClient,
  decodeEventLog,
  fallback,
  http,
  parseUnits,
} from "viem";
import { compareAccountingSnapshot, replayV11Accounting } from "./lib/chain-accounting-model.mjs";
import {
  buildChainAuditBetEventKey,
  buildChainAuditEventId,
  parseChainAuditBoundedInteger,
  parseChainAuditDbInteger,
  parseChainAuditDbTileId,
  parseChainAuditEpoch,
  parseChainAuditTileId,
  planChainAuditBlockChunks,
  toChainAuditSqlBlockNumber,
} from "./chain-indexer-audit-policy.mjs";
import {
  CHAIN_AUDIT_METADATA_CATEGORIES,
  appendMissingChainAuditMetadataRows,
  assertChainAuditDbFile,
  isChainAuditStandingOrderEvent,
  publishChainAuditSummary,
  readChainAuditAccountingSnapshot,
  readChainAuditStoredEventIds,
  selectChainAuditResolvedEpochRows,
} from "./chain-indexer-audit-runtime.mjs";

const require = createRequire(import.meta.url);
const {
  GAME_ABI: ACCOUNTING_ABI,
  GAME_EVENTS_ABI: EVENTS_ABI,
} = require("../config/generated/lineaOreV11Abi.ts");

const network = (process.env.LINEA_NETWORK || process.env.NEXT_PUBLIC_LINEA_NETWORK || "sepolia").toLowerCase() === "mainnet"
  ? "mainnet"
  : "sepolia";
const chain = network === "mainnet"
  ? { id: 59144, name: "Linea", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: ["https://rpc.linea.build"] } } }
  : { id: 59141, name: "Linea Sepolia", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: ["https://rpc.sepolia.linea.build"] } }, testnet: true };
const contractAddress = (process.env.KEEPER_CONTRACT_ADDRESS || process.env.NEXT_PUBLIC_CONTRACT_ADDRESS || "").toLowerCase();
const dbRaw = process.env.LORE_DB_PATH?.trim();
const dbPath = dbRaw ? (isAbsolute(dbRaw) ? dbRaw : resolve(dbRaw)) : "";
const windowEpochs = parseBoundedIntegerEnv("CHAIN_INDEXER_AUDIT_EPOCHS", 50, 1, 500);
const endEpochArg = process.argv.find((value) => value.startsWith("--end-epoch="));
const auditEndEpoch = endEpochArg
  ? parseChainAuditBoundedInteger("--end-epoch", endEpochArg.slice("--end-epoch=".length), 0, Number.MAX_SAFE_INTEGER)
  : null;
const summaryOnly = process.argv.includes("--summary-only");
const finalityBlocks = BigInt(parseBoundedIntegerEnv("INDEXER_FINALITY_BLOCKS", 0, 0, 1_000_000));
const outPath = resolve(process.env.CHAIN_INDEXER_AUDIT_OUT || ".tmp/pre-mainnet/chain-indexer-audit.json");

if (!/^0x[0-9a-f]{40}$/.test(contractAddress)) throw new Error("configured contract address is missing or invalid");
assertChainAuditDbFile(dbPath);

function parseBoundedIntegerEnv(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return parseChainAuditBoundedInteger(name, raw, min, max);
}

const rpcList = (process.env.KEEPER_RPC_URL || process.env.NEXT_PUBLIC_LINEA_RPCS || process.env.NEXT_PUBLIC_LINEA_SEPOLIA_RPCS || chain.rpcUrls.default.http.join(","))
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const client = createPublicClient({
  chain,
  transport: fallback(rpcList.map((url) => http(url, { timeout: 30_000, retryCount: 1 })), { rank: true }),
});
async function readAccountingSnapshot(blockNumber) {
  return readChainAuditAccountingSnapshot({
    client,
    contractAddress,
    abi: ACCOUNTING_ABI,
    blockNumber,
  });
}
const db = new DatabaseSync(dbPath, { readOnly: true });
const scope = `${network}:${contractAddress}`;
const epochRows = selectChainAuditResolvedEpochRows({
  db,
  scope,
  auditEndEpoch,
  windowEpochs,
});
if (epochRows.length === 0) throw new Error("indexer database has no resolved epochs for the configured contract scope");

const firstEpochRow = epochRows[0];
const lastEpochRow = epochRows.at(-1);
const startEpoch = parseChainAuditDbInteger("scoped_epochs first epoch", firstEpochRow.epoch, 1);
const endEpoch = parseChainAuditDbInteger("scoped_epochs last epoch", lastEpochRow.epoch, 1);
const firstResolvedBlock = parseChainAuditDbInteger("scoped_epochs first resolved_block", firstEpochRow.resolved_block);
const lastResolvedBlock = parseChainAuditDbInteger("scoped_epochs last resolved_block", lastEpochRow.resolved_block);
const firstBetBlockRow = db.prepare(`
  SELECT MIN(block_number) AS value FROM scoped_bets WHERE scope = ? AND epoch BETWEEN ? AND ?
`).get(scope, startEpoch, endEpoch);
const firstBetBlock = firstBetBlockRow?.value === null || firstBetBlockRow?.value === undefined
  ? firstResolvedBlock
  : parseChainAuditDbInteger("scoped_bets first block_number", firstBetBlockRow.value);
const fromBlock = BigInt(Math.min(firstBetBlock, firstResolvedBlock));
const headBlock = await client.getBlockNumber();
const toBlock = headBlock > finalityBlocks ? headBlock - finalityBlocks : 0n;
if (toBlock < fromBlock) throw new Error("chain finality target is before the audit window");
const blockChunks = planChainAuditBlockChunks(fromBlock, toBlock);
const accountingToBlock = BigInt(lastResolvedBlock);
if (accountingToBlock > toBlock) throw new Error("last indexed resolve is beyond the finalized audit head");
const sqlFromBlock = toChainAuditSqlBlockNumber("audit fromBlock", fromBlock);
const sqlToBlock = toChainAuditSqlBlockNumber("audit toBlock", toBlock);
const accountingStartSnapshot = await readAccountingSnapshot(fromBlock > 0n ? fromBlock - 1n : 0n);
const accountingEndSnapshot = await readAccountingSnapshot(accountingToBlock);

const logs = [];
for (const chunk of blockChunks) {
  logs.push(...await client.getLogs({ address: contractAddress, ...chunk }));
}

const mismatches = [];
const addMismatch = (kind, detail) => {
  if (mismatches.length < 50) mismatches.push({ kind, detail });
};
const parseStoredWei = (value) => parseUnits(String(value ?? "0"), 18);
const storedObject = (key) => {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(`${scope}:${key}`);
  try { return JSON.parse(String(row?.value ?? "{}")); } catch { return {}; }
};
const storedIndexerEvents = (category, legacyKey) => {
  const records = storedObject(legacyKey);
  let rows = [];
  try {
    rows = db.prepare(`
      SELECT id, payload_json FROM scoped_indexer_events
      WHERE scope = ? AND category = ? AND block_number BETWEEN ? AND ?
    `).all(scope, category, sqlFromBlock, sqlToBlock);
  } catch {
    return records;
  }
  for (const row of rows) {
    try { records[String(row.id)] = JSON.parse(String(row.payload_json)); } catch { /* reported as missing below */ }
  }
  return records;
};
const dbEpochs = new Map(epochRows.map((row) => [parseChainAuditDbInteger("scoped_epochs epoch", row.epoch, 1), row]));
const dbBets = new Map(db.prepare(`
  SELECT id, epoch, total_amount FROM scoped_bets WHERE scope = ? AND epoch BETWEEN ? AND ?
`).all(scope, startEpoch, endEpoch)
  .filter((row) => !String(row.id).toLowerCase().startsWith("standing_"))
  .map((row) => [String(row.id).toLowerCase(), row]));
const dbStandingOrders = new Map(db.prepare(`
  SELECT id, user, start_epoch, end_epoch, total_cost FROM scoped_standing_orders
  WHERE scope = ? AND block_number BETWEEN ? AND ?
`).all(scope, sqlFromBlock, sqlToBlock).map((row) => [String(row.id).toLowerCase(), row]));
const dbJackpots = new Map(db.prepare(`
  SELECT id, epoch, amount FROM scoped_jackpots WHERE scope = ? AND epoch BETWEEN ? AND ?
`).all(scope, startEpoch, endEpoch).map((row) => [String(row.id), row]));
const dbRewards = new Map(db.prepare(`
  SELECT id, epoch, reward, win_amount, near_miss_amount FROM scoped_reward_claims WHERE scope = ? AND epoch BETWEEN ? AND ?
`).all(scope, startEpoch, endEpoch).map((row) => [String(row.id).toLowerCase(), row]));
const dbFees = new Map(db.prepare(`
  SELECT id, owner_amount, burn_amount FROM scoped_protocol_fee_flushes
  WHERE scope = ? AND block_number BETWEEN ? AND ?
`).all(scope, sqlFromBlock, sqlToBlock).map((row) => [String(row.id).toLowerCase(), row]));
const batchClaims = storedIndexerEvents("batch_claim", "gamedata:batchClaims");
const resolverRewards = storedIndexerEvents("resolver_reward", "gamedata:resolverRewards");
const standingOrders = storedIndexerEvents("standing_order", "gamedata:standingOrders");
const metadataIdsByCategory = Object.fromEntries(CHAIN_AUDIT_METADATA_CATEGORIES.map(({ category }) => [
  category,
  readChainAuditStoredEventIds({
    db,
    scope,
    category,
    fromBlock: sqlFromBlock,
    toBlock: sqlToBlock,
  }),
]));

const seen = {
  bets: new Set(), epochs: new Set(), jackpots: new Set(), rewards: new Set(),
  batchClaims: new Set(), resolverRewards: new Set(), standingOrders: new Set(),
  standingOrderPlacements: new Set(), fees: new Set(),
};
const jackpotBonusByEpoch = new Map();
const accountingEvents = [];

for (const log of logs) {
  let decoded;
  try { decoded = decodeEventLog({ abi: EVENTS_ABI, data: log.data, topics: log.topics, strict: false }); } catch { continue; }
  const args = decoded.args ?? {};
  const epoch = "epoch" in args ? parseChainAuditEpoch(args.epoch) : null;
  const inEpochWindow = epoch !== null && epoch >= startEpoch && epoch <= endEpoch;
  const id = buildChainAuditEventId(log);

  if (decoded.eventName === "BatchBetPlaced" && inEpochWindow) {
    const key = buildChainAuditBetEventKey(epoch, log);
    if (!key) {
      addMismatch("bet", `epoch ${epoch} malformed transaction identity`);
      continue;
    }
    seen.bets.add(key);
    const row = dbBets.get(key);
    if (!row) addMismatch("bet", `epoch ${epoch} missing index row`);
    else if (parseStoredWei(row.total_amount) !== args.totalAmount) addMismatch("bet", `epoch ${epoch} total amount mismatch`);
  } else if (decoded.eventName === "JackpotWon" && inEpochWindow) {
    const isGrand = Boolean(args.isGrand);
    const kind = isGrand ? "weekly" : "daily";
    accountingEvents.push({ kind: isGrand ? "grand-jackpot" : "surge-jackpot", epoch, amount: args.amount });
    jackpotBonusByEpoch.set(epoch, (jackpotBonusByEpoch.get(epoch) ?? 0n) + args.amount);
    const key = `${kind}_${epoch}`;
    seen.jackpots.add(key);
    const row = dbJackpots.get(key);
    if (!row) addMismatch("jackpot", `epoch ${epoch} ${kind} missing index row`);
    else if (parseStoredWei(row.amount) !== args.amount) addMismatch("jackpot", `epoch ${epoch} ${kind} amount mismatch`);
  } else if (decoded.eventName === "EpochResolved" && inEpochWindow) {
    seen.epochs.add(epoch);
    accountingEvents.push({
      kind: "resolve",
      epoch,
      totalPool: args.totalPool,
      rewardPool: args.rewardPool,
      nearMissPool: args.nearMissPool,
      treasuryFee: args.treasuryFee,
    });
    const row = dbEpochs.get(epoch);
    if (!row) addMismatch("resolve", `epoch ${epoch} missing index row`);
    else {
      if (
        parseChainAuditDbTileId(`epoch ${epoch} winning_tile`, row.winning_tile) !==
        parseChainAuditTileId(`epoch ${epoch} winningTile`, args.winningTile)
      ) addMismatch("resolve", `epoch ${epoch} winning tile mismatch`);
      if (parseStoredWei(row.total_pool) !== args.totalPool) addMismatch("resolve", `epoch ${epoch} total pool mismatch`);
      if (parseStoredWei(row.reward_pool) !== args.rewardPool) addMismatch("resolve", `epoch ${epoch} reward pool mismatch`);
      if (parseStoredWei(row.fee) !== args.treasuryFee) addMismatch("resolve", `epoch ${epoch} treasury fee mismatch`);
      if (row.near_miss_pool != null && parseStoredWei(row.near_miss_pool) !== args.nearMissPool) {
        addMismatch("resolve", `epoch ${epoch} near-miss pool mismatch`);
      }
      const expectedJackpotBonus = jackpotBonusByEpoch.get(epoch) ?? 0n;
      if (parseStoredWei(row.jackpot_bonus) !== expectedJackpotBonus) {
        addMismatch("resolve", `epoch ${epoch} jackpot bonus mismatch`);
      }
      if (Boolean(row.is_daily_jackpot) !== Boolean(args.isSurgeJackpot)) {
        addMismatch("resolve", `epoch ${epoch} surge jackpot flag mismatch`);
      }
      if (Boolean(row.is_weekly_jackpot) !== Boolean(args.isGrandJackpot)) {
        addMismatch("resolve", `epoch ${epoch} grand jackpot flag mismatch`);
      }
    }
  } else if (decoded.eventName === "RewardClaimed" && inEpochWindow) {
    if (!id) {
      addMismatch("reward", `epoch ${epoch} malformed transaction identity`);
      continue;
    }
    seen.rewards.add(id);
    const row = dbRewards.get(id);
    const totalReward = (args.winAmount ?? 0n) + (args.nearMissAmount ?? 0n);
    if (!row) addMismatch("reward", `epoch ${epoch} missing index row`);
    else if (parseStoredWei(row.reward) !== totalReward) addMismatch("reward", `epoch ${epoch} amount mismatch`);
  } else if (decoded.eventName === "ClaimedAll") {
    if (!id) {
      addMismatch("claim", `${decoded.eventName} malformed transaction identity`);
      continue;
    }
    seen.batchClaims.add(id);
    if (!batchClaims[id]) addMismatch("claim", `${decoded.eventName} missing index metadata`);
  } else if (decoded.eventName === "ResolverRewardAccrued" && inEpochWindow) {
    if (!id) {
      addMismatch("resolver-reward", `${decoded.eventName} malformed transaction identity`);
      continue;
    }
    seen.resolverRewards.add(id);
    accountingEvents.push({ kind: "resolver-reward", epoch, amount: args.amount });
    if (!resolverRewards[id]) addMismatch("resolver-reward", `${decoded.eventName} missing index metadata`);
  } else if (isChainAuditStandingOrderEvent(decoded.eventName)) {
    if (!id) {
      addMismatch("standing-order", `${decoded.eventName} malformed transaction identity`);
      continue;
    }
    seen.standingOrders.add(id);
    if (!standingOrders[id]) addMismatch("standing-order", `${decoded.eventName} missing index metadata`);
    if (decoded.eventName === "StandingOrderPlaced") {
      seen.standingOrderPlacements.add(id);
      const row = dbStandingOrders.get(id);
      if (!row) addMismatch("standing-order", `${decoded.eventName} missing scoped_standing_orders row`);
      else if (parseStoredWei(row.total_cost) !== args.totalCost) {
        addMismatch("standing-order", `${decoded.eventName} total cost mismatch`);
      }
    }
  } else if (decoded.eventName === "TreasuryClaimed") {
    if (!id) {
      addMismatch("fee-flush", "malformed transaction identity");
      continue;
    }
    seen.fees.add(id);
    if ((log.blockNumber ?? 0n) <= accountingToBlock) {
      accountingEvents.push({ kind: "treasury-claimed", amount: args.amount });
    }
    const row = dbFees.get(id);
    if (!row) addMismatch("fee-flush", "event missing index row");
    else if (parseStoredWei(row.owner_amount) !== args.amount || parseStoredWei(row.burn_amount) !== 0n) {
      addMismatch("fee-flush", "amount mismatch");
    }
  } else if (decoded.eventName === "SeasonMerkleRootPublished") {
    if ((log.blockNumber ?? 0n) <= accountingToBlock) {
      accountingEvents.push({ kind: "season-root-published", amount: args.budgetAllocated });
    }
  } else if (decoded.eventName === "SeasonBudgetRecycled") {
    if ((log.blockNumber ?? 0n) <= accountingToBlock) {
      accountingEvents.push({ kind: "season-budget-recycled", amount: args.amountReturned });
    }
  }
}

for (const key of dbBets.keys()) if (!seen.bets.has(key)) addMismatch("bet", "index row has no chain event in window");
for (const key of dbStandingOrders.keys()) if (!seen.standingOrderPlacements.has(key)) addMismatch("standing-order", "standing order row has no chain event in window");
for (const epoch of dbEpochs.keys()) if (!seen.epochs.has(epoch)) addMismatch("resolve", `epoch ${epoch} index row has no chain event`);
for (const key of dbJackpots.keys()) if (!seen.jackpots.has(key)) addMismatch("jackpot", `${key} index row has no chain event`);
for (const key of dbRewards.keys()) if (!seen.rewards.has(key)) addMismatch("reward", "index row has no chain event in window");
for (const key of dbFees.keys()) if (!seen.fees.has(key)) addMismatch("fee-flush", "index row has no chain event in window");
appendMissingChainAuditMetadataRows({
  idsByCategory: metadataIdsByCategory,
  seen,
  addMismatch,
});

const accountingReplay = replayV11Accounting({ initial: accountingStartSnapshot, events: accountingEvents });
const accountingSnapshotMismatches = compareAccountingSnapshot(accountingEndSnapshot, accountingReplay.state);
for (const mismatch of [...accountingReplay.mismatches, ...accountingSnapshotMismatches]) {
  addMismatch("accounting", `${mismatch.kind}${mismatch.epoch ? ` epoch ${mismatch.epoch}` : ""} expected ${mismatch.expected} actual ${mismatch.actual}`);
}
const serializeSnapshot = (snapshot) => Object.fromEntries(
  Object.entries(snapshot).map(([key, value]) => [key, value.toString()]),
);

db.close();
const summary = {
  generatedAt: new Date().toISOString(),
  status: mismatches.length === 0 ? "pass" : "fail",
  network,
  epochWindow: { from: startEpoch, to: endEpoch, count: epochRows.length },
  blockWindow: { from: fromBlock.toString(), to: toBlock.toString() },
  counts: Object.fromEntries(Object.entries(seen).map(([key, value]) => [key, value instanceof Set ? value.size : value])),
  accounting: {
    fromBlock: (fromBlock > 0n ? fromBlock - 1n : 0n).toString(),
    toBlock: accountingToBlock.toString(),
    events: accountingEvents.length,
    start: serializeSnapshot(accountingStartSnapshot),
    expectedEnd: serializeSnapshot(accountingReplay.state),
    actualEnd: serializeSnapshot(accountingEndSnapshot),
    mismatchCount: accountingReplay.mismatches.length + accountingSnapshotMismatches.length,
  },
  mismatches,
};
const publication = publishChainAuditSummary({ summary, outPath, summaryOnly });
process.exit(publication.exitCode);

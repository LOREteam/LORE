import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  isHttpsRpcUrl,
  launchGateSummary,
  parseChainTileId,
  parseEpochs,
  validateEpochArg,
} from "./chain-proof-policy.mjs";

const require = createRequire(import.meta.url);
const { LINEA_ORE_V11_ABI: V11_READ_ABI } = require("../config/generated/lineaOreV11Abi.ts");
const { LINEA_ORE_V10_ABI: V10_READ_ABI } = require("../config/generated/lineaOreV10Abi.ts");

const strict = process.argv.includes("--strict") || process.env.PROOF_STRICT === "1";
const summaryOnly = process.argv.includes("--summary-only");
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const args = new Map(
  process.argv
    .slice(2)
    .filter((arg) => arg.startsWith("--") && arg.includes("="))
    .map((arg) => {
      const [key, ...rest] = arg.slice(2).split("=");
      return [key, rest.join("=")];
    }),
);

const CHAINS = {
  mainnet: {
    id: 59144,
    name: "Linea Mainnet",
    nativeCurrency: { name: "Linea Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: ["https://rpc.linea.build"] } },
  },
  sepolia: {
    id: 59141,
    name: "Linea Sepolia Testnet",
    nativeCurrency: { name: "Linea Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: ["https://rpc.sepolia.linea.build"] } },
    testnet: true,
  },
};

function env(name) {
  return process.env[name]?.trim() || "";
}

function getNetwork() {
  const raw = (env("LINEA_NETWORK") || env("NEXT_PUBLIC_LINEA_NETWORK") || "sepolia").toLowerCase();
  return raw === "mainnet" || raw === "main" || raw === "linea" || raw === "prod" ? "mainnet" : "sepolia";
}

function getRpcs(network) {
  const configured = env("KEEPER_RPC_URL") || env("NEXT_PUBLIC_LINEA_RPCS") || env("NEXT_PUBLIC_LINEA_SEPOLIA_RPCS");
  const urls = configured
    ? configured.split(",").map((url) => url.trim()).filter(Boolean)
    : network === "mainnet"
      ? ["https://rpc.linea.build"]
      : ["https://linea-sepolia-rpc.publicnode.com", "https://linea-sepolia.drpc.org", "https://rpc.sepolia.linea.build"];
  return [...new Set(urls)];
}

function configuredRpcSource() {
  if (env("KEEPER_RPC_URL")) return "KEEPER_RPC_URL";
  if (env("NEXT_PUBLIC_LINEA_RPCS")) return "NEXT_PUBLIC_LINEA_RPCS";
  if (env("NEXT_PUBLIC_LINEA_SEPOLIA_RPCS")) return "NEXT_PUBLIC_LINEA_SEPOLIA_RPCS";
  return "";
}

function redactAddress(value) {
  if (!value || !isAddress(value)) return value || "missing";
  return `${value.slice(0, 6)}...${value.slice(-4)}`;
}

function fmtWei(value) {
  const sign = value < 0n ? "-" : "";
  const raw = (value < 0n ? -value : value).toString().padStart(19, "0");
  const whole = raw.slice(0, -18).replace(/^0+(?=\d)/, "") || "0";
  const fraction = raw.slice(-18).replace(/0+$/, "");
  return `${sign}${whole}${fraction ? `.${fraction}` : ""}`;
}

function fmtBool(value) {
  return value ? "yes" : "no";
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0n);
}

function printTable(headers, rows) {
  console.log(`| ${headers.join(" | ")} |`);
  console.log(`| ${headers.map(() => "---").join(" | ")} |`);
  for (const row of rows) {
    console.log(`| ${row.join(" | ")} |`);
  }
}

async function read(client, address, functionName, args = [], abi = V11_READ_ABI) {
  return client.readContract({ address, abi, functionName, args });
}

function isAddress(value) {
  return ADDRESS_RE.test(value || "");
}

function isRealAddress(value) {
  return isAddress(value) && String(value).toLowerCase() !== ZERO_ADDRESS;
}

const network = getNetwork();
const chain = CHAINS[network];
const rpcs = getRpcs(network);
const rpcSource = configuredRpcSource();
const contractAddress = env("KEEPER_CONTRACT_ADDRESS") || env("NEXT_PUBLIC_CONTRACT_ADDRESS");
const configuredToken = env("NEXT_PUBLIC_LINEA_TOKEN_ADDRESS");
const userAddress = args.get("user") || env("PROOF_CHAIN_USER");
const epochArg = args.get("epochs") || env("PROOF_CHAIN_EPOCHS");
const outPath = args.get("out") || env("PROOF_CHAIN_OUT");
const issues = [];
const snapshot = {
  generatedAt: new Date().toISOString(),
  strict,
  network,
  expectedChainId: chain.id,
  rpcChainId: null,
  rpcEndpointCount: rpcs.length,
  rpcSource: rpcSource || "built-in fallback",
  contractAddress: isRealAddress(contractAddress) ? contractAddress : null,
  configuredTokenAddress: isRealAddress(configuredToken) ? configuredToken : null,
  userAddress: isRealAddress(userAddress) ? userAddress : null,
  topLevel: null,
  jackpotInfo: null,
  epochs: [],
  userReads: [],
  issues,
};

function writeSnapshot() {
  if (!outPath) return;
  const resolved = path.resolve(process.cwd(), outPath);
  mkdirSync(path.dirname(resolved), { recursive: true });
  writeFileSync(resolved, `${JSON.stringify(snapshot, null, 2)}\n`);
  console.log(`Snapshot written: ${path.relative(process.cwd(), resolved)}`);
}

console.log("# Chain / Funds Proof Snapshot");
console.log("");
console.log(`Timestamp: ${new Date().toISOString()}`);
console.log(`Strict: ${strict ? "yes" : "no"}`);
console.log(`Network: ${network}`);
console.log(`RPC endpoints: ${rpcs.length}`);
console.log(`RPC source: ${rpcSource || "built-in fallback"}`);
console.log("");

if (strict && !rpcSource) {
  issues.push("strict chain proof requires configured RPC env, not built-in fallback RPCs");
}
if (strict && rpcSource && (rpcs.length === 0 || rpcs.some((url) => !isHttpsRpcUrl(url)))) {
  issues.push("strict chain proof requires configured HTTPS RPC endpoints");
}

if (configuredToken && !isRealAddress(configuredToken)) {
  issues.push("configured token address is zero or invalid");
}

if (userAddress && !isRealAddress(userAddress)) {
  issues.push("proof user address is zero or invalid");
}

issues.push(...validateEpochArg(epochArg));

if (!isRealAddress(contractAddress)) {
  issues.push("contract address is missing, zero, or invalid");
}

if (summaryOnly) {
  console.log("# Chain / Funds Proof Summary");
  console.log(`Strict: ${strict ? "yes" : "no"}`);
  console.log(`Network: ${network}`);
  console.log(`RPC source: ${rpcSource ? "configured" : "built-in fallback"}`);
  console.log(`Contract: ${isRealAddress(contractAddress) ? "present" : "missing"}`);
  console.log(`Token: ${isRealAddress(configuredToken) ? "present" : "missing"}`);
  console.log(`Epochs: ${epochArg ? "provided" : "default-window"}`);
  console.log("Would read RPC: false");
  console.log(`Summary: ${issues.length === 0 ? "chain proof status inputs are ready" : `${issues.length} issue(s): ${issues.join("; ")}`}; ${launchGateSummary(issues.length)}.`);
  if (strict && issues.length > 0) process.exitCode = 1;
} else if (!isRealAddress(contractAddress)) {
  console.log(`Summary: ${issues.length} issue(s): ${issues.join("; ")}; ${launchGateSummary(issues.length)}.`);
  writeSnapshot();
  if (strict) process.exitCode = 1;
} else if (issues.length > 0) {
  console.log(`Summary: ${issues.length} issue(s): ${issues.join("; ")}; ${launchGateSummary(issues.length)}.`);
  writeSnapshot();
  if (strict) process.exitCode = 1;
} else {
  let createPublicClient;
  let fallback;
  let http;
  try {
    ({ createPublicClient, fallback, http } = await import("viem"));
  } catch (error) {
    issues.push(`viem dependency is unavailable: ${error instanceof Error ? error.code || error.message : String(error)}`);
    console.log(`Summary: ${issues.length} issue(s): ${issues.join("; ")}; ${launchGateSummary(issues.length)}.`);
    writeSnapshot();
    if (strict) process.exitCode = 1;
    process.exit();
  }

  const client = createPublicClient({
    chain,
    transport: fallback(rpcs.map((url) => http(url, { timeout: 20_000, retryCount: 1 })), { rank: true }),
  });

  try {
    const [rpcChainId, blockNumber, bytecode] = await Promise.all([
      client.getChainId(),
      client.getBlockNumber(),
      client.getBytecode({ address: contractAddress }),
    ]);
    snapshot.rpcChainId = rpcChainId;
    if (rpcChainId !== chain.id) {
      issues.push(`RPC chain id ${rpcChainId} does not match expected ${chain.id}`);
    }
    if (!bytecode || bytecode === "0x") issues.push("contract bytecode is empty at configured address");

    let isV11 = true;
    let token;
    try {
      token = await read(client, contractAddress, "lineaToken", [], V11_READ_ABI);
    } catch {
      isV11 = false;
      token = await read(client, contractAddress, "token", [], V10_READ_ABI);
    }
    const activeAbi = isV11 ? V11_READ_ABI : V10_READ_ABI;

    const [
      owner,
      currentEpoch,
      epochDuration,
      epochStartTime,
      feeRecipient,
      rolloverPool,
      dailyOrSurgePool,
      weeklyOrGrandPool,
      accruedOwnerOrTreasuryFees,
      accruedBurnOrXpFees,
      jackpotMeta,
    ] = isV11
      ? await Promise.all([
          read(client, contractAddress, "owner", [], V11_READ_ABI),
          read(client, contractAddress, "currentEpoch", [], V11_READ_ABI),
          read(client, contractAddress, "epochDuration", [], V11_READ_ABI),
          read(client, contractAddress, "epochStartTime", [], V11_READ_ABI),
          read(client, contractAddress, "treasuryRecipient", [], V11_READ_ABI),
          read(client, contractAddress, "rolloverPool", [], V11_READ_ABI),
          read(client, contractAddress, "surgeJackpotPool", [], V11_READ_ABI),
          read(client, contractAddress, "grandJackpotPool", [], V11_READ_ABI),
          read(client, contractAddress, "pendingTreasuryFee", [], V11_READ_ABI),
          read(client, contractAddress, "xpMerklePool", [], V11_READ_ABI),
          Promise.all([
            read(client, contractAddress, "surgeWindowStart", [], V11_READ_ABI),
            read(client, contractAddress, "grandWindowStart", [], V11_READ_ABI),
          ]),
        ])
      : await Promise.all([
          read(client, contractAddress, "owner", [], V10_READ_ABI),
          read(client, contractAddress, "currentEpoch", [], V10_READ_ABI),
          read(client, contractAddress, "epochDuration", [], V10_READ_ABI),
          read(client, contractAddress, "epochStartTime", [], V10_READ_ABI),
          read(client, contractAddress, "feeRecipient", [], V10_READ_ABI),
          read(client, contractAddress, "rolloverPool", [], V10_READ_ABI),
          read(client, contractAddress, "dailyJackpotPool", [], V10_READ_ABI),
          read(client, contractAddress, "weeklyJackpotPool", [], V10_READ_ABI),
          read(client, contractAddress, "accruedOwnerFees", [], V10_READ_ABI),
          read(client, contractAddress, "accruedBurnFees", [], V10_READ_ABI),
          read(client, contractAddress, "getJackpotInfo", [], V10_READ_ABI),
        ]);

    if (configuredToken && isRealAddress(configuredToken) && token.toLowerCase() !== configuredToken.toLowerCase()) {
      issues.push("configured token does not match on-chain token()");
    }
    if (!isRealAddress(owner)) issues.push("on-chain owner is zero or invalid");
    if (!isRealAddress(token)) issues.push("on-chain token() is zero or invalid");
    if (!isRealAddress(feeRecipient)) issues.push("on-chain feeRecipient/treasuryRecipient is zero or invalid");
    if (epochDuration <= 0n) issues.push("on-chain epochDuration must be positive");
    if (epochStartTime <= 0n) issues.push("on-chain epochStartTime must be positive");

    snapshot.topLevel = {
      protocolVersion: isV11 ? "v11" : "v10",
      expectedChainId: chain.id,
      rpcChainId,
      blockNumber: blockNumber.toString(),
      bytecodePresent: Boolean(bytecode && bytecode !== "0x"),
      owner,
      feeRecipient,
      tokenOnChain: token,
      tokenConfigured: isRealAddress(configuredToken) ? configuredToken : null,
      tokenMatchesConfigured: configuredToken && isRealAddress(configuredToken) ? token.toLowerCase() === configuredToken.toLowerCase() : null,
      currentEpoch: currentEpoch.toString(),
      epochDuration: epochDuration.toString(),
      epochStartTime: epochStartTime.toString(),
      rolloverPoolWei: rolloverPool.toString(),
      dailyJackpotPoolWei: dailyOrSurgePool.toString(),
      weeklyJackpotPoolWei: weeklyOrGrandPool.toString(),
      accruedOwnerFeesWei: accruedOwnerOrTreasuryFees.toString(),
      accruedBurnFeesWei: accruedBurnOrXpFees.toString(),
    };

    printTable(["Field", "Value"], [
      ["protocol version", isV11 ? "v11" : "v10"],
      ["expected chain id", String(chain.id)],
      ["RPC chain id", String(rpcChainId)],
      ["head block", blockNumber.toString()],
      ["contract", redactAddress(contractAddress)],
      ["bytecode present", fmtBool(Boolean(bytecode && bytecode !== "0x"))],
      ["owner", redactAddress(owner)],
      [isV11 ? "treasury recipient" : "fee recipient", redactAddress(feeRecipient)],
      ["token on-chain", redactAddress(token)],
      ["token configured", redactAddress(configuredToken)],
      ["token match", configuredToken && isRealAddress(configuredToken) ? fmtBool(token.toLowerCase() === configuredToken.toLowerCase()) : "not checked"],
      ["current epoch", currentEpoch.toString()],
      ["epoch duration sec", epochDuration.toString()],
      ["epoch start time", epochStartTime.toString()],
      ["rollover pool LINEA", fmtWei(rolloverPool)],
      [isV11 ? "surge jackpot pool LINEA" : "daily jackpot pool LINEA", fmtWei(dailyOrSurgePool)],
      [isV11 ? "grand jackpot pool LINEA" : "weekly jackpot pool LINEA", fmtWei(weeklyOrGrandPool)],
      [isV11 ? "pending treasury fee LINEA" : "accrued owner fees LINEA", fmtWei(accruedOwnerOrTreasuryFees)],
      [isV11 ? "xp merkle pool LINEA" : "accrued burn fees LINEA", fmtWei(accruedBurnOrXpFees)],
    ]);

    console.log("");
    console.log("## Jackpot Info");
    if (isV11) {
      snapshot.jackpotInfo = {
        surgePoolWei: dailyOrSurgePool.toString(),
        grandPoolWei: weeklyOrGrandPool.toString(),
        surgeWindowStart: jackpotMeta[0].toString(),
        grandWindowStart: jackpotMeta[1].toString(),
      };
      printTable(["Field", "Value"], [
        ["surge pool LINEA", fmtWei(dailyOrSurgePool)],
        ["grand pool LINEA", fmtWei(weeklyOrGrandPool)],
        ["surge window start", jackpotMeta[0].toString()],
        ["grand window start", jackpotMeta[1].toString()],
      ]);
    } else {
      snapshot.jackpotInfo = {
        dailyPoolWei: jackpotMeta[0].toString(),
        weeklyPoolWei: jackpotMeta[1].toString(),
        lastDailyDay: jackpotMeta[2].toString(),
        lastWeeklyWeek: jackpotMeta[3].toString(),
        lastDailyEpoch: jackpotMeta[4].toString(),
        lastWeeklyEpoch: jackpotMeta[5].toString(),
        lastDailyAmountWei: jackpotMeta[6].toString(),
        lastWeeklyAmountWei: jackpotMeta[7].toString(),
      };
      printTable(["Field", "Value"], [
        ["daily pool LINEA", fmtWei(jackpotMeta[0])],
        ["weekly pool LINEA", fmtWei(jackpotMeta[1])],
        ["last daily day", jackpotMeta[2].toString()],
        ["last weekly week", jackpotMeta[3].toString()],
        ["last daily epoch", jackpotMeta[4].toString()],
        ["last weekly epoch", jackpotMeta[5].toString()],
        ["last daily amount LINEA", fmtWei(jackpotMeta[6])],
        ["last weekly amount LINEA", fmtWei(jackpotMeta[7])],
      ]);
    }

    const unpackEpoch = (rawEpoch) => isV11
      ? {
          totalPool: rawEpoch[0],
          rewardPool: rawEpoch[1],
          nearMissOrRebatePool: rawEpoch[2],
          winningTileRaw: BigInt(rawEpoch[5]),
          resolved: Boolean(rawEpoch[7]),
        }
      : {
          totalPool: rawEpoch[0],
          rewardPool: rawEpoch[1],
          nearMissOrRebatePool: 0n,
          winningTileRaw: rawEpoch[2],
          resolved: Boolean(rawEpoch[3]),
        };

    const epochs = parseEpochs(epochArg, currentEpoch).slice(-25);
    console.log("");
    console.log("## Epoch Reads");
    const epochRows = [];
    for (const epoch of epochs) {
      const [rawEpoch, tileData, legacyExtras] = await Promise.all([
        read(client, contractAddress, "epochs", [epoch], activeAbi),
        read(client, contractAddress, "getTileData", [epoch], activeAbi),
        isV11
          ? Promise.resolve([0n, 0n, 0n])
          : Promise.all([
              read(client, contractAddress, "epochRebatePool", [epoch], V10_READ_ABI),
              read(client, contractAddress, "epochRewardClaimed", [epoch], V10_READ_ABI),
              read(client, contractAddress, "epochResolvedAt", [epoch], V10_READ_ABI),
            ]),
      ]);
      const { totalPool, rewardPool, nearMissOrRebatePool, winningTileRaw, resolved } = unpackEpoch(rawEpoch);
      const [legacyRebatePool, rewardClaimedTotal, resolvedAt] = legacyExtras;
      const sidePool = isV11 ? nearMissOrRebatePool : legacyRebatePool;
      const tilePoolSum = sum(tileData[0]);
      const tileUsersSum = sum(tileData[1]);
      const tileSumMatches = tilePoolSum === totalPool;
      if (!tileSumMatches) issues.push(`epoch ${epoch.toString()} tile pool sum does not match totalPool`);
      if (resolved && parseChainTileId(winningTileRaw, tileData[0].length) === null) {
        issues.push(`epoch ${epoch.toString()} resolved with invalid winningTile`);
      }
      snapshot.epochs.push({
        epoch: epoch.toString(),
        resolved,
        winningTile: winningTileRaw.toString(),
        totalPoolWei: totalPool.toString(),
        tilePoolSumWei: tilePoolSum.toString(),
        tilePoolSumMatches: tileSumMatches,
        tileUsersSum: tileUsersSum.toString(),
        rewardPoolWei: rewardPool.toString(),
        rebatePoolWei: sidePool.toString(),
        rewardClaimedWei: rewardClaimedTotal.toString(),
        resolvedAt: resolvedAt.toString(),
      });
      epochRows.push([
        epoch.toString(),
        fmtBool(resolved),
        winningTileRaw.toString(),
        fmtWei(totalPool),
        fmtWei(tilePoolSum),
        fmtBool(tileSumMatches),
        tileUsersSum.toString(),
        fmtWei(rewardPool),
        fmtWei(sidePool),
        fmtWei(rewardClaimedTotal),
        resolvedAt.toString(),
      ]);
    }
    printTable(
      ["Epoch", "Resolved", "Winning tile", "Total pool", "Tile sum", "Tile sum OK", "Tile users", "Reward pool", isV11 ? "Near-miss pool" : "Rebate pool", "Reward claimed", "Resolved at"],
      epochRows,
    );

    if (userAddress) {
      if (!isRealAddress(userAddress)) {
        // Already reported before RPC reads; skip user-specific calls.
      } else {
        console.log("");
        console.log("## User Reward / Rebate Reads");
        const userRows = [];
        const pendingResolverRewards = await read(client, contractAddress, "pendingResolverRewards", [userAddress], activeAbi);
        for (const epoch of epochs) {
          const [rawEpoch, tileData, rebateOrNearMiss, bets, rewardClaimed] = isV11
            ? await Promise.all([
                read(client, contractAddress, "epochs", [epoch], V11_READ_ABI),
                read(client, contractAddress, "getTileData", [epoch], V11_READ_ABI),
                read(client, contractAddress, "nearMissClaimed", [epoch, userAddress], V11_READ_ABI),
                read(client, contractAddress, "getUserBets", [epoch, userAddress], V11_READ_ABI),
                read(client, contractAddress, "rewardClaimed", [epoch, userAddress], V11_READ_ABI),
              ])
            : await Promise.all([
                read(client, contractAddress, "epochs", [epoch], V10_READ_ABI),
                read(client, contractAddress, "getTileData", [epoch], V10_READ_ABI),
                read(client, contractAddress, "getRebateInfo", [epoch, userAddress], V10_READ_ABI),
                read(client, contractAddress, "getUserBetsAll", [epoch, userAddress], V10_READ_ABI),
                read(client, contractAddress, "hasClaimed", [userAddress, epoch], V10_READ_ABI),
              ]);
          const { rewardPool, winningTileRaw, resolved } = unpackEpoch(rawEpoch);
          const winningTile = parseChainTileId(winningTileRaw, Math.min(bets.length, tileData[0].length));
          const winningIndex = winningTile === null ? -1 : winningTile - 1;
          const winningBet = winningIndex >= 0 ? bets[winningIndex] : 0n;
          const winningTilePool = winningIndex >= 0 ? tileData[0][winningIndex] : 0n;
          const estimatedReward = resolved && winningBet > 0n && winningTilePool > 0n
            ? (rewardPool * winningBet) / winningTilePool
            : 0n;
          const userVolumeWei = isV11 ? sum(bets) : rebateOrNearMiss[1];
          const pendingRebateWei = isV11 ? 0n : rebateOrNearMiss[2];
          const sideClaimed = isV11 ? Boolean(rebateOrNearMiss) : Boolean(rebateOrNearMiss[3]);
          snapshot.userReads.push({
            epoch: epoch.toString(),
            userBetSumWei: sum(bets).toString(),
            userVolumeWei: userVolumeWei.toString(),
            pendingRebateWei: pendingRebateWei.toString(),
            rebateClaimed: sideClaimed,
            winningBetWei: winningBet.toString(),
            estimatedRewardWei: estimatedReward.toString(),
            rewardClaimed: Boolean(rewardClaimed),
          });
          userRows.push([
            epoch.toString(),
            fmtWei(sum(bets)),
            fmtWei(userVolumeWei),
            fmtWei(pendingRebateWei),
            fmtBool(sideClaimed),
            fmtWei(winningBet),
            fmtWei(estimatedReward),
            fmtBool(rewardClaimed),
          ]);
        }
        printTable(
          ["Epoch", "User bet sum", "User volume", "Pending rebate", isV11 ? "Near-miss claimed" : "Rebate claimed", "Winning bet", "Estimated reward", "Reward claimed"],
          userRows,
        );
        console.log("");
        console.log(`Pending resolver rewards for ${redactAddress(userAddress)}: ${fmtWei(pendingResolverRewards)} LINEA`);
      }
    }
  } catch (error) {
    issues.push(error instanceof Error ? error.message : String(error));
  }

  console.log("");
  console.log(`Summary: ${issues.length === 0 ? "chain proof reads completed without detected issues" : `${issues.length} issue(s): ${issues.join("; ")}`}; ${launchGateSummary(issues.length)}.`);
  writeSnapshot();
  console.log("Copy this summary into `docs/mainnet-proof-record.md` only after confirming it was run against the intended network/RPC.");

  if (strict && issues.length > 0) {
    process.exitCode = 1;
  }
}

process.exit(process.exitCode ?? 0);

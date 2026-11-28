import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createBlock } from "@ethereumjs/block";
import { Common, Hardfork, Mainnet } from "@ethereumjs/common";
import { createLegacyTx } from "@ethereumjs/tx";
import {
  Account,
  bytesToBigInt,
  bytesToHex,
  createAddressFromPrivateKey,
  hexToBytes,
} from "@ethereumjs/util";
import { createVM, runTx } from "@ethereumjs/vm";
import solc from "solc";
import {
  concatHex,
  decodeFunctionResult,
  encodeAbiParameters,
  encodeDeployData,
  encodeFunctionData,
  keccak256,
  toBytes,
} from "viem";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const V11_SOURCE = "contracts/LineaOreV11.sol";
const TOKEN_SOURCE = "scripts/fixtures/V10AdversarialToken.sol";
const EIP_170_LIMIT = 24_576;
const BASE_TIME = 1_700_000_000n;
const MAX_UINT256 = (1n << 256n) - 1n;
const TX_GAS_LIMIT = 12_000_000n;
const BLOCK_GAS_LIMIT = 30_000_000n;

function readCompilerImport(importName) {
  const allowedRoots = [
    path.resolve(REPO_ROOT, "contracts"),
    path.resolve(REPO_ROOT, "node_modules", "@openzeppelin"),
  ];
  const candidates = [
    path.resolve(REPO_ROOT, importName),
    path.resolve(REPO_ROOT, "node_modules", importName),
    path.resolve(REPO_ROOT, "contracts", importName),
  ];
  for (const candidate of candidates) {
    const allowed = allowedRoots.some((root) => {
      const relative = path.relative(root, candidate);
      return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
    });
    if (allowed && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return { contents: fs.readFileSync(candidate, "utf8") };
    }
  }
  return { error: `Import not found: ${importName}` };
}

function compileV11() {
  const input = {
    language: "Solidity",
    sources: {
      [V11_SOURCE]: { content: fs.readFileSync(path.resolve(REPO_ROOT, V11_SOURCE), "utf8") },
      [TOKEN_SOURCE]: { content: fs.readFileSync(path.resolve(REPO_ROOT, TOKEN_SOURCE), "utf8") },
    },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      viaIR: false,
      evmVersion: "osaka",
      outputSelection: {
        "*": {
          "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"],
        },
      },
    },
  };
  const output = JSON.parse(solc.compile(JSON.stringify(input), { import: readCompilerImport }));
  const errors = (output.errors ?? []).filter((entry) => entry.severity === "error");
  assert.deepEqual(
    errors.map((entry) => entry.formattedMessage),
    [],
    "LineaOreV11 must compile cleanly with zero errors",
  );

  const game = output.contracts?.[V11_SOURCE]?.LineaOreV11;
  const token = output.contracts?.[TOKEN_SOURCE]?.V10AdversarialToken;
  assert.ok(game?.evm?.bytecode?.object, "missing LineaOreV11 creation bytecode");
  assert.ok(token?.evm?.bytecode?.object, "missing token creation bytecode");
  const runtimeBytes = game.evm.deployedBytecode.object.length / 2;
  assert.ok(
    runtimeBytes <= EIP_170_LIMIT,
    `LineaOreV11 runtime size (${runtimeBytes}) exceeds EIP-170 limit (${EIP_170_LIMIT})`,
  );

  return {
    game: {
      abi: game.abi,
      bytecode: `0x${game.evm.bytecode.object}`,
      runtimeBytes,
    },
    token: {
      abi: token.abi,
      bytecode: `0x${token.evm.bytecode.object}`,
    },
  };
}

function uint256Bytes(value) {
  return hexToBytes(`0x${(value & MAX_UINT256).toString(16).padStart(64, "0")}`);
}

function selector(sig) {
  return keccak256(toBytes(sig)).slice(0, 10);
}

function actor(index, name) {
  const privateKey = hexToBytes(`0x${BigInt(index).toString(16).padStart(64, "0")}`);
  const address = createAddressFromPrivateKey(privateKey);
  return { name, privateKey, address, hex: address.toString() };
}

const actors = {
  owner: actor(1, "owner"),
  treasury: actor(2, "treasury"),
  resolver: actor(3, "resolver"),
  alice: actor(4, "alice"),
  bob: actor(5, "bob"),
  carol: actor(6, "carol"),
};

class LocalEvm {
  static async create() {
    const common = new Common({ chain: Mainnet, hardfork: Hardfork.Osaka });
    const vm = await createVM({ common });
    const blocksByNumber = new Map();
    vm.blockchain.putBlock = async (blk) => {
      blocksByNumber.set(blk.header.number, blk);
    };
    vm.blockchain.getBlock = async (id) => {
      const key =
        typeof id === "bigint" || typeof id === "number"
          ? BigInt(id)
          : id instanceof Uint8Array
            ? bytesToBigInt(id)
            : null;
      if (key !== null) {
        return blocksByNumber.get(key) ?? { hash: () => new Uint8Array(32) };
      }
      return { hash: () => new Uint8Array(32) };
    };
    for (const a of Object.values(actors)) {
      await vm.stateManager.putAccount(a.address, new Account(0n, 1n << 200n));
    }
    return new LocalEvm(vm, common, uint256Bytes(1n), 1n);
  }

  constructor(vm, common, prevHash, nextBlockNumber) {
    this.vm = vm;
    this.common = common;
    this.timestamp = BASE_TIME;
    this.blockNumber = nextBlockNumber;
    this.entropy = 123456789n;
    this.prevHash = prevHash;
  }

  makeBlock(num) {
    const blk = createBlock(
      {
        header: {
          number: num,
          parentHash: this.prevHash,
          timestamp: this.timestamp,
          gasLimit: BLOCK_GAS_LIMIT,
          baseFeePerGas: 0n,
          difficulty: 0n,
          mixHash: uint256Bytes(this.entropy ^ num ^ this.timestamp),
        },
      },
      { common: this.common },
    );
    return blk;
  }

  async mineBlock(advanceSec = 2n) {
    this.timestamp += advanceSec;
    const blk = this.makeBlock(this.blockNumber);
    await this.vm.blockchain.putBlock(blk);
    this.prevHash = blk.hash();
    this.blockNumber += 1n;
    this.entropy = (this.entropy * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) & MAX_UINT256;
    return blk;
  }

  async transact(sender, { to, data }) {
    const account = await this.vm.stateManager.getAccount(sender.address);
    const blk = this.makeBlock(this.blockNumber);
    await this.vm.blockchain.putBlock(blk);
    const tx = createLegacyTx(
      {
        nonce: account.nonce,
        gasPrice: 1n,
        gasLimit: TX_GAS_LIMIT,
        ...(to ? { to } : {}),
        value: 0n,
        data: hexToBytes(data),
      },
      { common: this.common },
    ).sign(sender.privateKey);
    const result = await runTx(this.vm, { tx, block: blk });
    this.prevHash = blk.hash();
    this.blockNumber += 1n;
    this.entropy = (this.entropy * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) & MAX_UINT256;
    return result;
  }

  async deploy(sender, artifact, args) {
    const data = encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode, args });
    const res = await this.transact(sender, { data });
    assert.equal(res.execResult.exceptionError, undefined, `deploy failed: ${bytesToHex(res.execResult.returnValue)}`);
    return { ...artifact, address: res.createdAddress };
  }

  async send(sender, contract, fn, args = []) {
    const data = encodeFunctionData({ abi: contract.abi, functionName: fn, args });
    return this.transact(sender, { to: contract.address, data });
  }

  async sendOk(sender, contract, fn, args = []) {
    const res = await this.send(sender, contract, fn, args);
    assert.equal(
      res.execResult.exceptionError,
      undefined,
      `${fn} reverted: ${res.execResult.exceptionError?.error ?? ""} (${bytesToHex(res.execResult.returnValue)})`,
    );
    return res;
  }

  async sendRevert(sender, contract, fn, args, expectedErrSig) {
    const res = await this.send(sender, contract, fn, args);
    assert.ok(res.execResult.exceptionError, `${fn} should have reverted (${expectedErrSig})`);
    if (expectedErrSig) {
      assert.equal(
        bytesToHex(res.execResult.returnValue).slice(0, 10),
        selector(expectedErrSig),
        `${fn} reverted with unexpected selector`,
      );
    }
    return res;
  }

  async read(contract, fn, args = []) {
    const data = encodeFunctionData({ abi: contract.abi, functionName: fn, args });
    const res = await this.vm.evm.runCall({
      caller: actors.owner.address,
      to: contract.address,
      data: hexToBytes(data),
      block: this.makeBlock(this.blockNumber),
    });
    assert.equal(res.execResult.exceptionError, undefined, `read ${fn} failed`);
    return decodeFunctionResult({
      abi: contract.abi,
      functionName: fn,
      data: bytesToHex(res.execResult.returnValue),
    });
  }
}

function getAdjacentTile(tileId) {
  const idx = tileId - 1;
  const col = idx % 5;
  if (col + 1 < 5) return tileId + 1;
  return tileId - 1;
}

function computeDoubleLeaf(week, userHex, amount) {
  const inner = keccak256(
    encodeAbiParameters(
      [{ type: "uint256" }, { type: "address" }, { type: "uint256" }],
      [week, userHex, amount],
    ),
  );
  return keccak256(concatHex([inner]));
}

function buildSortedPairRoot(a, b) {
  return BigInt(a) <= BigInt(b)
    ? keccak256(concatHex([a, b]))
    : keccak256(concatHex([b, a]));
}

async function runV11Tests() {
  const compiled = compileV11();
  const evm = await LocalEvm.create();

  const token = await evm.deploy(actors.owner, compiled.token, []);
  const v11 = await evm.deploy(actors.owner, compiled.game, [
    token.address.toString(),
    actors.owner.hex,
    actors.treasury.hex,
    60n,
  ]);

  const initialMint = 10_000n * 10n ** 18n;
  for (const user of [actors.alice, actors.bob, actors.carol]) {
    await evm.sendOk(actors.owner, token, "mint", [user.hex, initialMint]);
    await evm.sendOk(user, token, "approve", [v11.address.toString(), MAX_UINT256]);
  }

  // Verify legacy V9 unbound selectors and V11 array duplicate selector do NOT exist in V11.1 ABI
  const v11FunctionNames = new Set(compiled.game.abi.filter((x) => x.type === "function").map((x) => x.name));
  assert.equal(v11FunctionNames.has("placeBatchBets"), false);
  assert.equal(v11FunctionNames.has("placeBatchBetsSameAmount"), false);
  assert.equal(v11FunctionNames.has("placeBatchBetsBitmap"), false);
  assert.equal(v11FunctionNames.has("placeBatchBetsForEpoch"), false);
  assert.equal(v11FunctionNames.has("resolveEpoch"), true);
  assert.equal(v11FunctionNames.has("burnFee"), false);

  // 1. Place bitmap bets across ALL 25 tiles in Epoch 1 + test 1-bet-per-epoch guard (AlreadyBetInEpoch)
  const betPerTile = 100n * 10n ** 18n;
  const fullMask = (1 << 25) - 1;
  await evm.sendOk(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [1n, fullMask, betPerTile]);
  await evm.sendRevert(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [1n, 1, betPerTile], "AlreadyBetInEpoch()");
  await evm.sendOk(actors.bob, v11, "placeBatchBetsBitmapForEpoch", [1n, 0b11111, betPerTile]);

  // Cannot resolve before epochEndTime
  await evm.sendRevert(actors.resolver, v11, "resolveEpoch", [1n], "TimerNotEnded()");

  // Advance past 60s epochEndTime in 1 block (now block == lastBetBlock + 2 > lastBetBlock + 1)
  await evm.mineBlock(65n);
  // commitResolve refuses while within active 1-tx reveal window
  await evm.sendRevert(actors.resolver, v11, "commitResolve", [1n], "RevealWindowStillActive()");

  // Normal 1-tx resolveEpoch succeeds in 1 tx once block.number > lastBetBlock + 1
  await evm.sendOk(actors.resolver, v11, "resolveEpoch", [1n]);

  const ep1 = await evm.read(v11, "epochs", [1n]);
  assert.equal(ep1[7], true, "Epoch 1 must be marked resolved");
  const winTile1 = Number(ep1[5]);
  assert.ok(winTile1 >= 1 && winTile1 <= 25, "winningTile must be in 1..25");

  // Exact V11.1 Variant B split check on Epoch 1 (freshPool = 30 * 100 = 3000 LINEA):
  const freshPool1 = 3_000n * 10n ** 18n;
  const surgePool = await evm.read(v11, "surgeJackpotPool");
  const grandPool = await evm.read(v11, "grandJackpotPool");
  const treasuryFee = await evm.read(v11, "pendingTreasuryFee");
  const xpPool = await evm.read(v11, "xpMerklePool");
  const resolverReward1 = await evm.read(v11, "pendingResolverRewards", [actors.resolver.hex]);

  assert.equal(surgePool, (freshPool1 * 150n) / 10_000n);
  assert.equal(grandPool, (freshPool1 * 150n) / 10_000n);
  assert.equal(treasuryFee, (freshPool1 * 100n) / 10_000n);
  assert.equal(resolverReward1, (freshPool1 * 5n) / 10_000n);
  assert.equal(xpPool, (freshPool1 * 100n) / 10_000n);
  assert.equal(ep1[2], (freshPool1 * 95n) / 10_000n, "Epoch 1 nearMissPool must equal 0.95%");
  assert.equal(ep1[1], (freshPool1 * 9_400n) / 10_000n, "Epoch 1 rewardPool must equal 94.00%");
  assert.equal(await evm.read(v11, "userTileBets", [1n, 1n, actors.alice.hex]), betPerTile);
  assert.equal(await evm.read(v11, "userTileBets", [1n, 6n, actors.bob.hex]), 0n);

  // Check Alice's claimable summary (Main win + Near-Miss!)
  const aliceSummary = await evm.read(v11, "getClaimableSummary", [actors.alice.hex, [1n]]);
  assert.ok(aliceSummary[0] > 0n, "Alice must have winning reward");
  assert.ok(aliceSummary[1] > 0n, "Alice must have orthogonal Near-Miss reward");

  // Alice uses unified claimAll in Epoch 1; resolver & treasury claim pulls too
  const aliceBefore = await evm.read(token, "balanceOf", [actors.alice.hex]);
  await evm.sendOk(actors.alice, v11, "claimAll", [[1n]]);
  const aliceAfter = await evm.read(token, "balanceOf", [actors.alice.hex]);
  assert.equal(aliceAfter - aliceBefore, aliceSummary[0] + aliceSummary[1]);

  await evm.sendOk(actors.resolver, v11, "claimResolverRewards", []);
  assert.equal(await evm.read(token, "balanceOf", [actors.resolver.hex]), resolverReward1);
  await evm.sendOk(actors.treasury, v11, "claimTreasury", []);
  assert.equal(await evm.read(token, "balanceOf", [actors.treasury.hex]), treasuryFee);

  // 2. Empty Epoch 2 resolves in 1 tx via resolveEpoch,
  // and expired empty AFK epoch auto-advances on the first returning bet in 1 tx!
  await evm.mineBlock(65n);
  await evm.sendOk(actors.resolver, v11, "resolveEpoch", [2n]);
  assert.equal(await evm.read(v11, "currentEpoch"), 3n, "empty epoch must advance in 1 tx");

  // Expire Epoch 3 while still empty (AFK mode), then wake it up directly via Alice's bet -> lands in Epoch 4!
  await evm.mineBlock(120n);
  await evm.sendOk(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [3n, 1 << 4, 10n * 10n ** 18n]);
  assert.equal(await evm.read(v11, "currentEpoch"), 4n, "AFK empty epoch must auto-advance on first returning bet");
  const afkEp3 = await evm.read(v11, "epochs", [3n]);
  assert.equal(afkEp3[7], true, "AFK Epoch 3 must be marked resolved");
  assert.equal(afkEp3[5], 0, "AFK Epoch 3 winningTile must stay 0");
  await evm.sendRevert(actors.bob, v11, "placeBatchBetsBitmapForEpoch", [3n, 1, 10n * 10n ** 18n], "UnexpectedEpoch()");
  const aliceEp4Bets = await evm.read(v11, "getUserBets", [4n, actors.alice.hex]);
  assert.equal(aliceEp4Bets[4], 10n * 10n ** 18n, "Returning player's stake must land on the woken epoch 4");

  // Resolve funded Epoch 4 atomically via NEXT-BET AUTO-RESOLVE when Bob bets for Epoch 5 (4 + 1)!
  await evm.mineBlock(65n);
  await evm.sendRevert(actors.bob, v11, "placeBatchBetsBitmapForEpoch", [4n, 1, 10n * 10n ** 18n], "EpochEnded()");
  await evm.sendOk(actors.bob, v11, "placeBatchBetsBitmapForEpoch", [5n, 1, 200n * 10n ** 18n]);
  assert.equal(await evm.read(v11, "currentEpoch"), 5n, "next-bet on epoch+1 must resolve Epoch 4 and open Epoch 5");
  const settledEp4 = await evm.read(v11, "epochs", [4n]);
  assert.equal(settledEp4[7], true, "Epoch 4 must be marked resolved by next bet");
  assert.equal(await evm.read(v11, "pendingResolverRewards", [actors.bob.hex]), ((10n * 10n ** 18n) * 5n) / 10_000n, "Bob must earn full 0.05% resolver reward for auto-resolving Epoch 4");
  const bobEp5Bets = await evm.read(v11, "getUserBets", [5n, actors.bob.hex]);
  assert.equal(bobEp5Bets[0], 200n * 10n ** 18n, "Bob's auto-resolving bet must land on Epoch 5 tile #1");

  // 3. Rollover & Surge Jackpot Pity Guarantee in Epoch 5
  // Bob bet only on tile #1; advance >= 2 hours (SURGE_INTERVAL) and settle via 1-tx resolveEpoch
  await evm.mineBlock(7205n);
  await evm.mineBlock(1n);
  await evm.sendOk(actors.resolver, v11, "resolveEpoch", [5n]);

  const ep5 = await evm.read(v11, "epochs", [5n]);
  const winTile5 = Number(ep5[5]);
  if (winTile5 !== 1) {
    assert.ok((await evm.read(v11, "rolloverPool")) > 0n, "unclaimed winner pool must roll over cleanly");
    assert.ok((await evm.read(v11, "surgeJackpotPool")) > 0n, "surge jackpot stays intact on rollover");
  } else {
    assert.equal(ep5[8], true, "Surge jackpot must trigger when pity interval elapsed and tile won");
    assert.equal(await evm.read(v11, "surgeJackpotPool"), 0n);
  }

  // 4. Epoch 6: Carol bets all 25 tiles to guarantee a win & test AFK Reinvest wake-up (Epoch 7 AFK -> Ep 8)!
  await evm.sendOk(actors.carol, v11, "placeBatchBetsBitmapForEpoch", [6n, fullMask, 10n * 10n ** 18n]);
  await evm.mineBlock(65n);
  await evm.mineBlock(1n);
  await evm.sendOk(actors.resolver, v11, "resolveEpoch", [6n]);

  const carolClaimable = await evm.read(v11, "getClaimableSummary", [actors.carol.hex, [6n]]);
  assert.ok(carolClaimable[0] + carolClaimable[1] > 0n, "Carol must have claimable payout from Epoch 6");
  // Let Epoch 7 sit idle past timer so reinvestBetsBitmapForEpoch wakes Epoch 7 -> 8 atomically!
  await evm.mineBlock(65n);
  const carolBalBeforeReinvest = await evm.read(token, "balanceOf", [actors.carol.hex]);
  const reinvestStake = 50n * 10n ** 18n;
  await evm.sendOk(actors.carol, v11, "reinvestBetsBitmapForEpoch", [7n, 1, reinvestStake, [6n]]);
  assert.equal(await evm.read(v11, "currentEpoch"), 8n, "AFK reinvest must advance idle Epoch 7 into Epoch 8");
  const carolBalAfterReinvest = await evm.read(token, "balanceOf", [actors.carol.hex]);
  const totalCarolUsed = carolClaimable[0] + carolClaimable[1];
  assert.equal(
    carolBalAfterReinvest - carolBalBeforeReinvest,
    totalCarolUsed - reinvestStake,
    "reinvest must settle exact delta against Carol's wallet balance",
  );

  // 4b. Verify reinvestBetsBitmapForEpoch settling an expired FUNDED Epoch 8 -> Epoch 9 & claiming Epoch 8 winnings in 1 tx!
  await evm.sendOk(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [8n, fullMask, 10n * 10n ** 18n]);
  await evm.mineBlock(65n);
  await evm.mineBlock(1n);
  const alicePreReinvest = await evm.read(token, "balanceOf", [actors.alice.hex]);
  await evm.sendOk(actors.alice, v11, "reinvestBetsBitmapForEpoch", [9n, 1 << 2, 20n * 10n ** 18n, [8n]]);
  assert.equal(await evm.read(v11, "currentEpoch"), 9n, "reinvest targeting epoch+1 must settle funded Epoch 8 and enter Epoch 9");
  const aliceEp8AfterReinvest = await evm.read(v11, "getClaimableSummary", [actors.alice.hex, [8n]]);
  assert.deepEqual(aliceEp8AfterReinvest, [0n, 0n], "Epoch 8 settled & claimed atomically by reinvest");
  assert.ok((await evm.read(token, "balanceOf", [actors.alice.hex])) !== alicePreReinvest, "reinvest settled Epoch 8 delta");

  // 5. Weekly Season XP Merkle Claim + Double-Claim Prevention + Conservation Invariant
  const week1Budget = await evm.read(v11, "xpMerklePool");
  assert.ok(week1Budget > 0n, "xpMerklePool must accumulate 1% per active epoch");
  const aliceShare = week1Budget / 2n;
  const bobShare = week1Budget - aliceShare;
  const aliceLeaf = computeDoubleLeaf(1n, actors.alice.hex, aliceShare);
  const bobLeaf = computeDoubleLeaf(1n, actors.bob.hex, bobShare);
  const merkleRoot = buildSortedPairRoot(aliceLeaf, bobLeaf);

  await evm.sendOk(actors.owner, v11, "publishSeasonMerkleRoot", [1n, merkleRoot, week1Budget]);
  assert.equal(await evm.read(v11, "xpMerklePool"), 0n);

  const alicePreSeason = await evm.read(token, "balanceOf", [actors.alice.hex]);
  await evm.sendOk(actors.alice, v11, "claimSeasonReward", [1n, aliceShare, [bobLeaf]]);
  const alicePostSeason = await evm.read(token, "balanceOf", [actors.alice.hex]);
  assert.equal(alicePostSeason - alicePreSeason, aliceShare);

  await evm.sendRevert(actors.alice, v11, "claimSeasonReward", [1n, aliceShare, [bobLeaf]], "SeasonAlreadyClaimed()");
  await evm.sendRevert(actors.bob, v11, "claimSeasonReward", [1n, aliceShare, [bobLeaf]], "InvalidMerkleProof()");

  // 6. Test dormant fallback: >255 blocks past lastBetBlock+1 yields to commitResolve -> recommitResolve -> revealResolve (Epoch 9 -> 10)
  // Note Alice already bet in Epoch 9 via 4b; mine 65s + 258 blocks so 1-tx reveal window expires
  await evm.mineBlock(65n);
  for (let i = 0; i < 258; i += 1) {
    await evm.mineBlock(1n);
  }
  await evm.sendRevert(actors.resolver, v11, "resolveEpoch", [9n], "RevealWindowExpired()");
  await evm.sendOk(actors.resolver, v11, "commitResolve", [9n]);
  for (let i = 0; i < 258; i += 1) {
    await evm.mineBlock(1n);
  }
  await evm.sendRevert(actors.resolver, v11, "revealResolve", [9n], "RevealWindowExpired()");
  await evm.sendOk(actors.resolver, v11, "recommitResolve", [9n]);
  await evm.mineBlock(2n);
  await evm.mineBlock(2n);
  await evm.sendOk(actors.resolver, v11, "revealResolve", [9n]);
  assert.equal(await evm.read(v11, "currentEpoch"), 10n);

  // 7. V11.1 epoch-bound, input validation, 1-bet-per-epoch, amount overflow, double-claim, and access-control guards
  await evm.sendRevert(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [9n, 1, betPerTile], "UnexpectedEpoch()");
  await evm.sendRevert(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [11n, 1, betPerTile], "UnexpectedEpoch()");
  await evm.sendRevert(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [10n, 0, betPerTile], "InvalidTileMask()");
  await evm.sendRevert(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [10n, 1 << 25, betPerTile], "InvalidTileMask()");
  await evm.sendRevert(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [10n, 1, 0n], "ZeroAmount()");
  await evm.sendRevert(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [10n, 1, 1n << 128n], "AmountOverflow()");
  await evm.sendOk(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [10n, 1 << 3, betPerTile]);
  await evm.sendRevert(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [10n, 1 << 4, betPerTile], "AlreadyBetInEpoch()");

  // Double-claim safety: Alice & Carol already claimed/reinvested epochs 1 & 6
  assert.deepEqual(await evm.read(v11, "getClaimableSummary", [actors.alice.hex, [1n]]), [0n, 0n]);
  await evm.sendRevert(actors.alice, v11, "claimAll", [[1n]], "NothingToClaim()");
  await evm.sendRevert(actors.carol, v11, "claimAll", [[6n]], "NothingToClaim()");

  // Non-owner admin methods must fail closed
  await evm.sendRevert(actors.alice, v11, "queueTreasuryRecipient", [actors.alice.hex], "OwnableUnauthorizedAccount(address)");
  await evm.sendRevert(actors.alice, v11, "queueEpochDuration", [120n], "OwnableUnauthorizedAccount(address)");
  await evm.sendRevert(actors.alice, v11, "publishSeasonMerkleRoot", [2n, merkleRoot, 1n], "OwnableUnauthorizedAccount(address)");

  // 8. Treasury timelock + Season recycle delay + Solvency conservation invariant
  await evm.sendOk(actors.owner, v11, "queueTreasuryRecipient", [actors.carol.hex]);
  await evm.sendRevert(actors.owner, v11, "applyTreasuryRecipient", [], "TimelockNotReached()");
  const treasuryDelay = await evm.read(v11, "TREASURY_TIMELOCK");
  await evm.mineBlock(treasuryDelay + 1n);
  await evm.sendOk(actors.owner, v11, "applyTreasuryRecipient", []);
  assert.equal((await evm.read(v11, "treasuryRecipient")).toLowerCase(), actors.carol.hex.toLowerCase());

  const seasonRecycleDelay = await evm.read(v11, "SEASON_RECYCLE_DELAY");
  await evm.sendRevert(actors.owner, v11, "recycleExpiredSeasonBudget", [1n], "SeasonRecycleTooEarly()");
  await evm.mineBlock(seasonRecycleDelay + 1n);
  const xpBeforeRecycle = await evm.read(v11, "xpMerklePool");
  const season1RemainingBefore = await evm.read(v11, "seasonRemainingBudget", [1n]);
  assert.equal(season1RemainingBefore, bobShare, "unclaimed Season 1 share must equal Bob's unclaimed allocation");
  await evm.sendOk(actors.owner, v11, "recycleExpiredSeasonBudget", [1n]);
  assert.equal(await evm.read(v11, "seasonRemainingBudget", [1n]), 0n);
  assert.equal(
    (await evm.read(v11, "xpMerklePool")) - xpBeforeRecycle,
    bobShare,
    "recycled expired season budget must return cleanly to xpMerklePool",
  );

  // Conservation floor: contract ERC-20 balance >= sum of all active pools + pending treasury/xp/rollover
  const contractBal = await evm.read(token, "balanceOf", [v11.address.toString()]);
  const accountedMin =
    (await evm.read(v11, "surgeJackpotPool")) +
    (await evm.read(v11, "grandJackpotPool")) +
    (await evm.read(v11, "rolloverPool")) +
    (await evm.read(v11, "pendingTreasuryFee")) +
    (await evm.read(v11, "xpMerklePool")) +
    (await evm.read(v11, "pendingResolverRewards", [actors.resolver.hex]));
  assert.ok(contractBal >= accountedMin, "contract token balance must always back all internal pools");

  // Verify V11 compilation provenance manifest & generated TypeScript ABI snapshot match compiled output
  const v11Compilation = JSON.parse(
    fs.readFileSync(path.resolve(REPO_ROOT, "contracts", "LineaOreV11.compilation.json"), "utf8"),
  );
  const compiledAbiSha = createHash("sha256").update(JSON.stringify(compiled.game.abi)).digest("hex");
  assert.equal(compiledAbiSha, v11Compilation.abiSha256, "V11 ABI SHA-256 must match LineaOreV11.compilation.json");
  const v11AbiTs = fs.readFileSync(path.resolve(REPO_ROOT, "config", "generated", "lineaOreV11Abi.ts"), "utf8");
  assert.ok(
    v11AbiTs.includes(`LINEA_ORE_V11_ABI_SHA256 = "${compiledAbiSha}"`),
    "lineaOreV11Abi.ts must stay synchronized with LineaOreV11.compilation.json",
  );

  console.log(
    JSON.stringify({
      status: "passed",
      contract: "LineaOreV11",
      runtimeBytes: compiled.game.runtimeBytes,
      eip170Limit: EIP_170_LIMIT,
      adjacentExampleFrom13: getAdjacentTile(13),
      extraInvariants: true,
    }),
  );
}

runV11Tests().catch((err) => {
  console.error(err);
  process.exit(1);
});

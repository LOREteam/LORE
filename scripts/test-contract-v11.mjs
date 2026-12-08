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
      evmVersion: "prague",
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
    const common = new Common({ chain: Mainnet, hardfork: Hardfork.Prague });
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

  async deployRevert(sender, artifact, args, expectedErrSig) {
    const data = encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode, args });
    const res = await this.transact(sender, { data });
    assert.ok(res.execResult.exceptionError, `deploy should have reverted (${expectedErrSig})`);
    if (res.createdAddress) {
      const code = await this.vm.stateManager.getCode(res.createdAddress);
      assert.equal(code.length, 0, "reverted deploy must not store contract bytecode");
    }
    if (expectedErrSig && res.execResult.returnValue.length >= 4) {
      assert.equal(
        bytesToHex(res.execResult.returnValue).slice(0, 10),
        selector(expectedErrSig),
        `deploy reverted with unexpected selector`,
      );
    }
    return res;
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
  const initialMint = 100_000n * 10n ** 18n;
  for (const user of [actors.alice, actors.bob, actors.carol]) {
    await evm.sendOk(actors.owner, token, "mint", [user.hex, initialMint]);
  }

  // Constructor bounds: epochBlocks outside [5, 600] must revert InvalidEpochBlocks()
  await evm.deployRevert(
    actors.owner,
    compiled.game,
    [token.address.toString(), actors.owner.hex, actors.treasury.hex, 60n, 4n],
    "InvalidEpochBlocks()",
  );
  await evm.deployRevert(
    actors.owner,
    compiled.game,
    [token.address.toString(), actors.owner.hex, actors.treasury.hex, 60n, 601n],
    "InvalidEpochBlocks()",
  );

  // Verify 10-block constructor anchoring exactness (Sepolia test default)
  const v11Ten = await evm.deploy(actors.owner, compiled.game, [
    token.address.toString(),
    actors.owner.hex,
    actors.treasury.hex,
    60n,
    10n,
  ]);
  assert.equal(await evm.read(v11Ten, "epochBlocks"), 10n);
  assert.equal(await evm.read(v11Ten, "epochEndBlock"), (evm.blockNumber - 1n) + 10n);

  // Use 20 blocks on the main harness Epoch 1 so all setup approvals + revert probes stay before epochEndBlock
  const v11 = await evm.deploy(actors.owner, compiled.game, [
    token.address.toString(),
    actors.owner.hex,
    actors.treasury.hex,
    60n,
    20n,
  ]);
  for (const user of [actors.alice, actors.bob, actors.carol]) {
    await evm.sendOk(user, token, "approve", [v11.address.toString(), MAX_UINT256]);
  }

  // Verify V11.6 ABI surface & hardening constants
  const v11FunctionNames = new Set(compiled.game.abi.filter((x) => x.type === "function").map((x) => x.name));
  assert.equal(v11FunctionNames.has("placeBatchBets"), false);
  assert.equal(v11FunctionNames.has("placeBatchBetsSameAmount"), false);
  assert.equal(v11FunctionNames.has("placeBatchBetsBitmap"), false);
  assert.equal(v11FunctionNames.has("placeBatchBetsForEpoch"), false);
  assert.equal(v11FunctionNames.has("resolveEpoch"), true);
  assert.equal(v11FunctionNames.has("getActiveBet"), false);
  assert.equal(v11FunctionNames.has("epochHasManualBet"), false);
  assert.equal(v11FunctionNames.has("resolveCommitter"), false);
  assert.equal(v11FunctionNames.has("userEpochBets"), false);
  assert.equal(v11FunctionNames.has("epochUniqueBettors"), false);
  assert.equal(v11FunctionNames.has("epochEndBlock"), true);
  assert.equal(v11FunctionNames.has("epochBlocks"), true);
  assert.equal(v11FunctionNames.has("queueEpochBlocks"), true);
  assert.equal(v11FunctionNames.has("applyEpochBlocks"), true);
  assert.equal(v11FunctionNames.has("surgeActiveRounds"), true);
  assert.equal(v11FunctionNames.has("grandActiveRounds"), true);
  assert.equal(v11FunctionNames.has("burnFee"), false);
  assert.equal(await evm.read(v11, "MIN_BET_PER_TILE"), 10n ** 18n);
  assert.equal(await evm.read(v11, "MAX_STANDING_EPOCHS"), 1000);
  assert.equal(v11FunctionNames.has("SURGE_PITY_ROUNDS"), false);
  assert.equal(v11FunctionNames.has("GRAND_PITY_ROUNDS"), false);
  assert.equal(await evm.read(v11, "epochBlocks"), 20n);
  assert.ok((await evm.read(v11, "epochEndBlock")) > 0n, "epochEndBlock must be anchored at deploy");
  assert.ok(compiled.game.runtimeBytes <= 22_500, `V11.6 runtime size (${compiled.game.runtimeBytes}) must stay <= 22500 B for EIP-170 headroom`);

  // Block helpers: evm.blockNumber is the block the NEXT transaction executes in.
  const readEndBlock = async () => BigInt(await evm.read(v11, "epochEndBlock"));
  const mineUntilBlock = async (target) => {
    while (evm.blockNumber < target) {
      await evm.mineBlock(2n);
    }
  };
  // After this, the next tx runs in block epochEndBlock + extra.
  const minePastEpochEnd = async (extra = 2n) => {
    const end = await readEndBlock();
    await mineUntilBlock(end + extra);
    return end;
  };

  const betPerTile = 100n * 10n ** 18n;
  const minBetPerTile = 10n ** 18n;
  const fullMask = (1 << 25) - 1;

  // T-1.2a exploit block: dust bets (< 1 LINEA per tile) must revert BetBelowMinimum()
  await evm.sendRevert(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [1n, 1, 0n], "ZeroAmount()");
  await evm.sendRevert(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [1n, 1, 1n], "BetBelowMinimum()");
  await evm.sendRevert(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [1n, fullMask, minBetPerTile - 1n], "BetBelowMinimum()");

  // 1. Place bitmap bets across ALL 25 tiles in Epoch 1 + test 1-bet-per-epoch guard (AlreadyBetInEpoch)
  await evm.sendOk(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [1n, fullMask, betPerTile]);
  await evm.sendRevert(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [1n, 1, betPerTile], "AlreadyBetInEpoch()");
  await evm.sendOk(actors.bob, v11, "placeBatchBetsBitmapForEpoch", [1n, 0b11111, betPerTile]);
  assert.equal((await evm.read(v11, "epochs", [1n]))[0], 30n * betPerTile);

  // T-1.1 exploit block: nothing can resolve/commit before the fixed epochEndBlock
  await evm.sendRevert(actors.resolver, v11, "commitResolve", [1n], "TimerNotEnded()");
  await evm.sendRevert(actors.resolver, v11, "resolveEpoch", [1n], "TimerNotEnded()");
  await evm.sendRevert(actors.resolver, v11, "revealResolve", [1n], "ResolveNotCommitted()");

  // At epochEndBlock betting is permanently closed. The entropy block is epochEndBlock + 1, so it cannot be
  // known (or influenced by any bet) while betting is open.
  const end1 = await readEndBlock();
  await mineUntilBlock(end1);
  await evm.sendRevert(actors.carol, v11, "placeBatchBetsBitmapForEpoch", [1n, 1, minBetPerTile], "EpochEnded()"); // block end1
  await evm.sendRevert(actors.carol, v11, "placeBatchBetsBitmapForEpoch", [2n, 1, minBetPerTile], "RevealBlockNotReached()"); // block end1+1 == entropy block
  await evm.sendRevert(actors.resolver, v11, "commitResolve", [1n], "RevealWindowStillActive()"); // block end1+2: 1-tx window is live
  // block end1+3 > end1+1: 1-tx resolveEpoch succeeds with no commit step
  await evm.sendOk(actors.resolver, v11, "resolveEpoch", [1n]);

  const ep1 = await evm.read(v11, "epochs", [1n]);
  assert.equal(ep1[7], true, "Epoch 1 must be marked resolved");
  assert.equal(ep1[6], false, "Epoch 1 must resolve without any commit step");
  const winTile1 = Number(ep1[5]);
  assert.ok(winTile1 >= 1 && winTile1 <= 25, "winningTile must be in 1..25");

  // Exact V11.2 fee split check on Epoch 1 (freshPool = 30 * 100 = 3000 LINEA):
  const freshPool1 = 3_000n * 10n ** 18n;
  const surgePool1 = await evm.read(v11, "surgeJackpotPool");
  const grandPool1 = await evm.read(v11, "grandJackpotPool");
  const treasuryFee = await evm.read(v11, "pendingTreasuryFee");
  const xpPool = await evm.read(v11, "xpMerklePool");
  // V11.3 credits resolver rewards directly into vaultBalance[resolver]
  const resolverReward1 = await evm.read(v11, "vaultBalance", [actors.resolver.hex]);

  const expectedSurge1 = (freshPool1 * 150n) / 10_000n;
  const expectedGrand1 = (freshPool1 * 150n) / 10_000n;
  assert.equal(surgePool1, ep1[8] ? 0n : expectedSurge1);
  assert.equal(grandPool1, ep1[9] ? 0n : expectedGrand1);
  assert.equal(treasuryFee, (freshPool1 * 100n) / 10_000n);
  assert.equal(resolverReward1, (freshPool1 * 5n) / 10_000n, "1-tx resolver must earn the full 0.05% into vaultBalance");
  assert.equal(xpPool, (freshPool1 * 100n) / 10_000n);
  assert.equal(ep1[2], (freshPool1 * 95n) / 10_000n, "Epoch 1 nearMissPool must equal 0.95%");
  const expectedEp1Reward =
    (freshPool1 * 9_400n) / 10_000n +
    (ep1[8] ? expectedSurge1 : 0n) +
    (ep1[9] ? expectedGrand1 : 0n);
  assert.equal(ep1[1], expectedEp1Reward, "Epoch 1 rewardPool must equal 94.00% + any triggered jackpot");
  assert.equal(await evm.read(v11, "userTileBets", [1n, 1n, actors.alice.hex]), betPerTile);
  assert.equal(await evm.read(v11, "userTileBets", [1n, 6n, actors.bob.hex]), 0n);

  const surgeRoundsAfterEp1 = Number(await evm.read(v11, "surgeActiveRounds"));
  const grandRoundsAfterEp1 = Number(await evm.read(v11, "grandActiveRounds"));
  assert.equal(surgeRoundsAfterEp1, ep1[8] ? 0 : 1, "2-player Epoch 1 must advance surgeActiveRounds");
  assert.equal(grandRoundsAfterEp1, ep1[9] ? 0 : 1, "2-player Epoch 1 must advance grandActiveRounds");

  // Check Alice's claimable summary (Main win + Near-Miss!)
  const aliceSummary = await evm.read(v11, "getClaimableSummary", [actors.alice.hex, [1n]]);
  assert.ok(aliceSummary[0] > 0n, "Alice must have winning reward");
  assert.ok(aliceSummary[1] > 0n, "Alice must have orthogonal Near-Miss reward");

  // Alice uses unified claimAll in Epoch 1; resolver & treasury claim pulls too
  const aliceBefore = await evm.read(token, "balanceOf", [actors.alice.hex]);
  assert.equal(await evm.read(v11, "rewardClaimed", [1n, actors.alice.hex]), false);
  assert.equal(await evm.read(v11, "nearMissClaimed", [1n, actors.alice.hex]), false);
  const claimAllResult = await evm.sendOk(actors.alice, v11, "claimAll", [[1n]]);
  const claimAllGas = claimAllResult.totalGasSpent ?? claimAllResult.execResult?.executionGasUsed;
  assert.equal(await evm.read(v11, "rewardClaimed", [1n, actors.alice.hex]), true, "packed win-claim flag must be set");
  assert.equal(await evm.read(v11, "nearMissClaimed", [1n, actors.alice.hex]), true, "packed near-miss flag must be set");
  const aliceBetsAfterClaim = await evm.read(v11, "getUserBets", [1n, actors.alice.hex]);
  assert.equal(aliceBetsAfterClaim.length, 25, "getUserBets must return 25 tiles");
  assert.ok(aliceBetsAfterClaim.every((amt) => amt === betPerTile), "getUserBets must keep returning per-tile amount");
  const aliceAfter = await evm.read(token, "balanceOf", [actors.alice.hex]);
  assert.equal(aliceAfter - aliceBefore, aliceSummary[0] + aliceSummary[1]);

  await evm.sendOk(actors.resolver, v11, "withdraw", [resolverReward1]);
  assert.equal(await evm.read(token, "balanceOf", [actors.resolver.hex]), resolverReward1);
  await evm.sendOk(actors.treasury, v11, "claimTreasury", []);
  assert.equal(await evm.read(token, "balanceOf", [actors.treasury.hex]), treasuryFee);

  // 2. Empty Epoch 2 resolves in 1 tx via resolveEpoch (no pity progress),
  // and expired empty AFK Epoch 3 auto-advances on the first returning bet in 1 tx!
  await minePastEpochEnd(0n);
  await evm.sendOk(actors.resolver, v11, "resolveEpoch", [2n]);
  assert.equal(await evm.read(v11, "currentEpoch"), 3n, "empty epoch must advance in 1 tx");
  assert.equal(Number(await evm.read(v11, "surgeActiveRounds")), surgeRoundsAfterEp1, "empty epoch must not increment surgeActiveRounds");

  await minePastEpochEnd(0n);
  await evm.sendOk(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [3n, 1 << 4, 10n * 10n ** 18n]);
  assert.equal(await evm.read(v11, "currentEpoch"), 4n, "AFK empty epoch must auto-advance on first returning bet");
  const afkEp3 = await evm.read(v11, "epochs", [3n]);
  assert.equal(afkEp3[7], true, "AFK Epoch 3 must be marked resolved");
  assert.equal(afkEp3[5], 0, "AFK Epoch 3 winningTile must stay 0");
  await evm.sendRevert(actors.bob, v11, "placeBatchBetsBitmapForEpoch", [3n, 1, 10n * 10n ** 18n], "UnexpectedEpoch()");
  const aliceEp4Bets = await evm.read(v11, "getUserBets", [4n, actors.alice.hex]);
  assert.equal(aliceEp4Bets[4], 10n * 10n ** 18n, "Returning player's stake must land on the woken epoch 4");

  // 3. 1-TX NEXT-BET AUTO-RESOLVE: Epoch 4 -> Epoch 5 with NO keeper and NO commit step
  const end4 = await readEndBlock();
  await mineUntilBlock(end4);
  await evm.sendRevert(actors.bob, v11, "placeBatchBetsBitmapForEpoch", [4n, 1, 10n * 10n ** 18n], "EpochEnded()"); // block end4
  await evm.sendRevert(actors.bob, v11, "placeBatchBetsBitmapForEpoch", [5n, 1, 200n * 10n ** 18n], "RevealBlockNotReached()"); // block end4+1
  const bobBalBeforeEp5 = await evm.read(token, "balanceOf", [actors.bob.hex]);
  const bobUnclaimedEp1 = await evm.read(v11, "getClaimableSummary", [actors.bob.hex, [1n]]);
  await evm.sendOk(actors.bob, v11, "placeBatchBetsBitmapForEpoch", [5n, 1, 200n * 10n ** 18n]); // block end4+2 -> 1 tx
  assert.equal(await evm.read(v11, "currentEpoch"), 5n, "next-bet on epoch+1 must settle Epoch 4 and open Epoch 5 in 1 tx");
  const settledEp4 = await evm.read(v11, "epochs", [4n]);
  assert.equal(settledEp4[7], true, "Epoch 4 must be marked resolved by next bet");
  assert.equal(settledEp4[6], false, "Epoch 4 must resolve without any commit step");
  // Piggyback resolver reward (0.05%) + Bob's unclaimed Epoch 1 reward auto-settled into vaultBalance and offset Epoch 5 stake.
  const expectedBobResolver4 = ((10n * 10n ** 18n) * 5n) / 10_000n;
  const bobBalAfterEp5 = await evm.read(token, "balanceOf", [actors.bob.hex]);
  assert.equal(
    bobBalBeforeEp5 - bobBalAfterEp5,
    200n * 10n ** 18n - expectedBobResolver4 - bobUnclaimedEp1[0] - bobUnclaimedEp1[1],
    "Bob's 0.05% resolver reward + auto-settled Epoch 1 reward must auto-offset his Epoch 5 bet cost in the same tx",
  );
  assert.equal(await evm.read(v11, "vaultBalance", [actors.bob.hex]), 0n);
  assert.equal(Number(await evm.read(v11, "surgeActiveRounds")), surgeRoundsAfterEp1, "solo-player Epoch 4 must not increment surgeActiveRounds");
  const bobEp5Bets = await evm.read(v11, "getUserBets", [5n, actors.bob.hex]);
  assert.equal(bobEp5Bets[0], 200n * 10n ** 18n, "Bob's auto-resolving bet must land on Epoch 5 tile #1");

  // 4. T-1.2b exploit block: solo player after 2h+ then 10 DAYS (>72h) of AFK time must NOT trigger jackpots or pity
  await evm.mineBlock(7_205n);
  await minePastEpochEnd(2n);
  await evm.sendOk(actors.resolver, v11, "resolveEpoch", [5n]);
  const ep5 = await evm.read(v11, "epochs", [5n]);
  assert.equal(ep5[8], false, "solo Epoch 5 must never trigger Surge jackpot");
  assert.equal(ep5[9], false, "solo Epoch 5 must never trigger Grand jackpot");

  const surgeBeforeSoloSweep = await evm.read(v11, "surgeJackpotPool");
  const grandBeforeSoloSweep = await evm.read(v11, "grandJackpotPool");
  const surgeRoundsBeforeSoloSweep = Number(await evm.read(v11, "surgeActiveRounds"));
  const grandRoundsBeforeSoloSweep = Number(await evm.read(v11, "grandActiveRounds"));
  assert.ok(surgeBeforeSoloSweep > 0n && grandBeforeSoloSweep > 0n, "both jackpot pools must be funded before solo sweep test");

  await evm.sendOk(actors.carol, v11, "placeBatchBetsBitmapForEpoch", [6n, fullMask, 10n * 10n ** 18n]);
  assert.equal((await evm.read(v11, "epochs", [6n]))[0], 250n * 10n ** 18n);
  await evm.mineBlock(864_000n); // 10 days wall-clock elapsed!
  await minePastEpochEnd(2n);
  await evm.sendOk(actors.resolver, v11, "resolveEpoch", [6n]);

  const ep6 = await evm.read(v11, "epochs", [6n]);
  assert.equal(ep6[8], false, "T-1.2b: solo 25-tile cover after 10 days AFK must NOT trigger Surge jackpot");
  assert.equal(ep6[9], false, "T-1.2b: solo 25-tile cover after 10 days AFK must NOT trigger Grand jackpot");
  assert.ok((await evm.read(v11, "surgeJackpotPool")) > surgeBeforeSoloSweep, "Surge pool must remain locked and grow on solo round");
  assert.ok((await evm.read(v11, "grandJackpotPool")) > grandBeforeSoloSweep, "Grand pool must remain locked and grow on solo round");
  assert.equal(Number(await evm.read(v11, "surgeActiveRounds")), surgeRoundsBeforeSoloSweep, "solo round must not increment surgeActiveRounds");
  assert.equal(Number(await evm.read(v11, "grandActiveRounds")), grandRoundsBeforeSoloSweep, "solo round must not increment grandActiveRounds");

  const carolClaimable = await evm.read(v11, "getClaimableSummary", [actors.carol.hex, [6n]]);
  assert.ok(carolClaimable[0] + carolClaimable[1] > 0n, "Carol must still have normal claimable win + Near-Miss payout from Epoch 6");

  // Reinvest must also enforce MIN_BET_PER_TILE (1 LINEA)
  await evm.sendRevert(actors.carol, v11, "reinvestBetsBitmapForEpoch", [7n, 1, 1n, [6n]], "BetBelowMinimum()");
  await evm.sendRevert(actors.carol, v11, "reinvestBetsBitmapForEpoch", [7n, 1, minBetPerTile - 1n, [6n]], "BetBelowMinimum()");

  // Let Epoch 7 sit idle past its end block so reinvestBetsBitmapForEpoch wakes Epoch 7 -> 8 atomically!
  await minePastEpochEnd(0n);
  const carolBalBeforeReinvest = await evm.read(token, "balanceOf", [actors.carol.hex]);
  const carolVaultBeforeReinvest = await evm.read(v11, "vaultBalance", [actors.carol.hex]);
  const reinvestStake = 50n * 10n ** 18n;
  await evm.sendOk(actors.carol, v11, "reinvestBetsBitmapForEpoch", [7n, 1, reinvestStake, [6n]]);
  assert.equal(await evm.read(v11, "currentEpoch"), 8n, "AFK reinvest must advance idle Epoch 7 into Epoch 8");
  const carolBalAfterReinvest = await evm.read(token, "balanceOf", [actors.carol.hex]);
  const carolVaultAfterReinvest = await evm.read(v11, "vaultBalance", [actors.carol.hex]);
  const totalCarolUsed = carolClaimable[0] + carolClaimable[1];
  assert.equal(carolBalAfterReinvest, carolBalBeforeReinvest, "surplus reinvest must not perform an extra ERC-20 transfer");
  assert.equal(
    carolVaultAfterReinvest - carolVaultBeforeReinvest,
    totalCarolUsed - reinvestStake,
    "reinvest surplus must credit Carol's vaultBalance to save gas and keep the slot warm",
  );

  // 4b. 1-TX reinvest auto-resolve of a funded 2-player Epoch 8 -> Epoch 9 (claims Epoch 8 winnings in the same tx)
  await evm.sendOk(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [8n, fullMask, 10n * 10n ** 18n]);
  assert.equal((await evm.read(v11, "epochs", [8n]))[0], 300n * 10n ** 18n);
  const end8 = await readEndBlock();
  await mineUntilBlock(end8 + 1n);
  await evm.sendRevert(actors.alice, v11, "reinvestBetsBitmapForEpoch", [9n, 1 << 2, 20n * 10n ** 18n, [8n]], "RevealBlockNotReached()"); // block end8+1
  const alicePreReinvestBal = await evm.read(token, "balanceOf", [actors.alice.hex]);
  const alicePreReinvestVault = await evm.read(v11, "vaultBalance", [actors.alice.hex]);
  await evm.sendOk(actors.alice, v11, "reinvestBetsBitmapForEpoch", [9n, 1 << 2, 20n * 10n ** 18n, [8n]]); // block end8+2 -> 1 tx
  assert.equal(await evm.read(v11, "currentEpoch"), 9n, "reinvest targeting epoch+1 must settle funded Epoch 8 and enter Epoch 9 in 1 tx");
  const aliceEp8AfterReinvest = await evm.read(v11, "getClaimableSummary", [actors.alice.hex, [8n]]);
  assert.deepEqual(aliceEp8AfterReinvest, [0n, 0n], "Epoch 8 settled & claimed atomically by reinvest");
  const alicePostReinvestBal = await evm.read(token, "balanceOf", [actors.alice.hex]);
  const alicePostReinvestVault = await evm.read(v11, "vaultBalance", [actors.alice.hex]);
  assert.ok(
    alicePostReinvestBal !== alicePreReinvestBal || alicePostReinvestVault !== alicePreReinvestVault,
    "reinvest settled Epoch 8 delta into wallet or vaultBalance",
  );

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

  // 6. Dormant >255-block recovery for funded solo Epoch 9: resolveEpoch window expires -> commitResolve ->
  // reveal window expires -> recommitResolve -> revealResolve
  const end9 = await readEndBlock();
  await mineUntilBlock(end9 + 258n);
  await evm.sendRevert(actors.resolver, v11, "resolveEpoch", [9n], "RevealWindowExpired()");
  await evm.sendOk(actors.resolver, v11, "commitResolve", [9n]);
  await evm.sendRevert(actors.resolver, v11, "recommitResolve", [9n], "RevealWindowStillActive()");
  await mineUntilBlock(evm.blockNumber + 258n);
  await evm.sendRevert(actors.resolver, v11, "revealResolve", [9n], "RevealWindowExpired()");
  await evm.sendRevert(actors.resolver, v11, "resolveEpoch", [9n], "RevealWindowExpired()");
  await evm.sendOk(actors.resolver, v11, "recommitResolve", [9n]);
  await evm.mineBlock(2n);
  await evm.mineBlock(2n);
  await evm.sendOk(actors.resolver, v11, "revealResolve", [9n]);
  assert.equal(await evm.read(v11, "currentEpoch"), 10n);
  const ep9 = await evm.read(v11, "epochs", [9n]);
  assert.equal(ep9[6], true, "fallback-resolved Epoch 9 must record resolveCommitted");

  // 7. Epoch-bound, input validation, 1-bet-per-epoch, amount overflow, double-claim, and access-control guards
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
  await evm.sendRevert(actors.alice, v11, "queueEpochBlocks", [15n], "OwnableUnauthorizedAccount(address)");
  await evm.sendRevert(actors.alice, v11, "publishSeasonMerkleRoot", [2n, merkleRoot, 1n], "OwnableUnauthorizedAccount(address)");

  // 8. Treasury + epoch-duration + epoch-blocks timelocks, then Season recycle delay
  await evm.sendRevert(actors.owner, v11, "queueEpochBlocks", [4n], "InvalidEpochBlocks()");
  await evm.sendRevert(actors.owner, v11, "queueEpochBlocks", [601n], "InvalidEpochBlocks()");
  await evm.sendOk(actors.owner, v11, "queueTreasuryRecipient", [actors.carol.hex]);
  await evm.sendRevert(actors.owner, v11, "applyTreasuryRecipient", [], "TimelockNotReached()");
  await evm.sendOk(actors.owner, v11, "queueEpochDuration", [30n]);
  await evm.sendRevert(actors.owner, v11, "applyEpochDuration", [], "TimelockNotReached()");
  await evm.sendOk(actors.owner, v11, "queueEpochBlocks", [15n]);
  await evm.sendRevert(actors.owner, v11, "applyEpochBlocks", [], "TimelockNotReached()");
  const treasuryDelay = 24n * 3600n;
  await evm.mineBlock(treasuryDelay + 1n);
  await evm.sendOk(actors.owner, v11, "applyTreasuryRecipient", []);
  assert.equal((await evm.read(v11, "treasuryRecipient")).toLowerCase(), actors.carol.hex.toLowerCase());
  await evm.sendOk(actors.owner, v11, "applyEpochDuration", []);
  assert.equal(await evm.read(v11, "epochDuration"), 30n);
  await evm.sendOk(actors.owner, v11, "applyEpochBlocks", []);
  assert.equal(await evm.read(v11, "epochBlocks"), 15n);

  const seasonRecycleDelay = 30n * 24n * 3600n;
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

  // 9. Constant per-round Surge odds (1/120, no deterministic pity cliff): play multi-player rounds until Surge triggers
  // Settle solo Epoch 10 first (1-tx) -- the new 30s duration (15 blocks) applies from Epoch 11 onward.
  await minePastEpochEnd(2n);
  await evm.sendOk(actors.resolver, v11, "resolveEpoch", [10n]);
  let surgeTriggered = false;
  let multiPlayerRoundsPlayed = 0;
  let maxSurgeCounterSeen = Number(await evm.read(v11, "surgeActiveRounds"));
  for (let i = 0; i < 600; i += 1) {
    const epNum = await evm.read(v11, "currentEpoch");
    await evm.sendOk(actors.alice, v11, "placeBatchBetsBitmapForEpoch", [epNum, fullMask, minBetPerTile]);
    await evm.sendOk(actors.bob, v11, "placeBatchBetsBitmapForEpoch", [epNum, 1, minBetPerTile]);
    await minePastEpochEnd(2n);
    await evm.sendOk(actors.resolver, v11, "resolveEpoch", [epNum]);
    multiPlayerRoundsPlayed += 1;
    const settled = await evm.read(v11, "epochs", [epNum]);
    const counterNow = Number(await evm.read(v11, "surgeActiveRounds"));
    if (counterNow > maxSurgeCounterSeen) maxSurgeCounterSeen = counterNow;
    if (settled[8]) {
      surgeTriggered = true;
      assert.equal(counterNow, 0, "surgeActiveRounds must reset to 0 after Surge win");
      assert.equal(await evm.read(v11, "surgeJackpotPool"), 0n, "surgeJackpotPool must empty completely on Surge win");
      break;
    }
  }
  assert.equal(surgeTriggered, true, "Constant 1/120 Surge Jackpot must trigger during multi-player simulation");

  // Conservation floor: contract ERC-20 balance >= sum of all active pools + vaults + escrow + pending treasury/xp/rollover
  const contractBal = await evm.read(token, "balanceOf", [v11.address.toString()]);
  const accountedMin =
    (await evm.read(v11, "surgeJackpotPool")) +
    (await evm.read(v11, "grandJackpotPool")) +
    (await evm.read(v11, "rolloverPool")) +
    (await evm.read(v11, "pendingTreasuryFee")) +
    (await evm.read(v11, "xpMerklePool")) +
    (await evm.read(v11, "totalStandingEscrow")) +
    (await evm.read(v11, "vaultBalance", [actors.resolver.hex])) +
    (await evm.read(v11, "vaultBalance", [actors.alice.hex])) +
    (await evm.read(v11, "vaultBalance", [actors.bob.hex])) +
    (await evm.read(v11, "vaultBalance", [actors.carol.hex]));
  assert.ok(contractBal >= accountedMin, "contract token balance must always back all internal pools and vaults");

  // 10. V11.3 Comprehensive Vault, Auto-Settle, Standing Order, Solo/AFK Guard, Cancel, Cursor Settle & Gas Benchmark
  const v3 = await evm.deploy(actors.owner, compiled.game, [
    token.address.toString(),
    actors.owner.hex,
    actors.treasury.hex,
    60n,
    10n,
  ]);
  for (const user of [actors.alice, actors.bob, actors.carol]) {
    await evm.sendOk(user, token, "approve", [v3.address.toString(), MAX_UINT256]);
  }
  const readV3End = async () => BigInt(await evm.read(v3, "epochEndBlock"));
  const mineV3Past = async (extra = 2n) => {
    const end = await readV3End();
    await mineUntilBlock(end + extra);
  };

  // 10a. Level 1 & Level 2: Vault deposit/withdraw, zero-transfer bet, auto-settlement, generation-tagged tile pool reuse
  const gasBench = {};
  await evm.sendRevert(actors.alice, v3, "deposit", [0n], "ZeroAmount()");
  await evm.sendRevert(actors.alice, v3, "withdraw", [1n], "InsufficientVaultBalance()");
  await evm.sendOk(actors.alice, v3, "deposit", [100n * 10n ** 18n]);
  assert.equal(await evm.read(v3, "vaultBalance", [actors.alice.hex]), 100n * 10n ** 18n);
  await evm.sendOk(actors.alice, v3, "withdraw", [20n * 10n ** 18n]);
  assert.equal(await evm.read(v3, "vaultBalance", [actors.alice.hex]), 80n * 10n ** 18n);

  // Pure-vault bet (0 ERC-20 transfer) vs wallet-direct bet, across 1, 5, 12, 25 tiles
  for (const tiles of [1, 5, 12, 25]) {
    const epNum = await evm.read(v3, "currentEpoch");
    const mask = (1 << tiles) - 1;
    // Ensure Alice has enough in vault for pure-vault benchmark
    const needed = BigInt(tiles) * minBetPerTile;
    const curVault = await evm.read(v3, "vaultBalance", [actors.alice.hex]);
    if (curVault < needed) {
      await evm.sendOk(actors.alice, v3, "deposit", [needed - curVault]);
    }
    const rVault = await evm.sendOk(actors.alice, v3, "placeBatchBetsBitmapForEpoch", [epNum, mask, minBetPerTile]);
    const rWallet = await evm.sendOk(actors.bob, v3, "placeBatchBetsBitmapForEpoch", [epNum, mask, minBetPerTile]);
    await mineV3Past(2n);
    const rRes = await evm.sendOk(actors.resolver, v3, "resolveEpoch", [epNum]);
    gasBench[`tiles_${tiles}`] = {
      vaultBetGas: rVault.totalGasSpent.toString(),
      walletBetGas: rWallet.totalGasSpent.toString(),
      resolveGas: rRes.totalGasSpent.toString(),
    };
  }
  // Verify generation-tagged _activeTilePools isolates historical epochs cleanly
  const ep4Info = await evm.read(v3, "epochs", [4n]);
  const ep4WinTile = Number(ep4Info[5]);
  assert.equal(await evm.read(v3, "tilePools", [4n, BigInt(ep4WinTile)]), 2n * minBetPerTile, "resolved epoch winningTilePool must stay readable");
  const curV3Ep = await evm.read(v3, "currentEpoch");
  assert.equal(await evm.read(v3, "tilePools", [curV3Ep, 1n]), 0n, "fresh epoch must see 0 manual pool via generation tag");

  // Auto-settlement of Alice's activeBet on next bet + claimAndWithdraw
  await evm.sendOk(actors.alice, v3, "placeBatchBetsBitmapForEpoch", [curV3Ep, fullMask, minBetPerTile]);
  await evm.sendOk(actors.bob, v3, "placeBatchBetsBitmapForEpoch", [curV3Ep, 1, minBetPerTile]);
  await mineV3Past(2n);
  await evm.sendOk(actors.resolver, v3, "resolveEpoch", [curV3Ep]);
  const aliceVaultBeforeAutoSettle = await evm.read(v3, "vaultBalance", [actors.alice.hex]);
  const claimablePreview = await evm.read(v3, "getTotalClaimable", [actors.alice.hex]);
  assert.ok(claimablePreview[1] + claimablePreview[2] > 0n, "Alice must have auto-settleable reward from 25-tile bet");
  const nextEpForAuto = await evm.read(v3, "currentEpoch");
  await evm.sendOk(actors.alice, v3, "placeBatchBetsBitmapForEpoch", [nextEpForAuto, 1, minBetPerTile]);
  assert.ok(
    (await evm.read(v3, "vaultBalance", [actors.alice.hex])) >= aliceVaultBeforeAutoSettle,
    "auto-settle must credit prior round rewards before funding new bet",
  );
  // Settle nextEpForAuto with Bob and test claimAndWithdraw
  await evm.sendOk(actors.bob, v3, "placeBatchBetsBitmapForEpoch", [nextEpForAuto, fullMask, minBetPerTile]);
  await mineV3Past(2n);
  await evm.sendOk(actors.resolver, v3, "resolveEpoch", [nextEpForAuto]);
  const resolverVaultBefore = await evm.read(v3, "vaultBalance", [actors.resolver.hex]);
  assert.ok(resolverVaultBefore > 0n);
  const resTokenBefore = await evm.read(token, "balanceOf", [actors.resolver.hex]);
  await evm.sendOk(actors.resolver, v3, "claimAndWithdraw", []);
  assert.equal((await evm.read(token, "balanceOf", [actors.resolver.hex])) - resTokenBefore, resolverVaultBefore);
  assert.equal(await evm.read(v3, "vaultBalance", [actors.resolver.hex]), 0n);

  // 10b. Level 3: Standing Orders, Solo/AFK Guard, Cancellation Matrix & Cursor Settlement (50 rounds)
  // Validation bounds
  const epSoloTest = await evm.read(v3, "currentEpoch");
  assert.equal(await evm.read(v3, "MAX_STANDING_EPOCHS"), 1000, "V11.4 must expose MAX_STANDING_EPOCHS = 1000");
  await evm.sendRevert(actors.carol, v3, "placeStandingOrder", [epSoloTest, 1, minBetPerTile, 1], "InvalidStandingEpochs()");
  await evm.sendRevert(actors.carol, v3, "placeStandingOrder", [epSoloTest, 1, minBetPerTile, 1001], "InvalidStandingEpochs()");

  // Carol places immediate 5-epoch standing order alone -> Solo/AFK Guard test
  const carolTokBeforeSolo = await evm.read(token, "balanceOf", [actors.carol.hex]);
  const soGas5 = await evm.sendOk(actors.carol, v3, "placeStandingOrder", [epSoloTest, 0b111, minBetPerTile, 5]);
  gasBench.standingOrder5EpochsGas = soGas5.totalGasSpent.toString();
  assert.equal(await evm.read(v3, "isSoloStandingPaused"), true, "1 standing-only bettor must mark epoch solo-paused");
  // Mutual exclusion with manual bet and second standing order
  await evm.sendRevert(actors.carol, v3, "placeBatchBetsBitmapForEpoch", [epSoloTest, 1, minBetPerTile], "AlreadyBetInEpoch()");
  await evm.sendRevert(actors.carol, v3, "placeStandingOrder", [epSoloTest + 1n, 1, minBetPerTile, 2], "StandingOrderAlreadyActive()");

  // Even past epochEndBlock, solo standing epoch MUST REVERT on resolveEpoch, commitResolve, and piggyback resolve!
  await mineV3Past(2n);
  await evm.sendRevert(actors.resolver, v3, "resolveEpoch", [epSoloTest], "SoloStandingEpochCannotResolve()");
  await evm.sendRevert(actors.alice, v3, "placeBatchBetsBitmapForEpoch", [epSoloTest + 1n, 1, minBetPerTile], "SoloStandingEpochCannotResolve()");
  await mineUntilBlock((await readV3End()) + 260n);
  await evm.sendRevert(actors.resolver, v3, "commitResolve", [epSoloTest], "SoloStandingEpochCannotResolve()");
  // Carol herself cannot wake her solo epoch
  await evm.sendRevert(actors.carol, v3, "placeBatchBetsBitmapForEpoch", [epSoloTest, 1, minBetPerTile], "AlreadyBetInEpoch()");

  // Cancel while solo-paused -> 100% refund of current + future epochs (0% loss!)
  await evm.sendOk(actors.carol, v3, "cancelStandingOrder", [true]);
  assert.equal(await evm.read(token, "balanceOf", [actors.carol.hex]), carolTokBeforeSolo, "cancelling solo standing order must refund 100% with 0 fees");
  assert.equal(await evm.read(v3, "isSoloStandingPaused"), false);
  await evm.sendRevert(actors.carol, v3, "cancelStandingOrder", [true], "NothingToCancel()");

  // Solo wake by 2nd player: Carol places solo standing order on the woken epoch, expires, Bob joins expectedEpoch=cur to wake & play!
  const epBeforeWake = await evm.read(v3, "currentEpoch");
  await evm.sendOk(actors.carol, v3, "placeStandingOrder", [epBeforeWake, 0b111, minBetPerTile, 3]);
  const epWake = await evm.read(v3, "currentEpoch");
  await mineV3Past(5n);
  await evm.sendOk(actors.bob, v3, "placeBatchBetsBitmapForEpoch", [epWake, 1 << 4, minBetPerTile]);
  assert.equal(await evm.read(v3, "isSoloStandingPaused"), false, "2nd bettor must clear solo pause");
  assert.equal((await evm.read(v3, "epochs", [epWake]))[0], 4n * minBetPerTile);
  await mineV3Past(2n);
  await evm.sendOk(actors.resolver, v3, "resolveEpoch", [epWake]);
  assert.equal(await evm.read(v3, "currentEpoch"), epWake + 1n);

  // Cancel mid-order when opponents exist (future epochs refunded, current epoch continues)
  await evm.sendOk(actors.bob, v3, "placeBatchBetsBitmapForEpoch", [epWake + 1n, 1, minBetPerTile]);
  const carolTokMid = await evm.read(token, "balanceOf", [actors.carol.hex]);
  await evm.sendOk(actors.carol, v3, "cancelStandingOrder", [true]);
  assert.equal((await evm.read(token, "balanceOf", [actors.carol.hex])) - carolTokMid, 3n * minBetPerTile, "mid-cancel must refund remaining 1 future epoch (3 LINEA)");
  await evm.sendRevert(actors.carol, v3, "cancelStandingOrder", [true], "NothingToCancel()");
  await mineV3Past(2n);
  await evm.sendOk(actors.resolver, v3, "resolveEpoch", [epWake + 1n]);

  // Future-start standing order (start = currentEpoch + 1) + cancel before start -> 100% refund to vaultBalance
  const epFutureBase = await evm.read(v3, "currentEpoch");
  await evm.sendOk(actors.carol, v3, "placeStandingOrder", [epFutureBase + 1n, 1, minBetPerTile, 4]);
  const soBeforeStart = await evm.read(v3, "getStandingOrder", [actors.carol.hex]);
  assert.equal(BigInt(soBeforeStart[0]), epFutureBase + 1n);
  const carolVaultPreCancel = await evm.read(v3, "vaultBalance", [actors.carol.hex]);
  await evm.sendOk(actors.carol, v3, "cancelStandingOrder", [false]);
  assert.equal((await evm.read(v3, "vaultBalance", [actors.carol.hex])) - carolVaultPreCancel, 4n * minBetPerTile);

  // 50-round Standing Order + Cursor Settle (partial 10 + remainder) + gas benchmark
  const ep50Start = await evm.read(v3, "currentEpoch");
  const so50Res = await evm.sendOk(actors.carol, v3, "placeStandingOrder", [ep50Start, 0b11111, minBetPerTile, 50]);
  gasBench.standingOrder50Epochs5TilesGas = so50Res.totalGasSpent.toString();
  gasBench.standingOrder50AmortizedPerRound = (so50Res.totalGasSpent / 50n).toString();
  for (let r = 0; r < 50; r += 1) {
    const e = await evm.read(v3, "currentEpoch");
    await evm.sendOk(actors.bob, v3, "placeBatchBetsBitmapForEpoch", [e, 1 << (r % 25), minBetPerTile]);
    await mineV3Past(2n);
    await evm.sendOk(actors.resolver, v3, "resolveEpoch", [e]);
  }
  const soPending = await evm.read(v3, "getTotalClaimable", [actors.carol.hex]);
  assert.equal(soPending[5], 50, "all 50 finished epochs must be unsettled before cursor settle");
  await evm.sendOk(actors.carol, v3, "settleStandingOrder", [10]);
  const soAfter10 = await evm.read(v3, "getTotalClaimable", [actors.carol.hex]);
  assert.equal(soAfter10[5], 40, "40 epochs must remain after partial settleStandingOrder(10)");
  await evm.sendOk(actors.carol, v3, "settleStandingOrder", [40]);
  const soFinal = await evm.read(v3, "getStandingOrder", [actors.carol.hex]);
  assert.equal(soFinal[3], 0, "completed standing order must clear after settling all epochs");
  await evm.sendRevert(actors.carol, v3, "settleStandingOrder", [10], "NothingToClaim()");

  // 10c. V11.4 1,000-round Standing Order + getTileData Parity + Overwrite Protection + 250-Epoch Chunked Settle
  const ep1000Start = await evm.read(v3, "currentEpoch");
  const mask1And25 = (1 << 0) | (1 << 24);
  const so1000Res = await evm.sendOk(actors.carol, v3, "placeStandingOrder", [ep1000Start, mask1And25, minBetPerTile, 1000]);
  gasBench.standingOrder1000Epochs2TilesGas = so1000Res.totalGasSpent.toString();

  const liveTileData = await evm.read(v3, "getTileData", [ep1000Start]);
  assert.equal(liveTileData[0][0], minBetPerTile, "getTileData(currentEpoch) must include tile 1");
  assert.equal(liveTileData[0][24], minBetPerTile, "getTileData(currentEpoch) must include tile 25");
  assert.equal(liveTileData[0][1], 0n, "getTileData(currentEpoch) must leave untouched tile 2 at 0");

  for (let r = 0; r < 300; r += 1) {
    const e = await evm.read(v3, "currentEpoch");
    await evm.sendOk(actors.bob, v3, "placeBatchBetsBitmapForEpoch", [e, 1 << 1, minBetPerTile]);
    await mineV3Past(2n);
    await evm.sendOk(actors.resolver, v3, "resolveEpoch", [e]);
  }

  const ep1000Info = await evm.read(v3, "epochs", [ep1000Start]);
  const ep1000WinTile = Number(ep1000Info[5]);
  const pastTileData = await evm.read(v3, "getTileData", [ep1000Start]);
  assert.equal(
    pastTileData[0][ep1000WinTile - 1],
    await evm.read(v3, "tilePools", [ep1000Start, BigInt(ep1000WinTile)]),
    "getTileData(resolvedPastEpoch) must match winningTilePool",
  );

  assert.equal(
    (await evm.read(v3, "getTotalClaimable", [actors.carol.hex]))[5],
    300,
    "300 finished rounds must be unsettled after 300 resolved epochs",
  );

  // Cancel mid-order -> refunds remaining 700 epochs (1400 LINEA) to vaultBalance
  const carolVaultPre1000Cancel = await evm.read(v3, "vaultBalance", [actors.carol.hex]);
  await evm.sendOk(actors.carol, v3, "cancelStandingOrder", [false]);
  assert.equal(
    (await evm.read(v3, "vaultBalance", [actors.carol.hex])) - carolVaultPre1000Cancel,
    700n * 2n * minBetPerTile,
    "mid-cancel on 1000-round order must refund remaining 700 epochs",
  );

  // Resolve current epoch so cancelled order ends with 301 unsettled finished epochs (> MAX_AUTO_SETTLE_EPOCHS = 250)
  const epCancelCur = await evm.read(v3, "currentEpoch");
  await evm.sendOk(actors.bob, v3, "placeBatchBetsBitmapForEpoch", [epCancelCur, 1 << 1, minBetPerTile]);
  await mineV3Past(2n);
  await evm.sendOk(actors.resolver, v3, "resolveEpoch", [epCancelCur]);

  // Overwrite protection: cannot place a new standing order while >250 unsettled epochs remain
  const epAfterCancel = await evm.read(v3, "currentEpoch");
  await evm.sendRevert(
    actors.carol,
    v3,
    "placeStandingOrder",
    [epAfterCancel, 1, minBetPerTile, 2],
    "UnsettledStandingOrder()",
  );

  const settle250Res = await evm.sendOk(actors.carol, v3, "settleStandingOrder", [250]);
  gasBench.settleStandingOrder250Gas = settle250Res.totalGasSpent.toString();
  assert.equal(
    (await evm.read(v3, "getTotalClaimable", [actors.carol.hex]))[5],
    50,
    "50 epochs must remain after settleStandingOrder(250) on 300 unsettled epochs",
  );

  await evm.sendOk(actors.carol, v3, "claimAndWithdraw", []);
  const soCleared = await evm.read(v3, "getStandingOrder", [actors.carol.hex]);
  assert.equal(soCleared[3], 0, "claimAndWithdraw must settle remaining <=250 epochs and clear standing order");

  // Zero-win standing order chunk: claimAndWithdraw must commit settledThroughEpoch and clear without reverting NothingToClaim
  const epZeroCheck = await evm.read(v3, "currentEpoch");
  const carolVaultBeforeZero = await evm.read(v3, "vaultBalance", [actors.carol.hex]);
  if (carolVaultBeforeZero > 0n) {
    await evm.sendOk(actors.carol, v3, "withdraw", [carolVaultBeforeZero]);
  }
  await evm.sendOk(actors.carol, v3, "placeStandingOrder", [epZeroCheck, 1 << 0, minBetPerTile, 2]);
  for (let r = 0; r < 2; r += 1) {
    const e = await evm.read(v3, "currentEpoch");
    await evm.sendOk(actors.bob, v3, "placeBatchBetsBitmapForEpoch", [e, 1 << 24, minBetPerTile]);
    await mineV3Past(2n);
    await evm.sendOk(actors.resolver, v3, "resolveEpoch", [e]);
  }
  await evm.sendOk(actors.carol, v3, "claimAndWithdraw", []);
  const soAfterZeroClaim = await evm.read(v3, "getStandingOrder", [actors.carol.hex]);
  assert.equal(soAfterZeroClaim[3], 0, "claimAndWithdraw must clear finished standing order even when payout is 0");
  await evm.sendRevert(actors.carol, v3, "claimAndWithdraw", [], "NothingToClaim()");

  // V11.6 >250-epoch standing order test: 260 consecutive losing rounds followed by a guaranteed win at offset 265!
  // Proves zero starvation / zero lost claims via claimAll([winEpoch]) and O(N) getClaimableSummary dedup.
  const epLongStart = await evm.read(v3, "currentEpoch");
  await evm.sendOk(actors.carol, v3, "placeStandingOrder", [epLongStart, 1 << 0, minBetPerTile, 305]);
  const predictTile = (rHashHex, epNum, poolWei) => {
    const seed = BigInt(
      keccak256(
        encodeAbiParameters(
          [{ type: "bytes32" }, { type: "uint256" }, { type: "uint256" }, { type: "address" }],
          [rHashHex, epNum, poolWei, v3.address.toString()],
        ),
      ),
    );
    return Number((seed % 25n) + 1n);
  };
  const mineControlledEntropyBlock = async (epNum, poolWei, predicate) => {
    const end = await readV3End();
    await mineUntilBlock(end + 1n);
    for (let tries = 0; tries < 500; tries += 1) {
      const candidate = evm.makeBlock(evm.blockNumber);
      const tile = predictTile(bytesToHex(candidate.hash()), epNum, poolWei);
      if (predicate(tile)) {
        await evm.mineBlock(0n);
        await evm.mineBlock(2n);
        return tile;
      }
      evm.timestamp += 1n;
    }
    throw new Error(`Could not find deterministic entropy block for epoch ${epNum}`);
  };

  let winEpoch265 = 0n;
  const losingWindow = [];
  for (let r = 0; r < 275; r += 1) {
    const e = await evm.read(v3, "currentEpoch");
    await evm.sendOk(actors.bob, v3, "placeBatchBetsBitmapForEpoch", [e, 1 << 24, minBetPerTile]);
    const poolWei = 2n * minBetPerTile;
    if (r < 260) {
      // Corner tile #1 has winning tile 1 and adjacent tiles 2, 6 -> force 0 payout across 260 consecutive rounds!
      await mineControlledEntropyBlock(e, poolWei, (tile) => tile !== 1 && tile !== 2 && tile !== 6);
      losingWindow.push(e);
    } else if (r === 265) {
      await mineControlledEntropyBlock(e, poolWei, (tile) => tile === 1);
      winEpoch265 = e;
    } else {
      await mineControlledEntropyBlock(e, poolWei, (tile) => tile !== 1 && tile !== 2 && tile !== 6);
    }
    await evm.sendOk(actors.resolver, v3, "resolveEpoch", [e]);
  }
  assert.ok(winEpoch265 > epLongStart + 260n, "winEpoch265 must be past MAX_AUTO_SETTLE_EPOCHS=250");
  assert.deepEqual(
    await evm.read(v3, "getClaimableSummary", [actors.carol.hex, losingWindow]),
    [0n, 0n],
    "first 260 standing-order rounds must have 0 claimable payout",
  );
  const expectedWin265 = await evm.read(v3, "getClaimableSummary", [actors.carol.hex, [winEpoch265]]);
  assert.ok(expectedWin265[0] > 0n, "epoch at offset 265 must have a positive win payout");
  // O(N) bitset deduplication: duplicate/unsorted epochs must not double-count
  assert.deepEqual(
    await evm.read(v3, "getClaimableSummary", [actors.carol.hex, [winEpoch265, epLongStart, winEpoch265, winEpoch265]]),
    expectedWin265,
    "getClaimableSummary must deduplicate duplicate standing-order epochs in O(N)",
  );
  // Bounded getTotalClaimable must report full 275 unsettled epochs while capping scan to first 250 (0 payout)
  const boundedPreview = await evm.read(v3, "getTotalClaimable", [actors.carol.hex]);
  assert.equal(boundedPreview[5], 275, "getTotalClaimable must report full unsettledStandingEpochs count");
  assert.equal(boundedPreview[3], 0n, "bounded getTotalClaimable scans first 250 losing epochs without OOG");

  // Single-tx claimAll([winEpoch265]) must NOT revert NothingToClaim() and MUST pay epoch 265!
  const carolBalBeforeLongClaim = await evm.read(token, "balanceOf", [actors.carol.hex]);
  const longClaimRes = await evm.sendOk(actors.carol, v3, "claimAll", [[winEpoch265]]);
  gasBench.claimAllPast250EpochsGas = longClaimRes.totalGasSpent.toString();
  const carolBalAfterLongClaim = await evm.read(token, "balanceOf", [actors.carol.hex]);
  assert.equal(
    carolBalAfterLongClaim - carolBalBeforeLongClaim,
    expectedWin265[0] + expectedWin265[1],
    "claimAll([winEpoch265]) past 260 losing epochs must pay exact winning reward in 1 tx",
  );
  assert.equal(await evm.read(v3, "rewardClaimed", [winEpoch265, actors.carol.hex]), true, "winEpoch265 must be marked claimed");
  assert.equal(
    (await evm.read(v3, "getTotalClaimable", [actors.carol.hex]))[5],
    9,
    "remaining 9 settled-past epochs (266..274) must stay intact and unsettled",
  );
  // Claiming remaining all-loss standing chunk via claimAll must advance settledThroughEpoch cleanly without reverting
  await evm.sendOk(actors.carol, v3, "claimAll", [[winEpoch265 + 9n]]);
  assert.equal((await evm.read(v3, "getTotalClaimable", [actors.carol.hex]))[5], 0);
  // Cancel remaining future rounds (275..304) while solo-paused -> refunds current + future epochs and clears standing order
  await evm.sendOk(actors.carol, v3, "cancelStandingOrder", [true]);
  const soAfterLongCancel = await evm.read(v3, "getStandingOrder", [actors.carol.hex]);
  assert.equal(soAfterLongCancel[3], 0, "solo cancel after settling through cur-1 must clear standing order cleanly");
  await evm.sendRevert(actors.carol, v3, "settleStandingOrder", [10], "NothingToClaim()");
  // Advance past the now-empty epoch so subsequent tests start fresh
  await mineV3Past(2n);
  await evm.sendOk(actors.resolver, v3, "resolveEpoch", [await evm.read(v3, "currentEpoch")]);

  // Compact packed calldata entrypoints (betPacked / standingOrderPacked) + front-run-safe depositWithPermit
  const epPacked = await evm.read(v3, "currentEpoch");
  const packedBetWord = epPacked | (BigInt(1 << 4) << 64n) | (minBetPerTile << 96n);
  await evm.sendRevert(actors.alice, v3, "betPacked", [packedBetWord | (1n << 224n)], "AmountOverflow()");
  const packedBetRes = await evm.sendOk(actors.alice, v3, "betPacked", [packedBetWord]);
  gasBench.betPackedGas = packedBetRes.totalGasSpent.toString();
  assert.equal(
    await evm.read(v3, "userTileBets", [epPacked, 5n, actors.alice.hex]),
    minBetPerTile,
    "betPacked must credit exact tile bet",
  );
  const packedOrderWord =
    epPacked | (BigInt(1 << 9) << 64n) | (2n << 96n) | (minBetPerTile << 112n);
  await evm.sendRevert(actors.carol, v3, "standingOrderPacked", [packedOrderWord | (1n << 240n)], "AmountOverflow()");
  const packedSoRes = await evm.sendOk(actors.carol, v3, "standingOrderPacked", [packedOrderWord]);
  gasBench.standingOrderPackedGas = packedSoRes.totalGasSpent.toString();
  const soPacked = await evm.read(v3, "getStandingOrder", [actors.carol.hex]);
  assert.equal(soPacked[3], 1 << 9, "standingOrderPacked must activate standing order with exact tileMask");
  await evm.sendOk(actors.carol, v3, "cancelStandingOrder", [true]);

  const vaultBeforePermit = await evm.read(v3, "vaultBalance", [actors.bob.hex]);
  await evm.sendOk(actors.bob, v3, "depositWithPermit", [
    minBetPerTile,
    BigInt(Math.floor(Date.now() / 1000) + 3600),
    27,
    "0x" + "11".repeat(32),
    "0x" + "22".repeat(32),
  ]);
  assert.equal(
    await evm.read(v3, "vaultBalance", [actors.bob.hex]),
    vaultBeforePermit + minBetPerTile,
    "depositWithPermit must tolerate front-run/unsupported permit and pull via allowance safely",
  );

  // Full V3 solvency invariant check
  const v3ContractBal = await evm.read(token, "balanceOf", [v3.address.toString()]);
  const v3Accounted =
    (await evm.read(v3, "surgeJackpotPool")) +
    (await evm.read(v3, "grandJackpotPool")) +
    (await evm.read(v3, "rolloverPool")) +
    (await evm.read(v3, "pendingTreasuryFee")) +
    (await evm.read(v3, "xpMerklePool")) +
    (await evm.read(v3, "totalStandingEscrow")) +
    (await evm.read(v3, "vaultBalance", [actors.resolver.hex])) +
    (await evm.read(v3, "vaultBalance", [actors.alice.hex])) +
    (await evm.read(v3, "vaultBalance", [actors.bob.hex])) +
    (await evm.read(v3, "vaultBalance", [actors.carol.hex]));
  assert.ok(v3ContractBal >= v3Accounted, "V11.3 token balance must always back all pools, vaults, and standing escrow");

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
  // Verify RESOLVE_ABI includes custom errors + isSoloStandingPaused so keeper/bootstrap decode reverts cleanly
  assert.ok(
    v11AbiTs.includes("export const RESOLVE_ABI =") &&
      v11AbiTs.slice(v11AbiTs.indexOf("export const RESOLVE_ABI =")).includes('"name": "isSoloStandingPaused"') &&
      v11AbiTs.slice(v11AbiTs.indexOf("export const RESOLVE_ABI =")).includes('"name": "RevealWindowExpired"') &&
      v11AbiTs.slice(v11AbiTs.indexOf("export const RESOLVE_ABI =")).includes('"name": "SoloStandingEpochCannotResolve"'),
    "RESOLVE_ABI must include isSoloStandingPaused and custom errors",
  );

  console.log(
    JSON.stringify({
      status: "passed",
      contract: "LineaOreV11",
      version: "V11.6-eip170-headroom-unbounded-standing-claims",
      runtimeBytes: compiled.game.runtimeBytes,
      eip170Limit: EIP_170_LIMIT,
      adjacentExampleFrom13: getAdjacentTile(13),
      multiPlayerRoundsUntilSurge: multiPlayerRoundsPlayed,
      claimAllGas: claimAllGas === undefined ? null : claimAllGas.toString(),
      gasBench,
      extraInvariants: true,
    }),
  );
}

runV11Tests().catch((err) => {
  console.error(err);
  process.exit(1);
});

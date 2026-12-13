import assert from "node:assert/strict";
import { createBlock } from "@ethereumjs/block";
import { Common, Hardfork, Mainnet } from "@ethereumjs/common";
import { createLegacyTx } from "@ethereumjs/tx";
import {
  Account,
  Address,
  bytesToHex,
  createAddressFromPrivateKey,
  hexToBytes,
} from "@ethereumjs/util";
import { createVM, runTx } from "@ethereumjs/vm";
import solc from "solc";
import {
  custom,
  decodeFunctionResult,
  encodeAbiParameters,
  encodeDeployData,
  encodeFunctionData,
  serializeErc6492Signature,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

const chatSignatureModule = await import("../app/api/_lib/chatSignatureVerification.ts");
const {
  createChatSignatureRpcWitnesses,
  verifyChatWalletMessage,
} = chatSignatureModule.default ?? chatSignatureModule;

const WALLET_AND_FACTORY_SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract MockERC1271Wallet {
    bytes4 internal constant MAGICVALUE = 0x1626ba7e;
    address public immutable owner;

    constructor(address _owner) {
        owner = _owner;
    }

    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        if (signature.length != 65) return 0xffffffff;
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 32))
            v := byte(0, calldataload(add(signature.offset, 64)))
        }
        if (v < 27) v += 27;
        address recovered = ecrecover(hash, v, r, s);
        return recovered != address(0) && recovered == owner ? MAGICVALUE : bytes4(0xffffffff);
    }
}

contract MockERC6492Factory {
    function deploy(address owner, bytes32 salt) external returns (address wallet) {
        wallet = address(new MockERC1271Wallet{salt: salt}(owner));
    }

    function predictAddress(address owner, bytes32 salt) external view returns (address) {
        bytes memory initCode = abi.encodePacked(type(MockERC1271Wallet).creationCode, abi.encode(owner));
        bytes32 digest = keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, keccak256(initCode)));
        return address(uint160(uint256(digest)));
    }
}
`;

function compileMocks() {
  const out = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: "Solidity",
        sources: { "MockSmartWallets.sol": { content: WALLET_AND_FACTORY_SOURCE } },
        settings: {
          optimizer: { enabled: true, runs: 200 },
          evmVersion: "prague",
          outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
        },
      }),
    ),
  );
  const errors = (out.errors ?? []).filter((entry) => entry.severity === "error");
  assert.deepEqual(errors, [], "MockSmartWallets.sol must compile cleanly");
  const wallet = out.contracts["MockSmartWallets.sol"].MockERC1271Wallet;
  const factory = out.contracts["MockSmartWallets.sol"].MockERC6492Factory;
  return {
    wallet: { abi: wallet.abi, bytecode: `0x${wallet.evm.bytecode.object}` },
    factory: { abi: factory.abi, bytecode: `0x${factory.evm.bytecode.object}` },
  };
}

class EvmWitnessNode {
  static async create() {
    const common = new Common({ chain: Mainnet, hardfork: Hardfork.Prague });
    const vm = await createVM({ common });
    const deployerKey = hexToBytes(`0x${"0".repeat(62)}11`);
    const deployerAddress = createAddressFromPrivateKey(deployerKey);
    await vm.stateManager.putAccount(
      deployerAddress,
      new Account(0n, 100n * 10n ** 18n),
    );
    return new EvmWitnessNode(vm, common, deployerKey, deployerAddress);
  }

  constructor(vm, common, deployerKey, deployerAddress) {
    this.vm = vm;
    this.common = common;
    this.deployerKey = deployerKey;
    this.deployerAddress = deployerAddress;
    this.nonce = 0n;
    this.blockNumber = 1n;
  }

  makeBlock() {
    return createBlock(
      {
        header: {
          number: this.blockNumber,
          timestamp: 1_700_000_000n + this.blockNumber * 2n,
          gasLimit: 30_000_000n,
          difficulty: 0n,
          baseFeePerGas: 7n,
        },
      },
      { common: this.common },
    );
  }

  async deploy(artifact, args = []) {
    const data = encodeDeployData({
      abi: artifact.abi,
      bytecode: artifact.bytecode,
      args,
    });
    const tx = createLegacyTx(
      {
        nonce: this.nonce++,
        gasPrice: 1_000_000_000n,
        gasLimit: 10_000_000n,
        data: hexToBytes(data),
      },
      { common: this.common },
    ).sign(this.deployerKey);
    const res = await runTx(this.vm, {
      tx,
      block: this.makeBlock(),
      skipBlockGasLimitValidation: true,
    });
    assert.equal(res.execResult.exceptionError, undefined, "mock contract deploy must succeed");
    assert.ok(res.createdAddress, "deploy must return createdAddress");
    this.blockNumber += 1n;
    return res.createdAddress.toString();
  }

  async ethCall(callObj) {
    await this.vm.stateManager.checkpoint();
    try {
      const toHex = callObj?.to;
      const dataHex = callObj?.data ?? callObj?.input ?? "0x";
      const res = await this.vm.evm.runCall({
        caller: this.deployerAddress,
        ...(toHex ? { to: new Address(hexToBytes(toHex)) } : {}),
        data: hexToBytes(dataHex),
        gasLimit: 10_000_000n,
        block: this.makeBlock(),
      });
      if (res.execResult.exceptionError) {
        const revertData = bytesToHex(res.execResult.returnValue);
        const err = new Error(`EVM call reverted: ${res.execResult.exceptionError.error}`);
        err.data = revertData;
        throw err;
      }
      return bytesToHex(res.execResult.returnValue);
    } finally {
      await this.vm.stateManager.revert();
    }
  }

  async read(address, abi, functionName, args = []) {
    const data = encodeFunctionData({ abi, functionName, args });
    const raw = await this.ethCall({ to: address, data });
    return decodeFunctionResult({ abi, functionName, data: raw });
  }
}

function createEvmRpcTransport(node, callLog) {
  return custom({
    request: async ({ method, params }) => {
      callLog.push(method);
      if (method === "eth_call") {
        return node.ethCall(params?.[0] ?? {});
      }
      if (method === "eth_chainId") {
        return "0xe705";
      }
      throw new Error(`Unsupported mock RPC method: ${method}`);
    },
  });
}

function createForgedTrueTransport(callLog) {
  return custom({
    request: async ({ method }) => {
      callLog.push(method);
      assert.equal(method, "eth_call");
      return encodeAbiParameters([{ type: "bool" }], [true]);
    },
  });
}

async function main() {
  const mocks = compileMocks();
  const owner = privateKeyToAccount(`0x${"0".repeat(63)}1`);
  const attacker = privateKeyToAccount(`0x${"0".repeat(63)}2`);
  const message = "T-59 ERC-1271 & ERC-6492 chat verification e2e";

  const ownerSignature = await owner.signMessage({ message });
  const attackerSignature = await attacker.signMessage({ message });

  // Build TWO independent EVM witnesses with identical deterministic deployments.
  const [nodeA, nodeB] = await Promise.all([EvmWitnessNode.create(), EvmWitnessNode.create()]);
  const deployedWalletA = await nodeA.deploy(mocks.wallet, [owner.address]);
  const deployedWalletB = await nodeB.deploy(mocks.wallet, [owner.address]);
  assert.equal(deployedWalletA.toLowerCase(), deployedWalletB.toLowerCase());

  const factoryA = await nodeA.deploy(mocks.factory, []);
  const factoryB = await nodeB.deploy(mocks.factory, []);
  assert.equal(factoryA.toLowerCase(), factoryB.toLowerCase());

  const salt = `0x${"ab".repeat(32)}`;
  const counterfactualWalletA = await nodeA.read(factoryA, mocks.factory.abi, "predictAddress", [owner.address, salt]);
  const counterfactualWalletB = await nodeB.read(factoryB, mocks.factory.abi, "predictAddress", [owner.address, salt]);
  assert.equal(counterfactualWalletA.toLowerCase(), counterfactualWalletB.toLowerCase());

  // Confirm counterfactual wallet truly has ZERO code on both EVMs before verification.
  const codeA = await nodeA.vm.stateManager.getCode(new Address(hexToBytes(counterfactualWalletA)));
  assert.equal(codeA.length, 0, "counterfactual ERC-6492 wallet must have 0 bytes of code pre-deployment");

  const callsA = [];
  const callsB = [];
  const evmWitnesses = createChatSignatureRpcWitnesses({
    rpcUrls: ["https://evm-witness-a.invalid/rpc", "https://evm-witness-b.invalid/rpc"],
    transportForUrl: (url) =>
      url.includes("witness-a")
        ? createEvmRpcTransport(nodeA, callsA)
        : createEvmRpcTransport(nodeB, callsB),
  });

  // 1) EOA short-circuit: valid owner EOA signature requires ZERO RPC calls.
  assert.equal(
    await verifyChatWalletMessage({
      address: owner.address,
      message,
      signature: ownerSignature,
      rpcWitnesses: evmWitnesses,
    }),
    true,
    "EOA signature must verify locally without RPC calls",
  );
  assert.equal(callsA.length, 0);
  assert.equal(callsB.length, 0);

  // 2) Deployed ERC-1271 smart wallet: valid owner signature verifies via real EVM execution on both witnesses.
  assert.equal(
    await verifyChatWalletMessage({
      address: deployedWalletA,
      message,
      signature: ownerSignature,
      rpcWitnesses: evmWitnesses,
    }),
    true,
    "ERC-1271 deployed smart wallet must verify valid owner signature via EVM quorum",
  );
  assert.ok(callsA.includes("eth_call"), "witness A must execute eth_call for ERC-1271");
  assert.ok(callsB.includes("eth_call"), "witness B must execute eth_call for ERC-1271");

  // 3) Deployed ERC-1271 smart wallet: attacker signature is rejected by real EVM execution.
  assert.equal(
    await verifyChatWalletMessage({
      address: deployedWalletA,
      message,
      signature: attackerSignature,
      rpcWitnesses: evmWitnesses,
    }),
    false,
    "ERC-1271 deployed smart wallet must reject invalid/attacker signature",
  );

  // 4) Counterfactual (undeployed) ERC-6492 smart wallet: valid owner signature wrapped in ERC-6492 envelope verifies!
  const deployCalldata = encodeFunctionData({
    abi: mocks.factory.abi,
    functionName: "deploy",
    args: [owner.address, salt],
  });
  const validErc6492Sig = serializeErc6492Signature({
    address: factoryA,
    data: deployCalldata,
    signature: ownerSignature,
  });
  const forgedErc6492Sig = serializeErc6492Signature({
    address: factoryA,
    data: deployCalldata,
    signature: attackerSignature,
  });

  assert.equal(
    await verifyChatWalletMessage({
      address: counterfactualWalletA,
      message,
      signature: validErc6492Sig,
      rpcWitnesses: evmWitnesses,
    }),
    true,
    "ERC-6492 counterfactual smart wallet must verify valid owner signature via CREATE2 eth_call quorum",
  );

  // Confirm eth_call did not mutate witness EVM state (wallet remains undeployed).
  const codeAfter = await nodeA.vm.stateManager.getCode(new Address(hexToBytes(counterfactualWalletA)));
  assert.equal(codeAfter.length, 0, "ERC-6492 eth_call verification must remain stateless");

  // 5) Counterfactual ERC-6492 smart wallet: attacker inner signature is rejected!
  assert.equal(
    await verifyChatWalletMessage({
      address: counterfactualWalletA,
      message,
      signature: forgedErc6492Sig,
      rpcWitnesses: evmWitnesses,
    }),
    false,
    "ERC-6492 counterfactual smart wallet must reject attacker inner signature",
  );

  // 6) Quorum resilience: 1 forged RPC returning true + 1 honest EVM witness returning false MUST reject both ERC-1271 & ERC-6492.
  const splitCallsHonest = [];
  const splitCallsForged = [];
  const splitWitnesses = createChatSignatureRpcWitnesses({
    rpcUrls: ["https://honest-evm.invalid/rpc", "https://forged-rpc.invalid/rpc"],
    transportForUrl: (url) =>
      url.includes("honest-evm")
        ? createEvmRpcTransport(nodeA, splitCallsHonest)
        : createForgedTrueTransport(splitCallsForged),
  });
  assert.equal(
    await verifyChatWalletMessage({
      address: deployedWalletA,
      message,
      signature: attackerSignature,
      rpcWitnesses: splitWitnesses,
    }),
    false,
    "split-brain RPC quorum must reject forged ERC-1271 verdict",
  );
  assert.equal(
    await verifyChatWalletMessage({
      address: counterfactualWalletA,
      message,
      signature: forgedErc6492Sig,
      rpcWitnesses: splitWitnesses,
    }),
    false,
    "split-brain RPC quorum must reject forged ERC-6492 verdict",
  );

  console.log(
    JSON.stringify({
      status: "passed",
      test: "chat-erc1271-6492-e2e",
      deployedWallet: deployedWalletA,
      counterfactualWallet: counterfactualWalletA,
      witnessCalls: { witnessA: callsA.length, witnessB: callsB.length },
    }),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

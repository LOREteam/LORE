import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config as loadDotenv } from "dotenv";
import solc from "solc";
import {
  createPublicClient,
  createWalletClient,
  encodeDeployData,
  fallback,
  formatEther,
  getAddress,
  http,
  type Abi,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

import {
  DEFAULT_SEPOLIA_EXPECTED_CURRENT_EPOCH_BLOCKS,
  DEFAULT_SEPOLIA_EXPECTED_CURRENT_EPOCH_DURATION,
  DEFAULT_SEPOLIA_EXPECTED_CURRENT_FEE_RECIPIENT_ADDRESS,
  DEFAULT_SEPOLIA_LINEA_TOKEN_ADDRESS,
  getConfiguredLineaNetwork,
  getLineaChain,
  getPreferredLineaRpcs,
  getStableLineaReadRpcs,
} from "../config/publicConfig";

loadDotenv({ path: ".env", override: false, quiet: true });
loadDotenv({ path: ".env.local", override: false, quiet: true });
loadDotenv({ path: ".env.live-test-wallets", override: false, quiet: true });

const CONFIRM_FLAG = "--confirm";
const SIGNER_ARG_PREFIX = "--signer=";
const TESTNET_CHAIN_ID = 59141;
const CONTRACT_SOURCE_UNIT = "contracts/LineaOreV11.sol";
const COMPILER_CONFIG_PATH = "contracts/LineaOreV11.compiler-config.json";
const COMPILATION_MANIFEST_PATH = "contracts/LineaOreV11.compilation.json";

const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");
const canonicalizeSource = (value: string) => value.replace(/\r\n?/g, "\n");

function normalizePrivateKey(raw: string): `0x${string}` {
  const trimmed = raw.trim();
  return (trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`) as `0x${string}`;
}

function resolveDeployAccount() {
  const requestedSigner =
    process.argv
      .find((arg) => arg.startsWith(SIGNER_ARG_PREFIX))
      ?.slice(SIGNER_ARG_PREFIX.length)
      .trim()
      .toLowerCase() ?? "test-wallet";

  const candidateEnvByName: Record<string, string[]> = {
    "test-wallet": ["TEST_WALLET_PRIVATE_KEY", "LORE_LIVE_TEST_MANUAL_PRIVATE_KEY"],
    manual: ["LORE_LIVE_TEST_MANUAL_PRIVATE_KEY", "TEST_WALLET_PRIVATE_KEY"],
    keeper: ["KEEPER_PRIVATE_KEY"],
  };

  const envNames = candidateEnvByName[requestedSigner];
  if (!envNames) {
    throw new Error(`Unsupported --signer value "${requestedSigner}". Expected test-wallet, manual, or keeper.`);
  }

  for (const envName of envNames) {
    const raw = process.env[envName]?.trim();
    if (raw) {
      return {
        envName,
        account: privateKeyToAccount(normalizePrivateKey(raw)),
      };
    }
  }

  throw new Error(`No Sepolia deployment private key found in ${envNames.join(", ")}.`);
}

function readCompilerImport(repoRoot: string, importName: string) {
  const allowedRoots = [
    path.resolve(repoRoot, "contracts"),
    path.resolve(repoRoot, "node_modules", "@openzeppelin"),
  ];
  const candidates = [
    path.resolve(repoRoot, importName),
    path.resolve(repoRoot, "node_modules", importName),
    path.resolve(repoRoot, "contracts", importName),
  ];
  for (const candidate of candidates) {
    const allowed = allowedRoots.some((root) => {
      const relative = path.relative(root, candidate);
      return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
    });
    if (allowed && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return { contents: canonicalizeSource(fs.readFileSync(candidate, "utf8")) };
    }
  }
  return { error: `Import not found: ${importName}` };
}

function compileLineaOreV11(repoRoot: string) {
  const compilerConfig = JSON.parse(
    fs.readFileSync(path.resolve(repoRoot, COMPILER_CONFIG_PATH), "utf8"),
  ) as {
    language: string;
    settings: Record<string, unknown>;
  };
  const manifest = JSON.parse(
    fs.readFileSync(path.resolve(repoRoot, COMPILATION_MANIFEST_PATH), "utf8"),
  ) as {
    abiSha256: string;
    bytecodeSha256: string;
    runtimeBytecodeSha256: string;
  };

  const source = canonicalizeSource(fs.readFileSync(path.resolve(repoRoot, CONTRACT_SOURCE_UNIT), "utf8"));
  const standardInput = {
    language: compilerConfig.language,
    sources: {
      [CONTRACT_SOURCE_UNIT]: { content: source },
    },
    settings: compilerConfig.settings,
  };
  const output = JSON.parse(
    solc.compile(JSON.stringify(standardInput), {
      import: (importName: string) => readCompilerImport(repoRoot, importName),
    }),
  ) as {
    errors?: Array<{ severity: string; formattedMessage: string }>;
    contracts?: Record<
      string,
      Record<
        string,
        {
          abi: Abi;
          evm: {
            bytecode: { object: string };
            deployedBytecode: { object: string };
          };
        }
      >
    >;
  };

  const errors = (output.errors ?? []).filter((entry) => entry.severity === "error");
  if (errors.length > 0) {
    throw new Error(`Solidity compilation failed:\n${errors.map((e) => e.formattedMessage).join("\n")}`);
  }

  const compiled = output.contracts?.[CONTRACT_SOURCE_UNIT]?.LineaOreV11;
  if (!compiled?.evm?.bytecode?.object || !compiled?.evm?.deployedBytecode?.object) {
    throw new Error("Compiled LineaOreV11 output is missing bytecode.");
  }

  const bytecodeHex = compiled.evm.bytecode.object.toLowerCase();
  const runtimeHex = compiled.evm.deployedBytecode.object.toLowerCase();
  const abiSha256 = sha256Hex(JSON.stringify(compiled.abi));
  const bytecodeSha256 = sha256Hex(bytecodeHex);
  const runtimeBytecodeSha256 = sha256Hex(runtimeHex);

  if (abiSha256 !== manifest.abiSha256) {
    throw new Error(`ABI mismatch against ${COMPILATION_MANIFEST_PATH}: expected ${manifest.abiSha256}, got ${abiSha256}`);
  }
  if (bytecodeSha256 !== manifest.bytecodeSha256) {
    throw new Error(
      `Creation bytecode mismatch against ${COMPILATION_MANIFEST_PATH}: expected ${manifest.bytecodeSha256}, got ${bytecodeSha256}`,
    );
  }
  if (runtimeBytecodeSha256 !== manifest.runtimeBytecodeSha256) {
    throw new Error(
      `Runtime bytecode mismatch against ${COMPILATION_MANIFEST_PATH}: expected ${manifest.runtimeBytecodeSha256}, got ${runtimeBytecodeSha256}`,
    );
  }

  return {
    abi: compiled.abi,
    bytecode: `0x${bytecodeHex}` as `0x${string}`,
    abiSha256,
    bytecodeSha256,
    runtimeBytecodeSha256,
    runtimeBytes: runtimeHex.length / 2,
  };
}

async function main() {
  const repoRoot = process.cwd();
  const network = getConfiguredLineaNetwork();
  const chain = getLineaChain(network);
  if (chain.id !== TESTNET_CHAIN_ID) {
    throw new Error(`Refusing deploy: configured chain is ${chain.id} (${network}), expected Linea Sepolia (${TESTNET_CHAIN_ID}).`);
  }

  const { envName, account } = resolveDeployAccount();
  const compiled = compileLineaOreV11(repoRoot);

  const lineaToken = getAddress(DEFAULT_SEPOLIA_LINEA_TOKEN_ADDRESS);
  const initialOwner = getAddress(account.address);
  const treasuryRecipient = getAddress(DEFAULT_SEPOLIA_EXPECTED_CURRENT_FEE_RECIPIENT_ADDRESS);
  const epochDuration = BigInt(DEFAULT_SEPOLIA_EXPECTED_CURRENT_EPOCH_DURATION);
  const epochBlocks = BigInt(DEFAULT_SEPOLIA_EXPECTED_CURRENT_EPOCH_BLOCKS);
  const constructorArgs = [lineaToken, initialOwner, treasuryRecipient, epochDuration, epochBlocks] as const;

  const confirm = process.argv.includes(CONFIRM_FLAG);
  if (!confirm) {
    console.log(
      JSON.stringify(
        {
          mode: "dry-run",
          chainId: chain.id,
          network,
          signerEnvVar: envName,
          deployer: account.address,
          constructorArgs: {
            lineaToken,
            initialOwner,
            treasuryRecipient,
            epochDuration: epochDuration.toString(),
            epochBlocks: epochBlocks.toString(),
          },
          compilation: {
            abiSha256: compiled.abiSha256,
            bytecodeSha256: compiled.bytecodeSha256,
            runtimeBytecodeSha256: compiled.runtimeBytecodeSha256,
            runtimeBytes: compiled.runtimeBytes,
          },
        },
        null,
        2,
      ),
    );
    return;
  }

  const rpcInput = process.env.LIVE_TEST_RPC_URL ?? process.env.NEXT_PUBLIC_LINEA_RPCS;
  const readTransport = fallback(
    getStableLineaReadRpcs(rpcInput, network).map((url) => http(url, { timeout: 25_000, retryCount: 2 })),
  );
  const broadcastTransport = fallback(
    getPreferredLineaRpcs(rpcInput, network).map((url) => http(url, { timeout: 25_000, retryCount: 1 })),
  );
  const publicClient = createPublicClient({ chain, transport: readTransport });
  const walletClient = createWalletClient({ account, chain, transport: broadcastTransport });

  const balanceWei = await publicClient.getBalance({ address: account.address });
  const deployData = encodeDeployData({
    abi: compiled.abi,
    bytecode: compiled.bytecode,
    args: constructorArgs,
  });
  const estimatedGas = await publicClient.estimateGas({
    account: account.address,
    data: deployData,
  });
  const feeEstimate = await publicClient.estimateFeesPerGas();
  const maxFeePerGas = feeEstimate.maxFeePerGas ?? feeEstimate.gasPrice ?? 2_000_000_000n;
  const rawPriorityFee = feeEstimate.maxPriorityFeePerGas ?? 100_000_000n;
  const maxPriorityFeePerGas = rawPriorityFee > maxFeePerGas ? maxFeePerGas : rawPriorityFee;
  const gasLimit = (estimatedGas * 120n) / 100n;
  const maxCostWei = gasLimit * maxFeePerGas;

  if (balanceWei < maxCostWei) {
    throw new Error(
      `Insufficient Sepolia ETH on ${account.address}: have ${formatEther(balanceWei)} ETH, need up to ${formatEther(maxCostWei)} ETH.`,
    );
  }

  const txHash = await walletClient.deployContract({
    account,
    chain,
    abi: compiled.abi,
    bytecode: compiled.bytecode,
    args: constructorArgs,
    gas: gasLimit,
    maxFeePerGas,
    maxPriorityFeePerGas,
  });

  const receipt = await publicClient.waitForTransactionReceipt({
    hash: txHash,
    timeout: 120_000,
    pollingInterval: 1_500,
  });
  if (receipt.status !== "success" || !receipt.contractAddress) {
    throw new Error(`Deployment tx ${txHash} failed with status ${receipt.status}.`);
  }

  const deployedAddress = getAddress(receipt.contractAddress);
  const deployBlockNumber = receipt.blockNumber;
  const [onChainOwner, onChainTreasury, onChainToken, onChainEpochDuration, onChainEpochBlocks, onChainEpoch] =
    await Promise.all([
      publicClient.readContract({
        address: deployedAddress,
        abi: compiled.abi,
        functionName: "owner",
        blockNumber: deployBlockNumber,
      }),
      publicClient.readContract({
        address: deployedAddress,
        abi: compiled.abi,
        functionName: "treasuryRecipient",
        blockNumber: deployBlockNumber,
      }),
      publicClient.readContract({
        address: deployedAddress,
        abi: compiled.abi,
        functionName: "lineaToken",
        blockNumber: deployBlockNumber,
      }),
      publicClient.readContract({
        address: deployedAddress,
        abi: compiled.abi,
        functionName: "epochDuration",
        blockNumber: deployBlockNumber,
      }),
      publicClient.readContract({
        address: deployedAddress,
        abi: compiled.abi,
        functionName: "epochBlocks",
        blockNumber: deployBlockNumber,
      }),
      publicClient.readContract({
        address: deployedAddress,
        abi: compiled.abi,
        functionName: "currentEpoch",
        blockNumber: deployBlockNumber,
      }),
    ]);

  console.log(
    JSON.stringify(
      {
        mode: "deployed",
        chainId: chain.id,
        network,
        signerEnvVar: envName,
        deployer: account.address,
        contractAddress: deployedAddress,
        deploymentTransactionHash: txHash,
        deployBlock: receipt.blockNumber.toString(),
        gasUsed: receipt.gasUsed.toString(),
        onChain: {
          owner: String(onChainOwner),
          treasuryRecipient: String(onChainTreasury),
          lineaToken: String(onChainToken),
          epochDuration: String(onChainEpochDuration),
          epochBlocks: String(onChainEpochBlocks),
          currentEpoch: String(onChainEpoch),
        },
        compilation: {
          abiSha256: compiled.abiSha256,
          bytecodeSha256: compiled.bytecodeSha256,
          runtimeBytecodeSha256: compiled.runtimeBytecodeSha256,
          runtimeBytes: compiled.runtimeBytes,
        },
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

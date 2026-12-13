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
  zeroAddress,
  type Abi,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

import {
  DEFAULT_MAINNET_EXPECTED_EPOCH_BLOCKS,
  DEFAULT_MAINNET_EXPECTED_EPOCH_DURATION,
  DEFAULT_MAINNET_LINEA_TOKEN_ADDRESS,
  getConfiguredLineaNetwork,
  getLineaChain,
  getPreferredLineaRpcs,
  getStableLineaReadRpcs,
} from "../config/publicConfig";
import {
  parseV11MainnetDeploymentManifest,
  verifyV11MainnetDeploymentManifest,
} from "./verify-v11-mainnet-deployment-manifest.mjs";

const CONFIRM_FLAG = "--confirm";
const ALLOW_EOA_OWNER_FLAG = "--allow-eoa-owner";
const ALLOW_EOA_TREASURY_FLAG = "--allow-eoa-treasury";
const CHECK_RPC_FLAG = "--check-rpc";
const ERC20_DECIMALS_ABI = [
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint8" }],
  },
] as const;
const MAINNET_CHAIN_ID = 59144;
const MIN_EPOCH_DURATION_SECONDS = 30;
const MAX_EPOCH_DURATION_SECONDS = 300;
const MIN_EPOCH_BLOCKS = 5;
const MAX_EPOCH_BLOCKS = 14_400;
const CONTRACT_SOURCE_UNIT = "contracts/LineaOreV11.sol";
const COMPILER_CONFIG_PATH = "contracts/LineaOreV11.compiler-config.json";
const COMPILATION_MANIFEST_PATH = "contracts/LineaOreV11.compilation.json";
const MAINNET_MANIFEST_PATH = "config/lineaV11MainnetDeploymentManifest.json";
const SIGNING_ENV_NAME_RE = /(?:^|_)(?:PRIVATE_KEY|MNEMONIC|SEED(?:_PHRASE)?|SIGNING_KEY)(?:_|$)/i;

const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");
const canonicalizeSource = (value: string) => value.replace(/\r\n?/g, "\n");

function argValue(prefix: string): string {
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : "";
}

function hasSigningMaterialInEnvironment(env: NodeJS.ProcessEnv = process.env) {
  return Object.entries(env).some(
    ([name, value]) => Boolean(value?.trim()) && SIGNING_ENV_NAME_RE.test(name),
  );
}

function normalizePrivateKey(raw: string): `0x${string}` {
  const trimmed = raw.trim();
  return (trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`) as `0x${string}`;
}

function parseEpochDuration(): bigint {
  const raw =
    argValue("--epoch-duration=") ||
    process.env.MAINNET_EPOCH_DURATION?.trim() ||
    String(DEFAULT_MAINNET_EXPECTED_EPOCH_DURATION);
  if (!/^[1-9]\d*$/.test(raw)) {
    throw new Error(`Invalid epoch duration "${raw}". Expected decimal integer seconds in [${MIN_EPOCH_DURATION_SECONDS}, ${MAX_EPOCH_DURATION_SECONDS}].`);
  }
  const seconds = Number(raw);
  if (seconds < MIN_EPOCH_DURATION_SECONDS || seconds > MAX_EPOCH_DURATION_SECONDS) {
    throw new Error(`Invalid epoch duration ${seconds}s. Must be between ${MIN_EPOCH_DURATION_SECONDS} and ${MAX_EPOCH_DURATION_SECONDS} seconds.`);
  }
  return BigInt(seconds);
}

function parseEpochBlocks(): bigint {
  const raw =
    argValue("--epoch-blocks=") ||
    process.env.MAINNET_EPOCH_BLOCKS?.trim() ||
    String(DEFAULT_MAINNET_EXPECTED_EPOCH_BLOCKS);
  if (!/^[1-9]\d*$/.test(raw)) {
    throw new Error(`Invalid epoch blocks "${raw}". Expected decimal integer blocks in [${MIN_EPOCH_BLOCKS}, ${MAX_EPOCH_BLOCKS}].`);
  }
  const blocks = Number(raw);
  if (blocks < MIN_EPOCH_BLOCKS || blocks > MAX_EPOCH_BLOCKS) {
    throw new Error(`Invalid epoch blocks ${blocks}. Must be between ${MIN_EPOCH_BLOCKS} and ${MAX_EPOCH_BLOCKS} blocks.`);
  }
  return BigInt(blocks);
}

function resolveRequiredAddress(flagPrefix: string, envName: string, label: string) {
  const raw = argValue(flagPrefix) || process.env[envName]?.trim() || "";
  if (!raw) {
    throw new Error(`Missing ${label}. Pass ${flagPrefix}<0xAddress> or set ${envName}.`);
  }
  const normalized = getAddress(raw);
  if (normalized.toLowerCase() === zeroAddress) {
    throw new Error(`${label} cannot be the zero address.`);
  }
  return normalized;
}

function resolveMainnetDeployAccount() {
  const raw = process.env.MAINNET_DEPLOYER_PRIVATE_KEY?.trim();
  if (!raw) {
    throw new Error("MAINNET_DEPLOYER_PRIVATE_KEY is required when executing a live Mainnet deploy.");
  }
  return {
    envName: "MAINNET_DEPLOYER_PRIVATE_KEY",
    account: privateKeyToAccount(normalizePrivateKey(raw)),
  };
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

function compileLineaOreV11(repoRoot: string, options: { verifyGitArtifact: boolean }) {
  const compilerConfig = JSON.parse(
    fs.readFileSync(path.resolve(repoRoot, COMPILER_CONFIG_PATH), "utf8"),
  ) as {
    language: string;
    settings: Record<string, unknown>;
  };
  const compilationManifest = JSON.parse(
    fs.readFileSync(path.resolve(repoRoot, COMPILATION_MANIFEST_PATH), "utf8"),
  ) as {
    abiSha256: string;
    bytecodeSha256: string;
    runtimeBytecodeSha256: string;
    normalizedExecutableRuntimeSha256: string;
    runtimeImmutableReferences?: Array<{ start: number; length: number }>;
  };
  verifyV11MainnetDeploymentManifest({
    projectRoot: repoRoot,
    verifyGitArtifact: options.verifyGitArtifact,
    requireDeployed: false,
  });
  const mainnetManifestRaw = fs.readFileSync(path.resolve(repoRoot, MAINNET_MANIFEST_PATH), "utf8");
  const mainnetManifest = parseV11MainnetDeploymentManifest(mainnetManifestRaw);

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

  if (abiSha256 !== compilationManifest.abiSha256 || abiSha256 !== mainnetManifest.abiSha256) {
    throw new Error(`ABI mismatch against compilation/mainnet manifests: got ${abiSha256}`);
  }
  if (bytecodeSha256 !== compilationManifest.bytecodeSha256) {
    throw new Error(`Creation bytecode mismatch against ${COMPILATION_MANIFEST_PATH}: got ${bytecodeSha256}`);
  }
  if (
    runtimeBytecodeSha256 !== compilationManifest.runtimeBytecodeSha256 ||
    runtimeBytecodeSha256 !== mainnetManifest.runtimeBytecodeSha256
  ) {
    throw new Error(`Runtime bytecode mismatch against compilation/mainnet manifests: got ${runtimeBytecodeSha256}`);
  }

  return {
    abi: compiled.abi,
    bytecode: `0x${bytecodeHex}` as `0x${string}`,
    abiSha256,
    bytecodeSha256,
    runtimeBytecodeSha256,
    normalizedExecutableRuntimeSha256: mainnetManifest.normalizedExecutableRuntimeSha256,
    runtimeImmutableReferences: compilationManifest.runtimeImmutableReferences ?? [],
    runtimeBytes: runtimeHex.length / 2,
    mainnetManifest,
  };
}

function stripSolidityMetadata(bytecodeHex: string): string {
  const clean = bytecodeHex.toLowerCase();
  if (clean.length < 4) return clean;
  const encodedLength = clean.slice(-4);
  if (!/^[0-9a-f]{4}$/i.test(encodedLength)) return clean;
  const metadataBytes = Number.parseInt(encodedLength, 16);
  const metadataHexLength = (metadataBytes + 2) * 2;
  if (metadataBytes === 0 || metadataHexLength > clean.length) return clean;
  const metadataSlice = clean.slice(clean.length - metadataHexLength, clean.length - 4);
  if (!/^a[1-9a-f](?:64|65|69)/.test(metadataSlice)) return clean;
  return clean.slice(0, -metadataHexLength);
}

function computeNormalizedExecutableRuntimeSha256(
  rawCodeHex: string,
  references: ReadonlyArray<{ start: number; length: number }>,
): string {
  const cleanHex = (rawCodeHex.startsWith("0x") ? rawCodeHex.slice(2) : rawCodeHex).toLowerCase();
  const executable = stripSolidityMetadata(cleanHex);
  let normalized = executable;
  let previousEnd = 0;
  for (const reference of references) {
    if (
      reference.length !== 32 ||
      reference.start < previousEnd ||
      reference.start + reference.length > normalized.length / 2
    ) {
      throw new Error("V11 immutable reference layout is invalid against deployed runtime bytecode.");
    }
    const start = reference.start * 2;
    normalized = `${normalized.slice(0, start)}${"0".repeat(reference.length * 2)}${normalized.slice(start + reference.length * 2)}`;
    previousEnd = reference.start + reference.length;
  }
  return sha256Hex(normalized);
}

async function main() {
  const repoRoot = process.cwd();
  const confirmFlag = process.argv.includes(CONFIRM_FLAG);
  const executeConfirmed = confirmFlag && process.env.LORE_MAINNET_DEPLOY_EXECUTE === "1";
  const allowEoaOwner = process.argv.includes(ALLOW_EOA_OWNER_FLAG);
  const allowEoaTreasury = process.argv.includes(ALLOW_EOA_TREASURY_FLAG);
  const checkRpc = process.argv.includes(CHECK_RPC_FLAG) || executeConfirmed;

  if (confirmFlag && !executeConfirmed) {
    throw new Error("Mainnet deploy confirmation requires both --confirm and LORE_MAINNET_DEPLOY_EXECUTE=1.");
  }
  if (executeConfirmed) {
    loadDotenv({ path: ".env", override: false, quiet: true });
    loadDotenv({ path: ".env.local", override: false, quiet: true });
  } else if (hasSigningMaterialInEnvironment()) {
    throw new Error("Mainnet deploy dry-run refuses inherited signing material in process environment.");
  }

  const network = getConfiguredLineaNetwork();
  const chain = getLineaChain(network);
  if (network !== "mainnet" || chain.id !== MAINNET_CHAIN_ID) {
    throw new Error(`Refusing Mainnet deploy: configured network is ${network} (${chain.id}), expected mainnet (${MAINNET_CHAIN_ID}). Set LINEA_NETWORK=mainnet and NEXT_PUBLIC_LINEA_NETWORK=mainnet.`);
  }

  const compiled = compileLineaOreV11(repoRoot, { verifyGitArtifact: executeConfirmed });
  if (executeConfirmed && compiled.mainnetManifest.deploymentStatus === "deployed") {
    throw new Error(
      `Refusing duplicate Mainnet deploy: ${MAINNET_MANIFEST_PATH} already lists deployed contract ${compiled.mainnetManifest.contractAddress}.`,
    );
  }

  const lineaToken = getAddress(
    argValue("--token=") ||
      process.env.NEXT_PUBLIC_LINEA_TOKEN_ADDRESS?.trim() ||
      DEFAULT_MAINNET_LINEA_TOKEN_ADDRESS,
  );
  if (lineaToken.toLowerCase() !== compiled.mainnetManifest.lineaTokenAddress) {
    throw new Error(
      `Configured LINEA token ${lineaToken} does not match canonical Mainnet manifest token ${compiled.mainnetManifest.lineaTokenAddress}.`,
    );
  }
  const initialOwner = resolveRequiredAddress("--owner=", "MAINNET_INITIAL_OWNER", "Mainnet initialOwner (Safe multisig or TimelockController)");
  const treasuryRecipient = resolveRequiredAddress("--treasury=", "MAINNET_TREASURY_RECIPIENT", "Mainnet treasuryRecipient (Safe multisig)");
  const epochDuration = parseEpochDuration();
  if (epochDuration !== BigInt(compiled.mainnetManifest.epochDurationSeconds)) {
    throw new Error(
      `Configured epoch duration ${epochDuration.toString()}s does not match ${MAINNET_MANIFEST_PATH} (${compiled.mainnetManifest.epochDurationSeconds}s).`,
    );
  }
  const epochBlocks = parseEpochBlocks();
  if (epochBlocks !== BigInt(compiled.mainnetManifest.epochBlocks)) {
    throw new Error(
      `Configured epoch blocks ${epochBlocks.toString()} does not match ${MAINNET_MANIFEST_PATH} (${compiled.mainnetManifest.epochBlocks}).`,
    );
  }
  const constructorArgs = [lineaToken, initialOwner, treasuryRecipient, epochDuration, epochBlocks] as const;

  let rpcChecks: Record<string, unknown> | null = null;
  if (checkRpc) {
    const rpcInput = process.env.KEEPER_RPC_URL ?? process.env.NEXT_PUBLIC_LINEA_RPCS;
    const readTransport = fallback(
      getStableLineaReadRpcs(rpcInput, network).map((url) => http(url, { timeout: 25_000, retryCount: 2 })),
    );
    const publicClient = createPublicClient({ chain, transport: readTransport });
    const [rpcChainId, tokenCode, ownerCode, treasuryCode, tokenDecimals] = await Promise.all([
      publicClient.getChainId(),
      publicClient.getCode({ address: lineaToken }),
      publicClient.getCode({ address: initialOwner }),
      publicClient.getCode({ address: treasuryRecipient }),
      publicClient.readContract({
        address: lineaToken,
        abi: ERC20_DECIMALS_ABI,
        functionName: "decimals",
      }),
    ]);
    if (rpcChainId !== MAINNET_CHAIN_ID) {
      throw new Error(`RPC chain ID mismatch: expected ${MAINNET_CHAIN_ID}, got ${rpcChainId}.`);
    }
    if (!tokenCode || tokenCode === "0x") {
      throw new Error(`LINEA token ${lineaToken} has no deployed contract bytecode on Linea Mainnet.`);
    }
    if (Number(tokenDecimals) !== 18) {
      throw new Error(`LINEA token ${lineaToken} decimals mismatch: expected 18, got ${String(tokenDecimals)}.`);
    }
    const ownerHasContractCode = Boolean(ownerCode && ownerCode !== "0x");
    if (!ownerHasContractCode && !allowEoaOwner) {
      throw new Error(
        `initialOwner ${initialOwner} has no deployed contract code (expected Safe multisig or TimelockController). Pass --allow-eoa-owner only if deliberately deploying with temporary EOA ownership transfer.`,
      );
    }
    const treasuryHasContractCode = Boolean(treasuryCode && treasuryCode !== "0x");
    if (!treasuryHasContractCode && !allowEoaTreasury) {
      throw new Error(
        `treasuryRecipient ${treasuryRecipient} has no deployed contract code (expected Safe multisig). Pass --allow-eoa-treasury only if deliberately deploying with an EOA treasury recipient.`,
      );
    }
    rpcChecks = {
      rpcChainId,
      tokenHasCode: true,
      tokenDecimals: Number(tokenDecimals),
      ownerHasContractCode,
      treasuryHasContractCode,
      allowEoaOwner,
      allowEoaTreasury,
    };
  }

  if (!executeConfirmed) {
    console.log(
      JSON.stringify(
        {
          mode: "dry-run",
          transactionSent: false,
          signingMaterialLoaded: false,
          chainId: chain.id,
          network,
          manifestStatus: compiled.mainnetManifest.deploymentStatus,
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
            normalizedExecutableRuntimeSha256: compiled.normalizedExecutableRuntimeSha256,
            runtimeBytes: compiled.runtimeBytes,
          },
          ...(rpcChecks ? { rpcChecks } : { rpcChecks: "skipped (pass --check-rpc to verify live token/Safe bytecode)" }),
        },
        null,
        2,
      ),
    );
    return;
  }

  const { envName, account } = resolveMainnetDeployAccount();
  if (account.address.toLowerCase() === initialOwner.toLowerCase() && !allowEoaOwner) {
    throw new Error(
      "Refusing Mainnet deploy where initialOwner matches the deployer EOA without --allow-eoa-owner.",
    );
  }

  const rpcInput = process.env.KEEPER_RPC_URL ?? process.env.NEXT_PUBLIC_LINEA_RPCS;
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
      `Insufficient Linea ETH on ${account.address}: have ${formatEther(balanceWei)} ETH, need up to ${formatEther(maxCostWei)} ETH.`,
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
    throw new Error(`Mainnet deployment tx ${txHash} failed with status ${receipt.status}.`);
  }

  const deployedAddress = getAddress(receipt.contractAddress);
  const deployBlockNumber = receipt.blockNumber;
  const [onChainOwner, onChainTreasury, onChainToken, onChainEpochDuration, onChainEpochBlocks, onChainEpoch, deployedCode] =
    await Promise.all([
      publicClient.readContract({ address: deployedAddress, abi: compiled.abi, functionName: "owner", blockNumber: deployBlockNumber }),
      publicClient.readContract({ address: deployedAddress, abi: compiled.abi, functionName: "treasuryRecipient", blockNumber: deployBlockNumber }),
      publicClient.readContract({ address: deployedAddress, abi: compiled.abi, functionName: "lineaToken", blockNumber: deployBlockNumber }),
      publicClient.readContract({ address: deployedAddress, abi: compiled.abi, functionName: "epochDuration", blockNumber: deployBlockNumber }),
      publicClient.readContract({ address: deployedAddress, abi: compiled.abi, functionName: "epochBlocks", blockNumber: deployBlockNumber }),
      publicClient.readContract({ address: deployedAddress, abi: compiled.abi, functionName: "currentEpoch", blockNumber: deployBlockNumber }),
      publicClient.getCode({ address: deployedAddress, blockNumber: deployBlockNumber }),
    ]);

  if (!deployedCode || deployedCode === "0x") {
    throw new Error(`Post-deploy verification failed: no contract bytecode found at ${deployedAddress}.`);
  }
  const onChainNormalizedExecutableSha256 = computeNormalizedExecutableRuntimeSha256(
    deployedCode,
    compiled.runtimeImmutableReferences,
  );
  if (onChainNormalizedExecutableSha256 !== compiled.normalizedExecutableRuntimeSha256) {
    throw new Error(
      `Post-deploy normalized runtime bytecode hash mismatch: expected ${compiled.normalizedExecutableRuntimeSha256}, got ${onChainNormalizedExecutableSha256}.`,
    );
  }
  if (getAddress(String(onChainOwner)) !== initialOwner) {
    throw new Error(`Post-deploy owner mismatch: expected ${initialOwner}, got ${String(onChainOwner)}.`);
  }
  if (getAddress(String(onChainTreasury)) !== treasuryRecipient) {
    throw new Error(`Post-deploy treasuryRecipient mismatch: expected ${treasuryRecipient}, got ${String(onChainTreasury)}.`);
  }
  if (getAddress(String(onChainToken)) !== lineaToken) {
    throw new Error(`Post-deploy lineaToken mismatch: expected ${lineaToken}, got ${String(onChainToken)}.`);
  }
  if (BigInt(onChainEpochDuration as bigint | number) !== epochDuration) {
    throw new Error(`Post-deploy epochDuration mismatch: expected ${epochDuration.toString()}, got ${String(onChainEpochDuration)}.`);
  }
  if (BigInt(onChainEpochBlocks as bigint | number) !== epochBlocks) {
    throw new Error(`Post-deploy epochBlocks mismatch: expected ${epochBlocks.toString()}, got ${String(onChainEpochBlocks)}.`);
  }
  if (BigInt(onChainEpoch as bigint | number) !== 1n) {
    throw new Error(`Post-deploy currentEpoch mismatch: expected 1, got ${String(onChainEpoch)}.`);
  }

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
        verifiedPostDeployInvariants: true,
        onChainNormalizedExecutableSha256,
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
          normalizedExecutableRuntimeSha256: compiled.normalizedExecutableRuntimeSha256,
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

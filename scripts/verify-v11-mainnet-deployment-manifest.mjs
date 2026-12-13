import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveTrustedGitExecutable } from "./build-provenance.mjs";

const V11_MAINNET_MANIFEST_PATH = "config/lineaV11MainnetDeploymentManifest.json";
const V11_MAINNET_LINEA_TOKEN_ADDRESS = "0x1789e0043623282d5dcc7f213d703c6d8bafbb04";
const V11_SEPOLIA_EXCLUDED_ADDRESSES = [
  "0x04ea2a646699ca02dfc87bf3aece1900687b0ee0",
  "0xf38f9bfafbf03eb6ae9ba35e905d6d947de98fba",
  "0x985c71613bb73fac5653c253a8ba37cd0ec8ab9a",
  "0x9fd7501d426c72fd8eeb6cc4f765547877e05e82",
  "0x427a8bf3661d9786b16630061675b28f1c454515",
  "0x5447fbc8db5f9a0ad749acb1562b7458769b40c6",
  "0x7ac83443b19c1673358ee994ad3e945757c43647",
  "0x935d811157e8d789794f64ec5efcccedef4c2ffb",
  "0xb5a2ef4521b47654f2c7939465af0514a7a8916f",
  "0x753fcc552851e2de58151254101d16de26df13ce",
  "0xd56e9e555c29b4366d263c6fbeaa9fd684908c6d",
  "0xc313a3029b16f776c03b773e277f1b4360020716",
];

const V11_SPEC = {
  label: "V11",
  defaultManifestPath: V11_MAINNET_MANIFEST_PATH,
  compilationManifestPath: "contracts/LineaOreV11.compilation.json",
  artifactPaths: [
    "contracts/LineaOreV11.sol",
    "contracts/LineaOreV11.compilation.json",
    "contracts/LineaOreV11.compiler-config.json",
    "config/generated/lineaOreV11Abi.ts",
  ],
};

const EXPECTED_KEYS = [
  "abiSha256",
  "chainId",
  "compilationManifestSha256",
  "contractAddress",
  "deployBlock",
  "deploymentStatus",
  "deploymentTransactionHash",
  "epochBlocks",
  "epochBoundBetSelector",
  "epochBoundBetsRequired",
  "epochDurationSeconds",
  "initialOwner",
  "lineaTokenAddress",
  "network",
  "normalizedExecutableRuntimeSha256",
  "runtimeBytecodeSha256",
  "schema",
  "sepoliaExcludedAddresses",
  "sourceArtifactGitSha",
  "sourceSha256",
  "treasuryRecipient",
].sort();

const SHA256_RE = /^[a-f0-9]{64}$/;
const ADDRESS_RE = /^0x[a-f0-9]{40}$/;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const TX_HASH_RE = /^0x[a-f0-9]{64}$/;
const MAX_GIT_OUTPUT_BYTES = 1024 * 1024;

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function readBoundedRegularUtf8(filePath, label, maxBytes = 64 * 1024) {
  const stat = lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes) {
    throw new Error(`${label} must be an ordinary bounded file`);
  }
  return readFileSync(filePath, "utf8");
}

function isValidNonZeroAddress(value) {
  return typeof value === "string" && ADDRESS_RE.test(value) && value !== ZERO_ADDRESS;
}

export function parseV11MainnetDeploymentManifest(raw) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("V11 Mainnet deployment manifest is invalid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("V11 Mainnet deployment manifest must be an object");
  }
  if (JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(EXPECTED_KEYS)) {
    throw new Error("V11 Mainnet deployment manifest has an unexpected schema");
  }
  if (value.schema !== 1 || value.network !== "mainnet" || value.chainId !== 59144) {
    throw new Error("V11 Mainnet deployment manifest target is invalid");
  }
  if (value.lineaTokenAddress !== V11_MAINNET_LINEA_TOKEN_ADDRESS) {
    throw new Error("V11 Mainnet deployment manifest lineaTokenAddress is invalid");
  }
  if (!Number.isSafeInteger(value.epochDurationSeconds) || value.epochDurationSeconds < 30 || value.epochDurationSeconds > 300) {
    throw new Error("V11 Mainnet deployment manifest epochDurationSeconds is invalid");
  }
  if (!Number.isSafeInteger(value.epochBlocks) || value.epochBlocks < 5 || value.epochBlocks > 14_400) {
    throw new Error("V11 Mainnet deployment manifest epochBlocks is invalid");
  }
  if (!/^[a-f0-9]{40}$/.test(value.sourceArtifactGitSha)) {
    throw new Error("V11 Mainnet deployment manifest sourceArtifactGitSha is invalid");
  }
  for (const key of [
    "compilationManifestSha256",
    "sourceSha256",
    "abiSha256",
    "runtimeBytecodeSha256",
    "normalizedExecutableRuntimeSha256",
  ]) {
    if (typeof value[key] !== "string" || !SHA256_RE.test(value[key])) {
      throw new Error(`V11 Mainnet deployment manifest ${key} is invalid`);
    }
  }
  if (value.epochBoundBetSelector !== "0xd2815478" || value.epochBoundBetsRequired !== true) {
    throw new Error("V11 Mainnet deployment manifest epoch-bound mode is invalid");
  }
  if (
    !Array.isArray(value.sepoliaExcludedAddresses) ||
    !V11_SEPOLIA_EXCLUDED_ADDRESSES.every((addr) => value.sepoliaExcludedAddresses.includes(addr)) ||
    !value.sepoliaExcludedAddresses.every((addr) => ADDRESS_RE.test(addr))
  ) {
    throw new Error("V11 Mainnet deployment manifest Sepolia exclusion list is invalid");
  }
  if (value.deploymentStatus === "pending-deployment") {
    for (const field of ["contractAddress", "deployBlock", "deploymentTransactionHash", "initialOwner", "treasuryRecipient"]) {
      if (value[field] !== null) {
        throw new Error(`V11 Mainnet pending-deployment manifest must keep ${field} null until deployed`);
      }
    }
  } else if (value.deploymentStatus === "deployed") {
    if (
      !isValidNonZeroAddress(value.contractAddress) ||
      !/^[1-9]\d*$/.test(String(value.deployBlock ?? "")) ||
      !TX_HASH_RE.test(String(value.deploymentTransactionHash ?? "")) ||
      !isValidNonZeroAddress(value.initialOwner) ||
      !isValidNonZeroAddress(value.treasuryRecipient)
    ) {
      throw new Error("V11 Mainnet deployed manifest fields are invalid");
    }
    if (value.sepoliaExcludedAddresses.includes(value.contractAddress)) {
      throw new Error("V11 Mainnet deployed contractAddress must not match a Sepolia address");
    }
  } else {
    throw new Error("V11 Mainnet deploymentStatus must be pending-deployment or deployed");
  }
  return value;
}

function gitEnvironment(sourceEnv = process.env) {
  const environment = {
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
    GIT_CONFIG_SYSTEM: process.platform === "win32" ? "NUL" : "/dev/null",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_PAGER: "cat",
    GIT_TERMINAL_PROMPT: "0",
    LANG: "C",
    LC_ALL: "C",
  };
  for (const key of ["SystemRoot", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR"]) {
    if (typeof sourceEnv[key] === "string") environment[key] = sourceEnv[key];
  }
  return environment;
}

function git(root, args, { allowDifference = false } = {}) {
  const executable = resolveTrustedGitExecutable();
  const result = spawnSync(
    executable,
    [
      "--no-pager",
      "-c",
      `safe.directory=${root.replaceAll("\\", "/")}`,
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.untrackedCache=false",
      "-c",
      "core.preloadIndex=false",
      "-c",
      "core.hooksPath=",
      "-c",
      "diff.external=",
      "-C",
      root,
      ...args,
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: gitEnvironment(),
      maxBuffer: MAX_GIT_OUTPUT_BYTES,
      timeout: 10_000,
      windowsHide: true,
    },
  );
  if (result.error?.code === "ETIMEDOUT") throw new Error("V11 Mainnet deployment manifest Git verification timed out");
  if (result.error?.code === "ENOBUFS") throw new Error("V11 Mainnet deployment manifest Git verification exceeded its output bound");
  if (result.error || result.signal || (result.status !== 0 && !(allowDifference && result.status === 1))) {
    throw new Error("V11 Mainnet deployment manifest trusted Git verification failed");
  }
  return { different: result.status === 1, output: String(result.stdout ?? "").trim() };
}

export function verifyV11MainnetDeploymentManifest({
  projectRoot = process.cwd(),
  manifestPath = undefined,
  contractAddress = "",
  verifyGitArtifact = true,
  requireDeployed = false,
} = {}) {
  const spec = V11_SPEC;
  const root = realpathSync(path.resolve(projectRoot));
  const resolvedManifestPath = manifestPath || spec.defaultManifestPath;
  const manifestAbsolutePath = path.resolve(root, resolvedManifestPath);
  const relativeManifestPath = path.relative(root, manifestAbsolutePath);
  if (relativeManifestPath.startsWith("..") || path.isAbsolute(relativeManifestPath)) {
    throw new Error(`${spec.label} Mainnet deployment manifest must remain inside the project root`);
  }
  const raw = readBoundedRegularUtf8(manifestAbsolutePath, `${spec.label} Mainnet deployment manifest`);
  const manifest = parseV11MainnetDeploymentManifest(raw);
  if (requireDeployed && manifest.deploymentStatus !== "deployed") {
    throw new Error("V11 Mainnet deployment manifest is still pending-deployment");
  }
  if (contractAddress && manifest.contractAddress && manifest.contractAddress !== String(contractAddress).toLowerCase()) {
    throw new Error("V11 Mainnet deployment manifest contractAddress does not match active target");
  }
  const compilationRaw = readBoundedRegularUtf8(
    path.join(root, spec.compilationManifestPath),
    `${spec.label} compilation manifest`,
    512 * 1024,
  );
  const compilation = JSON.parse(compilationRaw);
  for (const key of ["sourceSha256", "abiSha256", "runtimeBytecodeSha256", "normalizedExecutableRuntimeSha256"]) {
    if (compilation[key] !== manifest[key]) {
      throw new Error(`${spec.label} compilation ${key} does not match Mainnet deployment manifest`);
    }
  }
  if (sha256(compilationRaw) !== manifest.compilationManifestSha256) {
    throw new Error(`${spec.label} compilation manifest SHA-256 does not match Mainnet deployment manifest`);
  }
  let verifierGitSha = null;
  if (verifyGitArtifact) {
    verifierGitSha = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]).output.toLowerCase();
    git(root, ["rev-parse", "--verify", `${manifest.sourceArtifactGitSha}^{commit}`]);
    const artifactDiff = git(
      root,
      [
        "diff",
        "--quiet",
        "--no-ext-diff",
        "--no-textconv",
        "--ignore-submodules=none",
        manifest.sourceArtifactGitSha,
        "--",
        ...spec.artifactPaths,
      ],
      { allowDifference: true },
    );
    if (artifactDiff.different) {
      throw new Error(`current ${spec.label} contract artifacts drifted from the Mainnet manifest sourceArtifactGitSha`);
    }
  }
  return {
    status: "pass",
    schema: manifest.schema,
    target: "v11",
    network: manifest.network,
    chainId: manifest.chainId,
    deploymentStatus: manifest.deploymentStatus,
    readyForMainnetDeploy: manifest.deploymentStatus === "pending-deployment",
    contractAddress: manifest.contractAddress,
    deployBlock: manifest.deployBlock,
    deploymentTransactionHash: manifest.deploymentTransactionHash,
    initialOwner: manifest.initialOwner,
    treasuryRecipient: manifest.treasuryRecipient,
    epochDurationSeconds: manifest.epochDurationSeconds,
    epochBlocks: manifest.epochBlocks,
    lineaTokenAddress: manifest.lineaTokenAddress,
    sourceArtifactGitSha: manifest.sourceArtifactGitSha,
    deploymentManifestSha256: sha256(raw),
    verifierGitSha,
    compilationManifestSha256: manifest.compilationManifestSha256,
    normalizedExecutableRuntimeSha256: manifest.normalizedExecutableRuntimeSha256,
    epochBoundBetSelector: manifest.epochBoundBetSelector,
    epochBoundBetsRequired: true,
    sepoliaTargetsExcluded: true,
    networkAccess: false,
    walletAccess: false,
    transactionSent: false,
  };
}

function main() {
  const requireDeployed = process.argv.includes("--strict") || process.argv.includes("--require-deployed");
  const result = verifyV11MainnetDeploymentManifest({ requireDeployed });
  console.log(
    JSON.stringify(
      process.argv.includes("--summary-only")
        ? result
        : {
            ...result,
            manifestPath: V11_SPEC.defaultManifestPath,
          },
    ),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(
      JSON.stringify({
        status: "fail",
        error: error instanceof Error ? error.message : String(error),
        transactionSent: false,
      }),
    );
    process.exitCode = 1;
  }
}

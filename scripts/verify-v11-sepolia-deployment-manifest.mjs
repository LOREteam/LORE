import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveTrustedGitExecutable } from "./build-provenance.mjs";

const V11_MANIFEST_PATH = "config/lineaV11SepoliaDeploymentManifest.json";
const PUBLIC_CONFIG_PATH = "config/publicConfig.ts";
const V11_SEPOLIA_CONTRACT_ADDRESS = "0x753fcc552851e2de58151254101d16de26df13ce";
const V11_SEPOLIA_DEPLOY_BLOCK_LITERAL = "34_096_315";

const V11_SPEC = {
  label: "V11",
  defaultManifestPath: V11_MANIFEST_PATH,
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
  "deploymentTransactionHash",
  "epochBoundBetSelector",
  "epochBoundBetsRequired",
  "historicalContractAddresses",
  "network",
  "normalizedExecutableRuntimeSha256",
  "runtimeBytecodeSha256",
  "schema",
  "sourceArtifactGitSha",
  "sourceSha256",
].sort();

const SHA256_RE = /^[a-f0-9]{64}$/;
const ADDRESS_RE = /^0x[a-f0-9]{40}$/;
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

export function parseV11SepoliaDeploymentManifest(raw) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("V11 Sepolia deployment manifest is invalid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("V11 Sepolia deployment manifest must be an object");
  }
  if (JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(EXPECTED_KEYS)) {
    throw new Error("V11 Sepolia deployment manifest has an unexpected schema");
  }
  if (value.schema !== 1 || value.network !== "sepolia" || value.chainId !== 59141) {
    throw new Error("V11 Sepolia deployment manifest target is invalid");
  }
  if (!ADDRESS_RE.test(value.contractAddress) || !/^[1-9]\d*$/.test(value.deployBlock)) {
    throw new Error("V11 Sepolia deployment manifest contract identity is invalid");
  }
  if (!TX_HASH_RE.test(value.deploymentTransactionHash) || !/^[a-f0-9]{40}$/.test(value.sourceArtifactGitSha)) {
    throw new Error("V11 Sepolia deployment manifest immutable deployment binding is invalid");
  }
  for (const key of [
    "compilationManifestSha256",
    "sourceSha256",
    "abiSha256",
    "runtimeBytecodeSha256",
    "normalizedExecutableRuntimeSha256",
  ]) {
    if (typeof value[key] !== "string" || !SHA256_RE.test(value[key])) {
      throw new Error(`V11 Sepolia deployment manifest ${key} is invalid`);
    }
  }
  if (value.epochBoundBetSelector !== "0xd2815478" || value.epochBoundBetsRequired !== true) {
    throw new Error("V11 Sepolia deployment manifest epoch-bound mode is invalid");
  }
  if (
    !Array.isArray(value.historicalContractAddresses) ||
    value.historicalContractAddresses.length < 1 ||
    !value.historicalContractAddresses.every((addr) => ADDRESS_RE.test(addr) && addr !== value.contractAddress)
  ) {
    throw new Error("V11 Sepolia deployment manifest historical targets are invalid");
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
  if (result.error?.code === "ETIMEDOUT") throw new Error("V11 deployment manifest Git verification timed out");
  if (result.error?.code === "ENOBUFS") throw new Error("V11 deployment manifest Git verification exceeded its output bound");
  if (result.error || result.signal || (result.status !== 0 && !(allowDifference && result.status === 1))) {
    throw new Error("V11 deployment manifest trusted Git verification failed");
  }
  return {
    different: result.status === 1,
    output: String(result.stdout ?? "").trim(),
    rawOutput: String(result.stdout ?? ""),
  };
}

export function resolveSepoliaManifestTarget() {
  return "v11";
}

export function verifyV11SepoliaDeploymentManifest({
  projectRoot = process.cwd(),
  manifestPath = undefined,
  contractAddress = "",
  verifyGitArtifact = true,
  requireActivePublicConfig = false,
  requireWorkspaceCompilationMatch = false,
} = {}) {
  const spec = V11_SPEC;
  const root = realpathSync(path.resolve(projectRoot));
  const resolvedManifestPath = manifestPath || spec.defaultManifestPath;
  const manifestAbsolutePath = path.resolve(root, resolvedManifestPath);
  const relativeManifestPath = path.relative(root, manifestAbsolutePath);
  if (relativeManifestPath.startsWith("..") || path.isAbsolute(relativeManifestPath)) {
    throw new Error(`${spec.label} Sepolia deployment manifest must remain inside the project root`);
  }
  const raw = readBoundedRegularUtf8(manifestAbsolutePath, `${spec.label} Sepolia deployment manifest`);
  const manifest = parseV11SepoliaDeploymentManifest(raw);
  if (contractAddress && manifest.contractAddress !== String(contractAddress).toLowerCase()) {
    throw new Error(`${spec.label} Sepolia deployment manifest contractAddress does not match active target`);
  }
  const compilationRaw = readBoundedRegularUtf8(
    path.join(root, spec.compilationManifestPath),
    `${spec.label} compilation manifest`,
    512 * 1024,
  );
  const compilation = JSON.parse(compilationRaw);
  const compilationHashKeys = [
    "sourceSha256",
    "abiSha256",
    "runtimeBytecodeSha256",
    "normalizedExecutableRuntimeSha256",
  ];
  let workspaceMismatchKey = null;
  for (const key of compilationHashKeys) {
    if (compilation[key] !== manifest[key]) {
      workspaceMismatchKey = key;
      break;
    }
  }
  const workspaceCompilationSha256 = sha256(compilationRaw);
  const workspaceMatchesDeployed =
    workspaceMismatchKey === null && workspaceCompilationSha256 === manifest.compilationManifestSha256;
  if (!workspaceMatchesDeployed && requireWorkspaceCompilationMatch) {
    if (workspaceMismatchKey !== null) {
      throw new Error(`${spec.label} compilation ${workspaceMismatchKey} does not match deployment manifest`);
    }
    throw new Error(`${spec.label} compilation manifest SHA-256 does not match deployment manifest`);
  }
  const publicConfig = readBoundedRegularUtf8(path.join(root, PUBLIC_CONFIG_PATH), "public Sepolia config", 128 * 1024);
  const deployBlockLiteral = manifest.deployBlock.replace(/\B(?=(\d{3})+(?!\d))/g, "_");
  const matchesManifestTarget =
    publicConfig.includes(`"${manifest.contractAddress}" as const`) &&
    publicConfig.includes(`DEFAULT_INDEXER_START_BLOCK = ${deployBlockLiteral}`);
  const matchesActiveV11 =
    publicConfig.includes(`"${V11_SEPOLIA_CONTRACT_ADDRESS}" as const`) &&
    publicConfig.includes(`DEFAULT_INDEXER_START_BLOCK = ${V11_SEPOLIA_DEPLOY_BLOCK_LITERAL}`);
  if (requireActivePublicConfig ? !matchesManifestTarget : !matchesManifestTarget && !matchesActiveV11) {
    throw new Error("public Sepolia config does not bind a recognized V11 target and deploy block");
  }
  let verifierGitSha = null;
  if (verifyGitArtifact) {
    verifierGitSha = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]).output.toLowerCase();
    git(root, ["rev-parse", "--verify", `${manifest.sourceArtifactGitSha}^{commit}`]);
    for (const artifactPath of spec.artifactPaths) {
      const objectType = git(root, ["cat-file", "-t", `${manifest.sourceArtifactGitSha}:${artifactPath}`]).output;
      if (objectType !== "blob") {
        throw new Error(`${spec.label} deployment artifact ${artifactPath} is missing at sourceArtifactGitSha`);
      }
    }
    const committedCompilationRaw = git(
      root,
      ["show", `${manifest.sourceArtifactGitSha}:${spec.compilationManifestPath}`],
    ).rawOutput;
    let committedCompilation;
    try {
      committedCompilation = JSON.parse(committedCompilationRaw);
    } catch {
      throw new Error(`${spec.label} compilation manifest at sourceArtifactGitSha is invalid JSON`);
    }
    for (const key of compilationHashKeys) {
      if (committedCompilation[key] !== manifest[key]) {
        throw new Error(`${spec.label} compilation ${key} at sourceArtifactGitSha does not match deployment manifest`);
      }
    }
    const committedLfSha256 = sha256(committedCompilationRaw);
    const committedCrlfSha256 = sha256(committedCompilationRaw.replace(/\r?\n/g, "\r\n"));
    if (
      committedLfSha256 !== manifest.compilationManifestSha256 &&
      committedCrlfSha256 !== manifest.compilationManifestSha256
    ) {
      throw new Error(`${spec.label} compilation manifest SHA-256 at sourceArtifactGitSha does not match deployment manifest`);
    }
    if (verifierGitSha === manifest.sourceArtifactGitSha.toLowerCase()) {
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
        throw new Error(`current ${spec.label} contract artifacts drifted from the immutable deployment artifact SHA`);
      }
    }
  }
  return {
    status: "pass",
    schema: manifest.schema,
    target: "v11",
    network: manifest.network,
    chainId: manifest.chainId,
    contractAddress: manifest.contractAddress,
    deployBlock: manifest.deployBlock,
    deploymentTransactionHash: manifest.deploymentTransactionHash,
    sourceArtifactGitSha: manifest.sourceArtifactGitSha,
    deploymentManifestSha256: sha256(raw),
    verifierGitSha,
    compilationManifestSha256: manifest.compilationManifestSha256,
    normalizedExecutableRuntimeSha256: manifest.normalizedExecutableRuntimeSha256,
    workspaceMatchesDeployed,
    epochBoundBetSelector: manifest.epochBoundBetSelector,
    epochBoundBetsRequired: true,
    historicalTargetsExcluded: true,
    networkAccess: false,
    walletAccess: false,
    transactionSent: false,
  };
}

export function verifyActiveSepoliaDeploymentManifest({
  projectRoot = process.cwd(),
  contractAddress = "",
  verifyGitArtifact = true,
  requireActivePublicConfig = false,
  requireWorkspaceCompilationMatch = false,
} = {}) {
  return verifyV11SepoliaDeploymentManifest({
    projectRoot,
    contractAddress,
    verifyGitArtifact,
    requireActivePublicConfig,
    requireWorkspaceCompilationMatch,
  });
}

function main() {
  const result = verifyV11SepoliaDeploymentManifest();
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

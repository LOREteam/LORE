import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveTrustedGitExecutable } from "./build-provenance.mjs";

const DEFAULT_MANIFEST_PATH = "config/lineaV10SepoliaDeploymentManifest.json";
const V11_MANIFEST_PATH = "config/lineaV11SepoliaDeploymentManifest.json";
const PUBLIC_CONFIG_PATH = "config/publicConfig.ts";
const V10_SEPOLIA_CONTRACT_ADDRESS = "0x985c71613bb73fac5653c253a8ba37cd0ec8ab9a";
const V11_SEPOLIA_CONTRACT_ADDRESS = "0xf38f9bfafbf03eb6ae9ba35e905d6d947de98fba";
const V11_SEPOLIA_DEPLOY_BLOCK_LITERAL = "33_814_197";
const TARGET_SPECS = {
  v10: {
    label: "V10",
    defaultManifestPath: DEFAULT_MANIFEST_PATH,
    compilationManifestPath: "contracts/LineaOreV10.compilation.json",
    artifactPaths: [
      "contracts/LineaOreV10.sol",
      "contracts/LineaOreV10.compilation.json",
      "contracts/LineaOreV10.compiler-config.json",
      "config/generated/lineaOreV10Abi.ts",
    ],
  },
  v11: {
    label: "V11",
    defaultManifestPath: V11_MANIFEST_PATH,
    compilationManifestPath: "contracts/LineaOreV11.compilation.json",
    artifactPaths: [
      "contracts/LineaOreV11.sol",
      "contracts/LineaOreV11.compilation.json",
      "contracts/LineaOreV10.compiler-config.json",
      "config/generated/lineaOreV11Abi.ts",
    ],
  },
};
const EXPECTED_KEYS = [
  "abiSha256", "chainId", "compilationManifestSha256", "contractAddress", "deployBlock",
  "deploymentTransactionHash", "epochBoundBetSelector", "epochBoundBetsRequired",
  "historicalContractAddresses", "network", "normalizedExecutableRuntimeSha256",
  "runtimeBytecodeSha256", "schema", "sourceArtifactGitSha", "sourceSha256",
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

export function parseV10SepoliaDeploymentManifest(raw) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("V10 Sepolia deployment manifest is invalid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("V10 Sepolia deployment manifest must be an object");
  }
  if (JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(EXPECTED_KEYS)) {
    throw new Error("V10 Sepolia deployment manifest has an unexpected schema");
  }
  if (value.schema !== 1 || value.network !== "sepolia" || value.chainId !== 59141) {
    throw new Error("V10 Sepolia deployment manifest target is invalid");
  }
  if (!ADDRESS_RE.test(value.contractAddress) || !/^[1-9]\d*$/.test(value.deployBlock)) {
    throw new Error("V10 Sepolia deployment manifest contract identity is invalid");
  }
  if (!TX_HASH_RE.test(value.deploymentTransactionHash) || !/^[a-f0-9]{40}$/.test(value.sourceArtifactGitSha)) {
    throw new Error("V10 Sepolia deployment manifest immutable deployment binding is invalid");
  }
  for (const key of ["compilationManifestSha256", "sourceSha256", "abiSha256", "runtimeBytecodeSha256", "normalizedExecutableRuntimeSha256"]) {
    if (typeof value[key] !== "string" || !SHA256_RE.test(value[key])) {
      throw new Error(`V10 Sepolia deployment manifest ${key} is invalid`);
    }
  }
  if (value.epochBoundBetSelector !== "0xd2815478" || value.epochBoundBetsRequired !== true) {
    throw new Error("V10 Sepolia deployment manifest epoch-bound mode is invalid");
  }
  if (!Array.isArray(value.historicalContractAddresses) || value.historicalContractAddresses.length !== 1
    || !ADDRESS_RE.test(value.historicalContractAddresses[0]) || value.historicalContractAddresses[0] === value.contractAddress) {
    throw new Error("V10 Sepolia deployment manifest historical target is invalid");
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
  const result = spawnSync(executable, [
    "--no-pager",
    "-c", `safe.directory=${root.replaceAll("\\", "/")}`,
    "-c", "core.fsmonitor=false",
    "-c", "core.untrackedCache=false",
    "-c", "core.preloadIndex=false",
    "-c", "core.hooksPath=",
    "-c", "diff.external=",
    "-C", root,
    ...args,
  ], {
    cwd: root,
    encoding: "utf8",
    env: gitEnvironment(),
    maxBuffer: MAX_GIT_OUTPUT_BYTES,
    timeout: 10_000,
    windowsHide: true,
  });
  if (result.error?.code === "ETIMEDOUT") throw new Error("V10 deployment manifest Git verification timed out");
  if (result.error?.code === "ENOBUFS") throw new Error("V10 deployment manifest Git verification exceeded its output bound");
  if (result.error || result.signal || (result.status !== 0 && !(allowDifference && result.status === 1))) {
    throw new Error("V10 deployment manifest trusted Git verification failed");
  }
  return { different: result.status === 1, output: String(result.stdout ?? "").trim() };
}

/** @param {{ projectRoot?: string; contractAddress?: string }} [options] */
export function resolveSepoliaManifestTarget({
  projectRoot = process.cwd(),
  contractAddress = undefined,
} = {}) {
  const normalizedAddress = typeof contractAddress === "string" ? contractAddress.trim().toLowerCase() : "";
  if (normalizedAddress === V10_SEPOLIA_CONTRACT_ADDRESS) return "v10";
  if (normalizedAddress === V11_SEPOLIA_CONTRACT_ADDRESS) return "v11";
  const publicConfig = readBoundedRegularUtf8(path.join(realpathSync(path.resolve(projectRoot)), PUBLIC_CONFIG_PATH), "public Sepolia config", 128 * 1024);
  if (publicConfig.includes(`"${V11_SEPOLIA_CONTRACT_ADDRESS}" as const`)) return "v11";
  return "v10";
}

export function verifyV10SepoliaDeploymentManifest({
  projectRoot = process.cwd(),
  manifestPath,
  target = "v10",
  verifyGitArtifact = true,
  requireActivePublicConfig = false,
} = {}) {
  const spec = TARGET_SPECS[target];
  if (!spec) throw new Error(`Unknown Sepolia deployment manifest target: ${target}`);
  const root = realpathSync(path.resolve(projectRoot));
  const resolvedManifestPath = manifestPath ?? spec.defaultManifestPath;
  const manifestAbsolutePath = path.resolve(root, resolvedManifestPath);
  const relativeManifestPath = path.relative(root, manifestAbsolutePath);
  if (relativeManifestPath.startsWith("..") || path.isAbsolute(relativeManifestPath)) {
    throw new Error(`${spec.label} Sepolia deployment manifest must remain inside the project root`);
  }
  const raw = readBoundedRegularUtf8(manifestAbsolutePath, `${spec.label} Sepolia deployment manifest`);
  const manifest = parseV10SepoliaDeploymentManifest(raw);
  const compilationRaw = readBoundedRegularUtf8(path.join(root, spec.compilationManifestPath), `${spec.label} compilation manifest`, 512 * 1024);
  const compilation = JSON.parse(compilationRaw);
  for (const key of ["sourceSha256", "abiSha256", "runtimeBytecodeSha256", "normalizedExecutableRuntimeSha256"]) {
    if (compilation[key] !== manifest[key]) throw new Error(`${spec.label} compilation ${key} does not match deployment manifest`);
  }
  if (sha256(compilationRaw) !== manifest.compilationManifestSha256) {
    throw new Error(`${spec.label} compilation manifest SHA-256 does not match deployment manifest`);
  }
  const publicConfig = readBoundedRegularUtf8(path.join(root, PUBLIC_CONFIG_PATH), "public Sepolia config", 128 * 1024);
  const deployBlockLiteral = manifest.deployBlock.replace(/\B(?=(\d{3})+(?!\d))/g, "_");
  const matchesManifestTarget =
    publicConfig.includes(`"${manifest.contractAddress}" as const`)
    && publicConfig.includes(`DEFAULT_INDEXER_START_BLOCK = ${deployBlockLiteral}`);
  const matchesActiveV11 =
    publicConfig.includes(`"${V11_SEPOLIA_CONTRACT_ADDRESS}" as const`)
    && publicConfig.includes(`DEFAULT_INDEXER_START_BLOCK = ${V11_SEPOLIA_DEPLOY_BLOCK_LITERAL}`);
  if (requireActivePublicConfig ? !matchesManifestTarget : (!matchesManifestTarget && !matchesActiveV11)) {
    throw new Error("public Sepolia config does not bind a recognized V10 or V11 target and deploy block");
  }
  let verifierGitSha = null;
  if (verifyGitArtifact) {
    verifierGitSha = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]).output.toLowerCase();
    git(root, ["rev-parse", "--verify", `${manifest.sourceArtifactGitSha}^{commit}`]);
    const artifactDiff = git(root, [
      "diff",
      "--quiet",
      "--no-ext-diff",
      "--no-textconv",
      "--ignore-submodules=none",
      manifest.sourceArtifactGitSha,
      "--",
      ...spec.artifactPaths,
    ], { allowDifference: true });
    if (artifactDiff.different) {
      throw new Error(`current ${spec.label} contract artifacts drifted from the immutable deployment artifact SHA`);
    }
  }
  return {
    status: "pass", schema: manifest.schema, target, network: manifest.network, chainId: manifest.chainId,
    contractAddress: manifest.contractAddress, deployBlock: manifest.deployBlock,
    deploymentTransactionHash: manifest.deploymentTransactionHash, sourceArtifactGitSha: manifest.sourceArtifactGitSha,
    deploymentManifestSha256: sha256(raw), verifierGitSha, compilationManifestSha256: manifest.compilationManifestSha256,
    normalizedExecutableRuntimeSha256: manifest.normalizedExecutableRuntimeSha256,
    epochBoundBetSelector: manifest.epochBoundBetSelector, epochBoundBetsRequired: true,
    historicalTargetsExcluded: true, networkAccess: false, walletAccess: false, transactionSent: false,
  };
}

export function verifyV11SepoliaDeploymentManifest(options = {}) {
  return verifyV10SepoliaDeploymentManifest({ ...options, target: "v11" });
}

/** @param {{ projectRoot?: string; contractAddress?: string; verifyGitArtifact?: boolean; requireActivePublicConfig?: boolean }} [options] */
export function verifyActiveSepoliaDeploymentManifest({
  projectRoot = process.cwd(),
  contractAddress = undefined,
  verifyGitArtifact = true,
  requireActivePublicConfig = false,
} = {}) {
  const target = resolveSepoliaManifestTarget({ projectRoot, contractAddress });
  return verifyV10SepoliaDeploymentManifest({
    projectRoot,
    target,
    verifyGitArtifact,
    requireActivePublicConfig,
  });
}

function main() {
  const targetArg = process.argv.find((arg) => arg.startsWith("--target="))?.slice("--target=".length);
  const result = targetArg
    ? verifyV10SepoliaDeploymentManifest({ target: targetArg })
    : verifyV10SepoliaDeploymentManifest();
  console.log(JSON.stringify(process.argv.includes("--summary-only") ? result : {
    ...result,
    manifestPath: TARGET_SPECS[result.target].defaultManifestPath,
  }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) {
    console.error(JSON.stringify({ status: "fail", error: error instanceof Error ? error.message : String(error), transactionSent: false }));
    process.exitCode = 1;
  }
}

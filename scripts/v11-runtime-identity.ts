import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { lstatSync, openSync, readSync, closeSync } from "node:fs";

import { getAddress, type Address, type Hex } from "viem";

const COMPILATION_MANIFEST_PATH = "contracts/LineaOreV11.compilation.json";
const MAX_COMPILATION_MANIFEST_BYTES = 512 * 1024;
const SHA256_RE = /^[0-9a-f]{64}$/;

export type RuntimeIdentityTarget = "v11";

export type V11RuntimeIdentityManifest = {
  compilerVersion: string;
  executableRuntimeBytes: number;
  normalizedExecutableRuntimeSha256: string;
  runtimeBytecodeSha256: string;
  runtimeBytecodeBytes: number;
  runtimeImmutableReferences: Array<{ length: number; start: number }>;
  sourceSha256: string;
};

export type V11RuntimeIdentityReader = {
  getBlock: (parameters: { blockNumber: bigint }) => Promise<{ hash: Hex | null; number: bigint | null }>;
  getBytecode: (parameters: { address: Address; blockNumber?: bigint }) => Promise<Hex | undefined>;
  getChainId: () => Promise<number>;
};

export type V11RuntimeIdentity = {
  canonicalProvenanceVerified: true;
  chainId: number;
  contractAddress: Address;
  deployBlock: string;
  executableBytes: number;
  executableRuntimeBytes: number;
  immutableReferences: number;
  manifestMatched: true;
  manifestDigest: string;
  normalizedRuntimeSha256: string;
  observedBlock: string;
  observedBlockHash: Hex;
};

export type V11CanonicalProvenanceVerifier = (
  snapshot: V11RuntimeIdentityManifestSnapshot,
) => Promise<void>;

export type V11RuntimeIdentityManifestSnapshot = {
  manifest: V11RuntimeIdentityManifest;
  manifestDigest: string;
  manifestFileIdentity?: string;
};

function fail(message: string): never {
  throw new Error(`V11 runtime identity preflight: ${message}`);
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function readBoundedUtf8File(filePath: string, maxBytes: number, label: string) {
  const pathStat = lstatSync(filePath);
  if (!pathStat.isFile() || pathStat.isSymbolicLink() || pathStat.size > maxBytes) {
    throw new Error(`${label} must be an ordinary bounded file`);
  }
  const fd = openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(pathStat.size);
    const bytesRead = readSync(fd, buf, 0, pathStat.size, 0);
    if (bytesRead !== pathStat.size) {
      throw new Error(`${label} size changed during read`);
    }
    return buf.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

function canonicalManifestDigest(manifest: V11RuntimeIdentityManifest) {
  return sha256(
    JSON.stringify({
      compilerVersion: manifest.compilerVersion,
      executableRuntimeBytes: manifest.executableRuntimeBytes,
      normalizedExecutableRuntimeSha256: manifest.normalizedExecutableRuntimeSha256,
      runtimeBytecodeSha256: manifest.runtimeBytecodeSha256,
      runtimeBytecodeBytes: manifest.runtimeBytecodeBytes,
      runtimeImmutableReferences: manifest.runtimeImmutableReferences,
      sourceSha256: manifest.sourceSha256,
    }),
  );
}

function parseLastJsonObject(output: string) {
  const lines = output.trim().split(/\r?\n/).filter(Boolean);
  const lastLine = lines.at(-1);
  if (!lastLine) return null;
  try {
    return JSON.parse(lastLine) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const CANONICAL_PROVENANCE_CHILD_ENV_NAMES = ["ComSpec", "SystemRoot", "TEMP", "TMP", "WINDIR"] as const;

export function createCanonicalV11ProvenanceChildEnv(
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const nodeEnvironment = source.NODE_ENV;
  const child: NodeJS.ProcessEnv = {
    NODE_ENV:
      nodeEnvironment === "development" || nodeEnvironment === "test" || nodeEnvironment === "production"
        ? nodeEnvironment
        : "production",
    NO_UPDATE_NOTIFIER: "1",
    npm_config_fund: "false",
    npm_config_update_notifier: "false",
  };
  for (const name of CANONICAL_PROVENANCE_CHILD_ENV_NAMES) {
    const value = source[name];
    if (typeof value === "string" && value) child[name] = value;
  }
  return child;
}

export async function verifyCanonicalV11CompilationProvenance(
  snapshot: V11RuntimeIdentityManifestSnapshot,
) {
  const { manifest, manifestDigest } = snapshot;
  const result = spawnSync(
    process.execPath,
    ["scripts/check-contract-compilation-provenance.mjs", "--target=v11", "--summary-only"],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      env: createCanonicalV11ProvenanceChildEnv(),
      maxBuffer: 1024 * 1024,
      timeout: 120_000,
    },
  );
  const summary = parseLastJsonObject(`${result.stdout ?? ""}\n${result.stderr ?? ""}`);
  if (
    result.status !== 0 ||
    result.error ||
    summary?.status !== "pass" ||
    summary.target !== "v11" ||
    summary.manifestMatches !== true ||
    summary.compilationManifestSha256 !== manifestDigest ||
    summary.compilerVersion !== manifest.compilerVersion ||
    summary.runtimeBytecodeBytes !== manifest.runtimeBytecodeBytes ||
    summary.executableRuntimeBytes !== manifest.executableRuntimeBytes ||
    summary.normalizedExecutableRuntimeSha256 !== manifest.normalizedExecutableRuntimeSha256 ||
    summary.runtimeBytecodeSha256 !== manifest.runtimeBytecodeSha256 ||
    summary.sourceSha256 !== manifest.sourceSha256
  ) {
    fail("canonical V11 compilation provenance did not pass");
  }
}

export function parseV11RuntimeIdentityManifest(raw: string): V11RuntimeIdentityManifest {
  let manifest: Partial<V11RuntimeIdentityManifest>;
  try {
    manifest = JSON.parse(raw);
  } catch {
    fail("canonical compilation manifest is invalid JSON");
  }
  const references = manifest.runtimeImmutableReferences;
  if (
    typeof manifest.compilerVersion !== "string" ||
    !/^0\.8\.\d+\+commit\.[0-9a-f]{8}/i.test(manifest.compilerVersion) ||
    !Number.isSafeInteger(manifest.executableRuntimeBytes) ||
    Number(manifest.executableRuntimeBytes) <= 0 ||
    !SHA256_RE.test(manifest.normalizedExecutableRuntimeSha256 ?? "") ||
    !SHA256_RE.test(manifest.runtimeBytecodeSha256 ?? "") ||
    !Number.isSafeInteger(manifest.runtimeBytecodeBytes) ||
    Number(manifest.runtimeBytecodeBytes) <= Number(manifest.executableRuntimeBytes) ||
    !SHA256_RE.test(manifest.sourceSha256 ?? "") ||
    !Array.isArray(references) ||
    references.length === 0
  ) {
    fail("canonical V11 runtime provenance is incomplete");
  }
  let previousEnd = 0;
  for (const reference of references) {
    if (
      !Number.isSafeInteger(reference?.start) ||
      !Number.isSafeInteger(reference?.length) ||
      reference.length !== 32 ||
      reference.start < previousEnd ||
      reference.start + reference.length > Number(manifest.executableRuntimeBytes)
    ) {
      fail("canonical V11 immutable reference layout is invalid");
    }
    previousEnd = reference.start + reference.length;
  }
  return manifest as V11RuntimeIdentityManifest;
}

function manifestFileIdentity(manifestPath: string) {
  const stat = lstatSync(manifestPath);
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}

export function readV11RuntimeIdentityManifest(
  manifestPath = COMPILATION_MANIFEST_PATH,
): V11RuntimeIdentityManifest {
  return readV11RuntimeIdentityManifestSnapshot(manifestPath).manifest;
}

export function readV11RuntimeIdentityManifestSnapshot(
  manifestPath = COMPILATION_MANIFEST_PATH,
): V11RuntimeIdentityManifestSnapshot {
  try {
    const before = manifestFileIdentity(manifestPath);
    const raw = readBoundedUtf8File(
      manifestPath,
      MAX_COMPILATION_MANIFEST_BYTES,
      "Canonical V11 compilation manifest",
    );
    const after = manifestFileIdentity(manifestPath);
    if (before !== after) fail("canonical V11 compilation manifest changed while it was being read");
    return {
      manifest: parseV11RuntimeIdentityManifest(raw),
      manifestDigest: sha256(raw),
      manifestFileIdentity: before,
    };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("V11 runtime identity preflight:")) throw error;
    fail("canonical V11 compilation manifest is unavailable");
  }
}

function stripSolidityMetadata(bytecode: string) {
  if (bytecode.length < 4) return bytecode;
  const encodedLength = bytecode.slice(-4);
  if (!/^[0-9a-f]{4}$/.test(encodedLength)) return bytecode;
  const metadataBytes = Number.parseInt(encodedLength, 16);
  const metadataHexLength = (metadataBytes + 2) * 2;
  if (metadataBytes === 0 || metadataHexLength > bytecode.length) return bytecode;
  return bytecode.slice(0, -metadataHexLength);
}

export function normalizeV11ExecutableRuntime(
  bytecode: Hex | undefined,
  manifest: V11RuntimeIdentityManifest,
) {
  if (typeof bytecode !== "string" || !/^0x(?:[0-9a-f]{2})+$/i.test(bytecode)) {
    fail("configured contract has no valid deployed bytecode");
  }
  const executable = stripSolidityMetadata(bytecode.slice(2).toLowerCase());
  if (executable.length / 2 !== manifest.executableRuntimeBytes) {
    fail("deployed V11 executable runtime size does not match canonical provenance");
  }
  let normalized = executable;
  for (const reference of manifest.runtimeImmutableReferences) {
    const start = reference.start * 2;
    normalized = `${normalized.slice(0, start)}${"0".repeat(reference.length * 2)}${normalized.slice(start + reference.length * 2)}`;
  }
  const normalizedRuntimeSha256 = sha256(normalized);
  if (normalizedRuntimeSha256 !== manifest.normalizedExecutableRuntimeSha256) {
    fail("deployed V11 executable runtime does not match canonical provenance");
  }
  return normalizedRuntimeSha256;
}

export async function assertV11RuntimeIdentity(params: {
  contractAddress: string;
  deployBlock: bigint;
  expectedChainId: number;
  manifest?: V11RuntimeIdentityManifest;
  manifestPath?: string;
  reader: V11RuntimeIdentityReader;
  snapshotBlock: bigint;
  snapshotBlockHash: Hex;
  target?: RuntimeIdentityTarget;
  verifyCanonicalProvenance?: V11CanonicalProvenanceVerifier;
}): Promise<V11RuntimeIdentity> {
  const { deployBlock, expectedChainId, reader, snapshotBlock, snapshotBlockHash } = params;
  const resolvedManifestPath = params.manifestPath ?? COMPILATION_MANIFEST_PATH;
  if (!Number.isSafeInteger(expectedChainId) || expectedChainId <= 0) {
    fail("expected chain ID is invalid");
  }
  if (deployBlock <= 0n) fail("configured deploy block must be greater than zero");
  if (snapshotBlock < deployBlock) fail("observed block predates configured deploy block");
  if (!/^0x[0-9a-f]{64}$/i.test(snapshotBlockHash)) fail("observed snapshot block hash is invalid");
  let contractAddress: Address;
  try {
    contractAddress = getAddress(params.contractAddress);
  } catch {
    fail("configured contract address is invalid");
  }
  const suppliedManifest = params.manifest;
  const manifestSnapshot = suppliedManifest
    ? { manifest: suppliedManifest, manifestDigest: canonicalManifestDigest(suppliedManifest) }
    : readV11RuntimeIdentityManifestSnapshot(resolvedManifestPath);
  const manifest = manifestSnapshot.manifest;
  const verifier: V11CanonicalProvenanceVerifier =
    params.verifyCanonicalProvenance ?? verifyCanonicalV11CompilationProvenance;
  await verifier(manifestSnapshot);
  if (!suppliedManifest) {
    const afterVerifier = readV11RuntimeIdentityManifestSnapshot(resolvedManifestPath);
    if (
      afterVerifier.manifestDigest !== manifestSnapshot.manifestDigest ||
      afterVerifier.manifestFileIdentity !== manifestSnapshot.manifestFileIdentity
    ) {
      fail("canonical V11 compilation manifest changed during provenance verification");
    }
  }
  const [chainId, deploymentBlock, observedBlock, runtimeBeforeDeployBlock, runtimeAtDeployBlock, currentRuntime] =
    await Promise.all([
      reader.getChainId(),
      reader.getBlock({ blockNumber: deployBlock }),
      reader.getBlock({ blockNumber: snapshotBlock }),
      reader.getBytecode({ address: contractAddress, blockNumber: deployBlock - 1n }),
      reader.getBytecode({ address: contractAddress, blockNumber: deployBlock }),
      reader.getBytecode({ address: contractAddress, blockNumber: snapshotBlock }),
    ]);
  if (chainId !== expectedChainId) fail("RPC chain ID does not match configured chain ID");
  if (deploymentBlock.number !== deployBlock) fail("configured deploy block is unavailable or inconsistent");
  if (observedBlock.number !== snapshotBlock) fail("observed block is unavailable or inconsistent");
  if (!observedBlock.hash) fail("observed block hash is unavailable");
  if (observedBlock.hash.toLowerCase() !== snapshotBlockHash.toLowerCase()) {
    fail("observed block hash does not match the supplied snapshot");
  }
  if (runtimeBeforeDeployBlock && runtimeBeforeDeployBlock !== "0x") {
    fail("configured contract code predates configured deploy block");
  }
  const deployedDigest = normalizeV11ExecutableRuntime(runtimeAtDeployBlock, manifest);
  const currentDigest = normalizeV11ExecutableRuntime(currentRuntime, manifest);
  if (deployedDigest !== currentDigest) fail("current runtime does not match runtime at configured deploy block");
  return {
    canonicalProvenanceVerified: true,
    chainId,
    contractAddress,
    deployBlock: deployBlock.toString(),
    executableBytes: manifest.executableRuntimeBytes,
    executableRuntimeBytes: manifest.executableRuntimeBytes,
    immutableReferences: manifest.runtimeImmutableReferences.length,
    manifestMatched: true,
    manifestDigest: manifestSnapshot.manifestDigest,
    normalizedRuntimeSha256: currentDigest,
    observedBlock: snapshotBlock.toString(),
    observedBlockHash: observedBlock.hash,
  };
}

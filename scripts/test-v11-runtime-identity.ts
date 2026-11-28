import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  assertV11RuntimeIdentity,
  createCanonicalV11ProvenanceChildEnv,
  normalizeV11ExecutableRuntime,
  parseV11RuntimeIdentityManifest,
  type V11RuntimeIdentityManifest,
} from "./v11-runtime-identity";

const ADDRESS = "0x1111111111111111111111111111111111111111";
const DEPLOY_BLOCK = 33_872_640n;
const BLOCK_HASH = `0x${"ab".repeat(32)}` as const;
const EXECUTABLE_BYTES = 64;
const normalizedRuntime = `${"0".repeat(64)}${"aa".repeat(32)}`;
const normalizedDigest = createHash("sha256").update(normalizedRuntime).digest("hex");

function runtime(immutableByte: string, suffix = "aa") {
  return `0x${immutableByte.repeat(32)}${suffix.repeat(32)}cc0001` as `0x${string}`;
}

function manifest(): V11RuntimeIdentityManifest {
  return {
    compilerVersion: "0.8.36+commit.8a079791.Emscripten.clang",
    executableRuntimeBytes: EXECUTABLE_BYTES,
    normalizedExecutableRuntimeSha256: normalizedDigest,
    runtimeBytecodeSha256: "b".repeat(64),
    runtimeBytecodeBytes: EXECUTABLE_BYTES + 3,
    runtimeImmutableReferences: [{ start: 0, length: 32 }],
    sourceSha256: "c".repeat(64),
  };
}

function reader(overrides: Partial<Parameters<typeof assertV11RuntimeIdentity>[0]["reader"]> = {}) {
  return {
    getChainId: async () => 59141,
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ hash: BLOCK_HASH, number: blockNumber }),
    getBytecode: async ({ blockNumber }: { blockNumber?: bigint }) => {
      if (blockNumber === DEPLOY_BLOCK - 1n) return "0x";
      return blockNumber === DEPLOY_BLOCK ? runtime("11") : runtime("22");
    },
    ...overrides,
  };
}

export async function runV11RuntimeIdentityTests() {
  const parsed = parseV11RuntimeIdentityManifest(JSON.stringify(manifest()));
  assert.equal(parsed.normalizedExecutableRuntimeSha256, normalizedDigest);
  assert.equal(normalizeV11ExecutableRuntime(runtime("99"), parsed), normalizedDigest);
  assert.throws(
    () => parseV11RuntimeIdentityManifest(JSON.stringify({ ...manifest(), runtimeImmutableReferences: [] })),
    /canonical V11 runtime provenance is incomplete/,
  );
  assert.throws(
    () => parseV11RuntimeIdentityManifest(JSON.stringify({ ...manifest(), runtimeImmutableReferences: [{ start: 33, length: 32 }] })),
    /immutable reference layout is invalid/,
  );

  const identity = await assertV11RuntimeIdentity({
    contractAddress: ADDRESS,
    deployBlock: DEPLOY_BLOCK,
    expectedChainId: 59141,
    manifest: parsed,
    reader: reader(),
    snapshotBlock: DEPLOY_BLOCK + 7n,
    snapshotBlockHash: BLOCK_HASH,
    verifyCanonicalProvenance: async () => {},
  });
  assert.deepEqual(identity, {
    canonicalProvenanceVerified: true,
    chainId: 59141,
    contractAddress: ADDRESS,
    deployBlock: DEPLOY_BLOCK.toString(),
    executableBytes: EXECUTABLE_BYTES,
    executableRuntimeBytes: EXECUTABLE_BYTES,
    immutableReferences: 1,
    manifestMatched: true,
    manifestDigest: createHash("sha256")
      .update(
        JSON.stringify({
          compilerVersion: parsed.compilerVersion,
          executableRuntimeBytes: parsed.executableRuntimeBytes,
          normalizedExecutableRuntimeSha256: parsed.normalizedExecutableRuntimeSha256,
          runtimeBytecodeSha256: parsed.runtimeBytecodeSha256,
          runtimeBytecodeBytes: parsed.runtimeBytecodeBytes,
          runtimeImmutableReferences: parsed.runtimeImmutableReferences,
          sourceSha256: parsed.sourceSha256,
        }),
      )
      .digest("hex"),
    normalizedRuntimeSha256: normalizedDigest,
    observedBlock: (DEPLOY_BLOCK + 7n).toString(),
    observedBlockHash: BLOCK_HASH,
  });

  await assert.rejects(
    () =>
      assertV11RuntimeIdentity({
        contractAddress: ADDRESS,
        deployBlock: DEPLOY_BLOCK,
        expectedChainId: 59141,
        manifest: parsed,
        reader: reader({ getChainId: async () => 1 }),
        snapshotBlock: DEPLOY_BLOCK,
        snapshotBlockHash: BLOCK_HASH,
        verifyCanonicalProvenance: async () => {},
      }),
    /RPC chain ID does not match configured chain ID/,
  );
  await assert.rejects(
    () =>
      assertV11RuntimeIdentity({
        contractAddress: ADDRESS,
        deployBlock: DEPLOY_BLOCK,
        expectedChainId: 59141,
        manifest: parsed,
        reader: reader({ getBytecode: async () => undefined }),
        snapshotBlock: DEPLOY_BLOCK,
        snapshotBlockHash: BLOCK_HASH,
        verifyCanonicalProvenance: async () => {},
      }),
    /configured contract has no valid deployed bytecode/,
  );
  await assert.rejects(
    () =>
      assertV11RuntimeIdentity({
        contractAddress: ADDRESS,
        deployBlock: DEPLOY_BLOCK,
        expectedChainId: 59141,
        manifest: parsed,
        reader: reader({ getBlock: async ({ blockNumber }) => ({ hash: null, number: blockNumber }) }),
        snapshotBlock: DEPLOY_BLOCK,
        snapshotBlockHash: BLOCK_HASH,
        verifyCanonicalProvenance: async () => {},
      }),
    /observed block hash is unavailable/,
  );

  const childEnv = createCanonicalV11ProvenanceChildEnv({
    ComSpec: "C:\\Windows\\System32\\cmd.exe",
    SystemRoot: "C:\\Windows",
    PATH: "unsafe-path",
    NODE_ENV: "test",
    LORE_LIVE_TEST_MANUAL_PRIVATE_KEY: "unsafe-private-key",
    WALLET_MNEMONIC: "unsafe-mnemonic",
    LIVE_TEST_RPC_URL: "unsafe-rpc-url",
  });
  assert.equal(childEnv.ComSpec, "C:\\Windows\\System32\\cmd.exe");
  assert.equal(childEnv.LORE_LIVE_TEST_MANUAL_PRIVATE_KEY, undefined);
  assert.equal(childEnv.PATH, undefined);

  const manifestDirectory = mkdtempSync(path.join(tmpdir(), "lore-v11-runtime-identity-"));
  const manifestPath = path.join(manifestDirectory, "LineaOreV11.compilation.json");
  const manifestA = JSON.stringify(manifest());
  const manifestB = `${manifestA}\n`;
  try {
    writeFileSync(manifestPath, manifestA);
    await assert.rejects(
      () =>
        assertV11RuntimeIdentity({
          contractAddress: ADDRESS,
          deployBlock: DEPLOY_BLOCK,
          expectedChainId: 59141,
          manifestPath,
          reader: reader(),
          snapshotBlock: DEPLOY_BLOCK + 7n,
          snapshotBlockHash: BLOCK_HASH,
          verifyCanonicalProvenance: async (snapshot) => {
            assert.equal(snapshot.manifestDigest, createHash("sha256").update(manifestA).digest("hex"));
            writeFileSync(manifestPath, manifestB);
          },
        }),
      /manifest changed during provenance verification/,
    );
  } finally {
    rmSync(manifestDirectory, { force: true, recursive: true });
  }

  const liveCanarySource = readFileSync(path.join(process.cwd(), "scripts", "live-round-canary.ts"), "utf8");
  const identityStart = liveCanarySource.indexOf("const runtimeIdentity = await assertV11RuntimeIdentity");
  const admissionStart = liveCanarySource.indexOf("writeCanaryAdmission({", identityStart);
  const walletLoad = liveCanarySource.indexOf("wallets = loadWallets(executionWalletConfig);", admissionStart);
  assert.ok(identityStart >= 0 && admissionStart > identityStart, "live canary must record V11 runtime identity");
  assert.ok(walletLoad > admissionStart, "live canary must record admission before loading wallet material");
}

if (process.argv[1]?.endsWith("test-v11-runtime-identity.ts")) {
  runV11RuntimeIdentityTests()
    .then(() => console.log("V11 runtime identity behavior tests passed"))
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}

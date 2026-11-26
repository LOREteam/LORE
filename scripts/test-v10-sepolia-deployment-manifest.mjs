import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseV10SepoliaDeploymentManifest,
  resolveSepoliaManifestTarget,
  verifyActiveSepoliaDeploymentManifest,
  verifyV10SepoliaDeploymentManifest,
  verifyV11SepoliaDeploymentManifest,
} from "./verify-v10-sepolia-deployment-manifest.mjs";

export function runV10SepoliaDeploymentManifestTests({ verifyGitArtifact = true } = {}) {
  const root = process.cwd();
  const raw = readFileSync(path.join(root, "config", "lineaV10SepoliaDeploymentManifest.json"), "utf8");
  const manifest = parseV10SepoliaDeploymentManifest(raw);
  assert.equal(manifest.contractAddress, "0x985c71613bb73fac5653c253a8ba37cd0ec8ab9a");
  assert.equal(manifest.deployBlock, "31678224");
  assert.equal(manifest.epochBoundBetSelector, "0xd2815478");
  assert.equal(manifest.epochBoundBetsRequired, true);
  assert.throws(() => parseV10SepoliaDeploymentManifest(JSON.stringify({ ...manifest, chainId: 1 })), /target is invalid/);
  assert.throws(() => parseV10SepoliaDeploymentManifest(JSON.stringify({ ...manifest, contractAddress: manifest.historicalContractAddresses[0] })), /historical target is invalid/);
  assert.throws(() => parseV10SepoliaDeploymentManifest(JSON.stringify({ ...manifest, epochBoundBetsRequired: false })), /epoch-bound mode is invalid/);
  assert.throws(() => parseV10SepoliaDeploymentManifest(JSON.stringify({ ...manifest, sourceSha256: "0".repeat(63) })), /sourceSha256 is invalid/);
  assert.throws(() => parseV10SepoliaDeploymentManifest(JSON.stringify({ ...manifest, fallbackAddress: manifest.contractAddress })), /unexpected schema/);
  const result = verifyV10SepoliaDeploymentManifest({ projectRoot: root, verifyGitArtifact });
  assert.equal(result.status, "pass");
  assert.equal(verifyV10SepoliaDeploymentManifest({ projectRoot: root, verifyGitArtifact: false }).verifierGitSha, null);
  assert.equal(result.historicalTargetsExcluded, true);
  assert.equal(result.transactionSent, false);

  const v11Raw = readFileSync(path.join(root, "config", "lineaV11SepoliaDeploymentManifest.json"), "utf8");
  const v11Manifest = parseV10SepoliaDeploymentManifest(v11Raw);
  assert.equal(v11Manifest.contractAddress, "0xf38f9bfafbf03eb6ae9ba35e905d6d947de98fba");
  assert.equal(v11Manifest.deployBlock, "33814197");
  assert.equal(resolveSepoliaManifestTarget({ projectRoot: root }), "v11");
  assert.equal(resolveSepoliaManifestTarget({ projectRoot: root, contractAddress: manifest.contractAddress }), "v10");
  const v11Result = verifyV11SepoliaDeploymentManifest({
    projectRoot: root,
    verifyGitArtifact,
    requireActivePublicConfig: true,
  });
  assert.equal(v11Result.status, "pass");
  assert.equal(v11Result.target, "v11");
  assert.equal(v11Result.contractAddress, "0xf38f9bfafbf03eb6ae9ba35e905d6d947de98fba");
  assert.equal(
    verifyActiveSepoliaDeploymentManifest({ projectRoot: root, verifyGitArtifact: false }).contractAddress,
    "0xf38f9bfafbf03eb6ae9ba35e905d6d947de98fba",
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runV10SepoliaDeploymentManifestTests();
  console.log("V10 Sepolia deployment manifest behavior tests passed");
}

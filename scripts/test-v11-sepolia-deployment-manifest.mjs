import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseV11SepoliaDeploymentManifest,
  resolveSepoliaManifestTarget,
  verifyActiveSepoliaDeploymentManifest,
  verifyV11SepoliaDeploymentManifest,
} from "./verify-v11-sepolia-deployment-manifest.mjs";

export function runV11SepoliaDeploymentManifestTests({ verifyGitArtifact = false } = {}) {
  const root = process.cwd();
  const v11Raw = readFileSync(path.join(root, "config", "lineaV11SepoliaDeploymentManifest.json"), "utf8");
  const v11Manifest = parseV11SepoliaDeploymentManifest(v11Raw);
  assert.equal(v11Manifest.contractAddress, "0xb5a2ef4521b47654f2c7939465af0514a7a8916f");
  assert.equal(v11Manifest.deployBlock, "34073689");
  assert.equal(v11Manifest.epochBoundBetSelector, "0xd2815478");
  assert.equal(v11Manifest.epochBoundBetsRequired, true);
  assert.throws(() => parseV11SepoliaDeploymentManifest(JSON.stringify({ ...v11Manifest, chainId: 1 })), /target is invalid/);
  assert.throws(
    () => parseV11SepoliaDeploymentManifest(JSON.stringify({ ...v11Manifest, contractAddress: v11Manifest.historicalContractAddresses[0] })),
    /historical targets are invalid/,
  );
  assert.throws(() => parseV11SepoliaDeploymentManifest(JSON.stringify({ ...v11Manifest, epochBoundBetsRequired: false })), /epoch-bound mode is invalid/);
  assert.throws(() => parseV11SepoliaDeploymentManifest(JSON.stringify({ ...v11Manifest, sourceSha256: "0".repeat(63) })), /sourceSha256 is invalid/);
  assert.throws(() => parseV11SepoliaDeploymentManifest(JSON.stringify({ ...v11Manifest, fallbackAddress: v11Manifest.contractAddress })), /unexpected schema/);
  assert.equal(resolveSepoliaManifestTarget(), "v11");

  const v11Result = verifyV11SepoliaDeploymentManifest({
    projectRoot: root,
    verifyGitArtifact,
    requireActivePublicConfig: true,
  });
  assert.equal(v11Result.status, "pass");
  assert.equal(v11Result.target, "v11");
  assert.equal(v11Result.contractAddress, "0xb5a2ef4521b47654f2c7939465af0514a7a8916f");
  assert.equal(v11Result.historicalTargetsExcluded, true);
  assert.equal(v11Result.transactionSent, false);
  assert.equal(typeof v11Result.workspaceMatchesDeployed, "boolean");
  if (!v11Result.workspaceMatchesDeployed) {
    assert.throws(
      () =>
        verifyV11SepoliaDeploymentManifest({
          projectRoot: root,
          verifyGitArtifact: false,
          requireWorkspaceCompilationMatch: true,
        }),
      /does not match deployment manifest/,
    );
  }
  assert.equal(
    verifyActiveSepoliaDeploymentManifest({ projectRoot: root, verifyGitArtifact: false }).contractAddress,
    "0xb5a2ef4521b47654f2c7939465af0514a7a8916f",
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runV11SepoliaDeploymentManifestTests({ verifyGitArtifact: true });
  console.log("V11 Sepolia deployment manifest behavior tests passed");
}

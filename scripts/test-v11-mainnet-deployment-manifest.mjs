import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseV11MainnetDeploymentManifest,
  verifyV11MainnetDeploymentManifest,
} from "./verify-v11-mainnet-deployment-manifest.mjs";

export function runV11MainnetDeploymentManifestTests({ verifyGitArtifact = false } = {}) {
  const root = process.cwd();
  const raw = readFileSync(path.join(root, "config", "lineaV11MainnetDeploymentManifest.json"), "utf8");
  const manifest = parseV11MainnetDeploymentManifest(raw);
  assert.equal(manifest.network, "mainnet");
  assert.equal(manifest.chainId, 59144);
  assert.equal(manifest.deploymentStatus, "pending-deployment");
  assert.equal(manifest.contractAddress, null);
  assert.equal(manifest.lineaTokenAddress, "0x1789e0043623282d5dcc7f213d703c6d8bafbb04");
  assert.equal(manifest.epochBoundBetSelector, "0xd2815478");
  assert.equal(manifest.epochBoundBetsRequired, true);
  assert.equal(manifest.epochDurationSeconds, 60);
  assert.equal(manifest.epochBlocks, 30);

  const sampleDeployed = parseV11MainnetDeploymentManifest(JSON.stringify({
    ...manifest,
    deploymentStatus: "deployed",
    contractAddress: "0x1111111111111111111111111111111111111111",
    deployBlock: "42000000",
    deploymentTransactionHash: `0x${"ab".repeat(32)}`,
    initialOwner: "0x2222222222222222222222222222222222222222",
    treasuryRecipient: "0x3333333333333333333333333333333333333333",
  }));
  assert.equal(sampleDeployed.deploymentStatus, "deployed");

  assert.throws(
    () => parseV11MainnetDeploymentManifest(JSON.stringify({ ...manifest, chainId: 59141 })),
    /target is invalid/,
  );
  assert.throws(
    () => parseV11MainnetDeploymentManifest(JSON.stringify({ ...manifest, lineaTokenAddress: "0xad986c50d411055484d38bf779ba2450a42afd60" })),
    /lineaTokenAddress is invalid/,
  );
  assert.throws(
    () => parseV11MainnetDeploymentManifest(JSON.stringify({ ...manifest, epochBoundBetsRequired: false })),
    /epoch-bound mode is invalid/,
  );
  assert.throws(
    () => parseV11MainnetDeploymentManifest(JSON.stringify({ ...manifest, epochBlocks: 4 })),
    /epochBlocks is invalid/,
  );
  assert.throws(
    () => parseV11MainnetDeploymentManifest(JSON.stringify({ ...manifest, epochDurationSeconds: 29 })),
    /epochDurationSeconds is invalid/,
  );
  assert.throws(
    () => parseV11MainnetDeploymentManifest(JSON.stringify({
      ...sampleDeployed,
      contractAddress: manifest.sepoliaExcludedAddresses[0],
    })),
    /must not match a Sepolia address/,
  );
  assert.throws(
    () => parseV11MainnetDeploymentManifest(JSON.stringify({
      ...manifest,
      contractAddress: "0x1111111111111111111111111111111111111111",
    })),
    /must keep contractAddress null until deployed/,
  );

  const preDeployResult = verifyV11MainnetDeploymentManifest({
    projectRoot: root,
    verifyGitArtifact,
    requireDeployed: false,
  });
  assert.equal(preDeployResult.status, "pass");
  assert.equal(preDeployResult.readyForMainnetDeploy, true);
  assert.equal(preDeployResult.sepoliaTargetsExcluded, true);
  assert.equal(preDeployResult.transactionSent, false);

  assert.throws(
    () => verifyV11MainnetDeploymentManifest({ projectRoot: root, verifyGitArtifact: false, requireDeployed: true }),
    /still pending-deployment/,
  );

  // Dry-run invocation check: refuses inherited keys or non-mainnet config cleanly, passes dry-run with Safe args.
  const tsxCli = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
  const dryRun = spawnSync(
    process.execPath,
    [
      tsxCli,
      "scripts/deploy-v11-mainnet.ts",
      "--owner=0x2222222222222222222222222222222222222222",
      "--treasury=0x3333333333333333333333333333333333333333",
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        LINEA_NETWORK: "mainnet",
        NEXT_PUBLIC_LINEA_NETWORK: "mainnet",
        NEXT_PUBLIC_LINEA_TOKEN_ADDRESS: "",
        MAINNET_DEPLOYER_PRIVATE_KEY: "",
        KEEPER_PRIVATE_KEY: "",
        TEST_WALLET_PRIVATE_KEY: "",
        LORE_LIVE_TEST_MANUAL_PRIVATE_KEY: "",
      },
      timeout: 30_000,
      windowsHide: true,
    },
  );
  assert.equal(dryRun.status, 0, dryRun.stderr || dryRun.stdout);
  const parsedDryRun = JSON.parse(dryRun.stdout);
  assert.equal(parsedDryRun.mode, "dry-run");
  assert.equal(parsedDryRun.transactionSent, false);
  assert.equal(parsedDryRun.chainId, 59144);
  assert.equal(parsedDryRun.constructorArgs.lineaToken, "0x1789e0043623282D5DCc7F213d703C6D8BAfBB04");
  assert.equal(parsedDryRun.constructorArgs.epochBlocks, "30");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runV11MainnetDeploymentManifestTests();
  console.log("V11 Mainnet deployment manifest behavior tests passed");
}

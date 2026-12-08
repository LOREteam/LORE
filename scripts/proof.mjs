import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");

export const PROOF_COMMANDS = Object.freeze({
  "autonomous": ["scripts/report-autonomous-status.mjs"],
  "autonomous-daily": ["scripts/report-autonomous-daily-status.mjs"],
  "canary": ["scripts/analyze-live-canary-proof.mjs"],
  "canary-draft": ["scripts/create-canary-proof-draft.mjs"],
  "chain": ["scripts/collect-chain-proof.mjs"],
  "ci-security": ["scripts/check-ci-security.mjs"],
  "collector-redaction": ["scripts/check-proof-collector-redaction.mjs"],
  "compiler-advisories": ["scripts/check-solidity-compiler-advisories.mjs"],
  "contract-compile": ["scripts/check-contract-compilation-provenance.mjs", "--target=v11"],
  "deps": ["scripts/check-production-dependency-audit.mjs"],
  "deps-all": ["scripts/check-production-dependency-audit.mjs", "--include-dev", "--allow-known-dev-toolchain-high"],
  "drafts": ["scripts/check-proof-drafts.mjs"],
  "drafts-create": ["scripts/create-all-proof-drafts.mjs"],
  "files": ["scripts/check-proof-files.mjs"],
  "gates": ["scripts/check-launch-gates.mjs"],
  "host": ["scripts/check-host-proof.mjs"],
  "host-collect": ["scripts/collect-host-evidence.mjs"],
  "host-guard": ["scripts/check-host-proof-load-target.mjs"],
  "indexer": ["scripts/check-indexer-dry-run.mjs"],
  "indexer-collect": ["scripts/collect-indexer-evidence.mjs"],
  "launch": ["scripts/run-launch-proof.mjs"],
  "launch-docs": ["scripts/check-launch-doc-command-syntax.mjs"],
  "launch-map": ["scripts/check-launch-command-map.mjs"],
  "local": ["scripts/run-local-proof-preflight.mjs"],
  "mainnet": ["scripts/collect-mainnet-proof.mjs"],
  "mainnet-manifest": ["scripts/verify-v11-mainnet-deployment-manifest.mjs"],
  "monitoring": ["scripts/check-monitoring-proof.mjs"],
  "monitoring-draft": ["scripts/create-monitoring-proof-draft.mjs"],
  "monitoring-plan": ["scripts/create-monitoring-test-plan.mjs"],
  "prelaunch": ["scripts/report-prelaunch-status.mjs"],
  "process-model": ["scripts/check-process-model.mjs"],
  "qa": ["scripts/check-qa-proof.mjs"],
  "qa-draft": ["scripts/create-qa-proof-draft.mjs"],
  "qa-plan": ["scripts/create-qa-canary-test-plan.mjs"],
  "readiness": ["scripts/check-readiness-checklist.mjs"],
  "remaining": ["scripts/report-launch-remaining.mjs"],
  "restore": ["scripts/verify-db-restore.mjs"],
  "restore-collect": ["scripts/collect-restore-evidence.mjs"],
  "security-followup": ["scripts/check-security-followup.mjs"],
  "sepolia-manifest": ["scripts/verify-v11-sepolia-deployment-manifest.mjs"],
  "signoff": ["scripts/check-signoff-proof.mjs"],
  "signoff-collect": ["scripts/collect-signoff-evidence.mjs"],
  "templates": ["scripts/check-proof-templates.mjs"],
  "wallet-deps": ["scripts/check-wallet-dependencies.mjs"],
});

function printUsage() {
  console.log("Usage: npm run proof -- <command> [flags...]");
  console.log("       npm run proof -- --list\n");
  console.log("Available commands:");
  for (const name of Object.keys(PROOF_COMMANDS)) {
    console.log(`  ${name}`);
  }
}

const isMain = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [subcommand, ...rest] = process.argv.slice(2);
  if (!subcommand || subcommand === "--help" || subcommand === "-h" || subcommand === "--list") {
    printUsage();
    process.exit(0);
  }
  const target = PROOF_COMMANDS[subcommand];
  if (!target) {
    console.error(`Unknown proof command: ${subcommand}`);
    printUsage();
    process.exit(1);
  }
  const result = spawnSync(process.execPath, [...target, ...rest], {
    cwd: REPO_ROOT,
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

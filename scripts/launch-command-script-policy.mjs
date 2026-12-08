export const EXACT_LAUNCH_PACKAGE_SCRIPTS = Object.freeze({
  "audit:chain-indexer:summary": "node scripts/audit-chain-indexer-window.mjs --summary-only",
  "baseline:browser:summary": "node scripts/measure-browser-baseline.mjs --summary-only",
  "baseline:bundle:summary": "node scripts/measure-build-output.mjs --summary-only",
  "build:summary": "node scripts/run-build-summary.mjs",
  "check:summary": "node scripts/check-local.mjs --summary-only",
  "cleanup:workspace": "node scripts/cleanup-workspace.mjs",
  "cleanup:workspace:dry-run": "node scripts/cleanup-workspace.mjs --dry-run",
  "cleanup:workspace:dry-run:summary": "node scripts/cleanup-workspace.mjs --dry-run --summary-only",
  "cleanup:workspace:summary": "node scripts/cleanup-workspace.mjs --summary-only",
  "health:prod:summary": "node scripts/check-production-health.mjs --summary-only",
  "lint:summary": "node scripts/run-eslint-summary.mjs",
  "monitor:runtime:summary": "node scripts/monitor-runtime-health.mjs --summary-only",
  "prelaunch:status:summary": "node scripts/report-prelaunch-status.mjs",
  "proof:autonomous:daily:summary": "node scripts/report-autonomous-daily-status.mjs",
  "proof:autonomous:summary": "node scripts/report-autonomous-status.mjs",
  "proof:chain:strict:summary": "node scripts/collect-chain-proof.mjs --strict --summary-only",
  "proof:chain:summary": "node scripts/collect-chain-proof.mjs --summary-only",
  "proof:ci-security:summary": "node scripts/check-ci-security.mjs --summary-only",
  "proof:collector-redaction:summary": "node scripts/check-proof-collector-redaction.mjs --summary-only",
  "proof:contract-compiler-advisories:v11:summary": "node scripts/check-solidity-compiler-advisories.mjs --summary-only",
  "proof:contract-deployed:v11:mainnet-manifest:summary": "node scripts/verify-v11-mainnet-deployment-manifest.mjs --summary-only",
  "proof:contract-deployed:v11:sepolia-manifest:summary": "node scripts/verify-v11-sepolia-deployment-manifest.mjs --summary-only",
  "proof:deps:all": "node scripts/check-production-dependency-audit.mjs --include-dev --allow-known-dev-toolchain-high",
  "proof:deps:all:summary": "node scripts/check-production-dependency-audit.mjs --include-dev --allow-known-dev-toolchain-high --summary-only",
  "proof:deps:summary": "node scripts/check-production-dependency-audit.mjs --summary-only",
  "proof:drafts:create:summary": "node scripts/create-all-proof-drafts.mjs --summary-only",
  "proof:drafts:summary": "node scripts/check-proof-drafts.mjs --summary-only",
  "proof:files:summary": "node scripts/check-proof-files.mjs --summary-only",
  "proof:gates:structure": "node scripts/check-launch-gates.mjs --structure-only",
  "proof:host-guard:summary": "node scripts/check-host-proof-load-target.mjs --summary-only",
  "proof:host:strict:summary": "node scripts/check-host-proof.mjs --strict --summary-only",
  "proof:host:summary": "node scripts/check-host-proof.mjs --summary-only",
  "proof:indexer:strict:summary": "node scripts/check-indexer-dry-run.mjs --strict --summary-only",
  "proof:indexer:summary": "node scripts/check-indexer-dry-run.mjs --summary-only",
  "proof:launch-docs:summary": "node scripts/check-launch-doc-command-syntax.mjs --summary-only",
  "proof:launch-map:summary": "node scripts/check-launch-command-map.mjs --summary-only",
  "proof:launch:strict:summary": "node scripts/run-launch-proof.mjs --strict --summary-only",
  "proof:launch:summary": "node scripts/run-launch-proof.mjs --summary-only",
  "proof:local:summary": "node scripts/run-local-proof-preflight.mjs --summary-only",
  "proof:mainnet:strict:compact": "node scripts/collect-mainnet-proof.mjs --strict --compact",
  "proof:mainnet:strict:summary": "node scripts/collect-mainnet-proof.mjs --strict --summary-only",
  "proof:mainnet:summary": "node scripts/collect-mainnet-proof.mjs --summary-only",
  "proof:monitoring:strict:summary": "node scripts/check-monitoring-proof.mjs --strict --summary-only",
  "proof:monitoring:summary": "node scripts/check-monitoring-proof.mjs --summary-only",
  "proof:prelaunch:summary": "node scripts/report-prelaunch-status.mjs",
  "proof:process-model:summary": "node scripts/check-process-model.mjs --summary-only",
  "proof:qa:strict:summary": "node scripts/check-qa-proof.mjs --strict --summary-only",
  "proof:qa:summary": "node scripts/check-qa-proof.mjs --summary-only",
  "proof:readiness:summary": "node scripts/check-readiness-checklist.mjs --summary-only",
  "proof:remaining:summary": "node scripts/report-launch-remaining.mjs --summary-only",
  "proof:restore:strict:summary": "node scripts/verify-db-restore.mjs --strict --summary-only",
  "proof:security-followup": "node scripts/check-security-followup.mjs",
  "proof:security-followup:summary": "node scripts/check-security-followup.mjs --summary-only",
  "proof:signoff:strict:summary": "node scripts/check-signoff-proof.mjs --strict --summary-only",
  "proof:signoff:summary": "node scripts/check-signoff-proof.mjs --summary-only",
  "proof:templates:summary": "node scripts/check-proof-templates.mjs --summary-only",
  "proof:wallet-deps:summary": "node scripts/check-wallet-dependencies.mjs",
  "soak:testnet:clear-pending:summary": "tsx scripts/clear-live-test-pending-nonce.ts --summary-only",
  "soak:testnet:status:compact": "node scripts/run-testnet-soak-supervisor.mjs --status --compact",
  "test:contract:summary": "node scripts/run-contract-v11-summary.mjs",
  "test:contract:v11:summary": "node scripts/run-contract-v11-summary.mjs",
  "test:db-operations:summary": "node scripts/run-db-operations-summary.mjs",
  "test:fetch-timeout:summary": "node scripts/run-fetch-timeout-summary.mjs",
  "test:indexer-storage:summary": "node scripts/run-indexer-storage-summary.mjs",
  "test:logic:summary": "node scripts/run-business-logic-summary.mjs",
  "test:monitoring:summary": "node scripts/run-monitoring-drill-summary.mjs",
  "test:stored-number-parsing:summary": "node scripts/run-stored-number-parsing-summary.mjs",
  "typecheck:summary": "node scripts/run-typecheck-summary.mjs",
});

export function launchPackageScriptCommandIssues(scripts) {
  const source = scripts && typeof scripts === "object" && !Array.isArray(scripts) ? scripts : {};
  const issues = [];
  for (const [name, expected] of Object.entries(EXACT_LAUNCH_PACKAGE_SCRIPTS)) {
    const actual = source[name];
    if (typeof actual !== "string") {
      issues.push({ name, reason: "missing" });
    } else if (actual !== expected) {
      issues.push({ name, reason: "mismatch" });
    }
  }
  return issues;
}

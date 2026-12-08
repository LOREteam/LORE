import { spawnSync } from "node:child_process";
import { redactProofText } from "./redact-proof-output.mjs";
import { parseSummaryTimeoutEnv } from "./summary-timeout.mjs";
import {
  countAssertionFailures,
  extractJsonObject,
  isDirectRun,
  nonNegativeInteger,
  resolveSimpleNpmRun,
} from "./lib/summary-runner.mjs";

export function summarizeDbOperationsResult(result) {
  const output = redactProofText(`${result?.stdout ?? ""}\n${result?.stderr ?? ""}`);
  const parsed = extractJsonObject(output);
  const timedOut = result?.error?.code === "ETIMEDOUT";
  const outputTooLarge = result?.error?.code === "ENOBUFS";
  const assertionFailures = countAssertionFailures(output);
  const pass = result?.status === 0 && parsed?.status === "pass" && assertionFailures === 0 && !timedOut && !outputTooLarge;

  return {
    status: pass ? "pass" : "fail",
    sqliteOperations: true,
    backupIntegrity: parsed?.backup?.integrity === "ok",
    backupRows: nonNegativeInteger(parsed?.backup?.rows),
    retentionExpiredRemoved: nonNegativeInteger(parsed?.retention?.expiredRemoved),
    retentionRecentPreserved: parsed?.retention?.recentPreserved === true,
    scopeReadOnly: parsed?.scopeAudit?.readOnly === true,
    foreignRows: nonNegativeInteger(parsed?.scopeAudit?.foreignRows),
    repoLocalProductionBackupRejected: parsed?.faults?.repoLocalProductionBackupRejected === true,
    futureSourceBackupSummaryRejected: parsed?.faults?.futureSourceBackupSummaryRejected === true,
    missingSourceBackupSummaryRejected: parsed?.faults?.missingSourceBackupSummaryRejected === true,
    malformedRetentionBackupSummaryRejected: parsed?.faults?.malformedRetentionBackupSummaryRejected === true,
    unsafeRetentionBackupSummaryRejected: parsed?.faults?.unsafeRetentionBackupSummaryRejected === true,
    corruptSourceBackupCleanup: parsed?.faults?.corruptSourceBackupCleanup === true,
    restoreUsesSuppliedBackupArtifact: parsed?.faults?.restoreUsesSuppliedBackupArtifact === true,
    corruptBackupRestoreRejected: parsed?.faults?.corruptBackupRestoreRejected === true,
    diskFullRejected: parsed?.faults?.diskFullRejected === true,
    corruptStartupRejected: parsed?.faults?.corruptStartupRejected === true,
    assertionFailures,
    timedOut,
    ...(outputTooLarge ? { issue: "db-operations-output-too-large" } : {}),
    ...(!outputTooLarge && result?.error && result.error.code !== "ETIMEDOUT" ? { issue: "db-operations-spawn-failed" } : {}),
  };
}

export function runDbOperationsSummary({
  spawn = spawnSync,
  cwd = process.cwd(),
  env = process.env,
  execPath = process.execPath,
  platform = process.platform,
  writeLine = (line) => console.log(line),
} = {}) {
  const invocation = resolveSimpleNpmRun("test:db-operations", { env, execPath, platform });
  const result = spawn(invocation.command, invocation.args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 1024 * 1024,
    timeout: parseSummaryTimeoutEnv("DB_OPERATIONS_SUMMARY_TIMEOUT_MS", 120_000),
    env: invocation.env,
  });
  const summary = summarizeDbOperationsResult(result);
  writeLine(JSON.stringify(summary));
  return { summary, exitCode: summary.status === "pass" ? 0 : 1 };
}

if (isDirectRun(import.meta.url)) {
  try {
    const { exitCode } = runDbOperationsSummary();
    process.exitCode = exitCode;
  } catch (error) {
    console.log(JSON.stringify({
      status: "fail",
      issue: "db-operations-summary-config-invalid",
      error: redactProofText(error instanceof Error ? error.message : String(error)).slice(0, 300),
    }));
    process.exitCode = 1;
  }
}

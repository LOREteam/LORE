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

export function summarizeMonitoringDrillResult(result) {
  const output = redactProofText(`${result?.stdout ?? ""}\n${result?.stderr ?? ""}`);
  const parsed = extractJsonObject(output);
  const timedOut = result?.error?.code === "ETIMEDOUT";
  const outputTooLarge = result?.error?.code === "ENOBUFS";
  const assertionFailures = countAssertionFailures(output);
  const pass = result?.status === 0 && parsed?.status === "pass" && assertionFailures === 0 && !timedOut && !outputTooLarge;
  return {
    status: pass ? "pass" : "fail",
    runtimeMonitoring: true,
    alerts: nonNegativeInteger(parsed?.alerts),
    duplicateAlertsAfterRestart: nonNegativeInteger(parsed?.duplicateAlertsAfterRestart),
    recoveries: nonNegativeInteger(parsed?.recoveries),
    deliveries: nonNegativeInteger(parsed?.deliveries),
    repoLocalBackupDirRejected: parsed?.repoLocalBackupDirRejected === true,
    localPathBaseUrlRejected: parsed?.localPathBaseUrlRejected === true,
    malformedDiagnosticsSecretRejected: parsed?.malformedDiagnosticsSecretRejected === true,
    malformedNumericEnvRejected: parsed?.malformedNumericEnvRejected === true,
    stateCleared: parsed?.stateCleared === true,
    assertionFailures,
    timedOut,
    ...(outputTooLarge ? { issue: "monitoring-drill-output-too-large" } : {}),
    ...(!outputTooLarge && result?.error && result.error.code !== "ETIMEDOUT" ? { issue: "monitoring-drill-spawn-failed" } : {}),
  };
}

export function runMonitoringDrillSummary({
  spawn = spawnSync, cwd = process.cwd(), env = process.env, execPath = process.execPath,
  platform = process.platform, writeLine = (line) => console.log(line),
} = {}) {
  const invocation = resolveSimpleNpmRun("test:monitoring", { env, execPath, platform });
  const result = spawn(invocation.command, invocation.args, {
    cwd, encoding: "utf8", maxBuffer: 1024 * 1024,
    timeout: parseSummaryTimeoutEnv("MONITORING_DRILL_SUMMARY_TIMEOUT_MS", 120_000),
    env: invocation.env,
  });
  const summary = summarizeMonitoringDrillResult(result);
  writeLine(JSON.stringify(summary));
  return { summary, exitCode: summary.status === "pass" ? 0 : 1 };
}

if (isDirectRun(import.meta.url)) {
  try {
    const { exitCode } = runMonitoringDrillSummary();
    process.exitCode = exitCode;
  } catch (error) {
    console.log(JSON.stringify({
      status: "fail", issue: "monitoring-drill-summary-config-invalid",
      error: redactProofText(error instanceof Error ? error.message : String(error)).slice(0, 300),
    }));
    process.exitCode = 1;
  }
}

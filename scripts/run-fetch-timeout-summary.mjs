import { spawnSync } from "node:child_process";
import { redactProofText } from "./redact-proof-output.mjs";
import { parseSummaryTimeoutEnv } from "./summary-timeout.mjs";
import {
  countAssertionFailures,
  isDirectRun,
  resolveSimpleNpmRun,
} from "./lib/summary-runner.mjs";

export function summarizeFetchTimeoutResult(result) {
  const output = redactProofText(`${result?.stdout ?? ""}\n${result?.stderr ?? ""}`);
  const timedOut = result?.error?.code === "ETIMEDOUT";
  const outputTooLarge = result?.error?.code === "ENOBUFS";
  const assertionFailures = countAssertionFailures(output);
  const passed = output.includes("fetchWithTimeout tests passed");
  const pass = result?.status === 0 && passed && assertionFailures === 0 && !timedOut && !outputTooLarge;
  return {
    status: pass ? "pass" : "fail", fetchTimeout: true, passed, assertionFailures, timedOut,
    ...(outputTooLarge ? { issue: "fetch-timeout-output-too-large" } : {}),
    ...(!outputTooLarge && result?.error && result.error.code !== "ETIMEDOUT" ? { issue: "fetch-timeout-spawn-failed" } : {}),
  };
}

export function runFetchTimeoutSummary({
  spawn = spawnSync, cwd = process.cwd(), env = process.env, execPath = process.execPath,
  platform = process.platform, writeLine = (line) => console.log(line),
} = {}) {
  const invocation = resolveSimpleNpmRun("test:fetch-timeout", { env, execPath, platform });
  const result = spawn(invocation.command, invocation.args, {
    cwd, encoding: "utf8", maxBuffer: 512 * 1024,
    timeout: parseSummaryTimeoutEnv("FETCH_TIMEOUT_SUMMARY_TIMEOUT_MS", 60_000),
    env: invocation.env,
  });
  const summary = summarizeFetchTimeoutResult(result);
  writeLine(JSON.stringify(summary));
  return { summary, exitCode: summary.status === "pass" ? 0 : 1 };
}

if (isDirectRun(import.meta.url)) {
  try {
    const { exitCode } = runFetchTimeoutSummary();
    process.exitCode = exitCode;
  } catch (error) {
    console.log(JSON.stringify({
      status: "fail", issue: "fetch-timeout-summary-config-invalid",
      error: redactProofText(error instanceof Error ? error.message : String(error)).slice(0, 300),
    }));
    process.exitCode = 1;
  }
}

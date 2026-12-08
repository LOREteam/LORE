import { spawnSync } from "node:child_process";
import { redactProofText } from "./redact-proof-output.mjs";
import { parseSummaryTimeoutEnv } from "./summary-timeout.mjs";
import {
  countAssertionFailures,
  extractJsonObject,
  isDirectRun,
  nonNegativeInteger,
} from "./lib/summary-runner.mjs";
import {
  resolveTrustedNpmCli,
  trustedNpmCommand,
  trustedNpmEnvironment,
} from "./trusted-npm-cli.mjs";

export function summarizeContractV11Result(result) {
  const output = redactProofText(`${result?.stdout ?? ""}\n${result?.stderr ?? ""}`);
  const parsed = extractJsonObject(output, { preferLastLine: true });
  const timedOut = result?.error?.code === "ETIMEDOUT";
  const outputTooLarge = result?.error?.code === "ENOBUFS";
  const assertionFailures = countAssertionFailures(output);
  const pass =
    result?.status === 0 &&
    parsed?.status === "passed" &&
    parsed?.contract === "LineaOreV11" &&
    parsed?.extraInvariants === true &&
    assertionFailures === 0 &&
    !timedOut &&
    !outputTooLarge;

  return {
    status: pass ? "pass" : "fail",
    contract: "LineaOreV11",
    runtimeBytes: nonNegativeInteger(parsed?.runtimeBytes),
    eip170Limit: nonNegativeInteger(parsed?.eip170Limit),
    extraInvariants: parsed?.extraInvariants === true,
    assertionFailures,
    timedOut,
    ...(outputTooLarge ? { issue: "contract-v11-summary-output-too-large" } : {}),
    ...(!outputTooLarge && result?.error && result.error.code !== "ETIMEDOUT"
      ? { issue: "contract-v11-summary-spawn-failed" }
      : {}),
  };
}

export function runContractV11Summary({
  spawn = spawnSync,
  cwd = process.cwd(),
  env = process.env,
  execPath = process.execPath,
  resolveTrustedNpmCliFn = resolveTrustedNpmCli,
  trustedNpmCommandFn = trustedNpmCommand,
  trustedNpmEnvironmentFn = trustedNpmEnvironment,
  writeLine = (line) => console.log(line),
} = {}) {
  const timeoutMs = parseSummaryTimeoutEnv("CONTRACT_V11_SUMMARY_TIMEOUT_MS", 180_000);
  const npmExecPath = env.npm_execpath;
  let command;
  let args;
  let childEnv;
  try {
    if (npmExecPath) {
      command = execPath;
      args = [npmExecPath, "--silent", "run", "test:contract:v11"];
      childEnv = {
        ...env,
        NO_UPDATE_NOTIFIER: "1",
        npm_config_update_notifier: "false",
        npm_config_fund: "false",
      };
    } else {
      const launcher = resolveTrustedNpmCliFn({ repoRoot: cwd, nodeExecutable: execPath });
      const invocation = trustedNpmCommandFn(["--silent", "run", "test:contract:v11"], launcher);
      command = invocation.command;
      args = invocation.args;
      childEnv = trustedNpmEnvironmentFn({
        ...env,
        NO_UPDATE_NOTIFIER: "1",
      }, launcher);
    }
  } catch (error) {
    const summary = summarizeContractV11Result({ error, stdout: "", stderr: "" });
    writeLine(JSON.stringify(summary));
    return { summary, exitCode: 1 };
  }

  const result = spawn(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 1024 * 1024,
    timeout: timeoutMs,
    env: childEnv,
  });
  const summary = summarizeContractV11Result(result);
  writeLine(JSON.stringify(summary));
  return { summary, exitCode: summary.status === "pass" ? 0 : 1 };
}

if (isDirectRun(import.meta.url)) {
  try {
    const { exitCode } = runContractV11Summary();
    process.exitCode = exitCode;
  } catch (error) {
    console.log(
      JSON.stringify({
        status: "fail",
        issue: "contract-v11-summary-config-invalid",
        error: redactProofText(error instanceof Error ? error.message : String(error)).slice(0, 300),
      }),
    );
    process.exitCode = 1;
  }
}

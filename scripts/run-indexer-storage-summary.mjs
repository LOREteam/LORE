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

export const INDEXER_STORAGE_REQUIRED_PROOF_FIELDS = Object.freeze([
  ["legacyRead", "legacyRead"],
  ["pagination", "candidatePagination"],
  ["tileUserCounts", "tileUserCounts"],
  ["chainScopeIsolation", "chainScopeIsolation"],
  ["scopeIsolation", "contractScopeIsolation"],
  ["depositScopeIsolation", "depositScopeIsolation"],
  ["categoryIdIsolation", "categoryIdIsolation"],
  ["epochScopeIsolation", "epochScopeIsolation"],
  ["jackpotScopeIsolation", "jackpotScopeIsolation"],
  ["resolverRewardScopeIsolation", "resolverRewardScopeIsolation"],
  ["dustSettlementScopeIsolation", "dustSettlementScopeIsolation"],
  ["normalizedEventScopeIsolation", "normalizedEventScopeIsolation"],
  ["rewardClaimScopeIsolation", "rewardClaimScopeIsolation"],
  ["protocolFeeScopeIsolation", "protocolFeeScopeIsolation"],
  ["idempotentUpsert", "idempotentEventUpsert"],
  ["staleEventReplayIgnored", "staleEventReplayIgnored"],
  ["staleEpochReplayIgnored", "staleEpochReplayIgnored"],
  ["staleFinancialReplayIgnored", "staleFinancialReplayIgnored"],
  ["idempotentBetUpsert", "idempotentBetUpsert"],
  ["idempotentDepositUpsert", "idempotentDepositUpsert"],
  ["idempotentEpochUpsert", "idempotentEpochUpsert"],
  ["idempotentJackpotUpsert", "idempotentJackpotUpsert"],
  ["idempotentResolverRewardUpsert", "idempotentResolverRewardUpsert"],
  ["idempotentDustSettlementUpsert", "idempotentDustSettlementUpsert"],
  ["idempotentRewardClaimUpsert", "idempotentRewardClaimUpsert"],
  ["idempotentProtocolFeeUpsert", "idempotentProtocolFeeUpsert"],
  ["normalizedEventIdRequiresTxLog", "normalizedEventIdRequiresTxLog"],
  ["batchClaimKindParity", "batchClaimKindParity"],
  ["dustSettlementKindParity", "dustSettlementKindParity"],
  ["partialRpcLogFallback", "partialRpcLogFallback"],
  ["malformedPayloadFallback", "malformedPayloadFallback"],
  ["boundedEventStorage", "boundedEventStorage"],
  ["limitedEventReads", "limitedEventReads"],
  ["sameBlockEventOrdering", "sameBlockEventOrdering"],
]);

export function summarizeIndexerStorageResult(result) {
  const output = redactProofText(`${result?.stdout ?? ""}\n${result?.stderr ?? ""}`);
  const parsed = extractJsonObject(output);
  const timedOut = result?.error?.code === "ETIMEDOUT";
  const outputTooLarge = result?.error?.code === "ENOBUFS";
  const assertionFailures = countAssertionFailures(output);
  const financialEventCategories = Array.isArray(parsed?.financialEventCategories)
    ? parsed.financialEventCategories
        .map((category) => String(category ?? "").trim())
        .filter((category) => /^[a-z_]{1,64}$/.test(category))
        .slice(0, 8)
    : [];
  const proofFields = Object.fromEntries(
    INDEXER_STORAGE_REQUIRED_PROOF_FIELDS.map(([summaryField, payloadField]) => [
      summaryField,
      parsed?.[payloadField] === true,
    ]),
  );
  const missingProofs = INDEXER_STORAGE_REQUIRED_PROOF_FIELDS
    .filter(([summaryField]) => proofFields[summaryField] !== true)
    .map(([summaryField]) => summaryField);
  const pass = result?.status === 0 && parsed?.status === "pass" && assertionFailures === 0 &&
    !timedOut && !outputTooLarge && missingProofs.length === 0;

  return {
    status: pass ? "pass" : "fail",
    categories: nonNegativeInteger(parsed?.categories),
    financialEventCategories,
    ...proofFields,
    missingProofs,
    assertionFailures,
    timedOut,
    ...(outputTooLarge ? { issue: "indexer-storage-output-too-large" } : {}),
    ...(!outputTooLarge && result?.error && result.error.code !== "ETIMEDOUT" ? { issue: "indexer-storage-spawn-failed" } : {}),
  };
}

export function runIndexerStorageSummary({
  spawn = spawnSync,
  cwd = process.cwd(),
  env = process.env,
  execPath = process.execPath,
  resolveTrustedNpmCliFn = resolveTrustedNpmCli,
  trustedNpmCommandFn = trustedNpmCommand,
  trustedNpmEnvironmentFn = trustedNpmEnvironment,
  writeLine = (line) => console.log(line),
} = {}) {
  const timeoutMs = parseSummaryTimeoutEnv("INDEXER_STORAGE_SUMMARY_TIMEOUT_MS", 120_000);
  const npmExecPath = env.npm_execpath;
  let command;
  let args;
  let childEnv;
  try {
    if (npmExecPath) {
      command = execPath;
      args = [npmExecPath, "--silent", "run", "test:indexer-storage"];
      childEnv = {
        ...env,
        NO_UPDATE_NOTIFIER: "1",
        npm_config_update_notifier: "false",
        npm_config_fund: "false",
      };
    } else {
      const launcher = resolveTrustedNpmCliFn({ repoRoot: cwd, nodeExecutable: execPath });
      const invocation = trustedNpmCommandFn(["--silent", "run", "test:indexer-storage"], launcher);
      command = invocation.command;
      args = invocation.args;
      childEnv = trustedNpmEnvironmentFn({
        ...env,
        NO_UPDATE_NOTIFIER: "1",
      }, launcher);
    }
  } catch (error) {
    const summary = summarizeIndexerStorageResult({ error, stdout: "", stderr: "" });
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
  const summary = summarizeIndexerStorageResult(result);
  writeLine(JSON.stringify(summary));
  return { summary, exitCode: summary.status === "pass" ? 0 : 1 };
}

if (isDirectRun(import.meta.url)) {
  try {
    const { exitCode } = runIndexerStorageSummary();
    process.exitCode = exitCode;
  } catch (error) {
    console.log(JSON.stringify({
      status: "fail",
      issue: "indexer-storage-summary-config-invalid",
      error: redactProofText(error instanceof Error ? error.message : String(error)).slice(0, 300),
    }));
    process.exitCode = 1;
  }
}

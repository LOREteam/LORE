import { closeSync, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, resolve } from "node:path";
import { resolveCanaryProofProfile } from "./canary-proof-profile.mjs";
import { hasPublicProofHttpsUrl as hasPublicHttpsUrl } from "./collect-proof-common.mjs";
import { requireV10RedactedRpcLabel } from "./v10-preview-consent-envelope.mjs";
import { verifyActiveSepoliaDeploymentManifest } from "./verify-v11-sepolia-deployment-manifest.mjs";

const JSONL_READ_CHUNK_BYTES = 64 * 1024;
const MAX_CANARY_ARTIFACT_TEXT_BYTES = 256 * 1024;
const MAX_CANARY_PROOF_MANIFEST_BYTES = 512 * 1024;
const optionArgs = new Map(
  process.argv
    .slice(2)
    .filter((arg) => arg.startsWith("--") && arg.includes("="))
    .map((arg) => {
      const [key, ...rest] = arg.slice(2).split("=");
      return [key, rest.join("=")];
    }),
);
const profile = resolveCanaryProofProfile(optionArgs.get("profile") || process.env.CANARY_PROOF_PROFILE || "launch");
const positionalArgs = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const logPath = positionalArgs[0] || process.env.LIVE_CANARY_LOG_PATH || "";
const previewDryRun = process.argv.includes("--preview-dry-run");
const strict = previewDryRun || process.argv.includes("--strict") || process.env.PROOF_STRICT === "1";
const summaryOnly = process.argv.includes("--summary-only");
const canaryLaunchGates = ["G10", "G11"];
const canaryLaunchGateGroups = "canary=2";
const requireEpochBound = process.argv.includes("--require-epoch-bound") || process.env.CANARY_REQUIRE_EPOCH_BOUND === "1";
const requireV10GasMatrix =
  process.argv.includes("--require-gas-matrix") ||
  process.argv.includes("--require-v10-gas-matrix") ||
  process.env.CANARY_REQUIRE_GAS_MATRIX === "1" ||
  process.env.CANARY_REQUIRE_V10_GAS_MATRIX === "1";
const requireCanaryAdmission = process.argv.includes("--require-canary-admission") || process.env.CANARY_REQUIRE_ADMISSION === "1";
const requireV10DeploymentManifest =
  process.argv.includes("--require-deployment-manifest") ||
  process.argv.includes("--require-v10-deployment-manifest") ||
  process.env.CANARY_REQUIRE_DEPLOYMENT_MANIFEST === "1" ||
  process.env.CANARY_REQUIRE_V10_DEPLOYMENT_MANIFEST === "1";
const expectedAdmissionRunId = optionArgs.get("expected-run-id")?.trim() || "";
const CANONICAL_POSITIVE_INTEGER_RE = /^[1-9]\d{0,15}$/;
const CANONICAL_NON_NEGATIVE_INTEGER_RE = /^(?:0|[1-9]\d{0,15})$/;
const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const minEpochs = parsePositiveInteger(process.env.LIVE_CANARY_MIN_EPOCHS, profile.minEpochs ?? 50);
const minAutoMinerEpochs = parsePositiveInteger(
  process.env.LIVE_CANARY_MIN_AUTOMINER_EPOCHS,
  profile.minAutoMinerEpochs ?? minEpochs,
);
const minElapsedMsPerEpoch = parsePositiveInteger(process.env.LIVE_CANARY_MIN_ELAPSED_MS_PER_EPOCH, 45_000);
const manifestPath = optionArgs.get("manifest")?.trim() || process.env.CANARY_PROOF_PATH || profile.manifestPath;
const expectedNetwork = process.env.NEXT_PUBLIC_LINEA_NETWORK?.trim() || process.env.LINEA_NETWORK?.trim() || profile.network;
const expectedContract = process.env.NEXT_PUBLIC_CONTRACT_ADDRESS?.trim() || process.env.KEEPER_CONTRACT_ADDRESS?.trim() || "";
const expectedChainId = process.env.NEXT_PUBLIC_LINEA_CHAIN_ID?.trim() || process.env.LINEA_CHAIN_ID?.trim() || String(profile.chainId);
const requiredCanaryRoles = normalizeRoleList(profile.requiredRoles);
const TEMPLATE_VALUE_RE = /REPLACE_|<REDACTED>|TODO|TBD/i;
const unsafeDiagnosticKeyPattern = /^(?:error|message|diagnostic|reason|cause|stack|rawError|rawMessage)$/i;
const unsafeDiagnosticTextPattern = /(?:https?:\/\/|\b0x[a-fA-F0-9]{40}\b|\b0x[a-fA-F0-9]{80,}\b)/i;

function launchGateSummary(issueCount) {
  const label = issueCount > 0 ? "blocked" : "covered";
  return `${label} gates: ${canaryLaunchGates.join(", ")}; groups: ${canaryLaunchGateGroups}`;
}
const secretKeyPattern = /(secret|private[_-]?key|mnemonic|webhook|dsn|api[_-]?key|api[_-]?token|auth[_-]?token|access[_-]?token|bearer|session|cookie|password)/i;
const rpcUrlKeyPattern = /^(rpc|rpc[_-]?url|.*rpc.*url)$/i;
const TX_RE = /^0x[a-fA-F0-9]{64}$/;
const ZERO_TX = "0x0000000000000000000000000000000000000000000000000000000000000000";
const BET_MODES = new Set(["single", "bitmap", "sameAmount", "arrays"]);
const V10_GAS_CASES = ["1", "3-contiguous", "3-sparse", "5-contiguous", "5-sparse", "25"];
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const ADMISSION_RUN_ID_RE = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/;
const CANONICAL_WEI_RE = /^(?:0|[1-9]\d{0,77})$/;
const CANARY_PARTICIPANT_ROLES = new Set(["MANUAL", "AUTOMINER_A", "AUTOMINER_B", "AUTOMINER_C"]);
const CANARY_CONTROL_FORBIDDEN_FIELDS = new Set([
  "amounts",
  "participant",
  "targetTotalAmount",
  "totalAmount",
  "totalAmountWei",
]);
const CANARY_CONTROL_TOKEN_FIELD_RE = /^(?:allowance|approval)/;
const CANARY_CONTROL_TRANSACTION_EVIDENCE_FIELD_RE = /^(?:effectiveGasPrice|gas|hash|networkFeeWei|receipt|tx|transactionHash)/;
const CANARY_RUNTIME_IDENTITY_KEYS = [
  "canonicalProvenanceVerified",
  "chainId",
  "contractAddress",
  "deployBlock",
  "executableBytes",
  "executableRuntimeBytes",
  "immutableReferences",
  "manifestDigest",
  "manifestMatched",
  "normalizedRuntimeSha256",
  "observedBlock",
  "observedBlockHash",
];
const CANARY_CONTROL_COMMON_FIELDS = new Set([
  "admissionSha256",
  "amount",
  "chainId",
  "contractAddress",
  "mode",
  "network",
  "ok",
  "role",
  "round",
  "rpcFailoverInjected",
  "rpcLabel",
  "runId",
  "timestamp",
  "walletSetSha256",
]);
const CANARY_HEALTH_METRIC_FIELDS = [
  "dbBytes",
  "diskFreeBytes",
  "heapUsedBytes",
  "rssBytes",
  "runtimeUptimeSeconds",
  "walBytes",
];
const CANARY_CONTROL_ALLOWED_FIELDS_BY_MODE = {
  admission: new Set([
    ...CANARY_CONTROL_COMMON_FIELDS,
    "admission",
    "signatureRequested",
    "signingMaterialLoaded",
    "transactionSent",
    "walletClientCreated",
  ]),
  diagnostic: new Set([
    ...CANARY_CONTROL_COMMON_FIELDS,
    ...CANARY_HEALTH_METRIC_FIELDS,
    "error",
    "errorKind",
    "healthRetryCount",
    "sampleKind",
  ]),
  "epoch-wait": new Set([
    ...CANARY_CONTROL_COMMON_FIELDS,
    "durationMs",
    "epoch",
    "secondsLeft",
  ]),
  preflight: new Set([
    ...CANARY_CONTROL_COMMON_FIELDS,
    "deploymentManifestSha256",
    "runtimeIdentity",
    "sourceArtifactGitSha",
  ]),
  resolve: new Set([
    ...CANARY_CONTROL_COMMON_FIELDS,
    "durationMs",
    "effectiveGasPrice",
    "epoch",
    "error",
    "errorKind",
    "gasEstimate",
    "gasLimit",
    "gasUsed",
    "hash",
    "networkFeeWei",
    "resolveAction",
    "resolverFallbackUsed",
    "secondsLeft",
    "txStatus",
  ]),
  "resolver-candidate": new Set([
    ...CANARY_CONTROL_COMMON_FIELDS,
    "epoch",
    "error",
    "errorKind",
    "secondsLeft",
  ]),
  summary: new Set([
    ...CANARY_CONTROL_COMMON_FIELDS,
    "failures",
    "successes",
    "targetRounds",
  ]),
};

if (!logPath) {
  if (summaryOnly || previewDryRun) {
    printMissingLogSummary("live canary log path is missing");
  } else {
    console.error("Usage: node scripts/analyze-live-canary-proof.mjs <live-canary.jsonl> [--profile=launch|testnet|v11-matrix] [--strict] [--preview-dry-run] [--summary-only] [--require-epoch-bound] [--require-gas-matrix] [--require-canary-admission] [--require-deployment-manifest] [--manifest=<path>]");
    process.exitCode = 1;
  }
} else if (!isExistingFile(resolve(process.cwd(), logPath))) {
  if (summaryOnly || previewDryRun) {
    printMissingLogSummary(existsSync(resolve(process.cwd(), logPath)) ? "live canary log must be a file" : "live canary log is missing");
  } else {
    console.error(`Live canary log is missing or not a file: ${basename(logPath)}`);
    process.exitCode = 1;
  }
} else {
  let logEvidence;
  try {
    logEvidence = readJsonl(logPath);
  } catch (error) {
    if (previewDryRun && error?.code === "PREVIEW_DRY_RUN_LOG_BOUNDARY") {
      printMissingLogSummary(error instanceof Error ? error.message : "Preview dry-run log boundary failed");
      process.exit(1);
    }
    throw error;
  }
  const events = logEvidence.events;
  const bets = events.filter((event) => (
    Number.isInteger(event.round)
    && event.round >= 0
    && BET_MODES.has(event.mode)
  ));
  const okBets = bets.filter((event) => event.ok === true && event.txStatus === "success");
  const failedBets = bets.filter((event) => event.ok !== true || event.txStatus !== "success");
  const epochBoundBets = okBets.filter((event) => event.epochBound === true);
  const unboundBets = okBets.filter((event) => event.epochBound !== true);
  const autoMinerBets = okBets.filter((event) => String(event.role ?? "").toUpperCase().includes("AUTOMINER"));
  const autoMinerEpochs = unique(autoMinerBets.map((event) => positiveIntegerString(event.epoch)).filter(Boolean));
  const resolveEvents = events.filter((event) => event.mode === "resolve");
  const successfulResolveEvents = resolveEvents.filter((event) => event.ok === true && event.txStatus === "success");
  const successfulApprovalEvents = events.filter((event) => event.mode === "approve" && event.ok === true && event.txStatus === "success");
  const successfulOnchainActionEvents = [...okBets, ...successfulApprovalEvents, ...successfulResolveEvents];
  const successfulNonBetActionTxHashes = new Set(
    [...successfulApprovalEvents, ...successfulResolveEvents]
      .map((event) => String(eventTxHash(event) ?? "").trim().toLowerCase())
      .filter((hash) => isRealTx(hash)),
  );
  const duplicateSuccessfulCrossActionTxHashes = findDuplicateTxHashes(successfulOnchainActionEvents)
    .filter((hash) => successfulNonBetActionTxHashes.has(hash));
  const successfulResolveKeys = successfulResolveEvents
    .map((event) => {
      const epoch = canonicalWei(event.epoch, { allowZero: false });
      if (!epoch) return null;
      const action = String(event.resolveAction ?? "resolve").trim() || "resolve";
      return `${epoch}:${action}`;
    })
    .filter(Boolean);
  const duplicateSuccessfulResolveEpochs = [...new Set(
    successfulResolveKeys.filter((key, index) => successfulResolveKeys.indexOf(key) !== index),
  )].sort();
  const failedResolve = resolveEvents.filter((event) => event.ok !== true || event.txStatus !== "success");
  const epochWaits = events.filter((event) => event.mode === "epoch-wait");
  const preflightEvents = events.filter((event) => event.mode === "preflight");
  const failedPreflight = preflightEvents.filter((event) => event.ok !== true);
  const betEpochs = unique(okBets.map((event) => positiveIntegerString(event.epoch)).filter(Boolean));
  const duplicateRoleEpochKeys = findDuplicateRoleEpochKeys(okBets);
  const duplicateKeys = findDuplicateBetKeys(okBets);
  const missingSuccessfulTxHashes = okBets.filter((event) => !isRealTx(eventTxHash(event)));
  const duplicateSuccessfulTxHashes = findDuplicateTxHashes(okBets);
  const duplicateNonceKeys = findDuplicateNonceKeys(okBets);
  const malformedBetTimestampEvidence = okBets.filter((event) => !hasIsoTimestamp(event.timestamp));
  const malformedBetEpochEvidence = okBets.filter((event) => !isPositiveInteger(event.epoch));
  const malformedNonceEvidence = okBets.filter((event) => !hasCanonicalNonceEvidence(event));
  const nonceGaps = okBets.filter((event) => hasCanonicalNonceEvidence(event) && nonceValue(event.noncePending) > nonceValue(event.nonceLatest));
  const malformedTxMetricEvidence = okBets.filter(hasMalformedSuccessfulTxMetricEvidence);
  const durationStats = stats(okBets.map((event) => nonNegativeValue(event.durationMs)));
  const gasStats = stats(okBets.map((event) => nonNegativeValue(event.gasUsed)));
  const malformedBetTileEvidence = okBets.filter((event) => parseBetTiles(event.tiles).length === 0);
  const malformedSuccessfulRoleEvidence = okBets.filter((event) => !normalizeRole(event.role));
  const malformedV10GasMatrixEvidence = okBets.filter(hasMalformedV10GasMatrixEvidence);
  const gasMatrix = summarizeV10GasMatrix(okBets);
  const missingV10GasCases = V10_GAS_CASES.filter((key) => !gasMatrix.has(key));
  const healthSamples = events.filter((event) => event.mode === "diagnostic" && event.sampleKind === "health" && event.ok === true);
  const healthFailures = events.filter((event) => event.mode === "diagnostic" && event.sampleKind === "health" && event.ok !== true);
  const healthDiagnosticsEnabled = healthSamples.length + healthFailures.length > 0;
  const rssTrend = trend(healthSamples, "rssBytes");
  const heapTrend = trend(healthSamples, "heapUsedBytes");
  const dbTrend = trend(healthSamples, "dbBytes");
  const walTrend = trend(healthSamples, "walBytes");
  const elapsedMs = elapsedRunMs(okBets);
  const minElapsedMs = Math.max(0, (Math.min(betEpochs.length, minEpochs) - 1) * minElapsedMsPerEpoch);
  const byRole = countBy(okBets, "role");
  const successfulRoles = normalizeRoleList(okBets.map((event) => event.role));
  const missingRequiredCanaryRoles = requiredCanaryRoles.filter((role) => !successfulRoles.includes(role));
  const unexpectedSuccessfulCanaryRoles = requiredCanaryRoles.length > 0
    ? successfulRoles.filter((role) => !requiredCanaryRoles.includes(role))
    : [];
  const byMode = countBy(okBets, "mode");
  const byErrorKind = countBy(failedBets, "errorKind");
  const manifestIssues = [];
  const manifestSummary = manifestPath ? loadAndValidateManifest(manifestPath, manifestIssues) : null;
  const targetNetwork = manifestSummary?.targetNetwork ?? {};
  const targetNetworkName = targetNetwork.network || expectedNetwork;
  const targetChainId = targetNetwork.chainId || expectedChainId;
  const targetContractAddress = targetNetwork.contractAddress || expectedContract;
  const targetEventMismatches = findTargetEventMismatches(
    events.filter((event) => event.ok === true && event.mode !== "epoch-wait"),
    targetNetworkName,
    targetChainId,
    targetContractAddress,
    targetNetwork.rpc,
  );
  // V10 execution logs are self-describing, but the declaration itself is only
  // useful when every later monetary action is cryptographically tied to it.
  // Keep historical V9/testnet logs analyzable: an admission becomes mandatory
  // for the V10 matrix profile (and whenever a log claims to contain one).
  const admissionRequired = previewDryRun || (strict && (
    requireCanaryAdmission ||
    profile.key === "v11-matrix" ||
    events.some((event) => event.mode === "admission")
  ));
  const admissionEvaluation = evaluateCanaryAdmission({
    events,
    required: admissionRequired,
    profileKey: profile.key,
    targetNetwork: targetNetworkName,
    targetChainId,
    targetContractAddress,
    requiredRoles: requiredCanaryRoles,
    expectedRunId: expectedAdmissionRunId,
    expectedExecution: previewDryRun ? "dry-run" : "live",
  });
  const liveLogTemplateFindings = findTemplateLikeValues(events);
  const liveLogSecretFindings = findSecretLikeValues(events);
  const liveLogUnsafeErrorFindings = findUnsafeErrorText(events);
  const previewActionEvents = events.filter((event) => (
    BET_MODES.has(event.mode) || event.mode === "approve" || event.mode === "resolve"
  ));
  const previewActionTransactionEvidence = events.filter(hasPreviewActionTransactionEvidence);
  const previewUnexpectedEvents = events.slice(1).filter((event) => event.mode !== "preflight");
  const previewRuntimePreflights = preflightEvents.filter((event) => event.role === "SYSTEM");
  const previewWalletPreflights = preflightEvents.filter((event) => event.role !== "SYSTEM");
  const invalidPreviewRuntimePreflights = previewRuntimePreflights.filter((event) => (
    event.ok !== true
    || event.amount !== "0"
    || event.round !== -1
    || !hasIsoTimestamp(event.timestamp)
  ));
  const invalidPreviewWalletPreflights = previewWalletPreflights.filter((event) => (
    event.ok !== true
    || event.amount !== "0"
    || event.round !== -1
    || event.participant !== true
    || event.enoughEth !== true
    || event.enoughToken !== true
    || typeof event.approvalRequired !== "boolean"
    || !hasIsoTimestamp(event.timestamp)
    || !isNonNegativeInteger(event.nonceLatest)
    || !isNonNegativeInteger(event.noncePending)
    || nonceValue(event.noncePending) > nonceValue(event.nonceLatest)
  ));

  const previewDryRunFailures = [];
  if (previewDryRun) {
    if (profile.key !== "v11-matrix") previewDryRunFailures.push("Preview dry-run analyzer requires the v11-matrix profile");
    if (admissionEvaluation.status !== "checked") previewDryRunFailures.push(...admissionEvaluation.failures);
    if (failedPreflight.length > 0) previewDryRunFailures.push(`failed preflight checks ${failedPreflight.length}`);
    if (previewRuntimePreflights.length !== 1) previewDryRunFailures.push(`runtime identity preflight count ${previewRuntimePreflights.length} != 1`);
    if (previewWalletPreflights.length === 0) previewDryRunFailures.push("wallet preflight evidence is missing");
    if (invalidPreviewRuntimePreflights.length > 0) previewDryRunFailures.push(`invalid runtime identity preflight envelopes ${invalidPreviewRuntimePreflights.length}`);
    if (invalidPreviewWalletPreflights.length > 0) previewDryRunFailures.push(`invalid wallet preflight evidence ${invalidPreviewWalletPreflights.length}`);
    if (previewActionEvents.length > 0) previewDryRunFailures.push(`dry-run action events ${previewActionEvents.length} != 0`);
    if (previewActionTransactionEvidence.length > 0) {
      previewDryRunFailures.push(`dry-run transaction evidence events ${previewActionTransactionEvidence.length} != 0`);
    }
    if (previewUnexpectedEvents.length > 0) previewDryRunFailures.push(`unexpected dry-run events ${previewUnexpectedEvents.length}`);
    if (targetEventMismatches.length > 0) previewDryRunFailures.push(`target metadata mismatches ${targetEventMismatches.length}`);
    if (liveLogTemplateFindings.length > 0) previewDryRunFailures.push(`live canary log contains template-like values at ${liveLogTemplateFindings.slice(0, 5).join(", ")}`);
    if (liveLogSecretFindings.length > 0) previewDryRunFailures.push(`live canary log contains secret-like values at ${liveLogSecretFindings.slice(0, 5).join(", ")}`);
    if (liveLogUnsafeErrorFindings.length > 0) previewDryRunFailures.push(`live canary log contains unsafe error text at ${liveLogUnsafeErrorFindings.slice(0, 5).join(", ")}`);
    if (requireV10DeploymentManifest && admissionEvaluation.status !== "checked") {
      previewDryRunFailures.push("canonical V11 deployment manifest admission is invalid");
    }
    previewDryRunFailures.push(...manifestIssues);
  }
  const uniquePreviewDryRunFailures = [...new Set(previewDryRunFailures)].sort();

  const strictFailures = [];
  if (betEpochs.length < minEpochs) strictFailures.push(`unique bet epochs ${betEpochs.length} < ${minEpochs}`);
  if (autoMinerEpochs.length < minAutoMinerEpochs) {
    strictFailures.push(`successful auto-miner unique epochs ${autoMinerEpochs.length} < ${minAutoMinerEpochs}`);
  }
  if (elapsedMs != null && elapsedMs < minElapsedMs) strictFailures.push(`elapsed canary time ${elapsedMs}ms < ${minElapsedMs}ms`);
  if (elapsedMs == null && okBets.length > 0) strictFailures.push("canary event timestamps are missing or invalid");
  if (failedBets.length > 0) strictFailures.push(`failed bets ${failedBets.length}`);
  if (requireEpochBound && unboundBets.length > 0) strictFailures.push(`successful epoch-unbound bets ${unboundBets.length}`);
  if (requireV10GasMatrix && malformedV10GasMatrixEvidence.length > 0) {
    strictFailures.push(`malformed V11 gas matrix evidence ${malformedV10GasMatrixEvidence.length}`);
  }
  if (requireV10GasMatrix && missingV10GasCases.length > 0) {
    strictFailures.push(`missing V11 gas cases ${missingV10GasCases.join(",")}`);
  }
  if (autoMinerBets.length === 0) strictFailures.push("successful auto-miner canary bets are missing");
  if (missingRequiredCanaryRoles.length > 0) {
    strictFailures.push(`successful required canary roles missing: ${missingRequiredCanaryRoles.join(",")}`);
  }
  if (unexpectedSuccessfulCanaryRoles.length > 0) {
    strictFailures.push(`unexpected successful canary roles: ${unexpectedSuccessfulCanaryRoles.join(",")}`);
  }
  if (missingSuccessfulTxHashes.length > 0) strictFailures.push(`successful bet tx hashes missing or invalid ${missingSuccessfulTxHashes.length}`);
  if (duplicateSuccessfulTxHashes.length > 0) strictFailures.push(`duplicate successful tx hashes ${duplicateSuccessfulTxHashes.length}`);
  if (duplicateSuccessfulCrossActionTxHashes.length > 0) strictFailures.push("duplicate successful cross-action tx hashes " + duplicateSuccessfulCrossActionTxHashes.length);
  if (duplicateSuccessfulResolveEpochs.length > 0) strictFailures.push("duplicate successful resolve epochs " + duplicateSuccessfulResolveEpochs.length);
  if (duplicateNonceKeys.length > 0) strictFailures.push(`duplicate successful nonce keys ${duplicateNonceKeys.length}`);
  if (malformedBetTimestampEvidence.length > 0) strictFailures.push(`malformed bet timestamp evidence ${malformedBetTimestampEvidence.length}`);
  if (malformedBetEpochEvidence.length > 0) strictFailures.push(`malformed bet epoch evidence ${malformedBetEpochEvidence.length}`);
  if (malformedNonceEvidence.length > 0) strictFailures.push(`malformed nonce evidence ${malformedNonceEvidence.length}`);
  if (nonceGaps.length > 0) strictFailures.push(`nonce gaps ${nonceGaps.length}`);
  if (malformedBetTileEvidence.length > 0) strictFailures.push(`malformed bet tile evidence ${malformedBetTileEvidence.length}`);
  if (malformedSuccessfulRoleEvidence.length > 0) strictFailures.push(`malformed successful role evidence ${malformedSuccessfulRoleEvidence.length}`);
  if (malformedTxMetricEvidence.length > 0) strictFailures.push(`malformed successful tx metric evidence ${malformedTxMetricEvidence.length}`);
  if (duplicateRoleEpochKeys.length > 0) strictFailures.push(`duplicate successful role/epoch keys ${duplicateRoleEpochKeys.length}`);
  if (duplicateKeys.length > 0) strictFailures.push(`duplicate role/epoch/tile keys ${duplicateKeys.length}`);
  if (failedPreflight.length > 0) strictFailures.push(`failed preflight checks ${failedPreflight.length}`);
  if (failedResolve.length > 0) strictFailures.push(`failed resolve tx ${failedResolve.length}`);
  if (healthDiagnosticsEnabled && healthSamples.length < 2) strictFailures.push(`successful health samples ${healthSamples.length} < 2`);
  if (healthFailures.length > 0) strictFailures.push(`failed health samples ${healthFailures.length}`);
  if (targetEventMismatches.length > 0) strictFailures.push(`target metadata mismatches ${targetEventMismatches.length}`);
  if (liveLogTemplateFindings.length > 0) strictFailures.push(`live canary log contains template-like values at ${liveLogTemplateFindings.slice(0, 5).join(", ")}`);
  if (liveLogSecretFindings.length > 0) strictFailures.push(`live canary log contains secret-like values at ${liveLogSecretFindings.slice(0, 5).join(", ")}`);
  if (liveLogUnsafeErrorFindings.length > 0) strictFailures.push(`live canary log contains unsafe error text at ${liveLogUnsafeErrorFindings.slice(0, 5).join(", ")}`);
  strictFailures.push(...admissionEvaluation.failures);
  if (manifestSummary) {
    const manifestAutoMinerRounds = positiveIntegerValue(manifestSummary.autoMinerSession.rounds);
    const manifestAutoMinerUniqueEpochs = positiveIntegerValue(manifestSummary.autoMinerSession.uniqueEpochs);
    const manifestTxHashes = txHashList(manifestSummary.transactionHealth.txHashes);
    const observedSuccessfulTxHashes = new Set(txHashList(okBets.map(eventTxHash)));
    const observedAutoMinerTxHashes = new Set(txHashList(autoMinerBets.map(eventTxHash)));
    if (manifestAutoMinerRounds != null && manifestAutoMinerRounds !== autoMinerBets.length) {
      strictFailures.push(`autoMinerSession.rounds ${manifestAutoMinerRounds} != observed ${autoMinerBets.length}`);
    }
    if (manifestAutoMinerUniqueEpochs != null && manifestAutoMinerUniqueEpochs !== autoMinerEpochs.length) {
      strictFailures.push(`autoMinerSession.uniqueEpochs ${manifestAutoMinerUniqueEpochs} != observed ${autoMinerEpochs.length}`);
    }
    const missingManifestTxHashes = manifestTxHashes.filter((hash) => !observedSuccessfulTxHashes.has(hash));
    if (missingManifestTxHashes.length > 0) {
      strictFailures.push(`transactionHealth.txHashes not found in successful canary tx: ${missingManifestTxHashes.slice(0, 3).join(", ")}`);
    }
    if (!manifestTxHashes.some((hash) => observedAutoMinerTxHashes.has(hash))) {
      strictFailures.push("transactionHealth.txHashes must include at least one successful auto-miner tx hash");
    }
  }
  if (
    strict &&
    profile.manifestRequired !== false &&
    (!manifestPath || !isExistingFile(resolve(process.cwd(), manifestPath)))
  ) strictFailures.push("canary proof manifest is missing");
  strictFailures.push(...manifestIssues);

  console.log("# Live Canary Proof Summary");
  console.log("");
  console.log(`Log: ${basename(logPath)}`);
  console.log(`Log SHA-256: ${logEvidence.sha256}`);
  console.log(`Log bytes: ${logEvidence.bytes}`);
  console.log(`Timestamp: ${new Date().toISOString()}`);
  console.log(`Strict: ${strict ? "yes" : "no"}`);
  console.log(`Require epoch-bound bets: ${requireEpochBound ? "yes" : "no"}`);
  console.log(`Require V11 gas matrix: ${requireV10GasMatrix ? "yes" : "no"}`);
  console.log(`Profile: ${profile.key} (${profile.label})`);
  console.log(`Minimum epochs: ${minEpochs}`);
  console.log(`Minimum auto-miner epochs: ${minAutoMinerEpochs}`);
  console.log(`Minimum elapsed ms per epoch: ${minElapsedMsPerEpoch}`);
  console.log(`Manifest: ${summaryOnly ? manifestSummaryStatus() : (manifestPath ? resolve(process.cwd(), manifestPath) : "not required")}`);
  if (previewDryRun) {
    console.log(`Preview dry-run verdict: ${uniquePreviewDryRunFailures.length === 0 ? "passed" : "failed"}`);
    console.log(`Preview action events: ${previewActionEvents.length}`);
    console.log(`Preview successful action tx: ${successfulOnchainActionEvents.length}`);
    console.log(`Preview transaction evidence events: ${previewActionTransactionEvidence.length}`);
    console.log(`Preview runtime identity preflights: ${previewRuntimePreflights.length}`);
    console.log(`Preview wallet preflights: ${previewWalletPreflights.length}`);
    console.log("Live launch gates: blocked G10, G11");
  }
  console.log("");
  console.log("| Metric | Value |");
  console.log("| --- | --- |");
  console.log(`| bet tx | ${bets.length} |`);
  console.log(`| successful bet tx | ${okBets.length} |`);
  console.log(`| epoch-bound successful bet tx | ${epochBoundBets.length} / ${okBets.length} |`);
  console.log(`| successful auto-miner bet tx | ${autoMinerBets.length} |`);
  console.log(`| successful auto-miner unique epochs | ${autoMinerEpochs.length} |`);
  console.log(`| failed bet tx | ${failedBets.length} |`);
  console.log(`| unique bet epochs | ${betEpochs.length} |`);
  console.log(`| first / last epoch | ${betEpochs[0] ?? "n/a"} / ${betEpochs.at(-1) ?? "n/a"} |`);
  console.log(`| elapsed canary ms | ${elapsedMs ?? "n/a"} |`);
  console.log(`| resolve tx | ${resolveEvents.length} |`);
  console.log(`| failed resolve tx | ${failedResolve.length} |`);
  console.log(`| epoch waits | ${epochWaits.length} |`);
  console.log(`| preflight checks / failures | ${preflightEvents.length} / ${failedPreflight.length} |`);
  console.log(`| canary admission | ${admissionEvaluation.status} |`);
  console.log(`| malformed nonce evidence | ${malformedNonceEvidence.length} |`);
  console.log(`| nonce gaps | ${nonceGaps.length} |`);
  console.log(`| malformed bet tile evidence | ${malformedBetTileEvidence.length} |`);
  console.log(`| malformed successful role evidence | ${malformedSuccessfulRoleEvidence.length} |`);
  console.log(`| malformed bet timestamp evidence | ${malformedBetTimestampEvidence.length} |`);
  console.log(`| malformed bet epoch evidence | ${malformedBetEpochEvidence.length} |`);
  console.log(`| malformed successful tx metric evidence | ${malformedTxMetricEvidence.length} |`);
  console.log(`| missing successful tx hashes | ${missingSuccessfulTxHashes.length} |`);
  console.log(`| duplicate successful tx hashes | ${duplicateSuccessfulTxHashes.length} |`);
  console.log(`| duplicate successful nonce keys | ${duplicateNonceKeys.length} |`);
  console.log(`| duplicate successful role/epoch keys | ${duplicateRoleEpochKeys.length} |`);
  console.log(`| duplicate role/epoch/tile keys | ${duplicateKeys.length} |`);
  console.log(`| duration ms p50 / p95 / max | ${durationStats.p50} / ${durationStats.p95} / ${durationStats.max} |`);
  console.log(`| gas p50 / p95 / max | ${gasStats.p50} / ${gasStats.p95} / ${gasStats.max} |`);
  console.log(`| malformed V11 gas matrix evidence | ${malformedV10GasMatrixEvidence.length} |`);
  console.log(`| health samples / failures | ${healthSamples.length} / ${healthFailures.length} |`);
  console.log(`| RSS bytes first / max / delta | ${formatTrend(rssTrend)} |`);
  console.log(`| heap bytes first / max / delta | ${formatTrend(heapTrend)} |`);
  console.log(`| DB bytes first / max / delta | ${formatTrend(dbTrend)} |`);
  console.log(`| WAL bytes first / max / delta | ${formatTrend(walTrend)} |`);
  console.log(`| roles | ${formatCounts(byRole)} |`);
  console.log(`| required roles covered | ${requiredCanaryRoles.length === 0 ? "n/a" : `${requiredCanaryRoles.length - missingRequiredCanaryRoles.length} / ${requiredCanaryRoles.length}`} |`);
  console.log(`| modes | ${formatCounts(byMode)} |`);
  console.log(`| bet error kinds | ${formatCounts(byErrorKind) || "none"} |`);
  console.log("");

  if (gasMatrix.size > 0 && !summaryOnly) {
    console.log("## V11 Mined Gas Matrix");
    console.log("| Case | Transactions | Gas p50 | Gas p95 | Gas max |");
    console.log("| --- | ---: | ---: | ---: | ---: |");
    for (const key of V10_GAS_CASES) {
      const row = gasMatrix.get(key);
      if (!row) continue;
      console.log(`| ${key} | ${row.count} | ${row.gas.p50} | ${row.gas.p95} | ${row.gas.max} |`);
    }
    console.log("");
  }

  if (manifestSummary) {
    console.log("## Canary Manifest");
    console.log("| Section | Status |");
    console.log("| --- | --- |");
    console.log(`| targetNetwork | ${manifestSummary.targetNetworkOk ? "checked" : "issue"} |`);
    console.log(`| recovery | ${manifestSummary.recoveryOk ? "checked" : "issue"} |`);
    console.log(`| autoMinerSession | ${manifestSummary.autoMinerSessionOk ? "checked" : "issue"} |`);
    console.log(`| transactionHealth | ${manifestSummary.transactionHealthOk ? "checked" : "issue"} |`);
    console.log("");
  }

  if (failedResolve.length > 0 && !summaryOnly) {
    console.log("Failed resolve samples:");
    for (const event of failedResolve.slice(0, 5)) {
      console.log(`- epoch=${event.epoch} status=${event.txStatus ?? "unknown"} hash=${event.hash ?? "n/a"}`);
    }
    console.log("");
  }

  if (failedPreflight.length > 0 && !summaryOnly) {
    console.log("Failed preflight samples:");
    for (const event of failedPreflight.slice(0, 5)) {
      console.log(`- role=${safeCountKey(event.role)} reason=${safeCountKey(event.errorKind ?? "unknown")}`);
    }
    console.log("");
  }

  if (duplicateSuccessfulTxHashes.length > 0 && !summaryOnly) {
    console.log("Duplicate tx hash samples:");
    for (const hash of duplicateSuccessfulTxHashes.slice(0, 5)) console.log(`- ${hash}`);
    console.log("");
  }

  if (duplicateNonceKeys.length > 0 && !summaryOnly) {
    console.log("Duplicate nonce key samples:");
    for (const key of duplicateNonceKeys.slice(0, 5)) console.log(`- ${key}`);
    console.log("");
  }

  if (duplicateRoleEpochKeys.length > 0 && !summaryOnly) {
    console.log("Duplicate role/epoch key samples:");
    for (const key of duplicateRoleEpochKeys.slice(0, 5)) console.log(`- ${key}`);
    console.log("");
  }

  if (duplicateKeys.length > 0 && !summaryOnly) {
    console.log("Duplicate bet key samples:");
    for (const key of duplicateKeys.slice(0, 5)) console.log(`- ${key}`);
    console.log("");
  }

  if (targetEventMismatches.length > 0 && !summaryOnly) {
    console.log("Target metadata mismatch samples:");
    for (const mismatch of targetEventMismatches.slice(0, 5)) console.log(`- ${mismatch}`);
    console.log("");
  }

  if (previewDryRun) {
    console.log(
      uniquePreviewDryRunFailures.length === 0
        ? "Summary: Preview dry-run evidence checks passed; live launch gates remain blocked G10, G11."
        : `Summary: ${uniquePreviewDryRunFailures.length} Preview dry-run issue(s): ${uniquePreviewDryRunFailures.join("; ")}; live launch gates remain blocked G10, G11.`,
    );
    if (summaryOnly) {
      console.log(JSON.stringify({
        status: uniquePreviewDryRunFailures.length === 0 ? "pass" : "fail",
        mode: "preview-dry-run",
        previewDryRunVerdict: uniquePreviewDryRunFailures.length === 0 ? "passed" : "failed",
        liveLaunchGates: ["G10", "G11"],
        logName: basename(logPath),
        logSha256: logEvidence.sha256,
        logBytes: logEvidence.bytes,
        actionEvents: previewActionEvents.length,
        successfulActionTx: successfulOnchainActionEvents.length,
        transactionEvidenceEvents: previewActionTransactionEvidence.length,
        runtimeIdentityPreflights: previewRuntimePreflights.length,
        walletPreflights: previewWalletPreflights.length,
        issues: uniquePreviewDryRunFailures,
      }));
    }
    if (uniquePreviewDryRunFailures.length > 0) process.exitCode = 1;
  } else {
    console.log(
      strictFailures.length === 0
        ? `Summary: live canary proof checks passed; ${launchGateSummary(strictFailures.length)}.`
        : `Summary: ${strictFailures.length} proof issue(s): ${strictFailures.join("; ")}; ${launchGateSummary(strictFailures.length)}.`,
    );

    if (strict && strictFailures.length > 0) process.exitCode = 1;
  }
}

function printMissingLogSummary(reason) {
  console.log("# Live Canary Proof Summary");
  console.log("");
  console.log("Log: missing");
  console.log(`Timestamp: ${new Date().toISOString()}`);
  console.log(`Strict: ${strict ? "yes" : "no"}`);
  console.log(`Profile: ${profile.key} (${profile.label})`);
  console.log(`Manifest: ${summaryOnly ? manifestSummaryStatus() : (manifestPath ? resolve(process.cwd(), manifestPath) : "not required")}`);
  if (previewDryRun) {
    console.log("Preview dry-run verdict: failed");
    console.log("Preview action events: unavailable");
    console.log("Preview successful action tx: unavailable");
    console.log("Preview transaction evidence events: unavailable");
    console.log("Preview runtime identity preflights: unavailable");
    console.log("Preview wallet preflights: unavailable");
    console.log("Live launch gates: blocked G10, G11");
  }
  console.log("");
  console.log(previewDryRun
    ? `Summary: 1 Preview dry-run issue(s): ${reason}; live launch gates remain blocked G10, G11.`
    : `Summary: 1 proof issue(s): ${reason}; ${launchGateSummary(1)}.`);
  if (previewDryRun && summaryOnly) {
    console.log(JSON.stringify({
      status: "fail",
      mode: "preview-dry-run",
      previewDryRunVerdict: "failed",
      liveLaunchGates: ["G10", "G11"],
      logName: null,
      logSha256: null,
      logBytes: null,
      actionEvents: null,
      successfulActionTx: null,
      transactionEvidenceEvents: null,
      runtimeIdentityPreflights: null,
      walletPreflights: null,
      issues: [reason],
    }));
  }
  if (strict) process.exitCode = 1;
}

function readJsonl(path) {
  const events = [];
  const absolutePath = resolve(process.cwd(), path);
  const pathFingerprintBefore = previewDryRun ? previewLogPathFingerprint(absolutePath) : null;
  let fd;
  try {
    fd = openSync(absolutePath, "r");
  } catch (error) {
    if (previewDryRun) throw previewLogBoundaryError("Preview dry-run log could not be opened as a stable ordinary file");
    throw error;
  }
  const buffer = Buffer.alloc(JSONL_READ_CHUNK_BYTES);
  const digest = createHash("sha256");
  let descriptorFingerprintBefore = null;
  let bytes = 0;
  let pending = "";
  let lineNumber = 0;
  const parseLine = (line) => {
    lineNumber += 1;
    if (!line.trim()) return;
    try {
      const event = JSON.parse(line.replace(/^\uFEFF/, ""));
      if (!isPlainObject(event)) {
        failInvalidJsonl(path, lineNumber, "record must be an object");
      }
      events.push(event);
    } catch (error) {
      failInvalidJsonl(path, lineNumber, error instanceof Error ? error.message : String(error), "parse error");
    }
  };

  try {
    if (previewDryRun) {
      descriptorFingerprintBefore = previewLogDescriptorFingerprint(fd);
      if (descriptorFingerprintBefore !== pathFingerprintBefore) {
        throw previewLogBoundaryError("Preview dry-run log path does not match the opened file");
      }
    }
    while (true) {
      const bytesRead = readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      if (previewDryRun && bytes + bytesRead > MAX_CANARY_ARTIFACT_TEXT_BYTES) {
        throw previewLogBoundaryError(`Preview dry-run log exceeds the ${MAX_CANARY_ARTIFACT_TEXT_BYTES}-byte limit`);
      }
      digest.update(buffer.subarray(0, bytesRead));
      bytes += bytesRead;
      pending += buffer.toString("utf8", 0, bytesRead);
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) parseLine(line);
    }
    if (pending) parseLine(pending);
    if (previewDryRun) {
      const descriptorFingerprintAfter = previewLogDescriptorFingerprint(fd);
      if (descriptorFingerprintAfter !== descriptorFingerprintBefore) {
        throw previewLogBoundaryError("Preview dry-run log changed while it was read");
      }
    }
  } finally {
    closeSync(fd);
  }
  if (previewDryRun) {
    const pathFingerprintAfter = previewLogPathFingerprint(absolutePath);
    if (pathFingerprintAfter !== pathFingerprintBefore) {
      throw previewLogBoundaryError("Preview dry-run log path changed while it was read");
    }
  }
  return { events, bytes, sha256: digest.digest("hex") };
}

function previewLogBoundaryError(message) {
  const error = new Error(message);
  error.code = "PREVIEW_DRY_RUN_LOG_BOUNDARY";
  return error;
}

function previewLogFingerprint(stats) {
  const modified = stats.mtimeNs ?? BigInt(Math.trunc(Number(stats.mtimeMs) * 1_000_000));
  const changed = stats.ctimeNs ?? BigInt(Math.trunc(Number(stats.ctimeMs) * 1_000_000));
  return [stats.dev, stats.ino, stats.mode, stats.size, modified, changed].map(String).join(":");
}

function assertPreviewLogStats(stats) {
  if (!stats.isFile() || stats.isSymbolicLink?.()) {
    throw previewLogBoundaryError("Preview dry-run log must be an ordinary non-symlink file");
  }
  if (stats.size > BigInt(MAX_CANARY_ARTIFACT_TEXT_BYTES)) {
    throw previewLogBoundaryError(`Preview dry-run log exceeds the ${MAX_CANARY_ARTIFACT_TEXT_BYTES}-byte limit`);
  }
}

function previewLogPathFingerprint(filePath) {
  let stats;
  try {
    stats = lstatSync(filePath, { bigint: true });
  } catch {
    throw previewLogBoundaryError("Preview dry-run log is unavailable");
  }
  assertPreviewLogStats(stats);
  return previewLogFingerprint(stats);
}

function previewLogDescriptorFingerprint(fd) {
  let stats;
  try {
    stats = fstatSync(fd, { bigint: true });
  } catch {
    throw previewLogBoundaryError("Preview dry-run log descriptor is unavailable");
  }
  assertPreviewLogStats(stats);
  return previewLogFingerprint(stats);
}

function regularFileStat(filePath) {
  try {
    const stats = statSync(filePath);
    return stats.isFile() ? stats : null;
  } catch {
    return null;
  }
}

function isExistingFile(filePath) {
  return regularFileStat(filePath) !== null;
}

function manifestSummaryStatus() {
  if (!manifestPath) return "not required";
  return isExistingFile(resolve(process.cwd(), manifestPath)) ? "present" : "missing";
}

function failInvalidJsonl(path, lineNumber, detail, summaryDetail = detail) {
  if (summaryOnly) {
    printMissingLogSummary(`live canary log contains invalid JSONL at line ${lineNumber}: ${summaryDetail}`);
  } else {
    console.error(`Invalid JSONL at ${basename(path)}:${lineNumber}: ${detail}`);
  }
  process.exit(1);
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function hasText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function hasRealText(value) {
  return hasText(value) && !TEMPLATE_VALUE_RE.test(value);
}

function statusOk(value) {
  return ["ok", "pass", "passed", "verified", "success", "green"].includes(String(value ?? "").trim().toLowerCase());
}

function hasIsoTimestamp(value) {
  if (!hasRealText(value)) return false;
  const text = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(text)) return false;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return false;
  const normalized = text.includes(".") ? text : text.replace("Z", ".000Z");
  return parsed.toISOString() === normalized;
}

function isoTimestampMs(value) {
  return hasIsoTimestamp(value) ? new Date(String(value).trim()).getTime() : Number.NaN;
}

function hasNonFutureIsoTimestamp(value) {
  const timestampMs = isoTimestampMs(value);
  return Number.isFinite(timestampMs) && timestampMs <= Date.now() + 5 * 60 * 1000;
}

function isRealTx(value) {
  const normalized = String(value ?? "").trim();
  return TX_RE.test(normalized) && normalized.toLowerCase() !== ZERO_TX;
}

function txHashList(value) {
  return validTxHashEntries(value).map((entry) => entry.value);
}

function validTxHashEntries(value) {
  const values = Array.isArray(value) ? value : [value];
  return values
    .map((entry, index) => ({ index, value: String(entry ?? "").trim().toLowerCase() }))
    .filter((entry) => isRealTx(entry.value));
}

function malformedTxHashEntries(value) {
  const values = Array.isArray(value) ? value : [value];
  return values
    .map((entry, index) => ({ index, value: String(entry ?? "").trim() }))
    .filter((entry) => entry.value.length === 0 || !isRealTx(entry.value));
}

function duplicateTxHashEntries(value) {
  const seen = new Set();
  const duplicates = [];
  for (const entry of validTxHashEntries(value)) {
    if (seen.has(entry.value)) duplicates.push(entry);
    seen.add(entry.value);
  }
  return duplicates;
}

function hasCanonicalProducerTxHash(event) {
  return (
    isPlainObject(event)
    && !Object.hasOwn(event, "txHash")
    && !Object.hasOwn(event, "transactionHash")
    && isRealTx(event.hash)
  );
}

function hasCanonicalResolveReceiptMetrics(event) {
  const effectiveGasPrice = canonicalWei(event?.effectiveGasPrice, { allowZero: true });
  const gasEstimate = canonicalWei(event?.gasEstimate, { allowZero: false });
  const gasLimit = canonicalWei(event?.gasLimit, { allowZero: false });
  const gasUsed = canonicalWei(event?.gasUsed, { allowZero: false });
  const networkFeeWei = canonicalWei(event?.networkFeeWei, { allowZero: true });
  if (
    effectiveGasPrice == null
    || gasEstimate == null
    || gasLimit == null
    || gasUsed == null
    || networkFeeWei == null
  ) return false;
  return (
    BigInt(gasLimit) >= BigInt(gasEstimate)
    && BigInt(gasLimit) >= BigInt(gasUsed)
    && BigInt(networkFeeWei) === BigInt(gasUsed) * BigInt(effectiveGasPrice)
  );
}
function eventTxHash(event) {
  return event?.txHash ?? event?.hash ?? "";
}

function normalizeNetwork(value) {
  const normalized = String(value ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "-");
  if (["main", "linea", "prod", "production", "linea-mainnet"].includes(normalized)) return "mainnet";
  if (["testnet", "linea-sepolia", "sepolia-testnet"].includes(normalized)) return "sepolia";
  return normalized;
}

function normalizeAddress(value) {
  return String(value ?? "").trim().toLowerCase();
}

function normalizeRole(value) {
  const normalized = String(value ?? "").trim().toUpperCase();
  return /^[A-Z0-9_]{1,32}$/.test(normalized) ? normalized : "";
}

function normalizeRoleList(value) {
  return [...new Set(normalizedRoleEntries(value).map((entry) => entry.value))].sort();
}

function normalizedRoleEntries(value) {
  const entries = Array.isArray(value) ? value : String(value ?? "").split(",");
  return entries
    .map((entry, index) => ({ index, value: normalizeRole(entry) }))
    .filter((entry) => entry.value);
}

function duplicateRoleEntries(value) {
  const seen = new Set();
  const duplicates = [];
  for (const entry of normalizedRoleEntries(value)) {
    if (seen.has(entry.value)) duplicates.push(entry);
    seen.add(entry.value);
  }
  return duplicates;
}

function looksLikeUrl(value) {
  try {
    new URL(String(value ?? "").trim());
    return true;
  } catch {
    return false;
  }
}

function hasConcreteRpcLabel(value) {
  try {
    requireV10RedactedRpcLabel(value, "canary RPC label");
    return true;
  } catch {
    return false;
  }
}

function hasConcreteText(value) {
  if (Array.isArray(value)) return value.some(hasConcreteText);
  if (isRealTx(value)) return true;
  if (!hasRealText(value)) return false;
  const text = String(value).trim();
  return hasPublicHttpsUrl(text) ||
    /(?:^|[\\/\s])[^\s]+\.(?:json|jsonl|log|md|txt|csv|png|jpg|jpeg|webp)(?:\b|$)/i.test(text) ||
    /\bnpm(?:\.cmd)?\s+run\s+(?:proof:canary|smoke:browser|live:monitor|proof:[a-z0-9:-]+)\b/i.test(text) ||
    /\bproof:[a-z0-9:-]+\b/i.test(text);
}

function hasEvidence(value) {
  if (!isPlainObject(value)) return false;
  return [
    value.evidence,
    value.evidencePath,
    value.link,
    value.command,
    value.txHash,
    value.txHashes,
    value.summary,
    value.artifact,
    value.notes,
  ].some(hasConcreteText);
}

function localArtifactPathFromText(value, key = "") {
  if (!hasRealText(value)) return "";
  const text = String(value).trim().replace(/^`|`$/g, "");
  if (/^https?:\/\//i.test(text)) return "";
  const artifactMatch = text.match(/^artifact:\s*(\S+)/i);
  const candidate = (artifactMatch ? artifactMatch[1] : text).trim().replace(/^`|`$/g, "").replace(/[),.;]+$/g, "");
  if (/^https?:\/\//i.test(candidate)) return "";
  const keySuggestsPath = /(?:evidencePath|artifact|link)$/i.test(key);
  const valueLooksLikePath = /(?:^|[\\/\s])[^\s]+\.(?:json|jsonl|log|md|txt|csv|png|jpg|jpeg|webp)(?:\b|$)/i.test(candidate);
  return (artifactMatch || keySuggestsPath) && valueLooksLikePath ? candidate : "";
}

function findMissingLocalArtifactRefs(value, path = "$", key = "") {
  const findings = [];
  if (Array.isArray(value)) {
    value.forEach((entry, index) => findings.push(...findMissingLocalArtifactRefs(entry, `${path}[${index}]`, key)));
    return findings;
  }
  if (typeof value === "string") {
    const artifactPath = localArtifactPathFromText(value, key);
    if (artifactPath) {
      const resolvedArtifact = resolve(process.cwd(), artifactPath);
      if (!regularFileStat(resolvedArtifact)) {
        findings.push(`${path} -> ${artifactPath}`);
      }
    }
    return findings;
  }
  if (!isPlainObject(value)) return findings;
  for (const [childKey, entry] of Object.entries(value)) {
    findings.push(...findMissingLocalArtifactRefs(entry, `${path}.${childKey}`, childKey));
  }
  return findings;
}

function normalizedArtifactPathSet(value, key = "") {
  if (typeof value === "string") {
    const artifactPath = localArtifactPathFromText(value, key);
    return artifactPath ? new Set([resolve(process.cwd(), artifactPath).replace(/[\\/]+/g, "/").toLowerCase()]) : new Set();
  }
  if (Array.isArray(value)) {
    const paths = new Set();
    for (const entry of value) {
      for (const artifactPath of normalizedArtifactPathSet(entry, key)) paths.add(artifactPath);
    }
    return paths;
  }
  if (!isPlainObject(value)) return new Set();
  const paths = new Set();
  for (const [childKey, entry] of Object.entries(value)) {
    for (const artifactPath of normalizedArtifactPathSet(entry, childKey)) paths.add(artifactPath);
  }
  return paths;
}

function localArtifactPaths(value) {
  if (!isPlainObject(value)) return [];
  return [
    ["evidence", value.evidence],
    ["evidencePath", value.evidencePath],
    ["link", value.link],
    ["command", value.command],
    ["summary", value.summary],
    ["artifact", value.artifact],
    ["notes", value.notes],
  ].map(([key, entry]) => localArtifactPathFromText(entry, key)).filter(Boolean);
}

function readBoundedArtifactText(resolved) {
  const fd = openSync(resolved, "r");
  try {
    const buffer = Buffer.alloc(MAX_CANARY_ARTIFACT_TEXT_BYTES);
    const bytesRead = readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

function artifactBackedEvidenceText(value) {
  const chunks = [];
  if (isPlainObject(value)) {
    chunks.push([
      value.evidence,
      value.evidencePath,
      value.link,
      value.command,
      value.summary,
      value.artifact,
      value.notes,
    ].filter(hasRealText).join("\n"));
  }
  for (const artifactPath of localArtifactPaths(value)) {
    const resolved = resolve(process.cwd(), artifactPath);
    if (!regularFileStat(resolved)) continue;
    chunks.push(readBoundedArtifactText(resolved));
  }
  return chunks.join("\n");
}

function hasTargetNetworkProof(value) {
  return new RegExp(`\\b(?:target|rpc|chain|${profile.evidenceTerms})\\b`, "i").test(artifactBackedEvidenceText(value));
}

function hasRecoveryProof(value) {
  return /\b(?:recovery|reload|reconnect|tab[-\s]?close|pending[-\s]?tx|remount)\b/i.test(artifactBackedEvidenceText(value));
}

function hasAutoMinerSessionProof(value) {
  return /\b(?:auto[-\s]?miner|autominer|session|round|epoch|target[-\s]?rpc)\b/i.test(artifactBackedEvidenceText(value));
}

function hasTransactionHealthProof(value) {
  return /\b(?:transaction|tx|nonce|duplicate|stuck[-\s]?pending|pending[-\s]?recovery)\b/i.test(artifactBackedEvidenceText(value));
}
function findSecretLikeValues(value, path = "$") {
  const findings = [];
  if (Array.isArray(value)) {
    value.forEach((entry, index) => findings.push(...findSecretLikeValues(entry, `${path}[${index}]`)));
    return findings;
  }
  if (!isPlainObject(value)) return findings;
  for (const [key, entry] of Object.entries(value)) {
    const childPath = `${path}.${key}`;
    if ((secretKeyPattern.test(key) || (rpcUrlKeyPattern.test(key) && looksLikeUrl(entry))) && typeof entry === "string") {
      const normalized = entry.trim().toLowerCase();
      if (!["", "present", "configured", "redacted", "<redacted>"].includes(normalized)) {
        findings.push(childPath);
      }
    }
    findings.push(...findSecretLikeValues(entry, childPath));
  }
  return findings;
}

function findUnsafeErrorText(value, path = "$") {
  const findings = [];
  if (Array.isArray(value)) {
    value.forEach((entry, index) => findings.push(...findUnsafeErrorText(entry, `${path}[${index}]`)));
    return findings;
  }
  if (!isPlainObject(value)) return findings;
  for (const [key, entry] of Object.entries(value)) {
    if (
      typeof entry === "string" &&
      unsafeDiagnosticKeyPattern.test(key) &&
      unsafeDiagnosticTextPattern.test(entry)
    ) {
      findings.push(`${path}.${key}`);
    }
    findings.push(...findUnsafeErrorText(entry, `${path}.${key}`));
  }
  return findings;
}
function findTemplateLikeValues(value, path = "$") {
  const findings = [];
  if (Array.isArray(value)) {
    value.forEach((entry, index) => findings.push(...findTemplateLikeValues(entry, `${path}[${index}]`)));
    return findings;
  }
  if (typeof value === "string") {
    if (TEMPLATE_VALUE_RE.test(value)) findings.push(path);
    return findings;
  }
  if (!isPlainObject(value)) return findings;
  for (const [key, entry] of Object.entries(value)) {
    findings.push(...findTemplateLikeValues(entry, `${path}.${key}`));
  }
  return findings;
}

function loadAndValidateManifest(path, issues) {
  const absolutePath = resolve(process.cwd(), path);
  if (!existsSync(absolutePath)) return null;
  const manifestStat = regularFileStat(absolutePath);
  if (!manifestStat) {
    issues.push("canary proof manifest must be a file");
    return null;
  }
  if (manifestStat.size > MAX_CANARY_PROOF_MANIFEST_BYTES) {
    issues.push("canary proof manifest is too large to validate safely");
    return null;
  }
  if (strict && /\.draft\.json$/i.test(absolutePath)) {
    issues.push("draft proof manifests are not accepted as launch proof");
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(absolutePath, "utf8"));
  } catch (error) {
    issues.push(`canary proof manifest is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
  if (!isPlainObject(manifest)) {
    issues.push("canary proof manifest must be an object");
    return null;
  }
  const secretFindings = findSecretLikeValues(manifest);
  if (secretFindings.length > 0) {
    issues.push(`secret-like values must be redacted: ${secretFindings.slice(0, 5).join(", ")}`);
  }
  const templateFindings = findTemplateLikeValues(manifest);
  if (templateFindings.length > 0) {
    issues.push(`template placeholder values must be replaced: ${templateFindings.slice(0, 5).join(", ")}`);
  }
  const missingArtifactRefs = findMissingLocalArtifactRefs(manifest);
  if (missingArtifactRefs.length > 0) {
    issues.push(`local canary artifact references must exist: ${missingArtifactRefs.slice(0, 5).join(", ")}`);
  }

  const targetNetwork = isPlainObject(manifest.targetNetwork) ? manifest.targetNetwork : {};
  if (!isPlainObject(manifest.targetNetwork)) issues.push("targetNetwork section is missing");
  if (targetNetwork.realTargetNetwork !== true) issues.push("targetNetwork.realTargetNetwork must be true");
  if (!hasRealText(targetNetwork.network)) issues.push("targetNetwork.network is missing");
  if (hasRealText(targetNetwork.network) && normalizeNetwork(targetNetwork.network) !== profile.network) {
    issues.push(`targetNetwork.network must be ${profile.network} for ${profile.label} canary proof`);
  }
  if (expectedNetwork && hasRealText(targetNetwork.network) && normalizeNetwork(targetNetwork.network) !== normalizeNetwork(expectedNetwork)) {
    issues.push("targetNetwork.network must match configured Linea network");
  }
  const targetChainIdString = positiveIntegerString(targetNetwork.chainId);
  const expectedChainIdString = positiveIntegerString(expectedChainId);
  if (!targetChainIdString) issues.push("targetNetwork.chainId must be a canonical positive decimal integer");
  if (targetChainIdString && targetChainIdString !== String(profile.chainId)) {
    issues.push(`targetNetwork.chainId must be ${profile.chainId} for ${profile.label} canary proof`);
  }
  if (expectedChainId && !expectedChainIdString) {
    issues.push("configured chain id must be a canonical positive decimal integer");
  }
  if (expectedChainIdString && targetChainIdString && targetChainIdString !== expectedChainIdString) {
    issues.push("targetNetwork.chainId must match configured chain id");
  }
  if (!hasRealText(targetNetwork.rpc)) {
    issues.push("targetNetwork.rpc is missing");
  } else if (!hasConcreteRpcLabel(targetNetwork.rpc)) {
    issues.push("targetNetwork.rpc must be a concrete redacted RPC label, not a raw URL or generic placeholder");
  }
  if (!hasRealText(targetNetwork.contractAddress)) issues.push("targetNetwork.contractAddress is missing");
  if (expectedContract && hasRealText(targetNetwork.contractAddress) && normalizeAddress(targetNetwork.contractAddress) !== normalizeAddress(expectedContract)) {
    issues.push("targetNetwork.contractAddress must match configured contract address");
  }
  if (!hasIsoTimestamp(targetNetwork.checkedAt)) {
    issues.push("targetNetwork.checkedAt must be ISO-8601 UTC");
  } else if (!hasNonFutureIsoTimestamp(targetNetwork.checkedAt)) {
    issues.push("targetNetwork.checkedAt must not be in the future");
  }
  if (!hasEvidence(targetNetwork)) issues.push("targetNetwork has no evidence");
  if (hasEvidence(targetNetwork) && !hasTargetNetworkProof(targetNetwork)) {
    issues.push(`targetNetwork evidence must mention target RPC, chain, or ${profile.label} proof`);
  }

  const recovery = isPlainObject(manifest.recovery) ? manifest.recovery : {};
  if (!isPlainObject(manifest.recovery)) issues.push("recovery section is missing");
  const recoveryChecks = ["reload", "reconnect", "tabCloseRestore", "pendingTxRecovery", "routeSwitchOrRemount"];
  for (const check of recoveryChecks) {
    const value = recovery[check];
    if (!isPlainObject(value)) {
      issues.push(`recovery.${check} is missing`);
      continue;
    }
    if (!statusOk(value.status)) issues.push(`recovery.${check}.status must be verified/pass`);
    if (!hasIsoTimestamp(value.checkedAt)) {
      issues.push(`recovery.${check}.checkedAt must be ISO-8601 UTC`);
    } else if (!hasNonFutureIsoTimestamp(value.checkedAt)) {
      issues.push(`recovery.${check}.checkedAt must not be in the future`);
    }
    if (check === "pendingTxRecovery" && !isRealTx(value.txHash)) {
      issues.push("recovery.pendingTxRecovery.txHash must be a real non-zero tx hash");
    }
    if (!hasEvidence(value)) issues.push(`recovery.${check} has no evidence`);
    if (hasEvidence(value) && !hasRecoveryProof(value)) {
      issues.push(`recovery.${check} evidence must mention reload, reconnect, tab-close, pending-tx, remount, or recovery proof`);
    }
  }

  const autoMinerSession = isPlainObject(manifest.autoMinerSession) ? manifest.autoMinerSession : {};
  if (!isPlainObject(manifest.autoMinerSession)) issues.push("autoMinerSession section is missing");
  if (!statusOk(autoMinerSession.status)) issues.push("autoMinerSession.status must be verified/pass");
  if (autoMinerSession.targetRpcConfirmed !== true) issues.push("autoMinerSession.targetRpcConfirmed must be true");
  if (!isPositiveInteger(autoMinerSession.rounds)) issues.push("autoMinerSession.rounds must be a positive integer");
  if (!isPositiveInteger(autoMinerSession.uniqueEpochs)) issues.push("autoMinerSession.uniqueEpochs must be a positive integer");
  const manifestRequiredRoles = normalizeRoleList(autoMinerSession.requiredRoles);
  const manifestSuccessfulRoles = normalizeRoleList(autoMinerSession.successfulRoles);
  const duplicateManifestRequiredRoles = duplicateRoleEntries(autoMinerSession.requiredRoles);
  const duplicateManifestSuccessfulRoles = duplicateRoleEntries(autoMinerSession.successfulRoles);
  const missingManifestRequiredRoles = requiredCanaryRoles.filter((role) => !manifestRequiredRoles.includes(role));
  const missingManifestSuccessfulRoles = requiredCanaryRoles.filter((role) => !manifestSuccessfulRoles.includes(role));
  const unexpectedManifestRequiredRoles = requiredCanaryRoles.length > 0
    ? manifestRequiredRoles.filter((role) => !requiredCanaryRoles.includes(role))
    : [];
  const unexpectedManifestSuccessfulRoles = requiredCanaryRoles.length > 0
    ? manifestSuccessfulRoles.filter((role) => !requiredCanaryRoles.includes(role))
    : [];
  if (missingManifestRequiredRoles.length > 0) {
    issues.push(`autoMinerSession.requiredRoles must include ${missingManifestRequiredRoles.join(",")}`);
  }
  if (missingManifestSuccessfulRoles.length > 0) {
    issues.push(`autoMinerSession.successfulRoles must include ${missingManifestSuccessfulRoles.join(",")}`);
  }
  if (unexpectedManifestRequiredRoles.length > 0) {
    issues.push(`autoMinerSession.requiredRoles must not include unexpected roles ${unexpectedManifestRequiredRoles.join(",")}`);
  }
  if (unexpectedManifestSuccessfulRoles.length > 0) {
    issues.push(`autoMinerSession.successfulRoles must not include unexpected roles ${unexpectedManifestSuccessfulRoles.join(",")}`);
  }
  if (duplicateManifestRequiredRoles.length > 0) {
    issues.push(`autoMinerSession.requiredRoles contains duplicate role entries ${duplicateManifestRequiredRoles.map((entry) => entry.index).slice(0, 5).join(",")}`);
  }
  if (duplicateManifestSuccessfulRoles.length > 0) {
    issues.push(`autoMinerSession.successfulRoles contains duplicate role entries ${duplicateManifestSuccessfulRoles.map((entry) => entry.index).slice(0, 5).join(",")}`);
  }
  if (!hasIsoTimestamp(autoMinerSession.checkedAt)) {
    issues.push("autoMinerSession.checkedAt must be ISO-8601 UTC");
  } else if (!hasNonFutureIsoTimestamp(autoMinerSession.checkedAt)) {
    issues.push("autoMinerSession.checkedAt must not be in the future");
  }
  if (!hasEvidence(autoMinerSession)) issues.push("autoMinerSession has no evidence");
  if (hasEvidence(autoMinerSession) && !hasAutoMinerSessionProof(autoMinerSession)) {
    issues.push("autoMinerSession evidence must mention auto-miner session, rounds, epochs, or target RPC proof");
  }

  const transactionHealth = isPlainObject(manifest.transactionHealth) ? manifest.transactionHealth : {};
  if (!isPlainObject(manifest.transactionHealth)) issues.push("transactionHealth section is missing");
  if (transactionHealth.noDuplicateBets !== true) issues.push("transactionHealth.noDuplicateBets must be true");
  if (transactionHealth.noNonceLoops !== true) issues.push("transactionHealth.noNonceLoops must be true");
  if (transactionHealth.noStuckPending !== true) issues.push("transactionHealth.noStuckPending must be true");
  if (transactionHealth.pendingRecoveryConverged !== true) issues.push("transactionHealth.pendingRecoveryConverged must be true");
  if (txHashList(transactionHealth.txHashes).length === 0) {
    issues.push("transactionHealth.txHashes must include at least one real non-zero tx hash");
  }
  const malformedTransactionHealthTxHashes = malformedTxHashEntries(transactionHealth.txHashes);
  if (malformedTransactionHealthTxHashes.length > 0) {
    issues.push(`transactionHealth.txHashes contains malformed tx hash entries ${malformedTransactionHealthTxHashes.map((entry) => entry.index).slice(0, 5).join(",")}`);
  }
  const duplicateTransactionHealthTxHashes = duplicateTxHashEntries(transactionHealth.txHashes);
  if (duplicateTransactionHealthTxHashes.length > 0) {
    issues.push(`transactionHealth.txHashes contains duplicate tx hash entries ${duplicateTransactionHealthTxHashes.map((entry) => entry.index).slice(0, 5).join(",")}`);
  }
  if (!hasIsoTimestamp(transactionHealth.checkedAt)) {
    issues.push("transactionHealth.checkedAt must be ISO-8601 UTC");
  } else if (!hasNonFutureIsoTimestamp(transactionHealth.checkedAt)) {
    issues.push("transactionHealth.checkedAt must not be in the future");
  }
  if (!hasEvidence(transactionHealth)) issues.push("transactionHealth has no evidence");
  if (hasEvidence(transactionHealth) && !hasTransactionHealthProof(transactionHealth)) {
    issues.push("transactionHealth evidence must mention transaction, tx, nonce, duplicate, stuck pending, or pending recovery proof");
  }

  const sectionArtifactIssues = sharedCanarySectionArtifactIssues({ targetNetwork, recovery, autoMinerSession, transactionHealth });
  if (sectionArtifactIssues.length > 0) {
    issues.push(`canary evidence sections must use distinct local artifact files across ${sectionArtifactIssues.slice(0, 5).join(", ")}`);
  }

  return {
    targetNetwork,
    targetNetworkOk:
      targetNetwork.realTargetNetwork === true &&
      hasRealText(targetNetwork.network) &&
      normalizeNetwork(targetNetwork.network) === profile.network &&
      (!expectedNetwork || normalizeNetwork(targetNetwork.network) === normalizeNetwork(expectedNetwork)) &&
      targetChainIdString === String(profile.chainId) &&
      (!expectedChainId || (expectedChainIdString && targetChainIdString === expectedChainIdString)) &&
      hasConcreteRpcLabel(targetNetwork.rpc) &&
      hasRealText(targetNetwork.contractAddress) &&
      (!expectedContract || normalizeAddress(targetNetwork.contractAddress) === normalizeAddress(expectedContract)) &&
      hasNonFutureIsoTimestamp(targetNetwork.checkedAt) &&
      hasEvidence(targetNetwork) &&
      hasTargetNetworkProof(targetNetwork),
    autoMinerSession,
    transactionHealth,
    recoveryOk: recoveryChecks.every(
      (check) =>
        statusOk(recovery[check]?.status) &&
        hasNonFutureIsoTimestamp(recovery[check]?.checkedAt) &&
        (check !== "pendingTxRecovery" || isRealTx(recovery[check]?.txHash)) &&
        hasEvidence(recovery[check]) &&
        hasRecoveryProof(recovery[check]),
    ),
    autoMinerSessionOk:
      statusOk(autoMinerSession.status) &&
      autoMinerSession.targetRpcConfirmed === true &&
      isPositiveInteger(autoMinerSession.rounds) &&
      isPositiveInteger(autoMinerSession.uniqueEpochs) &&
      missingManifestRequiredRoles.length === 0 &&
      missingManifestSuccessfulRoles.length === 0 &&
      unexpectedManifestRequiredRoles.length === 0 &&
      unexpectedManifestSuccessfulRoles.length === 0 &&
      duplicateManifestRequiredRoles.length === 0 &&
      duplicateManifestSuccessfulRoles.length === 0 &&
      hasNonFutureIsoTimestamp(autoMinerSession.checkedAt) &&
      hasEvidence(autoMinerSession) &&
      hasAutoMinerSessionProof(autoMinerSession),
    transactionHealthOk:
      transactionHealth.noDuplicateBets === true &&
      transactionHealth.noNonceLoops === true &&
      transactionHealth.noStuckPending === true &&
      transactionHealth.pendingRecoveryConverged === true &&
      txHashList(transactionHealth.txHashes).length > 0 &&
      malformedTransactionHealthTxHashes.length === 0 &&
      duplicateTransactionHealthTxHashes.length === 0 &&
      hasNonFutureIsoTimestamp(transactionHealth.checkedAt) &&
      hasEvidence(transactionHealth) &&
      hasTransactionHealthProof(transactionHealth),
  };
}

function sharedCanarySectionArtifactIssues(manifest) {
  const sections = [
    ["targetNetwork", manifest.targetNetwork],
    ["recovery", manifest.recovery],
    ["autoMinerSession", manifest.autoMinerSession],
    ["transactionHealth", manifest.transactionHealth],
  ].map(([name, value]) => [name, normalizedArtifactPathSet(value)]);
  const findings = [];
  for (let i = 0; i < sections.length; i += 1) {
    for (let j = i + 1; j < sections.length; j += 1) {
      const [leftName, leftPaths] = sections[i];
      const [rightName, rightPaths] = sections[j];
      for (const artifactPath of leftPaths) {
        if (rightPaths.has(artifactPath)) findings.push(`${leftName} and ${rightName}`);
      }
    }
  }
  return [...new Set(findings)];
}

function parsePositiveInteger(raw, fallback) {
  const parsed = parseCanonicalPositiveInteger(raw);
  return parsed ?? fallback;
}

function isPositiveInteger(raw) {
  return parseCanonicalPositiveInteger(raw) !== null;
}

function positiveIntegerString(raw) {
  return isPositiveInteger(raw) ? String(raw).trim() : "";
}

function positiveIntegerValue(raw) {
  return parseCanonicalPositiveInteger(raw);
}

function isNonNegativeInteger(raw) {
  return parseCanonicalNonNegativeInteger(raw) !== null;
}

function nonceValue(raw) {
  return parseCanonicalNonNegativeInteger(raw) ?? Number.NaN;
}

function nonNegativeValue(raw) {
  return parseCanonicalNonNegativeInteger(raw);
}

function hasCanonicalNonceEvidence(event) {
  return isNonNegativeInteger(event?.noncePending) && isNonNegativeInteger(event?.nonceLatest);
}

function unique(values) {
  return [...new Set(values)].sort(compareCanonicalIntegerText);
}

function parseCanonicalPositiveInteger(raw) {
  const text = String(raw ?? "").trim();
  if (!CANONICAL_POSITIVE_INTEGER_RE.test(text)) return null;
  const parsed = BigInt(text);
  if (parsed > MAX_SAFE_INTEGER_BIGINT) return null;
  return Number(parsed);
}

function parseCanonicalNonNegativeInteger(raw) {
  const text = String(raw ?? "").trim();
  if (!CANONICAL_NON_NEGATIVE_INTEGER_RE.test(text)) return null;
  const parsed = BigInt(text);
  if (parsed > MAX_SAFE_INTEGER_BIGINT) return null;
  return Number(parsed);
}

function compareCanonicalIntegerText(left, right) {
  if (left.length !== right.length) return left.length - right.length;
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function countBy(rows, key) {
  const counts = {};
  for (const row of rows) {
    const value = row[key] ?? "";
    counts[value] = (counts[value] ?? 0) + 1;
  }
  return counts;
}

function formatCounts(counts) {
  return Object.entries(counts)
    .filter(([key]) => key)
    .map(([key, value]) => `${safeCountKey(key)}:${value}`)
    .join(", ");
}

function safeCountKey(value) {
  const text = String(value ?? "").trim();
  if (/^[A-Za-z0-9_-]{1,48}$/.test(text)) return text;
  return "unsafe-token";
}

function summarizeV10GasMatrix(events) {
  const values = new Map();
  for (const event of events) {
    const key = v10GasCase(event);
    const gasUsed = gasValue(event.gasUsed);
    if (!key || gasUsed == null) continue;
    const current = values.get(key) ?? [];
    current.push(gasUsed);
    values.set(key, current);
  }
  return new Map([...values].map(([key, gas]) => [key, { count: gas.length, gas: stats(gas) }]));
}

function v10GasCase(event) {
  const tiles = parseBetTiles(event.tiles);
  if (tiles.length === 0) return "";
  const sorted = [...new Set(tiles)].sort((a, b) => a - b);
  const tileCount = tileCountValue(event.tileCount);
  if (sorted.length !== tiles.length || tileCount !== sorted.length) return "";
  if (sorted.length === 1) return "1";
  if (sorted.length === 25 && sorted.every((tile, index) => tile === index + 1)) return "25";
  if (sorted.length !== 3 && sorted.length !== 5) return "";
  const contiguous = sorted.every((tile, index) => index === 0 || tile === sorted[index - 1] + 1);
  return `${sorted.length}-${contiguous ? "contiguous" : "sparse"}`;
}

function parseBetTiles(value) {
  if (!Array.isArray(value)) return [];
  const tiles = [];
  for (const tile of value) {
    const parsed = parseCanonicalPositiveInteger(tile);
    if (parsed == null || parsed < 1 || parsed > 25) return [];
    tiles.push(parsed);
  }
  return tiles;
}

function tileCountValue(value) {
  const parsed = parseCanonicalPositiveInteger(value);
  if (parsed == null) return null;
  return parsed >= 1 && parsed <= 25 ? parsed : null;
}

function gasValue(value) {
  return nonNegativeValue(value);
}

function hasMalformedV10GasMatrixEvidence(event) {
  const hasMatrixShape = event?.tiles !== undefined || event?.tileCount !== undefined || event?.gasUsed !== undefined;
  if (!hasMatrixShape) return false;
  return v10GasCase(event) === "" || gasValue(event.gasUsed) == null;
}

function hasMalformedSuccessfulTxMetricEvidence(event) {
  return (
    (event?.durationMs !== undefined && !isNonNegativeInteger(event.durationMs)) ||
    (event?.gasUsed !== undefined && !isNonNegativeInteger(event.gasUsed)) ||
    (event?.effectiveGasPrice !== undefined && !isNonNegativeInteger(event.effectiveGasPrice)) ||
    (event?.blockNumber !== undefined && !isNonNegativeInteger(event.blockNumber))
  );
}

function stats(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return { p50: "n/a", p95: "n/a", max: "n/a" };
  return {
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    max: sorted.at(-1),
  };
}

function trend(events, field) {
  const values = events.map((event) => nonNegativeValue(event[field])).filter(Number.isFinite);
  if (values.length === 0) return null;
  return { first: values[0], max: Math.max(...values), delta: values.at(-1) - values[0] };
}

function formatTrend(value) {
  return value ? `${value.first} / ${value.max} / ${value.delta}` : "n/a / n/a / n/a";
}

function elapsedRunMs(events) {
  const timestamps = events
    .map((event) => isoTimestampMs(event.timestamp))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  if (timestamps.length === 0) return null;
  return timestamps.at(-1) - timestamps[0];
}

function percentile(sorted, value) {
  return sorted[Math.floor((sorted.length - 1) * value)];
}

function findDuplicateBetKeys(bets) {
  const seen = new Map();
  const duplicateKeys = new Set();
  for (const event of bets) {
    const role = event.role ?? "";
    const epoch = positiveIntegerString(event.epoch);
    if (!epoch) continue;
    const tiles = parseBetTiles(event.tiles);
    if (tiles.length === 0) continue;
    const signature = repeatBetSignature(event);
    for (const tile of tiles) {
      const key = `${role}|${epoch}|${tile}`;
      const prior = seen.get(key);
      if (!prior) {
        if (event.repeat === true) duplicateKeys.add(key);
        else seen.set(key, { repeated: false, signature });
        continue;
      }
      if (event.repeat === true && !prior.repeated && prior.signature === signature) {
        prior.repeated = true;
        continue;
      }
      duplicateKeys.add(key);
    }
  }
  return [...duplicateKeys].sort();
}

function findDuplicateRoleEpochKeys(bets) {
  const seen = new Map();
  const duplicateKeys = new Set();
  for (const event of bets) {
    const role = normalizeRole(event.role);
    const epoch = positiveIntegerString(event.epoch);
    if (!role || !epoch) continue;
    const chainId = positiveIntegerString(event.chainId) || "chain-missing";
    const contract = normalizeAddress(event.contractAddress) || "contract-missing";
    const key = `${role}|${chainId}|${contract}|${epoch}`;
    const signature = repeatBetSignature(event);
    const prior = seen.get(key);
    if (!prior) {
      if (event.repeat === true) duplicateKeys.add(key);
      else seen.set(key, { repeated: false, signature });
      continue;
    }
    if (event.repeat === true && !prior.repeated && prior.signature === signature) {
      prior.repeated = true;
      continue;
    }
    duplicateKeys.add(key);
  }
  return [...duplicateKeys].sort();
}

function repeatBetSignature(event) {
  const tiles = parseBetTiles(event.tiles).sort((a, b) => a - b).join(",");
  const amounts = Array.isArray(event.amounts) ? event.amounts.map(String).join(",") : "";
  return [event.role, event.epoch, event.round, event.mode, tiles, event.amount, amounts, event.totalAmount].join("|");
}

function findDuplicateTxHashes(events) {
  const seen = new Set();
  const duplicateHashes = new Set();
  for (const event of events) {
    const hash = String(eventTxHash(event) ?? "").trim().toLowerCase();
    if (!isRealTx(hash)) continue;
    if (seen.has(hash)) duplicateHashes.add(hash);
    seen.add(hash);
  }
  return [...duplicateHashes].sort();
}

function findDuplicateNonceKeys(events) {
  const seen = new Set();
  const duplicateKeys = new Set();
  for (const event of events) {
    if (!hasCanonicalNonceEvidence(event)) continue;
    const role = normalizeRole(event.role);
    if (!role) continue;
    const chainId = positiveIntegerString(event.chainId) || "chain-missing";
    const contract = normalizeAddress(event.contractAddress) || "contract-missing";
    const nonceLatest = String(event.nonceLatest).trim();
    const noncePending = String(event.noncePending).trim();
    const key = `${role}|${chainId}|${contract}|${nonceLatest}|${noncePending}`;
    if (seen.has(key)) duplicateKeys.add(key);
    seen.add(key);
  }
  return [...duplicateKeys].sort();
}

function hasPreviewActionTransactionEvidence(event) {
  if (!isPlainObject(event)) return false;
  if (
    event.signatureRequested === true
    || event.transactionSent === true
    || event.walletClientCreated === true
    || event.contractWriteSubmitted === true
  ) return true;
  return [
    "effectiveGasPrice",
    "gasEstimate",
    "gasLimit",
    "gasUsed",
    "hash",
    "networkFeeWei",
    "receipt",
    "transactionHash",
    "txHash",
    "txStatus",
  ].some((key) => Object.hasOwn(event, key));
}

function evaluateCanaryAdmission({
  events,
  required,
  profileKey,
  targetNetwork,
  targetChainId,
  targetContractAddress,
  requiredRoles,
  expectedRunId,
  expectedExecution = "live",
}) {
  const admissionIndexes = [];
  for (let index = 0; index < events.length; index += 1) {
    if (events[index].mode === "admission") admissionIndexes.push(index);
  }
  if (!required && admissionIndexes.length === 0) return { status: "not required", failures: [] };

  const failures = [];
  if (admissionIndexes.length !== 1) {
    failures.push(`canonical canary admission count ${admissionIndexes.length} != 1`);
    return { status: "invalid", failures };
  }

  const admissionIndex = admissionIndexes[0];
  if (admissionIndex !== 0) failures.push("canonical canary admission must be the first event");
  const event = events[admissionIndex];
  const admission = event.admission;
  if (!isPlainObject(admission)) {
    failures.push("canonical canary admission payload is missing");
    return { status: "invalid", failures };
  }

  const expectedAdmissionKeys = [
    "schema", "runId", "execution", "profile", "network", "chainId", "contractAddress", "contractDeployBlock",
    "runtimeSha256", "manifestSha256", "canonicalProvenanceVerified", "previewSha256", "walletSetSha256",
    "canaryPlanSha256", "selectedRoles", "roleCaps",
    ...(admission.schema === 2 ? ["deploymentManifestSha256", "sourceArtifactGitSha"] : []),
  ].sort();
  const actualAdmissionKeys = Object.keys(admission).sort();
  if (JSON.stringify(actualAdmissionKeys) !== JSON.stringify(expectedAdmissionKeys)) {
    failures.push("canonical canary admission has an unexpected schema");
  }
  if (admission.schema !== 1 && admission.schema !== 2) failures.push("canonical canary admission schema must be 1 or 2");
  if (requireV10DeploymentManifest && admission.schema !== 2) failures.push("V11 deployment manifest requires canonical admission schema 2");
  if (typeof admission.runId !== "string" || !ADMISSION_RUN_ID_RE.test(admission.runId)) {
    failures.push("canonical canary admission runId is invalid");
  }
  if (expectedRunId && !ADMISSION_RUN_ID_RE.test(expectedRunId)) {
    failures.push("expected canary admission runId is invalid");
  } else if (expectedRunId && admission.runId !== expectedRunId) {
    failures.push("canonical canary admission runId does not match the expected supervisor run");
  }
  if (admission.execution !== "live" && admission.execution !== "dry-run") {
    failures.push("canonical canary admission execution is invalid");
  }
  if (required && admission.execution !== expectedExecution) {
    failures.push(
      expectedExecution === "dry-run"
        ? "canonical canary admission execution must be dry-run for Preview proof"
        : "canonical canary admission execution must be live for strict proof",
    );
  }
  if (!["v10-matrix", "v11-matrix", "managed-soak"].includes(admission.profile)) {
    failures.push("canonical canary admission profile is invalid");
  }
  if (profileKey === "v11-matrix" && !["v10-matrix", "v11-matrix"].includes(admission.profile)) {
    failures.push("canonical canary admission profile must be v11-matrix");
  }
  if (normalizeNetwork(admission.network) !== normalizeNetwork(targetNetwork)) {
    failures.push("canonical canary admission network does not match target");
  }
  if (!Number.isSafeInteger(admission.chainId) || admission.chainId <= 0 || String(admission.chainId) !== positiveIntegerString(targetChainId)) {
    failures.push("canonical canary admission chainId does not match target");
  }
  const normalizedAdmissionContract = normalizeAddress(admission.contractAddress);
  if (!normalizedAdmissionContract || admission.contractAddress !== normalizedAdmissionContract) {
    failures.push("canonical canary admission contractAddress must be lower-case address");
  }
  if (normalizeAddress(targetContractAddress) && normalizedAdmissionContract !== normalizeAddress(targetContractAddress)) {
    failures.push("canonical canary admission contractAddress does not match target");
  }
  if (!canonicalWei(admission.contractDeployBlock, { allowZero: true })) {
    failures.push("canonical canary admission contractDeployBlock is invalid");
  }
  for (const key of ["runtimeSha256", "manifestSha256", "walletSetSha256", "canaryPlanSha256"]) {
    if (typeof admission[key] !== "string" || !SHA256_HEX_RE.test(admission[key])) {
      failures.push(`canonical canary admission ${key} is invalid`);
    }
  }
  if (admission.canonicalProvenanceVerified !== true) {
    failures.push("canonical canary admission canonicalProvenanceVerified must be true");
  }
  if (admission.execution === "live") {
    const previewOptionalForManagedSoak =
      admission.profile === "managed-soak" && admission.previewSha256 === null;
    if (
      !previewOptionalForManagedSoak &&
      (typeof admission.previewSha256 !== "string" || !SHA256_HEX_RE.test(admission.previewSha256))
    ) {
      failures.push("canonical live admission previewSha256 is invalid");
    }
  }
  if (admission.execution === "dry-run" && admission.previewSha256 !== null) {
    failures.push("canonical dry-run admission previewSha256 must be null");
  }

  if (requireV10DeploymentManifest) {
    let deploymentManifest;
    try {
      deploymentManifest = verifyActiveSepoliaDeploymentManifest({
        contractAddress: normalizedAdmissionContract,
        verifyGitArtifact: false,
      });
    } catch (error) {
      failures.push(`canonical V11 deployment manifest is unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (deploymentManifest) {
      if (admission.deploymentManifestSha256 !== deploymentManifest.deploymentManifestSha256) failures.push("canonical canary admission deployment manifest SHA-256 does not match current V10 manifest");
      if (admission.sourceArtifactGitSha !== deploymentManifest.sourceArtifactGitSha) failures.push("canonical canary admission deployment artifact Git SHA does not match current V10 manifest");
      if (normalizedAdmissionContract !== deploymentManifest.contractAddress || admission.contractDeployBlock !== deploymentManifest.deployBlock) failures.push("canonical canary admission target does not match current V10 deployment manifest");
      if (admission.runtimeSha256 !== deploymentManifest.normalizedExecutableRuntimeSha256 || admission.manifestSha256 !== deploymentManifest.compilationManifestSha256) failures.push("canonical canary admission runtime provenance does not match current V10 deployment manifest");
    }
  }

  const selectedRoles = canonicalAdmissionRoles(admission.selectedRoles);
  if (!selectedRoles) {
    failures.push("canonical canary admission selectedRoles are invalid");
  } else {
    const missingRoles = requiredRoles.filter((role) => !selectedRoles.includes(role));
    if (missingRoles.length > 0) failures.push(`canonical canary admission roles missing: ${missingRoles.join(",")}`);
  }
  const roleCaps = canonicalAdmissionRoleCaps(admission.roleCaps, selectedRoles);
  if (!roleCaps) failures.push("canonical canary admission roleCaps are invalid");

  const canonicalPayload = canonicalAdmissionPayload(admission);
  const calculatedSha = createHash("sha256").update(canonicalPayload, "utf8").digest("hex");
  if (typeof event.admissionSha256 !== "string" || !SHA256_HEX_RE.test(event.admissionSha256) || event.admissionSha256 !== calculatedSha) {
    failures.push("canonical canary admission SHA-256 does not match payload");
  }
  validateCanaryAdmissionEnvelope(event, admission, normalizedAdmissionContract, failures);

  // Once the canonical admission is written, every subsequent run record is
  // part of this evidence set. Do not leave health, timing, or failed-action
  // records replayable under another wallet set simply because they do not
  // move funds themselves.
  const relevantEvents = events
    .map((item, index) => ({ item, index }))
    .filter(({ index }) => index > admissionIndex);
  const capByRole = roleCaps ? new Map(roleCaps.map((cap) => [cap.role, cap])) : new Map();
  const spentByRole = new Map();
  const runtimeIdentityPreflights = [];
  const runtimeIdentityPreflightIndexes = [];
  const walletPreflightsByRole = new Map();
  const walletPreflightIndexesByRole = new Map();
  const approvalsByRole = new Map();
  const approvalIndexesByRole = new Map();
  const betIndexesByRole = new Map();
  const resolveIndexes = [];
  for (const { item, index } of relevantEvents) {
    const label = `round=${item.round ?? "n/a"} mode=${item.mode ?? "n/a"}`;
    if (index <= admissionIndex || item.admissionSha256 !== calculatedSha) {
      failures.push(`canary action is not bound to canonical admission (${label})`);
      continue;
    }
    if (item.runId !== admission.runId) {
      failures.push(`canary action runId does not match canonical admission (${label})`);
    }
    if (item.walletSetSha256 !== admission.walletSetSha256) {
      failures.push(`canary action wallet set does not match canonical admission (${label})`);
    }
    if (
      normalizeNetwork(item.network) !== normalizeNetwork(admission.network)
      || positiveIntegerString(item.chainId) !== String(admission.chainId)
      || normalizeAddress(item.contractAddress) !== normalizedAdmissionContract
    ) {
      failures.push(`canary action target does not match canonical admission (${label})`);
    }
    const role = normalizeRole(item.role);
    const exactRole = role && item.role === role ? role : "";
    const selectedRole = Boolean(exactRole && capByRole.has(exactRole));
    const resolverOrSelectedRole = exactRole === "RESOLVER" || selectedRole;
    switch (item.mode) {
      case "preflight": {
        if (exactRole === "SYSTEM") {
          validateCanaryControlActionShape(item, label, failures, { allowRuntimeIdentity: true });
          if (!hasExactRuntimeIdentityShape(item.runtimeIdentity)) {
            failures.push("canary runtime identity preflight shape is invalid (" + label + ")");
            break;
          }
          runtimeIdentityPreflights.push(item);
          runtimeIdentityPreflightIndexes.push(index);
          validateRuntimeIdentityBinding(item, admission, failures);
          break;
        }
        if (!selectedRole) {
          failures.push("canary wallet preflight role is not admitted (" + label + ")");
          break;
        }
        if (item.amount !== "0" || Object.hasOwn(item, "runtimeIdentity")) {
          failures.push("canary wallet preflight shape is invalid (" + label + ")");
        }
        const preflights = walletPreflightsByRole.get(exactRole) ?? [];
        preflights.push(item);
        walletPreflightsByRole.set(exactRole, preflights);
        const preflightIndexes = walletPreflightIndexesByRole.get(exactRole) ?? [];
        preflightIndexes.push(index);
        walletPreflightIndexesByRole.set(exactRole, preflightIndexes);
        const cap = capByRole.get(exactRole);
        const allowanceWei = canonicalWei(item.allowanceWei, { allowZero: true });
        const allowanceCapWei = canonicalWei(item.allowanceCapWei, { allowZero: true });
        if (allowanceWei == null || allowanceCapWei == null) {
          failures.push("canary preflight allowance evidence is invalid (" + label + ")");
        } else {
          if (allowanceCapWei !== cap.allowanceCapWei) failures.push("canary preflight allowance cap does not match admission (" + label + ")");
          if (BigInt(allowanceWei) > BigInt(cap.allowanceCapWei)) failures.push("canary preflight allowance exceeds admission cap (" + label + ")");
          if (item.allowanceWithinRunCap !== (BigInt(allowanceWei) <= BigInt(allowanceCapWei))) {
            failures.push("canary preflight allowance boundary does not match evidence (" + label + ")");
          }
        }
        if (item.allowanceWithinRunCap !== true && item.allowanceWithinRunCap !== false) {
          failures.push("canary preflight allowance boundary is missing (" + label + ")");
        }
        break;
      }
      case "diagnostic":
        if (exactRole !== "SYSTEM" || item.sampleKind !== "health") {
          failures.push("canary diagnostic role or shape is not allowed (" + label + ")");
        } else {
          validateCanaryControlActionShape(item, label, failures);
        }
        break;
      case "summary":
        if (exactRole !== "SYSTEM") {
          failures.push("canary summary role is not allowed (" + label + ")");
        } else {
          validateCanaryControlActionShape(item, label, failures);
        }
        break;
      case "epoch-wait":
        if (exactRole !== "RESOLVER") {
          failures.push("canary epoch-wait role is not allowed (" + label + ")");
        } else {
          validateCanaryControlActionShape(item, label, failures, { requireResolverEpoch: true });
        }
        break;
      case "resolver-candidate":
        if (!resolverOrSelectedRole) {
          failures.push("canary resolver-candidate role is not admitted (" + label + ")");
        } else {
          validateCanaryControlActionShape(item, label, failures, { requireResolverEpoch: true });
        }
        break;
      case "resolve":
        if (!resolverOrSelectedRole) {
          failures.push("canary resolve role is not admitted (" + label + ")");
        } else {
          validateCanaryControlActionShape(item, label, failures, {
            allowTransactionEvidence: true,
            requireResolverEpoch: true,
          });
          // Resolve is a separately admitted state change outside the ERC20 role caps.
          if (item.ok === true && item.txStatus !== "success") {
            failures.push("successful canary resolve tx status is invalid (" + label + ")");
          }
          resolveIndexes.push(index);
          if (item.ok === true && !hasCanonicalProducerTxHash(item)) {
            failures.push("successful canary resolve tx hash is invalid (" + label + ")");
          }
          if (item.ok === true && !hasCanonicalResolveReceiptMetrics(item)) {
            failures.push("successful canary resolve receipt metrics are invalid (" + label + ")");
          }
          if (item.ok === true && item.resolverFallbackUsed !== (exactRole !== "RESOLVER")) {
            failures.push("successful canary resolve fallback binding is invalid (" + label + ")");
          }
        }
        break;
      case "approve": {
        if (!selectedRole) {
          failures.push("canary approval role is not admitted (" + label + ")");
          break;
        }
        const approvals = approvalsByRole.get(exactRole) ?? [];
        approvals.push(item);
        approvalsByRole.set(exactRole, approvals);
        const approvalIndexes = approvalIndexesByRole.get(exactRole) ?? [];
        approvalIndexes.push(index);
        approvalIndexesByRole.set(exactRole, approvalIndexes);
        break;
      }
      case "single":
      case "bitmap":
      case "sameAmount":
      case "arrays":
        if (!selectedRole) {
          failures.push("canary bet role is not admitted (" + label + ")");
          break;
        }
        if (!isBetEvent(item)) {
          failures.push("canary bet shape is invalid (" + label + ")");
          break;
        }
        const betIndexes = betIndexesByRole.get(exactRole) ?? [];
        betIndexes.push(index);
        betIndexesByRole.set(exactRole, betIndexes);
        if (item.ok === true && item.txStatus === "success") {
          if (!hasCanonicalProducerTxHash(item)) {
            failures.push("successful canary bet tx hash is invalid (" + label + ")");
          }
          const spend = canonicalWei(item.totalAmountWei, { allowZero: false });
          if (spend == null) {
            failures.push("successful canary bet spend is invalid (" + label + ")");
          } else {
            const next = (spentByRole.get(exactRole) ?? 0n) + BigInt(spend);
            spentByRole.set(exactRole, next);
            if (next > BigInt(capByRole.get(exactRole).spendCapWei)) {
              failures.push("successful canary spend exceeds admission cap (" + label + ")");
            }
          }
        }
        break;
      default:
        failures.push("unsupported canary action mode (" + label + ")");
    }
  }

  if (runtimeIdentityPreflights.length !== 1) {
    failures.push(`canonical admission runtime identity preflight count ${runtimeIdentityPreflights.length} != 1`);
  }
  for (const [role, cap] of capByRole) {
    const preflights = walletPreflightsByRole.get(role) ?? [];
    if (preflights.length !== 1) {
      failures.push(`canonical admission wallet preflight count for ${role} ${preflights.length} != 1`);
      continue;
    }
    const preflight = preflights[0];
    if (preflight.ok !== true) failures.push(`canonical admission wallet preflight failed for ${role}`);
    if (preflight.allowanceWithinRunCap !== true) failures.push(`canonical admission wallet preflight exceeds allowance cap for ${role}`);
    if (preflight.participant !== true) failures.push(`canonical admission wallet preflight participation is missing for ${role}`);
    if (canonicalWei(preflight.totalAmountWei, { allowZero: true }) !== cap.spendCapWei) {
      failures.push(`canonical admission wallet preflight spend cap does not match admission for ${role}`);
    }
    if (typeof preflight.approvalRequired !== "boolean") {
      failures.push(`canonical admission wallet preflight approval requirement is missing for ${role}`);
      continue;
    }
    const approvals = approvalsByRole.get(role) ?? [];
    if (expectedExecution === "dry-run") {
      if (approvals.length !== 0) failures.push(`canonical dry-run approval evidence for ${role} must be absent`);
      continue;
    }
    if (!preflight.approvalRequired && approvals.length !== 0) {
      failures.push(`unexpected canary approval evidence for ${role}`);
    }
    if (!preflight.approvalRequired && preflight.allowanceWei !== cap.allowanceCapWei) {
      failures.push(`canonical admission wallet preflight allowance is not the exact cap for ${role}`);
    }
    if (preflight.approvalRequired) {
      if (approvals.length !== 1) {
        failures.push(`canonical admission approval count for ${role} ${approvals.length} != 1`);
        continue;
      }
      const approval = approvals[0];
      const approvalAllowance = canonicalWei(approval.allowanceWei, { allowZero: true });
      const approvalCap = canonicalWei(approval.allowanceCapWei, { allowZero: true });
      if (
        approval.ok !== true
        || approval.txStatus !== "success"
        || !hasCanonicalProducerTxHash(approval)
        || approval.round !== -1
        || approval.allowanceWithinRunCap !== true
      ) {
        failures.push(`canonical admission approval receipt is invalid for ${role}`);
      }
      if (approvalAllowance !== cap.allowanceCapWei || approvalCap !== cap.allowanceCapWei) {
        failures.push(`canonical admission approval allowance does not match cap for ${role}`);
      }
    }
  }

  validateCanaryAdmissionActionOrdering({
    betIndexesByRole,
    capByRole,
    failures,
    approvalIndexesByRole,
    runtimeIdentityPreflightIndexes,
    resolveIndexes,
    walletPreflightIndexesByRole,
    walletPreflightsByRole,
  });
  if (expectedExecution === "live") validateCanarySummaryLifecycle({ events, relevantEvents, failures });
  if (profileKey === "v11-matrix") validateV10MatrixRepeatPairs(relevantEvents, failures);

  return { status: failures.length === 0 ? "checked" : "invalid", failures: [...new Set(failures)].sort() };
}

function validateV10MatrixRepeatPairs(relevantEvents, failures) {
  const successfulBetsByRound = new Map();
  for (const { item } of relevantEvents) {
    if (!isBetEvent(item) || item.ok !== true || item.txStatus !== "success") continue;
    const roundBets = successfulBetsByRound.get(item.round) ?? [];
    roundBets.push(item);
    successfulBetsByRound.set(item.round, roundBets);
  }
  for (const [round, roundBets] of successfulBetsByRound) {
    const primary = roundBets.filter((item) => item.repeat === false);
    const repeat = roundBets.filter((item) => item.repeat === true);
    if (
      roundBets.length !== 2
      || primary.length !== 1
      || repeat.length !== 1
      || repeatBetSignature(primary[0]) !== repeatBetSignature(repeat[0])
    ) {
      failures.push(`canonical V11 matrix requires one exact primary/repeat pair for round ${round}`);
    }
  }
}

function validateCanaryAdmissionActionOrdering({
  betIndexesByRole,
  capByRole,
  failures,
  approvalIndexesByRole,
  runtimeIdentityPreflightIndexes,
  resolveIndexes,
  walletPreflightIndexesByRole,
  walletPreflightsByRole,
}) {
  const runtimePreflightIndex = runtimeIdentityPreflightIndexes.length === 1
    ? runtimeIdentityPreflightIndexes[0]
    : null;
  const walletPreflightIndexes = [...walletPreflightIndexesByRole.values()].flat();
  const approvalIndexes = [...approvalIndexesByRole.values()].flat();
  const betIndexes = [...betIndexesByRole.values()].flat();
  const monetaryIndexes = [...approvalIndexes, ...betIndexes];

  if (
    runtimePreflightIndex != null
    && walletPreflightIndexes.some((index) => index <= runtimePreflightIndex)
  ) {
    failures.push("canonical admission runtime identity preflight must precede wallet preflights");
  }
  if (
    runtimePreflightIndex != null
    && betIndexes.some((index) => index <= runtimePreflightIndex)
  ) {
    failures.push("canonical admission runtime identity preflight must precede bets");
  }
  if (
    runtimePreflightIndex != null
    && resolveIndexes.some((index) => index <= runtimePreflightIndex)
  ) {
    failures.push("canonical admission runtime identity preflight must precede resolves");
  }
  if (resolveIndexes.length > 0) {
    const firstResolveIndex = Math.min(...resolveIndexes);
    if (walletPreflightIndexes.some((index) => index >= firstResolveIndex)) {
      failures.push("canonical admission wallet preflights must precede resolves");
    }
  }
  if (monetaryIndexes.length > 0) {
    const firstMonetaryIndex = Math.min(...monetaryIndexes);
    if (walletPreflightIndexes.some((index) => index >= firstMonetaryIndex)) {
      failures.push("canonical admission wallet preflights must precede monetary actions");
    }
  }

  const requiredApprovalIndexes = [];
  for (const role of capByRole.keys()) {
    const preflight = (walletPreflightsByRole.get(role) ?? [])[0];
    if (preflight?.approvalRequired !== true) continue;
    const roleApprovalIndexes = approvalIndexesByRole.get(role) ?? [];
    if (roleApprovalIndexes.length === 1) requiredApprovalIndexes.push(roleApprovalIndexes[0]);
  }
  if (requiredApprovalIndexes.length > 0) {
    const latestRequiredApprovalIndex = Math.max(...requiredApprovalIndexes);
    if (betIndexes.some((index) => index <= latestRequiredApprovalIndex)) {
      failures.push("canonical admission required approvals must precede bets");
    }
    if (resolveIndexes.some((index) => index <= latestRequiredApprovalIndex)) {
      failures.push("canonical admission required approvals must precede resolves");
    }
  }
  for (const role of capByRole.keys()) {
    const preflightIndexes = walletPreflightIndexesByRole.get(role) ?? [];
    const roleBetIndexes = betIndexesByRole.get(role) ?? [];
    if (preflightIndexes.length !== 1) continue;
    const preflightIndex = preflightIndexes[0];
    if (roleBetIndexes.some((index) => index <= preflightIndex)) {
      failures.push(`canonical admission wallet preflight must precede bets for ${role}`);
    }
    const preflight = (walletPreflightsByRole.get(role) ?? [])[0];
    if (preflight?.approvalRequired !== true) continue;
    const roleApprovalIndexes = approvalIndexesByRole.get(role) ?? [];
    if (roleApprovalIndexes.length !== 1) continue;
    const approvalIndex = roleApprovalIndexes[0];
    if (approvalIndex <= preflightIndex) {
      failures.push(`canonical admission approval must follow wallet preflight for ${role}`);
    }
    if (roleBetIndexes.some((index) => index <= approvalIndex)) {
      failures.push(`canonical admission approval must precede bets for ${role}`);
    }
    if (resolveIndexes.some((index) => index <= approvalIndex)) {
      failures.push(`canonical admission approval must precede resolves for ${role}`);
    }
  }
}

function validateCanarySummaryLifecycle({ events, relevantEvents, failures }) {
  const summaries = relevantEvents.filter(({ item }) => item.mode === "summary");
  if (summaries.length !== 1) {
    failures.push(`canonical canary summary count ${summaries.length} != 1`);
    return;
  }
  const [{ item: summary, index: summaryIndex }] = summaries;
  if (summaryIndex !== events.length - 1) {
    failures.push("canonical canary summary must be terminal");
  }
  const successes = summary.successes;
  const failureCount = summary.failures;
  const targetRounds = summary.targetRounds;
  if (
    !Number.isSafeInteger(successes)
    || successes < 0
    || !Number.isSafeInteger(failureCount)
    || failureCount < 0
    || !Number.isSafeInteger(targetRounds)
    || targetRounds <= 0
    || targetRounds > 10_000
    || summary.round !== targetRounds
    || summary.ok !== (failureCount === 0)
    || !hasIsoTimestamp(summary.timestamp)
  ) {
    failures.push("canonical canary summary is invalid");
    return;
  }
  const observedBets = relevantEvents
    .map(({ item }) => item)
    .filter(isBetEvent);
  const observedSuccessfulBets = observedBets.filter((item) => item.ok === true && item.txStatus === "success");
  const observedFailedBets = observedBets.filter((item) => item.ok !== true || item.txStatus !== "success");
  const observedRounds = new Set(observedBets.map((item) => item.round));
  if (
    successes !== observedSuccessfulBets.length
    || failureCount !== observedFailedBets.length
    || successes + failureCount < targetRounds
  ) {
    failures.push("canonical canary summary outcomes do not match observed bets");
  }
  if (
    observedRounds.size !== targetRounds
    || [...observedRounds].some((round) => !Number.isInteger(round) || round < 0 || round >= targetRounds)
  ) {
    failures.push("canonical canary summary targetRounds do not match observed bet rounds");
  }
}

function isBetEvent(event) {
  return Number.isInteger(event.round) && event.round >= 0 && BET_MODES.has(event.mode);
}

function validateCanaryControlActionShape(event, label, failures, {
  allowRuntimeIdentity = false,
  allowTransactionEvidence = false,
  requireResolverEpoch = false,
} = {}) {
  validateCanaryControlFieldShape(event, label, failures);
  if (event.amount !== "0") {
    failures.push("canary control action amount must be zero (" + label + ")");
  }
  const forbiddenFields = Object.keys(event).filter((key) => (
    CANARY_CONTROL_FORBIDDEN_FIELDS.has(key)
    || CANARY_CONTROL_TOKEN_FIELD_RE.test(key)
  ));
  if (forbiddenFields.length > 0) {
    failures.push("canary control action has spend or token authorization fields (" + label + ")");
  }
  if (!allowTransactionEvidence && Object.keys(event).some((key) => CANARY_CONTROL_TRANSACTION_EVIDENCE_FIELD_RE.test(key))) {
    failures.push("canary no-action control has transaction evidence (" + label + ")");
  }
  if (!allowRuntimeIdentity && Object.hasOwn(event, "runtimeIdentity")) {
    failures.push("canary control action runtime identity shape is invalid (" + label + ")");
  }
  if (
    requireResolverEpoch
    && (event.round !== -1 || canonicalWei(event.epoch, { allowZero: false }) == null)
  ) {
    failures.push("canary resolver control epoch or round is invalid (" + label + ")");
  }
}

function validateCanaryControlFieldShape(event, label, failures) {
  const allowedFields = CANARY_CONTROL_ALLOWED_FIELDS_BY_MODE[event.mode];
  if (!allowedFields) return;
  const unexpectedFields = Object.keys(event).filter((key) => !allowedFields.has(key));
  if (unexpectedFields.length > 0) {
    failures.push("canary control action has unexpected fields (" + label + ")");
  }
  if (event.mode === "diagnostic") {
    const validRetryCount = isNonNegativeInteger(event.healthRetryCount) && event.healthRetryCount <= 1;
    const validMetrics = CANARY_HEALTH_METRIC_FIELDS.every((field) => isNonNegativeInteger(event[field]));
    if (
      event.ok === true
      && (
        !validRetryCount
        || !validMetrics
        || Object.hasOwn(event, "error")
        || Object.hasOwn(event, "errorKind")
      )
    ) {
      failures.push("canary health diagnostic success shape is invalid (" + label + ")");
    }
    if (
      event.ok === false
      && (
        event.healthRetryCount !== 1
        || !hasRealText(event.error)
        || !hasRealText(event.errorKind)
        || CANARY_HEALTH_METRIC_FIELDS.some((field) => Object.hasOwn(event, field))
      )
    ) {
      failures.push("canary health diagnostic failure shape is invalid (" + label + ")");
    }
  }
  if (
    event.mode === "epoch-wait"
    && (
      event.ok !== true
      || !isNonNegativeInteger(event.durationMs)
      || !Number.isSafeInteger(event.secondsLeft)
    )
  ) {
    failures.push("canary epoch-wait control shape is invalid (" + label + ")");
  }
  if (
    event.mode === "resolver-candidate"
    && (
      event.ok !== false
      || !hasRealText(event.error)
      || !hasRealText(event.errorKind)
      || !Number.isSafeInteger(event.secondsLeft)
    )
  ) {
    failures.push("canary resolver-candidate control shape is invalid (" + label + ")");
  }
}
function hasExactRuntimeIdentityShape(value) {
  return isPlainObject(value)
    && JSON.stringify(Object.keys(value).sort()) === JSON.stringify(CANARY_RUNTIME_IDENTITY_KEYS);
}
function validateCanaryAdmissionEnvelope(event, admission, normalizedAdmissionContract, failures) {
  const label = "round=" + (event.round ?? "n/a") + " mode=" + (event.mode ?? "n/a");
  validateCanaryControlActionShape(event, label, failures);
  if (
    event.mode !== "admission"
    || event.role !== "SYSTEM"
    || event.ok !== true
    || event.round !== -1
    || event.signatureRequested !== false
    || event.signingMaterialLoaded !== false
    || event.transactionSent !== false
    || event.walletClientCreated !== false
    || !hasIsoTimestamp(event.timestamp)
  ) {
    failures.push("canonical canary admission envelope is invalid");
  }
  if (
    normalizeNetwork(event.network) !== normalizeNetwork(admission.network)
    || event.chainId !== admission.chainId
    || normalizeAddress(event.contractAddress) !== normalizedAdmissionContract
  ) {
    failures.push("canonical canary admission outer target does not match payload");
  }
}

function canonicalWei(value, { allowZero }) {
  if (typeof value !== "string" || !CANONICAL_WEI_RE.test(value)) return null;
  if (!allowZero && value === "0") return null;
  return value;
}

function canonicalAdmissionRoles(value) {
  if (!Array.isArray(value) || value.length === 0) return null;
  const normalized = value.map((role) => normalizeRole(role));
  if (normalized.some((role) => !role) || normalized.some((role, index) => role !== value[index])) return null;
  if (normalized.some((role) => !CANARY_PARTICIPANT_ROLES.has(role))) return null;
  if (new Set(normalized).size !== normalized.length) return null;
  const sorted = [...normalized].sort();
  return JSON.stringify(normalized) === JSON.stringify(sorted) ? normalized : null;
}

function canonicalAdmissionRoleCaps(value, selectedRoles) {
  if (!selectedRoles || !Array.isArray(value) || value.length !== selectedRoles.length) return null;
  const parsed = [];
  for (const cap of value) {
    if (!isPlainObject(cap) || Object.keys(cap).sort().join(",") !== "allowanceCapWei,role,spendCapWei") return null;
    const role = normalizeRole(cap.role);
    const spendCapWei = canonicalWei(cap.spendCapWei, { allowZero: true });
    const allowanceCapWei = canonicalWei(cap.allowanceCapWei, { allowZero: true });
    if (!role || cap.role !== role || spendCapWei == null || allowanceCapWei == null || spendCapWei !== allowanceCapWei) return null;
    parsed.push({ role, spendCapWei, allowanceCapWei });
  }
  if (JSON.stringify(parsed.map((cap) => cap.role)) !== JSON.stringify(selectedRoles)) return null;
  return parsed;
}

function canonicalAdmissionPayload(admission) {
  const contractAddress = typeof admission?.contractAddress === "string"
    ? admission.contractAddress.toLowerCase()
    : "";
  return JSON.stringify({
    schema: admission.schema,
    runId: admission.runId,
    execution: admission.execution,
    profile: admission.profile,
    network: admission.network,
    chainId: admission.chainId,
    contractAddress,
    contractDeployBlock: admission.contractDeployBlock,
    runtimeSha256: admission.runtimeSha256,
    manifestSha256: admission.manifestSha256,
    ...(admission.schema === 2 ? { deploymentManifestSha256: admission.deploymentManifestSha256, sourceArtifactGitSha: admission.sourceArtifactGitSha } : {}),
    canonicalProvenanceVerified: admission.canonicalProvenanceVerified,
    previewSha256: admission.previewSha256,
    walletSetSha256: admission.walletSetSha256,
    canaryPlanSha256: admission.canaryPlanSha256,
    selectedRoles: Array.isArray(admission.selectedRoles) ? [...admission.selectedRoles].sort() : [],
    roleCaps: Array.isArray(admission.roleCaps)
      ? [...admission.roleCaps].map((cap) => ({ ...cap })).sort((left, right) => String(left.role).localeCompare(String(right.role)))
      : [],
  });
}

function validateRuntimeIdentityBinding(event, admission, failures) {
  const runtimeIdentity = event?.runtimeIdentity;
  const runtimeDeployBlock = canonicalWei(runtimeIdentity?.deployBlock, { allowZero: true });
  const observedBlock = canonicalWei(runtimeIdentity?.observedBlock, { allowZero: true });
  const observedBlockIsAtOrAfterDeployment = runtimeDeployBlock !== null
    && observedBlock !== null
    && BigInt(observedBlock) >= BigInt(runtimeDeployBlock);
  if (
    !isPlainObject(runtimeIdentity)
    || runtimeIdentity.normalizedRuntimeSha256 !== admission.runtimeSha256
    || runtimeIdentity.manifestDigest !== admission.manifestSha256
    || runtimeIdentity.canonicalProvenanceVerified !== true
    || runtimeIdentity.chainId !== admission.chainId
    || normalizeAddress(runtimeIdentity.contractAddress) !== normalizeAddress(admission.contractAddress)
    || runtimeIdentity.manifestMatched !== true
    || runtimeDeployBlock === null
    || String(runtimeIdentity.deployBlock) !== admission.contractDeployBlock
    || observedBlock === null
    || !observedBlockIsAtOrAfterDeployment
    || !isRealTx(runtimeIdentity.observedBlockHash)
    || !Number.isSafeInteger(runtimeIdentity.executableBytes)
    || runtimeIdentity.executableBytes <= 0
    || !Number.isSafeInteger(runtimeIdentity.executableRuntimeBytes)
    || runtimeIdentity.executableRuntimeBytes <= 0
    || !Number.isSafeInteger(runtimeIdentity.immutableReferences)
    || runtimeIdentity.immutableReferences < 0
  ) failures.push("runtime identity preflight does not match canonical admission");
  if (
    admission.schema === 2
    && (
      event.deploymentManifestSha256 !== admission.deploymentManifestSha256
      || event.sourceArtifactGitSha !== admission.sourceArtifactGitSha
    )
  ) failures.push("runtime identity preflight deployment provenance does not match canonical admission");
}

function findTargetEventMismatches(events, network, chainId, contractAddress, rpcLabel) {
  const mismatches = [];
  const expectedNetworkName = normalizeNetwork(network);
  const expectedChainId = positiveIntegerString(chainId);
  const expectedContractAddress = normalizeAddress(contractAddress);
  const expectedRpcLabel = hasConcreteRpcLabel(rpcLabel) ? String(rpcLabel).trim().toLowerCase() : "";
  for (const event of events) {
    const label = `round=${event.round ?? "n/a"} mode=${event.mode ?? "n/a"} epoch=${event.epoch ?? "n/a"}`;
    if (expectedNetworkName && normalizeNetwork(event.network) !== expectedNetworkName) {
      mismatches.push(`${label} network=${event.network ?? "missing"}`);
    }
    if (expectedChainId && positiveIntegerString(event.chainId) !== expectedChainId) {
      mismatches.push(`${label} chainId=${event.chainId ?? "missing"}`);
    }
    if (expectedContractAddress && normalizeAddress(event.contractAddress) !== expectedContractAddress) {
      mismatches.push(`${label} contractAddress=${event.contractAddress ?? "missing"}`);
    }
    if (expectedRpcLabel && String(event.rpcLabel ?? "").trim().toLowerCase() !== expectedRpcLabel) {
      mismatches.push(`${label} rpcLabel=mismatch`);
    }
  }
  return mismatches;
}

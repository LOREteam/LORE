import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path, { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { redactProofText } from "./redact-proof-output.mjs";

const COMPILER_VERSION = "0.8.36";
const EXPECTED_RELEASE_DATE = "2026-07-09";
const BUG_DATABASE_URL =
  "https://raw.githubusercontent.com/argotorg/solidity/develop/docs/bugs_by_version.json";
const MAX_BUG_DATABASE_BYTES = 512 * 1024;
const CONTENT_LENGTH_RE = /^(?:0|[1-9]\d{0,15})$/;
const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const DEFAULT_REPO_ROOT = resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONTRACT_UNIT_PATH = "contracts/LineaOreV11.sol";
const COMPILER_CONFIG_PATH = "contracts/LineaOreV11.compiler-config.json";
const COMPILATION_MANIFEST_PATH = "contracts/LineaOreV11.compilation.json";
const require = createRequire(import.meta.url);
export function describeAdvisoryError(error) {
  const message = error instanceof Error ? error.message : String(error);
  const safe = redactProofText(message)
    .replace(/\bS-\d+(?:-\d+){2,}\b/g, "<redacted-sid>")
    .replace(/(?:https?|wss):\/\/\S+/gi, "<redacted-url>")
    .replace(/(?:[A-Za-z]:[\\/]|\/(?:home|tmp|var|Users)\/)[^\s'"`]+/g, "<redacted-path>")
    .replace(/\s+/g, " ")
    .trim();
  return safe.length > 220 ? `${safe.slice(0, 217)}...` : safe;
}

export function parseContentLengthHeader(value) {
  if (value == null || value === "") return null;
  if (!CONTENT_LENGTH_RE.test(value)) {
    throw new Error("Official Solidity bug database response has invalid content-length");
  }
  const parsed = BigInt(value);
  if (parsed > MAX_SAFE_INTEGER_BIGINT) {
    throw new Error("Official Solidity bug database response has invalid content-length");
  }
  return Number(parsed);
}

export async function readBoundedJsonResponse(response) {
  const contentLength = parseContentLengthHeader(response.headers.get("content-length"));
  if (contentLength !== null && contentLength > MAX_BUG_DATABASE_BYTES) {
    throw new Error("Official Solidity bug database response is too large");
  }
  if (!response.body) throw new Error("Official Solidity bug database response is empty");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let totalBytes = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_BUG_DATABASE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error("Official Solidity bug database response is too large");
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  return JSON.parse(text);
}

export async function fetchOfficialBugDatabase({
  fetchImpl = globalThis.fetch,
  timeoutSignal = (timeoutMs) => AbortSignal.timeout(timeoutMs),
} = {}) {
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await fetchImpl(BUG_DATABASE_URL, {
        headers: { accept: "application/json" },
        signal: timeoutSignal(15_000),
      });
      if (!response.ok) {
        throw new Error(`Official Solidity bug database returned HTTP ${response.status}`);
      }
      return readBoundedJsonResponse(response);
    } catch (error) {
      lastError = error;
      if (attempt === 2) break;
    }
  }
  throw lastError;
}

function stripSolidityCommentsAndStrings(source) {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 2;
      out += " ";
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      while (i < source.length) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      out += '""';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function resolveCompiledUnitFile(repoRoot, unitName) {
  const candidate = unitName.startsWith("@")
    ? path.resolve(repoRoot, "node_modules", unitName)
    : path.resolve(repoRoot, unitName);
  const relative = path.relative(repoRoot, candidate);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Compiled Solidity unit escapes repo root: ${unitName}`);
  }
  return candidate;
}

export function loadLineaOreV11AdvisoryArtifacts({ repoRoot = DEFAULT_REPO_ROOT } = {}) {
  const compilerConfig = JSON.parse(
    readFileSync(path.resolve(repoRoot, COMPILER_CONFIG_PATH), "utf8"),
  );
  const compilationManifest = JSON.parse(
    readFileSync(path.resolve(repoRoot, COMPILATION_MANIFEST_PATH), "utf8"),
  );
  const unitNames = Object.keys(compilationManifest.sourceUnitsSha256 || {});
  if (!unitNames.includes(CONTRACT_UNIT_PATH)) {
    throw new Error(`Compilation manifest is missing ${CONTRACT_UNIT_PATH}`);
  }
  const sourceUnits = new Map();
  for (const unitName of unitNames) {
    const raw = readFileSync(resolveCompiledUnitFile(repoRoot, unitName), "utf8").replace(/\r\n?/g, "\n");
    const sha = createHash("sha256").update(raw).digest("hex");
    if (sha !== compilationManifest.sourceUnitsSha256[unitName]) {
      throw new Error(`Compiled source unit hash drifted: ${unitName}`);
    }
    sourceUnits.set(unitName, { raw, clean: stripSolidityCommentsAndStrings(raw) });
  }
  return { compilerConfig, compilationManifest, sourceUnits };
}

function hasRecursiveStruct(cleanSource) {
  const structRe = /\bstruct\s+([A-Za-z_]\w*)\s*\{([^}]*)\}/g;
  for (const match of cleanSource.matchAll(structRe)) {
    const name = match[1];
    const body = match[2];
    if (new RegExp(`\\b${name}\\b`).test(body)) {
      return true;
    }
  }
  return false;
}

function hasUnsafeDeleteInSource(unitName, cleanSource) {
  const statements = [...cleanSource.matchAll(/\bdelete\b[^;]*;/g)].map((m) => m[0].trim());
  if (unitName === CONTRACT_UNIT_PATH) {
    return statements.length > 0;
  }
  return statements.some((stmt) => !/^delete\s+[A-Za-z_]\w*\s*;$/.test(stmt));
}

function compileUtilityYulSources({ compilerConfig, compilationManifest, sourceUnits }) {
  const solc = require("solc");
  const contractEntry = sourceUnits.get(CONTRACT_UNIT_PATH);
  if (!contractEntry) {
    throw new Error(`Missing ${CONTRACT_UNIT_PATH} source unit`);
  }
  const input = {
    language: compilerConfig.language || "Solidity",
    sources: {
      [CONTRACT_UNIT_PATH]: { content: contractEntry.raw },
    },
    settings: {
      ...compilerConfig.settings,
      outputSelection: {
        [CONTRACT_UNIT_PATH]: {
          LineaOreV11: [
            "evm.bytecode.generatedSources",
            "evm.deployedBytecode.generatedSources",
          ],
        },
      },
    },
  };
  const output = JSON.parse(
    solc.compile(JSON.stringify(input), {
      import: (importPath) => {
        const entry = sourceUnits.get(importPath.replaceAll("\\", "/"));
        if (!entry) return { error: `Missing pinned source unit: ${importPath}` };
        return { contents: entry.raw };
      },
    }),
  );
  const errors = (output.errors || []).filter((entry) => entry.severity === "error");
  if (errors.length > 0) {
    throw new Error(errors.map((entry) => entry.formattedMessage || entry.message).join("\n"));
  }
  const compiled = output.contracts?.[CONTRACT_UNIT_PATH]?.LineaOreV11;
  if (!compiled) {
    throw new Error("Missing LineaOreV11 compiler output while inspecting generated Yul");
  }
  if (!compilationManifest.compilerVersion?.startsWith(COMPILER_VERSION)) {
    throw new Error("Compilation manifest compilerVersion mismatch");
  }
  return [
    ...(compiled.evm?.bytecode?.generatedSources || []),
    ...(compiled.evm?.deployedBytecode?.generatedSources || []),
  ];
}

function verifyGeneratedUtilityYulSafe(generatedSources) {
  if (!Array.isArray(generatedSources)) return false;
  for (const source of generatedSources) {
    if (source.language !== "Yul" || source.name !== "#utility.yul" || typeof source.contents !== "string") {
      return false;
    }
    const yul = source.contents;
    if (/\b(?:sload|sstore|tload|tstore)\b/.test(yul)) {
      return false;
    }
    for (const fnMatch of yul.matchAll(/\bfunction\s+([A-Za-z0-9_$]+)\s*\(/g)) {
      const fnName = fnMatch[1];
      if (!/^(?:abi_decode_|abi_encode_|checked_|mod_t_|panic_error_)/.test(fnName)) {
        return false;
      }
    }
  }
  return true;
}

const VERIFIED_NON_APPLICABLE_ADVISORIES = {
  "0.8.36": {
    ABIDecodeStaticArrayMemoryAliasing: ({ compilerConfig, sourceUnits }) => {
      const usesAbiCoderV1 = [...sourceUnits.values()].some((unit) => /\babicoder\s+v1\b/.test(unit.clean));
      const usesAbiDecode = [...sourceUnits.values()].some((unit) => /\babi\.decode\b/.test(unit.clean));
      return (
        compilerConfig.settings?.viaIR === false &&
        !usesAbiCoderV1 &&
        !usesAbiDecode
      );
    },
    OverlappingRecursiveStorageStructCopyCorruption: ({ sourceUnits }) =>
      [...sourceUnits.values()].every((unit) => !hasRecursiveStruct(unit.clean)),
    OverlappingRecursiveStorageStructCopyCorruptionViaIR: ({ compilerConfig, compilationManifest, sourceUnits }) =>
      compilerConfig.settings?.viaIR === false &&
      compilationManifest.settings?.viaIR === false &&
      [...sourceUnits.values()].every((unit) => !hasRecursiveStruct(unit.clean)),
    YulOptimizerKnowledgeBaseStaleBookkeeping: (artifacts, options = {}) => {
      const { compilerConfig, compilationManifest, sourceUnits } = artifacts;
      const contractClean = sourceUnits.get(CONTRACT_UNIT_PATH)?.clean || "";
      if (compilerConfig.settings?.viaIR !== false || compilationManifest.settings?.viaIR !== false) {
        return false;
      }
      if (/\bassembly\b/.test(contractClean)) {
        return false;
      }
      const generatedSources = options.generatedSources ?? compileUtilityYulSources(artifacts);
      return verifyGeneratedUtilityYulSafe(generatedSources);
    },
    MisorderedNamedParametersInRequireWithCustomErrors: ({ compilerConfig, compilationManifest, sourceUnits }) =>
      compilerConfig.settings?.viaIR === false &&
      compilationManifest.settings?.viaIR === false &&
      [...sourceUnits.values()].every((unit) => !/\brequire\s*\(/.test(unit.clean)),
    MemoryByteArrayElementDeleteClearsWholeWord: ({ compilerConfig, compilationManifest, sourceUnits }) =>
      compilerConfig.settings?.viaIR === false &&
      compilationManifest.settings?.viaIR === false &&
      [...sourceUnits.entries()].every(([unitName, unit]) => !hasUnsafeDeleteInSource(unitName, unit.clean)),
    SpillSlotCollisionAcrossMutualRecursion: ({ compilerConfig, compilationManifest }) =>
      compilerConfig.settings?.viaIR === false && compilationManifest.settings?.viaIR === false,
  },
};

export function evaluateKnownAdvisoriesNonApplicable(
  bugs,
  {
    compilerVersion = COMPILER_VERSION,
    repoRoot = DEFAULT_REPO_ROOT,
    artifacts = null,
    generatedSources = undefined,
  } = {},
) {
  const ruleSet = VERIFIED_NON_APPLICABLE_ADVISORIES[compilerVersion] || {};
  const loadedArtifacts = artifacts ?? loadLineaOreV11AdvisoryArtifacts({ repoRoot });
  const unresolved = [];
  const verifiedNonApplicable = [];
  for (const bugName of bugs) {
    if (typeof bugName !== "string" || bugName.length === 0) {
      throw new Error(`Official Solidity bug database has invalid ${compilerVersion} bugs`);
    }
    const verifier = Object.hasOwn(ruleSet, bugName) ? ruleSet[bugName] : null;
    if (!verifier) {
      unresolved.push(bugName);
      continue;
    }
    let passed = false;
    try {
      passed = verifier(loadedArtifacts, { generatedSources }) === true;
    } catch {
      passed = false;
    }
    if (passed) {
      verifiedNonApplicable.push(bugName);
    } else {
      unresolved.push(bugName);
    }
  }
  return { unresolved, verifiedNonApplicable };
}

export function validateCompilerEntry(
  entry,
  {
    repoRoot = DEFAULT_REPO_ROOT,
    evaluateAdvisories = evaluateKnownAdvisoriesNonApplicable,
  } = {},
) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw new Error(`Official Solidity bug database has no ${COMPILER_VERSION} entry`);
  }
  if (entry.released !== EXPECTED_RELEASE_DATE) {
    throw new Error(
      `Unexpected ${COMPILER_VERSION} release date: ${String(entry.released)}`,
    );
  }
  if (!Array.isArray(entry.bugs)) {
    throw new Error(`Official Solidity bug database has invalid ${COMPILER_VERSION} bugs`);
  }
  if (entry.bugs.length === 0) {
    return entry;
  }
  const { unresolved, verifiedNonApplicable } = evaluateAdvisories(entry.bugs, {
    compilerVersion: COMPILER_VERSION,
    repoRoot,
  });
  if (unresolved.length > 0) {
    throw new Error(
      `Solidity ${COMPILER_VERSION} has known compiler bugs: ${unresolved.join(", ")}`,
    );
  }
  return {
    ...entry,
    verifiedNonApplicableBugs: verifiedNonApplicable,
  };
}

export async function runSelfTest({ writeLine = (line) => console.log(line) } = {}) {
  assert.deepEqual(validateCompilerEntry({ bugs: [], released: EXPECTED_RELEASE_DATE }), {
    bugs: [],
    released: EXPECTED_RELEASE_DATE,
  });
  assert.throws(() => validateCompilerEntry(undefined), /has no 0\.8\.36 entry/);
  assert.throws(
    () => validateCompilerEntry({ bugs: ["SOL-2099-1"], released: EXPECTED_RELEASE_DATE }),
    /SOL-2099-1/,
  );
  assert.throws(
    () => validateCompilerEntry({ bugs: [], released: "2099-01-01" }),
    /Unexpected 0\.8\.36 release date/,
  );
  await assert.rejects(
    () =>
      readBoundedJsonResponse(
        new Response("{}", {
          headers: { "content-length": String(MAX_BUG_DATABASE_BYTES + 1) },
        }),
    ),
    /response is too large/,
  );
  await assert.rejects(
    () =>
      readBoundedJsonResponse(
        {
          headers: { get: (name) => (name.toLowerCase() === "content-length" ? String(Number.MAX_SAFE_INTEGER) : null) },
          get body() {
            throw new Error("safe-max Solidity bug database response body must not be read");
          },
        },
      ),
    /response is too large/,
  );
  await assert.rejects(
    () =>
      readBoundedJsonResponse(
        new Response("{}", {
          headers: { "content-length": "1e3" },
        }),
    ),
    /invalid content-length/,
  );
  await assert.rejects(
    () =>
      readBoundedJsonResponse(
        new Response("{}", {
          headers: { "content-length": (BigInt(Number.MAX_SAFE_INTEGER) + 1n).toString() },
        }),
      ),
    /invalid content-length/,
  );
  await assert.rejects(
    () =>
      readBoundedJsonResponse(
        new Response(new Uint8Array([...new TextEncoder().encode('{"ok":"'), 0xff, ...new TextEncoder().encode('"}')])),
      ),
    TypeError,
  );
  writeLine(JSON.stringify({ status: "pass", mode: "self-test" }));
}

export async function runAdvisoryCheck({
  fetchImpl = globalThis.fetch,
  timeoutSignal = (timeoutMs) => AbortSignal.timeout(timeoutMs),
  writeLine = (line) => console.log(line),
  repoRoot = DEFAULT_REPO_ROOT,
  evaluateAdvisories = evaluateKnownAdvisoriesNonApplicable,
} = {}) {
  const database = await fetchOfficialBugDatabase({ fetchImpl, timeoutSignal });
  const entry = validateCompilerEntry(database?.[COMPILER_VERSION], { repoRoot, evaluateAdvisories });
  const verifiedNonApplicable = Array.isArray(entry.verifiedNonApplicableBugs)
    ? entry.verifiedNonApplicableBugs
    : [];
  writeLine(
    JSON.stringify({
      status: "pass",
      compilerVersion: COMPILER_VERSION,
      released: entry.released,
      knownBugCount: entry.bugs.length,
      ...(verifiedNonApplicable.length > 0
        ? {
            applicableBugCount: 0,
            verifiedNonApplicableBugs: verifiedNonApplicable,
            verificationScope: CONTRACT_UNIT_PATH,
          }
        : {}),
      source: "official-solidity-bug-database",
    }),
  );
}

export async function runCompilerAdvisoryCli({
  argv = process.argv.slice(2),
  fetchImpl = globalThis.fetch,
  timeoutSignal = (timeoutMs) => AbortSignal.timeout(timeoutMs),
  writeLine = (line) => console.log(line),
} = {}) {
  const summaryOnly = argv.includes("--summary-only");
  try {
    if (argv.includes("--self-test")) {
      await runSelfTest({ writeLine });
    } else {
      await runAdvisoryCheck({ fetchImpl, timeoutSignal, writeLine });
    }
    return 0;
  } catch (error) {
    if (!summaryOnly) throw error;
    writeLine(
      JSON.stringify({
        status: "fail",
        compilerVersion: COMPILER_VERSION,
        issue: describeAdvisoryError(error),
        source: "official-solidity-bug-database",
      }),
    );
    return 1;
  }
}

function isDirectRun() {
  return Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isDirectRun()) {
  process.exitCode = await runCompilerAdvisoryCli();
}

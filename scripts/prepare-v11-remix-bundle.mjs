import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import solc from "solc";
import { encodeAbiParameters } from "viem";
import * as publicConfigModule from "../config/publicConfig.ts";

const publicConfig = publicConfigModule.default ?? publicConfigModule;
const {
  DEFAULT_SEPOLIA_EXPECTED_CURRENT_EPOCH_BLOCKS,
  DEFAULT_SEPOLIA_EXPECTED_CURRENT_EPOCH_DURATION,
  DEFAULT_SEPOLIA_EXPECTED_CURRENT_FEE_RECIPIENT_ADDRESS,
  DEFAULT_SEPOLIA_EXPECTED_CURRENT_OWNER_ADDRESS,
  DEFAULT_SEPOLIA_LINEA_TOKEN_ADDRESS,
} = publicConfig;

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const CONTRACT_SOURCE_UNIT = "contracts/LineaOreV11.sol";
const COMPILER_CONFIG_PATH = "contracts/LineaOreV11.compiler-config.json";
const OUTPUT_DIR = path.resolve(REPO_ROOT, ".tmp", "v11-remix-bundle");

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function normalizeSolidityPath(importPath) {
  return importPath.replace(/\\/g, "/");
}

function collectSourcesGraph() {
  const allowedRoots = [
    path.resolve(REPO_ROOT, "contracts"),
    path.resolve(REPO_ROOT, "node_modules", "@openzeppelin"),
  ];
  const sources = new Map();

  function resolveImport(importerUnit, importSpecifier) {
    const cleanSpec = normalizeSolidityPath(importSpecifier);
    const importerDir = path.posix.dirname(importerUnit);
    const candidates = cleanSpec.startsWith("./") || cleanSpec.startsWith("../")
      ? [
          path.resolve(REPO_ROOT, path.posix.normalize(path.posix.join(importerDir, cleanSpec))),
          path.resolve(REPO_ROOT, "node_modules", path.posix.normalize(path.posix.join(importerDir, cleanSpec))),
        ]
      : [
          path.resolve(REPO_ROOT, cleanSpec),
          path.resolve(REPO_ROOT, "node_modules", cleanSpec),
        ];

    for (const candidate of candidates) {
      const allowed = allowedRoots.some((root) => {
        const rel = path.relative(root, candidate);
        return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
      });
      if (allowed && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        const relToNodeModules = path.relative(path.resolve(REPO_ROOT, "node_modules"), candidate);
        const unitName = !relToNodeModules.startsWith("..") && !path.isAbsolute(relToNodeModules)
          ? normalizeSolidityPath(relToNodeModules)
          : normalizeSolidityPath(path.relative(REPO_ROOT, candidate));
        return { unitName, diskPath: candidate };
      }
    }
    throw new Error(`Could not resolve Solidity import "${importSpecifier}" from "${importerUnit}"`);
  }

  function visit(unitName, diskPath) {
    if (sources.has(unitName)) return;
    const raw = fs.readFileSync(diskPath, "utf8").replace(/\r\n?/g, "\n");
    const deps = [];
    const importRe = /^\s*import\s+[^;]*["']([^"']+)["']\s*;/gm;
    let match = importRe.exec(raw);
    while (match !== null) {
      const resolved = resolveImport(unitName, match[1]);
      deps.push(resolved.unitName);
      visit(resolved.unitName, resolved.diskPath);
      match = importRe.exec(raw);
    }
    sources.set(unitName, { content: raw, deps });
  }

  visit(CONTRACT_SOURCE_UNIT, path.resolve(REPO_ROOT, CONTRACT_SOURCE_UNIT));
  return sources;
}

function buildFlattenedSolidity(sourcesGraph) {
  const ordered = [];
  const visited = new Set();
  function topo(unitName) {
    if (visited.has(unitName)) return;
    visited.add(unitName);
    const entry = sourcesGraph.get(unitName);
    for (const dep of entry.deps) {
      topo(dep);
    }
    ordered.push(unitName);
  }
  topo(CONTRACT_SOURCE_UNIT);

  const chunks = [
    "// SPDX-License-Identifier: MIT",
    "pragma solidity 0.8.36;",
    "",
  ];

  for (const unitName of ordered) {
    const raw = sourcesGraph.get(unitName).content;
    const stripped = raw
      .replace(/^\s*\/\/\s*SPDX-License-Identifier:.*\n?/gm, "")
      .replace(/^\s*pragma\s+solidity\s+[^;]+;\s*\n?/gm, "")
      .replace(/^\s*import\s+[^;]+;\s*\n?/gm, "")
      .trim();
    chunks.push(`// File: ${unitName}\n`);
    chunks.push(stripped);
    chunks.push("");
  }

  return chunks.join("\n");
}

function stripSolidityMetadata(bytecodeHex) {
  const clean = bytecodeHex.toLowerCase();
  if (clean.length < 4) return clean;
  const metaBytes = Number.parseInt(clean.slice(-4), 16);
  const totalMetaHexChars = (metaBytes + 2) * 2;
  if (!Number.isFinite(metaBytes) || metaBytes === 0 || totalMetaHexChars >= clean.length) return clean;
  const metadataSlice = clean.slice(clean.length - totalMetaHexChars, clean.length - 4);
  if (!/^a[1-9a-f](?:64|65|69)/.test(metadataSlice)) return clean;
  return clean.slice(0, clean.length - totalMetaHexChars);
}

function compileStandardJson(standardInput) {
  const output = JSON.parse(solc.compile(JSON.stringify(standardInput)));
  const errors = (output.errors ?? []).filter((e) => e.severity === "error");
  assert.deepEqual(
    errors.map((e) => e.formattedMessage),
    [],
    "Standard JSON compilation failed",
  );
  return output;
}

function main() {
  const compilerConfig = JSON.parse(
    fs.readFileSync(path.resolve(REPO_ROOT, COMPILER_CONFIG_PATH), "utf8"),
  );
  const sourcesGraph = collectSourcesGraph();
  const canonicalSources = Object.fromEntries(
    Array.from(sourcesGraph.entries()).map(([unitName, entry]) => [
      unitName,
      { content: entry.content },
    ]),
  );

  const standardInput = {
    language: compilerConfig.language,
    sources: canonicalSources,
    settings: compilerConfig.settings,
  };
  const canonicalOutput = compileStandardJson(standardInput);
  const canonicalContract = canonicalOutput.contracts?.[CONTRACT_SOURCE_UNIT]?.LineaOreV11;
  assert.ok(canonicalContract?.evm?.bytecode?.object, "Missing canonical bytecode");

  const flattenedSource = buildFlattenedSolidity(sourcesGraph);
  const flattenedInput = {
    language: compilerConfig.language,
    sources: {
      "LineaOreV11.flattened.sol": { content: flattenedSource },
    },
    settings: compilerConfig.settings,
  };
  const flattenedOutput = compileStandardJson(flattenedInput);
  const flattenedContract = flattenedOutput.contracts?.["LineaOreV11.flattened.sol"]?.LineaOreV11;
  assert.ok(flattenedContract?.evm?.bytecode?.object, "Missing flattened bytecode");

  assert.equal(
    stripSolidityMetadata(flattenedContract.evm.deployedBytecode.object),
    stripSolidityMetadata(canonicalContract.evm.deployedBytecode.object),
    "Flattened executable opcodes must match canonical multi-file compilation",
  );

  const encodedSepoliaArgs = encodeAbiParameters(
    [
      { type: "address" },
      { type: "address" },
      { type: "address" },
      { type: "uint256" },
      { type: "uint256" },
    ],
    [
      DEFAULT_SEPOLIA_LINEA_TOKEN_ADDRESS,
      DEFAULT_SEPOLIA_EXPECTED_CURRENT_OWNER_ADDRESS,
      DEFAULT_SEPOLIA_EXPECTED_CURRENT_FEE_RECIPIENT_ADDRESS,
      BigInt(DEFAULT_SEPOLIA_EXPECTED_CURRENT_EPOCH_DURATION),
      BigInt(DEFAULT_SEPOLIA_EXPECTED_CURRENT_EPOCH_BLOCKS),
    ],
  );

  fs.rmSync(OUTPUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const workspaceRoot = path.join(OUTPUT_DIR, "workspace");
  for (const [unitName, entry] of sourcesGraph.entries()) {
    const dest = path.join(workspaceRoot, unitName);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, entry.content, "utf8");
  }
  fs.writeFileSync(
    path.join(workspaceRoot, "compiler-config.json"),
    JSON.stringify(compilerConfig, null, 2),
    "utf8",
  );

  const flattenedPath = path.join(OUTPUT_DIR, "LineaOreV11.flattened.sol");
  const standardJsonPath = path.join(OUTPUT_DIR, "v11-standard-json-input.json");
  const abiPath = path.join(OUTPUT_DIR, "LineaOreV11.abi.json");
  const guidePath = path.join(OUTPUT_DIR, "DEPLOY_GUIDE.md");

  fs.writeFileSync(flattenedPath, flattenedSource, "utf8");
  fs.writeFileSync(standardJsonPath, JSON.stringify(standardInput, null, 2), "utf8");
  fs.writeFileSync(abiPath, JSON.stringify(canonicalContract.abi, null, 2), "utf8");

  if (process.argv.includes("--write-abi")) {
    const abiSha256 = sha256(JSON.stringify(canonicalContract.abi));
    const gameEvents = canonicalContract.abi.filter((entry) => entry.type === "event");
    const resolveAbi = canonicalContract.abi.filter(
      (entry) =>
        entry.type === "error" ||
        (entry.type === "function" &&
          [
            "currentEpoch",
            "epochEndTime",
            "epochEndBlock",
            "epochBlocks",
            "epochs",
            "isSoloStandingPaused",
            "resolveEpoch",
            "commitResolve",
            "revealResolve",
            "recommitResolve",
          ].includes(entry.name)),
    );
    const tsSnapshot = [
      "// Generated by scripts/prepare-v11-remix-bundle.mjs --write-abi.",
      "// Do not edit by hand; regenerate when contracts/LineaOreV11.sol changes.",
      "",
      'import type { Abi } from "viem";',
      "",
      `export const LINEA_ORE_V11_ABI_SHA256 = ${JSON.stringify(abiSha256)} as const;`,
      "",
      `export const LINEA_ORE_V11_ABI = ${JSON.stringify(canonicalContract.abi, null, 2)} as const satisfies Abi;`,
      "",
      "export const GAME_ABI = LINEA_ORE_V11_ABI;",
      `export const GAME_EVENTS_ABI = ${JSON.stringify(gameEvents, null, 2)} as const satisfies Abi;`,
      `export const RESOLVE_ABI = ${JSON.stringify(resolveAbi, null, 2)} as const satisfies Abi;`,
      "",
    ].join("\n");
    const tsAbiPath = path.resolve(REPO_ROOT, "config", "generated", "lineaOreV11Abi.ts");
    fs.writeFileSync(tsAbiPath, tsSnapshot, "utf8");
  }

  const evmVersion = String(compilerConfig.settings?.evmVersion || "prague");
  const guide = `# LineaOreV11 Deployment Bundle (Remix & Lineascan)

Compiler version: \`${solc.version()}\`
Settings: Optimizer \`enabled: true\`, \`runs: 200\`, EVM \`${evmVersion}\`, \`viaIR: false\`
Canonical runtime bytecode: \`${canonicalContract.evm.deployedBytecode.object.length / 2}\` bytes (limit \`24576\`)
Runtime bytecode SHA-256: \`${sha256(canonicalContract.evm.deployedBytecode.object.toLowerCase())}\`

## 1. Deploy via Remix Web (Browser MetaMask / Rabby)
1. Open https://remix.ethereum.org
2. Create a new file \`LineaOreV11.sol\` and paste contents of \`LineaOreV11.flattened.sol\`.
3. In **Solidity Compiler**:
   - Compiler: \`0.8.36+commit.8a079791\`
   - Advanced Configurations -> Enable optimization \`200\` runs, EVM version: \`${evmVersion}\`.
   - Click **Compile LineaOreV11.sol**.
4. In **Deploy & Run Transactions**:
   - Environment: \`Injected Provider - MetaMask\` (connect to **Linea Sepolia** \`59141\` or **Linea Mainnet** \`59144\`).
   - Contract: \`LineaOreV11\`.
   - Fill Constructor Arguments:

### Linea Sepolia Defaults (from \`config/publicConfig.ts\`)
- \`_lineaToken\`: \`${DEFAULT_SEPOLIA_LINEA_TOKEN_ADDRESS}\`
- \`_initialOwner\`: \`${DEFAULT_SEPOLIA_EXPECTED_CURRENT_OWNER_ADDRESS}\`
- \`_treasuryRecipient\`: \`${DEFAULT_SEPOLIA_EXPECTED_CURRENT_FEE_RECIPIENT_ADDRESS}\`
- \`_epochDuration\`: \`${DEFAULT_SEPOLIA_EXPECTED_CURRENT_EPOCH_DURATION}\`
- \`_epochBlocks\`: \`${DEFAULT_SEPOLIA_EXPECTED_CURRENT_EPOCH_BLOCKS}\`

### Pre-encoded ABI Constructor Args (Sepolia)
\`${encodedSepoliaArgs.slice(2)}\`

### Linea Mainnet Reminder
Replace \`_lineaToken\`, \`_initialOwner\`, and \`_treasuryRecipient\` with your production Linea Mainnet addresses before pressing **Transact**.

## 2. Verify on Lineascan
- Compiler Type: \`Solidity (Standard-Json-Input)\`
- Compiler Version: \`v0.8.36+commit.8a079791\`
- Upload \`v11-standard-json-input.json\` (or verify flattened single-file with optimization \`200\`, EVM \`${evmVersion}\`).
`;
  fs.writeFileSync(guidePath, guide, "utf8");

  console.log(
    JSON.stringify({
      status: "ready",
      compilerVersion: solc.version(),
      runtimeBytes: canonicalContract.evm.deployedBytecode.object.length / 2,
      flattenedBytecodeMatchesCanonical: true,
      outputDir: ".tmp/v11-remix-bundle",
      files: [
        ".tmp/v11-remix-bundle/LineaOreV11.flattened.sol",
        ".tmp/v11-remix-bundle/v11-standard-json-input.json",
        ".tmp/v11-remix-bundle/LineaOreV11.abi.json",
        ".tmp/v11-remix-bundle/DEPLOY_GUIDE.md",
      ],
    }),
  );
}

main();

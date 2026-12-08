import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");

const STANDALONE_SUITES = [
  { name: "m1-security-config", file: "scripts/test-m1-security-config.ts", timeoutMs: 45_000 },
  { name: "m2-indexer-standing", file: "scripts/test-m2-indexer-standing.ts", timeoutMs: 45_000 },
  { name: "m3-backend-apis", file: "scripts/test-m3-backend-apis.ts", timeoutMs: 45_000 },
  { name: "m4-web3-hooks", file: "scripts/test-m4-web3-hooks.ts", timeoutMs: 45_000 },
  { name: "global-stats-materialization", file: "scripts/test-global-stats-materialization.ts", timeoutMs: 60_000 },
  { name: "leaderboard-materialization", file: "scripts/test-leaderboard-materialization.ts", timeoutMs: 60_000 },
  { name: "proof-cli-dispatcher", file: "scripts/proof.mjs", args: ["--list"], timeoutMs: 15_000 },
];

describe("linea-miner standalone node --test suite", () => {
  for (const suite of STANDALONE_SUITES) {
    test(suite.name, { timeout: suite.timeoutMs }, () => {
      const tempDir = mkdtempSync(join(tmpdir(), `lore-node-test-${suite.name}-`));
      try {
        const isTs = suite.file.endsWith(".ts");
        const nodeArgs = isTs
          ? ["--import", "tsx", suite.file, ...(suite.args ?? [])]
          : [suite.file, ...(suite.args ?? [])];
        const result = spawnSync(process.execPath, nodeArgs, {
          cwd: REPO_ROOT,
          encoding: "utf8",
          timeout: suite.timeoutMs,
          maxBuffer: 2 * 1024 * 1024,
          windowsHide: true,
          env: {
            ...process.env,
            LORE_DB_PATH: join(tempDir, `${suite.name}.sqlite`),
          },
        });
        assert.equal(result.error ?? null, null, `${suite.name} spawn error: ${result.error?.message}`);
        assert.equal(
          result.status,
          0,
          `${suite.name} exited with code ${result.status}\n${result.stdout}\n${result.stderr}`,
        );
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });
  }
});

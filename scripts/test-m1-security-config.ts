import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  assertProductionRuntimeConfig,
  getRuntimePurposeSecretCollisions,
} from "../config/productionRuntime";

const tempRoot = mkdtempSync(path.join(tmpdir(), "lore-m1-security-config-"));
const tempDbPath = path.join(tempRoot, "lore-m1-test.sqlite");
const tempBackupDir = path.join(tempRoot, "backups");

const DISTINCT_SECRETS = {
  healthDiagnosticsSecret: "health-".padEnd(40, "h"),
  trustProxySecret: "proxy-".padEnd(40, "p"),
  chatAuthSecret: "chat-".padEnd(40, "c"),
  nextAuthSecret: "next-".padEnd(40, "n"),
  adminAuthSecret: "admin-".padEnd(40, "a"),
};

const MAINNET_WEB_ENV: Record<string, string> = {
  LINEA_NETWORK: "mainnet",
  NEXT_PUBLIC_LINEA_NETWORK: "mainnet",
  LINEA_CHAIN_ID: "59144",
  NEXT_PUBLIC_LINEA_CHAIN_ID: "59144",
  KEEPER_CONTRACT_ADDRESS: "0x0000000000000000000000000000000000000001",
  NEXT_PUBLIC_CONTRACT_ADDRESS: "0x0000000000000000000000000000000000000001",
  NEXT_PUBLIC_LINEA_TOKEN_ADDRESS: "0x0000000000000000000000000000000000000002",
  NEXT_PUBLIC_CONTRACT_REQUIRES_EPOCH_BOUND_BETS: "1",
  INDEXER_START_BLOCK: "1",
  INDEXER_FINALITY_BLOCKS: "2",
  NEXT_PUBLIC_CONTRACT_DEPLOY_BLOCK: "1",
  KEEPER_RPC_URL: "https://keeper-rpc.playlore.xyz",
  NEXT_PUBLIC_LINEA_RPCS: "https://linea-rpc.publicnode.com,https://rpc.linea.build",
  NEXT_PUBLIC_SITE_URL: "https://playlore.xyz",
  HEALTH_DIAGNOSTICS_SECRET: DISTINCT_SECRETS.healthDiagnosticsSecret,
  TRUST_PROXY_HEADERS: "1",
  TRUST_PROXY_SECRET: DISTINCT_SECRETS.trustProxySecret,
  ALLOW_WEAK_RATE_LIMIT_IDENTITY: "0",
  WEB_REPLICA_COUNT: "1",
  NEXT_PUBLIC_PRIVY_APP_ID: "cmprodprivyappid0000000000",
  CHAT_AUTH_SECRET: DISTINCT_SECRETS.chatAuthSecret,
  NEXTAUTH_SECRET: DISTINCT_SECRETS.nextAuthSecret,
  ADMIN_AUTH_SECRET: DISTINCT_SECRETS.adminAuthSecret,
  NEXT_PUBLIC_ADMIN_WALLET_ADDRESS: "0x0000000000000000000000000000000000000003",
  BOOTSTRAP_RESOLVE_SECRET: "bootstrap-".padEnd(40, "b"),
  BOOTSTRAP_KEEPER_PRIVATE_KEY: "1".repeat(64),
  LORE_DB_PATH: tempDbPath,
};

const MAINNET_SERVER_ENV: Record<string, string> = {
  ...MAINNET_WEB_ENV,
  RESEND_API_KEY: "re_synthetic",
  RUNTIME_MONITOR_EMAIL_FROM: "LORE <alerts@playlore.xyz>",
  RUNTIME_MONITOR_EMAIL_TO: "playlore88@gmail.com",
  RUNTIME_MONITOR_BACKUP_DIR: tempBackupDir,
  RUNTIME_MONITOR_BACKUP_MAX_AGE_MS: "129600000",
};

const PREMAINNET_WEB_ENV: Record<string, string> = {
  ...MAINNET_WEB_ENV,
  LORE_PREMAINNET_RUNTIME_STRICT: "1",
  LINEA_NETWORK: "sepolia",
  NEXT_PUBLIC_LINEA_NETWORK: "sepolia",
  LINEA_CHAIN_ID: "59141",
  NEXT_PUBLIC_LINEA_CHAIN_ID: "59141",
  NEXT_PUBLIC_LINEA_RPCS: "",
  NEXT_PUBLIC_LINEA_SEPOLIA_RPCS:
    "https://linea-sepolia.drpc.org,https://rpc.sepolia.linea.build",
  WEB_REPLICA_COUNT: "2",
  UPSTASH_REDIS_REST_URL: "https://upstash.playlore.xyz",
  UPSTASH_REDIS_REST_TOKEN: "synthetic-upstash-token",
  RATE_LIMIT_EXTERNAL_FAIL_CLOSED: "1",
  RESEND_API_KEY: "re_synthetic",
  RUNTIME_MONITOR_EMAIL_FROM: "LORE <alerts@playlore.xyz>",
  RUNTIME_MONITOR_EMAIL_TO: "playlore88@gmail.com",
};

const PREMAINNET_SERVER_ENV: Record<string, string> = {
  ...PREMAINNET_WEB_ENV,
  RUNTIME_MONITOR_BACKUP_DIR: tempBackupDir,
  RUNTIME_MONITOR_BACKUP_MAX_AGE_MS: "129600000",
};

function withIsolatedEnvironment<T>(
  environment: Record<string, string>,
  callback: () => T,
): T {
  const originalEnvironment: Record<string, string | undefined> = { ...process.env };
  for (const name of Object.keys(process.env)) {
    delete process.env[name];
  }
  Object.assign(process.env, environment);
  try {
    return callback();
  } finally {
    for (const name of Object.keys(process.env)) {
      delete process.env[name];
    }
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value !== undefined) {
        process.env[key] = value;
      }
    }
  }
}

function captureConfigError(
  scope: "web" | "server",
  environment: Record<string, string>,
): Error {
  return withIsolatedEnvironment(environment, () => {
    try {
      assertProductionRuntimeConfig(scope);
    } catch (error) {
      assert.ok(error instanceof Error);
      return error;
    }
    assert.fail(`expected assertProductionRuntimeConfig("${scope}") to fail`);
  });
}

function listFilesRecursive(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFilesRecursive(fullPath));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

interface WebpackLikeConfig {
  plugins?: unknown[];
  resolve?: {
    alias?: Record<string, string | false>;
  };
}

interface WebpackContextLike {
  dev: boolean;
  dir: string;
  isServer: boolean;
  webpack: {
    DefinePlugin: new (definitions: Record<string, unknown>) => unknown;
  };
}

interface NextConfigLike {
  webpack?: (config: WebpackLikeConfig, context: WebpackContextLike) => WebpackLikeConfig;
  turbopack?: {
    resolveAlias?: Record<string, string | false>;
  };
}

type ConfigureNextFn = (phase: string) => NextConfigLike;

function runUnitSecretCollisionChecks() {
  assert.deepEqual(getRuntimePurposeSecretCollisions(DISTINCT_SECRETS), []);

  assert.deepEqual(
    getRuntimePurposeSecretCollisions({
      ...DISTINCT_SECRETS,
      adminAuthSecret: `  ${DISTINCT_SECRETS.healthDiagnosticsSecret}  `,
    }),
    ["HEALTH_DIAGNOSTICS_SECRET and ADMIN_AUTH_SECRET"],
  );

  assert.deepEqual(
    getRuntimePurposeSecretCollisions({
      ...DISTINCT_SECRETS,
      adminAuthSecret: DISTINCT_SECRETS.trustProxySecret,
    }),
    ["TRUST_PROXY_SECRET and ADMIN_AUTH_SECRET"],
  );

  assert.deepEqual(
    getRuntimePurposeSecretCollisions({
      ...DISTINCT_SECRETS,
      adminAuthSecret: DISTINCT_SECRETS.chatAuthSecret,
    }),
    ["effective chat authentication secret and ADMIN_AUTH_SECRET"],
  );

  assert.deepEqual(
    getRuntimePurposeSecretCollisions({
      ...DISTINCT_SECRETS,
      chatAuthSecret: "",
      adminAuthSecret: DISTINCT_SECRETS.nextAuthSecret,
    }),
    ["effective chat authentication secret and ADMIN_AUTH_SECRET"],
  );

  assert.deepEqual(
    getRuntimePurposeSecretCollisions({
      ...DISTINCT_SECRETS,
      adminAuthSecret: DISTINCT_SECRETS.nextAuthSecret,
    }),
    ["NEXTAUTH_SECRET and ADMIN_AUTH_SECRET"],
  );

  assert.deepEqual(
    getRuntimePurposeSecretCollisions({
      healthDiagnosticsSecret: DISTINCT_SECRETS.healthDiagnosticsSecret,
      trustProxySecret: DISTINCT_SECRETS.trustProxySecret,
      chatAuthSecret: DISTINCT_SECRETS.chatAuthSecret,
      nextAuthSecret: DISTINCT_SECRETS.nextAuthSecret,
    }),
    [],
    "omitted adminAuthSecret must remain compatible with existing callers",
  );

  assert.deepEqual(
    getRuntimePurposeSecretCollisions({
      ...DISTINCT_SECRETS,
      adminAuthSecret: "   ",
    }),
    [],
    "blank adminAuthSecret must not trigger false collisions",
  );
}

function runRuntimeSecretCollisionChecks() {
  const reused = "synthetic-reused-admin-secret-".padEnd(40, "z");

  // Run ALL failing collision checks BEFORE passing cases because productionRuntime.ts
  // caches passing (network, scope) pairs in validatedScopes.
  const targets: Array<{
    label: "mainnet" | "pre-mainnet testnet";
    scope: "web" | "server";
    baseEnv: Record<string, string>;
  }> = [
    { label: "mainnet", scope: "web", baseEnv: MAINNET_WEB_ENV },
    { label: "mainnet", scope: "server", baseEnv: MAINNET_SERVER_ENV },
    { label: "pre-mainnet testnet", scope: "web", baseEnv: PREMAINNET_WEB_ENV },
    { label: "pre-mainnet testnet", scope: "server", baseEnv: PREMAINNET_SERVER_ENV },
  ];

  for (const { label, scope, baseEnv } of targets) {
    const healthErr = captureConfigError(scope, {
      ...baseEnv,
      HEALTH_DIAGNOSTICS_SECRET: ` ${reused} `,
      ADMIN_AUTH_SECRET: reused,
    });
    assert.match(
      healthErr.message,
      new RegExp(`HEALTH_DIAGNOSTICS_SECRET and ADMIN_AUTH_SECRET must be distinct on ${label}\\.`),
    );
    assert.doesNotMatch(healthErr.message, new RegExp(reused));

    const proxyErr = captureConfigError(scope, {
      ...baseEnv,
      TRUST_PROXY_SECRET: reused,
      ADMIN_AUTH_SECRET: reused,
    });
    assert.match(
      proxyErr.message,
      new RegExp(`TRUST_PROXY_SECRET and ADMIN_AUTH_SECRET must be distinct on ${label}\\.`),
    );
    assert.doesNotMatch(proxyErr.message, new RegExp(reused));

    const chatErr = captureConfigError(scope, {
      ...baseEnv,
      CHAT_AUTH_SECRET: reused,
      ADMIN_AUTH_SECRET: reused,
    });
    assert.match(
      chatErr.message,
      new RegExp(
        `effective chat authentication secret and ADMIN_AUTH_SECRET must be distinct on ${label}\\.`,
      ),
    );
    assert.match(
      chatErr.message,
      new RegExp(
        `ADMIN_AUTH_SECRET must be distinct from the chat authentication secret on ${label}\\.`,
      ),
    );
    assert.doesNotMatch(chatErr.message, new RegExp(reused));

    const nextAuthFallbackErr = captureConfigError(scope, {
      ...baseEnv,
      CHAT_AUTH_SECRET: "",
      NEXTAUTH_SECRET: reused,
      ADMIN_AUTH_SECRET: reused,
    });
    assert.match(
      nextAuthFallbackErr.message,
      new RegExp(
        `effective chat authentication secret and ADMIN_AUTH_SECRET must be distinct on ${label}\\.`,
      ),
    );
    assert.doesNotMatch(nextAuthFallbackErr.message, new RegExp(reused));

    const nextAuthSecondaryErr = captureConfigError(scope, {
      ...baseEnv,
      NEXTAUTH_SECRET: reused,
      ADMIN_AUTH_SECRET: reused,
    });
    assert.match(
      nextAuthSecondaryErr.message,
      new RegExp(`NEXTAUTH_SECRET and ADMIN_AUTH_SECRET must be distinct on ${label}\\.`),
    );
    assert.doesNotMatch(nextAuthSecondaryErr.message, new RegExp(reused));
  }

  // Passing baseline checks run AFTER all failure checks.
  for (const { scope, baseEnv } of targets) {
    assert.doesNotThrow(() =>
      withIsolatedEnvironment(baseEnv, () => assertProductionRuntimeConfig(scope)),
    );
  }
}

function runCheckOwnerRemovalChecks() {
  assert.equal(
    existsSync("app/api/admin/check-owner/route.ts"),
    false,
    "unused unauthenticated app/api/admin/check-owner/route.ts must be deleted",
  );
  assert.equal(
    existsSync("app/api/admin/check-owner"),
    false,
    "empty app/api/admin/check-owner directory must be removed",
  );

  const appFiles = listFilesRecursive("app").filter(
    (filePath) => filePath.endsWith(".ts") || filePath.endsWith(".tsx"),
  );
  for (const filePath of appFiles) {
    const content = readFileSync(filePath, "utf8");
    assert.doesNotMatch(
      content,
      /check-owner/,
      `${filePath} must not reference removed /api/admin/check-owner route`,
    );
  }
}

async function runConfigDriftChecks() {
  const nextConfigMod = (await import("../next.config.mjs")) as {
    default: ConfigureNextFn;
  };
  const resolved = nextConfigMod.default("phase-development-server");
  class StubDefinePlugin {
    constructor(public readonly definitions: Record<string, unknown>) {}
  }
  const webpackResult = resolved.webpack?.(
    { plugins: [] },
    {
      dev: true,
      dir: process.cwd(),
      isServer: false,
      webpack: { DefinePlugin: StubDefinePlugin },
    },
  );
  const webpackAlias = webpackResult?.resolve?.alias ?? {};
  const turbopackAlias = resolved.turbopack?.resolveAlias ?? {};

  const expectedEmptyStubKeys = [
    "@react-native-async-storage/async-storage",
    "@farcaster/mini-app-solana",
    "@stripe/stripe-js",
    "@x402/svm/exact/client",
    "mppx/client",
    "accounts",
  ];

  assert.equal(
    existsSync("config/emptyModuleStub.mjs"),
    true,
    "config/emptyModuleStub.mjs must exist for turbopack.resolveAlias",
  );

  for (const key of expectedEmptyStubKeys) {
    assert.equal(webpackAlias[key], false, `webpack.resolve.alias[${key}] must be false`);
    assert.equal(
      turbopackAlias[key],
      "./config/emptyModuleStub.mjs",
      `turbopack.resolveAlias[${key}] must map to ./config/emptyModuleStub.mjs`,
    );
  }

  const alignedPackageAliases: Record<string, string> = {
    "@coinbase/wallet-sdk":
      "./node_modules/@privy-io/react-auth/node_modules/@coinbase/wallet-sdk",
    tailwindcss: "./node_modules/tailwindcss",
    viem: "./node_modules/viem/_esm/index.js",
  };

  for (const [key, expectedRelativePosix] of Object.entries(alignedPackageAliases)) {
    assert.equal(
      turbopackAlias[key],
      expectedRelativePosix,
      `turbopack.resolveAlias[${key}] must align with webpack.resolve.alias`,
    );
    assert.equal(
      existsSync(expectedRelativePosix.slice(2)),
      true,
      `turbopack.resolveAlias target ${expectedRelativePosix} must exist on disk`,
    );
  }

  assert.equal(
    Object.prototype.hasOwnProperty.call(turbopackAlias, "viem$"),
    false,
    "turbopack.resolveAlias must not use webpack-only $ suffix on viem",
  );

  const envExample = readFileSync(".env.example", "utf8");
  assert.doesNotMatch(envExample, /NEXT_PUBLIC_CONTRACT_HAS_REBATE_API/);
  assert.doesNotMatch(envExample, /V10_EXPECTED_/);
  assert.doesNotMatch(envExample, /V10_DEPLOY_TX_HASH/);
  assert.doesNotMatch(envExample, /NEXT_PUBLIC_MIN_SAFETY_POOL_CLAIM_LINEA/);
  assert.doesNotMatch(envExample, /V9\/V10|0xYourV10ContractAddress/);
  assert.match(envExample, /0xYourV11ContractAddress/);
  assert.match(envExample, /NEXT_PUBLIC_CONTRACT_HAS_TOKEN_GETTER=1/);
  assert.match(envExample, /NEXT_PUBLIC_CONTRACT_REQUIRES_EPOCH_BOUND_BETS=1/);
  assert.match(
    envExample,
    /distinct from CHAT_AUTH_SECRET, NEXTAUTH_SECRET, HEALTH_DIAGNOSTICS_SECRET, and TRUST_PROXY_SECRET[\s\S]*ADMIN_AUTH_SECRET=/,
  );
}

async function main() {
  try {
    runUnitSecretCollisionChecks();
    runRuntimeSecretCollisionChecks();
    runCheckOwnerRemovalChecks();
    await runConfigDriftChecks();
    console.log("test-m1-security-config: ALL PASSED");
  } finally {
    rmSync(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });

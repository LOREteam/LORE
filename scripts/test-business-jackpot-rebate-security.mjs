import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as walletSettingsDeepScanPanelModule from "../app/components/wallet/WalletSettingsDeepScanPanel.tsx";
import * as jackpotShareVerificationModule from "../app/lib/jackpotShareVerification.ts";

const { WalletSettingsDeepScanPanel } = walletSettingsDeepScanPanelModule.default ?? walletSettingsDeepScanPanelModule;
const jackpotShareVerification = jackpotShareVerificationModule.default ?? jackpotShareVerificationModule;

function testJackpotShareVerification() {
  const txHash = `0x${"a".repeat(64)}`;
  const blockHash = `0x${"b".repeat(64)}`;
  const finalizedEvent = ({ epoch = "42", kind = "daily", amount = "123.45", logIndex = "7" } = {}) => ({
    epoch,
    kind,
    amount,
    txHash,
    eventId: `${txHash}:${logIndex}`,
    logIndex,
    blockHash,
    blockNumber: "100",
    finalizedAtBlock: "110",
  });
  const verified = jackpotShareVerification.selectVerifiedJackpotShare([
    finalizedEvent(),
  ], ` ${txHash.toUpperCase()}:0007 `);
  assert.deepEqual(verified, { eventId: `${txHash}:7`, txHash, logIndex: "7", epoch: "42", kind: "daily", amount: "123.45" });
  assert.equal(jackpotShareVerification.selectVerifiedJackpotShare([], txHash), null);
  assert.equal(jackpotShareVerification.selectVerifiedJackpotShare([finalizedEvent()], "0xdead"), null);
  assert.equal(jackpotShareVerification.selectVerifiedJackpotShare([finalizedEvent()], `${txHash}:8`), null);
  assert.deepEqual(
    jackpotShareVerification.selectVerifiedJackpotShare([finalizedEvent()], txHash),
    verified,
    "legacy transaction URLs must resolve only when exactly one finalized canonical event matches",
  );
  assert.equal(
    jackpotShareVerification.selectVerifiedJackpotShare([
      finalizedEvent({ amount: "1", logIndex: "7" }),
      finalizedEvent({ epoch: "43", kind: "weekly", amount: "2", logIndex: "8" }),
    ], txHash),
    null,
    "one transaction with multiple events must not leave a legacy URL ambiguous",
  );
  assert.deepEqual(
    jackpotShareVerification.selectVerifiedJackpotShare([
      finalizedEvent({ amount: "1", logIndex: "7" }),
      finalizedEvent({ kind: "weekly", amount: "2", logIndex: "8" }),
    ], `${txHash}:8`),
    { eventId: `${txHash}:8`, txHash, logIndex: "8", epoch: "42", kind: "weekly", amount: "2" },
    "canonical event URLs must select exactly one finalized event without inventing an aggregate amount",
  );
}

function renderWalletDeepScanPanel({
  deepScanWins = null,
  deepScanScanning = false,
  deepScanClaiming = false,
  deepScanProgress = "",
} = {}) {
  return renderToStaticMarkup(createElement(WalletSettingsDeepScanPanel, {
    deepScanWins,
    deepScanScanning,
    deepScanClaiming,
    deepScanProgress,
    onDeepScan: () => {},
    onDeepScanStop: () => {},
    onDeepClaimOne: () => {},
    onDeepClaimAll: () => {},
  }));
}

function readPublicRouteFailureBehavior() {
  const forbiddenDbParent = join(
    tmpdir(),
    `lore-route-failure-no-db-${process.pid}-${Date.now()}`,
  );
  const forbiddenDbPath = join(forbiddenDbParent, "lore-v11.sqlite");
  if (existsSync(forbiddenDbParent)) {
    throw new Error("public route failure probe DB poison path already exists");
  }
  const urls = {
    deposits: new URL("../app/api/deposits/route.ts", import.meta.url).href,
    jackpots: new URL("../app/api/jackpots/route.ts", import.meta.url).href,
    storage: new URL("../server/storage.ts", import.meta.url).href,
    dataBridge: new URL("../app/api/_lib/dataBridge.ts", import.meta.url).href,
    limiter: new URL("../app/api/_lib/sharedRateLimit.ts", import.meta.url).href,
    logger: new URL("../app/api/_lib/routeError.ts", import.meta.url).href,
    reward: new URL("../app/api/_lib/rewardSummary.ts", import.meta.url).href,
    constants: new URL("../app/lib/constants.ts", import.meta.url).href,
    jackpotService: new URL("../app/api/_lib/jackpotsService.ts", import.meta.url).href,
    versioned: new URL("../app/api/_lib/versionedRouteCache.ts", import.meta.url).href,
  };
  const script = [
    'const { mock } = await import("node:test");',
    `const urls = ${JSON.stringify(urls)};`,
    'const calls = { depositReads: 0, jackpotReads: 0, networkAccesses: 0, limiterBuckets: [], logged: 0 };',
    'const storageMock = mock.module(urls.storage, { namedExports: {',
    '  readJsonPath: () => null, patchJsonPath: () => {},',
    '  getMetaBigInt: () => 1n, getMetaNumber: () => 1,',
    '  getCanonicalLastIndexedBlock: () => 1n,',
    '  getUserBetsMap: () => { calls.depositReads += 1; throw new Error("fixture-private-deposit"); },',
    '} });',
    'const publicClient = new Proxy({}, { get() {',
    '  calls.networkAccesses += 1;',
    '  throw new Error("fixture network forbidden");',
    '} });',
    'const dataBridgeMock = mock.module(urls.dataBridge, { namedExports: {',
    '  CONTRACT_ADDRESS: "0x1111111111111111111111111111111111111111",',
    '  CONTRACT_DEPLOY_BLOCK: 0n,',
    '  filterByCurrentEpoch: (rows) => rows,',
    '  isSafePositiveInteger: (value) => Number.isSafeInteger(value) && value > 0,',
    '  publicClient,',
    '} });',
    'const rewardMock = mock.module(urls.reward, { namedExports: {',
    '  loadRewardMapsForUserEpochs: async () => ({ epochs: {}, rewards: {} }),',
    '} });',
    'const limiterMock = mock.module(urls.limiter, { namedExports: {',
    '  enforceSharedRateLimit: async (_request, options) => {',
    '    calls.limiterBuckets.push(options.bucket);',
    '    return null;',
    '  },',
    '} });',
    'const loggerMock = mock.module(urls.logger, { namedExports: {',
    '  logRouteError: () => { calls.logged += 1; },',
    '} });',
    'const constantsMock = mock.module(urls.constants, { namedExports: {',
    '  GAME_ABI: [],',
    '} });',
    'const jackpotServiceMock = mock.module(urls.jackpotService, { namedExports: {',
    '  readJackpotPayload: async () => { calls.jackpotReads += 1; throw new Error("fixture-private-jackpot"); },',
    '} });',
    'const versionedMock = mock.module(urls.versioned, { namedExports: {',
    '  startVersionedBackgroundRefresh: () => {},',
    '  startVersionedInflightBuild: ({ build }) => ({ buildPromise: Promise.resolve().then(build) }),',
    '} });',
    'const read = async (routeUrl, input, sentinel) => {',
    '  const imported = await import(routeUrl + "?public-failure-probe=1");',
    '  const route = typeof imported.GET === "function" ? imported : (imported.default ?? imported);',
    '  const response = await route.GET(input);',
    '  const body = await response.json();',
    '  return {',
    '    status: response.status,',
    '    cacheControl: response.headers.get("cache-control"),',
    '    body,',
    '    leaked: JSON.stringify(body).includes(sentinel),',
    '  };',
    '};',
    'let output;',
    'try {',
    '  const { NextRequest } = await import("next/server");',
    '  const user = "0x0000000000000000000000000000000000000001";',
    '  const deposits = await read(urls.deposits, new NextRequest(`https://example.test/api/deposits?user=${user}`), "fixture-private-deposit");',
    '  const jackpots = await read(urls.jackpots, new Request("https://example.test/api/jackpots"), "fixture-private-jackpot");',
    '  output = {',
    '    deposits, jackpots,',
    '    calls,',
    '  };',
    '} finally {',
    '  versionedMock.restore(); jackpotServiceMock.restore(); constantsMock.restore();',
    '  loggerMock.restore(); limiterMock.restore(); rewardMock.restore();',
    '  dataBridgeMock.restore(); storageMock.restore();',
    '}',
    'console.log(JSON.stringify(output));',
    'process.exit(0);',
  ].join("\n");
  const result = spawnSync(
    process.execPath,
    [
      "--no-warnings",
      "--experimental-test-module-mocks",
      "--import",
      "tsx",
      "--input-type=module",
      "--eval",
      script,
    ],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        LORE_DB_PATH: forbiddenDbPath,
        TSX_DISABLE_CACHE: "1",
      },
      maxBuffer: 512 * 1024,
      timeout: 30_000,
      windowsHide: true,
    },
  );
  if (existsSync(forbiddenDbParent)) {
    throw new Error("public route failure probe opened its fail-closed DB path");
  }
  if (result.status !== 0) {
    throw new Error(
      result.stderr.trim() || result.error?.message || "public route failure probe failed",
    );
  }
  return JSON.parse(result.stdout.trim());
}

export function runWalletDeepScanPanelBehaviorTests() {
  const initialHtml = renderWalletDeepScanPanel();
  assert.match(
    initialHtml,
    /Recovery scan for older rewards\. It walks historical epochs in bounded batches and can be stopped any time\./,
  );
  assert.match(initialHtml, />Start Recovery Scan<\/button>/);

  const scanningHtml = renderWalletDeepScanPanel({
    deepScanScanning: true,
    deepScanProgress: "Scanned 24 of 40 epochs",
  });
  assert.match(
    scanningHtml,
    /<div role="status" aria-live="polite" aria-busy="true"[\s\S]*?<svg aria-hidden="true"/,
  );
  assert.match(scanningHtml, />Scanned 24 of 40 epochs<\/span>/);
  assert.match(scanningHtml, />Stop Scan<\/button>/);

  const completedHtml = renderWalletDeepScanPanel({
    deepScanWins: [],
    deepScanProgress: "Recovery scan complete",
  });
  assert.match(
    completedHtml,
    /<div role="status" aria-live="polite"[\s\S]*?<svg aria-hidden="true"/,
  );
  assert.match(completedHtml, />All rewards claimed<\/span>/);
  assert.match(completedHtml, />Scan Again<\/button>/);

  const largeAmountHtml = renderWalletDeepScanPanel({
    deepScanWins: [{
      epoch: "42",
      amountWei: "9007199254740993123456789000000000",
    }],
    deepScanProgress: "Found 1 reward",
  });
  assert.match(largeAmountHtml, />9,007,199,254,740,993\.12 LINEA<\/span>/);
  assert.doesNotMatch(largeAmountHtml, /9,007,199,254,740,994/);

  for (const html of [initialHtml, scanningHtml, completedHtml, largeAmountHtml]) {
    assert.doesNotMatch(html, /Scans ALL epochs|Start Full Scan/);
  }
}

export function runJackpotSecurityTests() {
  testJackpotShareVerification();
  runWalletDeepScanPanelBehaviorTests();

  const jackpotsServiceSource = readFileSync("app/api/_lib/jackpotsService.ts", "utf8");
  assert.match(
    jackpotsServiceSource,
    /JACKPOT_LOG_SCAN_CHUNK = 10_000n[\s\S]*JACKPOT_BOOTSTRAP_SCAN_CHUNK = 10_000n/,
    "jackpot RPC scans must stay within the Linea public RPC 10k-block range limit",
  );
  assert.match(
    jackpotsServiceSource,
    /message\.includes\("range"\) && message\.includes\("exceeds limit"\)/,
    "jackpot RPC scans must recognize provider block-range limit errors",
  );
  assert.match(
    jackpotsServiceSource,
    /formatLineaWeiDisplayNumber[\s\S]*function toDisplayNumberWei\(value: bigint\)[\s\S]*return formatLineaWeiDisplayNumber\(value\)/,
    "jackpot service amountNum compatibility fields must derive from bounded raw-wei formatting",
  );
  assert.match(
    jackpotsServiceSource,
    /if \(seedJackpots\.length === 0\)[\s\S]*commitJackpotResponseCache\(\{ jackpots: \[\] \}[\s\S]*maybeStartJackpotRecovery\(\[\]\)[\s\S]*return \{ payload, source: "rebuilt" \}/,
    "empty jackpot storage must return immediately and recover in the background",
  );
  assert.doesNotMatch(
    jackpotsServiceSource,
    /await buildJackpotsPayload\(\{[\s\S]{0,180}seedJackpots: \[\]/,
    "empty jackpot storage must not block the HTTP request on historical RPC recovery",
  );
  const jackpotRuntimeProbe = spawnSync(
    process.execPath,
    ["node_modules/tsx/dist/cli.mjs", "scripts/test-jackpot-api-admission.ts"],
    { cwd: process.cwd(), encoding: "utf8" },
  );
  assert.equal(
    jackpotRuntimeProbe.status,
    0,
    jackpotRuntimeProbe.stderr || jackpotRuntimeProbe.stdout || jackpotRuntimeProbe.error?.message,
  );
  assert.match(
    jackpotRuntimeProbe.stdout,
    /^jackpot API admission tests passed \(runtime 5 groups, 4 mutants killed\)\s*$/,
    "jackpot admission, finality, cache, public-output, and fault behavior probe must complete",
  );

  const publicRouteFailureBehavior = readPublicRouteFailureBehavior();
  assert.deepEqual(
    publicRouteFailureBehavior.deposits,
    {
      status: 500,
      cacheControl: "no-store, no-cache, must-revalidate",
      body: { deposits: [], error: "Unable to load deposits" },
      leaked: false,
    },
    "deposits API failures must stay no-store and must not expose raw storage errors",
  );
  assert.deepEqual(
    {
      route: publicRouteFailureBehavior.jackpots,
      calls: publicRouteFailureBehavior.calls,
    },
    {
      route: {
        status: 500,
        cacheControl: "no-store, no-cache, must-revalidate",
        body: { jackpots: [], error: "Unable to load jackpots" },
        leaked: false,
      },
      calls: {
        depositReads: 1,
        jackpotReads: 1,
        networkAccesses: 0,
        limiterBuckets: ["api-deposits", "api-jackpots"],
        logged: 2,
      },
    },
    "jackpots API failures must stay no-store, hide raw service errors, and exercise every mocked route branch",
  );
}

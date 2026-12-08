import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { encodeFunctionData, type PublicClient } from "viem";
import { APP_CHAIN_ID, CONTRACT_ADDRESS, GAME_ABI } from "../app/lib/constants";
import { resolveEffectiveMiningWriteContract } from "../app/hooks/useMining";
import { createChainSwitchingWriteForwarder } from "../app/hooks/usePageMiningOptions";
import {
  clearReservedBetNonce,
  consumeReservedBetNonce,
  recordReservedBetNonce,
} from "../app/hooks/useMiningStandardBetPath";
import {
  executeAutoMineBetLoop,
  resolveSubmittedBetNonce,
} from "../app/hooks/useMiningRoundBetting";
import {
  MAX_STANDING_EPOCHS,
  formatVaultActionError,
  resolveVaultTxGasAndFees,
} from "../app/hooks/useVaultAndStandingOrder";
import {
  hasSufficientEthForTokenWithdraw,
  resolveVaultAndClaimableTotalWei,
} from "../app/hooks/useWalletActions";
import { WalletSettingsOverviewPanel } from "../app/components/wallet/WalletSettingsOverviewPanel";
import {
  MAX_REINVEST_CLAIM_EPOCHS,
  computeReinvestNetPullWei,
  selectReinvestWins,
} from "../app/hooks/useMiningReinvest";
import { shouldTriggerZeroCountdownRefetch } from "../app/hooks/useGameCountdown";
import { shouldTriggerBlockZeroRefetch } from "../app/hooks/useGameData";
import { getGameGridReadQueryFlags } from "../app/hooks/useGameGridReads";
import { shouldRunRewardScan } from "../app/hooks/useRewardScanner";
import {
  buildDeepClaimSkippedNotice,
  validateNextClaimCandidateCursor,
} from "../app/hooks/useDeepRewardScan";
import { computeAutoMinerCostAndBalance } from "../app/hooks/useAutoMinerForm";
import {
  resolveRevealAudioAction,
  type RevealAudioCycleState,
} from "../app/hooks/usePageRuntimeEffects";

const ACTOR_A = "0x1111111111111111111111111111111111111111" as const;
const ACTOR_B = "0x2222222222222222222222222222222222222222" as const;
const TX_HASH = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;

async function testTask11ForwardWriteContract() {
  const calls: string[] = [];
  const externalForwarder = createChainSwitchingWriteForwarder({
    hasEmbeddedWallet: false,
    activeExternalChainId: 1,
    appChainId: APP_CHAIN_ID,
    ensureExternalWalletOnAppChain: async () => {
      calls.push("switch");
    },
    writeContractAsync: async () => {
      calls.push("write");
      return TX_HASH;
    },
  });
  const hash = await externalForwarder({ functionName: "placeBatchBetsBitmapForEpoch" });
  assert.equal(hash, TX_HASH);
  assert.deepEqual(calls, ["switch", "write"], "external wallet on wrong chain must switch before writing");

  calls.length = 0;
  const embeddedForwarder = createChainSwitchingWriteForwarder({
    hasEmbeddedWallet: true,
    activeExternalChainId: 1,
    appChainId: APP_CHAIN_ID,
    ensureExternalWalletOnAppChain: async () => {
      calls.push("switch");
    },
    writeContractAsync: async () => {
      calls.push("write");
      return TX_HASH;
    },
  });
  await embeddedForwarder({ functionName: "placeBatchBetsBitmapForEpoch" });
  assert.deepEqual(calls, ["write"], "embedded wallet must skip external chain switch");

  const injected = async () => TX_HASH;
  const wagmiFallback = async () => ("0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as const);
  assert.equal(
    resolveEffectiveMiningWriteContract(injected, wagmiFallback),
    injected,
    "useMining must prefer injected forwardWriteContractAsync over wagmi default",
  );
  assert.equal(
    resolveEffectiveMiningWriteContract(undefined, wagmiFallback),
    wagmiFallback,
    "useMining must fall back to wagmi writeContractAsync when omitted",
  );

  const clientRuntimeSource = readFileSync("app/hooks/useLineaOreClientRuntime.ts", "utf8");
  const hubRuntimeSource = readFileSync("app/hooks/useLineaOreHubRuntime.ts", "utf8");
  const pageMiningOptionsSource = readFileSync("app/hooks/usePageMiningOptions.ts", "utf8");
  assert.match(clientRuntimeSource, /useLineaOreWalletRuntime\(\{[\s\S]*writeContractAsync:\s*forwardWriteContractAsync/);
  assert.match(clientRuntimeSource, /useLineaOreHubRuntime\(\{[\s\S]*writeContractAsync:\s*forwardWriteContractAsync/);
  assert.match(hubRuntimeSource, /usePageMiningOptions\(\{[\s\S]*writeContractAsync/);
  assert.match(pageMiningOptionsSource, /return useMemo\(\(\) => \(\{[\s\S]*writeContractAsync/);
}

async function testTask10AutoMinerActualNonceTracking() {
  const pendingNonce = 10;
  const actualReservedNonce = 12;
  const pendingBetRef: { current: { submittedAt: number; nonce: number } | null } = { current: null };

  const fakeClient = {
    getTransactionCount: async ({ blockTag }: { blockTag: "latest" | "pending" }) =>
      blockTag === "latest" ? pendingNonce : pendingNonce,
    readContract: async () => 50n,
  } as unknown as PublicClient;

  // Case A: direct 7-arg callback propagation
  clearReservedBetNonce(ACTOR_A);
  const resCallback = await executeAutoMineBetLoop({
    actorAddress: ACTOR_A,
    autoMineActive: () => true,
    betPendingGraceMs: 10_000,
    betPendingStaleMs: 60_000,
    currentEpoch: 50n,
    currentRoundIndex: 0,
    forceReplacePendingNonceGap: 3,
    getBumpedFees: async () => ({ maxFeePerGas: 100n, maxPriorityFeePerGas: 10n }),
    gasBumpBase: 100n,
    gasBumpReplacementStep: 15n,
    maxBetAttempts: 1,
    networkBackoffInitialMs: 50,
    networkBackoffMaxMs: 100,
    onProgress: () => undefined,
    pendingBetRef,
    placeBets: async () => "confirmed",
    placeBetsSilent: async (_tiles, _amt, _gas, _nonce, _epoch, _assert, onSubmissionNonce) => {
      onSubmissionNonce?.(actualReservedNonce);
      return "pending";
    },
    publicClient: fakeClient,
    readSilentSend: () => (() => Promise.resolve(TX_HASH)),
    rounds: 1,
    singleAmountRaw: 100n,
    tilesToBet: [1, 2],
    roundCandidateEpochs: [50n],
    effectiveBlocks: 2,
    getRetryDelayMs: () => 50,
  }).catch((err: unknown) => {
    assert.equal((err as Error)?.name, "TransactionReceiptTimeoutError");
    return null;
  });
  assert.equal(resCallback, null);
  assert.equal(
    pendingBetRef.current?.nonce,
    actualReservedNonce,
    "pendingBetRef must capture actual reserved nonce from onSubmissionNonce instead of stale pendingNonce",
  );

  // Case B: production 5-arg adapter simulation via per-actor reserved nonce map + ambiguous send error
  pendingBetRef.current = null;
  clearReservedBetNonce(ACTOR_A);
  const resAdapter = await executeAutoMineBetLoop({
    actorAddress: ACTOR_A,
    autoMineActive: () => true,
    betPendingGraceMs: 10_000,
    betPendingStaleMs: 60_000,
    currentEpoch: 50n,
    currentRoundIndex: 0,
    forceReplacePendingNonceGap: 3,
    getBumpedFees: async () => ({ maxFeePerGas: 100n, maxPriorityFeePerGas: 10n }),
    gasBumpBase: 100n,
    gasBumpReplacementStep: 15n,
    maxBetAttempts: 1,
    networkBackoffInitialMs: 50,
    networkBackoffMaxMs: 100,
    onProgress: () => undefined,
    pendingBetRef,
    placeBets: async () => "confirmed",
    placeBetsSilent: async () => {
      recordReservedBetNonce(ACTOR_A, actualReservedNonce + 1);
      throw Object.assign(new Error("Privy sendTransaction timed out"), { name: "WalletSendTimeoutError" });
    },
    publicClient: fakeClient,
    readSilentSend: () => (() => Promise.resolve(TX_HASH)),
    rounds: 1,
    singleAmountRaw: 100n,
    tilesToBet: [1, 2],
    roundCandidateEpochs: [50n],
    effectiveBlocks: 2,
    getRetryDelayMs: () => 50,
  }).catch((err: unknown) => {
    assert.equal((err as Error)?.name, "TransactionReceiptTimeoutError");
    return null;
  });
  assert.equal(resAdapter, null);
  assert.equal(
    (pendingBetRef.current as { submittedAt: number; nonce: number } | null)?.nonce,
    actualReservedNonce + 1,
    "pendingBetRef must recover exact reserved nonce through 5-arg adapter on ambiguous send error",
  );
  assert.equal(consumeReservedBetNonce(ACTOR_A), null, "reserved nonce must be consumed once captured");

  assert.equal(
    resolveSubmittedBetNonce({
      callbackNonce: undefined,
      reservedNonce: 17,
      persistedPendingNonce: 15,
      fallbackPendingNonce: 10,
    }),
    17,
  );
  assert.equal(
    resolveSubmittedBetNonce({
      callbackNonce: undefined,
      reservedNonce: null,
      persistedPendingNonce: 15,
      fallbackPendingNonce: 10,
    }),
    15,
  );
}

async function testTask3And14aVaultSafetyAndErrors() {
  assert.equal(MAX_STANDING_EPOCHS, 1000);
  const vaultSource = readFileSync("app/hooks/useVaultAndStandingOrder.ts", "utf8");
  assert.doesNotMatch(vaultSource, /functionName:\s*"MAX_STANDING_EPOCHS"/, "dead MAX_STANDING_EPOCHS RPC call must be removed");
  assert.match(vaultSource, /inFlightRef\.current/, "useVaultAndStandingOrder must guard concurrent sends with inFlightRef");

  // Lock ordering check in source: ensureAllowance before acquireEoaNonceLockLease (2-step path), and release before waitReceipt
  const ensureIdx = vaultSource.indexOf("await ensureAllowance(");
  const acquireIdx = vaultSource.indexOf("lease = await acquireEoaNonceLockLease(", ensureIdx);
  const waitIdx = vaultSource.indexOf("waitForPendingMiningReceiptAgreement(", acquireIdx);
  const innerFinallyReleaseIdx = vaultSource.indexOf("lease?.release();", acquireIdx);
  assert.ok(ensureIdx > 0 && acquireIdx > ensureIdx, "ensureAllowance must execute before acquireEoaNonceLockLease");
  assert.ok(innerFinallyReleaseIdx > acquireIdx && innerFinallyReleaseIdx < waitIdx, "EOA nonce lease must release right after broadcast before receipt wait");

  // Gas revert propagation check: must throw on estimateContractGas revert instead of returning fallbackMinGas
  const revertingPublicClient = {
    estimateContractGas: async () => {
      throw new Error("execution reverted: BettingClosed()");
    },
    estimateFeesPerGas: async () => ({ maxFeePerGas: 100n, maxPriorityFeePerGas: 10n }),
  } as unknown as PublicClient;

  await assert.rejects(
    () =>
      resolveVaultTxGasAndFees({
        publicClient: revertingPublicClient,
        account: ACTOR_A,
        functionName: "deposit",
        args: [1000n],
        fallbackMinGas: 95_000n,
        estimateLineaFn: async () => null,
      }),
    /BettingClosed/,
    "estimateContractGas revert must abort instead of falling back to fallbackMinGas",
  );

  const validPublicClient = {
    estimateContractGas: async () => 120_000n,
    estimateFeesPerGas: async () => ({ maxFeePerGas: 100n, maxPriorityFeePerGas: 10n }),
  } as unknown as PublicClient;
  const resolvedGas = await resolveVaultTxGasAndFees({
    publicClient: validPublicClient,
    account: ACTOR_A,
    functionName: "deposit",
    args: [1000n],
    fallbackMinGas: 95_000n,
    estimateLineaFn: async () => null,
  });
  assert.equal(resolvedGas.gas, 175_000n, "valid estimateContractGas should apply 125% + 25k buffer");

  // Real V11 custom error mappings
  assert.match(formatVaultActionError(new Error("NothingToCancel()")), /No active Batch order/i);
  assert.match(formatVaultActionError(new Error("InvalidStandingEpochs()")), /between 2 and 1000/i);
  assert.match(formatVaultActionError(new Error("EpochEnded()")), /Round already advanced/i);
  assert.match(formatVaultActionError(new Error("BettingClosed()")), /Betting is closed/i);
  assert.match(formatVaultActionError(new Error("RevealBlockNotReached()")), /finalizing/i);
  assert.match(formatVaultActionError(new Error("SoloStandingEpochCannotResolve()")), /Solo Guard/i);
  assert.match(formatVaultActionError(new Error("SafeERC20FailedOperation(0x0)")), /Insufficient LINEA balance or token approval/i);
  assert.match(formatVaultActionError(new Error("EoaNonceLockError: contended")), /Another transaction/i);
}

function testTask4VaultAndRewardsTruthfulUi() {
  // Vault = 0n, activeBetWin = 500n -> totalWei = 500n (claim allowed!)
  const unsettledOnly = resolveVaultAndClaimableTotalWei(0n, [0n, 300n, 200n, 0n, 0n, 0]);
  assert.deepEqual(unsettledOnly, {
    totalWei: 500n,
    vaultWei: 0n,
    pendingPayoutsWei: 500n,
  });

  // Fallback when getTotalClaimable unavailable (undefined or non-tuple)
  const fallbackOnly = resolveVaultAndClaimableTotalWei(1234n, undefined);
  assert.deepEqual(fallbackOnly, {
    totalWei: 1234n,
    vaultWei: 1234n,
    pendingPayoutsWei: 0n,
  });

  const html = renderToStaticMarkup(
    React.createElement(WalletSettingsOverviewPanel, {
      connectedWalletAddress: ACTOR_A,
      embeddedWalletAddress: ACTOR_B,
      connectedResolverRewards: "1.5000",
      connectedResolverRewardsWei: 15n * 10n ** 17n,
      embeddedResolverRewards: "2.0000",
      embeddedResolverRewardsWei: 2n * 10n ** 18n,
      isClaimingConnectedResolverRewards: false,
      isClaimingEmbeddedResolverRewards: false,
      onClaimConnectedResolverRewards: () => undefined,
      onClaimEmbeddedResolverRewards: () => undefined,
      reducedMotion: false,
    }),
  );
  assert.match(html, /Vault &amp; Rewards/);
  assert.match(html, /Vault \+ pending payouts/);
  assert.match(html, /Includes Vault deposits, Batch refunds, resolver fees, and unsettled round\/Batch payouts/);
  assert.match(html, /Withdraw &amp; Claim Connected/);
  assert.match(html, /Withdraw &amp; Claim Privy/);
  assert.doesNotMatch(html, />Resolver Rewards</);
}

function testTask5ReinvestLogic() {
  const manyWins = Array.from({ length: 150 }, (_, idx) => ({
    epoch: String(1000 - idx),
    amountWei: "10",
  }));
  const selection = selectReinvestWins(manyWins);
  assert.equal(MAX_REINVEST_CLAIM_EPOCHS, 128);
  assert.equal(selection.claimEpochs.length, 128, "reinvest must cap claimEpochs at 128");
  assert.equal(selection.selectedEpochIds.length, 128);
  assert.equal(selection.selectedEpochIds[0], "1000");
  assert.equal(selection.selectedEpochIds[127], "873");

  // netPullWei strictly uses selected claimable + vaultBal (ignores unrelated active/standing bets)
  assert.equal(
    computeReinvestNetPullWei({
      totalCostWei: 1000n,
      claimableWinWei: 400n,
      claimableNearMissWei: 100n,
      vaultBalanceWei: 200n,
    }),
    300n,
  );
  assert.equal(
    computeReinvestNetPullWei({
      totalCostWei: 500n,
      claimableWinWei: 400n,
      claimableNearMissWei: 100n,
      vaultBalanceWei: 200n,
    }),
    0n,
  );

  const reinvestSource = readFileSync("app/hooks/useMiningReinvest.ts", "utf8");
  assert.match(reinvestSource, /functionName:\s*"getClaimableSummary"/);
  assert.doesNotMatch(reinvestSource, /functionName:\s*"getTotalClaimable"/);
  const ensureAllowanceIdx = reinvestSource.indexOf("await ensureAllowance(");
  const acquireLockIdx = reinvestSource.indexOf("acquireEoaNonceLockLease(");
  const releaseLockIdx = reinvestSource.indexOf("lease?.release();", acquireLockIdx);
  const waitReceiptIdx = reinvestSource.indexOf("const receiptState = await waitForPendingMiningReceiptAgreement(", acquireLockIdx);
  assert.ok(ensureAllowanceIdx > 0 && acquireLockIdx > ensureAllowanceIdx, "reinvest must run ensureAllowance before acquiring EOA nonce lease");
  assert.ok(releaseLockIdx > acquireLockIdx && releaseLockIdx < waitReceiptIdx, "reinvest must release EOA nonce lease right after broadcast");
}

function testTask13SseRpcGating() {
  assert.equal(
    shouldTriggerZeroCountdownRefetch({
      nextTimeLeft: 0,
      liveContractReadsEnabled: false,
      isRevealing: false,
      isPageVisible: true,
      nowMs: 20_000,
      lastRetryAtMs: 1_000,
    }),
    false,
    "countdown retry must stay disabled in SSE mode",
  );
  assert.equal(
    shouldTriggerZeroCountdownRefetch({
      nextTimeLeft: 0,
      liveContractReadsEnabled: true,
      isRevealing: false,
      isPageVisible: true,
      nowMs: 20_000,
      lastRetryAtMs: 1_000,
    }),
    true,
  );
  assert.equal(shouldTriggerBlockZeroRefetch(false), false);
  assert.equal(shouldTriggerBlockZeroRefetch(true), true);

  assert.deepEqual(
    getGameGridReadQueryFlags({
      liveContractReadsEnabled: false,
      isRevealing: true,
      resolvedCurrentEpoch: 43n,
      gridDisplayEpochBigInt: 42n,
    }),
    {
      epochQueriesEnabled: false,
      tileQueryEnabled: true,
      gridEpochQueryEnabled: true,
    },
    "tileQueryEnabled must enable during reveal even when liveContractReadsEnabled is false",
  );
  assert.deepEqual(
    getGameGridReadQueryFlags({
      liveContractReadsEnabled: false,
      isRevealing: false,
      resolvedCurrentEpoch: 43n,
      gridDisplayEpochBigInt: 42n,
    }),
    {
      epochQueriesEnabled: false,
      tileQueryEnabled: false,
      gridEpochQueryEnabled: false,
    },
  );
}

function testTask22HelpersAndAudioRace() {
  // useRewardScanner off-Hub manual vs auto scan
  assert.equal(
    shouldRunRewardScan({
      isAutoScan: false,
      enabled: false,
      isPageVisible: false,
      hasPublicClient: true,
      hasCurrentEpoch: true,
      hasAddress: true,
    }),
    true,
    "manual/post-tx scanRewards must run off-Hub",
  );
  assert.equal(
    shouldRunRewardScan({
      isAutoScan: true,
      enabled: false,
      isPageVisible: true,
      hasPublicClient: true,
      hasCurrentEpoch: true,
      hasAddress: true,
    }),
    false,
    "auto scanRewards must remain gated on enabled && isPageVisible",
  );

  // useDeepRewardScan cursor === 0 and partial skip notice
  assert.equal(validateNextClaimCandidateCursor(0, null), 0, "cursor 0 must not be rejected as falsy");
  assert.equal(validateNextClaimCandidateCursor(0, 5), 0, "descending to cursor 0 must be accepted");
  assert.throws(() => validateNextClaimCandidateCursor(null, 5), /did not advance/);
  assert.throws(() => validateNextClaimCandidateCursor(5, 5), /did not advance/);
  assert.throws(() => validateNextClaimCandidateCursor(-1, 5), /did not advance/);
  assert.equal(buildDeepClaimSkippedNotice(0, 2), null);
  assert.match(buildDeepClaimSkippedNotice(2, 0) ?? "", /no longer claimable/);
  assert.match(buildDeepClaimSkippedNotice(2, 3) ?? "", /2 rewards could not be claimed and were skipped/);

  // useWalletActions ETH gas check
  assert.equal(hasSufficientEthForTokenWithdraw(0n, 0n), false, "zero ETH must block LINEA withdraw");
  assert.equal(hasSufficientEthForTokenWithdraw(100n, 500n), false);
  assert.equal(hasSufficientEthForTokenWithdraw(500n, 500n), true);
  assert.equal(hasSufficientEthForTokenWithdraw(10n ** 30n, 0n), true);
  assert.equal(hasSufficientEthForTokenWithdraw(undefined, 500n), true);

  // Check withdraw reset to "" & early setIsDepositingToken(true) & claimLease release in source
  const walletActionsSource = readFileSync("app/hooks/useWalletActions.ts", "utf8");
  assert.match(walletActionsSource, /setWithdrawAmount\(""\)/);
  assert.match(walletActionsSource, /setWithdrawEthAmount\(""\)/);
  assert.doesNotMatch(walletActionsSource, /setWithdrawAmount\("0\.0"\)/);
  assert.doesNotMatch(walletActionsSource, /setWithdrawEthAmount\("0\.0"\)/);
  const depositStart = walletActionsSource.indexOf("const handleDepositTokenToEmbedded");
  const setDepIdx = walletActionsSource.indexOf("setIsDepositingToken(true);", depositStart);
  const readBalIdx = walletActionsSource.indexOf("publicClient.readContract(", depositStart);
  assert.ok(setDepIdx > depositStart && setDepIdx < readBalIdx, "setIsDepositingToken(true) must fire before async balanceOf");

  // useAutoMinerForm bigint + vaultBalance precision
  const floatEdge = computeAutoMinerCostAndBalance({
    displayBetSize: "0.1",
    resolvedTargets: 3,
    resolvedCycles: 1,
    formattedBalance: "0.3",
  });
  assert.equal(floatEdge.insufficientBalance, false, "0.1 * 3 * 1 must equal 0.3 exactly in bigint");

  const oneWeiShort = computeAutoMinerCostAndBalance({
    displayBetSize: "0.1",
    resolvedTargets: 3,
    resolvedCycles: 1,
    balanceWei: 300_000_000_000_000_000n - 1n,
    vaultBalanceWei: 0n,
  });
  assert.equal(oneWeiShort.insufficientBalance, true, "1 wei deficit must be detected");

  const coveredByVault = computeAutoMinerCostAndBalance({
    displayBetSize: "0.1",
    resolvedTargets: 3,
    resolvedCycles: 1,
    balanceWei: 100_000_000_000_000_000n,
    vaultBalanceWei: 200_000_000_000_000_000n,
  });
  assert.equal(coveredByVault.insufficientBalance, false, "vaultBalanceWei must count toward Auto-Miner balance");

  // usePageRuntimeEffects reveal/win audio race
  let cycle: RevealAudioCycleState = { playedReveal: false, playedOutcome: null };
  // Case 1: late winningTileId
  let step = resolveRevealAudioAction(cycle, { isRevealing: true, winningTileId: null, hasMyWinningBet: false });
  cycle = step.nextState;
  assert.deepEqual(step.immediateSounds, []);
  step = resolveRevealAudioAction(cycle, { isRevealing: true, winningTileId: 5, hasMyWinningBet: true });
  cycle = step.nextState;
  assert.deepEqual(step.immediateSounds, ["reveal", "myWin"]);
  assert.equal(step.cancelWinFallback, true);
  // Subsequent render in same cycle does not replay
  step = resolveRevealAudioAction(cycle, { isRevealing: true, winningTileId: 5, hasMyWinningBet: true });
  cycle = step.nextState;
  assert.deepEqual(step.immediateSounds, []);

  // Case 2: late hasMyWinningBet (winningTileId arrives first, then hasMyWinningBet)
  cycle = resolveRevealAudioAction(cycle, { isRevealing: false, winningTileId: null, hasMyWinningBet: false }).nextState;
  step = resolveRevealAudioAction(cycle, { isRevealing: true, winningTileId: 7, hasMyWinningBet: false });
  cycle = step.nextState;
  assert.deepEqual(step.immediateSounds, ["reveal"]);
  assert.equal(step.scheduleWinFallback, true);
  step = resolveRevealAudioAction(cycle, { isRevealing: true, winningTileId: 7, hasMyWinningBet: true });
  cycle = step.nextState;
  assert.deepEqual(step.immediateSounds, ["myWin"]);
  assert.equal(step.cancelWinFallback, true, "late myWin must cancel scheduled generic win sound");

  // Ensure encodeFunctionData/GAME_ABI/CONTRACT_ADDRESS/APP_CHAIN_ID references stay valid
  const encoded = encodeFunctionData({ abi: GAME_ABI, functionName: "claimAndWithdraw" });
  assert.ok(encoded.startsWith("0x") && CONTRACT_ADDRESS.startsWith("0x") && APP_CHAIN_ID > 0);
}

export async function runM4Web3HooksTests() {
  await testTask11ForwardWriteContract();
  await testTask10AutoMinerActualNonceTracking();
  await testTask3And14aVaultSafetyAndErrors();
  testTask4VaultAndRewardsTruthfulUi();
  testTask5ReinvestLogic();
  testTask13SseRpcGating();
  testTask22HelpersAndAudioRace();
  console.log("test-m4-web3-hooks: all M4 web3 hook assertions passed.");
}

const isDirectExecution =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  runM4Web3HooksTests()
    .then(() => {
      process.exit(0);
    })
    .catch((error) => {
      console.error("test-m4-web3-hooks failed:", error);
      process.exit(1);
    });
}

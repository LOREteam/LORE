import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as miningGridModule from "../app/components/MiningGrid.tsx";
import * as headerModule from "../app/components/Header.tsx";
import * as gameDataHelpersModule from "../app/hooks/useGameData.helpers.ts";
import * as roundPresentationModule from "../app/lib/roundPresentation.ts";

function firstMiningGridTileMarkup(markup) {
  const match = markup.match(/<button\b[^>]*\bdata-tile-id="1"[^>]*>[\s\S]*?<\/button>/);
  assert.ok(match, "MiningGrid SSR output must include the first tile button");
  return match[0];
}

export function runGameDataPresentationTests() {
  const gameDataHelpers = gameDataHelpersModule.default ?? gameDataHelpersModule;
  const miningGrid = miningGridModule.default ?? miningGridModule;
  const roundPresentation = roundPresentationModule.default ?? roundPresentationModule;
  const roundInput = {
    actualCurrentEpoch: 17n,
    gridDisplayEpoch: "17",
    visualEpoch: "17",
    isRevealing: false,
    liveStateReady: true,
    timerReady: true,
    timeLeft: 30,
    currentRoundEvidence: {
      currentEpoch: 17n,
      currentEpochTotalPoolWei: 1n,
      effectiveEpochEndTime: 2n,
    },
    nowMs: 1_000,
  };
  assert.equal(roundPresentation.normalizeRoundEpochEndMs(2n), 2_000);
  assert.equal(roundPresentation.normalizeRoundEpochEndMs(0n), null);
  assert.equal(roundPresentation.normalizeRoundEpochEndMs("2"), null);
  assert.equal(roundPresentation.normalizeRoundEpochEndMs(BigInt(Number.MAX_SAFE_INTEGER)), null);
  assert.equal(
    roundPresentation.deriveRoundPresentation({ ...roundInput, timeLeft: 0, nowMs: 1_500 }).kind,
    "countdown-zero",
    "a live epoch with a local 00:00 countdown must show its imminent end state",
  );
  assert.equal(
    roundPresentation.deriveRoundPresentation({ ...roundInput, currentRoundEvidence: { ...roundInput.currentRoundEvidence, currentEpochTotalPoolWei: 0n } }).kind,
    "active-empty",
    "an active empty epoch must remain distinct from resolution states",
  );
  assert.equal(
    roundPresentation.deriveRoundPresentation({ ...roundInput, nowMs: 2_001 }).kind,
    "settlement-pending",
    "a funded expired epoch must show settlement pending before the keeper-delay threshold",
  );
  assert.equal(
    roundPresentation.deriveRoundPresentation({ ...roundInput, nowMs: 122_001 }).kind,
    "keeper-delayed",
    "a funded epoch beyond the keeper-delay threshold must expose a distinct delay state",
  );
  assert.equal(
    roundPresentation.deriveRoundPresentation({ ...roundInput, health: { rpc: "stale" } }).kind,
    "stale-rpc",
    "stale chain evidence must override normal live presentation",
  );
  assert.equal(
    roundPresentation.deriveRoundPresentation({ ...roundInput, health: { indexer: "stale" } }).kind,
    "stale-indexer",
    "stale indexed evidence must be visible after a valid chain presentation is derived",
  );

  // Block-based round presentation (V11.2 configurable epochBlocks)
  const blockRoundInput = {
    actualCurrentEpoch: 18n,
    gridDisplayEpoch: "18",
    visualEpoch: "18",
    isRevealing: false,
    liveStateReady: true,
    timerReady: true,
    timeLeft: 40,
    currentRoundEvidence: {
      currentEpoch: 18n,
      currentEpochTotalPoolWei: 5_000_000_000_000_000_000n,
      effectiveEpochEndTime: 2n,
      currentBlock: 1_004n,
      epochEndBlock: 1_010n,
      epochBlocks: 10n,
    },
    nowMs: 1_000,
  };
  const blockActive = roundPresentation.deriveRoundPresentation(blockRoundInput);
  assert.equal(blockActive.timerMode, "blocks");
  assert.equal(blockActive.timerHeading, "Blocks Left");
  assert.equal(blockActive.blocksLeft, 6);
  assert.equal(blockActive.totalBlocks, 10);
  assert.equal(blockActive.kind, "active");
  assert.equal(blockActive.statusLabel, "Mining");
  const blockActiveEmpty = roundPresentation.deriveRoundPresentation({
    ...blockRoundInput,
    currentRoundEvidence: { ...blockRoundInput.currentRoundEvidence, currentEpochTotalPoolWei: 0n },
  });
  assert.equal(blockActiveEmpty.kind, "active-empty");
  assert.equal(blockActiveEmpty.blocksLeft, 6);
  const blockSealing = roundPresentation.deriveRoundPresentation({
    ...blockRoundInput,
    currentRoundEvidence: { ...blockRoundInput.currentRoundEvidence, currentBlock: 1_010n },
  });
  assert.equal(blockSealing.kind, "countdown-zero");
  assert.equal(blockSealing.statusLabel, "Sealing");
  assert.equal(blockSealing.blocksLeft, 0);
  const blockSettling = roundPresentation.deriveRoundPresentation({
    ...blockRoundInput,
    currentRoundEvidence: { ...blockRoundInput.currentRoundEvidence, currentBlock: 1_012n },
  });
  assert.equal(blockSettling.kind, "settlement-pending");
  assert.equal(blockSettling.statusLabel, "Settling");
  const blockDelayed = roundPresentation.deriveRoundPresentation({
    ...blockRoundInput,
    currentRoundEvidence: { ...blockRoundInput.currentRoundEvidence, currentBlock: 1_045n },
  });
  assert.equal(blockDelayed.kind, "keeper-delayed");
  assert.equal(blockDelayed.accent, "danger");
  const blockExpiredEmpty = roundPresentation.deriveRoundPresentation({
    ...blockRoundInput,
    currentRoundEvidence: {
      ...blockRoundInput.currentRoundEvidence,
      currentBlock: 1_012n,
      currentEpochTotalPoolWei: 0n,
    },
  });
  assert.equal(blockExpiredEmpty.kind, "expired-empty");
  assert.equal(blockExpiredEmpty.statusLabel, "Ready");
  const blockResolvedNext = roundPresentation.deriveRoundPresentation({
    ...blockRoundInput,
    gridDisplayEpoch: "17",
    isRevealing: true,
  });
  assert.equal(blockResolvedNext.kind, "resolved-next-round");
  assert.equal(blockResolvedNext.timerMode, "blocks");
  assert.equal(blockResolvedNext.timerHeading, "Next #18");
  assert.equal(blockResolvedNext.blocksLeft, 6);
  const Header = (headerModule.default ?? headerModule).Header ?? headerModule.Header;
  const headerBlocksMarkup = renderToStaticMarkup(
    React.createElement(Header, {
      actualCurrentEpoch: 18n,
      gridDisplayEpoch: "18",
      visualEpoch: "18",
      currentRoundEvidence: blockRoundInput.currentRoundEvidence,
      isRevealing: false,
      liveStateReady: true,
      timerReady: true,
      timeLeft: 40,
      realTotalStaked: 5,
      rolloverAmount: 0,
      jackpotInfo: null,
      linePath: "",
      embeddedWalletAddress: null,
      privyEthBalance: "0",
      privyTokenBalance: "0",
      onOpenWalletSettings: () => {},
      muted: true,
      onToggleMute: () => {},
      reducedMotion: true,
    }),
  );
  assert.match(headerBlocksMarkup, /data-testid="header-blocks-countdown"/, "Header must render block countdown in block mode");
  assert.match(headerBlocksMarkup, />6<\/span>[\s\S]*\/ 10/, "Header block countdown must show remaining and total blocks");
  assert.equal(gameDataHelpers.buildJackpotInfo({}), null);
  assert.equal(gameDataHelpers.buildRolloverAmount("bad-shape"), 0);
  assert.equal(gameDataHelpers.buildRealTotalStaked([[1_000_000_000_000_000_000n, "bad"], []], 2_000_000_000_000_000_000n), 3);
  assert.equal(
    gameDataHelpers.buildWinningTileId(true, [0n, 0n, 25n, true, false, false]),
    25,
    "resolved current epoch winner should publish valid grid tile IDs",
  );
  assert.equal(
    gameDataHelpers.buildWinningTileId(true, [0n, 0n, 26n, true, false, false]),
    null,
    "resolved current epoch winner must reject out-of-range grid tile IDs",
  );
  assert.equal(
    gameDataHelpers.buildWinningTileId(true, [0n, 0n, 0n, true, false, false]),
    null,
    "resolved current epoch winner must reject zero tile IDs",
  );
  assert.equal(
    gameDataHelpers.buildWinningTileId(false, [0n, 0n, 2n, true, false, false]),
    null,
    "winner tile must stay hidden when not revealing",
  );
  assert.deepEqual(
    gameDataHelpers.buildEpochDurationChange(60n, 120n, 999n, 44n),
    {
      current: 60,
      next: 120,
      eta: 999,
      effectiveFromEpoch: "44",
    },
    "epoch duration change helper should publish safe chain integer evidence",
  );
  assert.equal(
    gameDataHelpers.buildEpochDurationChange(60n, 0n, 999n, 44n),
    null,
    "epoch duration change helper should ignore zero pending duration",
  );
  assert.equal(
    gameDataHelpers.buildEpochDurationChange(60n, BigInt(Number.MAX_SAFE_INTEGER) + 1n, 999n, 44n),
    null,
    "epoch duration change helper should reject unsafe pending duration evidence",
  );
  assert.deepEqual(
    gameDataHelpers.buildEpochDurationChange(BigInt(Number.MAX_SAFE_INTEGER) + 1n, 120n, BigInt(Number.MAX_SAFE_INTEGER) + 1n, 44n),
    {
      current: null,
      next: 120,
      eta: null,
      effectiveFromEpoch: "44",
    },
    "epoch duration change helper should null unsafe optional timing fields",
  );
  assert.equal(
    gameDataHelpers.buildTileViewData(
      [[1_234_567_899_000_000_000_000n], [1n]],
      [1],
    )[0].poolDisplay,
    "1234.57",
    "tile pool display must format raw wei without unsafe Number(formatUnits()) conversion",
  );
  assert.equal(
    gameDataHelpers.buildTileViewData(
      [[10_000_000_000_000_000n], [0n]],
      [0],
    )[0].users,
    1,
    "displayed positive tile pool should show at least one player while user counts catch up",
  );
  assert.equal(
    gameDataHelpers.buildTileViewData(
      [[10_000_000_000_000_000n], [7n]],
      [0],
    )[0].users,
    7,
    "tile view data should publish safe live user counts",
  );
  assert.equal(
    gameDataHelpers.buildTileViewData(
      [[10_000_000_000_000_000n], [BigInt(Number.MAX_SAFE_INTEGER) + 1n]],
      [0],
    )[0].users,
    1,
    "tile view data should reject unsafe live user counts and keep visible positive pool fallback",
  );
  assert.deepEqual(
    gameDataHelpers.buildTileViewData(
      [[0n], [4n]],
      [4],
    )[0],
    {
      tileId: 1,
      users: 0,
      poolDisplay: "0.00",
      hasMyBet: false,
    },
    "tile with zero pool and no own bet must not show players",
  );
  assert.deepEqual(
    gameDataHelpers.buildTileViewData(
      [[1_000_000_000_000_000n], [0n]],
      [0],
    )[0],
    {
      tileId: 1,
      users: 1,
      poolDisplay: "0.00",
      hasMyBet: false,
    },
    "tile with positive micro-bet pool below 2-decimal display threshold must still report at least one player",
  );
  assert.deepEqual(
    gameDataHelpers.buildTileViewData(
      [[1n], [4n]],
      [4],
    )[0],
    {
      tileId: 1,
      users: 4,
      poolDisplay: "0.00",
      hasMyBet: false,
    },
    "tile with micro-bet wei stake must preserve player counts",
  );
  assert.deepEqual(
    miningGrid.deriveMiningGridTilePresentation({
      displayAmount: "1000000000000000000.005",
      users: 3,
      hasMyBet: false,
      liveStateReady: true,
      coldBootDefaults: false,
    }),
    {
      isLiveDisplayReady: true,
      compactAmount: "1000000000000000000.01",
      hasDisplayedStake: true,
      showUserBadge: true,
      displayedUsers: 3,
    },
    "mining grid pool display must retain canonical decimal-text precision instead of coercing to Number",
  );
  assert.deepEqual(
    miningGrid.deriveMiningGridTilePresentation({
      displayAmount: "0.00",
      users: 0,
      hasMyBet: false,
      liveStateReady: true,
      coldBootDefaults: false,
    }),
    {
      isLiveDisplayReady: true,
      compactAmount: "0",
      hasDisplayedStake: false,
      showUserBadge: false,
      displayedUsers: 0,
    },
    "zero tile stakes with zero players must not surface a player badge or player count",
  );
  assert.deepEqual(
    miningGrid.deriveMiningGridTilePresentation({
      displayAmount: "0.004",
      users: 7,
      hasMyBet: false,
      liveStateReady: true,
      coldBootDefaults: false,
    }),
    {
      isLiveDisplayReady: true,
      compactAmount: "0",
      hasDisplayedStake: true,
      showUserBadge: true,
      displayedUsers: 7,
    },
    "micro-bet tiles with active players must keep their player badge and count visible",
  );
  assert.deepEqual(
    miningGrid.deriveMiningGridTilePresentation({
      displayAmount: "2.5",
      users: 4,
      hasMyBet: false,
      liveStateReady: false,
      coldBootDefaults: false,
    }),
    {
      isLiveDisplayReady: false,
      compactAmount: "...",
      hasDisplayedStake: true,
      showUserBadge: true,
      displayedUsers: 4,
    },
    "a loading tile must withhold its pool total while retaining the observed player count",
  );
  assert.deepEqual(
    miningGrid.deriveMiningGridTilePresentation({
      displayAmount: "2.5",
      users: 4,
      hasMyBet: false,
      liveStateReady: false,
      coldBootDefaults: true,
    }),
    {
      isLiveDisplayReady: true,
      compactAmount: "2.5",
      hasDisplayedStake: true,
      showUserBadge: true,
      displayedUsers: 4,
    },
    "cold-boot defaults must publish the supplied pool amount and player count",
  );
  assert.equal(
    miningGrid.deriveMiningGridTilePresentation({
      displayAmount: "0.005",
      users: 0,
      hasMyBet: true,
      liveStateReady: true,
      coldBootDefaults: false,
    }).displayedUsers,
    1,
    "a positive own stake must remain visible even when an upstream player count is zero",
  );
  const renderMiningGrid = (overrides = {}) =>
    renderToStaticMarkup(
      React.createElement(miningGrid.MiningGrid, {
        tileViewData: [{ tileId: 1, users: 4, poolDisplay: "2.5", hasMyBet: false }],
        coldBootDefaults: false,
        liveStateReady: true,
        selectedTiles: [],
        winningTileId: null,
        isRevealing: false,
        isAnalyzing: false,
        reducedMotion: true,
        showSelection: false,
        onTileClick: () => {},
        ...overrides,
      }),
    );
  const syncingTile = firstMiningGridTileMarkup(renderMiningGrid({ liveStateReady: false }));
  assert.match(syncingTile, /disabled=""/);
  assert.match(syncingTile, /aria-label="Tile 1, live state syncing"/);
  assert.match(syncingTile, />\.\.\.<\/span>/);
  assert.match(syncingTile, />-<\/span>/);
  assert.doesNotMatch(syncingTile, />2\.5<\/span>|>4<\/span>/);
  const coldBootTile = firstMiningGridTileMarkup(
    renderMiningGrid({ liveStateReady: false, coldBootDefaults: true }),
  );
  assert.match(coldBootTile, /disabled=""/);
  assert.match(coldBootTile, /aria-label="Tile 1, live state syncing"/);
  assert.match(coldBootTile, />2\.5<\/span>/);
  assert.match(coldBootTile, />4<\/span>/);
  const emptyTile = firstMiningGridTileMarkup(
    renderMiningGrid({
      tileViewData: [{ tileId: 1, users: 0, poolDisplay: "0.00", hasMyBet: false }],
    }),
  );
  assert.doesNotMatch(emptyTile, /disabled=""/);
  assert.match(emptyTile, /aria-label="Tile 1, 0 players, 0 LINEA pooled"/);
  assert.match(emptyTile, />0<\/span>/);
  assert.doesNotMatch(emptyTile, />7<\/span>/);
  const resolvingTile = firstMiningGridTileMarkup(renderMiningGrid({ isRevealing: true }));
  assert.match(resolvingTile, /disabled=""/);
  const lockedLoserTile = firstMiningGridTileMarkup(
    renderMiningGrid({ isRevealing: true, winningTileId: 5, reducedMotion: true }),
  );
  assert.match(lockedLoserTile, /disabled=""/);
  assert.match(lockedLoserTile, /ore-tile-resolving-dim/);
  assert.match(
    renderMiningGrid(),
    /data-testid="mining-grid-heatmap-toggle"/,
    "MiningGrid must expose the Heatmap toggle",
  );
  assert.match(
    firstMiningGridTileMarkup(renderMiningGrid()),
    /data-testid="tile-multiplier"/,
    "active MiningGrid tiles must display live payout multipliers",
  );
  assert.equal(
    miningGrid.deriveTileMultiplierDisplay({ tilePool: 0, totalFreshPool: 0, rolloverAmount: 0 }),
    null,
    "empty board with zero rollover must omit multiplier noise",
  );
  assert.equal(
    miningGrid.deriveTileMultiplierDisplay({ tilePool: 0, totalFreshPool: 100, betPerTile: 10 }),
    "10\u00d7",
    "empty tile on funded board must reflect marginal payout multiplier",
  );
  assert.equal(
    miningGrid.deriveTileMultiplierDisplay({ tilePool: 0, totalFreshPool: 90, betPerTile: 10 }),
    "9.4\u00d7",
    "empty tile multiplier must match the 94% V11 winner reward share",
  );
  assert.equal(miningGrid.deriveTileHeatTier(0, 100, true), "cold");
  assert.equal(miningGrid.deriveTileHeatTier(20, 100, true), "cool");
  assert.equal(miningGrid.deriveTileHeatTier(50, 100, true), "warm");
  assert.equal(miningGrid.deriveTileHeatTier(90, 100, true), "hot");
  assert.equal(
    miningGrid.isMiningGridTileSelectable({ liveStateReady: true, isRevealing: false, isAnalyzing: true }),
    true,
    "a quiet expired epoch must remain selectable so the next bet can atomically advance it",
  );
  assert.equal(
    miningGrid.isMiningGridTileSelectable({ liveStateReady: false, isRevealing: false, isAnalyzing: false }),
    false,
    "unavailable live state must disable tile selection",
  );
  assert.equal(
    miningGrid.isMiningGridTileSelectable({ liveStateReady: true, isRevealing: true, isAnalyzing: false }),
    false,
    "revealing state must disable tile selection",
  );
  for (const [rawTileId, expected] of [
    ["1", 1],
    ["25", 25],
    [undefined, null],
    ["0", null],
    ["1.5", null],
    ["26", null],
    ["9007199254740992", null],
  ]) {
    assert.equal(
      miningGrid.parseMiningGridTileId(rawTileId),
      expected,
      `delegated tile selection must reject malformed grid id ${String(rawTileId)}`,
    );
  }
  const manualBetFormSource = readFileSync("app/hooks/useManualBetForm.ts", "utf8");
  assert.doesNotMatch(
    manualBetFormSource,
    /isRevealing \|\| isAnalyzing/,
    "manual bets must not be disabled solely because an expired epoch is awaiting atomic resolution",
  );
  const manualBetPanelSource = readFileSync("app/components/BetPanel.tsx", "utf8");
  assert.doesNotMatch(
    manualBetPanelSource,
    /quickPickDisabled[^\n]*isAnalyzing/,
    "quick picks must stay available for a quiet expired epoch",
  );
  const pageRuntimeEffectsSource = readFileSync("app/hooks/usePageRuntimeEffects.ts", "utf8");
  assert.doesNotMatch(
    pageRuntimeEffectsSource,
    /handleTileClick\(id,\s*isRevealingRef\.current\s*\|\|\s*isAnalyzingRef\.current\)/,
    "tile selection must not silently no-op while a quiet expired epoch is awaiting atomic resolution",
  );
}

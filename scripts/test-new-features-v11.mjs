import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as chatBotModule from "../app/lib/chatBotAnnouncements.ts";
import * as v11AdaptersModule from "../app/lib/v11Adapters.ts";
import * as rewardsXpPanelModule from "../app/components/RewardsXpPanel.tsx";
import * as faqModule from "../app/components/FAQ.tsx";
import * as headerJackpotsModule from "../app/components/header/HeaderJackpots.tsx";

const chatBot = chatBotModule.default ?? chatBotModule;
const v11Adapters = v11AdaptersModule.default ?? v11AdaptersModule;
const rewardsXpPanel = rewardsXpPanelModule.default ?? rewardsXpPanelModule;
const faq = faqModule.default ?? faqModule;
const headerJackpots = headerJackpotsModule.default ?? headerJackpotsModule;

const {
  evaluateBotEpochAnnouncements,
  formatCopyBetTag,
  isBotSender,
  normalizeCopyBetTiles,
  parseCopyBetTiles,
  stripCopyBetTag,
  BOT_SENDER_ADDRESS,
} = chatBot;
const { buildV11JackpotTuple, normalizeV11EpochTuple } = v11Adapters;
const { RewardsXpPanel } = rewardsXpPanel;
const { FAQ } = faq;
const { HeaderJackpots } = headerJackpots;

test("chatBotAnnouncements normalizes copy-bet tags and evaluates epoch wins without duplicates", () => {
  assert.equal(isBotSender(BOT_SENDER_ADDRESS), true);
  assert.equal(isBotSender("0x1234"), false);

  assert.deepEqual(normalizeCopyBetTiles([25, 0, 3, 26, 3, 1.5, 1]), [1, 3, 25]);
  const tag = formatCopyBetTag([9, 3, 9]);
  assert.equal(tag, "[copy:3,9]");
  assert.deepEqual(parseCopyBetTiles(`Big win on #3 ${tag}`), [3, 9]);
  assert.equal(stripCopyBetTag(`Big win on #3 ${tag}`), "Big win on #3");

  const evalResult = evaluateBotEpochAnnouncements({
    alreadyAnnouncedEpoch: 9,
    epochs: {
      "9": { winningTile: 4, totalPool: "10000000000000000000", rewardPool: "9200000000000000000" },
      "10": { winningTile: 7, totalPool: "25000000000000000000", rewardPool: "23000000000000000000", isDailyJackpot: true },
    },
    bets: [
      { epoch: "10", user: "0x1111111111111111111111111111111111111111", tileIds: [7, 12], totalAmount: "5000000000000000000" },
    ],
    now: 1_700_000_000_000,
  });

  assert.equal(evalResult.latestEpoch, 10);
  assert.equal(evalResult.messages.length, 1);
  assert.equal(evalResult.messages[0].epoch, 10);
  assert.match(evalResult.messages[0].text, /Tile #7/);
});

test("v11Adapters normalizes both V11 11-tuples and V10 6-tuples", () => {
  const v11Tuple = [
    100n,
    92n,
    5n,
    50n,
    999n,
    14,
    true,
    true,
    true,
    false,
    "0x1111111111111111111111111111111111111111",
  ];
  assert.deepEqual(normalizeV11EpochTuple(v11Tuple), [100n, 92n, 14n, true, true, false]);

  const v10Tuple = [200n, 184n, 7n, true, false, true];
  assert.deepEqual(normalizeV11EpochTuple(v10Tuple), [200n, 184n, 7n, true, false, true]);
  assert.equal(normalizeV11EpochTuple(["bad"]), null);

  assert.deepEqual(
    buildV11JackpotTuple({ surgePool: 10n, grandPool: 50n, lastSurgeEpoch: 4n }),
    [10n, 50n, 0n, 0n, 4n, 0n, 0n, 0n],
  );
});

test("RewardsXpPanel and FAQ render cleanly with Refresh, Guide, and Demo controls", () => {
  const xpMarkup = renderToStaticMarkup(React.createElement(RewardsXpPanel, { walletAddress: null }));
  assert.match(xpMarkup, /Season XP &amp; Weekly Rewards/);
  assert.match(xpMarkup, /Refresh/);

  const faqMarkup = renderToStaticMarkup(React.createElement(FAQ, {}));
  assert.match(faqMarkup, /faq-tutorial-trigger/);
  assert.match(faqMarkup, /faq-demo-toggle/);
  assert.match(faqMarkup, /Try Demo Mode/);
});

test("HeaderJackpots renders active Daily and Weekly jackpot cards and awarded state cleanly", () => {
  const nowMs = 1_700_000_000_000;
  const activeMarkup = renderToStaticMarkup(
    React.createElement(HeaderJackpots, {
      jackpotInfo: {
        dailyPool: 125.5,
        weeklyPool: 840.25,
        lastDailyDay: 0,
        lastWeeklyWeek: 0,
        lastDailyJackpotEpoch: null,
        lastWeeklyJackpotEpoch: null,
        lastDailyJackpotAmount: 0,
        lastWeeklyJackpotAmount: 0,
      },
      historyReady: true,
      initialNowMs: nowMs,
      isPageVisible: true,
      jackpotHistory: [],
    }),
  );
  assert.match(activeMarkup, /data-testid="jackpot-daily-metric"[^>]*>125\.50</);
  assert.match(activeMarkup, /data-testid="jackpot-weekly-metric"[^>]*>840\.25</);
  assert.match(activeMarkup, /Forge Core/);

  const todayIdx = Math.floor(nowMs / 86_400_000);
  const awardedMarkup = renderToStaticMarkup(
    React.createElement(HeaderJackpots, {
      jackpotInfo: {
        dailyPool: 10,
        weeklyPool: 20,
        lastDailyDay: todayIdx,
        lastWeeklyWeek: 0,
        lastDailyJackpotEpoch: "42",
        lastWeeklyJackpotEpoch: null,
        lastDailyJackpotAmount: 10,
        lastWeeklyJackpotAmount: 0,
      },
      historyReady: true,
      initialNowMs: nowMs,
      isPageVisible: true,
      jackpotHistory: [{ kind: "daily", epoch: "42", amount: 10, txHash: "0x1", timestamp: nowMs - 1000 }],
    }),
  );
  assert.match(awardedMarkup, /data-testid="jackpot-daily-metric"[^>]*>AWARDED</);
  assert.match(awardedMarkup, /#42/);

  const nowSec = Math.floor(nowMs / 1000);
  const v11WindowMarkup = renderToStaticMarkup(
    React.createElement(HeaderJackpots, {
      jackpotInfo: {
        dailyPool: 0.12,
        weeklyPool: 0.2,
        lastDailyDay: nowSec - 600,
        lastWeeklyWeek: nowSec - 3600,
        lastDailyJackpotEpoch: null,
        lastWeeklyJackpotEpoch: null,
        lastDailyJackpotAmount: 0,
        lastWeeklyJackpotAmount: 0,
      },
      historyReady: true,
      initialNowMs: nowMs,
      isPageVisible: true,
      jackpotHistory: [],
    }),
  );
  assert.match(v11WindowMarkup, /1h 50m left/);
  assert.match(v11WindowMarkup, /2d 23h left/);

  const v11PityReadyMarkup = renderToStaticMarkup(
    React.createElement(HeaderJackpots, {
      jackpotInfo: {
        dailyPool: 5,
        weeklyPool: 25,
        lastDailyDay: nowSec - 7_500,
        lastWeeklyWeek: nowSec - 260_000,
        lastDailyJackpotEpoch: null,
        lastWeeklyJackpotEpoch: null,
        lastDailyJackpotAmount: 0,
        lastWeeklyJackpotAmount: 0,
      },
      historyReady: true,
      initialNowMs: nowMs,
      isPageVisible: true,
      jackpotHistory: [],
    }),
  );
  assert.match(v11PityReadyMarkup, /Vol-weighted roll/);
  assert.doesNotMatch(v11PityReadyMarkup, /Pity ready/);

  const v11ActiveRoundsMarkup = renderToStaticMarkup(
    React.createElement(HeaderJackpots, {
      jackpotInfo: {
        dailyPool: 18,
        weeklyPool: 140,
        lastDailyDay: nowSec - 600,
        lastWeeklyWeek: nowSec - 3600,
        lastDailyJackpotEpoch: null,
        lastWeeklyJackpotEpoch: null,
        lastDailyJackpotAmount: 0,
        lastWeeklyJackpotAmount: 0,
        surgeActiveRounds: 42,
        grandActiveRounds: 1250,
      },
      historyReady: true,
      initialNowMs: nowMs,
      isPageVisible: true,
      jackpotHistory: [],
    }),
  );
  assert.match(v11ActiveRoundsMarkup, /42 active rnd · vol-weighted \(EV-capped &lt;=1\/60\)/);
  assert.match(v11ActiveRoundsMarkup, /1,250 active rnd · vol-weighted \(EV-capped &lt;=1\/60\)/);
  assert.match(v11ActiveRoundsMarkup, /VOL-WEIGHTED/);
  assert.match(v11ActiveRoundsMarkup, /42 RND/);
  assert.match(v11ActiveRoundsMarkup, /1,250 RND/);
  assert.doesNotMatch(v11ActiveRoundsMarkup, /1\/120/);
  assert.doesNotMatch(v11ActiveRoundsMarkup, /1\/4,320/);

  const v11ActiveConstantOddsMarkup = renderToStaticMarkup(
    React.createElement(HeaderJackpots, {
      jackpotInfo: {
        dailyPool: 25,
        weeklyPool: 250,
        lastDailyDay: nowSec - 600,
        lastWeeklyWeek: nowSec - 3600,
        lastDailyJackpotEpoch: null,
        lastWeeklyJackpotEpoch: null,
        lastDailyJackpotAmount: 0,
        lastWeeklyJackpotAmount: 0,
        surgeActiveRounds: 120,
        grandActiveRounds: 4320,
      },
      historyReady: true,
      initialNowMs: nowMs,
      isPageVisible: true,
      jackpotHistory: [],
    }),
  );
  assert.match(v11ActiveConstantOddsMarkup, /120 active rnd · vol-weighted \(EV-capped &lt;=1\/60\)/);
  assert.match(v11ActiveConstantOddsMarkup, /4,320 active rnd · vol-weighted \(EV-capped &lt;=1\/60\)/);
  assert.match(v11ActiveConstantOddsMarkup, /VOL-WEIGHTED/);
  assert.doesNotMatch(v11ActiveConstantOddsMarkup, /Pity ready/);

  const zeroPoolMarkup = renderToStaticMarkup(
    React.createElement(HeaderJackpots, {
      jackpotInfo: {
        dailyPool: 0,
        weeklyPool: 0,
        lastDailyDay: 0,
        lastWeeklyWeek: 0,
        lastDailyJackpotEpoch: null,
        lastWeeklyJackpotEpoch: null,
        lastDailyJackpotAmount: 0,
        lastWeeklyJackpotAmount: 0,
      },
      historyReady: true,
      initialNowMs: nowMs,
      isPageVisible: true,
      jackpotHistory: [],
    }),
  );
  assert.match(zeroPoolMarkup, /data-testid="header-jackpots-row"/);
  assert.match(zeroPoolMarkup, /data-testid="jackpot-daily-metric"[^>]*>0\.00</);
  assert.match(zeroPoolMarkup, /data-testid="jackpot-weekly-metric"[^>]*>0\.00</);
});

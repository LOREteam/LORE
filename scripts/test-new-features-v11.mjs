import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as chatBotModule from "../app/lib/chatBotAnnouncements.ts";
import * as v11AdaptersModule from "../app/lib/v11Adapters.ts";
import * as rewardsXpPanelModule from "../app/components/RewardsXpPanel.tsx";
import * as faqModule from "../app/components/FAQ.tsx";

const chatBot = chatBotModule.default ?? chatBotModule;
const v11Adapters = v11AdaptersModule.default ?? v11AdaptersModule;
const rewardsXpPanel = rewardsXpPanelModule.default ?? rewardsXpPanelModule;
const faq = faqModule.default ?? faqModule;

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

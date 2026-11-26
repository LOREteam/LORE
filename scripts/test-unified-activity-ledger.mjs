import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as unifiedActivityModule from "../app/components/analytics/unifiedActivity.ts";
import * as activityPanelModule from "../app/components/analytics/AnalyticsActivityPanel.tsx";

const unifiedActivity = unifiedActivityModule.default ?? unifiedActivityModule;
const activityPanel = activityPanelModule.default ?? activityPanelModule;

const { buildUnifiedActivityRows } = unifiedActivity;
const { AnalyticsActivityPanel } = activityPanel;

const SAMPLE_TX_A = `0x${"a".repeat(64)}`;
const SAMPLE_TX_B = `0x${"b".repeat(64)}`;
const SAMPLE_TX_C = `0x${"c".repeat(64)}`;
const SAMPLE_ADDR = "0x1111111111111111111111111111111111111111";

test("buildUnifiedActivityRows merges indexed activity and wallet transfers in descending block order", () => {
  const activityItems = [
    {
      eventId: "12_0x" + "a".repeat(64) + "_0",
      activityType: "bet",
      epoch: "12",
      amount: "10.00",
      amountNum: 10,
      txHash: SAMPLE_TX_A,
      blockNumber: "100",
    },
    {
      eventId: "12_0x" + "c".repeat(64) + "_1",
      activityType: "reward_claim",
      epoch: "12",
      amount: "25.00",
      amountNum: 25,
      txHash: SAMPLE_TX_C,
      blockNumber: "150",
    },
  ];
  const transfers = [
    {
      direction: "in",
      counterparty: "0x2222222222222222222222222222222222222222",
      amount: "50.00",
      amountNum: 50,
      txHash: SAMPLE_TX_B,
      blockNumber: 120n,
      logIndex: 3,
    },
  ];

  const all = buildUnifiedActivityRows({ activityItems, transfers, filter: "all" });
  assert.deepEqual(
    all.map((r) => [r.source, r.label, r.blockNumber.toString(), r.amountText]),
    [
      ["indexer", "Reward claim", "150", "25.00 LINEA"],
      ["transfer", "Deposit IN", "120", "+50.00 LINEA"],
      ["indexer", "Bet", "100", "10.00 LINEA"],
    ],
  );

  const onlyTransfers = buildUnifiedActivityRows({ activityItems, transfers, filter: "transfer" });
  assert.equal(onlyTransfers.length, 1);
  assert.equal(onlyTransfers[0].source, "transfer");

  const onlyIndexer = buildUnifiedActivityRows({ activityItems, transfers, filter: "indexer" });
  assert.equal(onlyIndexer.length, 2);
});

test("AnalyticsActivityPanel renders unified filter controls and truthful transfer prompt when wallet connected", () => {
  const guestMarkup = renderToStaticMarkup(React.createElement(AnalyticsActivityPanel, {}));
  assert.match(guestMarkup, /Activity ledger/);
  assert.match(guestMarkup, /Connect a play wallet/);

  const connectedMarkup = renderToStaticMarkup(
    React.createElement(AnalyticsActivityPanel, {
      walletAddress: SAMPLE_ADDR,
      walletTransfers: null,
      walletTransfersLoading: false,
      onLoadWalletTransfers: () => {},
    }),
  );
  assert.match(connectedMarkup, /Bets &amp; Claims/);
  assert.match(connectedMarkup, /Transfers/);
  assert.match(connectedMarkup, /Load Transfers/);
});

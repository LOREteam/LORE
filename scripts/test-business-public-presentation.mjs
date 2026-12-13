import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as faqModule from "../app/components/FAQ.tsx";
import * as firstVisitTutorialModule from "../app/components/FirstVisitTutorial.tsx";
import * as leaderboardsModule from "../app/components/Leaderboards.tsx";
import * as analyticsAchievementsModule from "../app/components/analytics/analyticsAchievements.ts";
import * as whitePaperModule from "../app/components/WhitePaper.tsx";
import * as termsPageModule from "../app/terms/page.tsx";
import * as privacyPageModule from "../app/privacy/page.tsx";

const faq = faqModule.default ?? faqModule;
const firstVisitTutorial = firstVisitTutorialModule.default ?? firstVisitTutorialModule;
const leaderboards = leaderboardsModule.default ?? leaderboardsModule;
const analyticsAchievements = analyticsAchievementsModule.default ?? analyticsAchievementsModule;
const whitePaper = whitePaperModule.default ?? whitePaperModule;
const termsPage = termsPageModule.default ?? termsPageModule;
const privacyPage = privacyPageModule.default ?? privacyPageModule;
const FAQ = faq.FAQ;
const getFaqPresentationModel = faq.getFaqPresentationModel;
const Leaderboards = leaderboards.Leaderboards;
const WhitePaper = whitePaper.WhitePaper;
const TermsPage = termsPage.default;
const PrivacyPage = privacyPage.default;

function presentationText(markup) {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replace(/\s+/g, " ")
    .trim();
}

function assertResponsiblePlayerCopy(text) {
  assert.doesNotMatch(
    text,
    /Mine, bet, and earn|return on investment|earn rewards|\bEarn\b|\bROI\b|Play consistently|Phylax|90% cheaper|extremely low|proof aggregation/i,
  );
}

function renderFaqCategory(category, openIndex = 0) {
  return renderToStaticMarkup(React.createElement(FAQ, {
    initialCategory: category,
    initialOpenIndex: openIndex,
  }));
}

export function runPublicPresentationTests() {
  const layoutSource = readFileSync("app/layout.tsx", "utf8");
  const whitePaperMarkup = renderToStaticMarkup(React.createElement(WhitePaper));
  const whitePaperText = presentationText(whitePaperMarkup);
  const termsPageMarkup = renderToStaticMarkup(React.createElement(TermsPage));
  const termsPageText = presentationText(termsPageMarkup);
  const privacyPageMarkup = renderToStaticMarkup(React.createElement(PrivacyPage));
  const roundBettingSource = readFileSync("app/hooks/useMiningRoundBetting.ts", "utf8");
  const leaderboardsText = presentationText(renderToStaticMarkup(React.createElement(Leaderboards, {
    data: {
      biggestSingleWin: [{ rank: 1, address: "0x1111111111111111111111111111111111111111", value: "100 LINEA" }],
      luckiest: [],
      oneTileWonder: [],
      mostWins: [],
      whales: [],
      underdog: [],
      luckyTile: [{ tileId: 7, wins: 3, pct: 12 }],
    },
    loading: false,
    error: null,
    refetch: () => undefined,
  })));
  const tutorialText = firstVisitTutorial.TUTORIAL_STEPS.flatMap((_, stepIndex) =>
    presentationText(renderToStaticMarkup(React.createElement(firstVisitTutorial.FirstVisitTutorial, {
      activeTab: "hub",
      onTabChange: () => undefined,
      initialVisible: true,
      initialStepIndex: stepIndex,
    }))),
  ).join(" ");
  const achievementsText = analyticsAchievements.achievementDefs
    .map((def) => `${def.title} ${def.description}`)
    .join(" ");

  assert.match(
    readFileSync("app/hooks/useMiningStandardBetPath.ts", "utf8"),
    /createMiningEpochWriteGuard[\s\S]*functionName:\s*"placeBatchBetsBitmapForEpoch"[\s\S]*args:\s*\[targetEpoch, tileMask, singleAmountRaw\]/,
    "standard betting must use the epoch-bound V11 bitmap bet path",
  );
  assert.match(
    roundBettingSource,
    /placeBetsSilent\(tilesToBet, singleAmountRaw, overrides, txNonce, currentEpoch\)[\s\S]*placeBets\(tilesToBet, singleAmountRaw, overrides, txNonce, currentEpoch\)/,
    "auto-miner standard paths must bind each transaction to the planned epoch",
  );
  assert.match(
    whitePaperText,
    /94% of fresh stake[\s\S]*overflows the 94% base reward 70% into Surge and 30% into Grand without charging fees twice[\s\S]*no legacy rollover carry-over/,
    "White Paper must explain V11 missed-tile 70/30 jackpot overflow without double fees or legacy rollover",
  );
  assert.doesNotMatch(
    whitePaperText,
    /plus the full rollover if any legacy carry-over exists/,
    "White Paper must not claim active rollover carry-over",
  );
  assert.doesNotMatch(
    whitePaperText,
    /equal independent chance to also trigger Surge \(1\/120\)/,
    "White Paper must not claim flat round-count jackpot odds",
  );
  assert.match(whitePaperText, /1\.00% accrues to the timelocked treasury recipient, and 0\.05% rewards the resolver[\s\S]*0% token burn/, "White Paper must disclose the exact V11 protocol fee split");
  assert.doesNotMatch(whitePaperText, /2% goes to protocol accounting: half to treasury and half to a Safety Pool/, "White Paper must not describe the protocol fee as an exact half split before the resolver reward");
  assert.doesNotMatch(whitePaperText, /funds are only claimable by winners/, "White Paper must not hide Near-Miss, Season XP, resolver, treasury, or recycle paths");
  assert.match(whitePaperText, /No arbitrary owner withdrawal[\s\S]*xpMerklePool/, "White Paper must describe the bounded V11 fund-movement paths accurately");

  const walletFaqModel = getFaqPresentationModel("Wallet & Security", 0);
  const walletFaqText = walletFaqModel.items.flatMap((item) => [item.q, ...[item.a].flat()]).join(" ");
  const strategyFaqText = presentationText(renderFaqCategory("Betting & Strategy"));
  const jackpotFaqText = presentationText(renderFaqCategory("Jackpots"));
  assert.match(walletFaqText, /timelocks[\s\S]*shared XP pool/, "FAQ must disclose timelocked admin paths and bounded XP recycling");
  assert.match(strategyFaqText, /on-chain entertainment game[\s\S]*not an investment product[\s\S]*comfortable risking/, "FAQ must include concise player-facing risk and terms copy without promising profit");
  assert.doesNotMatch(`${jackpotFaqText}\n${whitePaperText}`, /Once per calendar (?:day|week)[\s\S]{0,140}triggers the (?:daily|weekly) jackpot/, "jackpot copy must not promise a fixed daily or weekly jackpot trigger");
  assert.match(termsPageText, /on-chain entertainment game[\s\S]*not an investment product[\s\S]*comfortable risking/, "Terms of Play must frame game risk without profit promises");
  assert.match(termsPageText, /Near-Miss payouts[\s\S]*contract is the final source of truth/, "Terms of Play must describe V11 contract-controlled settlement paths");
  assert.doesNotMatch(`${termsPageText}\n${tutorialText}\n${whitePaperText}`, /Safety Pool/, "Public V11 copy must not reference removed Safety Pool mechanics");
  assert.match(termsPageText, /Keep a backup[\s\S]*cannot restore a wallet[\s\S]*reverse a confirmed transaction/, "Terms of Play must warn about wallet responsibility without exposing internals");
  for (const legalMarkup of [privacyPageMarkup, termsPageMarkup]) {
    const backLink = legalMarkup.match(/<a\b[^>]*href="\/"[^>]*>[\s\S]*?Back to LORE[\s\S]*?<\/a>/)?.[0];
    assert.ok(backLink, "legal page must render its home link");
    assert.match(backLink, /<svg\b[^>]*aria-hidden="true"/, "legal-page decorative back-link icon must be hidden from assistive tech");
    assert.match(backLink, /\bmin-h-11\b/, "legal-page back link must keep its mobile touch target");
    assert.match(backLink, /\bfocus-visible:ring-2\b/, "legal-page back link must keep a visible focus ring");
  }
  assert.doesNotMatch(
    `${layoutSource}\n${leaderboardsText}\n${tutorialText}\n${readFileSync("app/opengraph-image.tsx", "utf8")}\n${achievementsText}`,
    /Mine, bet, and earn|return on investment|earn rewards|\bEarn\b|\bROI\b|Play consistently/,
    "public metadata, docs, and leaderboard copy must avoid investment-style promises",
  );
  assertResponsiblePlayerCopy(`${whitePaperText} ${termsPageText} ${walletFaqText} ${strategyFaqText} ${jackpotFaqText}`);
  assert.throws(
    () => assertResponsiblePlayerCopy("Play consistently for 90% cheaper ROI and earn rewards"),
    { name: "AssertionError" },
    "investment-promise mutant must be rejected",
  );
  assert.match(whitePaperText, /relies on chain blockhashes\/sequencer ordering rather than an external VRF oracle; future VRF hardening remains a separate protocol decision/, "White Paper must disclose blockhash/sequencer assumptions alongside commit-reveal");
  assert.doesNotMatch(`${readFileSync("app/opengraph-image.tsx", "utf8")}\n${readFileSync("app/api/jackpots/og/route.tsx", "utf8")}`, /letterSpacing:\s*["']-/, "OpenGraph images must not use negative letter spacing");
  const jackpotOgRouteSource = readFileSync("app/api/jackpots/og/route.tsx", "utf8");
  assert.match(jackpotOgRouteSource, /readVerifiedJackpotShare\(\s*request\.nextUrl\.searchParams\.get\("event"\)\s*\?\?\s*request\.nextUrl\.searchParams\.get\("tx"\),\s*\)/, "jackpot OpenGraph image must resolve a canonical event id before the legacy transaction fallback");
  assert.match(jackpotOgRouteSource, /const \{ amount, epoch \} = share;[\s\S]*getJackpotVisualTheme\(share\.kind\)/, "jackpot OpenGraph image must derive its fields from the verified jackpot event");
  assert.doesNotMatch(jackpotOgRouteSource, /searchParams\.get\("(?:amount|tile|epoch|kind)"\)|parseBoundedPositiveIntegerParam|sanitizePositiveInt/, "jackpot OpenGraph image must not render amount, tile, epoch, or mode from URL parameters");
  const allFaqText = getFaqPresentationModel().categories
    .flatMap((category) => getFaqPresentationModel(category).items)
    .flatMap((item) => [item.q, ...[item.a].flat()])
    .join(" ");
  assert.doesNotMatch(allFaqText, /hardened V9 source/, "FAQ must not describe the active V10 release as the old hardened V9 source");
  assert.doesNotMatch(`${allFaqText}\n${whitePaperText}`, /V9-compatible|ReentrancyGuard/, "player-facing FAQ and White Paper must avoid stale internal V9/library naming");
  assertResponsiblePlayerCopy(`${allFaqText}\n${whitePaperText}`);

  const invalidFaqModel = getFaqPresentationModel("unknown-category", Number.NaN);
  assert.equal(invalidFaqModel.activeCategory, "Getting Started");
  assert.equal(invalidFaqModel.openIndex, null);
  const jackpotOpenMarkup = renderFaqCategory("Jackpots", 0);
  assert.match(jackpotOpenMarkup, /aria-expanded="true"[^>]*aria-controls="faq-panel-Jackpots-0"/);
  assert.match(jackpotOpenMarkup, /id="faq-panel-Jackpots-0" role="region" aria-hidden="false"/);
  const jackpotClosedMarkup = renderFaqCategory("Jackpots", -1);
  assert.match(jackpotClosedMarkup, /aria-expanded="false"[^>]*aria-controls="faq-panel-Jackpots-0"/);
  assert.match(jackpotClosedMarkup, /id="faq-panel-Jackpots-0" role="region" aria-hidden="true"/);
}

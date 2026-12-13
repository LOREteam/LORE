"use client";

import Link from "next/link";
import React, { useState, useCallback } from "react";
import { ACTIVE_TAB_STORAGE_KEY } from "../hooks/useAppShellState";
import { DEMO_REOPEN_TUTORIAL_EVENT, useDemoMode } from "../hooks/useDemoMode";
import { APP_CHAIN_NAME, APP_NETWORK } from "../lib/constants";
import { cn } from "../lib/cn";
import { SecondaryPageHeader } from "./ui/SecondaryPageHeader";
import { UiBadge } from "./ui/UiBadge";
import { UiButton } from "./ui/UiButton";
import { UiPanel } from "./ui/UiPanel";
import { uiTokens } from "./ui/tokens";

export interface FAQItem {
  q: string;
  a: string | string[];
  category: string;
}

const faqData: FAQItem[] = [
  // Getting Started
  {
    category: "Getting Started",
    q: "I just opened the site. What do I do first?",
    a: [
      "1. Click 'Login / Connect' in the top-right. Sign in with email or connect an existing external wallet.",
      "2. After email sign-in, the embedded Privy wallet is normally created automatically. If it is not ready, open Wallet Settings and create it there.",
      "3. Export and safely back up its private key before funding it.",
      "4. Send ETH to the Privy wallet for gas and LINEA tokens for betting, then return to the Hub, select tiles, and place your first bet.",
    ],
  },
  {
    category: "Getting Started",
    q: "Where do I get LINEA tokens and ETH for gas?",
    a: [
      APP_NETWORK === "mainnet"
        ? `LINEA tokens: get them from a bridge, exchange, or DEX that supports ${APP_CHAIN_NAME}.`
        : `During Linea Sepolia testing, use the project's test token source or faucet. On mainnet, get LINEA from a bridge, exchange, or DEX that supports ${APP_CHAIN_NAME}.`,
      `ETH for gas: fund your wallet on ${APP_CHAIN_NAME}. You only need a small amount for transaction fees.`,
    ],
  },
  {
    category: "Getting Started",
    q: "Do I need MetaMask or any extension?",
    a: "No. You can play with the embedded Privy wallet alone, so no browser extension is required. If you want, you can also connect MetaMask or another external wallet for deposits and withdrawals.",
  },
  {
    category: "Getting Started",
    q: "I see two addresses - which one is mine?",
    a: [
      "The 'Privy' address is your embedded wallet. It is the wallet that places bets and pays gas, so send ETH and LINEA there.",
      "If you also connected MetaMask or WalletConnect, that is your external wallet. You can move funds between the external wallet and the Privy wallet from Wallet Settings.",
    ],
  },
  {
    category: "Getting Started",
    q: "How fast are transactions on Linea?",
    a: [
      "Very fast. Linea blocks are produced every 2 seconds with 100+ mGas/s sequencer throughput (up to 306 TPS for token transfers).",
      "Your bet often confirms in the next block, but wallet, RPC, and network conditions can add delay. Gas is usually far lower than L1-style play, but the exact fee is shown by your wallet before signing.",
    ],
  },

  // Jackpots
  {
    category: "Jackpots",
    q: "How do the Surge and Grand Jackpots work?",
    a: [
      "Every non-empty round allocates 1.50% of fresh stake into the Surge Jackpot and 1.50% into the Grand Jackpot. Both pools grow continuously until won, and missed-tile rounds also overflow 70% into Surge and 30% into Grand.",
      "Surge (volume-weighted, 30,000 LINEA target — 1/120 at a 250 LINEA round) and Grand (volume-weighted, 1,080,000 LINEA target — 1/4,320 at a 250 LINEA round) are EV-capped (<= 1.667% per round) and only roll and release on rounds with at least 2 unique players and a winner on the winning tile — idle AFK time, solo rounds, multi-wallet dust farms, or pity-sniping bots can never drain either pool.",
    ],
  },
  {
    category: "Jackpots",
    q: "When exactly does a jackpot trigger?",
    a: [
      "The contract checks jackpots only when an epoch is resolved with at least 2 unique players in the round and at least one winner on the winning tile.",
      "Triggers use deterministic V11.7 block-anchored randomness: each round runs for configurable epochBlocks (timelocked 5-14,400 blocks; 30 blocks on Linea Mainnet, 10 blocks on Linea Sepolia testnet) until epochEndBlock, and the entropy block is epochEndBlock + 1, strictly after the last possible bet. Each eligible round rolls volume-weighted EV-capped odds (freshPool / max(targetVolume, 60 * pool)) with no pity cliff; if neither hits, both pools keep accumulating.",
    ],
  },
  {
    category: "Jackpots",
    q: "Can a jackpot trigger on a round where nobody hit the winning tile?",
    a: "No. Jackpots only trigger when there are at least 2 unique players in the round and at least one winner on the winning tile. In V11.7, if nobody bet on the winning tile, the 94% base reward flows 70% into the Surge Jackpot pool and 30% into the Grand Jackpot pool without deducting fees twice.",
  },
  {
    category: "Jackpots",
    q: "Can both Surge and Grand jackpots trigger on the same round?",
    a: "Yes! If both jackpot conditions are met on an eligible resolved winning round (>=2 unique players), both the Surge and Grand jackpots can trigger on that same epoch.",
  },
  {
    category: "Jackpots",
    q: "How should I think about randomness risk?",
    a: [
      "LineaOreV11 (V11.7) uses block-anchored post-expiry randomness: betting closes at a fixed block (epochEndBlock) and the winning tile is derived from blockHash(epochEndBlock + 1), epoch number, totalPool, and contract address. That block is strictly after the last possible bet and unknown while betting is open, so nobody can preview or reroll the outcome with late bets. Once it is mined, the next player's bet targeting epoch + 1 settles the round in a single transaction (using native 255-block blockhash() or EIP-2935 history up to 8,191 blocks); if a round stays dormant past that window it falls back to commitResolve -> revealResolve (with recommitResolve recovery).",
      "Entropy still relies on Linea blockhashes and sequencer ordering rather than an external VRF oracle.",
    ],
  },
  {
    category: "Jackpots",
    q: "What happens on a no-winner round (previously rollover)?",
    a: [
      "When nobody bets on the winning tile in a round, the 94% base reward doesn't disappear — in V11.7 it flows 70% into the Surge Jackpot pool and 30% into the Grand Jackpot pool.",
      "Routing missed rounds into the jackpots eliminates single-wallet rollover sniping and grows both jackpots faster without charging protocol, Near-Miss, Season XP, or jackpot percentages a second time.",
      "Fresh bets in the next round still fund the Surge and Grand jackpots normally.",
    ],
  },

  // Betting & Strategy
  {
    category: "Betting & Strategy",
    q: "Is there a minimum or maximum bet?",
    a: "The contract enforces a minimum of 1 LINEA per tile (MIN_BET_PER_TILE = 1 LINEA) to prevent dust sweeps and fee-rounding evasion, and the UI accepts up to 18 decimal places. There is no hard maximum, though very large single-tile bets only pay off if that tile wins.",
  },
  {
    category: "Betting & Strategy",
    q: "Should I bet on one tile or spread across many?",
    a: [
      "One tile = high risk, high reward. If it wins, you keep a bigger share because fewer tokens compete on that tile.",
      "Many tiles = lower risk, lower reward per tile. You're more likely to hit the winner but your payout is split.",
      "On the mining grid (Hub), each tile shows how much is staked and how many players bet on it - tiles with fewer bets from others give better odds if they win.",
    ],
  },
  {
    category: "Betting & Strategy",
    q: "Can I cancel or change a bet after placing it?",
    a: "Once a manual bet for the current round is on-chain, it is final and cannot be changed or cancelled. However, prepaid Batch Standing Orders can be cancelled anytime via cancelStandingOrder() for a 100% refund of remaining unplayed future rounds.",
  },
  {
    category: "Betting & Strategy",
    q: "What happens to my bet if no one bets on the winning tile?",
    a: [
      "In V11.7, the 94% base reward overflows 70% into the Surge Jackpot pool and 30% into the Grand Jackpot pool without double fees. The standard jackpot accruals (1.50% Surge + 1.50% Grand) still go to the jackpot pools as normal, and Near-Miss (0.95%) still settles to players on tiles orthogonally adjacent to the winning tile.",
      "Your losing bet is already part of the pool - it feeds winners, Near-Miss consolation, jackpots, and Season XP.",
    ],
  },
  {
    category: "Betting & Strategy",
    q: "Does the Auto-Miner give better odds than manual play?",
    a: "No. Auto-Miner picks tiles randomly - it doesn't have any edge. Its advantage is convenience: set it up, walk away, and it plays hundreds of rounds for you without clicking (with optional Auto-reinvest rewards into Vault). More rounds = more chances to be in a jackpot round.",
  },
  {
    category: "Betting & Strategy",
    q: "What's the fee breakdown on each round?",
    a: [
      "94.00% of fresh stake - base reward for winning-tile players (or 70% Surge / 30% Grand overflow if nobody hit the winning tile), plus any triggered jackpot",
      "1.50% - accrues to the Surge Jackpot pool (volume-weighted, 30,000 LINEA target, EV-capped <= 1.667%)",
      "1.50% - accrues to the Grand Jackpot pool (volume-weighted, 1,080,000 LINEA target, EV-capped <= 1.667%)",
      "0.95% - Near-Miss pool shared among players on tiles orthogonally adjacent to the winning tile",
      "1.00% - Weekly Season XP Merkle pool distributed via weekly leaderboards",
      "1.05% - protocol & keeper: 1.00% treasury fee + 0.05% resolver gas rebate (credited to Vault for the next-epoch auto-resolve bettor or single-transaction resolver caller; split 0.02%/0.03% during emergency commit-reveal fallback, 0% token burn)",
    ],
  },
  {
    category: "Betting & Strategy",
    q: "Is LORE an investment?",
    a: [
      "No. LORE is an on-chain entertainment game, not an investment product or a promise of profit.",
      "The rules, pools, Near-Miss rewards, Season XP distributions, and bounded recycle paths are visible on-chain, but outcomes are probabilistic and transaction fees still apply. Play only with funds you are comfortable risking.",
    ],
  },

  // Troubleshooting
  {
    category: "Troubleshooting",
    q: "My bet transaction failed. What happened?",
    a: [
      "Common reasons: not enough ETH for gas, not enough LINEA tokens, or the epoch ended between your click and the transaction landing on-chain.",
      "Fix: make sure your Privy wallet has ETH (for gas) and LINEA (for the bet). Bet earlier in the round - don't wait until the final block before epochEndBlock.",
    ],
  },
  {
    category: "Troubleshooting",
    q: "The timer says 00:00 but nothing is happening.",
    a: "If nobody placed a bet in the current round, the contract stays in zero-gas AFK mode until the next player wakes the round with a bet. If bets were placed, either the next player's bet targeting epoch + 1 or the fallback keeper resolves the round automatically within seconds; try refreshing if it takes longer.",
  },
  {
    category: "Troubleshooting",
    q: "I won but my balance didn't change.",
    a: "Rewards are not auto-sent to your wallet: placing a new manual bet auto-settles your prior round into your internal Vault (saving gas), or you can claim directly. On mobile, open the Mining Hub's Unclaimed rewards card; on wider screens, use the Rewards panel in the sidebar or the Vault bar to click 'Claim' or 'Claim All'.",
  },
  {
    category: "Troubleshooting",
    q: "Auto-Miner stopped mid-run. Why?",
    a: [
      "Usually: insufficient balance. The bot checks your token balance before each round and stops if you can't cover the next bet.",
      "Less common: the wallet session expired or RPC recovery failed. Refresh the page, log in again if needed, and Auto-Miner will restore the saved run when the session is valid.",
    ],
  },
  {
    category: "Troubleshooting",
    q: "I see 'execution reverted' errors in the console.",
    a: "This is usually harmless - it means someone else (the keeper bot) resolved the epoch a split second before your browser tried. The site handles this silently. Your bets are not affected.",
  },
  {
    category: "Troubleshooting",
    q: "The site is slow or tiles aren't updating.",
    a: "The live board refreshes frequently while history and account data use slower intervals. If Linea RPC is congested, updates may lag. Try a hard refresh (Ctrl+Shift+R), switch RPC endpoints if you're self-hosting, or wait a few seconds.",
  },
  {
    category: "Troubleshooting",
    q: "Where is Export Logs?",
    a: "Open Wallet Settings from the wallet card in the top-right. The 'Export Logs' button is in the modal header next to Close, and it downloads a text file with session logs.",
  },

  // Wallet & Security
  {
    category: "Wallet & Security",
    q: "Can I export my private key?",
    a: "Yes. Open Wallet Settings, go to the Privy section, and use 'Export Private Key'. Store it safely because anyone with that key can control your funds.",
  },
  {
    category: "Wallet & Security",
    q: "What if I lose access to my account?",
    a: "An embedded wallet normally returns when you sign in with the same enabled method that created it (email or your external wallet) while that method remains available. This is not an independent recovery guarantee: export and securely store the private key before funding the wallet. The exported key can be imported into a compatible wallet such as MetaMask; anyone with it controls the funds.",
  },
  {
    category: "Wallet & Security",
    q: "Is there an approval / allowance risk?",
    a: "The site asks you to approve the game contract to spend LINEA tokens. You can revoke that approval later with a standard allowance-management tool such as Revoke.cash. The contract cannot spend more than the amount you approved.",
  },
  {
    category: "Wallet & Security",
    q: "Can the developer rug-pull the prize pool?",
    a: "The contract has no arbitrary admin withdrawal function. Active player rewards, Near-Miss payouts, rollover, and jackpot pools cannot be manually drained. Treasury recipient and epoch-duration changes are behind on-chain timelocks, and unclaimed Season XP budgets recycle back into the shared XP pool after the seasonal claim delay. The code and settlement events are verifiable on-chain.",
  },
  {
    category: "Wallet & Security",
    q: "Are the jackpot pools safe? Can they be drained?",
    a: [
      "The jackpot pools are stored as state variables inside the smart contract. There is no function to withdraw them manually - they can only be awarded to winners when a jackpot triggers on-chain.",
      "The contract uses reentrancy protection and SafeERC20 for all transfers. No one - not even the owner - can drain the jackpot pools.",
    ],
  },

  // Chat & Social
  {
    category: "Chat & Social",
    q: "How do I set my chat name and avatar?",
    a: "Open the chat widget, then click the profile icon. You can set a custom name and upload an avatar. Your profile is linked to your wallet and synced to chat profile storage, so it restores even after local cache clear.",
  },
  {
    category: "Chat & Social",
    q: "Is the chat on-chain?",
    a: "No. Chat is off-chain application data stored by the app backend, separate from the game logic. Bets, jackpot accounting, and rewards stay on-chain; chat is only a social layer.",
  },
  {
    category: "Chat & Social",
    q: "How do leaderboard names work?",
    a: "The leaderboard checks if you've set a chat nickname on the site. If yes, it shows your name with a '(site)' label and your shortened address. Otherwise it just shows the address.",
  },
];

const categories = [...new Set(faqData.map((f) => f.category))];

const categoryIcons: Record<string, string> = {
  "Getting Started": "M15.59 14.37a6 6 0 01-5.84 7.38v-4.8m5.84-2.58a14.98 14.98 0 006.16-12.12A14.98 14.98 0 009.631 8.41m5.96 5.96a14.926 14.926 0 01-5.841 2.58m-.119-8.54a6 6 0 00-7.381 5.84h4.8m2.58-5.84a14.927 14.927 0 00-2.58 5.84m2.699 2.7c-.103.021-.207.041-.311.06a15.09 15.09 0 01-2.448-2.448 14.9 14.9 0 01.06-.312m-2.24 2.39a4.493 4.493 0 00-1.757 4.306 4.493 4.493 0 004.306-1.758M16.5 9a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0z",
  "Jackpots": "M12 6v12m-3-2.818l.879.659c1.171.879 3.07.879 4.242 0 1.172-.879 1.172-2.303 0-3.182C13.536 12.219 12.768 12 12 12c-.725 0-1.45-.22-2.003-.659-1.106-.879-1.106-2.303 0-3.182s2.9-.879 4.006 0l.415.33M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  "Betting & Strategy": "M3.75 3v11.25A2.25 2.25 0 006 16.5h2.25M3.75 3h-1.5m1.5 0h16.5m0 0h1.5m-1.5 0v11.25A2.25 2.25 0 0118 16.5h-2.25m-7.5 0h7.5m-7.5 0l-1 3m8.5-3l1 3m0 0l.5 1.5m-.5-1.5h-9.5m0 0l-.5 1.5m.75-9l3-3 2.148 2.148A12.061 12.061 0 0116.5 7.605",
  "Troubleshooting": "M11.42 15.17l-4.655 5.653a2.548 2.548 0 11-3.586-3.586l5.653-4.655m5.976-5.976l4.655-5.653a2.548 2.548 0 113.586 3.586l-5.653 4.655M3 3l18 18",
  "Wallet & Security": "M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z",
  "Chat & Social": "M20.25 8.511c.884.284 1.5 1.128 1.5 2.097v4.286c0 1.136-.847 2.1-1.98 2.193-.34.027-.68.052-1.02.072v3.091l-3-3c-1.354 0-2.694-.055-4.02-.163a2.115 2.115 0 01-.825-.242m9.345-8.334a2.126 2.126 0 00-.476-.095 48.64 48.64 0 00-8.048 0c-1.131.094-1.976 1.057-1.976 2.192v4.286c0 .837.46 1.58 1.155 1.951m9.345-8.334V6.637c0-1.621-1.152-3.026-2.76-3.235A48.455 48.455 0 0011.25 3c-2.115 0-4.198.137-6.24.402-1.608.209-2.76 1.614-2.76 3.235v6.226c0 1.621 1.152 3.026 2.76 3.235.577.075 1.157.14 1.74.194V21l4.155-4.155",
};

export function getFaqPresentationModel(requestedCategory?: string, requestedOpenIndex?: number | null) {
  const activeCategory = requestedCategory && categories.includes(requestedCategory)
    ? requestedCategory
    : categories[0];
  const items = faqData.filter((item) => item.category === activeCategory);
  const openIndex = Number.isSafeInteger(requestedOpenIndex)
    && Number(requestedOpenIndex) >= 0
    && Number(requestedOpenIndex) < items.length
    ? Number(requestedOpenIndex)
    : null;
  return {
    activeCategory,
    categories: [...categories],
    items,
    openIndex,
  };
}

interface FAQProps {
  initialCategory?: string;
  initialOpenIndex?: number | null;
}

export const FAQ = React.memo(function FAQ({ initialCategory, initialOpenIndex }: FAQProps = {}) {
  const initialModel = getFaqPresentationModel(initialCategory, initialOpenIndex);
  const [openIdx, setOpenIdx] = useState<number | null>(initialModel.openIndex);
  const [activeCategory, setActiveCategory] = useState<string>(initialModel.activeCategory);
  const { demoState, setDemoEnabled } = useDemoMode();

  const handleOpenTutorial = useCallback(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(DEMO_REOPEN_TUTORIAL_EVENT));
    }
  }, []);

  const toggle = useCallback((i: number) => {
    setOpenIdx((prev) => (prev === i ? null : i));
  }, []);

  const filteredFaq = getFaqPresentationModel(activeCategory).items;

  return (
    <div className="flex-1 overflow-y-auto lg:overflow-visible pb-28 lg:pb-24 animate-fade-in">
      <div className="mx-auto w-full max-w-4xl space-y-4 px-2 sm:px-4 md:px-6">
        <SecondaryPageHeader
          title="FAQ"
          badge={<UiBadge tone="amber" size="xs">Quick Answers</UiBadge>}
          subtitle="Practical answers to real questions. For the full mechanics and lore, see the White Paper."
          actions={
            <>
              <UiButton
                data-testid="faq-tutorial-trigger"
                onClick={handleOpenTutorial}
                variant="secondary"
                size="sm"
                className="lore-display min-h-11 min-w-11 px-3.5 text-xs font-bold tracking-[0.03em]"
              >
                3-Step Guide
              </UiButton>
              <UiButton
                data-testid="faq-demo-toggle"
                onClick={() => setDemoEnabled(!demoState.enabled)}
                aria-pressed={demoState.enabled}
                variant={demoState.enabled ? "warning" : "primary"}
                size="sm"
                className="min-h-11 min-w-11 px-3.5 font-bold"
              >
                {demoState.enabled ? "Exit Demo Mode" : "Try Demo Mode"}
              </UiButton>
              {demoState.enabled && (
                <Link
                  href="/"
                  data-testid="faq-demo-hub-link"
                  onClick={() => {
                    try {
                      window.localStorage.setItem(ACTIVE_TAB_STORAGE_KEY, "hub");
                      window.dispatchEvent(new CustomEvent("lore:open-tab", { detail: "hub" }));
                    } catch {
                      // ignore storage errors
                    }
                  }}
                  className={cn(
                    "inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-[#8c6b4d]/45 bg-[#22252d] px-3.5 py-2 text-[13px] font-semibold text-amber-100 transition-colors hover:border-amber-300/55 hover:bg-[#2b2f38]",
                    uiTokens.focusRing,
                  )}
                >
                  Open Hub in Demo &rarr;
                </Link>
              )}
            </>
          }
        />

        {/* Category tabs — fits all 6 categories cleanly on one row on desktop */}
        <div
          role="group"
          aria-label="FAQ categories"
          className="flex flex-wrap lg:flex-nowrap items-center gap-1.5 rounded-xl border border-[#8c6b4d]/40 bg-[#181a20]/95 p-2 shadow-[inset_0_1px_0_rgba(255,232,198,0.08),0_8px_20px_rgba(0,0,0,0.45)]"
        >
          {categories.map((cat) => {
            const isActive = activeCategory === cat;
            return (
              <UiButton
                key={cat}
                onClick={() => { setActiveCategory(cat); setOpenIdx(null); }}
                variant={isActive ? "warning" : "ghost"}
                size="xs"
                aria-pressed={isActive}
                className="min-h-11 lg:min-h-9 lg:flex-auto whitespace-nowrap px-2.5 py-1.5 text-xs font-semibold gap-1.5"
              >
                <svg
                  aria-hidden="true"
                  className="h-3.5 w-3.5 shrink-0"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.8}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d={categoryIcons[cat] || categoryIcons["Getting Started"]} />
                </svg>
                <span>{cat}</span>
              </UiButton>
            );
          })}
        </div>

        {/* Questions */}
        <div className="space-y-2.5">
          {filteredFaq.map((item, i) => {
            const isOpen = openIdx === i;
            const categorySlug = activeCategory.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-|-$/g, "");
            const panelId = `faq-panel-${categorySlug}-${i}`;
            return (
              <UiPanel
                key={`${activeCategory}-${i}`}
                tone={isOpen ? "accent" : "default"}
                padding="none"
                className={cn(
                  "overflow-hidden transition-colors duration-150",
                  isOpen
                    ? "border-amber-300/45 bg-[#21242d]/96"
                    : "border-[#8c6b4d]/38 bg-[#181a20]/95 hover:border-[#8c6b4d]/58",
                )}
              >
                <button
                  type="button"
                  onClick={() => toggle(i)}
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  className={cn(
                    "flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left transition-colors",
                    uiTokens.focusRing,
                    uiTokens.radius.md,
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors duration-150",
                      isOpen
                        ? "border-amber-300/50 bg-[#2f231c] text-amber-200"
                        : "border-[#8c6b4d]/38 bg-[#211a24] text-[#cbbda9]",
                    )}
                  >
                    <svg
                      className={cn(
                        "h-3.5 w-3.5 shrink-0 transition-transform duration-200 ease-out",
                        isOpen && "rotate-45",
                      )}
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                    </svg>
                  </span>
                  <span className={cn("text-[15px] font-semibold leading-snug", isOpen ? "text-amber-100" : "text-[#f3ece1]")}>
                    {item.q}
                  </span>
                </button>

                <div
                  id={panelId}
                  role="region"
                  aria-hidden={!isOpen}
                  className={cn(
                    "grid transition-opacity duration-150 ease-out",
                    isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                  )}
                >
                  <div className="min-h-0 overflow-hidden">
                    <div className="max-w-[65ch] border-t border-[#8c6b4d]/25 px-4 pt-3 pb-4 sm:pl-13">
                      {Array.isArray(item.a) ? (
                        <div className="space-y-2">
                          {item.a.map((line, j) => (
                            <p key={`${activeCategory}-${i}-${j}`} className="text-sm leading-relaxed text-[#dfd4c3]">{line}</p>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm leading-relaxed text-[#dfd4c3]">{item.a}</p>
                      )}
                    </div>
                  </div>
                </div>
              </UiPanel>
            );
          })}
        </div>
      </div>
    </div>
  );
});

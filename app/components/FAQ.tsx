"use client";

import Link from "next/link";
import React, { useState, useCallback } from "react";
import { ACTIVE_TAB_STORAGE_KEY } from "../hooks/useAppShellState";
import { DEMO_REOPEN_TUTORIAL_EVENT, useDemoMode } from "../hooks/useDemoMode";
import { APP_CHAIN_NAME, APP_NETWORK } from "../lib/constants";
import { cn } from "../lib/cn";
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
      "Every non-empty round allocates 1.50% of fresh stake into the Surge Jackpot and 1.50% into the Grand Jackpot. Both pools grow continuously until won.",
      "The Surge Jackpot uses a 2-hour window and the Grand Jackpot uses a 3-day (72-hour) window with on-chain pity guarantees: once a window elapses, eligible resolved rounds with winners can trigger and pay out the ENTIRE accumulated jackpot pool on top of the 94% base reward.",
    ],
  },
  {
    category: "Jackpots",
    q: "When exactly does a jackpot trigger?",
    a: [
      "The contract checks jackpots only when an epoch is resolved and at least one player bet on the winning tile.",
      "Triggers use the epoch's commit-reveal randomness (derived after the target reveal block via revealResolve). If neither jackpot triggers on a round, both pools keep accumulating for future rounds.",
    ],
  },
  {
    category: "Jackpots",
    q: "Can a jackpot trigger on a round where nobody hit the winning tile?",
    a: "No. Jackpots only trigger when there is at least one winner on the tile. If nobody bet on the winning tile, the base reward (94%) goes into the rollover pool, and the jackpot pools remain untouched - they keep growing for the next eligible round.",
  },
  {
    category: "Jackpots",
    q: "Can both Surge and Grand jackpots trigger on the same round?",
    a: "Yes! If both jackpot conditions are met on a resolved winning round, both the Surge and Grand jackpots can trigger on that same epoch.",
  },
  {
    category: "Jackpots",
    q: "How should I think about randomness risk?",
    a: [
      "LineaOreV11 uses two-step commit-reveal resolution: commitResolve locks a future reveal block, and revealResolve finalizes the winning tile using blockhash(revealBlock), block.prevrandao, epoch number, and pool state (with recommitResolve if the 256-block window expires). Bets lock once the round timer ends and commit begins.",
      "Commit-reveal prevents single-transaction resolve grinding, though it relies on chain blockhashes/sequencer ordering rather than an external VRF oracle.",
    ],
  },
  {
    category: "Jackpots",
    q: "What is the rollover pool?",
    a: [
      "When nobody bets on the winning tile in a round, the 94% base reward doesn't disappear - it flows into the rollover pool.",
      "The rollover pool is added in full to the NEXT round's base reward, making it bigger. It is not charged protocol, Near-Miss, Season XP, or jackpot percentages a second time.",
      "Fresh bets in that next round still fund the Surge and Grand jackpots normally.",
    ],
  },

  // Betting & Strategy
  {
    category: "Betting & Strategy",
    q: "Is there a minimum or maximum bet?",
    a: "The contract accepts any amount greater than 0, and the UI accepts up to 18 decimal places. There is no hard maximum, but very small bets may be impractical after gas and very large single-tile bets only pay off if that tile wins.",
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
    a: "No. Once a bet is on-chain, it's final. Double-check the tile and amount before clicking.",
  },
  {
    category: "Betting & Strategy",
    q: "What happens to my bet if no one bets on the winning tile?",
    a: [
      "The 94% base reward rolls over to the next epoch, making the next round's pool bigger. The jackpot accruals (1.50% Surge + 1.50% Grand) still go to the jackpot pools as normal, and Near-Miss (0.95%) still settles to players on tiles orthogonally adjacent to the winning tile.",
      "Your losing bet is already part of the pool - it feeds winners, Near-Miss consolation, jackpots, Season XP, and rollover.",
    ],
  },
  {
    category: "Betting & Strategy",
    q: "Does the Auto-Miner give better odds than manual play?",
    a: "No. Auto-Miner picks tiles randomly - it doesn't have any edge. Its advantage is convenience: set it up, walk away, and it plays hundreds of rounds for you without clicking. More rounds = more chances to be in a jackpot round.",
  },
  {
    category: "Betting & Strategy",
    q: "What's the fee breakdown on each round?",
    a: [
      "94.00% of fresh stake - base reward for winning-tile players, plus 100% of any rollover and any triggered jackpot",
      "1.50% - accrues to the Surge Jackpot pool (2-hour window)",
      "1.50% - accrues to the Grand Jackpot pool (3-day / 72-hour window)",
      "0.95% - Near-Miss pool shared among players on tiles orthogonally adjacent to the winning tile",
      "1.00% - Weekly Season XP Merkle pool distributed via weekly leaderboards",
      "1.05% - protocol & keeper: 1.00% treasury fee + 0.05% resolver commit/reveal reward (0% token burn)",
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
      "Fix: make sure your Privy wallet has ETH (for gas) and LINEA (for the bet). Bet earlier in the epoch - don't wait until the last 2-3 seconds.",
    ],
  },
  {
    category: "Troubleshooting",
    q: "The timer says 00:00 but nothing is happening.",
    a: "The epoch is waiting to be resolved. A keeper normally resolves it within a few seconds; some deployments may also enable browser-assisted resolve. If it takes longer than 10s, try refreshing the page.",
  },
  {
    category: "Troubleshooting",
    q: "I won but my balance didn't change.",
    a: "Rewards are not auto-deposited. On mobile, open the Mining Hub's Unclaimed rewards card; on wider screens, use the Rewards panel in the sidebar. After you find a reward, click 'Claim' or 'Claim All'.",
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
    a: "Open the chat widget, then click the gear icon. You can set a custom name and upload an avatar. Your profile is linked to your wallet and synced to chat profile storage, so it restores even after local cache clear.",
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
    <div className="flex-1 overflow-y-auto pb-24 animate-fade-in">
      <div className="max-w-3xl mx-auto px-4 md:px-8">
        {/* Hero */}
        <div className="relative py-5 text-center">
          <div className="relative z-10">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-violet-500/10 border border-violet-500/20 mb-4">
              <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-synced-pulse" />
              <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-violet-400">Quick Answers</span>
            </div>
            <h1 className="text-3xl md:text-4xl font-black tracking-[0.12em] animate-text-glow">
              <span className="text-white">F</span><span className="text-violet-400">AQ</span>
            </h1>
            <p className="mt-3 text-sm text-gray-500 max-w-md mx-auto">
              Practical answers to real questions. For the full mechanics and lore, see the White Paper.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                data-testid="faq-tutorial-trigger"
                onClick={handleOpenTutorial}
                className="min-h-11 rounded-xl border border-white/10 bg-white/4 px-3.5 py-2 text-xs font-semibold text-gray-200 transition-colors hover:border-violet-400/35 hover:text-white focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                3-Step Guide
              </button>
              <button
                type="button"
                data-testid="faq-demo-toggle"
                onClick={() => setDemoEnabled(!demoState.enabled)}
                aria-pressed={demoState.enabled}
                className={cn(
                  "min-h-11 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-cyan-400",
                  demoState.enabled
                    ? "border-cyan-400/45 bg-cyan-500/18 text-cyan-100"
                    : "border-cyan-400/25 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20",
                )}
              >
                {demoState.enabled ? "Exit Demo Mode" : "Try Demo Mode"}
              </button>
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
                  className="inline-flex min-h-11 items-center rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-100 transition-colors hover:bg-emerald-500/25 focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  Open Hub in Demo &rarr;
                </Link>
              )}
            </div>
          </div>
        </div>

        {/* Category tabs */}
        <div className="flex flex-wrap gap-2 mb-8 justify-center">
          {categories.map((cat) => (
            <UiButton
              key={cat}
              onClick={() => { setActiveCategory(cat); setOpenIdx(null); }}
              variant={activeCategory === cat ? "secondary" : "ghost"}
              size="sm"
              className={cn(
                "flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold",
                activeCategory === cat
                  ? "text-violet-300 border-violet-500/30 shadow-sm shadow-violet-500/10"
                  : "text-gray-500 border-white/6 hover:text-gray-300 hover:bg-white/4",
              )}
            >
              <svg className="h-3 w-3 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d={categoryIcons[cat] || categoryIcons["Getting Started"]} />
              </svg>
              {cat}
            </UiButton>
          ))}
        </div>

        {/* Questions */}
        <div className="space-y-1.5">
          {filteredFaq.map((item, i) => {
            const isOpen = openIdx === i;
            const panelId = `faq-panel-${activeCategory}-${i}`;
            return (
              <UiPanel
                key={`${activeCategory}-${i}`}
                tone="subtle"
                padding="sm"
                className={cn(`transition-all duration-300 ${
                  isOpen
                    ? "bg-violet-500/6 border-violet-500/20 shadow-lg shadow-violet-500/4"
                    : "bg-white/2 border-white/6 hover:bg-white/4"
                }`)}
              >
                <button
                  type="button"
                  onClick={() => toggle(i)}
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  className={`w-full flex items-center gap-2.5 px-4 py-3 text-left ${uiTokens.focusRing} ${uiTokens.radius.sm}`}
                >
                  <svg
                    className={`w-4 h-4 shrink-0 transition-transform duration-300 ${
                      isOpen ? "rotate-45 text-violet-400" : "text-gray-400"
                    }`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                  </svg>
                  <span className={`text-[15px] font-semibold leading-snug ${isOpen ? "text-violet-300" : "text-gray-300"}`}>
                    {item.q}
                  </span>
                </button>

                <div
                  id={panelId}
                  role="region"
                  aria-hidden={!isOpen}
                  className={`overflow-hidden transition-all duration-300 ${
                    isOpen ? "max-h-150 opacity-100" : "max-h-0 opacity-0"
                  }`}
                >
                  <div className="px-4 pb-4 pl-10">
                    {Array.isArray(item.a) ? (
                      <div className="space-y-1.5">
                        {item.a.map((line, j) => (
                          <p key={`${activeCategory}-${i}-${j}`} className="text-[13px] text-gray-400 leading-relaxed">{line}</p>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[13px] text-gray-400 leading-relaxed">{item.a}</p>
                    )}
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

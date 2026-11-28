"use client";

import React, { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { cn } from "../lib/cn";
import { CONTRACT_ADDRESS, LINEA_TOKEN_ADDRESS } from "../lib/constants";
import { shortenAddress } from "../lib/utils";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { UiPanel } from "./ui/UiPanel";
import { uiTokens } from "./ui/tokens";

/* ═══════════════════════════════════════════
   LORE White Paper – fully animated, single-page
   ═══════════════════════════════════════════ */

export const WhitePaper = React.memo(function WhitePaper() {
  return (
    <div className="flex-1 overflow-y-auto pb-24 animate-fade-in">
      <div className="max-w-3xl mx-auto px-4 md:px-8">
        <Hero />
        <div className="h-3 sm:h-4" />

        {/* ═══ LORE PROLOGUE ═══ */}
        <section className="relative py-8 mb-4 overflow-hidden animate-fade-in">
          <div className="absolute inset-0 bg-linear-to-b from-violet-500/3 to-transparent rounded-2xl" />
          <div className="absolute inset-0 lore-hex-pattern opacity-[0.02]" />
          <div className="relative z-10 px-2">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-[10px] font-bold uppercase tracking-[0.2em] lore-text-shimmer">Prologue – The Crystal Lattice</span>
            </div>
            <div className="float-left w-44 h-36 shrink-0 mr-4 mb-3 rounded-xl border border-violet-500/20 lore-avatar-glow overflow-hidden">
              <Image
                src="/kael-hero.png"
                alt="KAEL – The First Miner"
                width={176}
                height={144}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="space-y-3 text-sm text-gray-400 leading-relaxed">
              <p>
                Deep beneath the <Accent>Linea blockchain</Accent> lies the <B>Crystal Lattice</B> – an infinite network
                of crystalline veins pulsing with raw ORE energy. Formed when the genesis block was forged, the Lattice is
                a living grid that breathes with each new transaction, its veins shifting and realigning in patterns no algorithm
                can predict.
              </p>
              <p>
                Legend speaks of <span className="text-violet-300 font-semibold">KAEL</span> – the First Miner – who discovered
                the Lattice while tracing the deepest roots of the chain. When KAEL touched the first crystal node, the ORE
                responded – and merged with the miner. Part digital, part ethereal, KAEL became the guardian of the veins,
                a spectral figure whose crystal pickaxe still resonates through every epoch.
              </p>
            </div>
            <div className="clear-left space-y-3 text-sm text-gray-400 leading-relaxed pt-1">
              <p>
                Every epoch, the Lattice shifts. 25 nodes flicker in the darkness – fragments of the grid, each hiding
                a potential vein of concentrated ORE. One of them glows brighter than the rest: the <B>resonant node</B>.
                Miners who stake their claim on that node share the epoch&apos;s harvest. The rest sharpen their instinct
                for the next shift.
              </p>
              <blockquote className="text-xs text-gray-500 italic border-l-2 border-violet-500/20 pl-4 py-2 my-4">
                &quot;The chain remembers every miner. The Lattice rewards the bold. I was the first to hear its hum – but I will not be the last. Place your stake. Trust your instinct. The ORE awaits.&quot;
                <cite className="block mt-2 text-violet-400/60 font-medium tracking-wider text-[10px] not-italic">– KAEL</cite>
              </blockquote>
            </div>
          </div>
        </section>

        <Divider />
        <Section id="intro" badge="01" title="Introduction" icon={IntroIcon} delay={0}>
          <P>
            <B>LORE</B> (Linea + ORE) is a fully on-chain prediction mining game built for <Accent>Linea mainnet</Accent>.
            Players place bets on a 5×5 grid of &quot;mine blocks.&quot; Each round (epoch), one winning tile is pseudo-randomly selected
            by the smart contract from public on-chain inputs. If your bet is on the winning tile, you take a proportional share of the entire round&apos;s reward pool.
          </P>
          <P>
            On top of the base reward, V11.1 features a <B>dual pity-guaranteed jackpot system</B>: a <Accent>Surge Jackpot</Accent> (1.50%, 2-hour window) and a <Accent>Grand Jackpot</Accent> (1.50%, 72-hour window).
            Every active round also funds <Accent>Near-Miss</Accent> consolation (0.95% for orthogonal neighbor tiles) and the <Accent>Weekly Season XP</Accent> pool (1.00%).
          </P>
          <P>
            Every bet, payout, Near-Miss credit, jackpot trigger, and blockhash-anchored winner selection is verifiable on-chain.
            The repository is currently running on Linea Sepolia while the UI and docs prepare for mainnet deployment.
          </P>
          <InfoBox emoji="🎲" title="How Randomness Is Generated (1-Tx + Commit-Reveal Fallback)">
            V11.1 anchors entropy to <Code>lastBetBlock + 1</Code> and settles finished rounds in a single step — either atomically when the next player bets into <Code>epoch + 1</Code> or via <Code>resolveEpoch(epoch)</Code>:
            <Code>keccak256(blockhash(lastBetBlock + 1), epoch, totalPool, address(this))</Code>.
            <br /><br />
            If an expired round stays dormant past the 256-block <Code>blockhash</Code> window, <Code>resolveEpoch</Code> yields automatically to the emergency two-step commit-reveal fallback (<Code>commitResolve</Code> -&gt; <Code>revealResolve</Code>, with <Code>recommitResolve</Code> recovery). This keeps routine round gas minimal while still relying on chain blockhashes rather than an external VRF oracle.
          </InfoBox>
          <InfoBox emoji="⛏" title="Core Idea">
            Place your LINEA tokens on tiles you believe will win (one bitmap batch bet of 1–25 tiles per wallet per round). The more you stake on a winning tile, the bigger your share of the prize pool — and orthogonal neighbors receive Near-Miss consolation.
            And if you&apos;re in a winning jackpot round, you share the accumulated <Accent>Surge</Accent> or <Accent>Grand</Accent> pool too.
          </InfoBox>
        </Section>

        <Divider />

        <Section id="how" badge="02" title="How It Works" icon={GearIcon} delay={0.05}>
          <Timeline items={[
            { step: "1", title: "Epoch Starts", desc: "A new round begins with a fresh 5×5 grid. Empty rounds sleep in AFK mode at zero keeper gas until woken by a bet." },
            { step: "2", title: "Place Bets", desc: "Select 1–25 tiles and stake LINEA tokens once per round via epoch-bound bitmap batch bets." },
            { step: "3", title: "1-Tx Auto-Resolve", desc: "Once the timer reaches zero and block.number passes lastBetBlock + 1, the next bet targeting epoch + 1 (or fallback resolveEpoch / commitResolve) closes the round." },
            { step: "4", title: "Winner Revealed", desc: "Deterministic randomness from blockhash(lastBetBlock + 1), epoch, totalPool, and contract address selects winning tile 1–25 (falling back to commit-reveal if >255 blocks dormant)." },
            { step: "5", title: "Fees Split (Variant B)", desc: "Fresh stake is split: 94.00% to winners, 1.50% Surge Jackpot, 1.50% Grand Jackpot, 0.95% Near-Miss orthogonal neighbors, 1.00% Season XP Merkle pool, 1.00% treasury, and 0.05% resolver." },
            { step: "6", title: "Jackpot Check", desc: "If there is at least one winner, the contract evaluates Surge (2h) and Grand (72h) jackpot triggers. On trigger, the full jackpot pool is added to this epoch." },
            { step: "7", title: "Claim or Reinvest", desc: "Winners claim winning + Near-Miss rewards together via claimAll() or compound directly into the live round (or epoch + 1 after timer expiry) via reinvestBetsBitmapForEpoch()." },
          ]} />
        </Section>

        <Divider />

        <Section id="tokenomics" badge="03" title="Tokenomics & Fee Split" icon={TokenIcon} delay={0.1}>
          <P>
            LORE uses the <Accent>LINEA token</Accent> for all in-game operations.
            Fresh stake in each non-empty round is split as follows. Rollover from previous no-winner rounds is added
            to the next base reward without being charged percentages again:
          </P>
          <Grid2>
            <StatCard label="Winners" value="94.00%" sub="of fresh stake, plus 100% of rollover" color="emerald" />
            <StatCard label="Surge + Grand Jackpots" value="3.00%" sub="1.50% Surge (2h) + 1.50% Grand (72h)" color="amber" />
            <StatCard label="Near-Miss + Season XP" value="1.95%" sub="0.95% orthogonal Near-Miss + 1.00% Weekly XP" color="sky" />
            <StatCard label="Treasury + Resolver" value="1.05%" sub="1.00% timelocked treasury + 0.05% resolver (0% burn)" color="violet" />
          </Grid2>
          <InfoBox emoji="🎰" title="Dual Pity-Guaranteed Jackpot System">
            Every round, 1.50% feeds the <Accent>Surge Jackpot</Accent> pool and 1.50% feeds the <Accent>Grand Jackpot</Accent> pool.
            These pools accumulate across all rounds until a jackpot triggers.
            <br /><br />
            <B>Surge Jackpot</B> - operates on a 2-hour window (<Code>SURGE_INTERVAL</Code>) with a pity guarantee: once elapsed, the first eligible resolved round with winners awards the <B>entire accumulated Surge pool</B> on top of the 94% base reward.
            <br /><br />
            <B>Grand Jackpot</B> - operates on a 3-day / 72-hour window (<Code>GRAND_INTERVAL</Code>) with the same pity guarantee logic for the larger Grand pool.
            <br /><br />
            If nobody bet on the winning tile in a round, the base reward (94%) goes into the <Accent>rollover pool</Accent>, and jackpot pools keep growing - no jackpot can trigger without a real winner.
          </InfoBox>
          <InfoBox emoji="🤝" title="Near-Miss, Season XP & Protocol Fee">
            0.95% of fresh stake funds the round&apos;s <B>Near-Miss pool</B>, divided proportionally among players on tiles orthogonally adjacent (up/down/left/right) to the winning tile (if none hit adjacent tiles, it goes into the Season XP Merkle pool).
            1.00% feeds the <B>Weekly Season XP Merkle pool</B> (<Code>xpMerklePool</Code>), 1.00% accrues to the timelocked treasury recipient, and 0.05% rewards the resolver (either the next-epoch bettor via atomic auto-resolve or the <Code>resolveEpoch</Code> caller). There is 0% token burn.
          </InfoBox>
          <P>
            No one can print new tokens, freeze transfers, or blacklist your wallet - the token is simple and predictable.
            When you play, you only grant the game permission to spend; your tokens stay in your wallet until you actually
            place a bet. The contract takes exactly that amount - nothing more, and nothing in advance.
          </P>
        </Section>

        <Divider />

        <Section id="grid" badge="04" title="The Mining Grid" icon={GridIcon} delay={0.15}>
          <P>
            The grid is a 5×5 matrix of 25 &quot;mine tiles,&quot; numbered <Code>#1</Code> through <Code>#25</Code>.
            Each tile displays:
          </P>
          <ul className="space-y-2 mb-6 ml-1">
            <Li emoji="🟢">The total LINEA staked by all players on that tile</Li>
            <Li emoji="👥">The number of unique players who bet on it</Li>
            <Li emoji="💚">A green border if YOU have placed a bet on it</Li>
            <Li emoji="💜">A purple glow if the tile is currently selected (pending bet)</Li>
          </ul>
          <p className="text-[10px] text-gray-500 mb-2">The diagram below shows all five states; selected, round winner, and your win tiles use a subtle pulse.</p>
          <MiniGrid />
        </Section>

        <Divider />

        <Section id="autominer" badge="05" title="Auto-Miner Bot" icon={BotIcon} delay={0.2}>
          <P>
            The built-in <B>Auto-Miner</B> lets you fully automate your betting strategy.
            Configure it once and let it run for hundreds of rounds:
          </P>
          <Grid2>
            <FeatureCard icon="⚡" title="Bet Size" desc="Set LINEA tokens per tile per round" />
            <FeatureCard icon="🎯" title="Targets" desc="Number of random tiles per round (1–25)" />
            <FeatureCard icon="🔄" title="Cycles" desc="Total rounds to auto-bet (1-5000)" />
            <FeatureCard icon="💾" title="Persistence" desc="Saves the run locally and restores it after reload when the wallet session is still valid" />
          </Grid2>
          <InfoBox emoji="🤖" title="How the Bot Works">
            On each cycle, the bot randomly selects N tiles, places batch bets through the embedded Privy wallet,
            waits for the next eligible epoch, and repeats. The run state is saved locally so the app can restore it after a reload when the wallet session is still valid.
          </InfoBox>
          <P>
            The bot checks your LINEA balance before every round and stops gracefully if funds run low.
            A balance warning appears in the panel when <Code>Total Required &gt; Balance</Code>.
          </P>
        </Section>

        <Divider />

        <Section id="rebate" badge="06" title="Near-Miss & Season XP" icon={RefIcon} delay={0.25}>
          <P>
            V11 provides <Accent>Near-Miss</Accent> consolation rewards on adjacent tiles plus a weekly <Accent>Season XP Merkle Pool</Accent>.
          </P>
          <Grid2>
            <FeatureCard icon="🧭" title="Orthogonal Near-Miss" desc="Up/down/left/right neighbors of the winning tile on the 5×5 grid share 0.95% of fresh stake." />
            <FeatureCard icon="📊" title="Proportional Split" desc="Near-Miss payouts split proportionally across your stake on adjacent neighbor tiles." />
            <FeatureCard icon="🏆" title="1.00% Weekly Season XP" desc="Active play builds Season XP; weekly Merkle roots unlock extra pool claims via claimSeasonReward()." />
            <FeatureCard icon="⚡" title="Unified ClaimAll" desc="Claim both winning-tile rewards and Near-Miss payouts together in one transaction." />
          </Grid2>
          <InfoBox emoji="🤝" title="How Near-Miss & Season XP Work">
            In every non-empty round, 0.95% goes into the epoch&apos;s Near-Miss pool for orthogonally adjacent tiles (rolling over if nobody bet on an adjacent tile), while 1.00% accrues into <Code>xpMerklePool</Code>. Winning rewards and Near-Miss shares are claimed together via <Code>claimAll()</Code> or compounded with <Code>reinvestBetsBitmapForEpoch()</Code>.
          </InfoBox>
        </Section>

        <Divider />

        <Section id="privy" badge="07" title="Privy Embedded Wallet" icon={WalletIcon} delay={0.3}>
          <P>
            LORE uses <Accent>Privy</Accent> for authentication and an embedded wallet for popup-free transactions.
            To place bets you need both <Accent>LINEA tokens</Accent> (for stakes) and <Accent>ETH</Accent> on the Privy wallet (for gas) – deposit both to get started.
          </P>
          <P>This means:</P>
          <ul className="space-y-2 mb-6 ml-1">
            <Li emoji="🔐">Login with email or an existing external wallet</Li>
            <Li emoji="🧭">Email sign-in normally creates the embedded wallet; if it is not ready, create it in Wallet Settings. The same enabled method can restore normal access while available; export and protect the private key before funding for independent recovery</Li>
            <Li emoji="👻">No external wallet popups during auto-mining – the embedded wallet signs in the background</Li>
            <Li emoji="⛽">Gas is paid from the embedded wallet&apos;s ETH balance – top up ETH to pay for transaction fees</Li>
            <Li emoji="🔑">You can export your private key at any time</Li>
            <Li emoji="🔄">Switch between embedded and external wallets</Li>
            <Li emoji="💸">Withdraw LINEA tokens to your connected wallet (the one you use for deposits)</Li>
          </ul>
          <InfoBox emoji="🛡" title="Security Model">
            The embedded wallet&apos;s private key is encrypted and managed by Privy&apos;s infrastructure.
            Only you can sign transactions. The game contract never has custody of your tokens beyond
            the approved allowance. You can revoke approval at any time.
          </InfoBox>
        </Section>

        <Divider />

        <Section id="contract" badge="08" title="Smart Contracts" icon={ContractIcon} delay={0.35}>
          <P>
            LORE uses the deployment configured for the selected network. During testing this is Linea Sepolia; for launch the same UI is intended to point at the final <Accent>Linea mainnet</Accent> contracts:
          </P>
          <div className="space-y-3 mb-6">
            <ContractCard
              name="Game Contract (configured deployment)"
              address={shortenAddress(CONTRACT_ADDRESS)}
              functions={["placeBatchBetsBitmapForEpoch()", "reinvestBetsBitmapForEpoch()", "resolveEpoch()", "commitResolve()", "revealResolve()", "recommitResolve()", "claimAll()", "getClaimableSummary()", "claimTreasury()", "claimResolverRewards()"]}
            />
            <ContractCard
              name="LINEA Token"
              address={shortenAddress(LINEA_TOKEN_ADDRESS)}
              functions={["approve()", "transfer()", "balanceOf()", "allowance()"]}
            />
          </div>
          <P>
            Key contract features:
          </P>
          <ul className="space-y-2 mb-6 ml-1">
            <Li emoji="🎲">1-tx blockhash randomness (<Code>lastBetBlock + 1</Code>) with commit-reveal fallback: <Code>keccak256(blockhash(lastBetBlock + 1), epoch, totalPool, address(this)) % 25 + 1</Code></Li>
            <Li emoji="🔒">
              No arbitrary owner withdrawal of player rewards, Near-Miss pools, rollover, or jackpot balances. Treasury and epoch-duration changes use timelocks, and expired unclaimed Season XP budgets recycle strictly back into <Code>xpMerklePool</Code>.
            </Li>
            <Li emoji="📊"><Code>getTileData()</Code> returns all 25 stake totals and unique-user counts</Li>
            <Li emoji="⏰">One bitmap bet per wallet per epoch (<Code>placeBatchBetsBitmapForEpoch</Code>) plus next-bet auto-resolve prevent duplicate-bet bloat and stale-epoch bets</Li>
            <Li emoji="🎰">Surge (2h) and Grand (72h) jackpot triggers with on-chain pity guarantees on resolution</Li>
            <Li emoji="♻️">Rollover: if nobody hit the winning tile, the 94% base reward flows into <Code>rolloverPool</Code>, inflating the next round</Li>
            <Li emoji="🛡">Reentrancy protection on all state-changing functions; SafeERC20 for all token transfers</Li>
            <Li emoji="🏆">Weekly Season XP rewards verified on-chain via OpenZeppelin Merkle proofs (<Code>claimSeasonReward</Code>)</Li>
          </ul>
          <InfoBox emoji="🔍" title="Transparent 1-Tx Entropy & Commit-Reveal Fallback">
            V11.1 resolves winning tiles and jackpot checks deterministically from <Code>blockhash(lastBetBlock + 1)</Code> — either inside the next player&apos;s bet on <Code>epoch + 1</Code> or via fallback <Code>resolveEpoch</Code> — switching automatically to two-step <Code>commitResolve</Code> -&gt; <Code>revealResolve</Code> if a finished round sits dormant past 255 blocks.
            This avoids routine per-round keeper commits, though it relies on chain blockhashes/sequencer ordering rather than an external VRF oracle; future VRF hardening remains a separate protocol decision.
          </InfoBox>
        </Section>

        <Divider />

        <Section id="reward" badge="09" title="Reward Calculation" icon={CalcIcon} delay={0.4}>
          <P>
            When you bet on the winning tile, your reward is calculated as:
          </P>
          <FormulaBlock />
          <P>
            The <Accent>rewardPool</Accent> = 94% of fresh stake plus the full rollover from previous no-winner rounds.
            If a jackpot triggers on your round, the entire accumulated Surge or Grand jackpot pool is <B>added on top</B>.
          </P>
          <P>
            Example: the pool is <Accent>100 LINEA</Accent>, you bet <Accent>10 LINEA</Accent> on the winning tile,
            and the total staked on that tile is <Accent>40 LINEA</Accent>. Base reward: <Code>94 × 10 / 40 = 23.5 LINEA</Code>.
            If the Surge jackpot of <Accent>50 LINEA</Accent> triggers on this round, you also get <Code>50 × 10 / 40 = 12.5 LINEA</Code> extra – total <B>36 LINEA</B>.
          </P>
          <InfoBox emoji="📈" title="Strategy Tips">
            With 25 tiles and uniform betting, each tile has a ~4% chance of winning.
            Strategic players can analyze tile distribution (via Analytics) and concentrate
            bets on underpopulated tiles for better odds and higher payouts.
            The jackpot adds an extra layer: every winning round has a chance to also trigger the jackpot.
            More eligible winning rounds create more chances to be present when a jackpot triggers, but no result is guaranteed.
          </InfoBox>
        </Section>

        <Divider />

        <Section id="analytics" badge="10" title="Analytics Module" icon={ChartIcon} delay={0.45}>
          <P>
            The <B>Analytics</B> tab shows the last 40 rounds (recent history):
          </P>
          <ul className="space-y-2 mb-6 ml-1">
            <Li emoji="📋">Round ID, status (Done / Pending), and winning tile number</Li>
            <Li emoji="💰">Total pool size for each round</Li>
            <Li emoji="⭐">Personal win indicator – see which rounds YOU won</Li>
            <Li emoji="📊">Last 40 rounds are loaded automatically</Li>
          </ul>
          <P>
            Use this data to identify patterns, track your win rate, and optimize your strategy.
          </P>
        </Section>

        <Divider />

        <Section id="infrastructure" badge="11" title="Linea Infrastructure" icon={InfraIcon} delay={0.5}>
          <P>
            LORE is deployed on <Accent>Linea</Accent> – one of the highest-performance Ethereum L2 networks.
            In February 2026, Linea&apos;s sequencer achieved <B>100+ mGas/s sustained throughput</B> with peaks of <B>218 mGas/s</B>,
            positioning it among the fastest institutional-grade L2 sequencers in the ecosystem.
          </P>
          <Grid2>
            <StatCard label="Block Time" value="2s" sub="near-instant bet confirmation" color="violet" />
            <StatCard label="Throughput" value="100+ mGas/s" sub="sustained sequencer capacity" color="emerald" />
            <StatCard label="Peak TPS" value="456" sub="simple transfers per second" color="amber" />
            <StatCard label="ERC-20 TPS" value="306" sub="token operations per second" color="sky" />
          </Grid2>
          <P>
            What this means for LORE players:
          </P>
          <ul className="space-y-2 mb-6 ml-1">
            <Li emoji="⚡">Bets often land in the next block, while wallet, RPC, and network conditions can still add delay</Li>
            <Li emoji="🛡">Batch bet entrypoints reduce repeated clicks and keep multi-tile play in one transaction when supported by the deployed contract</Li>
            <Li emoji="💸">Linea fees are usually far lower than L1-style play, but the wallet quote is the final source for the exact transaction cost</Li>
            <Li emoji="🔒">LORE keeps the player-facing rules narrow: no arbitrary owner withdrawal of active rewards, explicit claim paths, and on-chain accounting</Li>
          </ul>
          <InfoBox emoji="🏗" title="Fusaka Alignment">
            LORE is written for the current Linea EVM environment and avoids depending on speculative future fee reductions.
            Network upgrades can improve capacity over time, but gameplay and launch readiness are validated against the deployed chain configuration.
          </InfoBox>
        </Section>

        <Divider />

        <Section id="roadmap" badge="12" title="Roadmap" icon={RoadmapIcon} delay={0.55}>
          <RoadmapTimeline />
        </Section>

        <Divider />

        <Section id="tech" badge="13" title="Tech Stack" icon={CodeIcon} delay={0.6}>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <TechBadge name="Next.js 16" color="white" />
            <TechBadge name="React 19" color="sky" />
            <TechBadge name="TypeScript" color="blue" />
            <TechBadge name="Tailwind CSS" color="cyan" />
            <TechBadge name="Wagmi v3" color="violet" />
            <TechBadge name="Viem" color="emerald" />
            <TechBadge name="Privy SDK" color="purple" />
            <TechBadge name="Solidity" color="amber" />
            <TechBadge name="Linea" color="indigo" />
          </div>
        </Section>

        <Divider />

        <Section id="transparent-play" badge="14" title="Transparent Play" icon={ContractIcon} delay={0.65}>
          <P>
            LORE is designed around narrow, visible on-chain rules. Bets, round results, reward pools, jackpots,
            and claims can be independently verified. The contract does not include an arbitrary owner withdrawal
            for active player rewards or jackpot balances, and sensitive configuration changes use explicit limits
            or timelocks.
          </P>
          <InfoBox emoji="🛡" title="Know the remaining risks">
            On-chain rules reduce trust assumptions, but no blockchain game is risk-free. Smart-contract defects,
            wallet or RPC failures, network congestion, token-price changes, and transaction fees can affect play.
            Winning outcomes are probabilistic and are not guaranteed; the current randomness uses public on-chain
            inputs rather than an external VRF oracle.
          </InfoBox>
          <InfoBox emoji="⚖" title="Play on your terms">
            Use only funds you are comfortable risking, keep enough ETH for network fees, and review every wallet
            action before confirming it. By playing, you confirm that you meet the age and legal requirements that
            apply in your jurisdiction. Rewards and Near-Miss payouts remain claimable via <Code>claimAll()</Code>, while
            expired Season XP Merkle budgets recycle strictly back to the shared <Code>xpMerklePool</Code>. LORE is an
            entertainment product, not an investment or a promise of profit.
          </InfoBox>
          <P>
            These disclosures are here to keep the game fair and understandable, not to hide the experience behind
            legal language. The best protection is simple: transparent rules, bounded permissions, clear transaction
            states, and player-controlled wallets.
          </P>
        </Section>

        <Footer />
      </div>
    </div>
  );
});

/* ════════════════ Sub-components ════════════════ */

function Hero() {
  const { reducedMotion, motionReady } = useReducedMotion();

  return (
    <div className="relative overflow-hidden pt-3 pb-2 text-center sm:pt-4 sm:pb-3">
      {motionReady && !reducedMotion && <FloatingParticles />}
      <div className="relative z-10">
        <div className={`mb-4 inline-flex items-center gap-2 rounded-full border border-violet-500/25 bg-violet-500/10 px-3 py-1 animate-slide-up sm:mb-5 ${uiTokens.focusRing}`}>
          <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-pulse" />
          <span className="text-[10px] font-bold text-violet-400 uppercase tracking-widest">Official Documentation</span>
        </div>

        <h1 className="mb-2 animate-slide-up text-4xl font-black sm:mb-2.5 sm:text-5xl" style={{ animationDelay: "0.1s" }}>
          <span className="text-white">L</span>
          <span className="bg-linear-to-r from-violet-400 via-purple-400 to-indigo-400 bg-clip-text text-transparent">ORE</span>
          <span className="text-gray-500 font-medium text-2xl sm:text-3xl ml-3">White Paper</span>
        </h1>

        <p className="mx-auto max-w-lg animate-slide-up text-sm leading-relaxed text-gray-400" style={{ animationDelay: "0.15s" }}>
          A fully on-chain prediction mining game on Linea.
          Mine tiles, compete for pools, and track rewards - all transparent, all verifiable.
        </p>

        <div className="mt-4 flex items-center justify-center gap-6 animate-slide-up sm:mt-5" style={{ animationDelay: "0.2s" }}>
          <Stat label="Network" value="Linea" />
          <div className="w-px h-8 bg-white/10" />
          <Stat label="Grid" value="5 × 5" />
          <div className="w-px h-8 bg-white/10" />
          <Stat label="Winners" value="94%" sub="+ Near-Miss & jackpots" />
        </div>
      </div>
    </div>
  );
}

function FloatingParticles() {
  return (
    <div aria-hidden="true" className="absolute inset-0 overflow-hidden pointer-events-none">
      {Array.from({ length: 12 }).map((_, i) => (
        <div
          key={i}
          className="absolute w-1 h-1 rounded-full bg-violet-400/30"
          style={{
            left: `${8 + (i * 7.5) % 90}%`,
            top: `${10 + (i * 13) % 80}%`,
            animation: `float ${3 + (i % 4)}s ease-in-out infinite`,
            animationDelay: `${i * 0.3}s`,
          }}
        />
      ))}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="text-center">
      <div className="text-[8px] font-bold text-gray-400 uppercase tracking-widest">{label}</div>
      <div className="text-sm font-black text-white">{value}</div>
      {sub ? <div className="text-[9px] text-gray-500 mt-0.5 max-w-[120px] mx-auto">{sub}</div> : null}
    </div>
  );
}

function Divider() {
  return <div className="my-8 h-px bg-linear-to-r from-transparent via-violet-500/20 to-transparent" />;
}

function Section({ id, badge, title, icon: Icon, delay, children }: {
  id: string; badge: string; title: string; icon: React.FC; delay: number; children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(([e]) => { if (e.isIntersecting) setVisible(true); }, { threshold: 0.1 });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return (
    <section
      id={id}
      ref={ref}
      className={`transition-all duration-700 ${visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-8"}`}
      style={{ transitionDelay: `${delay}s` }}
    >
      <div className="flex items-center gap-3 mb-5">
        <div className={`w-10 h-10 ${uiTokens.radius.sm} bg-violet-500/10 border border-violet-500/25 flex items-center justify-center shrink-0`}>
          <Icon />
        </div>
        <div>
          <div className="text-[9px] font-bold text-violet-500/60 uppercase tracking-widest">{badge}</div>
          <h2 className="text-xl font-black text-white">{title}</h2>
        </div>
      </div>
      {children}
    </section>
  );
}

function P({ children }: { children: React.ReactNode }) {
  return <p className="text-gray-400 text-sm leading-relaxed mb-4">{children}</p>;
}
function B({ children }: { children: React.ReactNode }) {
  return <span className="text-white font-bold">{children}</span>;
}
function Accent({ children }: { children: React.ReactNode }) {
  return <span className="text-violet-400 font-semibold">{children}</span>;
}
function Code({ children }: { children: React.ReactNode }) {
  return <code className="px-1.5 py-0.5 rounded bg-violet-500/10 text-violet-300 text-xs font-mono border border-violet-500/20">{children}</code>;
}

function Li({ emoji, children }: { emoji: string; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2.5 text-sm text-gray-400">
      <span className="flex w-7 shrink-0 justify-center text-base leading-5">{emoji}</span>
      <span className="flex-1 min-w-0 leading-relaxed">{children}</span>
    </li>
  );
}

function InfoBox({ emoji, title, children }: { emoji: string; title: string; children: React.ReactNode }) {
  return (
    <UiPanel
      tone="accent"
      className="relative my-6 bg-linear-to-br from-violet-500/7 to-indigo-500/4 border-violet-500/20 overflow-hidden"
    >
      <div className="absolute top-0 right-0 w-24 h-24 bg-violet-500/5 rounded-full blur-2xl pointer-events-none" />
      <div className="flex items-center gap-2 mb-2 relative">
        <span className="text-lg">{emoji}</span>
        <span className="text-xs font-bold text-violet-300 uppercase tracking-wider">{title}</span>
      </div>
      <p className="text-sm text-gray-400 leading-relaxed relative">{children}</p>
    </UiPanel>
  );
}

function Timeline({ items }: { items: { step: string; title: string; desc: string }[] }) {
  return (
    <div className="relative ml-4 border-l border-violet-500/20 pl-6 space-y-6 mb-4">
      {items.map((item, i) => (
        <div key={i} className="relative">
          <div className="absolute -left-[1.85rem] top-0.5 w-3.5 h-3.5 rounded-full bg-surface-raised border-2 border-violet-500/50 flex items-center justify-center">
            <div className="w-1.5 h-1.5 rounded-full bg-violet-400" />
          </div>
          <div className="text-[9px] font-bold text-violet-500/60 uppercase tracking-widest mb-0.5">Step {item.step}</div>
          <h3 className="text-sm font-bold text-white mb-1">{item.title}</h3>
          <p className="text-xs text-gray-500 leading-relaxed">{item.desc}</p>
        </div>
      ))}
    </div>
  );
}

function Grid2({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-2 mb-6">{children}</div>;
}

function StatCard({ label, value, sub, color }: { label: string; value: string; sub: string; color: string }) {
  const colors: Record<string, string> = {
    violet: "border-violet-500/25 bg-violet-500/6 text-violet-400",
    emerald: "border-emerald-500/25 bg-emerald-500/6 text-emerald-400",
    amber: "border-amber-500/25 bg-amber-500/6 text-amber-400",
    sky: "border-sky-500/25 bg-sky-500/6 text-sky-400",
  };
  return (
    <div className={cn(`p-3 border ${colors[color]}`, uiTokens.radius.sm)}>
      <div className="text-[8px] font-bold uppercase tracking-widest opacity-60 mb-1">{label}</div>
      <div className="text-xl font-black">{value}</div>
      <div className="text-[10px] text-gray-500 mt-0.5">{sub}</div>
    </div>
  );
}

function FeatureCard({ icon, title, desc }: { icon: string; title: string; desc: string }) {
  return (
    <UiPanel tone="default" padding="sm" className="hover:border-violet-500/30 transition-colors">
      <div className="text-lg mb-1">{icon}</div>
      <div className="text-xs font-bold text-white mb-0.5">{title}</div>
      <div className="text-[10px] text-gray-500">{desc}</div>
    </UiPanel>
  );
}

function ContractCard({ name, address, functions }: { name: string; address: string; functions: string[] }) {
  return (
    <UiPanel tone="default">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-bold text-white uppercase tracking-wider">{name}</span>
        <span className="text-[10px] font-mono text-violet-400/60">{address}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {functions.map((fn) => (
          <span key={fn} className="px-2 py-0.5 rounded text-[9px] font-mono font-bold bg-violet-500/8 text-violet-300/70 border border-violet-500/15">
            {fn}
          </span>
        ))}
      </div>
    </UiPanel>
  );
}

function MiniGrid() {
  const selected = 0;
  const myBetOnly = [3, 19];
  const roundWin = 12;
  const myWin = 7;
  return (
    <div className="space-y-4 my-6">
      <div className="grid grid-cols-5 gap-1.5 max-w-[14rem] mx-auto">
        {Array.from({ length: 25 }).map((_, i) => {
          const isSelected = i === selected;
          const isMyBetOnly = myBetOnly.includes(i);
          const isRoundWin = i === roundWin;
          const isMyWin = i === myWin;
          const tileNum = i + 1;
          let boxClass = "bg-[#0f0f1e] border border-violet-500/10 text-gray-500";
          if (isMyWin) {
            boxClass = "bg-sky-500/15 border border-sky-400/50 text-sky-300 shadow-[0_0_12px_rgba(14,165,233,0.25)] animate-pulse";
          } else if (isRoundWin) {
            boxClass = "bg-amber-500/15 border border-amber-400/50 text-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.2)] animate-pulse";
          } else if (isMyBetOnly) {
            boxClass = "bg-emerald-500/10 border border-emerald-500/40 text-emerald-400";
          } else if (isSelected) {
            boxClass = "bg-violet-500/15 border border-violet-500/60 text-violet-300 shadow-[0_0_16px_rgba(139,92,246,0.3)] animate-pulse";
          }
          return (
            <div
              key={i}
              className={`aspect-square rounded-lg flex flex-col items-center justify-center text-[8px] font-bold transition-all duration-300 ${boxClass}`}
            >
              {isMyWin || isRoundWin ? (
                <span className="text-[10px] drop-shadow-sm">★</span>
              ) : (
                <span>#{tileNum}</span>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-[9px] text-gray-500">
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded border border-violet-500/40 bg-[#0f0f1e]" /> No bet</span>
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded border border-violet-500/60 bg-violet-500/15 animate-pulse" /> Selected</span>
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded border border-emerald-500/40 bg-emerald-500/10" /> Your bet</span>
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded border border-amber-400/50 bg-amber-500/15" /> ROUND WIN</span>
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded border border-sky-400/50 bg-sky-500/15" /> YOUR WIN</span>
      </div>
    </div>
  );
}

function FormulaBlock() {
  return (
    <UiPanel
      tone="accent"
      className="my-6 p-5 bg-linear-to-r from-violet-500/6 via-indigo-500/8 to-violet-500/6 border-violet-500/20 text-center"
    >
      <div className="text-xs text-gray-500 uppercase tracking-widest font-bold mb-3">Reward Formula</div>
      <div className="text-lg sm:text-xl font-mono font-black text-white">
        <span className="text-violet-400">reward</span>
        <span className="text-gray-400 mx-2">=</span>
        <span className="text-emerald-400">rewardPool</span>
        <span className="text-gray-400 mx-1">×</span>
        <span className="inline-block align-middle">
          <span className="block text-center text-sky-400 border-b border-gray-600 px-2 pb-0.5 text-base">yourBet</span>
          <span className="block text-center text-amber-400 pt-0.5 text-base">tileTotal</span>
        </span>
      </div>
      <div className="text-[10px] text-gray-500 mt-3">rewardPool = base reward (94% of fresh pool + rollover) + surgeJackpot (if triggered) + grandJackpot (if triggered)</div>
    </UiPanel>
  );
}

function RoadmapTimeline() {
  const phases = [
    { phase: "Phase 1", status: "live", title: "Core Game", items: ["5×5 mining grid", "Manual & epoch-bound betting", "Reward claiming & Reinvest", "Analytics module"] },
    { phase: "Phase 2", status: "live", title: "Auto-Miner & Near-Miss", items: ["Automated betting bot", "Privy embedded wallet", "0.95% orthogonal Near-Miss consolation", "Session persistence"] },
    { phase: "Phase 3", status: "live", title: "Surge/Grand & Season XP", items: ["Surge (1.5%, 2h) & Grand (1.5%, 72h) Jackpots", "1-tx lastBetBlock + 1 & commit-reveal fallback", "Weekly Season XP Merkle pool (1%)", "Leaderboards & Achievements"] },
    { phase: "Phase 4", status: "next", title: "Mainnet Hardening", items: ["Final mainnet contract config", "Resolver monitoring", "Mobile QA", "Public API for stats"] },
  ];

  return (
    <div className="space-y-4 mb-4">
      {phases.map((p) => (
        <UiPanel key={p.phase} className={`transition-all ${
          p.status === "live"
            ? "bg-emerald-500/5 border-emerald-500/25"
            : p.status === "next"
              ? "bg-amber-500/5 border-amber-500/25"
              : "bg-white/2 border-white/6"
        }`}>
          <div className="flex items-center gap-2 mb-2">
            <span className={`px-2 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${
              p.status === "live"
                ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/25"
                : p.status === "next"
                  ? "bg-amber-500/15 text-amber-400 border border-amber-500/25"
                  : "bg-white/5 text-gray-500 border border-white/10"
            }`}>
              {p.status === "live" ? "✓ Live" : p.status === "next" ? "→ Next" : "◇ Planned"}
            </span>
            <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">{p.phase}</span>
          </div>
          <h3 className="text-sm font-bold text-white mb-2">{p.title}</h3>
          <div className="flex flex-wrap gap-1.5">
            {p.items.map((item) => (
              <span key={item} className="px-2 py-0.5 rounded text-[10px] font-medium text-gray-400 bg-white/4 border border-white/6">
                {item}
              </span>
            ))}
          </div>
        </UiPanel>
      ))}
    </div>
  );
}

function TechBadge({ name, color }: { name: string; color: string }) {
  const colors: Record<string, string> = {
    white: "text-white border-white/20 bg-white/4",
    sky: "text-sky-400 border-sky-500/20 bg-sky-500/4",
    blue: "text-blue-400 border-blue-500/20 bg-blue-500/4",
    cyan: "text-cyan-400 border-cyan-500/20 bg-cyan-500/4",
    violet: "text-violet-400 border-violet-500/20 bg-violet-500/4",
    emerald: "text-emerald-400 border-emerald-500/20 bg-emerald-500/4",
    purple: "text-purple-400 border-purple-500/20 bg-purple-500/4",
    amber: "text-amber-400 border-amber-500/20 bg-amber-500/4",
    indigo: "text-indigo-400 border-indigo-500/20 bg-indigo-500/4",
  };
  return (
    <div className={cn(`px-3 py-2 border text-xs font-bold text-center ${colors[color] ?? colors.white}`, uiTokens.radius.sm)}>
      {name}
    </div>
  );
}

function Footer() {
  return (
    <div className="mt-12 mb-8 text-center">
      <div className="inline-flex items-center gap-2 mb-3">
        <span className="text-xl font-black">
          <span className="text-white">L</span><span className="text-violet-400">ORE</span>
        </span>
        <span className="text-[8px] text-gray-400 font-bold uppercase tracking-widest">– mine the chain</span>
      </div>
      <p className="text-[10px] text-gray-400">
        Built on Linea · Powered by Privy · Fully On-Chain
      </p>
      <p className="text-[9px] text-gray-500 mt-1">
        This document is for informational purposes. Not financial advice. Play responsibly.
      </p>
      <p className="text-[9px] text-gray-400 mt-2">
        <a href="/privacy" className="text-violet-400/80 hover:text-violet-400 underline">Privacy Policy</a>
        <span className="mx-2 text-gray-600">/</span>
        <a href="/terms" className="text-violet-400/80 hover:text-violet-400 underline">Terms of Play</a>
      </p>
    </div>
  );
}

/* ════════════════ SVG Icons ════════════════ */

function IntroIcon() {
  return <svg className="w-5 h-5 text-violet-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 18v-5.25m0 0a6.01 6.01 0 001.5-.189m-1.5.189a6.01 6.01 0 01-1.5-.189m3.75 7.478a12.06 12.06 0 01-4.5 0m3.75 2.383a14.406 14.406 0 01-3 0M14.25 18v-.192c0-.983.658-1.823 1.508-2.316a7.5 7.5 0 10-7.517 0c.85.493 1.509 1.333 1.509 2.316V18" /></svg>;
}
function GearIcon() {
  return <svg className="w-5 h-5 text-violet-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" /><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>;
}
function TokenIcon() {
  return <svg className="w-5 h-5 text-violet-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375m16.5 0v3.75m-16.5-3.75v3.75m16.5 0v3.75C20.25 16.153 16.556 18 12 18s-8.25-1.847-8.25-4.125v-3.75m16.5 0c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125" /></svg>;
}
function GridIcon() {
  return <svg className="w-5 h-5 text-violet-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" /></svg>;
}
function BotIcon() {
  return <svg className="w-5 h-5 text-violet-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M8.25 3v1.5M4.5 8.25H3m18 0h-1.5M4.5 12H3m18 0h-1.5m-15 3.75H3m18 0h-1.5M8.25 19.5V21M12 3v1.5m0 15V21m3.75-18v1.5m0 15V21m-9-1.5h10.5a2.25 2.25 0 002.25-2.25V6.75a2.25 2.25 0 00-2.25-2.25H6.75A2.25 2.25 0 004.5 6.75v10.5a2.25 2.25 0 002.25 2.25zm.75-12h9v9h-9v-9z" /></svg>;
}
function RefIcon() {
  return <svg className="w-5 h-5 text-violet-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" /></svg>;
}
function WalletIcon() {
  return <svg className="w-5 h-5 text-violet-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M21 12a2.25 2.25 0 00-2.25-2.25H15a3 3 0 110-6h.75A2.25 2.25 0 0118 6v.75m-3-3.75H6.75A2.25 2.25 0 004.5 6v12.75A2.25 2.25 0 006.75 21h10.5A2.25 2.25 0 0019.5 18.75V18m1.5-6v-1.5m0 1.5v1.5m0-1.5h-6" /></svg>;
}
function ContractIcon() {
  return <svg className="w-5 h-5 text-violet-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M14.25 9.75L16.5 12l-2.25 2.25m-4.5 0L7.5 12l2.25-2.25M6 20.25h12A2.25 2.25 0 0020.25 18V6A2.25 2.25 0 0018 3.75H6A2.25 2.25 0 003.75 6v12A2.25 2.25 0 006 20.25z" /></svg>;
}
function CalcIcon() {
  return <svg className="w-5 h-5 text-violet-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 15.75V18m-7.5-6.75h.008v.008H8.25v-.008zm0 2.25h.008v.008H8.25V13.5zm0 2.25h.008v.008H8.25v-.008zm0 2.25h.008v.008H8.25V18zm2.498-6.75h.007v.008h-.007v-.008zm0 2.25h.007v.008h-.007V13.5zm0 2.25h.007v.008h-.007v-.008zm0 2.25h.007v.008h-.007V18zm2.504-6.75h.008v.008h-.008v-.008zm0 2.25h.008v.008h-.008V13.5zm0 2.25h.008v.008h-.008v-.008zm0 2.25h.008v.008h-.008V18zm2.498-6.75h.008v.008h-.008v-.008zm0 2.25h.008v.008h-.008V13.5zM8.25 6h7.5v2.25h-7.5V6zM12 2.25c-1.892 0-3.758.11-5.593.322C5.307 2.7 4.5 3.65 4.5 4.757V19.5a2.25 2.25 0 002.25 2.25h10.5a2.25 2.25 0 002.25-2.25V4.757c0-1.108-.806-2.057-1.907-2.185A48.507 48.507 0 0012 2.25z" /></svg>;
}
function ChartIcon() {
  return <svg className="w-5 h-5 text-violet-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" /></svg>;
}
function InfraIcon() {
  return <svg className="w-5 h-5 text-violet-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M5.25 14.25h13.5m-13.5 0a3 3 0 01-3-3m3 3a3 3 0 100 6h13.5a3 3 0 100-6m-16.5-3a3 3 0 013-3h13.5a3 3 0 013 3m-19.5 0a4.5 4.5 0 01.9-2.7L5.737 5.1a3.375 3.375 0 012.7-1.35h7.126c1.062 0 2.062.5 2.7 1.35l2.587 3.45a4.5 4.5 0 01.9 2.7m0 0a3 3 0 01-3 3m0 3h.008v.008h-.008v-.008zm0-6h.008v.008h-.008v-.008zm-3 6h.008v.008h-.008v-.008zm0-6h.008v.008h-.008v-.008z" /></svg>;
}
function RoadmapIcon() {
  return <svg className="w-5 h-5 text-violet-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M15.59 14.37a6 6 0 01-5.84 7.38v-4.8m5.84-2.58a14.98 14.98 0 006.16-12.12A14.98 14.98 0 009.631 8.41m5.96 5.96a14.926 14.926 0 01-5.841 2.58m-.119-8.54a6 6 0 00-7.381 5.84h4.8m2.581-5.84a14.927 14.927 0 00-2.58 5.84m2.699 2.7c-.103.021-.207.041-.311.06a15.09 15.09 0 01-2.448-2.448 14.9 14.9 0 01.06-.312m-2.24 2.39a4.493 4.493 0 00-1.757 4.306 4.493 4.493 0 004.306-1.758M16.5 9a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0z" /></svg>;
}
function CodeIcon() {
  return <svg className="w-5 h-5 text-violet-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5" /></svg>;
}

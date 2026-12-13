"use client";

import React from "react";
import Image from "next/image";
import Link from "next/link";
import { cn } from "../lib/cn";
import { APP_NETWORK, CONTRACT_ADDRESS, LINEA_TOKEN_ADDRESS } from "../lib/constants";
import { getExplorerAddressUrl } from "../lib/explorerLinks";
import { shortenAddress } from "../lib/utils";
import { UiPanel } from "./ui/UiPanel";
import { uiTokens } from "./ui/tokens";
import { UI_ASSETS } from "../../config/uiAssets";

const TOC_ITEMS = [
  { id: "intro", num: "01", label: "Introduction" },
  { id: "how", num: "02", label: "How It Works" },
  { id: "tokenomics", num: "03", label: "Tokenomics & Fee Split" },
  { id: "grid", num: "04", label: "The Mining Grid" },
  { id: "autominer", num: "05", label: "Auto-Miner Bot" },
  { id: "rebate", num: "06", label: "Near-Miss & Season XP" },
  { id: "privy", num: "07", label: "Privy Embedded Wallet" },
  { id: "contract", num: "08", label: "Smart Contracts" },
  { id: "reward", num: "09", label: "Reward Calculation" },
  { id: "analytics", num: "10", label: "Analytics Module" },
  { id: "infrastructure", num: "11", label: "Linea Infrastructure" },
  { id: "roadmap", num: "12", label: "Roadmap" },
  { id: "tech", num: "13", label: "Tech Stack" },
  { id: "transparent-play", num: "14", label: "Transparent Play" },
] as const;

/* ═══════════════════════════════════════════
   LORE White Paper – G2 Codex single-page
   ═══════════════════════════════════════════ */

export const WhitePaper = React.memo(function WhitePaper() {
  return (
    <div className="flex-1 overflow-y-auto lg:overflow-visible pb-28 lg:pb-24 animate-fade-in">
      <div className="mx-auto w-full max-w-4xl space-y-4 px-2 sm:px-4 md:px-6">
        <Hero />

        {/* ═══ LORE PROLOGUE ═══ */}
        <section className="relative overflow-hidden rounded-2xl border border-[#8c6b4d]/45 bg-linear-to-b from-[#21232b]/96 to-[#16181e]/96 px-4 py-5 shadow-[inset_0_1px_0_rgba(255,234,202,0.12),0_12px_28px_rgba(0,0,0,0.52)] sm:px-6 sm:py-6">
          <div className="relative z-10">
            <h2 className="lore-display mb-3 text-base font-bold text-amber-200">
              Prologue – The Crystal Lattice
            </h2>
            <div className="mb-3 h-40 w-full shrink-0 overflow-hidden rounded-xl border-2 border-[#987858]/55 shadow-[0_8px_20px_rgba(0,0,0,0.5)] sm:float-left sm:mr-4 sm:h-38 sm:w-48">
              <Image
                src={UI_ASSETS.sidebar.kaelCodex}
                alt="KAEL – The First Miner"
                width={220}
                height={165}
                sizes="(max-width: 640px) 100vw, 192px"
                priority
                className="h-full w-full object-cover object-top"
              />
            </div>
            <div className="space-y-3 text-sm leading-relaxed text-[#dfd4c3]">
              <p>
                Deep beneath the <Accent>Linea blockchain</Accent> lies the <B>Crystal Lattice</B> – an infinite network
                of crystalline veins pulsing with raw ORE energy. Formed when the genesis block was forged, the Lattice is
                a living grid that breathes with each new transaction, its veins shifting and realigning in patterns no algorithm
                can predict.
              </p>
              <p>
                Legend speaks of <span className="font-semibold text-amber-200">KAEL</span> – the First Miner – who discovered
                the Lattice while tracing the deepest roots of the chain. When KAEL touched the first crystal node, the ORE
                responded – and merged with the miner. Part digital, part ethereal, KAEL became the guardian of the veins,
                a spectral figure whose crystal pickaxe still resonates through every epoch.
              </p>
            </div>
            <div className="clear-left space-y-3 pt-1 text-sm leading-relaxed text-[#dfd4c3]">
              <p>
                Every epoch, the Lattice shifts. 25 nodes flicker in the darkness – fragments of the grid, each hiding
                a potential vein of concentrated ORE. One of them glows brighter than the rest: the <B>resonant node</B>.
                Miners who stake their claim on that node share the epoch&apos;s harvest. The rest sharpen their instinct
                for the next shift.
              </p>
              <blockquote className="my-4 border-l-2 border-amber-400/45 bg-[#131018]/70 py-2.5 pr-3 pl-4 text-[13px] italic text-[#cbbda9] rounded-r-lg">
                &quot;The chain remembers every miner. The Lattice rewards the bold. I was the first to hear its hum – but I will not be the last. Place your stake. Trust your instinct. The ORE awaits.&quot;
                <cite className="mt-2 block text-xs font-semibold not-italic text-amber-200">– KAEL</cite>
              </blockquote>
            </div>
          </div>
        </section>

        {/* ═══ TABLE OF CONTENTS ═══ */}
        <nav
          aria-label="Table of contents"
          data-testid="whitepaper-toc"
          className="rounded-2xl border border-[#8c6b4d]/40 bg-linear-to-b from-[#201922]/95 to-[#16121b]/95 px-4 py-4 shadow-[inset_0_1px_0_rgba(255,232,198,0.08),0_10px_24px_rgba(4,2,6,0.46)] sm:px-6"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="lore-display text-sm font-bold tracking-[0.03em] text-amber-200">
              Codex Contents
            </h2>
            <span className="lore-nums text-xs text-[#b4a390]">14 Chapters</span>
          </div>
          <ol className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {TOC_ITEMS.map((item) => (
              <li key={item.id}>
                <a
                  href={`#${item.id}`}
                  className={cn(
                    "group flex min-h-11 items-center gap-2.5 rounded-lg border border-[#8c6b4d]/28 bg-[#17131c]/85 px-3 py-2 text-xs font-medium text-[#dfd4c3] transition-colors hover:border-amber-300/45 hover:bg-[#231c27] hover:text-[#f3ece1]",
                    uiTokens.focusRing,
                  )}
                >
                  <span className="lore-nums rounded border border-[#8c6b4d]/40 bg-[#251d24] px-1.5 py-0.5 text-[11px] font-bold text-amber-200/90 group-hover:border-amber-300/50">
                    {item.num}
                  </span>
                  <span className="truncate">{item.label}</span>
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <Section id="intro" badge="01" title="Introduction" icon={IntroIcon} delay={0}>
          <P>
            <B>LORE</B> (Linea + ORE) is a fully on-chain prediction mining game built for <Accent>Linea mainnet</Accent>.
            Players place bets on a 5×5 grid of &quot;mine blocks.&quot; Each round (epoch), one winning tile is pseudo-randomly selected
            by the smart contract from public on-chain inputs. If your bet is on the winning tile, you take a proportional share of the entire round&apos;s reward pool.
          </P>
          <P>
            On top of the base reward, V11.7 features a <B>dual volume-weighted anti-Sybil jackpot system</B>: a <Accent>Surge Jackpot</Accent> (1.50%, target volume 30,000 LINEA — 1/120 at a 250 LINEA round) and a <Accent>Grand Jackpot</Accent> (1.50%, target volume 1,080,000 LINEA — 1/4,320 at a 250 LINEA round), both EV-capped (<Code>max(targetVolume, 60 × pool)</Code>) and requiring <Code>&gt;= 2</Code> unique bettors in the round — eliminating both deterministic pity-sniping and multi-wallet dust-farming exploits.
            Every active round also funds <Accent>Near-Miss</Accent> consolation (0.95% for orthogonal neighbor tiles) and the <Accent>Weekly Season XP</Accent> pool (1.00%), with a <B>1 LINEA minimum bet per tile</B>.
          </P>
          <P>
            Every bet, payout, Near-Miss credit, jackpot trigger, and block-anchored winner selection is verifiable on-chain.{" "}
            {APP_NETWORK === "mainnet"
              ? "All live rounds, Near-Miss credits, jackpots, and Season XP distributions settle on Linea Mainnet."
              : "The current deployment is running on Linea Sepolia while preparing for Linea Mainnet deployment."}
          </P>
          <InfoBox title="How Randomness Is Generated (Block-Anchored, 1-Tx Settlement)">
            V11.7 runs on configurable block-based rounds (<Code>epochBlocks</Code>, timelocked between 5 and 14,400 blocks via <Code>queueEpochBlocks</Code> / <Code>applyEpochBlocks</Code>). Betting closes at <Code>epochEndBlock</Code> and the winning tile is derived from <Code>keccak256(blockHash(epochEndBlock + 1), epoch, totalPool, address(this))</Code> — using native <Code>blockhash()</Code> for the first 255 blocks and EIP-2935 historical blockhashes up to 8,191 blocks.
            That entropy block is strictly after the last possible bet and unknown while betting is open, so no bettor can preview or reroll the outcome with late bets.
            <br /><br />
            Once block <Code>epochEndBlock + 1</Code> is mined (~1 block), the next player&apos;s bet targeting <Code>epoch + 1</Code> (or any caller of <Code>resolveEpoch</Code>) settles the round in a single transaction and receives a <B>0.05% resolver gas rebate</B> directly in Vault. If a funded round sits dormant past the 8,191-block EIP-2935 window, <Code>commitResolve</Code> / <Code>recommitResolve</Code> / <Code>revealResolve</Code> re-anchor a fresh future block so rounds never deadlock, while empty epochs sleep at zero gas until woken by a bet.
          </InfoBox>
          <InfoBox title="Core Idea">
            Place your LINEA tokens on tiles you believe will win (one bitmap batch bet of 1–25 tiles per wallet per round, minimum 1 LINEA per tile), or prepay up to 1,000 rounds in a single transaction with Batch Standing Orders. The more you stake on a winning tile, the bigger your share of the prize pool — and orthogonal neighbors receive Near-Miss consolation.
            And if you&apos;re in a winning multi-player jackpot round, you share the accumulated <Accent>Surge</Accent> or <Accent>Grand</Accent> pool too.
          </InfoBox>
        </Section>

        <Section id="how" badge="02" title="How It Works" icon={GearIcon} delay={0.05}>
          <Timeline items={[
            { step: "1", title: "Epoch Starts", desc: "A new round begins with a fresh 5×5 grid. Empty rounds sleep in AFK mode at zero keeper gas until woken by a bet." },
            { step: "2", title: "Place Bets", desc: "Select 1–25 tiles (minimum 1 LINEA per tile) and stake once per round via epoch-bound bitmap batch bets (Vault-first to save gas) or prepaid Batch Orders (2–1,000 rounds in 1 tx)." },
            { step: "3", title: "Betting Closes", desc: "At the fixed epochEndBlock (epochBlocks blocks after start), betting closes permanently; the entropy block is epochEndBlock + 1, strictly after the last possible bet." },
            { step: "4", title: "Winner Revealed", desc: "Once block.number passes epochEndBlock + 1 (1 block after close), the next player's bet targeting epoch + 1 (or resolveEpoch) settles the round in 1 tx: winning tile 1–25 from blockhash(epochEndBlock + 1), epoch, totalPool, and contract address." },
            { step: "5", title: "Fees Split", desc: "Fresh stake is split: 94.00% to winners, 1.50% Surge Jackpot, 1.50% Grand Jackpot, 0.95% Near-Miss orthogonal neighbors, 1.00% Season XP Merkle pool, 1.00% treasury, and 0.05% resolver gas rebate (credited to Vault)." },
            { step: "6", title: "Jackpot Check", desc: "If the round has at least 2 unique players and a winner on the winning tile, the contract evaluates volume-weighted EV-capped odds for Surge (target 30,000 LINEA) and Grand (target 1,080,000 LINEA) and awards the full pool on hit." },
            { step: "7", title: "Vault Auto-Settle, Claim or Reinvest", desc: "Placing your next manual bet auto-settles prior winnings into your internal Vault at zero extra claim tx. You can also withdraw everything in 1 tx via claimAndWithdraw() or compound directly via reinvestPacked() / reinvestBetsBitmapForEpoch() (with any surplus credited to Vault to save gas)." },
          ]} />
        </Section>

        <Section id="tokenomics" badge="03" title="Tokenomics & Fee Split" icon={TokenIcon} delay={0.1}>
          <P>
            LORE uses the <Accent>LINEA token</Accent> for all in-game operations.
            Fresh stake in each non-empty round is split as follows. When nobody bets on the winning tile, V11.7 redirects the 94% base reward directly into the jackpots (70% Surge / 30% Grand) without deducting percentages a second time:
          </P>
          <Grid2>
            <StatCard label="Winners" value="94.00%" sub="of fresh stake (missed tiles overflow 70/30 to Surge/Grand)" color="emerald" />
            <StatCard label="Surge + Grand Jackpots" value="3.00%" sub="1.50% Surge + 1.50% Grand (volume-weighted, EV-capped)" color="amber" />
            <StatCard label="Near-Miss + Season XP" value="1.95%" sub="0.95% orthogonal Near-Miss + 1.00% Weekly XP" color="sky" />
            <StatCard label="Treasury + Resolver" value="1.05%" sub="1.00% timelocked treasury + 0.05% resolver rebate (0% burn)" color="violet" />
          </Grid2>
          <InfoBox title="Dual Volume-Weighted Anti-Sybil Jackpot System (V11.7)">
            Every round, 1.50% feeds the <Accent>Surge Jackpot</Accent> pool and 1.50% feeds the <Accent>Grand Jackpot</Accent> pool.
            These pools accumulate across all rounds until a jackpot triggers on an eligible multi-player winning round (<Code>uniqueBettors &gt;= 2</Code> and <Code>winningTilePool &gt; 0</Code>).
            <br /><br />
            <B>Surge Jackpot</B> - evaluates volume-weighted odds <Code>freshPool / max(30,000 LINEA, 60 × surgePool)</Code> (<Code>1 / 120</Code> at a 250 LINEA round in normal equilibrium, hard EV ceiling <Code>1.667%</Code>), awarding the <B>entire accumulated Surge pool</B> on top of the 94% base reward.
            <br /><br />
            <B>Grand Jackpot</B> - evaluates volume-weighted odds <Code>freshPool / max(1,080,000 LINEA, 60 × grandPool)</Code> (<Code>1 / 4,320</Code> at a 250 LINEA round in normal equilibrium, hard EV ceiling <Code>1.667%</Code>) for the larger Grand pool.
            <br /><br />
            Because odds scale proportionally with round volume and are EV-capped with no deterministic pity cliff, neither whales nor multi-wallet bots can farm or snipe jackpots. Idle AFK hours and solo-player rounds never roll or release jackpots, and if nobody bet on the winning tile, the 94% base reward overflows <B>70% to Surge and 30% to Grand</B> so there is no snipeable rollover pool.
          </InfoBox>
          <InfoBox title="Near-Miss, Season XP & Protocol Fee">
            0.95% of fresh stake funds the round&apos;s <B>Near-Miss pool</B>, divided proportionally among players on tiles orthogonally adjacent (up/down/left/right) to the winning tile (if none hit adjacent tiles, it goes into the Season XP Merkle pool).
            1.00% feeds the <B>Weekly Season XP Merkle pool</B> (<Code>xpMerklePool</Code>), 1.00% accrues to the timelocked treasury recipient, and 0.05% rewards the resolver into <Code>vaultBalance</Code> (the bettor whose next-epoch bet settles the round in 1 tx, or the <Code>resolveEpoch</Code> caller; split 0.02%/0.03% only in the &gt;8,191-block EIP-2935 <Code>commitResolve</Code> / <Code>revealResolve</Code> fallback). There is 0% token burn.
          </InfoBox>
          <P>
            No one can print new tokens, freeze transfers, or blacklist your wallet - the token is simple and predictable.
            Manual wallet bets pull only the exact round stake after applying any internal <B>Vault</B> balance first; optional <B>Vault deposits</B> and <B>Batch Standing Orders</B> (2–1,000 prepaid rounds) can be withdrawn or cancelled anytime for a 100% refund of unplayed rounds.
          </P>
        </Section>

        <Section id="grid" badge="04" title="The Mining Grid" icon={GridIcon} delay={0.15}>
          <P>
            The grid is a 5×5 matrix of 25 &quot;mine tiles,&quot; numbered <Code>#1</Code> through <Code>#25</Code>.
            Each tile displays:
          </P>
          <ul className="mb-6 ml-1 space-y-2">
            <Li>The total LINEA staked by all players on that tile</Li>
            <Li>The number of unique players who bet on it</Li>
            <Li>An active stake highlight and badge if YOU have placed a bet on it</Li>
            <Li>A crystal selection frame if the tile is currently selected (pending bet)</Li>
          </ul>
          <p className="mb-2 text-xs text-[#b4a390]">The diagram below shows all five states; selected, round winner, and your win tiles use a subtle pulse.</p>
          <MiniGrid />
        </Section>

        <Section id="autominer" badge="05" title="Auto-Miner Bot" icon={BotIcon} delay={0.2}>
          <P>
            The built-in <B>Auto-Miner</B> lets you fully automate your betting strategy.
            Configure it once and let it run for hundreds of rounds:
          </P>
          <Grid2>
            <FeatureCard tag="01" title="Bet Size" desc="Set LINEA tokens per tile per round" />
            <FeatureCard tag="02" title="Targets" desc="Number of random tiles per round (1–25)" />
            <FeatureCard tag="03" title="Cycles" desc="Total rounds to auto-bet (1-5000)" />
            <FeatureCard tag="04" title="Persistence" desc="Saves the run locally and restores it after reload when the wallet session is still valid" />
          </Grid2>
          <InfoBox title="How the Bot Works">
            On each cycle, the bot randomly selects N tiles, places batch bets through the embedded Privy wallet,
            waits for the next eligible epoch, and repeats. The run state is saved locally so the app can restore it after a reload when the wallet session is still valid.
          </InfoBox>
          <P>
            The bot checks your LINEA balance before every round and stops gracefully if funds run low.
            A balance warning appears in the panel when <Code>Total Required &gt; Balance</Code>.
          </P>
        </Section>

        <Section id="rebate" badge="06" title="Near-Miss & Season XP" icon={RefIcon} delay={0.25}>
          <P>
            LORE provides <Accent>Near-Miss</Accent> consolation rewards on adjacent tiles plus a weekly <Accent>Season XP Merkle Pool</Accent>.
          </P>
          <Grid2>
            <FeatureCard tag="01" title="Orthogonal Near-Miss" desc="Up/down/left/right neighbors of the winning tile on the 5×5 grid share 0.95% of fresh stake." />
            <FeatureCard tag="02" title="Proportional Split" desc="Near-Miss payouts split proportionally across your stake on adjacent neighbor tiles." />
            <FeatureCard tag="03" title="1.00% Weekly Season XP" desc="Active play builds Season XP; weekly Merkle roots unlock extra pool claims via claimSeasonReward()." />
            <FeatureCard tag="04" title="Unified ClaimAll" desc="Claim both winning-tile rewards and Near-Miss payouts together in one transaction." />
          </Grid2>
          <InfoBox title="How Near-Miss & Season XP Work">
            In every non-empty round, 0.95% goes into the epoch&apos;s Near-Miss pool for orthogonally adjacent tiles (routing into <Code>xpMerklePool</Code> if nobody bet on an adjacent tile), while 1.00% accrues directly into <Code>xpMerklePool</Code>. Winning rewards and Near-Miss shares are claimed together via <Code>claimAll()</Code> or compounded with <Code>reinvestBetsBitmapForEpoch()</Code>.
          </InfoBox>
        </Section>

        <Section id="privy" badge="07" title="Privy Embedded Wallet" icon={WalletIcon} delay={0.3}>
          <P>
            LORE uses <Accent>Privy</Accent> for authentication and an embedded wallet for popup-free transactions.
            To place bets you need both <Accent>LINEA tokens</Accent> (for stakes) and <Accent>ETH</Accent> on the Privy wallet (for gas) – deposit both to get started.
          </P>
          <P>This means:</P>
          <ul className="mb-6 ml-1 space-y-2">
            <Li>Login with email or an existing external wallet</Li>
            <Li>Email sign-in normally creates the embedded wallet; if it is not ready, create it in Wallet Settings. The same enabled method can restore normal access while available; export and protect the private key before funding for independent recovery</Li>
            <Li>No external wallet popups during auto-mining – the embedded wallet signs in the background</Li>
            <Li>Gas is paid from the embedded wallet&apos;s ETH balance – top up ETH to pay for transaction fees</Li>
            <Li>You can export your private key at any time</Li>
            <Li>Switch between embedded and external wallets</Li>
            <Li>Withdraw LINEA or ETH to your connected wallet or any Linea 0x address from Wallet Settings</Li>
          </ul>
          <InfoBox title="Security Model">
            The embedded wallet&apos;s private key is encrypted and managed by Privy&apos;s infrastructure.
            Only you can sign transactions. The game contract never has custody of your tokens beyond
            the approved allowance. You can revoke approval at any time.
          </InfoBox>
        </Section>

        <Section id="contract" badge="08" title="Smart Contracts" icon={ContractIcon} delay={0.35}>
          <P>
            {APP_NETWORK === "mainnet"
              ? <>LORE is configured for <Accent>Linea Mainnet</Accent>. Verify both live contract addresses directly on Lineascan:</>
              : <>LORE uses the deployment configured for the selected network. During testing this is Linea Sepolia; for launch the same UI points at the final <Accent>Linea mainnet</Accent> contracts:</>}
          </P>
          <div className="mb-6 space-y-3">
            <ContractCard
              name="Game Contract (configured deployment)"
              address={shortenAddress(CONTRACT_ADDRESS)}
              explorerUrl={getExplorerAddressUrl(CONTRACT_ADDRESS)}
              functions={["placeBatchBetsBitmapForEpoch()", "betPacked()", "betPackedWithPermit()", "reinvestPacked()", "reinvestBetsBitmapForEpoch()", "deposit()", "depositWithPermit()", "withdraw()", "claimAndWithdraw()", "placeStandingOrder()", "standingOrderPacked()", "standingOrderPackedWithPermit()", "rolloverStandingOrderPacked()", "cancelStandingOrder()", "settleStandingOrder()", "resolveEpoch()", "commitResolve()", "revealResolve()", "recommitResolve()", "claimAll()", "claimSeasonReward()", "getLiveSnapshot()", "getTotalClaimable()", "claimTreasury()"]}
            />
            <ContractCard
              name="LINEA Token"
              address={shortenAddress(LINEA_TOKEN_ADDRESS)}
              explorerUrl={getExplorerAddressUrl(LINEA_TOKEN_ADDRESS)}
              functions={["approve()", "permit()", "transfer()", "balanceOf()", "allowance()"]}
            />
          </div>
          <P>
            Key contract features:
          </P>
          <ul className="mb-6 ml-1 space-y-2">
            <Li>Block-anchored randomness: betting closes at <Code>epochEndBlock</Code> and <Code>keccak256(blockHash(epochEndBlock + 1), epoch, totalPool, address(this)) % 25 + 1</Code> picks the winner, settled in 1 tx by the next bet (native 255-block <Code>blockhash()</Code>, EIP-2935 8,191-block history, and commit-reveal fallback beyond that)</Li>
            <Li>
              No arbitrary owner withdrawal of player rewards, Near-Miss pools, rollover, or jackpot balances. Treasury and epoch-duration changes use timelocks, and expired unclaimed Season XP budgets recycle strictly back into <Code>xpMerklePool</Code>.
            </Li>
            <Li><Code>getLiveSnapshot()</Code> &amp; <Code>getTileData()</Code> return live epoch state and all 25 tile stake totals atomically on-chain (paired with indexed live player counts per tile)</Li>
            <Li>One bitmap bet per wallet per epoch (<Code>betPacked</Code> / <Code>placeBatchBetsBitmapForEpoch</Code>, minimum 1 LINEA per tile), internal Vault auto-settlement, and prepaid Batch Standing Orders (up to 1,000 rounds in 1 tx) with Solo/AFK Guard</Li>
            <Li>Volume-weighted EV-capped Surge (<Code>30,000 LINEA</Code> target) and Grand (<Code>1,080,000 LINEA</Code> target) jackpot rolls gated on <Code>&gt;= 2</Code> unique players per round (no pity sniping or multi-wallet farming)</Li>
            <Li>No-winner overflow: if nobody hit the winning tile, the 94% base reward flows <Code>70%</Code> into Surge and <Code>30%</Code> into Grand without double fees (eliminating 1-wallet rollover sniping)</Li>
            <Li>Transient-storage reentrancy protection (EIP-1153) on all state-changing functions; SafeERC20 for all token transfers</Li>
            <Li>Weekly Season XP rewards verified on-chain via domain-separated OpenZeppelin Merkle proofs (<Code>claimSeasonReward</Code>, with optional direct-to-Vault credit)</Li>
          </ul>
          <InfoBox title="Transparent Block-Anchored Entropy">
            V11.7 resolves winning tiles and jackpot checks deterministically from <Code>blockHash(epochEndBlock + 1)</Code>, a block strictly after betting closes — settled in 1 tx inside the next player&apos;s bet on <Code>epoch + 1</Code> (with EIP-2935 8,191-block history and <Code>commitResolve</Code> / <Code>recommitResolve</Code> / <Code>revealResolve</Code> recovery beyond that).
            This prevents bettor outcome-rerolling, though it relies on chain blockhashes/sequencer ordering rather than an external VRF oracle; future VRF hardening remains a separate protocol decision.
          </InfoBox>
        </Section>

        <Section id="reward" badge="09" title="Reward Calculation" icon={CalcIcon} delay={0.4}>
          <P>
            When you bet on the winning tile, your reward is calculated as:
          </P>
          <FormulaBlock />
          <P>
            The <Accent>rewardPool</Accent> = 94% of fresh stake (when nobody hits the winning tile, V11 overflows the 94% base reward 70% into Surge and 30% into Grand without charging fees twice; there is no legacy rollover carry-over).
            If a jackpot triggers on your round, the entire accumulated Surge or Grand jackpot pool is <B>added on top</B>.
          </P>
          <P>
            Example: the pool is <Accent>100 LINEA</Accent>, you bet <Accent>10 LINEA</Accent> on the winning tile,
            and the total staked on that tile is <Accent>40 LINEA</Accent>. Base reward: <Code>94 × 10 / 40 = 23.5 LINEA</Code>.
            If the Surge jackpot of <Accent>50 LINEA</Accent> triggers on this round, you also get <Code>50 × 10 / 40 = 12.5 LINEA</Code> extra – total <B>36 LINEA</B>.
          </P>
          <InfoBox title="Strategy Tips">
            With 25 tiles and uniform betting, each tile has a ~4% chance of winning.
            Strategic players can analyze tile distribution (via Analytics) and concentrate
            bets on underpopulated tiles for better odds and higher payouts.
            The jackpot adds an extra layer: every eligible multi-player winning round (&gt;= 2 unique players) rolls volume-weighted, EV-capped odds (<Code>freshPool / max(targetVolume, 60 × pool)</Code>, capped at &lt;= 1/60) to trigger Surge or Grand — 1/120 and 1/4,320 at a 250 LINEA round under default 30,000 / 1,080,000 LINEA targets.
            More eligible winning rounds create more chances to be present when a jackpot triggers, but no result is guaranteed.
          </InfoBox>
        </Section>

        <Section id="analytics" badge="10" title="Analytics Module" icon={ChartIcon} delay={0.45}>
          <P>
            The <B>Analytics</B> tab includes Deposits (Won / Near-Miss / Lost / Pending), Achievements, Jackpot History, Unified Activity Ledger, and Chain History (up to 120 recent rounds):
          </P>
          <ul className="mb-6 ml-1 space-y-2">
            <Li>Round ID, status (Done / Pending), winning tile number, and Near-Miss payout badges</Li>
            <Li>Total pool size, jackpot feed, and verified on-chain payout history</Li>
            <Li>Personal achievements synced to chat badges and unified bet/claim/transfer activity ledger</Li>
            <Li>Recent rounds and protocol stats loaded automatically</Li>
          </ul>
          <P>
            Use this data to identify patterns, track your win rate, and optimize your strategy.
          </P>
        </Section>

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
          <ul className="mb-6 ml-1 space-y-2">
            <Li>Bets often land in the next block, while wallet, RPC, and network conditions can still add delay</Li>
            <Li>Batch bet entrypoints reduce repeated clicks and keep multi-tile play in one transaction when supported by the deployed contract</Li>
            <Li>Linea fees are usually far lower than L1-style play, but the wallet quote is the final source for the exact transaction cost</Li>
            <Li>LORE keeps the player-facing rules narrow: no arbitrary owner withdrawal of active rewards, explicit claim paths, and on-chain accounting</Li>
          </ul>
          <InfoBox title="Fusaka Alignment">
            LORE is written for the current Linea EVM environment and avoids depending on speculative future fee reductions.
            Network upgrades can improve capacity over time, but gameplay and launch readiness are validated against the deployed chain configuration.
          </InfoBox>
        </Section>

        <Section id="roadmap" badge="12" title="Roadmap" icon={RoadmapIcon} delay={0.55}>
          <RoadmapTimeline />
        </Section>

        <Section id="tech" badge="13" title="Tech Stack" icon={CodeIcon} delay={0.6}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <TechBadge name="Next.js 16" color="white" />
            <TechBadge name="React 19" color="sky" />
            <TechBadge name="TypeScript" color="blue" />
            <TechBadge name="Tailwind CSS" color="cyan" />
            <TechBadge name="Wagmi v3" color="violet" />
            <TechBadge name="Viem" color="emerald" />
            <TechBadge name="Privy SDK" color="purple" />
            <TechBadge name="Solidity" color="amber" />
            <TechBadge name="Linea" color="bronze" />
          </div>
        </Section>

        <Section id="transparent-play" badge="14" title="Transparent Play" icon={ContractIcon} delay={0.65}>
          <P>
            LORE is designed around narrow, visible on-chain rules. Bets, round results, reward pools, jackpots,
            and claims can be independently verified. The contract does not include an arbitrary owner withdrawal
            for active player rewards or jackpot balances, and sensitive configuration changes use explicit limits
            or timelocks.
          </P>
          <InfoBox title="Know the remaining risks">
            On-chain rules reduce trust assumptions, but no blockchain game is risk-free. Smart-contract defects,
            wallet or RPC failures, network congestion, token-price changes, and transaction fees can affect play.
            Winning outcomes are probabilistic and are not guaranteed; the current randomness uses public on-chain
            inputs rather than an external VRF oracle.
          </InfoBox>
          <InfoBox title="Play on your terms">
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

function FloatingParticles() {
  return <div aria-hidden="true" className="pointer-events-none" />;
}

function Hero() {
  return (
    <header className="relative overflow-hidden rounded-2xl border border-[#8c6b4d]/40 bg-linear-to-b from-[#211b23]/95 to-[#16131b]/95 px-4 py-6 text-center shadow-[inset_0_1px_0_rgba(255,232,198,0.1),0_12px_28px_rgba(4,2,6,0.5)] sm:px-6 sm:py-7">
      <FloatingParticles />
      <div className="relative z-10">
        <h1 className="mb-2.5 text-3xl font-bold tracking-[-0.02em] sm:text-5xl">
          <span className="lore-display text-[#f3ece1]">L</span>
          <span className="lore-display text-amber-300">ORE</span>
          <span className="lore-display ml-3 text-2xl font-semibold text-[#cbbda9] sm:text-3xl">White Paper</span>
        </h1>

        <p className="mx-auto max-w-[60ch] text-sm leading-relaxed text-[#dfd4c3]">
          A fully on-chain prediction mining game on Linea.
          Mine tiles, compete for pools, and track rewards - all transparent, all verifiable.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-4 sm:gap-6">
          <Stat label="Network" value="Linea" />
          <div className="h-8 w-px bg-[#8c6b4d]/35" />
          <Stat label="Grid" value="5 × 5" />
          <div className="h-8 w-px bg-[#8c6b4d]/35" />
          <Stat label="Winners" value="94%" sub="+ Near-Miss & jackpots" />
        </div>
      </div>
    </header>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="text-center">
      <div className="text-xs font-medium text-[#cbbda9]">{label}</div>
      <div className="lore-nums text-base font-extrabold text-[#f3ece1]">{value}</div>
      {sub ? <div className="mx-auto mt-0.5 max-w-[150px] text-xs text-[#b4a390]">{sub}</div> : null}
    </div>
  );
}

function Section({ id, badge, title, icon: Icon, delay, children }: {
  id: string; badge: string; title: string; icon: React.FC; delay?: number; children: React.ReactNode;
}) {
  void delay;

  return (
    <section
      id={id}
      className="scroll-mt-4 rounded-2xl border border-[#8c6b4d]/40 bg-linear-to-b from-[#211b23]/95 to-[#16131b]/95 px-4 py-5 shadow-[inset_0_1px_0_rgba(255,232,198,0.09),0_10px_24px_rgba(4,2,6,0.48)] sm:px-6 sm:py-6"
    >
      <div className="mb-4 flex items-center gap-3 border-b border-[#8c6b4d]/25 pb-3.5">
        <div
          className={cn(
            "flex h-10 w-10 shrink-0 items-center justify-center border border-[#8c6b4d]/45 bg-[#261d24] shadow-[inset_0_1px_0_rgba(255,232,198,0.08)]",
            uiTokens.radius.sm,
          )}
        >
          <Icon />
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <span className="lore-nums inline-flex items-center rounded-md border border-amber-300/40 bg-[#2a201d] px-2 py-0.5 text-xs font-bold text-amber-200">
            {badge}
          </span>
          <h2 className="lore-display text-xl font-bold tracking-[-0.01em] text-[#f3ece1]">{title}</h2>
        </div>
      </div>
      {children}
    </section>
  );
}

function P({ children }: { children: React.ReactNode }) {
  return <p className="mb-4 max-w-[65ch] text-sm leading-relaxed text-[#dfd4c3] last:mb-0">{children}</p>;
}
function B({ children }: { children: React.ReactNode }) {
  return <span className="font-semibold text-[#f3ece1]">{children}</span>;
}
function Accent({ children }: { children: React.ReactNode }) {
  return <span className="font-semibold text-amber-200">{children}</span>;
}
function Code({ children }: { children: React.ReactNode }) {
  return <code className="rounded border border-[#8c6b4d]/42 bg-[#261e24] px-1.5 py-0.5 text-xs text-amber-100">{children}</code>;
}

function Li({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex max-w-[65ch] items-start gap-3 text-sm text-[#dfd4c3]">
      <span
        aria-hidden="true"
        className="mt-2 h-2 w-2 shrink-0 rotate-45 rounded-[1px] border border-amber-300/75 bg-amber-400/30 shadow-[0_0_6px_rgba(251,191,36,0.22)]"
      />
      <span className="min-w-0 flex-1 leading-relaxed">{children}</span>
    </li>
  );
}

function InfoBox({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <UiPanel
      tone="accent"
      className="relative my-5 overflow-hidden"
    >
      <div className="relative mb-2 flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-amber-300/45 bg-[#2d211d] text-amber-200"
        >
          <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M8 1.75L13.5 8 8 14.25 2.5 8 8 1.75z" />
            <circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none" />
          </svg>
        </span>
        <span className="lore-display text-sm font-bold text-amber-200">{title}</span>
      </div>
      <p className="relative max-w-[65ch] text-sm leading-relaxed text-[#dfd4c3]">{children}</p>
    </UiPanel>
  );
}

function Timeline({ items }: { items: { step: string; title: string; desc: string }[] }) {
  return (
    <div className="relative mb-2 ml-4 space-y-5 border-l border-[#8c6b4d]/45 pl-6">
      {items.map((item, i) => (
        <div key={i} className="relative">
          <div className="absolute top-0.5 -left-[1.85rem] flex h-3.5 w-3.5 items-center justify-center rounded-full border-2 border-amber-300/70 bg-[#18141d]">
            <div className="h-1.5 w-1.5 rounded-full bg-amber-300" />
          </div>
          <div className="lore-nums mb-0.5 text-xs font-semibold text-amber-200">Step {item.step}</div>
          <h3 className="mb-1 text-sm font-bold text-[#f3ece1]">{item.title}</h3>
          <p className="max-w-[62ch] text-[13px] leading-relaxed text-[#cbbda9]">{item.desc}</p>
        </div>
      ))}
    </div>
  );
}

function Grid2({ children }: { children: React.ReactNode }) {
  return <div className="mb-6 grid grid-cols-1 gap-2.5 sm:grid-cols-2">{children}</div>;
}

function StatCard({ label, value, sub, color }: { label: string; value: string; sub: string; color: string }) {
  const colors: Record<string, string> = {
    violet: "border-[#9c7853]/45 bg-[#221a23]/92 text-[#f3ece1]",
    emerald: "border-emerald-400/38 bg-[#14231e]/92 text-emerald-200",
    amber: "border-amber-400/42 bg-[#251c15]/92 text-amber-200",
    sky: "border-cyan-400/36 bg-[#142128]/92 text-cyan-200",
  };
  return (
    <div className={cn(`border p-3.5 ${colors[color] ?? colors.violet}`, uiTokens.radius.md)}>
      <div className="mb-1 text-xs font-semibold text-[#cbbda9]">{label}</div>
      <div className="lore-nums text-xl font-extrabold">{value}</div>
      <div className="mt-1 text-xs leading-relaxed text-[#b4a390]">{sub}</div>
    </div>
  );
}

function FeatureCard({ tag, title, desc }: { tag: string; title: string; desc: string }) {
  return (
    <UiPanel
      tone="default"
      padding="sm"
      className="border-[#8c6b4d]/38 bg-[#1b1620]/95 transition-colors hover:border-amber-300/45"
    >
      <div className="mb-1.5 flex items-center gap-2">
        <span className="lore-nums inline-flex items-center rounded border border-[#8c6b4d]/45 bg-[#271e24] px-2 py-0.5 text-[11px] font-bold text-amber-200">
          {tag}
        </span>
        <div className="text-sm font-bold text-[#f3ece1]">{title}</div>
      </div>
      <div className="text-[13px] leading-relaxed text-[#cbbda9]">{desc}</div>
    </UiPanel>
  );
}

function ContractCard({
  name,
  address,
  explorerUrl,
  functions,
}: {
  name: string;
  address: string;
  explorerUrl?: string | null;
  functions: string[];
}) {
  return (
    <UiPanel tone="default" className="border-[#8c6b4d]/38 bg-[#19141e]/95">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-bold text-[#f3ece1]">{name}</span>
        {explorerUrl ? (
          <a
            href={explorerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              "lore-nums inline-flex min-h-9 items-center gap-1 rounded px-1.5 text-xs font-semibold text-amber-200 underline underline-offset-2 transition-colors hover:text-amber-100",
              uiTokens.focusRing,
            )}
            title="View on Lineascan"
          >
            <span>{address}</span>
            <svg aria-hidden="true" className="h-3.5 w-3.5 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.75}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 11L11 5M6.5 5H11v4.5" />
            </svg>
          </a>
        ) : (
          <span className="lore-nums text-xs text-amber-200/85">{address}</span>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {functions.map((fn) => (
          <span key={fn} className="rounded-md border border-[#8c6b4d]/36 bg-[#16121b] px-2 py-0.5 text-xs font-medium text-[#dfd4c3]">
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
    <div className="my-5 space-y-4">
      <div className="mx-auto grid max-w-[14rem] grid-cols-5 gap-1.5">
        {Array.from({ length: 25 }).map((_, i) => {
          const isSelected = i === selected;
          const isMyBetOnly = myBetOnly.includes(i);
          const isRoundWin = i === roundWin;
          const isMyWin = i === myWin;
          const tileNum = i + 1;
          let boxClass = "border border-[#5c5349]/45 bg-[#1b1d22] text-[#b4a390]";
          if (isMyWin) {
            boxClass = "border border-amber-300/90 bg-linear-to-br from-amber-500/30 via-cyan-500/24 to-amber-400/28 text-amber-50 ring-1 ring-cyan-300/55";
          } else if (isRoundWin) {
            boxClass = "border border-amber-400/80 bg-amber-500/22 text-amber-100";
          } else if (isMyBetOnly) {
            boxClass = "border border-cyan-400/65 bg-cyan-950/75 text-cyan-200";
          } else if (isSelected) {
            boxClass = "border border-sky-400/75 bg-sky-500/20 text-sky-100";
          }
          return (
            <div
              key={i}
              className={`lore-nums flex aspect-square flex-col items-center justify-center rounded-lg text-xs font-bold ${boxClass}`}
            >
              {isMyWin || isRoundWin ? (
                <>
                  <svg aria-hidden="true" className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M8 1.5l1.85 3.95 4.35.55-3.2 3 0.82 4.3L8 11.2l-3.82 2.1.82-4.3-3.2-3 4.35-.55L8 1.5z" />
                  </svg>
                  <span className="sr-only">#{tileNum}</span>
                </>
              ) : (
                <span>#{tileNum}</span>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap justify-center gap-x-4 gap-y-1.5 text-xs text-[#cbbda9]">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded border border-[#5c5349]/50 bg-[#1b1d22]" /> No bet</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded border border-sky-400/75 bg-sky-500/20" /> Selected</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded border border-cyan-400/65 bg-cyan-950/75" /> Your bet</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded border border-amber-400/80 bg-amber-500/22" /> Round win</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded border border-amber-300/90 bg-linear-to-br from-amber-500/35 to-cyan-500/30" /> Your win</span>
      </div>
    </div>
  );
}

function FormulaBlock() {
  return (
    <UiPanel
      tone="accent"
      className="my-5 p-5 text-center"
    >
      <div className="mb-3 text-xs font-semibold text-[#cbbda9]">Reward formula</div>
      <div className="lore-nums text-lg font-extrabold text-[#f3ece1] sm:text-xl">
        <span className="text-amber-300">reward</span>
        <span className="mx-2 text-[#b4a390]">=</span>
        <span className="text-emerald-300">rewardPool</span>
        <span className="mx-1.5 text-[#b4a390]">×</span>
        <span className="inline-block align-middle">
          <span className="block border-b border-[#8c6b4d]/55 px-2 pb-0.5 text-center text-base text-[#f3ece1]">yourBet</span>
          <span className="block pt-0.5 text-center text-base text-amber-200">tileTotal</span>
        </span>
      </div>
      <div className="mt-3 text-xs leading-relaxed text-[#cbbda9]">rewardPool = base reward (94% of fresh pool + rollover) + surgeJackpot (if triggered) + grandJackpot (if triggered)</div>
    </UiPanel>
  );
}

function RoadmapTimeline() {
  const phases = [
    { phase: "Phase 1", status: "live", title: "Core Game", items: ["5×5 mining grid", "Manual & epoch-bound betting", "Reward claiming & Reinvest", "Analytics module"] },
    { phase: "Phase 2", status: "live", title: "Auto-Miner & Near-Miss", items: ["Automated betting bot", "Privy embedded wallet", "0.95% orthogonal Near-Miss consolation", "Session persistence"] },
    { phase: "Phase 3", status: "live", title: "Surge/Grand & Season XP", items: ["Volume-weighted EV-capped Surge & Grand Jackpots (V11.7)", "Block-anchored 1-tx settlement (EIP-2935 8,191-block history) + commit-reveal recovery", "Weekly Season XP Merkle pool (1%)", "Leaderboards & Achievements"] },
    { phase: "Phase 4", status: "next", title: "Mainnet Hardening", items: ["V11.7 Linea Sepolia verified, Mainnet deployment ready", "Resolver monitoring", "Mobile QA", "Public API for stats"] },
  ];

  return (
    <div className="space-y-3">
      {phases.map((p) => (
        <UiPanel
          key={p.phase}
          className={cn(
            "transition-colors",
            p.status === "live"
              ? "border-emerald-400/38 bg-[#14231e]/92"
              : p.status === "next"
                ? "border-amber-400/42 bg-[#251c15]/92"
                : "border-[#8c6b4d]/35 bg-[#18141d]/92",
          )}
        >
          <div className="mb-2 flex items-center gap-2.5">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-bold",
                p.status === "live"
                  ? "border-emerald-400/40 bg-emerald-500/16 text-emerald-200"
                  : p.status === "next"
                    ? "border-amber-400/45 bg-amber-500/18 text-amber-200"
                    : "border-[#8c6b4d]/40 bg-[#221b24] text-[#cbbda9]",
              )}
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
              {p.status === "live" ? "Live" : p.status === "next" ? "Next" : "Planned"}
            </span>
            <span className="text-xs font-semibold text-[#cbbda9]">{p.phase}</span>
          </div>
          <h3 className="lore-display mb-2 text-sm font-bold text-[#f3ece1]">{p.title}</h3>
          <div className="flex flex-wrap gap-1.5">
            {p.items.map((item) => (
              <span key={item} className="rounded-md border border-[#8c6b4d]/34 bg-[#16121b] px-2.5 py-1 text-xs font-medium text-[#dfd4c3]">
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
    white: "border-[#8c6b4d]/42 bg-[#201923] text-[#f3ece1]",
    sky: "border-sky-400/36 bg-[#15212b] text-sky-200",
    blue: "border-sky-400/40 bg-[#16202c] text-sky-100",
    cyan: "border-cyan-400/38 bg-[#142328] text-cyan-200",
    violet: "border-[#9c7853]/45 bg-[#231b25] text-[#f3ece1]",
    emerald: "border-emerald-400/38 bg-[#14231e] text-emerald-200",
    purple: "border-amber-300/38 bg-[#241c24] text-amber-100",
    amber: "border-amber-400/42 bg-[#261d15] text-amber-200",
    bronze: "border-[#a88259]/50 bg-[#261d1a] text-amber-200",
  };
  return (
    <div className={cn(`border px-3 py-2.5 text-center text-xs font-bold ${colors[color] ?? colors.white}`, uiTokens.radius.sm)}>
      {name}
    </div>
  );
}

function Footer() {
  return (
    <footer className="rounded-2xl border border-[#8c6b4d]/40 bg-linear-to-b from-[#211b23]/95 to-[#16131b]/95 px-4 py-5 text-center shadow-[inset_0_1px_0_rgba(255,232,198,0.08),0_10px_24px_rgba(4,2,6,0.46)] sm:px-6">
      <div className="mb-2 inline-flex items-center gap-2">
        <span className="lore-display text-xl font-bold">
          <span className="text-[#f3ece1]">L</span><span className="text-amber-300">ORE</span>
        </span>
        <span className="text-xs font-medium text-[#cbbda9]">– mine the chain</span>
      </div>
      <p className="text-xs text-[#dfd4c3]">
        Built on Linea · Powered by Privy · Fully On-Chain
      </p>
      <p className="mt-1 text-xs text-[#b4a390]">
        This document is for informational purposes. Not financial advice. Play responsibly.
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-1 text-xs text-[#cbbda9]">
        <Link
          href="/privacy"
          className={cn(
            "inline-flex min-h-11 items-center rounded-lg px-2.5 font-medium text-amber-200 underline underline-offset-4 transition-colors hover:text-amber-100",
            uiTokens.focusRing,
          )}
        >
          Privacy Policy
        </Link>
        <span aria-hidden="true" className="text-[#8c6b4d]">/</span>
        <Link
          href="/terms"
          className={cn(
            "inline-flex min-h-11 items-center rounded-lg px-2.5 font-medium text-amber-200 underline underline-offset-4 transition-colors hover:text-amber-100",
            uiTokens.focusRing,
          )}
        >
          Terms of Play
        </Link>
      </div>
    </footer>
  );
}

/* ════════════════ SVG Icons ════════════════ */

function IntroIcon() {
  return <svg aria-hidden="true" className="h-5 w-5 text-amber-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 18v-5.25m0 0a6.01 6.01 0 001.5-.189m-1.5.189a6.01 6.01 0 01-1.5-.189m3.75 7.478a12.06 12.06 0 01-4.5 0m3.75 2.383a14.406 14.406 0 01-3 0M14.25 18v-.192c0-.983.658-1.823 1.508-2.316a7.5 7.5 0 10-7.517 0c.85.493 1.509 1.333 1.509 2.316V18" /></svg>;
}
function GearIcon() {
  return <svg aria-hidden="true" className="h-5 w-5 text-amber-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" /><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>;
}
function TokenIcon() {
  return <svg aria-hidden="true" className="h-5 w-5 text-amber-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375m16.5 0v3.75m-16.5-3.75v3.75m16.5 0v3.75C20.25 16.153 16.556 18 12 18s-8.25-1.847-8.25-4.125v-3.75m16.5 0c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125" /></svg>;
}
function GridIcon() {
  return <svg aria-hidden="true" className="h-5 w-5 text-amber-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" /></svg>;
}
function BotIcon() {
  return <svg aria-hidden="true" className="h-5 w-5 text-cyan-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M8.25 3v1.5M4.5 8.25H3m18 0h-1.5M4.5 12H3m18 0h-1.5m-15 3.75H3m18 0h-1.5M8.25 19.5V21M12 3v1.5m0 15V21m3.75-18v1.5m0 15V21m-9-1.5h10.5a2.25 2.25 0 002.25-2.25V6.75a2.25 2.25 0 00-2.25-2.25H6.75A2.25 2.25 0 004.5 6.75v10.5a2.25 2.25 0 002.25 2.25zm.75-12h9v9h-9v-9z" /></svg>;
}
function RefIcon() {
  return <svg aria-hidden="true" className="h-5 w-5 text-amber-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" /></svg>;
}
function WalletIcon() {
  return <svg aria-hidden="true" className="h-5 w-5 text-emerald-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M21 12a2.25 2.25 0 00-2.25-2.25H15a3 3 0 110-6h.75A2.25 2.25 0 0118 6v.75m-3-3.75H6.75A2.25 2.25 0 004.5 6v12.75A2.25 2.25 0 006.75 21h10.5A2.25 2.25 0 0019.5 18.75V18m1.5-6v-1.5m0 1.5v1.5m0-1.5h-6" /></svg>;
}
function ContractIcon() {
  return <svg aria-hidden="true" className="h-5 w-5 text-amber-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M14.25 9.75L16.5 12l-2.25 2.25m-4.5 0L7.5 12l2.25-2.25M6 20.25h12A2.25 2.25 0 0020.25 18V6A2.25 2.25 0 0018 3.75H6A2.25 2.25 0 003.75 6v12A2.25 2.25 0 006 20.25z" /></svg>;
}
function CalcIcon() {
  return <svg aria-hidden="true" className="h-5 w-5 text-amber-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 15.75V18m-7.5-6.75h.008v.008H8.25v-.008zm0 2.25h.008v.008H8.25V13.5zm0 2.25h.008v.008H8.25v-.008zm0 2.25h.008v.008H8.25V18zm2.498-6.75h.007v.008h-.007v-.008zm0 2.25h.007v.008h-.007V13.5zm0 2.25h.007v.008h-.007v-.008zm0 2.25h.007v.008h-.007V18zm2.504-6.75h.008v.008h-.008v-.008zm0 2.25h.008v.008h-.008V13.5zm0 2.25h.008v.008h-.008v-.008zm0 2.25h.008v.008h-.008V18zm2.498-6.75h.008v.008h-.008v-.008zm0 2.25h.008v.008h-.008V13.5zM8.25 6h7.5v2.25h-7.5V6zM12 2.25c-1.892 0-3.758.11-5.593.322C5.307 2.7 4.5 3.65 4.5 4.757V19.5a2.25 2.25 0 002.25 2.25h10.5a2.25 2.25 0 002.25-2.25V4.757c0-1.108-.806-2.057-1.907-2.185A48.507 48.507 0 0012 2.25z" /></svg>;
}
function ChartIcon() {
  return <svg aria-hidden="true" className="h-5 w-5 text-cyan-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" /></svg>;
}
function InfraIcon() {
  return <svg aria-hidden="true" className="h-5 w-5 text-amber-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M5.25 14.25h13.5m-13.5 0a3 3 0 01-3-3m3 3a3 3 0 100 6h13.5a3 3 0 100-6m-16.5-3a3 3 0 013-3h13.5a3 3 0 013 3m-19.5 0a4.5 4.5 0 01.9-2.7L5.737 5.1a3.375 3.375 0 012.7-1.35h7.126c1.062 0 2.062.5 2.7 1.35l2.587 3.45a4.5 4.5 0 01.9 2.7m0 0a3 3 0 01-3 3m0 3h.008v.008h-.008v-.008zm0-6h.008v.008h-.008v-.008zm-3 6h.008v.008h-.008v-.008zm0-6h.008v.008h-.008v-.008z" /></svg>;
}
function RoadmapIcon() {
  return <svg aria-hidden="true" className="h-5 w-5 text-amber-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M15.59 14.37a6 6 0 01-5.84 7.38v-4.8m5.84-2.58a14.98 14.98 0 006.16-12.12A14.98 14.98 0 009.631 8.41m5.96 5.96a14.926 14.926 0 01-5.841 2.58m-.119-8.54a6 6 0 00-7.381 5.84h4.8m2.581-5.84a14.927 14.927 0 00-2.58 5.84m2.699 2.7c-.103.021-.207.041-.311.06a15.09 15.09 0 01-2.448-2.448 14.9 14.9 0 01.06-.312m-2.24 2.39a4.493 4.493 0 00-1.757 4.306 4.493 4.493 0 004.306-1.758M16.5 9a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0z" /></svg>;
}
function CodeIcon() {
  return <svg aria-hidden="true" className="h-5 w-5 text-amber-200" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5" /></svg>;
}

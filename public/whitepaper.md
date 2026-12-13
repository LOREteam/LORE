# LORE Protocol: Whitepaper (V11.7)

## 1. Introduction

LORE (Linea + ORE) is a fully on-chain prediction mining game built for **Linea Mainnet** (Chain ID `59144`), using the official LINEA ERC-20 token (`0x1789e0043623282D5DCc7F213d703C6D8BAfBB04`). Verify the active mainnet game contract address and deploy block from the live interface configuration and [LineaScan](https://lineascan.build) before signing transactions (pre-launch verification runs on Linea Sepolia testnet).

Players stake LINEA tokens on a 5x5 grid of 25 tiles (`1..25`), with a minimum stake of `1 LINEA` per tile (`MIN_BET_PER_TILE = 1e18`). Each funded finished round settles in a single transaction via block-anchored randomness: betting closes at a fixed block (`epochEndBlock`), the entropy block is `epochEndBlock + 1` (strictly after the last possible bet), and the next player's bet on `epoch + 1` (or `resolveEpoch`) settles the round once that block is mined. Native `blockhash()` covers the first 255 blocks, EIP-2935 historical blockhash lookup extends 1-tx settlement to 8,191 blocks, and a `commitResolve` -> `revealResolve` (with `recommitResolve`) recovery path covers longer dormant periods. The winner is one tile (`1..25`). Players who backed the winning tile split the round reward pool proportionally to their stake on that tile, while players on orthogonally adjacent tiles share the Near-Miss pool.

---

## 2. Core Mechanics & AFK Mode

- **Grid**: 25 tiles, numbered `1` through `25`.
- **Block-Based Round Window (`epochBlocks`)**: Rounds run for a configurable number of blocks (`epochBlocks`, owner-adjustable between `5` and `14,400` blocks after a 1-hour timelocked queue via `queueEpochBlocks` / `applyEpochBlocks`; `10` blocks on Linea Sepolia testnet).
- **Single-Bet-Per-Epoch Bitmap & Minimum Stake**: Players place one bitmap bet per wallet per epoch strictly for `expectedEpoch` via `betPacked` / `betPackedWithPermit` / `placeBatchBetsBitmapForEpoch` (or `reinvestPacked` / `reinvestBetsBitmapForEpoch`), with `amount >= 1 LINEA` (`MIN_BET_PER_TILE`). Repeat bets in the same epoch revert with `AlreadyBetInEpoch()`, sub-minimum bets revert with `BetBelowMinimum()`, and mismatched epochs revert with `UnexpectedEpoch()`.
- **Prepaid Batch Standing Orders & Internal Vault**: Players can deposit LINEA into their internal Vault (`deposit` / `depositWithPermit`) or prepay `2–1,000` rounds in 1 transaction (`standingOrderPacked` / `standingOrderPackedWithPermit` / `placeStandingOrder` / `rolloverStandingOrderPacked`), with Solo/AFK Guard and 100%-refund cancellation of unplayed rounds.
- **AFK Mode**: If an epoch expires with `totalPool == 0` and no scheduled standing orders, no keeper transaction is required. The idle epoch pauses with zero gas until a returning bettor places a bet, atomically closing the empty epoch and waking the next epoch in the same transaction.
- **Block-Anchored 1-Tx Settlement + Next-Bet Auto-Resolve**:
  1. Each round has a fixed `epochEndBlock` (`block.number + epochBlocks`). From that block on, betting into `epoch` is permanently closed (`EpochEnded()`).
  2. The entropy block is `epochEndBlock + 1`, strictly after the last possible bet and unknown while betting is open. Once `block.number > epochEndBlock + 1` (~1 block after close), a player's next bet targeting `epoch + 1` (manual bet, Reinvest, or Auto-Miner) atomically settles `epoch` and opens `epoch + 1` in one transaction — or anyone may call `resolveEpoch(epoch)`.
  3. The contract computes `keccak256(abi.encode(blockHash, epoch, totalPool, address(this)))` (reading `blockhash(epochEndBlock + 1)` natively within 255 blocks or via EIP-2935 `0x0000F90827F1C53a10cb7A02335B175320002935` up to 8,191 blocks) and selects `winningTile = (randSeed % 25) + 1`. Players cannot preview or reroll outcomes with late bets.
  4. If the historical blockhash window also expires without settlement, `commitResolve(epoch)` anchors a fresh future `revealBlock` (then `revealResolve(epoch)`, or `recommitResolve(epoch)` if that window expires) so funded rounds can never deadlock. Empty epochs with 0 pool skip straight ahead in a single step.
  5. This design eliminates bettor reroll grinding on Linea without an external VRF oracle, though it still relies on chain blockhashes and sequencer ordering; future VRF hardening remains a separate protocol decision.

---

## 3. Tokenomics & Fee Split (V11.7 — 0% Burn)

Fresh stake in every non-empty resolved round is split strictly in basis points (`10,000 BPS = 100%`):

| Allocation | Share | Destination |
| --- | --- | --- |
| **Base Winning Pool** | **94.00%** | Winners on `winningTile` (if nobody bet on `winningTile`, flows **70% to Surge** and **30% to Grand** without double fees) |
| **Surge Jackpot Pool** | **1.50%** | Shared `surgeJackpotPool` (volume-weighted, EV-capped `<= 1.667%` per round, `>= 2` unique players, no pity cliff) |
| **Grand Jackpot Pool** | **1.50%** | Shared `grandJackpotPool` (volume-weighted, EV-capped `<= 1.667%` per round, `>= 2` unique players, no pity cliff) |
| **Near-Miss Consolation** | **0.95%** | Distributed to bets on orthogonally adjacent grid neighbors (`±1`, `±5` without wrap-around); rolls into `xpMerklePool` if no adjacent bets exist |
| **Weekly Season XP Pool** | **1.00%** | `xpMerklePool` distributed via domain-separated OpenZeppelin Merkle proofs (`claimSeasonReward`) |
| **Treasury Fee** | **1.00%** | Accrues to `pendingTreasuryFee` for the timelocked treasury recipient |
| **Resolver Rewards** | **0.05%** | Full `0.05%` to the settling wallet's internal Vault (the `epoch + 1` bettor or `resolveEpoch` caller); split `0.02%` to `commitResolve` + `0.03%` to `revealResolve` only in the commit-reveal fallback |
| **Token Burn** | **0.00%** | Removed in V11 — zero token burn |

If nobody bet on the winning tile in a round (`tilePools[epoch][winningTile] == 0`), the 94% base reward is redirected **70% into `surgeJackpotPool` and 30% into `grandJackpotPool`** instead of a snipeable single-round rollover pool, without deducting fees twice.

---

## 4. Dual Volume-Weighted Anti-Sybil Jackpots: Surge & Grand

LORE V11.7 removes deterministic pity cliffs and flat-odds Sybil farming. Both jackpots evaluate strictly on **active multi-player winning rounds** (`uniqueBettors >= 2` and `winningTilePool > 0`):

- **Surge Jackpot** (`TARGET_SURGE_VOLUME = 30,000 LINEA`, 1.50% accrual + 70% of missed-tile rounds): Effective denominator is `max(30,000 LINEA, 60 × surgePool)`, and trigger probability for a round with pool `freshPool` is `freshPool / effectiveDenom` (`1/120` at a `250 LINEA` round in normal equilibrium, with a hard EV ceiling of `1/60 = 1.667%` of `freshPool` regardless of jackpot size). Pays **100% of `surgeJackpotPool`** on hit.
- **Grand Jackpot** (`TARGET_GRAND_VOLUME = 1,080,000 LINEA`, 1.50% accrual + 30% of missed-tile rounds): Effective denominator is `max(1,080,000 LINEA, 60 × grandPool)`, giving `1/4,320` at a `250 LINEA` round in normal equilibrium and the same `<= 1.667%` EV ceiling. Pays **100% of `grandJackpotPool`** on hit. Both jackpots can trigger simultaneously (`S+G`) on the same eligible winning round.
- **Active-Round Counters (`surgeActiveRounds`, `grandActiveRounds`)**: Track eligible multi-player rounds since the last hit for transparency and analytics only — there is **no 100% pity threshold** and no guaranteed snipe round.

---

## 5. Claims, Reinvestment & Season XP

- **Unified Claim (`claimAll(claimEpochs)` / `claimAndWithdraw(claimEpochs)`)**: Settles both winning-tile payouts and orthogonal Near-Miss rewards across multiple epochs in one call. No arbitrary owner withdrawal exists; claims transfer only earned user payouts.
- **One-Click Compound (`reinvestPacked` / `reinvestBetsBitmapForEpoch`)**: Claims pending winnings + Near-Miss payouts and immediately applies them toward new bitmap bets on `expectedEpoch` (pulling only the net shortfall from Vault/wallet, or crediting surplus to Vault to save gas).
- **Weekly Season XP Merkle Drops (`claimSeasonReward(week, amount, proof, toVault)`)**: Off-chain Season XP is computed once per `(user, epoch)` from round participation, capped stake weight, Mining Hour bonuses (`+50` XP), round wins (`+30` XP), streaks (up to `2.00x`), and clean `5x+` snipes (`+150` XP). Weekly Merkle roots use chain/contract domain separation, include every active miner (no top-25 cap), support direct-to-Vault claims (`toVault`), and remain claimable on-chain with 30-day UI snapshot retention.

---

## 6. Auto-Miner, Wallets & Custody

- **Auto-Miner**: Automates consecutive epoch-bound bitmap bets according to user-selected bet size, target count, and cycle count while validating balances and transaction receipts. With **Auto-reinvest rewards (Vault)** enabled by default, settled winnings automatically feed back into subsequent rounds while respecting the user's configured wallet spend limit. Auto-Miner does not alter per-tile probabilities.
- **Non-Custodial Model & Privy Embedded Wallets**: Users sign via external wallets or Privy embedded wallets (requiring LINEA for stakes and ETH on Linea for gas). Approved ERC-20 allowances can be revoked at any time. Admin fee, treasury, resolver, and epoch-window updates follow explicit timelocked governance or bounded contract rules.

---

## 7. Mainnet & Security Notice

LORE is an on-chain entertainment game on Linea, not an investment product or profit promise. The smart contract is the final source of truth for bets, pool splits, jackpots, claims, and Merkle distributions. Always verify the active contract address and network configuration before signing transactions.

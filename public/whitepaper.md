# LORE Protocol: Whitepaper (V11.2)

## 1. Introduction

LORE (Linea + ORE) is a fully on-chain prediction mining game built for **Linea Mainnet** (Chain ID `59144`), using the official LINEA ERC-20 token (`0x1789e0043623282D5DCc7F213d703C6D8BAfBB04`). Verify the active mainnet game contract address and deploy block from the live interface configuration and [LineaScan](https://lineascan.build) before signing transactions (pre-launch verification runs on Linea Sepolia testnet).

Players stake LINEA tokens on a 5x5 grid of 25 tiles (`1..25`), with a minimum stake of `1 LINEA` per tile (`MIN_BET_PER_TILE = 1e18`). Each funded finished round settles in a single transaction via block-anchored randomness: betting closes at a fixed block (`epochEndBlock`), the entropy block is `epochEndBlock + 1` (strictly after the last possible bet), and the next player's bet on `epoch + 1` (or `resolveEpoch`) settles the round once that block is mined. A `commitResolve` -> `revealResolve` recovery path covers rounds dormant for more than 255 blocks. The winner is one tile (`1..25`). Players who backed the winning tile split the round reward pool proportionally to their stake on that tile, while players on orthogonally adjacent tiles share the Near-Miss pool.

---

## 2. Core Mechanics & AFK Mode

- **Grid**: 25 tiles, numbered `1` through `25`.
- **Block-Based Round Window (`epochBlocks`)**: Rounds run for a configurable number of blocks (`epochBlocks`, owner-adjustable between `5` and `600` blocks after a 1-hour timelocked queue via `queueEpochBlocks` / `applyEpochBlocks`; `10` blocks on Linea Sepolia testnet).
- **Single-Bet-Per-Epoch Bitmap & Minimum Stake**: Players place one bitmap bet per wallet per epoch strictly for `expectedEpoch` via `placeBatchBetsBitmapForEpoch(expectedEpoch, tileMask, amount)` (or `reinvestBetsBitmapForEpoch`), with `amount >= 1 LINEA` (`MIN_BET_PER_TILE`). Repeat bets in the same epoch revert with `AlreadyBetInEpoch()`, sub-minimum bets revert with `BetBelowMinimum()`, and mismatched epochs revert with `UnexpectedEpoch()`.
- **AFK Mode**: If an epoch expires with `totalPool == 0`, no keeper transaction is required. The idle epoch pauses with zero gas until a returning bettor calls `placeBatchBetsBitmapForEpoch` or `reinvestBetsBitmapForEpoch`, which atomically closes the empty epoch and wakes the next epoch in the same transaction.
- **Block-Anchored 1-Tx Settlement + Next-Bet Auto-Resolve**:
  1. Each round has a fixed `epochEndBlock` (set when the round starts, `block.number + epochBlocks`). From that block on, betting into `epoch` is permanently closed (`EpochEnded()`).
  2. The entropy block is `epochEndBlock + 1`, strictly after the last possible bet and unknown while betting is open. Once `block.number > epochEndBlock + 1` (~1 block after close), a player's next bet targeting `epoch + 1` (manual bet, Reinvest, or Auto-Miner) atomically settles `epoch` and opens `epoch + 1` in one transaction — or anyone may call `resolveEpoch(epoch)`.
  3. The contract computes `keccak256(abi.encode(blockhash(epochEndBlock + 1), epoch, totalPool, address(this)))` and selects `winningTile = (randSeed % 25) + 1`. Players cannot preview or reroll outcomes with late bets.
  4. If more than 255 blocks elapse past `epochEndBlock + 1` without settlement, `commitResolve(epoch)` anchors a fresh future `revealBlock` (then `revealResolve(epoch)`, or `recommitResolve(epoch)` if that window also expires) so funded rounds can never deadlock. Empty epochs with 0 pool skip straight ahead in a single step.
  5. This design eliminates bettor reroll grinding on Linea without an external VRF oracle, though it still relies on chain blockhashes and sequencer ordering; future VRF hardening remains a separate protocol decision.

---

## 3. Tokenomics & Fee Split (V11.2 — 0% Burn)

Fresh stake in every non-empty resolved round is split strictly in basis points (`10,000 BPS = 100%`):

| Allocation | Share | Destination |
| --- | --- | --- |
| **Base Winning Pool** | **94.00%** | Winners on `winningTile` (`+100%` of any carried `rolloverPool` without double fees) |
| **Surge Jackpot Pool** | **1.50%** | Shared `surgeJackpotPool` (120 active multi-player rounds uniform/pity window, `>= 2` unique players) |
| **Grand Jackpot Pool** | **1.50%** | Shared `grandJackpotPool` (4,320 active multi-player rounds uniform/pity window, `>= 2` unique players) |
| **Near-Miss Consolation** | **0.95%** | Distributed to bets on orthogonally adjacent grid neighbors (`±1`, `±5` without wrap-around); rolls into `xpMerklePool` if no adjacent bets exist |
| **Weekly Season XP Pool** | **1.00%** | `xpMerklePool` distributed via OpenZeppelin Merkle proofs (`claimSeasonReward`) |
| **Treasury Fee** | **1.00%** | Accrues to `pendingTreasuryFee` for the timelocked treasury recipient |
| **Resolver Rewards** | **0.05%** | Full `0.05%` to the settling wallet (the `epoch + 1` bettor or `resolveEpoch` caller); split `0.02%` to the `commitResolve` caller + `0.03%` to the `revealResolve` caller only in the >255-block fallback |
| **Token Burn** | **0.00%** | Removed in V11 — zero token burn |

If nobody bet on the winning tile in a round (`tilePools[epoch][winningTile] == 0`), 94% base reward rolls over (`rolloverPool`) into the next round with a winner, without deducting fees twice.

---

## 4. Dual Pity-Guaranteed Jackpots: Surge & Grand (Active-Round Anti-AFK)

LORE V11.2 counts jackpot pity strictly by **active multi-player rounds** (`uniqueBettors >= 2`) rather than wall-clock idle time, preventing solo or AFK dust sweeps:

- **Surge Jackpot** (`SURGE_PITY_ROUNDS = 120`, 1.50% accrual across active `epochBlocks` rounds): Only rounds with `>= 2` unique bettors advance `surgeActiveRounds` and evaluate triggers. On each eligible winning round, `remainingRounds = (120 - surgeActiveRounds) + 1` gives exact uniform `1 / remainingRounds` probability, reaching **100%** guaranteed payout once `surgeActiveRounds >= 120`.
- **Grand Jackpot** (`GRAND_PITY_ROUNDS = 4,320`, 1.50% accrual across active `epochBlocks` rounds): Same active-round uniform-to-pity guarantee over 4,320 multi-player rounds. Both jackpots can trigger simultaneously (`S+G`) on the same eligible winning round.

---

## 5. Claims, Reinvestment & Season XP

- **Unified Claim (`claimAll(claimEpochs)`)**: Settles both winning-tile payouts and orthogonal Near-Miss rewards across multiple epochs in one call. No arbitrary owner withdrawal exists; `claimAll` transfers only earned user payouts.
- **One-Click Compound (`reinvestBetsBitmapForEpoch(expectedEpoch, tileMask, amount, claimEpochs)`)**: Claims pending epoch winnings + Near-Miss payouts and immediately applies them toward new bitmap bets on `expectedEpoch` (pulling only the net shortfall if bets exceed claims, or refunding surplus back to the wallet).
- **Weekly Season XP Merkle Drops (`claimSeasonReward(week, amount, proof)`)**: Off-chain Season XP is computed once per `(user, epoch)` from round participation, capped stake weight, Mining Hour bonuses (`+50` XP), round wins (`+30` XP), streaks (up to `2.00x`), and clean `5x+` snipes (`+150` XP). Weekly Merkle roots include every active miner (no top-25 cap) and remain claimable on-chain with 30-day UI snapshot retention.

---

## 6. Auto-Miner, Wallets & Custody

- **Auto-Miner**: Automates consecutive epoch-bound bitmap bets (`placeBatchBetsBitmapForEpoch`) according to user-selected bet size, target count, and cycle count while validating balances and transaction receipts. Auto-Miner does not alter per-tile probabilities.
- **Non-Custodial Model & Privy Embedded Wallets**: Users sign via external wallets or Privy embedded wallets (requiring LINEA for stakes and ETH on Linea for gas). Approved ERC-20 allowances can be revoked at any time. Admin fee, treasury, resolver, and duration updates follow explicit timelocked governance or bounded contract rules.

---

## 7. Mainnet & Security Notice

LORE is an on-chain entertainment game on Linea, not an investment product or profit promise. The smart contract is the final source of truth for bets, pool splits, jackpots, claims, and Merkle distributions. Always verify the active contract address and network configuration before signing transactions.

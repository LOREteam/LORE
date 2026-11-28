# LORE Protocol: Whitepaper (V11.1)

## 1. Introduction

LORE (Linea + ORE) is a fully on-chain prediction mining game built for **Linea Mainnet** (Chain ID `59144`), using the official LINEA ERC-20 token (`0x1789e0043623282D5DCc7F213d703C6D8BAfBB04`). Verify the active mainnet game contract address and deploy block from the live interface configuration and [LineaScan](https://lineascan.build) before signing transactions (pre-launch verification runs on Linea Sepolia testnet).

Players stake LINEA tokens on a 5x5 grid of 25 tiles (`1..25`). Each finished round (epoch) settles into the next epoch via single-transaction `lastBetBlock + 1` resolution (with next-bet atomic auto-resolve when active players continue into `epoch + 1`, and two-step commit-reveal fallback if dormant past the 256-block `blockhash` window) to select one winning tile (`1..25`). Players who backed the winning tile split the round reward pool proportionally to their stake on that tile, while players on orthogonally adjacent tiles share the Near-Miss pool.

---

## 2. Core Mechanics & AFK Mode

- **Grid**: 25 tiles, numbered `1` through `25`.
- **Epoch Timer**: Rounds run for `epochDuration` seconds (owner-adjustable between 15s and 300s, applied after a timelocked queue).
- **Single-Bet-Per-Epoch Bitmap**: Players place one bitmap bet per wallet per epoch strictly for `expectedEpoch` via `placeBatchBetsBitmapForEpoch(expectedEpoch, tileMask, amount)` (or `reinvestBetsBitmapForEpoch`). Repeat bets in the same epoch revert with `AlreadyBetInEpoch()`, and mismatched epochs revert with `UnexpectedEpoch()`.
- **AFK Mode**: If an epoch expires with `totalPool == 0`, no keeper transaction is required. The idle epoch pauses with zero gas until a returning bettor calls `placeBatchBetsBitmapForEpoch` or `reinvestBetsBitmapForEpoch`, which atomically closes the empty epoch and wakes the next epoch in the same transaction.
- **Fast 1-Tx Resolution + Next-Bet Auto-Resolve**:
  1. When a non-empty round reaches `epochEndTime` and `block.number > lastBetBlock + 1`, the next bettor targeting `epoch + 1` (manual bet, Reinvest, or Auto-Miner) atomically resolves `epoch` and enters `epoch + 1` in one transaction — or anyone may call `resolveEpoch(epoch)` after a short fallback delay.
  2. The contract computes `keccak256(abi.encode(blockhash(lastBetBlock + 1), epoch, totalPool, address(this)))` and selects `winningTile = (randSeed % 25) + 1`, eliminating per-round `commitResolve` overhead and keeper gas during continuous rounds.
  3. If more than 255 blocks elapse past `lastBetBlock + 1` without settlement, `resolveEpoch` yields to the emergency two-step fallback (`commitResolve` -> `revealResolve`, plus `recommitResolve` if that window also expires). Empty epochs with 0 pool skip straight ahead in a single step.
  4. This blockhash-anchored mechanism resists single-tx resolve grinding on Linea, though it still relies on chain blockhashes and sequencer ordering rather than an external VRF oracle; future VRF hardening remains a separate protocol decision.

---

## 3. Tokenomics & Fee Split (V11.1 — 0% Burn)

Fresh stake in every non-empty resolved round is split strictly in basis points (`10,000 BPS = 100%`):

| Allocation | Share | Destination |
| --- | --- | --- |
| **Base Winning Pool** | **94.00%** | Winners on `winningTile` (`+100%` of any carried `rolloverPool` without double fees) |
| **Surge (2h) Jackpot Pool** | **1.50%** | Shared `surgeJackpotPool` (awarded within a 2-hour uniform/pity window) |
| **Grand (72h) Jackpot Pool** | **1.50%** | Shared `grandJackpotPool` (awarded within a 72-hour uniform/pity window) |
| **Near-Miss Consolation** | **0.95%** | Distributed to bets on orthogonally adjacent grid neighbors (`±1`, `±5` without wrap-around); rolls into `xpMerklePool` if no adjacent bets exist |
| **Weekly Season XP Pool** | **1.00%** | `xpMerklePool` distributed via OpenZeppelin Merkle proofs (`claimSeasonReward`) |
| **Treasury Fee** | **1.00%** | Accrues to `pendingTreasuryFee` for the timelocked treasury recipient |
| **Resolver Rewards** | **0.05%** | Full `0.05%` awarded to the resolver (the `epoch + 1` auto-resolving bettor or `resolveEpoch` caller; `0.025%` + `0.025%` in fallback commit-reveal) |
| **Token Burn** | **0.00%** | Removed in V11 — zero token burn |

If nobody bet on the winning tile in a round (`tilePools[epoch][winningTile] == 0`), 94% base reward rolls over (`rolloverPool`) into the next round with a winner, without deducting fees twice.

---

## 4. Dual Pity-Guaranteed Jackpots: Surge (2h) & Grand (72h)

LORE V11 replaces fixed UTC calendar boundaries with two independent continuous probability windows that **guarantee a trigger before expiry** once there is a winner:

- **Surge (2h)** (`SURGE_INTERVAL = 7,200s`, 1.50% accrual): On each winning round, `remainingRounds = ceilDiv(windowEnd - block.timestamp, epochDuration)` determines `1 / remainingRounds` roll probability; at window expiry (`remainingRounds <= 1`), trigger probability reaches **100%**.
- **Grand (72h)** (`GRAND_INTERVAL = 259,200s`, 1.50% accrual): Same uniform-to-pity guarantee over a 72-hour window. Both jackpots can trigger simultaneously (`S+G`) on the same winning round.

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

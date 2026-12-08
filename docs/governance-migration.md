# Governance Migration

## Goal

Move LORE from a single-key `Ownable` setup to an ownership model that is acceptable for production reviews:

- multisig ownership today
- timelock + multisig ownership when operationally ready
- no ownership renounce for the live game contract

## Current Contract Profile

The reviewed deployment candidate is
[contracts/LineaOreV11.sol](../contracts/LineaOreV11.sol). The active Linea Sepolia
address is pinned in `config/lineaV11SepoliaDeploymentManifest.json`, and Mainnet
pre-deploy parameters are tracked in `config/lineaV11MainnetDeploymentManifest.json`.

Key governance properties:

- `Ownable` -> `Ownable2Step`
- separate `treasuryRecipient` treasury address
- timelocked treasury and epoch timing changes (`queueTreasuryRecipient` / `applyTreasuryRecipient`, epoch timing timelocks)
- ownership renounce disabled
- protocol fees accrue to `treasuryRecipient`, not `owner()`
- epoch-bound bitmap & packed bets (`betPacked` / `standingOrderPacked`) plus EIP-2612 `depositWithPermit`
- Near-Miss consolation pool accounting excludes any player with winning-tile volume from that epoch's consolation payout
- empty rollover-only epochs do not leak fees into jackpot / treasury buckets

This matters because a `TimelockController` can safely be the owner without trapping protocol fees.

## Recommended deployment topology

### Minimum acceptable

- `owner` = Safe multisig
- `feeRecipient` = treasury Safe

### Preferred

- `owner` = `TimelockController`
- `TimelockController` proposer/executor/admin = Safe multisig
- `feeRecipient` = treasury Safe

## Suggested signer model

- Safe `2/3` if the team is still small
- Safe `3/5` if you already have 5 trusted operators

Do not use a single EOA as live owner.

## Why not renounce ownership

Renouncing ownership is a bad fit for this contract family because:

- admin recovery actions still exist
- epoch duration management still exists
- the game may still need governed operational actions

For LORE, immutability is less important than removing single-key risk.

## Deployment checklist

1. Deploy the exact manifest-matched `LineaOreV11` candidate via `scripts/deploy-v11-mainnet.ts` with:
   - `lineaTokenAddress`
   - `initialOwner`
   - `treasuryRecipient`
   - `epochDurationSeconds` / `epochBlocks`
2. Verify the contract source and manifest (`npm run proof:contract-deployed:v11:mainnet-manifest:summary`).
3. If using the preferred model:
   - deploy `TimelockController`
   - set the Safe as proposer/executor/admin as planned
   - transfer ownership of `LineaOreV11` to the timelock
   - call `acceptOwnership` from the timelock flow
4. Update frontend constants:
   - `LINEA_NETWORK` / `NEXT_PUBLIC_LINEA_NETWORK`
   - `KEEPER_CONTRACT_ADDRESS` / `NEXT_PUBLIC_CONTRACT_ADDRESS`
   - `INDEXER_START_BLOCK` / `NEXT_PUBLIC_CONTRACT_DEPLOY_BLOCK`
   - `NEXT_PUBLIC_LINEA_RPCS` if you want pinned production RPCs
5. Update any indexer/backfill assumptions if deployment block changes.
6. Announce the ownership model publicly:
   - owner address
   - treasury address
   - timelock delay if used

## Frontend migration note

The app/runtime reads deployment settings from env and defaults in [config/publicConfig.ts](../config/publicConfig.ts).

After a new deployment, update:

- `KEEPER_CONTRACT_ADDRESS` / `NEXT_PUBLIC_CONTRACT_ADDRESS`
- `INDEXER_START_BLOCK` / `NEXT_PUBLIC_CONTRACT_DEPLOY_BLOCK`
- `LINEA_NETWORK` / `NEXT_PUBLIC_LINEA_NETWORK` when switching between Sepolia and mainnet
- `NEXT_PUBLIC_LINEA_TOKEN_ADDRESS` if the token address changes

The ABI in [config/abi.ts](../config/abi.ts) preserves the V9-compatible methods and includes the V10 epoch-bound `placeBatchBetsBitmapForEpoch(...)` selector.

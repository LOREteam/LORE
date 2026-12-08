# LORE — Linea On-Chain Mining Game

**LORE** (`linea-miner`) is a real-time on-chain mining game built for the **Linea** EVM network. Players stake `LINEA` tokens across a **5×5 tile grid** in block-anchored epochs, competing for round pools, rollovers, Daily/Weekly jackpots, and Season XP rewards.

## Highlights

- **On-Chain Protocol (`LineaOreV11` / V11.6):**
  - Block-anchored epochs with epoch-bound bitmap/packed wagering (`0xd2815478` / `betPacked`) and emergency commit-reveal fallback.
  - **Vault & Standing Orders (Batch):** pre-fund once via EIP-2612 permit (`depositWithPermit`) or EIP-5792 atomic batch (`wallet_sendCalls`) and play up to 1,000 consecutive epochs with batched settlement.
  - **Jackpots & Rollover:** automated 2h Daily and 72h Weekly jackpot pools plus empty-tile rollover carryover.
  - **Reproducible Compilation:** `solc 0.8.36` with SHA-256 verified provenance (`contracts/LineaOreV11.compilation.json`) and `0` applicable compiler advisories.
- **Web App & Wallet UX:**
  - Embedded wallets via **Privy** (email & external EVM wallets via MetaMask, Coinbase Wallet, WalletConnect), silent transaction execution, Auto-Miner loop, and local/on-chain pending-tx reconciliation.
  - Live game state via SSE (`/api/live-stream`), real-time Analytics, Leaderboards, Rewards & Season XP, Demo Mode, and wallet-authenticated Miner Chat.
- **Hardened Single-Node Ops:**
  - Dedicated Next.js web server, chain indexer (`scripts/indexer.ts`), keeper bot (`bot.ts`), and runtime monitor supervised independently via [ecosystem.config.cjs](ecosystem.config.cjs).
  - SQLite persistence (`node:sqlite`) with contract-scoped isolation, scheduled backups, optional Upstash Redis for multi-replica shared rate limits/locks, CSP/security headers in [proxy.ts](proxy.ts), and Sentry sanitization.

## Tech Stack

- **Frontend / API:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Motion
- **Web3:** Solidity `0.8.36` (`@openzeppelin/contracts`), `wagmi`, `viem`, `@privy-io/react-auth`, `@privy-io/wagmi`
- **Persistence & Infra:** Node `24.x` (`node:sqlite`), optional Upstash Redis, PM2 (`ecosystem.config.cjs`), Sentry, Telegram/Resend alerting

## Repository Structure

```text
├── app/                # Next.js App Router UI, dynamic tab/modal containers, hooks, API routes, /admin
├── contracts/          # LineaOreV11.sol, compiler config, reproducible compilation manifest
├── config/             # Generated ABI, publicConfig.ts, productionRuntime.ts, Sepolia/Mainnet manifests
├── server/             # SQLite database layer, scoped storage modules, keeper signing safety
├── scripts/            # Chain indexer, deployment scripts, test suites, proof/verification tooling
├── public/             # Static assets, UI sprites, early-runtime.js
├── docs/               # Current state, runbooks, checklists, design spec (docs/DESIGN.md), archive/
├── .github/workflows/  # Linux & Windows CI + scheduled dependency security audits
├── bot.ts              # Keeper bot (epoch resolution & jackpot maintenance)
├── proxy.ts            # Next.js middleware (CSP & security headers)
└── ecosystem.config.cjs# PM2 multi-process production topology
```

## Requirements

- **Node.js:** `24.x` (pinned in [.nvmrc](.nvmrc) and `package.json` `engines.node`)
- **npm:** `11.5.1` (pinned in `package.json` `packageManager` and enforced by `scripts/trusted-npm-cli.mjs`)

## Quick Start

```bash
npm install
cp .env.example .env
```

Configure at least:
- `KEEPER_PRIVATE_KEY` — for keeper bot transactions (`bot.ts`)
- `LORE_DB_PATH` — path to the SQLite database (keep outside the repo checkout in production; defaults to `data/lore.sqlite`)

All optional and production variables are documented in [.env.example](.env.example) and [.env.local.example](.env.local.example).

> **Deployment source of truth:** Never copy a hardcoded contract address or deploy block from documentation into production without verifying the active deployment manifest ([config/lineaV11SepoliaDeploymentManifest.json](config/lineaV11SepoliaDeploymentManifest.json) or [config/lineaV11MainnetDeploymentManifest.json](config/lineaV11MainnetDeploymentManifest.json)) and [docs/current_state.md](docs/current_state.md).

Key environment invariants for V11:
- Mainnet uses `LINEA_NETWORK=mainnet`, `NEXT_PUBLIC_LINEA_NETWORK=mainnet`, `LINEA_CHAIN_ID=59144`, `NEXT_PUBLIC_LINEA_CHAIN_ID=59144`, and canonical `LINEA` ERC-20 `0x1789e0043623282D5DCc7F213d703C6D8BAfBB04`.
- Keep `KEEPER_CONTRACT_ADDRESS`, `NEXT_PUBLIC_CONTRACT_ADDRESS`, `INDEXER_START_BLOCK`, and `NEXT_PUBLIC_CONTRACT_DEPLOY_BLOCK` matched to the same deployment.
- Keep `NEXT_PUBLIC_CONTRACT_HAS_TOKEN_GETTER=1` and `NEXT_PUBLIC_CONTRACT_REQUIRES_EPOCH_BOUND_BETS=1` enabled so missing epoch-bound selectors fail before signing.

## Common Scripts

### Development & Runtime
- `npm run dev` — run Next.js UI + bot/indexer supervisor together
- `npm run dev:ui` — run Next.js frontend in dev mode
- `npm run indexer` — run the chain indexer watcher filling SQLite from `INDEXER_START_BLOCK`
- `npm run bot` — run keeper bot once (auto-loop inside `bot.ts`)
- `npm run bot:supervisor` — supervise keeper bot + indexer with backoff
- `npm run build` — hermetic production build (isolated `LORE_DB_PATH`)
- `npm run build:sealed` — hermetic production build with sealed git/artifact provenance
- `npm run start` — run production server on port `3001` (`npm run start:3000` uses port `3000`)

### Testing & Verification
- `npm test` — run standalone `node --test` suite (milestone security, indexer, API, Web3 hook, and materialization suites)
- `npm run typecheck` / `npm run typecheck:summary` — `next typegen` + `tsc --noEmit`
- `npm run lint` / `npm run lint:summary` — ESLint across the workspace
- `npm run test:logic:summary` — full isolated business-logic proof suite
- `npm run test:p1-hardening:all:summary` — P1 security/runtime hardening suites + V11 EVM invariants
- `npm run test:contract:v11:summary` — standalone LineaOreV11 EVM invariants & fuzz tests
- `npm run baseline:bundle:summary` — verify production static JS/CSS bundle budgets
- `npm run smoke:http` / `npm run smoke:browser` — HTTP and real-browser Playwright smoke tests
- `npm run check:summary` — full local verification gate

### Contract Provenance & Proofs
- `npm run proof -- --list` — unified CLI dispatcher for all `proof:*` checks
- `npm run proof:contract-compile:v11:summary` — verify reproducible `solc 0.8.36` compilation provenance
- `npm run proof:contract-compiler-advisories:v11:summary` — verify `solc 0.8.36` compiler advisory coverage
- `npm run proof:contract-deployed:v11:sepolia-manifest:summary` — verify active Linea Sepolia V11 manifest
- `npm run proof:contract-deployed:v11:mainnet-manifest:summary` — verify Linea Mainnet V11 manifest readiness
- `npm run deploy:v11:sepolia` / `npm run deploy:v11:mainnet` — dry-run by default; pass `-- --confirm` for live deployment

## Health, Monitoring & Production Topology

- **Health endpoints:** `/api/health/data-sync` (indexer lag, DB path, epoch coverage) and `/api/health/runtime` (cache/hot-API latency metrics), both gated behind diagnostics auth and surfaced in `/admin`.
- **Health probes:** `npm run health:prod` / `npm run health:prod:summary` and `npm run monitor:runtime:summary`.
- **Service isolation:** Run `lore-site`, `lore-bot`, `lore-indexer`, `lore-monitor`, and scheduled `lore-backup` / `lore-chain-audit` independently via [ecosystem.config.cjs](ecosystem.config.cjs) (do not rely on `npm run start:all` in production).
- **Storage & RPC:** Keep `LORE_DB_PATH` on a persistent volume outside the repo checkout with scheduled backups (`npm run db:backup:summary`), configure a private `KEEPER_RPC_URL` for Mainnet writes, and configure Upstash Redis when running multiple web replicas.
- **Contract ownership:** Use a Safe multisig (or timelock controlled by a Safe multisig) rather than a single EOA for live Mainnet ownership — see [docs/governance-migration.md](docs/governance-migration.md).

## Documentation & Security

- [docs/current_state.md](docs/current_state.md) — current release-candidate state and deployment truth
- [docs/production-runbook.md](docs/production-runbook.md) — host setup, backup/restore, and incident runbook
- [docs/mainnet-readiness-checklist.md](docs/mainnet-readiness-checklist.md) & [docs/mainnet-status-board.md](docs/mainnet-status-board.md) — launch gates and rollout tracking
- [docs/DESIGN.md](docs/DESIGN.md) — visual design system specification
- [SECURITY.md](SECURITY.md) — vulnerability disclosure scope and security boundaries
- [AGENTS.md](AGENTS.md) — repository operating contract and invariants

## License

See [LICENSE](LICENSE).

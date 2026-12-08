# LORE / Linea Miner



## Stack

- Next.js 16 (App Router), React 19, TypeScript
- wagmi + viem + Privy
- local SQLite on the same server for chat + indexed game data
- Optional Telegram alerts for keeper/supervisor

## Requirements

- Node.js `24.x` (pinned in `.nvmrc` and `package.json` `engines.node`)
- npm `11.5.1` (pinned in `package.json` `packageManager` and verified by `scripts/trusted-npm-cli.mjs`)

## Quick start

```bash
npm install
cp .env.example .env
```

Then set at least:

- `KEEPER_PRIVATE_KEY` for bot transactions
- `LORE_DB_PATH` if you want the SQLite file outside the default `data/lore.sqlite`

Useful optional vars are documented in `.env.example` and `.env.local.example`.

Important for future contract deployments:

- Do not copy a contract address or deploy block from this README. Treat the
  active environment and `docs/current_state.md` as the deployment source of
  truth, and keep every address/block pair internally consistent.
- V11 (`contracts/LineaOreV11.sol`) must be compiled with
  `contracts/LineaOreV11.compiler-config.json` and verified against
  `contracts/LineaOreV11.compilation.json` via
  `npm run proof:contract-compile:v11:summary` before deployment or cutover.
- Set `LINEA_NETWORK` / `NEXT_PUBLIC_LINEA_NETWORK` to `mainnet` and
  `LINEA_CHAIN_ID` / `NEXT_PUBLIC_LINEA_CHAIN_ID` to `59144` for production.
- Set `KEEPER_CONTRACT_ADDRESS` for server routes and keeper bot.
- Set `NEXT_PUBLIC_CONTRACT_ADDRESS` for the frontend.
- Set `NEXT_PUBLIC_LINEA_TOKEN_ADDRESS` (`0x1789e0043623282D5DCc7F213d703C6D8BAfBB04` on Linea Mainnet).
- Set `INDEXER_START_BLOCK` and `NEXT_PUBLIC_CONTRACT_DEPLOY_BLOCK` to the new deployment block.
- Set `NEXT_PUBLIC_LINEA_RPCS` if you need to pin reliable production RPCs for wallet broadcast.
- Keep `NEXT_PUBLIC_CONTRACT_HAS_TOKEN_GETTER=1` and
  `NEXT_PUBLIC_CONTRACT_REQUIRES_EPOCH_BOUND_BETS=1` enabled for V11. This makes a
  missing epoch-bound bitmap bet selector fail before signing instead of falling back.

## Scripts

- `npm run dev:ui` - run frontend in dev mode
- `npm run indexer` - run the history/indexer watcher that fills SQLite from the deploy block
- `npm run bot` - run keeper bot once (auto-loop inside bot)
- `npm run bot:supervisor` - local/dev supervisor for bot + indexer with backoff
- `npm run dev` - run UI + supervisor in parallel (`bot:supervisor` also starts the indexer)
- `npm run build` - production build
- `npm run start` - run production server on port `3001` (`npm run start:3000` serves default port `3000`)
- `npm run health:prod` - fail-fast external health probe for runtime + data-sync
- `npm run health:prod:summary` - compact health preflight; use full `health:prod`
  for saved launch evidence
- `npm run typecheck` - Next.js route type generation (`next typegen`) + TypeScript checks (`tsc --noEmit`)
- `npm run lint` - ESLint checks
- `npm run test:contract:v11:summary` - run local V11 EVM invariants
- `npm run proof:contract-compile:v11:summary` - verify reproducible V11 Solidity compilation provenance
- `npm run proof:contract-compiler-advisories:v11:summary` - verify compiler advisory coverage for `solc 0.8.36`
- `npm run proof:contract-deployed:v11:mainnet-manifest:summary` - verify Linea Mainnet pre-deploy / deployed manifest parity
- `npm run deploy:v11:mainnet` - dry-run (default) or confirmed Linea Mainnet V11 deployment
- `npm run smoke:http` - smoke-check the local app/API on `http://localhost:3000` (pass `SMOKE_BASE_URL=http://127.0.0.1:3001` when running against `npm run start`)
- `npm run smoke:browser` - click through the main UI in a real browser (Hub, Chat, Analytics, Leaderboards, White Paper, FAQ) using local Chrome/Edge
- `npm run check` - run the normal local gate: lint, business logic tests,
  fetch-timeout and stored-number parsing tests, P1 hardening suites, V11
  contract invariants, indexer storage, SQLite operations, runtime monitoring
  drill, build, typecheck, HTTP smoke, and browser smoke with Auto-Miner
  failure/recovery scenarios enabled

## Environment notes

- Never commit real secrets (`.env` is ignored by git).
- Keep only templates in repo (`.env.example`, `.env.local.example`).
- Any variable prefixed with `NEXT_PUBLIC_` is exposed to the client bundle.
- Chat keeps only the latest 100 messages in SQLite; indexed game history is stored in full from the configured deploy/start block.
- If you run only `npm run dev:ui`, gameplay works but indexed history/analytics storage will stay empty until `npm run indexer` (or `npm run dev`) is running against the same `LORE_DB_PATH`.
- When the configured contract address changes, non-current contract-scoped indexer/storage data is retained by default. Set `LORE_ALLOW_CONTRACT_SCOPE_PURGE=1` only after taking a DB backup if you intentionally want startup to remove non-current scoped data and `data/lore-v*.sqlite*` artifacts.

## Health / Admin

- `/api/health/data-sync` shows whether indexed epochs/jackpots are actually being written to SQLite, plus the live `dbPath` and deploy block the server is using.
- `/api/health/runtime` shows lightweight in-process hot-API metrics (cache hits, stale serves, background refreshes, latency).
- `/admin` now surfaces both of those health views so you can quickly see whether the indexer/storage layer is healthy or the app is still relying on request-time fallbacks.

## Security notes

- Private vulnerability reporting scope and research boundaries are documented in [SECURITY.md](SECURITY.md).
- Frontend CSP/security headers are enforced in [proxy.ts](proxy.ts).
- Mainnet startup now fails fast if critical runtime env is missing for web, indexer, bot, or DB-backed server paths.
- Governance migration guidance for the next contract deployment is in `docs/governance-migration.md`.
- Final pre-launch gate is documented in [docs/mainnet-readiness-checklist.md](docs/mainnet-readiness-checklist.md).
- Current rollout status is tracked in [docs/mainnet-status-board.md](docs/mainnet-status-board.md).

## Production topology

- Treat the Next app, indexer, and keeper as separate long-running services. Do not rely on a single `npm run start:all` style process for production supervision.
- The checked-in [ecosystem.config.cjs](ecosystem.config.cjs) reflects that split directly: `lore-site`, `lore-bot`, `lore-indexer`, `lore-monitor`, and scheduled `lore-backup` / `lore-chain-audit` jobs are supervised independently.
- SQLite runs as a hardened single-node store with a persistent external volume (`LORE_DB_PATH` outside the repo checkout) and scheduled backups; optional Upstash Redis backs shared rate limiting, replay nonces, and keeper locks when configured.
- Mainnet deploys should use an explicit private RPC via `KEEPER_RPC_URL`; do not rely on public fallback RPC ordering for production writes.
- Keep `/api/health/runtime` and `/api/health/data-sync` behind secret-backed diagnostics access, and wire external alerts to stale indexer heartbeat / lag.
- A concrete host-side runbook is in [docs/production-runbook.md](docs/production-runbook.md).

## Deploy

Recommended flow:

1. `npm run lint`
2. `npm run typecheck`
3. `npm run build`
4. `npm run smoke:http` against your local/prod-like server (`SMOKE_BASE_URL=http://127.0.0.1:3001` for `npm run start`)
5. deploy with your preferred single-node host

For contract deployments, do not keep a single EOA as live owner. Prefer a Safe multisig, or a timelock controlled by a Safe multisig.

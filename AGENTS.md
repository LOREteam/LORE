# AGENTS.md

Project-specific operating contract for `linea-miner`. Generic workflow, safety, and context hygiene live in global `GEMINI.md`; keep this file concise and free of duplicates.

## Repo Map

- `contracts/LineaOreV11.sol` — Solidity V11 contract (plus `*.compilation.json`, `*.compiler-config.json`).
- `app/` — Next.js App Router UI (`LineaOreClient.tsx`, `LorePage.tsx`, `components/`, `hooks/`, `api/`, `admin/`, `lib/`).
- `server/` — SQLite persistence & keeper signing safety (`db.ts`, `storage.ts`, `keeperSigningSafety.ts`).
- `config/` — ABI, env parsing, V11 Sepolia/Mainnet deployment manifests, runtime/public config.
- `bot.ts`, `scripts/indexer.ts` — bot & chain indexer; `scripts/` — verification, proof, smoke, and deploy scripts.
- `docs/current_state.md` — current repo truth (read summary, blockers, and next steps first). Use `docs/agent-progress.md` only for durable progress on multi-session or >5-file tasks.
- `.agents/rules/gemini-drive-bridge.md` — Hybrid Gemini Web (`Neon xHigh` → `Carbon High` → Antigravity) offloading & quota-switching rule via Google Drive folder `Antigravity-Bridge-Miner` (`13ErC95FCuIMgvE3PImTsMueUf0j2ILkV`).

## Project Safety & Boundaries

- Never perform wallet access, signing, RPC writes, live-chain transactions, or deployments without fresh explicit approval. Local tests, previews, simulations, fixtures, diagnostic routes, or historical approvals never authorize live-chain or funds work.
- Treat `contracts/`, Web3 transactions, wallets, `scripts/indexer.ts`, `server/` persistence, auth, and operator scripts as high risk: keep diffs narrow with explicit validation; do not alter protocol assumptions, funds movement, or experimental flows without approval.
- Never open, checkpoint, restore, overwrite, delete, or mutate a configured persistent/external database (`LORE_DB_PATH`) for diagnostics; use an isolated clone or task-owned OS-temp `LORE_DB_PATH`.
- Do not optimize away intentionally frequent user-visible refreshes: live game state and real-time UI freshness are product behavior.
- Never claim real-world behavior from simulations alone; never revert unrelated worktree changes.
- Keep secrets redacted (`.env*`, keys, mnemonics, Privy sessions, webhooks, Sentry DSNs, DB URLs, keyed RPC URLs). Exclude `.env*`, `.next/`, `.next-check/`, `.next-isolated/`, `.tmp/`, `artifacts/`, `cache/`, `coverage/`, `dist/`, `logs/`, `node_modules/`, `out/`, `playwright-report/`, `test-results/`, `typechain-types/`, and `*.tsbuildinfo` from recursive searches; keep `.codexignore` updated when new heavy generated paths appear.

## Web3 & Frontend Invariants

- Contracts/Web3: check reentrancy, replay, duplicate tx, nonce/pending behavior, late actions, epoch/block timing, overflow/large values, ABI compatibility, and frontend/indexer assumptions.
- Wallet flows: verify rejected, reverted, pending, success, failure, wrong network, reconnect/reload, mobile Web3 browser, clean-wallet first action, and explorer links when relevant.
- React/UI: preserve hook order; avoid render-time async side effects, duplicate sends, stale local/session recovery, and silent no-ops; keep action states clear (`preparing`, `signing`, `pending`, `success`, `failed`, `rejected`, `degraded/stale`); check mobile layout, overlays, side panels, number typography, reward/jackpot visibility, and recovery messages when touching UI.

## Verification & On-Demand Runbooks

- Prefer compact `:summary` scripts by default to save context; run full commands only when diagnosing a failure:
  - `npm.cmd run typecheck:summary`, `npm.cmd run lint:summary`, `npm.cmd run test:logic:summary`, `npm.cmd run test:contract:summary`, `npm.cmd run build:summary`, `npm.cmd run health:prod:summary`
  - Heavy/runtime checks (run one at a time, never in parallel): `npm.cmd run smoke:browser`, `npm.cmd run load:http`, `npm.cmd run build`.
- Prefer production behavior or importable executable seams over brittle source assertions. Update docs/tests when CLI flags, env vars, API fields, schemas, persistence formats, or operator commands change.
- Read on-demand runbooks ONLY when the task requires them:
  - Background servers, watchers, browsers, load tests, heavy installs/builds, or process cleanup: `docs/process-lifecycle.md`.
  - Browser, wallet, smoke, or remote-site automation: `docs/browser_automation.md`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

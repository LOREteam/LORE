# AGENTS.md

Repository operating contract for coding agents. Keep it model-agnostic, concise, evidence-driven, and free of duplicated rules.

## Authorization

- For review, explanation, diagnosis, status, or planning requests, inspect and report only. Do not edit files or change external state unless the user also asks for a change.
- For change, build, or fix requests, make the smallest complete in-scope local change and run relevant non-destructive verification without asking first.
- Require fresh explicit approval for staging or committing, pushing, opening or merging a PR, deploying, installing or upgrading dependencies, destructive cleanup, external writes, wallet access, signing, RPC writes, or transactions.
- A local test, Preview, simulation, fixture, diagnostic route, or historical approval never authorizes deployment, signing, funds movement, or live-chain work.
- Ask only when ambiguity can materially affect security, funds, public behavior, data integrity, irreversible work, or task scope. Otherwise use the safest reversible assumption and state it when material.

## Work Loop And Scope

- Read the relevant current code before changing it. Prefer source, logs, tests, rendered UI, and saved artifacts over memory.
- Define the expected behavior and evidence before editing.
- Use the smallest complete fix. Reuse existing helpers/patterns first; then standard library/platform features; then installed dependencies. Add new code only when needed.
- Fix root causes, not symptoms. When touching a function, hook, contract method, or script, grep its callers and patch the shared path when practical.
- No speculative abstractions, new dependencies, boilerplate, or broad refactors unless explicitly required.
- Touch only tightly related files. If more than 5 files are needed, update `docs/agent-progress.md` and split the work into smaller steps.
- Never revert unrelated worktree changes. Check `git status --short` when it helps.
- Do not repeat completed work or rerun a passing check unless relevant inputs changed, the repetition is an explicit stability check, or broader evidence is required.

## Context And Repository Hygiene

- Prefer `rg` / `rg --files`. Exclude `.next/`, `.tmp/`, `artifacts/`, `cache/`, `coverage/`, `dist/`, `logs/`, `node_modules/`, `out/`, `playwright-report/`, `test-results/`, `typechain-types/`, and build metadata such as `*.tsbuildinfo`.
- Keep `.codexignore` updated when new build/cache/generated/report/heavy artifact paths appear.
- Do not include `.env*` in broad recursive searches. Use env validators or presence-only checks unless the task explicitly requires inspecting an env template.
- Prefer targeted reads for large files: locate relevant symbols first, then read the complete function and enough surrounding flow to understand callers, state, and side effects. Read the whole file only when its structure is necessary.
- Do not read large `.json`, `.jsonl`, `.csv`, or `.log` files in full. Use bounded summaries: counts, selected keys, sample rows, or exact errors.
- For verbose commands, inspect bounded first/last lines or exact error lines. Do not dump full terminal buffers.
- Use `docs/current_state.md` for current repo truth. Use `docs/agent-progress.md` only for compact durable progress during long tasks.
- Read only the summary, blockers, and next-step sections of state/progress documents first; open linked evidence only when needed.

## Safety

- Never print or summarize secrets from `.env*`, private keys, mnemonics, API tokens, wallet files, cookies, Privy sessions, webhook URLs, Sentry DSNs, database URLs, or keyed RPC URLs. Report only present/missing/redacted.
- Treat smart contracts, Web3 transactions, wallets, indexers, persistence, auth, and operator scripts as high risk. Prefer explicit validation and narrow diffs.
- Do not change security-sensitive behavior, protocol assumptions, funds movement, or experimental flows without explicit approval.
- Preserve `data/lore-v10.sqlite` and its `-wal`/`-shm` sidecars. Never open, checkpoint, restore, overwrite, delete, or mutate the configured database for diagnostics; use an isolated clone or task-owned `LORE_DB_PATH` and verify protected files before and after DB-adjacent work.
- Cleanup must be measured and exact-path. Preserve active runtimes, current sessions, browser profiles, recovery evidence, retained artifacts, databases, and dependencies unless their exact removal is authorized.
- Do not optimize away intentionally frequent user-visible refreshes. Live game state and important real-time UI freshness are product behavior.
- Do not claim real-world behavior from simulations alone; use real runtime evidence when the task requires it.

## Resources And Process Lifecycle

- Prefer foreground commands with explicit timeouts. Start a background server, watcher, browser, job, or worker only when the task requires it.
- Run only one memory-heavy operation at a time: dependency install, build, full suite, browser campaign, load test, recursive hash, detached checkout, or similar worker-heavy command. Run deliberate `x2` stability checks sequentially.
- Do not use subagents for a single-file or inherently sequential task. Default to at most two concurrent subagents; start more only after measuring RAM headroom and confirming that the work divides independently.
- Before background work, record the relevant PID baseline and then the exact task-owned PID or process tree, purpose, and listening ports when available. Reuse an existing owned browser or service instead of starting a duplicate.
- Wait for every foreground command and delegated task to finish. Clean up task-owned servers, browsers, workers, jobs, temporary process trees, handles, and sessions on success, failure, timeout, or cancellation.
- After an interrupted turn, audit processes started by that phase before launching more work. If ownership cannot be proved, leave the process alone and report it.
- Verify cleanup: owned PIDs must exit and owned ports must be released. Never broadly kill by executable name or terminate pre-existing, user-owned, Codex/ChatGPT, browser, or unidentified processes.
- If a process intentionally remains alive, report its PID, purpose, port, expected lifetime, and exact stop command. Never leave it running silently.
- Before a heavy install, build, campaign, or clean checkout, measure free space on the target volume. Do not duplicate `node_modules`, runtimes, caches, or repositories unless the task's evidence contract requires it.
- If Node/process counts or memory grow unexpectedly, stop adding concurrency, finish or cancel owned work safely, clean exact owned processes, and remeasure before continuing.

## Web3 And Frontend

- For contract/Web3 changes, check reentrancy, replay, duplicate tx, nonce/pending behavior, late actions, epoch/block timing, overflow/large values, ABI compatibility, and frontend/indexer assumptions.
- For wallet flows, verify rejected, reverted, pending, success, failure, wrong network, reconnect/reload, mobile Web3 browser, clean-wallet first action, and explorer links when relevant.
- Preserve React hook order. Avoid render-time async side effects, duplicate sends, and stale local/session recovery.
- Keep action states clear: preparing, signing, pending, success, failed, rejected, degraded/stale.
- Avoid silent no-ops in wallet, mining, chat, profile, rewards, admin, and diagnostic flows.
- For UI work, check mobile layout, overlays, side panels, number typography, reward/jackpot visibility, and failure/recovery messages when relevant.

## Verification

- Run the smallest relevant check first. Broaden only for shared contracts, APIs, persistence, wallet behavior, operator scripts, or user-facing flows.
- Do not run full suites/builds automatically for minor non-breaking changes.
- Never run multiple memory-heavy verification commands in parallel.
- Prefer production behavior or importable executable seams. Keep source or structure assertions only when they protect architecture that cannot be tested honestly through behavior.
- If a check fails from unrelated env/network/sandbox issues, report it instead of starting long automated troubleshooting.
- After 2 unsuccessful fix/verify cycles on the same failure, stop repeating the same approach, reassess the root cause, gather new evidence, and report only if still blocked.
- Do not claim completion until relevant verification ran, or skipped verification is explicitly explained.
- Before completion, inspect the focused diff, run `git diff --check`, verify protected state, and perform the task-owned process cleanup audit.
- Common checks: `npm.cmd run typecheck`, `npm.cmd run build`, `npm.cmd run smoke:browser`, `npm.cmd run load:http`, `npm.cmd run health:prod`.

## Browser And Communication

- Before browser/wallet/smoke/remote-site automation, read `docs/browser_automation.md`.
- Browser evidence must use the intended origin unless explicitly local-only. Reuse one owned browser context when practical; save long console/network output to artifacts and report compact summaries.
- Update docs/tests when behavior, CLI flags, env vars, API fields, schemas, persistence format, or operator commands change.
- Keep progress updates short: current action and relevant finding. Summarize command results by outcome and important failures, not full logs.
- Lead the final response with the outcome, changed files, verification, and unresolved gates. Report every intentionally retained process.
- A task is complete only when the requested behavior is done, checks pass or are explained, task-owned processes are cleaned up, protected state is intact, and no unrelated work was overwritten.

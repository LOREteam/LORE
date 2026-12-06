# Remaining Worklist

Last updated: 2026-11-28. This is the active queue. Historical detail belongs
under [`docs/archive/`](archive/).

## P0: trustworthy local release candidate

- [x] Align the wallet-model contract with truthful unavailable balances:
      invalid cache is `null`, not a fabricated `0.00`; focused test and the
      isolated business runner passed.
- [x] Run bounded cleanup: the final dry-run reports `0` matched and `0`
      would-delete; all `4` configured whole targets were absent/skipped, while
      protected `.tmp` recovery-prefix children were excluded. Exact-path cleanup
      removed `2092` ignored cache/debug files (`286147895` bytes) plus ordinary
      regenerated `.next` (`3` files, `21423` bytes) and five old `.serena`
      cache/log files (`73911` bytes), then six unreferenced old summary/console
      files (`10998` bytes), three more regenerated `.next` copies (`9` files,
      `64269` bytes), and an empty `output/`: `2115` files / `286318496` bytes total.
      Runtime dependencies, current test/release
      evidence, recovery assets, project data, and SQLite files were retained.
      A subsequent bounded apply removed `0 B`: the active
      `.tmp-npm-runtime-115` runtime, protected `.tmp` recovery children,
      historical artifacts, and unchanged protected SQLite base were retained.
- [x] Preserve a quiescent no-overwrite external backup of `data/lore-v10.sqlite`
      (`C:\Users\bogda\lore-db-backups\lore-v10-20261125-319488.sqlite`, SHA-256
      `4EA3ECB92D5EFD081030F1C10E84C444E75460E628BB216FD063E72941BF38F7`), and
      with explicit owner authorization (`2026-11-27`) retire/remove obsolete
      `data/lore-v10.sqlite` and repo-local recovery directories
      (`.tmp/protected-db-recovery-exact-20260823/`, `.tmp/shm-reconstruct-main-20260823/`)
      while keeping SQLite work isolated on task-owned OS-temp paths.
- [x] Safely upgrade dependencies to eliminate all critical advisories (`next 16.4.6`,
      `@sentry/nextjs 10.78.0`, `@privy-io/react-auth 3.52.1`, `@privy-io/wagmi 4.0.20`,
      `wagmi 3.7.11`, `viem 2.57.17`, `react`/`react-dom 19.3.1`, `tailwindcss 4.3.5`,
      `playwright-core 1.65.1`, `tsx 4.23.15`, `@ethereumjs/* 10.1.3`, and overrides
      for `axios 1.21.1`, `sharp 0.35.5`, `shell-quote 1.12.0`, `follow-redirects 1.16.3`,
      `source-map-js 1.2.4`, `browserslist 4.29.6`, `postcss 8.5.33`), fix
      `app/hooks/useRecentWins.ts` `react-hooks/immutability`, update `next.config.mjs`
      (`@sentry/nextjs/config` + `@coinbase/wallet-sdk` / `mppx/client` / `@stripe/stripe-js` /
      `@x402/svm/exact/client` aliases), and keep `audit-p1-behavior.mjs` compatible with
      Node `24.14.0` `assert.Assert`.
- [x] Eliminate **12 `high` production dependency advisories** (`proof:deps` & `proof:deps:all`
      now pass with `0` high and `0` critical advisories via `js-yaml 4.3.2` and `zod 4.6.7`).
- [x] Formally verify all `7` `solc 0.8.36` compiler advisories against SHA-256-checked
      `contracts/LineaOreV11.sol`, compiled OpenZeppelin imports, and generated `#utility.yul`
      (`proof:contract-compiler-advisories:v11:summary` passes fail-closed with `0` applicable bugs).
- [x] Upgrade and verify **LineaOreV11 (V11.2, configurable block-anchored `epochBlocks`)** provenance (`contracts/LineaOreV11.compilation.json`
      via `check-contract-compilation-provenance.mjs --target=v11`, `16564` runtime bytes,
      `16511` executable bytes, live Linea Sepolia `0x5447fbc8db5f9a0ad749acb1562b7458769b40c6`
      @ block `33913826`, `epochBlocks = 10`), retiring V9/V10 contracts and archiving historical Sepolia targets
      (including V11.2 30-block `0x427a8bf3661d9786b16630061675b28f1c454515`, V11.1 `0x04ea2a646699ca02dfc87bf3aece1900687b0ee0`, and prior V11.0 `0xf38f9bfafbf03eb6ae9ba35e905d6d947de98fba`).
- [x] Prepare Mainnet deploy script & manifest (`scripts/deploy-v11-mainnet.ts`,
      `config/lineaV11MainnetDeploymentManifest.json`, `scripts/verify-v11-mainnet-deployment-manifest.mjs`,
      and `scripts/test-v11-mainnet-deployment-manifest.mjs`).
- [x] Consolidate branch `codex/repo-cleanup`, bind `sourceArtifactGitSha` in V11 Sepolia/Mainnet
      manifests on clean commits, and seal production build provenance (`npm run build:sealed`).
- [ ] On the final immutable SHA, run a detached clean checkout with fresh `npm ci`, hosted
      Linux/Windows CI, HTTP/browser smoke, 50-epoch Sepolia soak on `0x04Ea2A64...`, and the
      supported final security scan when disk and entitlement permit.
- [x] Fix local `next.config.mjs` Sentry plugin behavior so `sentry-cli` release
      calls only run in `CI`/`VERCEL`/`SENTRY_UPLOAD_SOURCEMAPS=1`, and pass
      isolated `build:isolated` (`39` routes, `35/35` static pages, TypeScript
      `11.7s`), `tsc --noEmit`, `lint:summary` (`670` files, `0` errors),
      `run-business-logic-summary.mjs` (`0` assertion failures), and
      `run-p1-hardening-tests.mjs` (`41/41`).
- [x] Locate and verify the already-present isolated Node `24.5.0` + npm
      `11.5.1` toolchain under `.tmp-npm-runtime-115/`. Keep the resolver and
      version pin strict.
- [x] Pass the full isolated business suite and P1 hardening suite (`41/41`) on
      the current worktree. Clean-checkout detached SHA CI still remains open.
- [x] Refresh `docs/release-candidate-current.md` (`17` post-`c55294383` candidate paths, `31`
      retained/excluded `artifacts/` evidence paths), fix V11 `0.94` grid multiplier /
      `rolloverAmount` plumbing / `2h`+`72h` jackpot windows / `FAQ` & `WhitePaper` copy /
      `useRewardScanner` Near-Miss claim detection, verify live Sepolia V11 Epochs `1–3` &
      signed revert `0x5c3bd781...`, and re-pass `tsc --noEmit`, `lint:summary` (`670` files),
      `run-p1-hardening-tests.mjs --include-evm` (`42/42`), `run-business-logic-summary.mjs`
      (`0` assertion failures), `audit-p1-behavior.mjs` (`5876/6412`, `91.64%`), and
      `smoke:browser` before local commit on `codex/repo-cleanup` (no `git push`/PR/deploy).
- [x] Bind `scripts/live-round-canary.ts`, `v11-runtime-identity.ts`,
      `verify-v11-sepolia-deployment-manifest.mjs`, and `analyze-live-canary-proof.mjs`
      to [`config/lineaV11SepoliaDeploymentManifest.json`](../config/lineaV11SepoliaDeploymentManifest.json)
      (`0x5447fbc8db5f9a0ad749acb1562b7458769b40c6`, `33913826`), migrate V10 script/gate/doc
      references to V11, fix `smoke-live-state-recovery.mjs` (`8/8` PASS), harden `indexer.ts`
      for `100`-block dRPC slicing & common head agreement, and re-pass `typecheck`, `eslint`,
      `test:p1-hardening:all`, `test:logic`, and `test:contract:v11`.
- [ ] Run and seal the supported final security scan of the exact immutable
      launch SHA. Existing scans are historical patch evidence, not final-SHA proof.
- [ ] Obtain green hosted Linux/Windows CI for the exact final commit.

## P1: local engineering

### P1.10 behavioral extraction

- [x] Committed audited baseline at `d3916c37d`: `5387/6166` behavioral assertions
      (`87.37%`) across `106` modules; the coordinator has `95` direct runner
      imports, `2` side-effect imports, and `95` direct runner calls.
- [x] Latest local schema-v2 packet reports `5875/6411` behavioral assertions
      (`91.64%`) with `536` source operands across `113` modules (`--self-test` `17/17`).
      The v2 denominator includes all
      Node 24 assert methods and the source count includes confirmed transparent
      transitive bindings, so it is not directly comparable to schema v1.
- [x] Move the awaited Preview runner under the existing release-evidence
      wrapper while preserving order and inert import; that step reduced direct
      coordinator fan-out to `93/2/93`.
- [x] Move the cohesive wallet action/external boundary pair under a dedicated
      wrapper without changing order or await semantics; direct coordinator
      fan-out became `92` imports, `2` side-effect imports, and `92` calls.
- [x] Move metadata, public presentation, direct-route SSR, and FAQ/public copy
      under a synchronous public-experience wrapper in their exact order;
      direct coordinator fan-out became `89/2/89`.
- [x] Move production runtime env/config/strict/network-matrix tests under one
      synchronous domain wrapper in their exact order; direct coordinator
      fan-out became `86/2/86`.
- [x] Move release documentation, mainnet proof policy/output, and chain-proof
      policy under one synchronous wrapper in exact order; direct coordinator
      fan-out is now `83/2/83`.
- [x] Move launch command-map, readiness, proof redaction/templates, and process
      model under one exact-order wrapper; direct coordinator fan-out is now
      `79/2/79`.
- [x] Move client runtime polling, chat polling/content, and game-data
      presentation under one exact-order synchronous wrapper; direct coordinator
      fan-out is now `76/2/76` without changing leaf order or assertions.
- [x] Move data-sync health, admin policy, and admin presentation under one
      exact-order synchronous wrapper; fan-out is now `74/2/74`.
- [x] Extend the existing wallet-boundary wrapper with error-shell, dialog, and
      funding runners in their original action/external/error/dialog/funding
      order; direct coordinator fan-out is now `71/2/71`.
- [x] Replace four route-error source checks with execution of the real effect,
      eight wallet transfer/precision source checks with real hook outputs, and
      four live-canary role/integer source checks with real inspection-mode CLI
      children. All supported roles are exercised explicitly after independent
      review closed the initial A/B coverage gap.
- [x] Execute the real rebate route in fresh children for bigint-safe cached
      epochs, claimable/recent filtering, and exact-multicall fallback. The
      frozen exact5 packet (`9CA4F5...`) is `102/15/87`; independent review
      found no P0/P1/P2 issue.
- [x] Execute real inspection-only release CLI validation for Sepolia-only
      canary admission and canonical bounded diagnostics values. The frozen
      exact4 packet (`DA09766...`) is `794/306/488`; independent review found
      no P0/P1/P2 issue.
- [x] Replace eight reward-scanner source checks with isolated executions of the
      real `useRewardScanner` hook. Exact intent/timeout, latest batch hash,
      synchronous claim locking, wallet switching, and cache invalidation before
      and after receipt certainty pass focused x2; the frozen test SHA is
      `C45433A8...`, module `118/17/101`, with no independent P0/P1 issue. The
      synthetic synchronous React primitive runtime is not browser lifecycle evidence.
- [x] Upgrade the audit to schema v2: count direct and named Node assert APIs,
      fail closed on unknown dot/computed/named forms, resolve lexical symbols,
      follow only transparent source projections, and preserve effectful
      Preview/campaign/spawn/CLI return barriers.
- [x] Extract and cover manual bet storage restore/persist behavior, including
      restore-before-persist on browser mount, plus Auto-Miner scoped
      read/write/removal and denied-localStorage behavior.
- [x] Replace `85` source-regex assertions across wallet presentation/models,
      release helpers, rebate normalization/cache, sanitized Preview children,
      FAQ/White Paper, runtime health, reward scanning, signoff finality,
      error-boundary SSR, hermetic CLI, wallet retry/config, and public
      read-model routes, runtime-health route/auth, BackupGate, funding UI, and
      manual-bet notification phases with executed behavior checks; AdminOps also
      distinguishes read-only `on`, `off`, and unavailable state. Focused runners,
      TypeScript, and the exact audit/self-test pass.
- [x] Relative to the `5576/6285` working-tree snapshot, reduce the official
      source-operand count by `63` while adding `92` behavioral assertions for release-artifact bounds,
      wallet/manual/Auto-Miner SSR, rebate freshness, runtime recovery, mobile
      mining, public metadata, Preview child-env behavior, Privy timeout
      suppression, and the Share-on-X intent. Preserve remaining structural contracts.
- [x] Additional P1.10 pass exported `readTutorialDismissed` / `TUTORIAL_STEPS`
      and SSR-rendered `FirstVisitTutorial`, `Leaderboards`, and `achievementDefs`
      checks in `test-business-tutorial-public-copy.mjs` and
      `test-business-public-presentation.mjs`, reducing source operands from
      `545` to `536` (`91.64%` behavioral). Continue replacing remaining source
      operands only when a stable public behavior seam exists; preserve meaningful
      policy/source bindings.
- [ ] Keep new assertions in focused domain modules, not coordinator bloat.

### P1.17 sealed performance evidence

- [x] Dual canonical/profiling provenance mechanism is implemented; current
      working-tree self-tests pass collector `87/87` (schema `4`, maximum
      duration `7200000`) and verifier `85/85` (schema `4`). A single raw
      page-timer chain now spans visible control, 90s native-hidden, and visible
      recovery phases; strict verification independently rejects broken hidden
      continuity, unhealthy controls, missing/forbidden Chromium switch
      evidence, hidden Long Task saturation, unthrottled/frozen cadence,
      truncation, API request-count mismatch, and summary tampering. A measured
      zero hidden request count is kept distinct from observed polling.
- [ ] On the final immutable clean SHA, seal the canonical/profile pair, run
      the 60–90 second headed native-hidden preflight, then one two-hour
      read-only loopback collection and strict verification. No current
      build/browser/DB/two-hour or real timer-throttling evidence is claimed by
      the self-tests.

### Privy embedded-modal boundary

- [x] Upgraded `@privy-io/react-auth` from `3.27.2` to `3.52.1` (re-opening verification
      of the provider-owned `Submit` accessible name and 24x24 close target
      previously recorded under `3.27.2` in
      [`privy-upstream-accessibility-boundary.md`](privy-upstream-accessibility-boundary.md)).
      The app-owned boundary checks remain free of internal DOM/CSS or `node_modules` overrides.
- [ ] After public HTTPS is valid, run the real embedded-modal keyboard, focus,
      dismissal, mobile Web3 provider, safe-area, connect/reconnect,
      clean-wallet, rejection/pending/revert, and recovery matrix. The accepted
      upstream exception does not close this QA.

### V10 Preview and consent boundary

- [x] Implement the exact canonical envelope binding target, provenance, roles,
      wallet set, caps, UUID challenge, matrix admission, canonical log, and
      one-shot authorization. The plan with `rounds=6` caps `3` approvals,
      `12` bets, and `5` resolves (`20` writes),
      `maxAffectedEpochs=11`, `34600000000000000` wei native gas, and
      `maxFailures=1`.
- [x] Make Preview publication atomic and bounded with stable log reread and
      fence-aware exact Markdown; acquire a repository-local one-shot tombstone
      and single-flight lease before RPC, then recheck provenance and consent
      immediately before the first write.
- [x] Pass the local packet: Preview environment `30/30` on the verified isolated
      Node `24.5.0` / npm `11.5.1` runtime, envelope `9/9`,
      analyzer `10/10`, store `10/10`, enforcement `2/2`, fee policy, focused
      release operations, exact-runtime TypeScript, targeted syntax checks, and
      diff hygiene. The full release-operations runner also passed with an owned
      OS-temp `LORE_DB_PATH`.
- [x] Make read-only public-environment inspection fixed-schema and secret-free.
      It now proves the local epoch-bound flag is `1`, the redacted RPC label is
      valid, and all execute gates are `0`; absent explicit network/address/token/
      deploy/indexer bindings remain visible as `null`.
- [x] Implement atomic Upstash Redis REST cross-host consent & lease adapter
      (`scripts/v10-preview-consent-remote.mjs`, strict HTTPS validation + Lua CAS
      one-shot tombstone, tested `5/5` in `test-v10-preview-consent-remote.mjs`).
- [ ] Run live cross-host Redis/Valkey parity against real Upstash/Valkey
      endpoints (no Redis/Valkey service running locally yet).
- [ ] Generate and review an actual Preview only on a clean immutable SHA with
      confirmed exact public configuration.

### Truthful public and wallet data

- [x] Global stats/leaderboards use atomic scoped materialization and revision
      invalidation with isolated scale/recovery regressions.
- [x] Global stats renders loading/ready/stale/unavailable honestly; failures
      are `503`/`no-store`, never zero financial data.
- [x] Wallet settings/Header/transfer history preserve unavailable data as
      unavailable and do not display unverified zero balances or totals.
- [x] Clean HeaderWalletCard (removed noisy timestamp clutter while retaining
      explicit `Stale`/`RPC error` indicators) and UI/HUD mobile clearance polish
      across Hub, Pool Chart, MobileTabNav, RewardsXpPanel, and FAQ Demo/Guide CTA.
- [x] Implement unified client-side Activity Ledger UI (`app/components/analytics/unifiedActivity.ts`
      + `AnalyticsActivityPanel.tsx`) merging indexed game bets/claims + wallet LINEA
      transfers under `All / Bets & Claims / Transfers` tabs with explicit partial-coverage
      labels. Full cross-browser indexer persistence for arbitrary ERC-20 transfers remains
      optional follow-up.

### Long-run tooling and topology

- [x] Soak status/log parsing is incremental, bounded, rotated, run-bound, and
      strict-analyzer gated.
- [x] V10 canary actions are admission/run/wallet-set bound with exact caps and
      runtime preflight validation.
- [x] Harden the local campaign runner to disable rebuildable `tsx` cache per
      child command, restore the environment fail-closed, and fail closed on
      child launch anomalies.
- [ ] Restart a new local SHA-bound campaign after adequate disk headroom;
      `local-20260821-final-r3` cycles 1–3 are historical and cycle 4 stopped
      on the now-fixed stale wallet-model expectation.
- [ ] Select and record the production-parity Redis/Valkey engine, exact
      version, immutable image digest, and Upstash-compatible REST parity, then
      execute `RATE_LIMIT_SCRIPT`, `KEEPER_DAILY_BUDGET_SCRIPT`, and
      `ROTATE_SESSION_SCRIPT` on that isolated runtime. These pins are absent
      and no Redis/Valkey binary/service is installed; Docker client `29.5.2`
      exists but its service/engine is stopped. A raw container alone will not
      prove the REST adapter.
- [ ] Exercise two web replicas, indexer/bot/monitor, shared limiter/lock,
      cross-host consent ledger, external persistent DB and backup/restore.

## Long-duration test campaigns

Detailed criteria are in [`testnet-hardening-plan.md`](testnet-hardening-plan.md).

- [ ] 2–4h read-only topology rehearsal.
- [ ] 6 unique-epoch signed canary after fresh Preview and separate bounded
      consent.
- [ ] After the consent-bound 6-epoch canary, run the 8–12h recovery campaign
      with controlled failures/reconciliation.
- [ ] Only after that recovery evidence, run the 24–48h soak with at least 50
      unique epochs and strict current-V10 proof.
- [ ] 2h P1.17 same-SHA native-hidden run.
- [ ] 6h HTTP load with exact latency/memory gates.
- [ ] Physical mobile/Privy HTTPS wallet matrix.
- [ ] 7-day staging observation with restore/reconciliation and alerts.

## V11 protocol policy

- [x] Routine local/prelaunch gates and active runtime paths are **V11.1**-oriented.
- [ ] Keep the known block-context randomness risk open (`lastBetBlock + 1` blockhash
      with emergency commit-reveal fallback); external VRF redesign remains deferred.
- [x] Require epoch-bound V11 bitmap mode in managed frontend, canary, and sign-off gates
      (`NEXT_PUBLIC_CONTRACT_REQUIRES_EPOCH_BOUND_BETS=1`, selector `0xd2815478`).
- [x] Bind active Sepolia verification to `0x5447fbc8db5f9a0ad749acb1562b7458769b40c6`
      at block `33913826` (`epochBlocks = 10`, `16564` B runtime), and maintain Mainnet pre-deploy readiness in
      `config/lineaV11MainnetDeploymentManifest.json` (`chainId: 59144`).

- [x] **V11.4 Pre-Mainnet Standing Order Limit Upgrade (100 → 1,000 rounds) & Bytecode Optimization:**
      Raised `MAX_STANDING_EPOCHS` in `contracts/LineaOreV11.sol` from `100` to `1000` (`public constant`), added `MAX_AUTO_SETTLE_EPOCHS = 250` chunking + overwrite protection, `uint16` schedule-delta overflow guard, `getTileData` single-pass unpack, and EIP-170 deduplication (`23,981` B runtime, `595` B headroom, `0` compiler advisories, local EVM 1,000-round + 250-settle verified). Deployed to Linea Sepolia (`0x935d811157e8d789794f64ec5efcccedef4c2ffb`, block `34069356`, tx `0x7709009f402a59227b251a6a26f4d7c5bf8d4599658ad5c69f65150dcb2c9f56`); frontend defaults `MAX_STANDING_EPOCHS` to `1000` (overridable via `NEXT_PUBLIC_MAX_STANDING_EPOCHS`). Mainnet deploy remains pending.

## External and live blockers

- [ ] G1–G14 remain `0/14 Complete`.
- [ ] Keep all `25` external/status blockers and `41` recorded mainnet
      environment failures open until refreshed canonical evidence changes them.
- [ ] Complete hosted TLS/HTTPS, Privy origins, ownership/randomness sign-off,
      processes, two replicas with real Redis/Valkey, DB restore, shared
      cross-host consent ledger, monitoring, P1.17 two-hour/mobile wallet QA,
      and final security/QA sign-off. Production HTTPS currently fails with
      `ERR_CERT_COMMON_NAME_INVALID`.
- [ ] Generate a fresh read-only current-V10 Preview only after a clean
      immutable SHA, detached `npm ci`, supported security scan/CI, runtime
      identity, and exact public configuration checks pass. A Preview
      authorizes nothing.
- [ ] Obtain separate exact consent bound to Preview, chain/address/SHA,
      wallets, caps, gas, transaction count, epochs, and stop conditions before
      any signing material is loaded or testnet write is sent.

## Non-negotiable safety rules

- Never print or persist secrets, private keys, mnemonics, sessions, wallet
  files, keyed RPC URLs, or private environment data.
- Local green checks and environment key presence never authorize deployment,
  approval, bet, claim, canary, soak, or any chain write.
- Do not call the project mainnet-ready while immutable-SHA evidence, P1.17,
  production-like topology, external gates, and final sign-off remain open.

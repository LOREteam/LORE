# Current State

Last updated: 2026-12-07.

This file is the current repository truth. Historical detail is retained under
[`docs/archive/`](archive/). The active queue is
[`remaining-worklist.md`](remaining-worklist.md); testnet campaign exit criteria
are in [`testnet-hardening-plan.md`](testnet-hardening-plan.md).

## Release-candidate snapshot

- Branch: `comprehensive_project_audit_optimization` (synced with `main` / `origin/main` at V11.5 baseline `15f11f819` plus final UI/hook polish).
- Active contract is **LineaOreV11 (V11.5, configurable block-anchored `epochBlocks = 10` on Sepolia, packed bet/standing-order selectors + EIP-2612 `depositWithPermit`)** on Linea Sepolia (`59141`) at
  `0xb5a2ef4521b47654f2c7939465af0514a7a8916f` (deploy block `34073689`, deploy tx
  `0x296c2a530d2000c79d5081e0f661149807cb80e5d8231f11a4d508b513828190`).
  `contracts/LineaOreV11.compilation.json` and `scripts/check-contract-compilation-provenance.mjs --target=v11`
  verify `runtimeBytecodeBytes: 24490`, `executableRuntimeBytes: 24437`, `eip170Limit: 24576` (`86` B EIP-170 headroom),
  `MAX_STANDING_EPOCHS = 1000` with `MAX_AUTO_SETTLE_EPOCHS = 250` chunking and overwrite protection, `uint16` schedule-delta overflow check, single-pass `getTileData`, `0` applicable solc `0.8.36` advisories, and
  `normalizedExecutableRuntimeSha256: 3ec5aba30935b1e27185cc400462839d7a7825413f21ad64bd87a9d3d4301a32`.
  Prior Sepolia V11.4 (`0x935d811157e8d789794f64ec5efcccedef4c2ffb`, block `34069356`) and V11.3 (`0x7ac83443b19c1673358ee994ad3e945757c43647`, block `33999512`) are archived in `historicalContractAddresses`.
  Previous Sepolia deployments (`0xf38f9bfafbf03eb6ae9ba35e905d6d947de98fba`,
  `0x985c71613bb73fac5653c253a8ba37cd0ec8ab9a`, `0x9fd7501d426c72fd8eeb6cc4f765547877e05e82`,
  V11.1 `0x04ea2a646699ca02dfc87bf3aece1900687b0ee0`, V11.2 30-block `0x427a8bf3661d9786b16630061675b28f1c454515`,
  and V11.2 10-block `0x5447fbc8db5f9a0ad749acb1562b7458769b40c6`)
  are archived in `historicalContractAddresses`; legacy `LineaOreV9.*` /
  `LineaOreV10.*` contracts and V9/V10 manifest/invariant scripts have been removed.
- Mainnet pre-deploy readiness: `scripts/deploy-v11-mainnet.ts` (dry-run default,
  chain ID `59144`, canonical LINEA ERC-20 `0x1789e0043623282D5DCc7F213d703C6D8BAfBB04`)
  and `config/lineaV11MainnetDeploymentManifest.json` (`deploymentStatus: "pending-deployment"`,
  verified by `scripts/verify-v11-mainnet-deployment-manifest.mjs`) are prepared;
  no Mainnet transaction or deployment has been sent.
- Candidate manifest [`docs/release-candidate-current.md`](release-candidate-current.md)
  tracks the V11.1 commit scope while preserving and `.gitignore`-excluding the `31`
  historical campaign files under `artifacts/final-sha-local-gates-12c4909c/` and
  `artifacts/test-campaign-2026-08-20/`.
- On `2026-11-28`, `proof:deps` and `proof:deps:all` reached `0` high and `0` critical
  advisories (`js-yaml 4.3.2`, `zod 4.6.7`), and `scripts/check-solidity-compiler-advisories.mjs`
  formally verifies all `7` `solc 0.8.36` bug-database entries as non-applicable
  against SHA-256-checked V11 sources and generated `#utility.yul` (`0` applicable bugs).
- On `2026-11-27`, with explicit owner authorization, the obsolete local V10
  database (`data/lore-v10.sqlite`, `319488` bytes) and repo-local recovery
  directories (`.tmp/protected-db-recovery-exact-20260823/`,
  `.tmp/shm-reconstruct-main-20260823/`) were removed from the workspace; the
  external snapshot backup `C:\Users\bogda\lore-db-backups\lore-v10-20261125-319488.sqlite`
  remains preserved outside the repository.
- Active runtime and launch gates are **V11-oriented** and require epoch-bound
  bitmap bets (`placeBatchBetsBitmapForEpoch`, selector `0xd2815478`).

## Protected database state

Retired on `2026-11-27` per explicit owner authorization: `data/lore-v10.sqlite`
(legacy Sepolia V9/V10 snapshot, `319488` bytes, `37` rows) and repo-local
recovery staging (`.tmp/protected-db-recovery-exact-20260823/`,
`.tmp/shm-reconstruct-main-20260823/`) were removed from the workspace because
active development/testing uses **LineaOreV11** and isolated OS-temp
`LORE_DB_PATH` databases. The quiescent external backup copy remains preserved
at `C:\Users\bogda\lore-db-backups\lore-v10-20261125-319488.sqlite`
(`SHA-256: 4EA3ECB92D5EFD081030F1C10E84C444E75460E628BB216FD063E72941BF38F7`).

## Recent local progress

- `2026-11-27`: Retired obsolete `data/lore-v10.sqlite` and repo-local recovery
  directories per explicit owner confirmation (external snapshot preserved at
  `C:\Users\bogda\lore-db-backups\lore-v10-20261125-319488.sqlite`); upgraded
  dependencies (`next 16.4.6`, `@sentry/nextjs 10.78.0`, `@privy-io/react-auth 3.52.1`,
  `@privy-io/wagmi 4.0.20`, `wagmi 3.7.11`, `viem 2.57.17`, `react`/`react-dom 19.3.1`,
  `tailwindcss 4.3.5`, `playwright-core 1.65.1`, `tsx 4.23.15`, `@ethereumjs/* 10.1.3`,
  and overrides for `axios 1.21.1`, `sharp 0.35.5`, `shell-quote 1.12.0`,
  `follow-redirects 1.16.3`, `source-map-js 1.2.4`, `browserslist 4.29.6`, `postcss 8.5.33`),
  eliminating all critical advisories; fixed `react-hooks/immutability` in
  `app/hooks/useRecentWins.ts`, updated `next.config.mjs` (`@sentry/nextjs/config`
  and `@coinbase/wallet-sdk` / `mppx/client` / `@stripe/stripe-js` /
  `@x402/svm/exact/client` aliases), disabled Next telemetry in summary runners,
  and added Node `24.14.0` `assert.Assert` compatibility to `scripts/audit-p1-behavior.mjs`;
  fixed cold-start SSR 500 fallback in `app/LorePage.tsx` when `getRecentWinsPayloadForRender()`
  rejects before timeout (`getInitialRecentWins()` + regression coverage in
  `scripts/test-business-direct-route-ssr.mjs`).
- `738b23617`: removed the demonstrably unused direct `autoprefixer`
  devDependency.
- `060bef83a` and `cec715a66`: converted MiningGrid presentation/loading
  checks into executable behavior.
- `19880845b`: added executable exact jackpot amount-format coverage.
- `3f79455a`: binds V10 canary proof actions to admission identity; this is not
  a signed canary or hosted proof.
- `d51b5bb02`: global-stats route now fails closed as `503`/`no-store`; the UI
  distinguishes loading, ready, stale, and unavailable instead of fabricating
  zero totals.
- `603c43b75`, `ef0359c95`, and `7a75f709f`: wallet balances preserve unknown
  as `null`/`—`, wallet settings render `Unavailable`, transfer-history errors
  hide unverified totals, verified zero remains `0.00`, and Header no longer
  masks a completed no-data read as perpetual loading.
- `2518babcf`: manual bet storage waits for browser restore before first persistence.
- `91f951731`, `c06a9bc9d`, and `e185c392e`: local campaign runner disables
  rebuildable `tsx` cache per child command and fail-closes launch/environment
  restore anomalies.
- `37bf7dbf8` through `7905dc764`: Hub CTA now routes an authenticated user
  without an embedded wallet into the existing wallet-creation flow; history,
  mobile rewards, canonical jackpot-share identity, direct public routes,
  indexing defaults, and opt-in Web Vitals received focused local hardening.
  The later `7905dc764` change is a recovery assertion only.
- Historical cleanup before the current packet removed only measured
  rebuildable artifacts: old Node/npm caches (about
  `1.00 GiB`), `.next`, `tsconfig.tsbuildinfo`, and eleven aged `.tmp` outputs
  (`4.4 MiB`). Dependencies, active runtime, campaign records, project data,
  browser/session data, the protected SQLite trio, and staged recovery assets were retained.
  Workspace cleanup now excludes recovery-prefix directories and fails closed on
  symlink/junction paths that resolve outside the repository.
- The current uncommitted P1.10 schema-v2 audit is `5808/6344` behavioral
  assertions (`91.55%`) with `536` source operands across `113` modules.
  Coordinator fan-out is `71` runner imports, `2` side-effect imports, and
  `71` direct calls; the audit self-test passes `17/17`. Schema v2 counts the
  full Node 24 assert surface, fails closed on unknown assert methods, resolves
  lexical bindings, and conservatively follows `readFileSync` data through
  transparent projections. It added `30` previously omitted assertions,
  removed one property-key false positive, and reclassified `31` confirmed
  transitive source-derived assertions; therefore its percentage is not
  directly comparable to the earlier schema-v1 `5775/6314` snapshot.
  Extraction remains partial. The
  latest seams execute public deposits/rebates/jackpots failure responses,
  normal/exact rebate limiter responses, bounded all-or-fail rebate-history
  reads, rewards-route and reward-summary checksum-address normalization,
  deposits limiter/normalization/corrupt-storage behavior, public read-model
  revision/cache-key propagation, Wallet Settings focus-trap wiring, funded
  auto-resolve ordering, and wallet-transfer dedupe/address/precision/decode-failure behavior,
  SSR rebate freshness without network access, corrupt sound-storage cleanup,
  ErrorCatcher/global-error console sanitization, lazy tab fallback semantics, inert browser auto-resolve
  configuration, bounded retry parsing, Auto-Miner persistence, manual-bet notification phases,
  runtime-health route/auth wiring, BackupGate recovery copy, funding/bet panel
  SSR, Wallet Settings dialog/mobile/export/resolver presentation, truthful
  AdminOps read-only `on`/`off`/`unknown` state, sanitized wallet-signature
  fallback warnings, and all six current bounded AdminOps JSON-reading seams
  instead of source matching. The direct-route seam now executes real LorePage
  and LineaOreClient default/explicit tab propagation into runtime and renders a
  distinct runtime-returned tab, also without source matching. The Preview boundary
  fixtures now use uniquely named, extracted artifact-mutation callbacks, which
  removed `24` audit false positives without reclassifying the two intentional
  startup-order source assertions. Six fixture restoration/marker reads now remain
  behaviorally classified through a byte-identical helper rather than being
  mistaken for source inspection. Root metadata/indexing and canonical jackpot
  share/CTA behavior now run through isolated environment probes, exported policy,
  and SSR; wallet-scoped rebate/deposit/achievement/chat cache tests now exercise
  valid normalization plus malformed-address rejection. The health probe compares only boolean environment
  identity so assertion failures cannot dump `process.env`. Earlier seams cover the exact Share-on-X
  intent, client runtime/content order, Privy timeout
  suppression, chat/reduced-motion/resolver state,
  runtime-health redaction/SSR, and import-safe Preview environment behavior. The exact
  isolated Node `24.5.0` / npm `11.5.1` runtime passed the complete Preview
  environment suite, exact npm typecheck, the full release-operations runner,
  and the full isolated business suite. The latter two used owned OS-temp
  SQLite paths. The newest focused seams execute the real route error effect,
  wallet-transfer partial-coverage propagation, bigint-safe page/game balance
  formatting, and live-canary role/integer validation. The wallet-boundary
  wrapper now preserves action/external/error/dialog/funding order while
  reducing coordinator fan-out from `74/2/74` to `71/2/71`. No runtime was
  downloaded or installed in this packet. The newest exact probes add bigint-
  safe rebate route cache/watermark behavior and inspection-only release CLI
  range/canonical-integer validation.
- Three CLI modules (`monitor-runtime-health.mjs`, `smoke-browser.mjs`, and
  `check-sqlite-startup.mjs`) now load combined dotenv only on direct execution,
  so ordinary read-only imports no longer inject signing variables. A synthetic
  dotenv regression and the full isolated suite pass.
- The local V10 Preview/consent implementation is complete. Its exact canonical
  envelope binds the Sepolia target, provenance, role set, wallet set, caps,
  UUID challenge, matrix admission, canonical log, and one-shot authorization.
  The current plan with `rounds=6` caps `3` approvals, `12` bets, and `5`
  resolves (`20` writes total), `maxAffectedEpochs=11`,
  `34600000000000000` wei maximum native gas, and `maxFailures=1`.
- Preview publication is atomic and bounded; it stably rereads the canonical
  log and uses fence-aware exact Markdown parsing. A repository-local one-shot
  tombstone and single-flight
  lease are acquired before RPC; provenance and a second strict checker run
  before the first write. These local controls do not replace a transactional
  cross-host ledger, and a coherent local attacker can still rewrite local
  artifacts; this is not a cryptographic authorization boundary.
- Final review also made RPC labels short, context-bearing, and
  credential-hostile before any JSONL write; resolver nonce state is reread at
  the write sink, and the V10-only consent path no longer disables the separate
  managed-soak profile.
- The read-only Preview environment inspector now returns a fixed public schema,
  including both network names, contract/token, deploy/indexer blocks, and the
  epoch-bound flag, while omitting RPC URLs and credentials. The local public
  file proves `NEXT_PUBLIC_CONTRACT_REQUIRES_EPOCH_BOUND_BETS=1`, a valid
  `linea-sepolia-public-fallback` label, and disabled execute gates. Explicit
  network/address/token/block bindings are absent, so only the canonical source
  defaults plus offline manifest are confirmed; strict runtime configuration is
  still open.

## Verification state

| Boundary | Current evidence | Status |
| --- | --- | --- |
| Wallet unavailable/error UI | Focused SSR/pure tests, TypeScript, and diff hygiene passed for `603`, `7a`, and `466`; Header now renders unavailable balances explicitly; protected DB snapshot unchanged | Pass locally |
| Wallet-model regression | Direct targeted test and full isolated business runner passed after `ef0359c95`; protected DB snapshot unchanged | Pass locally for that pre-`7a` lineage |
| Bet input persistence | Focused wallet-funding presentation tests prove manual restore-before-persist plus Auto-Miner scoped read/write/removal and denied-storage behavior; TypeScript passed | Pass locally |
| Campaign runner hardening | PowerShell script parses, diff hygiene passed, child commands run with `TSX_DISABLE_CACHE=1`, environment restoration is fail-closed, and launch anomalies fail closed | Pass locally without rerunning full campaign |
| Local campaign | Iterations 1–3 completed all seven isolated gates. Iteration 4 stopped at `business-logic-isolated` because its old model assertion expected fake zero strings while code correctly returned `null`. The protected snapshot did not change and the campaign process exited. | Historical regression evidence only; not current-SHA/final evidence |
| Current local business suite | The full isolated suite passed on the current dirty worktree after correcting a synchronous negative assertion and removing three dotenv import-time signing-environment side effects. It used an owned OS-temp SQLite path; it does not repair or validate the pre-run protected DB trio. | Pass locally; mutable worktree evidence only |
| Pre-doc local gate packet | At `7905dc764`: P1 hardening `42/42` in `139491ms`; TypeScript `typegen` plus `tsc`, standalone V10 and V9 local invariants, global-stats `10000+`, leaderboard `110003`, and the hermetic wrapper passed. | Pass locally only; not final immutable-SHA evidence |
| Read-only browser smoke | Local read-only Playwright smoke passed; screenshot: `artifacts/smoke-browser/sha7905-current-readonly.png`. It did not sign, create a wallet, approve, bet, claim, or send a transaction. | Local UI evidence only, not launch, hosted, or live-wallet proof |
| P1.10 / V11.1 local suite | Updated `test:contract:v11` (`15623` B runtime), `test:p1-hardening:all`, `test:logic`, `typecheck`, `eslint`, `build:sealed`, `proof:deps` / `proof:deps:all` (`0` high), `proof:contract-compiler-advisories:v11` (`solc 0.8.36` `0/7` applicable), and `verify-v11-sepolia-deployment-manifest.mjs` + `verify-v11-mainnet-deployment-manifest.mjs`. | Pass locally; detached clean-SHA CI & hosted gates remain open |
| V11 UI/math & Sepolia live E2E | Deployed **V11.1** to Linea Sepolia (`0x04Ea2A646699Ca02dfc87bF3aEcE1900687B0EE0`, block `33890447`, tx `0x1fe77e798112bf348ab0482d453aa89d931668d1f7564b47ad7fcb66aa1cf11e`, `15623` B runtime); passed AFK wake, 6-wallet `BatchBetPlaced`, `AlreadyBetInEpoch`, next-bet auto-resolve, `resolveEpoch`, `reinvestBetsBitmapForEpoch`, `claimAll`, `claimResolverRewards`, `indexer.ts`, Season XP Merkle, and `pruneSeasonData`. (Historical V11.0 `0xf38f9bfafbf03eb6ae9ba35e905d6d947de98fba` Epochs `1–3` archived.) | Pass locally & on Sepolia V11.1 |
| V11.1 manifests & Mainnet prep | Bound `config/lineaV11SepoliaDeploymentManifest.json` (`0x04Ea2A646699Ca02dfc87bF3aEcE1900687B0EE0`, block `33890447`, `15623` B) and added `config/lineaV11MainnetDeploymentManifest.json` (`pending-deployment`, chain `59144`, LINEA token `0x1789e0043623282D5DCc7F213d703C6D8BAfBB04`) + `scripts/deploy-v11-mainnet.ts` + `scripts/verify-v11-mainnet-deployment-manifest.mjs`. Fixed `smoke-live-state-recovery.mjs` (`8/8`) and `indexer.ts` (`100`-block dRPC slicing). | Pass locally; Mainnet deploy & hosted/soak gates remain open |
| Canary Preview/consent | Preview environment checks, canonical envelope, analyzer (`--profile=v11-matrix`), one-shot store, runtime enforcement, fee policy, and release-operations suite pass locally. No live canary authorization is active. | Local implementation pass only; no live authorization or campaign evidence |
| P1.17 mechanism | Self-tests pass (`87/87` collector, `85/85` verifier, schema `4`). Final two-hour native-hidden run on clean sealed SHA remains open. | Open: final clean SHA headed two-hour run & strict verification |
| Sepolia V11.3 target | Active target is `0x7ac83443b19c1673358ee994ad3e945757c43647` at block `33999512` (deploy tx `0xe12480af6a0c5b2b7d88cd3350fd8e6a3b022be26d9a2927d13dd39e8fb4c75b`, `24136` B runtime / `440` B EIP-170 headroom reserved for a separate later stage; managed runtime sets `NEXT_PUBLIC_CONTRACT_REQUIRES_EPOCH_BOUND_BETS=1`, `0xd2815478`). Historical Sepolia targets including V11.2 10-block `0x5447fbc8db5f9a0ad749acb1562b7458769b40c6` (block `33913826`), V11.2 30-block `0x427a8bf3661d9786b16630061675b28f1c454515` (block `33913168`), and V11.1 `0x04Ea2A646699Ca02dfc87bF3aEcE1900687B0EE0` (block `33890447`) are archived. | Active Sepolia V11.3 target; `proof:contract-compile:v11:summary` and `test:contract:summary` pass; deployed manifest `git diff` checks fail solely on uncommitted V11.3 contract/ABI files vs `sourceArtifactGitSha` `d289dd6ab` |
| Production HTTPS | A fresh guest in-app browser navigation on 2026-08-23 failed at TLS with `ERR_CERT_COMMON_NAME_INVALID`; the safety interstitial was not bypassed. | External hosting/domain remediation; Privy/modal QA remains blocked |
| Privy embedded modal | `@privy-io/react-auth` remains locked/installed at `3.27.2`; the `Submit` accessible name and 24x24 provider close target are formally accepted only as the upstream exception recorded in [`docs/privy-upstream-accessibility-boundary.md`](privy-upstream-accessibility-boundary.md). The focused app-owned boundary test passes `17` cases without DOM/CSS or `node_modules` overrides. | Upstream exception accepted; real public-HTTPS keyboard/mobile/connect/recovery QA remains open |
| Supported Standard security scan | Supported entitlement remains unavailable locally | External entitlement blocker |

## Objective status

### P0

1. External quiescent non-overwrite snapshot of `data/lore-v10.sqlite` is now
   saved at `C:\Users\bogda\lore-db-backups\lore-v10-20261125-319488.sqlite`
   (matching `319488` bytes / SHA-256 `4EA3ECB92D5EFD081030F1C10E84C444E75460E628BB216FD063E72941BF38F7`),
   and clone-only `PRAGMA integrity_check` passed (`ok`). Protected files remain
   untouched; SQLite-dependent runtime tests stay on isolated OS-temp clones. Any
   future in-place mutation still requires separate explicit approval.
2. Approved local commits on `codex/repo-cleanup` follow the refreshed `184`-path
   manifest without `git push`, PR, deploy, signing, wallet writes, or chain tx.
3. On the resulting immutable SHA, run a detached fresh `npm ci`, dependency/local
   prelaunch gates, clean-checkout reproduction, and the supported final
   security scan when disk and entitlement permit.
4. Obtain green hosted Linux/Windows CI and real public HTTPS/Privy evidence.
5. Keep the known block-context randomness risk open (V11 uses two-step
   commit-reveal blockhash RNG; external VRF redesign remains deferred).

### P1

- Continue P1.10 only at real public behavior seams.
- Treat the current Preview/consent implementation packet as locally complete;
  do not promote it to an authorization or checked live campaign.
- Collect and strictly verify the final two-hour P1.17 native-hidden evidence.
  Schema `4` is headed/raw-native and cadence fail-closed, but the actual
  browser timer distribution still requires a real final-SHA collection.
- Keep global-stat, leaderboard, and wallet data states truthful. Header
  error/stale/last-updated provenance is implemented and its focused wallet
  presentation test passes locally; hosted/browser evidence remains open.
- Restart a new SHA-bound local campaign only after its starting commit is
  captured and sufficient free disk is available. Do not reuse the stopped
  campaign as final evidence.
- Real execution remains open for `RATE_LIMIT_SCRIPT`,
  `KEEPER_DAILY_BUDGET_SCRIPT`, and `ROTATE_SESSION_SCRIPT`. The production
  Redis/Valkey engine, exact version, immutable image digest, and
  Upstash-compatible REST parity are not pinned. A read-only host audit found no
  Redis/Valkey binary, process, or service; only Docker client `29.5.2` exists,
  while its service/engine is stopped. No real `EVAL` was claimed. Two replicas, a transactional cross-host consent ledger, external
  DB restore, hosted HTTPS/Privy, physical mobile wallets, signed canary, and
  24–48 hour topology evidence also remain external.

## External and live blockers

- G1–G14 remain `0/14 Complete`.
- The release record still has `25` external/status blockers; mainnet
  environment validation still has `41` recorded failures until refreshed
  evidence says otherwise.
- No current Preview exists or authorizes a transaction. A clean immutable SHA,
  detached fresh `npm ci`, supported security scan/CI, confirmed exact public
  configuration, and a fresh exact consent are still required. Any signing,
  approval, bet, claim, canary, soak, deployment, push, or hosted rollout needs
  its own fresh explicit authority and, for chain writes, bounded consent.
- Production HTTPS still fails with `ERR_CERT_COMMON_NAME_INVALID`; real
  Redis/Valkey plus two replicas, the P1.17 headed two-hour/mobile/Privy run,
  and a shared transactional cross-host consent ledger remain unchecked.

## Safety boundaries

- Never print or persist private keys, mnemonics, sessions, wallet files, keyed
  RPC URLs, or private environment values.
- Local tests and generated artifacts never prove hosted or mainnet behavior.
- Do not call the project mainnet-ready while immutable-SHA evidence, P1.17,
  topology, external gates, and final sign-off remain open.

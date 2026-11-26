# Current State

Last updated: 2026-11-26.

This file is the current repository truth. Historical detail is retained under
[`docs/archive/`](archive/). The active queue is
[`remaining-worklist.md`](remaining-worklist.md); testnet campaign exit criteria
are in [`testnet-hardening-plan.md`](testnet-hardening-plan.md).

## Release-candidate snapshot

- Branch: `codex/repo-cleanup` (local commits created on `codex/repo-cleanup` per
  explicit approval of `implementation_plan.md`; `HEAD` advances beyond
  historical `13522de026b1d73bdd0cb0ded7c1348f2e6ff7a2`).
  No `git push`, PR, deploy, live transaction, signing, or `.env` secret write
  occurred. Detached clean-checkout CI and hosted evidence remain open.
- Active contract cutover is **LineaOreV11** on Linea Sepolia (`59141`) at
  `0xf38f9bfafbf03eb6ae9ba35e905d6d947de98fba` (deploy block `33814197`, deploy tx
  `0xa09821533cebf6a6dd9376d1b02325b1a6fbf569221ed226e90084dc31c85e56`).
  `contracts/LineaOreV11.compilation.json` and `scripts/check-contract-compilation-provenance.mjs --target=v11`
  verify `runtimeBytecodeBytes: 14167`, `executableRuntimeBytes: 14114`, and
  `normalizedExecutableRuntimeSha256: 57e034ca4ff12954c477a3e5c05917334cee3215045186e6fee8bee2317fbf2b`,
  confirmed matching live Sepolia bytecode via read-only public RPC. All archived
  V10 files (`contracts/LineaOreV10.*`, `config/generated/lineaOreV10Abi.ts`,
  `config/lineaV10SepoliaDeploymentManifest.json`) and V9 remain intact.
- Candidate manifest [`docs/release-candidate-current.md`](release-candidate-current.md)
  tracks any remaining local uncommitted delta against `HEAD` while preserving
  and excluding `31` generated evidence files under
  `artifacts/final-sha-local-gates-12c4909c/` and `artifacts/test-campaign-2026-08-20/`,
  plus `.tmp/protected-db-recovery-exact-20260823/`.
- Nothing was committed, pushed, deployed, hosted, signed, approved, bet,
  claimed, submitted to a chain, or sent to a wallet/RPC in this cycle. The
  only external read was the separately recorded guest HTTPS probe, which
  stopped at the TLS interstitial.
- The final cleanup dry-run passed with `0` matched targets and `0` would-delete
  targets; all `4` configured whole targets were absent/skipped, while protected
  `.tmp` recovery-prefix children were excluded from candidacy. Bounded exact-path cleanup
  removed `2092` ignored cache/debug files (`286147895` bytes) from
  `.tmp-npm-runtime-115/npm-cache`, `output/playwright`, and five old root debug
  files, plus an empty `logs/` directory. Four exact TypeScript runs each
  regenerated ordinary `.next` output (`3` files, `21423` bytes); all copies
  were removed. A final pass removed five old `.serena/cache` and `.serena/logs` files (`73911`
  bytes), six unreferenced 2026-08-04 ignored summary/console files (`10998`
  bytes), and an empty `output/` directory. Cumulative exact removal in this
  packet is `2115` files and `286318496` bytes. The exact runtime, its
  dependencies, current test/release evidence, project data, recovery assets,
  browser state, and SQLite files were retained.
- A subsequent bounded cleanup apply removed `0 B`: the active
  `.tmp-npm-runtime-115` Node runtime was retained, protected `.tmp` recovery
  children and historical `artifacts/` evidence stayed in place, and the
  protected `data/lore-v10.sqlite` base remained unchanged with no WAL/SHM
  sidecars present.
- V9 remains a compatibility baseline. Routine gates are V10-oriented, but V9
  source/manifests/commands remain until independently evidenced V10 cutover.

## Protected database state

The turn began with an exact hash check of this protected trio:

- base: `258048` bytes, SHA-256
  `C6EB88E635C4B3A978AF77CE7B50736D6A6A92CC7A481E166118A66D0EC2B482`,
  mtime `2026-08-13T12:18:50.8015294Z`;
- WAL: `280192` bytes, SHA-256
  `5E841C8D75E63E3CC32087435DB3C31312D7919015A53FC0315DF08679CF015A`,
  mtime `2026-08-23T17:05:06.5621389Z`;
- SHM: `32768` bytes, SHA-256
  `D23741B73941D310CBB480BFC1DA78342414F458AF06DEDC6E5CC915451FF4A3`,
  mtime `2026-08-23T17:03:27.9843266Z`.

A diagnostic import of the common business suite was mistakenly run without an
explicit owned temporary `LORE_DB_PATH`. Import-time storage initialization
opened the configured protected path. The final read-only identity check was
stable across two samples but no longer matched the starting trio:

- current base: `319488` bytes, SHA-256
  `4EA3ECB92D5EFD081030F1C10E84C444E75460E628BB216FD063E72941BF38F7`,
  mtime `2026-08-23T22:25:17.0450020Z`;
- `data/lore-v10.sqlite-wal`: absent;
- `data/lore-v10.sqlite-shm`: absent.

This shape is consistent with a checkpoint, but no claim is made that the exact
turn-start logical state or identities were preserved. The later full business
suite used an owned OS-temp database and protected only this post-incident
snapshot; it does not prove that the starting trio remained unchanged.

The staged directory `.tmp/protected-db-recovery-exact-20260823/` was not
modified. Its base matches the starting base, but its WAL (`90672` bytes,
`F5E02ACCB60DDCFAFDE9E591E8A5F7934A198400DFB87163C461E65DDDE5B1F5`) and
SHM (`32768` bytes,
`00E17C02AE1597CBFF1CF1417BDD098D3AB3776A2DD9CFA9B9E8436D21981AEE`) are an
older pair and do not reproduce the turn-start WAL/SHM. Do not restore, delete,
checkpoint, replace, or vacuum any protected or recovery file without a new
exact approval and a separately reviewed recovery plan. Until then, run no
DB-adjacent gate and start no server against this path; every local runtime must
use an explicit owned OS-temp SQLite path.

A forensic comparison opened only exact-verified disposable copies in an owned
OS-temp directory; the originals remained byte-identical and the temp directory
was removed. Both copied logical states passed `quick_check` and
`integrity_check`. The current copy has `78` pages, schema version `72`, and
`37` rows; the staged base plus its older WAL has `74` pages, schema version
`66`, and `35` rows. All older `meta` rows are unchanged in current, which adds
two rows; shared data is otherwise identical. Current also adds an empty
`scoped_user_activity` table and newer empty `scoped_jackpots` columns. The
current base is therefore a logical superset of the available older recovery
state, so a blind rollback would discard newer state and schema. This comparison
still cannot reconstruct or prove equality with the lost `280192`-byte
turn-start WAL.

Existing backup tooling opens its SQLite source and no exact lost-WAL or safe
in-place protected-path recovery tool exists. The first safe recovery step is
permission-gated: prove quiescence, then make a raw no-overwrite byte snapshot
of the current base outside the repository with exact pre/post identity checks.
All SQLite validation must then use disposable clones. Any protected-path
replacement needs another separately reviewed plan and exact approval.

## Recent local progress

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
| P1.10 audit | Schema v2 reports `5875/6411` behavioral assertions (`91.64%`) and `536` source operands across `113` modules; coordinator fan-out is `71/2/71`, and `--self-test` passes `17/17`. All P1 hardening (`41/41` in `265689ms` with isolated Node `24.5.0` / npm `11.5.1`), `run-business-logic-summary.mjs` (`449933ms`, `0` assertion failures), `tsc --noEmit`, `lint:summary` (`670` files, `0` errors), V11 EVM (`14167` bytes), V11/V10 compilation provenance, V9/V10 invariants + V10 EVM fuzz, `smoke:http` + `smoke:browser` + `visual-audit-pages` (against isolated `.next-smoke` + temp `LORE_DB_PATH`), `perf:p1:self-test` (`87/87`), `check-security-followup.mjs` (`8/8`), and UI/V11 feature unit tests passed locally; protected DB (`319488` bytes, `wal=False`, `shm=False`) unchanged and externally backed up (`C:\Users\bogda\lore-db-backups\lore-v10-20261125-319488.sqlite`, clone `PRAGMA integrity_check = ok`). | Pass locally; detached clean-SHA CI & hosted gates remain open |
| V11 UI/math & Sepolia live E2E | Beyond `c55294383`: aligned `MiningGrid` (`0.94` rewardShare + live `rolloverAmount` plumbing), `HeaderJackpots` (`2h`/`72h` V11 Unix-timestamp windows), `FAQ`/`WhitePaper` (`72h` Grand interval & `xpMerklePool` empty Near-Miss fallback), and `useRewardScanner` (`getClaimableSummary` Near-Miss recovery); executed live Linea Sepolia V11 (`0xf38f9bfafbf03eb6ae9ba35e905d6d947de98fba`) Epochs `1–3` E2E (`Surge Jackpot` win + `claimAll` + `claimResolverRewards` in Ep `2`, `rolloverPool` `7.52` + `nearMissPool` `0.076` + exact `13.0 LINEA` pool invariant in Ep `3`, plus signed revert `0x5c3bd781fa4fdcb4138798ca8c82224607f09c83533d3d1cb79b0d0c88aa54d2` in `docs/testnet-signed-revert.json`). Committed as `1c93fbf86`. | Pass locally & on Sepolia V11 E2E |
| V11 canary, indexer hardening & extended runtime | Beyond `1c93fbf86`: added [`config/lineaV11SepoliaDeploymentManifest.json`](../config/lineaV11SepoliaDeploymentManifest.json) (`0xf38f9bfafbf03eb6ae9ba35e905d6d947de98fba`, block `33814197`, git SHA `25757248d53fac2578eda99a005d1b8e62c7cea2`), bound `scripts/live-round-canary.ts`, `v10-runtime-identity.ts` (`--target=v11`), `verify-v10-sepolia-deployment-manifest.mjs`, and `analyze-live-canary-proof.mjs` to active V11 (preserving V10 compatibility; live Sepolia V11 dry-run `walletPreflight ready=3/3` on `MANUAL,AUTOMINER_B,AUTOMINER_C`, `AUTOMINER_A` flagged by excess Ep `2–3` allowance; `resolveIfNeeded` cooldown keyed per `resolveAction`; V11 epoch-bound `placeBatchBetsBitmapForEpoch`/`placeBatchBetsForEpoch`). Fixed `smoke-live-state-recovery.mjs` for `20s` + `1/1/2/3/4` backoff (`8/8` PASS, `maxRetryGapMs=80003`, `recoveryCadenceGapMs=19998`, `pageErrors=0`) and `indexer.ts` (`100`-block dRPC cap sequential slicing, common-block cryptographic head agreement on `<=4`-block tip skew, `maxAttempts=1` split on `>2000`-block ranges; `test-indexer-process-restart.ts` + live `catchup` & `repair` `22` logs pass). Extended `.next-smoke` checks pass: `smoke:http`, `smoke:browser`, `measure-browser-baseline.mjs` (`30s` observe, `cls=0`, `jsHeapUsedDeltaBytes=-7939052`), and `3m` `load:http` (`64795 reqs`, `359.9 req/s`, `err=0.00%`, `p95=192ms`, `p99=286ms`). Post-edit checks pass: `tsc --noEmit` (`0`), `run-eslint-summary.mjs` (`670` files, `0` errors), `run-p1-hardening-tests.mjs --include-evm` (`42/42` in `257098ms`), `run-business-logic-summary.mjs` (`0` assertion failures in `436169ms`), and `audit-p1-behavior.mjs` (`5884/6420`, `91.65%`). Remaining external/approval-gated items: `0.8.36` upstream compiler advisories (bug-free `0.8.39` requires recompile/deploy), `L11`/`L12` npm advisories (`32`/`34` blocking high/critical; awaits explicit dependency upgrade approval), free `linea-sepolia.drpc.org` `429` limits on deep multi-chunk `[reconcile]`, and guest `smoke:browser` obsolete `v1` pending-tx fixture when `SMOKE_INCLUDE_DEBUG_AUTOMINER_SCENARIOS=1`. | Pass locally; dependency upgrades, CI, Redis & hosted gates remain open |
| V10 Preview/consent | Preview environment `30/30`, canonical envelope `9/9`, analyzer `10/10`, one-shot store `10/10`, runtime enforcement `2/2`, fee policy, the full release-operations runner, TypeScript, targeted syntax checks, and diff hygiene passed on the verified isolated Node `24.5.0` / npm `11.5.1` runtime. No actual Preview was generated because the tree is dirty and exact public runtime configuration was not confirmed; `authorizationReady` and all live actions remain false. | Local implementation pass only; no live authorization or campaign evidence |
| P1.17 mechanism | Self-tests passed on the current working tree: collector `87/87` (schema `4`, maximum duration `7200000`) and verifier `85/85` (schema `4`). The headed preflight now records one raw `setInterval(100)` chain across 15s visible, 90s native-hidden, and 15s visible recovery, plus trusted visibility transitions, foreground-witness snapshots, normalized Chromium switch names, bounded Long Task evidence, fail-closed cadence thresholds, and a separately reconciled hidden API request count. Schema `3`, truncated/non-monotonic raw data, missing command-line evidence, hidden-state interruption, weak controls, hidden-task saturation, frozen/unthrottled timers, forbidden switches, count mismatches, or a tampered derived summary are rejected. Zero hidden API requests remain a truthful measured count, not a claim that polling occurred. The cadence packet is operational evidence, not causal proof of browser scheduler internals. No two-hour run, build, browser, or DB gate is represented here. | Open: final immutable clean SHA, sealed canonical/profile pair, real headed native-hidden two-hour run, captured timer-cadence evidence, and strict verification |
| Sepolia V10 target | Canonical target is `0x985c71613bb73fac5653c253a8ba37cd0ec8ab9a` at block `31678224`; managed runtime must set `NEXT_PUBLIC_CONTRACT_REQUIRES_EPOCH_BOUND_BETS=1` and require the epoch-bound selector. The offline manifest/provenance verifier passed at local `HEAD` `13522de026b1d73bdd0cb0ded7c1348f2e6ff7a2`; no network or wallet was used. | Deployed-bytecode, hosted frontend/indexer, and independent external evidence remain open |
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

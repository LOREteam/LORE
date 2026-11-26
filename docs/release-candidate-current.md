# Release Candidate Current Manifest

Last updated: 2026-11-26.

## Scope Binding

- branch: `codex/repo-cleanup`
- base_head: `13522de026b1d73bdd0cb0ded7c1348f2e6ff7a2`
- release_candidate_count: 184 (150 tracked modified, 34 untracked)
- excluded_artifacts_count: 31
- candidate_list_sha256: `015ccd45ebd5eea3ee9e84a2c767d501df71982dc8ecebd8739f9ec2d66ea245`
- excluded_list_sha256: `80b1318611f71d9915395865a7bd74d49d890cb25b7318afa0e0caa8348ca72e`

## Candidate Paths (184)

```text
.codexignore
AGENTS.md
app/admin/AdminOpsClient.tsx
app/api/_lib/jackpotsService.ts
app/api/_lib/rewardSummary.ts
app/api/bootstrap-resolve/route.ts
app/api/bootstrap-resolve/shared.ts
app/api/chat/messages/route.ts
app/api/deposits/route.ts
app/api/epochs/route.ts
app/api/health/data-sync/route.ts
app/api/live-state/shared.ts
app/api/live-stream/route.ts
app/api/mining-hour/route.ts
app/api/rebate-history/route.ts
app/api/rebates/route.ts
app/api/recent-wins/data.ts
app/api/season-xp/route.ts
app/components/Analytics.tsx
app/components/analytics/analyticsAchievements.ts
app/components/analytics/AnalyticsAchievementsPanel.tsx
app/components/analytics/AnalyticsActivityPanel.tsx
app/components/analytics/AnalyticsDepositsPanel.tsx
app/components/analytics/unifiedActivity.ts
app/components/BetPanel.tsx
app/components/chat/ChatMessage.tsx
app/components/chat/ChatWindow.tsx
app/components/ErrorCatcher.tsx
app/components/FAQ.tsx
app/components/FirstVisitTutorial.tsx
app/components/FloatingActions.tsx
app/components/header/HeaderJackpots.tsx
app/components/header/HeaderPoolChart.tsx
app/components/header/HeaderWalletCard.tsx
app/components/HubContent.tsx
app/components/HubGameBoard.tsx
app/components/HubSidePanel.tsx
app/components/JackpotBanner.tsx
app/components/MiningGrid.tsx
app/components/MobileTabNav.tsx
app/components/PageTabPanels.tsx
app/components/RebatePanel.tsx
app/components/RewardsXpPanel.tsx
app/components/Sidebar.tsx
app/components/wallet/WalletSettingsOverviewPanel.tsx
app/components/WhitePaper.tsx
app/globals.css
app/hooks/useAnalyticsAchievements.ts
app/hooks/useAppShellState.ts
app/hooks/useAutoMinerForm.ts
app/hooks/useAutoResolve.ts
app/hooks/useDeepRewardScan.ts
app/hooks/useDemoMode.ts
app/hooks/useGameCoreReads.ts
app/hooks/useGameData.helpers.ts
app/hooks/useGameDerivedState.ts
app/hooks/useGameEffectiveState.ts
app/hooks/useGameEpochPresentation.ts
app/hooks/useGameGridReads.ts
app/hooks/useGameHistoryData.ts
app/hooks/useGameLiveStateSnapshot.ts
app/hooks/useGameUserBets.ts
app/hooks/useLineaOreHubRuntime.ts
app/hooks/useMining.shared.ts
app/hooks/useMiningAllowance.ts
app/hooks/useMiningBetExecution.ts
app/hooks/useMiningBetStatus.ts
app/hooks/useMiningEpochTiming.ts
app/hooks/useMiningGuards.ts
app/hooks/useMiningRoundPlanning.ts
app/hooks/useMiningRoundVerification.ts
app/hooks/useMiningRuntimeHelpers.ts
app/hooks/useMiningStandardBetPath.ts
app/hooks/usePageWalletOverview.ts
app/hooks/useRebate.ts
app/hooks/useRewardScanner.ts
app/lib/buildLineaOreClientRuntimeViewProps.ts
app/lib/chatBotAnnouncements.ts
app/lib/constants.ts
app/lib/lineaFees.ts
app/lib/lineaOreClientSectionBuilders.ts
app/lib/lineaOreClientViewProps.ts
app/lib/miningHour.ts
app/lib/miningTxPath.ts
app/lib/seasonXp.ts
app/lib/types.ts
app/lib/v11Adapters.ts
app/LineaOreClient.tsx
bot.ts
config/abi.ts
config/generated/lineaOreV11Abi.ts
config/publicConfig.ts
contracts/LineaOreV11.compilation.json
contracts/LineaOreV11.sol
docs/agent-progress.md
docs/current_state.md
docs/release-candidate-current.md
docs/remaining-worklist.md
next.config.mjs
package.json
scripts/analyze-live-canary-proof.mjs
scripts/audit-p1-behavior.mjs
scripts/business-logic-suite.mjs
scripts/check-contract-compilation-provenance.mjs
scripts/check-security-followup.mjs
scripts/check-sqlite-startup.mjs
scripts/check-v10-dry-run-preview.mjs
scripts/collect-chain-proof.mjs
scripts/collect-p1-performance-evidence.mjs
scripts/create-canary-proof-draft.mjs
scripts/create-v10-canary-dry-run-preview.mjs
scripts/fixtures/api-route-matrix-worker.ts
scripts/indexer.ts
scripts/indexerSafety.ts
scripts/live-round-canary.ts
scripts/monitor-runtime-health.mjs
scripts/p1-performance-evidence-model.mjs
scripts/plan-v10-postdeploy-canary.ts
scripts/playtest-wallet.ts
scripts/prepare-v11-remix-bundle.mjs
scripts/run-indexer-storage-summary.mjs
scripts/run-p1-hardening-tests.mjs
scripts/smoke-browser.mjs
scripts/smoke-http.mjs
scripts/test-analyze-live-canary-preview-dry-run.mjs
scripts/test-api-recovery-provenance.ts
scripts/test-api-route-matrix.ts
scripts/test-bootstrap-resolve-lock.mjs
scripts/test-business-admin-ops-policy.mjs
scripts/test-business-api-recovery-storage.mjs
scripts/test-business-cache-planners.mjs
scripts/test-business-chat-client-safety.mjs
scripts/test-business-client-runtime-content-suite.mjs
scripts/test-business-coordinator-boundaries.mjs
scripts/test-business-direct-route-ssr.mjs
scripts/test-business-error-boundaries.mjs
scripts/test-business-error-shell-boundaries.mjs
scripts/test-business-game-data-presentation.mjs
scripts/test-business-http-smoke-boundaries.mjs
scripts/test-business-jackpot-banner-presentation.mjs
scripts/test-business-jackpot-rebate-security.mjs
scripts/test-business-launch-proof-guard-suite.mjs
scripts/test-business-operations-health-suite.mjs
scripts/test-business-production-runtime-suite.mjs
scripts/test-business-public-api-read-models.mjs
scripts/test-business-public-experience-suite.mjs
scripts/test-business-public-metadata.mjs
scripts/test-business-public-presentation.mjs
scripts/test-business-release-evidence-suite.mjs
scripts/test-business-release-operations.mjs
scripts/test-business-release-proof-suite.mjs
scripts/test-business-reward-scanner.mjs
scripts/test-business-runtime-health-diagnostics.mjs
scripts/test-business-runtime-monitor-boundaries.mjs
scripts/test-business-runtime-polling.mjs
scripts/test-business-runtime-recovery.mjs
scripts/test-business-tutorial-public-copy.mjs
scripts/test-business-wallet-boundary-suite.mjs
scripts/test-business-wallet-funding-presentation.mjs
scripts/test-business-wallet-models.mjs
scripts/test-business-wallet-presentation.mjs
scripts/test-business-wallet-shell-actions.mjs
scripts/test-contract-v11.mjs
scripts/test-deposits-recovery-identity.ts
scripts/test-hermetic-build.mjs
scripts/test-indexer-input-safety.ts
scripts/test-indexer-lease-contention.ts
scripts/test-indexer-process-restart.ts
scripts/test-linea-fee-policy.mjs
scripts/test-live-round-canary-enforcement.mjs
scripts/test-mobile-mining-action.ts
scripts/test-new-features-v11.mjs
scripts/test-public-copy-presentation.tsx
scripts/test-unified-activity-ledger.mjs
scripts/test-v10-preview-consent-envelope.mjs
scripts/test-v10-preview-consent-remote.mjs
scripts/test-v10-preview-consent-store.mjs
scripts/test-v10-preview-env-boundary.mjs
scripts/v10-preview-consent-envelope.mjs
scripts/v10-preview-consent-remote.mjs
scripts/v10-preview-consent-store.mjs
scripts/v10-preview-repository-state.mjs
scripts/verify-p1-performance-evidence.mjs
scripts/verify-v10-sepolia-deployment-manifest.mjs
```

## Retained Excluded Evidence Paths (31)

```text
artifacts/final-sha-local-gates-12c4909c/final-12c4909c-001/local-test-campaign.jsonl
artifacts/final-sha-local-gates-12c4909c/final-165482f0-001/local-test-campaign.jsonl
artifacts/final-sha-local-gates-12c4909c/final-82c315ea-001/local-test-campaign.jsonl
artifacts/final-sha-local-gates-12c4909c/final-838f2c38-001/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260820-092900.launcher.log.err
artifacts/test-campaign-2026-08-20/local-20260820-092900/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260820-190500/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260820-222013-r2/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-090000/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-automated/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-final-r3/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-managed-r2/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-managed/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-sha052470c-r11/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-sha3bc89845b-r2/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-sha40f-r2/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-sha66c85d-r8/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-sha6952-r1/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-sha723a7af06-r7/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-sha7446f094d-r6/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-shaabf006-r9/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-shaacb55bdd3-r4/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-shae6733cb43-r5/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-shae6bac3b27-r3/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-shaeb210a-r10/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260821-shafff4607a7-r1/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260822-sha04ce-r12-smoke/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260822-sha20bbb-r13-smoke/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260822-sha25efc-r14-smoke/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-20260822-shab3e53-r15-smoke/local-test-campaign.jsonl
artifacts/test-campaign-2026-08-20/local-test-campaign.jsonl
```

The excluded campaign artifacts stay on disk as historical evidence. They are
not cleanup candidates and must not be staged by an authorized commit packet.
Any candidate path addition, deletion, rename, or new dirty path invalidates
this manifest and requires a fresh zero-omission audit before permission is
requested or used.

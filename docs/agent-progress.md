# Agent Progress

Durable progress log for multi-session tasks. Historical sprint and UI/contract logs through 2026-12-07 are archived in [`docs/archive/agent-progress-2026-12.md`](archive/agent-progress-2026-12.md).

## Audit V11.7 (`comprehensive_project_audit_optimization`) — Wave 3 Status & Deferred UI-Redesign Queue

### Completed in Wave 3 (non-conflicting)
- **Route Matrix Test**: `scripts/test-api-route-matrix.ts` (`Vary: Cookie` on `/api/health/data-sync`, disk-loaded OG PNG zero-loopback check).
- **`T-21`**: `bot.ts` + `app/lib/lineaEstimateGasShadow.ts` (unified default resolve action, removed `0x22daea9a`, Telegram Markdown escaping, exponential error backoff, nested revert cause checks).
- **`T-31`**: API cache keys & `/api/chat/avatar` ETag externalization (`rewards`, `recent-wins`, `leaderboards`, `epochs`, `presence`, `chat/profile`, `chat/messages`, `chat/avatar`).
- **`T-44`**: `BackupGate.tsx` + `useLineaOreClientRuntime.ts` (`Promise` return, double-click guard, narrowed chain-switch deps).
- **`T-45` (non-redesign)**: `public/whitepaper.md`, `app/components/WhitePaper.tsx`, `app/components/FAQ.tsx` updated to V11.7.
- **`T-46` (non-redesign)**: `useGlobalStats`, `useDepositHistory`, `useUserActivityHistory`, `MobileTabNav`, `OfflineBanner`, `usePageEpochPresentation`, `useLineaOreClientRuntime`.
- **`T-47` (non-redesign)**: `AutoMinerPanel`, `AnalyticsBlockchainHistoryPanel` (1024px 5x5 grid), `AdminOpsClient` (`min-h-11`).
- **`T-48` (non-redesign)**: `useGamePollingConfig` (non-Hub polling pause when `!autoMineSessionActive`), `ChatWindow` (`rAF` scroll/measure throttle), `NoticeStack` (no render-time ref reads), `ManualBetPanel` (`requestIdleCallback` preload).
- **`T-49`**: `ecosystem.config.cjs` (direct `next`/`tsx`/`node` without `npm` wrappers, `max_memory_restart`, `kill_timeout: 10000`) + updated `scripts/check-process-model.mjs`, `scripts/test-business-process-model.mjs`, `scripts/check-host-proof.mjs`.
- **`T-50`**: `.github/workflows/ci.yml` (`push.branches: ["main"]`, `fetch-depth: 1`), `next.config.mjs` (webpack cache enabled by default).
- **`T-51`**: `package.json` + `package-lock.json` (`@openzeppelin/contracts` moved to `devDependencies`), `instrumentation-client.ts` (dynamic Sentry import), `tsconfig.build.json` (`sentry.{server,edge}.config.ts`).
- **`T-52` (non-conflicting)**: 12-field `V11EpochTuple`, shared `compactNumber.ts` / `hubNumbers.ts` / `useGlobalStats.ts`, deduplicated `localStorage` writes in `useAppShellState.ts`, unmount guards in `useJackpotHistory` / `useLeaderboards` / `useChat`.

### Completed Deferred Wave 3 UI Optimizations (Post-Redesign)
- [x] **`T-45` — `app/components/header/HeaderJackpots.tsx`**: Replaced legacy pity constants with `SURGE_CYCLE_ROUNDS` / `GRAND_CYCLE_ROUNDS` and honest V11.7 `vol-weighted` active-round labels (`isPityReady = false`).
- [x] **`T-46` — `app/components/MiningGrid.tsx`**: Replaced per-tile `betPerTile` prop with `selectedStakeAmount` (passed only to selected non-winning tiles) to prevent unnecessary tile re-renders while typing bet amounts.
- [x] **`T-46` — `app/hooks/useSound.ts`**: Memoized returned hook object with `useMemo`.
- [x] **`T-46` — `app/LineaOreClient.tsx`**: Verified `chatQuickBet` and sidebar/tab handlers are memoized via `useMemo`/`useCallback`.
- [x] **`T-47` — `app/components/Sidebar.tsx`**: Verified all mobile (`< lg`) interactive controls meet WCAG `>= 44px` (`min-h-11`) touch targets while keeping desktop layout unchanged.
- [x] **`T-48` — `app/components/Header.tsx`, `app/components/MiningGrid.tsx`**: Deferred eager `preloadRasterAssets` / `preloadShatterVfxAssets` calls to `requestIdleCallback` with timeout fallback and unmount cleanup.

### Completed in Wave 4 (Epic G — Linea 2026–2027 Readiness)
- **`T-55`**: Extended `app/lib/eip5792Batch.ts` with `buildApproveAndCallEip5792Calls`, `supportsPaymasterServiceCapability`, and opt-in ERC-7677 `paymasterService` (`NEXT_PUBLIC_EIP5792_PAYMASTER_ENABLED` + `NEXT_PUBLIC_EIP5792_PAYMASTER_URL`); wired 1-click atomic batching (`approve + betPacked` / `placeBatchBetsBitmapForEpoch` / `reinvestBetsBitmapForEpoch`, `approve + standingOrderPacked`, `approve + deposit`) across `app/hooks/useMiningStandardBetPath.ts`, `app/hooks/useVaultAndStandingOrder.ts`, and mining provider plumbing (`useMining.ts`, `useMiningOrchestration.ts`, `usePageMiningOptions.ts`, `useLineaOreHubRuntime.ts`).
- **`T-56`**: Extracted `SessionExecutionTransport` (`app/lib/sessionExecutionTransport.ts`, re-exported from `app/hooks/useMiningBetExecution.ts` and wired through `app/hooks/useMiningRoundBetting.ts`, `app/lib/mining/autoMineLoopAdapter.ts`, `app/hooks/useMiningAutoMineRunner.ts`, `app/hooks/useMiningOrchestration.ts`) with adapters for Privy embedded silent send (`createPrivySilentSessionTransport`) and future MetaMask ERC-7715 Advanced Permissions (`createErc7715SessionTransport`).
- **`T-57`**: Added opt-in off-chain Linea Proof of Humanity (Verax / Sumsub PoH v2) client (`app/api/_lib/lineaPoh.ts`, default OFF with 0 network calls, bounded TTL cache, fail-open on outages), Season XP anti-Sybil `1.25×` multiplier (`LINEA_POH_XP_MULTIPLIER`), Verified User Transactions metrics (`pohMetrics`), and `Verified Human` badges in `app/components/RewardsXpPanel.tsx` and `app/components/Leaderboards.tsx` (+ `app/api/leaderboards/route.ts`).
- **`T-59`**: Added Stage-1 & Smart-EOA invariants in `scripts/test-contract-v11.mjs` (source + runtime bytecode disassembly + `sourceMap` checks for `ORIGIN`/`SELFDESTRUCT`/`EXTCODESIZE` + EVM smart-account relay test), real EVM-backed e2e ERC-1271 / ERC-6492 test (`scripts/test-chat-erc1271-6492-e2e.mjs`), and `safe`/`finalized` quorum verification in `app/lib/indexerFinality.ts`, `scripts/indexer/indexerRpc.ts`, `scripts/indexer.ts` (`INDEXER_FINALITY_BLOCK_TAG`), plus `scripts/test-indexer-finality-quorum.ts` and `scripts/test-wave4-ecosystem.ts`.
- **Wave 1/2 Test Sync & Lint Cleanup**: Synced `scripts/test-business-admin-ops-policy.mjs`, `scripts/test-business-public-api-read-models.mjs`, `scripts/test-api-recovery-admission.ts`, `scripts/test-api-storage-persistence-behavior.ts`, and `scripts/test-business-error-boundaries.mjs`; fixed `react-hooks/exhaustive-deps` warnings in `app/hooks/useDeepRewardScan.ts` and `app/hooks/useRewardScanner.ts`; archived completed audit report to `docs/archive/full_project_audit_v11_6.md`.

### Mainnet Launch Checklist Reminders
- [ ] **Enable Linea Proof of Humanity (`T-57`) on Mainnet**: Set `LINEA_POH_ENABLED=true` (optional overrides: `LINEA_POH_XP_MULTIPLIER=1.25`, `LINEA_POH_API_URL=https://poh-api.linea.build/poh/v2`) in Mainnet server `.env` to activate the `1.25×` Season XP anti-Sybil boost, `Verified Human` badges, and `Verified User Transactions` telemetry for Linea Builder Grants / Exponent.

### Other Optional Follow-Ups (Separate Confirmation)
- [ ] **`T-52` — `app/components/RewardScanner.tsx`**: Legacy unused UI component (distinct from the active `app/hooks/useRewardScanner.ts` hook); currently kept because `scripts/test-reward-scanner-presentation.tsx` tests it.
- [ ] **`T-52` — `app/hooks/useMiningRoundBetting.ts`**: Remove `Function.length > 5` branch alongside updating the source regex in `scripts/test-business-public-presentation.mjs:93`.

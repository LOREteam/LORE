# Release Candidate Current Manifest

Last updated: 2026-11-26.

## Scope Binding

- branch: `codex/repo-cleanup`
- base_head: `b1f011392a1ce1938df9db3f8087dbc35fe029cc`
- release_candidate_count: 18 (18 tracked modified, 0 untracked)
- excluded_artifacts_count: 31
- candidate_list_sha256: `c00ef71952fb9e1c155d01bf0e324148bad8e289b303b3d552fb3ffef5be2e70`
- excluded_list_sha256: `80b1318611f71d9915395865a7bd74d49d890cb25b7318afa0e0caa8348ca72e`

## Candidate Paths (18)

```text
app/components/BetPanel.tsx
app/components/chat/ChatWindow.tsx
app/components/FirstVisitTutorial.tsx
app/components/MiningGrid.tsx
app/components/MobileTabNav.tsx
docs/current_state.md
docs/release-candidate-current.md
docs/remaining-worklist.md
next.config.mjs
scripts/smoke-browser.mjs
scripts/smoke-http.mjs
scripts/test-business-chat-client-safety.mjs
scripts/test-business-http-smoke-boundaries.mjs
scripts/test-business-public-presentation.mjs
scripts/test-business-tutorial-public-copy.mjs
scripts/test-contract-v10-invariants.mjs
scripts/test-contract-v9-invariants.mjs
scripts/test-new-features-v11.mjs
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

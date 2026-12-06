# Release Candidate Current Manifest

Last updated: 2026-11-28.

## Scope Binding

- branch: `codex/repo-cleanup`
- source_artifact_git_sha: `d289dd6ab0535b6edb0539a16cf68b5be1e68cab`
- target_release: `LineaOreV11` (`V11.2` configurable block-anchored `epochBlocks` upgrade + Mainnet deploy/manifest prep + dependency/advisory closure)
- sepolia_contract: `0x5447fbc8db5f9a0ad749acb1562b7458769b40c6` (block `33913826`, `epochBlocks: 10`, `16564` B runtime)
- mainnet_manifest: `config/lineaV11MainnetDeploymentManifest.json` (`pending-deployment`, chain `59144`, token `0x1789e0043623282d5dcc7f213d703c6d8bafbb04`)
- excluded_artifacts_count: `31` (retained on disk and ignored via `.gitignore` / `.codexignore`)

## Core V11.1 Contract, Manifest & Mainnet Prep Artifacts

```text
config/generated/lineaOreV11Abi.ts
config/lineaV11MainnetDeploymentManifest.json
config/lineaV11SepoliaDeploymentManifest.json
config/publicConfig.ts
contracts/LineaOreV11.compilation.json
contracts/LineaOreV11.compiler-config.json
contracts/LineaOreV11.sol
docs/current_state.md
docs/release-candidate-current.md
docs/remaining-worklist.md
public/whitepaper.md
scripts/check-contract-compilation-provenance.mjs
scripts/check-solidity-compiler-advisories.mjs
scripts/deploy-v11-mainnet.ts
scripts/deploy-v11-sepolia.ts
scripts/live-round-canary.ts
scripts/test-contract-v11.mjs
scripts/test-v11-mainnet-deployment-manifest.mjs
scripts/test-v11-runtime-identity.ts
scripts/test-v11-sepolia-deployment-manifest.mjs
scripts/v11-runtime-identity.ts
scripts/verify-v11-mainnet-deployment-manifest.mjs
scripts/verify-v11-sepolia-deployment-manifest.mjs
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

The excluded campaign artifacts stay on disk as historical evidence (`.gitignore`
excludes `artifacts/**/*.jsonl` and `artifacts/**/*.err`). They are not cleanup
candidates and must not be staged in release commits.

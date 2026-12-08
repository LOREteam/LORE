# Agent Progress

Last updated: 2026-12-02.

## 2026-12-02 Dormant-Round Self-Healing Settlement, Carved-Stone NoticeStack, Floating Chat Fix, Analytics & RPG Achievements Overhaul, Crest Progress Rings & Harmonized Veins (Completed & Verified)
- **Dormant-Round Self-Healing Settlement & `NoticeStack` (`dormantEpochWakeup.ts`, `useMiningStandardBetPath.ts`, `useMiningReinvest.ts`, `useMiningBetExecution.ts`, `useMiningOrchestration.ts`, `useMining.types.ts`, `BetPanel.tsx`, `useAppShellState.ts`):** wired `"settling"` (`"Waking round..."`) through manual/auto bet paths (`onStageChange: onBetStageChange` on `ensureExpiredEpochReadyForBet`); added `resolveReinvestTargetEpoch` inside `acquireEoaNonceLockLease` to handle 1–2 block entropy boundaries (`1_000ms` poll up to `12_000ms`) and dormant `>255`-block funded epochs via permissionless `commitResolve`/`recommitResolve` (`WAKEUP_GAS_LIMIT = 140_000n`, `isBenignWakeupRaceRevert`); removed raw `🏆` emoji fallback from achievement unlock notices in `useAppShellState.ts` for clean `NoticeStack` rendering.
- **Floating `ChatWindow` Shape, Jackpot Crest Progress & Sidebar Kael Crest (`ChatWindow.tsx`, `HeaderJackpots.tsx`, `Sidebar.tsx`, `LineaOreClient.tsx`):** moved stone-frame padding onto a non-fixed inner wrapper on floating `ChatWindow` (`p-0` on `position: fixed` root, deterministic mobile width `min(25.5rem, calc(100vw - 1rem))`, `right: 0.5rem`); replaced `.jackpot-vault-meter` with measured SVG crest progress overlays (`DailyJackpotIcon` shield path, `WeeklyJackpotIcon` ring, `useId()` gradients, hidden when `isAwardedWindow || clampedPct <= 0`); compacted `kael-header.webp` in `Sidebar.tsx` so `Mining Hub` clears the bottom crystal; guarded `{ForegroundCrystals ? <ForegroundCrystals /> : null}` in `LineaOreClient.tsx` for SSR mock compatibility.
- **Analytics & RPG Achievements Overhaul (`analyticsAchievements.ts`, `Analytics.tsx`, `public/assets/achievements/ach-*.webp`):** replaced raw `Extended_Pictographic` emojis with 12 `128×128` RGBA WebP emblems (`ach-{pickaxe,crosshair,flame,lattice,clover-gem,lightning,spark,leviathan,vault-coins,diamond-core,crown,hourglass-shield}.webp`) across all 43 `achievementDefs`.
- **Adult Kael Codex & Harmonized Tile Veins (`WhitePaper.tsx`, `public/assets/ui/{kael-codex,tile-veins-2..10}.webp`):** extracted `kael-codex.webp` (`704×528` WebP) and wired it into `WhitePaper.tsx`; harmonized `tile-veins-2..10.webp` (`256×256`, `0` magenta fringe, `G/B = 0.865..0.870`, `minLum = 6.01..14.94`) to match `tile-veins-1.webp`; deleted `public/assets/ui/_raw_r5/`.
- **Verification (`@verifier-r5` + `@final-polish`):** `eslint --max-warnings=0` PASS (`0` errors, `0` warnings); `tsc --noEmit` PASS (`0` errors); `test-mining-tx-recovery-identity.ts`, `test-wallet-transaction-state.ts`, `test-new-features-v11.mjs` (`4/4`), `test-unified-activity-ledger.mjs` (`2/2`), `test-public-copy-presentation.tsx`, `test-motion-dialog-accessibility.ts`, and `test-business-direct-route-ssr.mjs` (`DIRECT_SSR_OK`) all PASS; `sharp` QA gate PASS on `12/12` `ach-*.webp` and `10/10` `tile-veins-1..10.webp`.

## 2026-12-02 Volumetric 3D Sculpted Stone Fracture Variants (`tile-veins-2..10.webp`) (Completed & Verified)
- **Full-RGB 3D Chiseled Stone Fissures, Split-Edge V-Notches & Crevice Shadows (`public/assets/ui/tile-veins-2.webp` .. `tile-veins-10.webp`):** replaced flat `screen`-blended vein overlays on `tile-veins-2..10.webp` with 9 distinct full-RGB hand-painted 3D fractured stone slabs matching untouched `tile-veins-1.webp` (`SHA-256` `81FF652E5B21F2F0...`), preserving physical V-shaped outer split-edge notches (`alphaIoU = 0.9689–0.9849` vs `tile-base.webp`, exact `[3,2..251,253]` outer bbox alignment `bboxDiff <= 1px`), upright top-down chiseled bevel speculars, deep dark crevice shadows (`fractureMinLum = 7.81–20.56` vs `41.94` neutral stone baseline, `darkerThanBasePx = 179–846`), unlit hairline cracks, and dark readable center digit plateaus (`centerMeanLum = 43.42–44.69`, `centerP95Lum = 44.73–49.45`).
- **Verification (`@qa-veins` visual + `sharp` pixel gate):** visually inspected all `10/10` `tile-veins-1..10.webp` sprites side-by-side; `sharp` QA gate PASS (`10/10` `256×256` non-empty WebPs, `10/10` distinct file & raw RGBA pixel SHA-256 hashes, `0` magenta fringe pixels across all `10` sprites, physical 3D crevice shadow contrast verified on `10/10`); `public/assets/ui/_raw3/` deleted; protected SQLite DB (`data/lore.sqlite` SHA-256 `40CF07C52BFAA52B334EF341456F970787F6DC701FFE18AD3C572CB5056DBD70`) untouched; scratch temp files cleaned; `0` retained background tasks.

## 2026-12-02 3-Slice Unstretched Stone Consoles, High-Res Mineral Stone CTAs, Demo/Max Safety, Unified Tall Chat + 1-Row Chip Quick-Bet, 10 Distinct Tile Veins & Asymmetric 3-Peak Crystals (Completed & Verified)
- **3-Slice Stone Console Sprites, `900×198` Carved Mineral Stone CTAs, 3-Peak Crystals & 10 Tile Vein Variants (`config/uiAssets.ts`, `public/assets/ui/{parchment-bet-manual,parchment-bet-auto,parchment-bet-chat,btn-stone-primary,btn-stone-gold,btn-stone-red,crystal-on,crystal-off,tile-veins-1..10}.webp`, `HeaderWalletCard.tsx`):** built mode-matched `parchment-bet-manual.webp` (`680×598`), `parchment-bet-auto.webp` (`680×734`), and `parchment-bet-chat.webp` (`680×1006`) with unstretched `1:1` top/bottom `56px` corner bands (`topBandMeanDiff: 0.43–0.45`, `bottomBandMeanDiff: 0.85–0.88` vs `parchment-bet.webp`); derived `btn-stone-primary.webp`, `btn-stone-gold.webp`, and `btn-stone-red.webp` pixel-for-pixel from `btn-stone.webp` at `900×198` (`alphaIoU: 1.0000`, restrained slate-sapphire `RGB(40.0,58.5,84.3)`, antique-bronze `RGB(68.5,52.5,33.8)`, garnet-crimson `RGB(76.4,33.8,39.0)`); rebuilt `crystal-on.webp` & `crystal-off.webp` (`128×160`, `0` magenta fringe) with asymmetric 3-peak height profile (`leftPeak: 77px < rightPeak: 123px < centerPeak: 156px`) above a flat hexagonal stone socket; synthesized `tile-veins-1.webp` .. `tile-veins-10.webp` (`256×256`, `10/10` unique SHA-256 pixel hashes, `alphaIoU >= 0.985` vs `tile-base.webp`, cyan-to-sapphire `greenToBlueRatioSpread: 0.373`, dark readable center); and updated `HeaderWalletCard` `wallet-demo-toggle` to display explicit `Demo` / `Exit Demo`.
- **3-Slice `StoneConsoleBackdrop`, Clean Full-Bleed CTAs, No Toolbar `Try Demo` / Betting `Max`, Maximized Unified Chat + 1-Row Chip Quick-Bet & 10-Vein / Upright Crystal Wiring (`LineaOreClient.tsx`, `FloatingActions.tsx`, `ChatWidget.tsx`, `ChatWindow.tsx`, `HubSidePanel.tsx`, `BetPanel.tsx`, `MiningGrid.tsx`, `Header.tsx`):** wired 3-slice `StoneConsoleBackdrop` (`bg-top` / stretched middle / `bg-bottom`) across `HubSidePanel` (`manual`/`auto`/`chat`) and `ChatWindow` (`floating`, `25.5rem` wide, `min(38rem, calc(100dvh - 7rem))` tall); removed gaudy neon purple/cyan CSS borders/glows on `BetPanel` CTAs; removed toolbar `Try Demo` next to `Heatmap` in `MiningGrid` and removed all `Max` betting buttons in `BetPanel` (6th preset replaced with `"50"`) & `ChatWindow`; maximized `#chat-panel-slot` height on Hub and embedded ultra-compact single-row `h-7` chip `chat-quick-bet-dock` inside `ChatWindow` (`[input] [0.5×] [2×] [Nt · ✕] [Bet]`, plus contextual `[1 rnd] [3 rnd] [Cold 5] [Hub ↗]` on secondary tabs with `0` tiles selected); wired deterministic 10-variant `TILE_VEIN_VARIANTS` + organic `hasMyBet` spring/glow variation in `MiningGrid`; and removed `CRYSTAL_SOCKET_TILT_CLASSES` in `Header.tsx` so asymmetric 3-peak crystals render upright.
- **Verification (`@qa-v3` sequential gate):** `eslint --max-warnings=0` across all `10` modified TS/TSX files PASS (`0` errors, `0` warnings); `tsc --noEmit` PASS (`0` errors); `9/9` sequential isolated business & standalone suites PASS (`hub-readonly-controls`, `chat-client-safety`, `direct-route-ssr` non-mocked SSR parts, `wallet-shell-actions`, `game-data-presentation`, `wins-presentation`, `motion-dialog-accessibility`, `new-features-v11`, `check-security-followup --summary-only`); `8/8` dedicated `sharp`/SSR/behavioral user-request probes PASS; whitespace/conflict hygiene check across all modified files PASS; protected SQLite DB (`data/lore.sqlite` SHA-256 `40CF07C52BFAA52B334EF341456F970787F6DC701FFE18AD3C572CB5056DBD70`) untouched; scratch temp files cleaned; `0` retained background tasks.

## 2026-12-02 Sculpted Gothic Sidebar, Asymmetric Gems, Wide Rectangular 5×5 Tiles, Ticker Inset, Chat Quick-Bet Dock & Colored Stone CTAs (Completed & Verified)
- **Sculpted Gothic Sidebar Frame, Asymmetric Single-Gem Crystals & Colored Stone CTA Sprites (`config/uiAssets.ts`, `public/assets/ui/{sidebar-bg,crystal-on,crystal-off,btn-stone-primary,btn-stone-gold}.webp`, `Sidebar.tsx`):** replaced rectangular sidebar frame with sculpted gothic winged charcoal-stone & antique-bronze shield-arch `sidebar-bg.webp` (`560×1020`, `11.41%` transparent exterior silhouette, `556px` row-span variation, `84.8%` recessed dark-walnut board, `0` magenta fringe) + widened `#lore-sidebar` (`w-[19.75rem] lg:w-[20.25rem] xl:w-[21.25rem]`) with safe-zone padding (`px-5 xl:px-6`) and warm `btnStoneGold` on active `Claim:`; replaced 3-shard crystals with stout tilted asymmetric single-gem `crystal-on.webp` & `crystal-off.webp` (`128×160`, upper median horizontal run `1`, `0` magenta fringe); added vivid amethyst-cyan `btn-stone-primary.webp` (`540×148`, chroma spread `41.34`) and molten-gold/emerald `btn-stone-gold.webp` (`540×148`, chroma spread `27.52`) registered under `UI_ASSETS.betPanel`.
- **Wide Rectangular 5×5 Stone Tiles, `WinsTicker` Safe-Zone Inset, Embedded Chat Quick-Bet Dock & Colored CTAs (`MiningGrid.tsx`, `WinsTicker.tsx`, `Header.tsx`, `HubSidePanel.tsx`, `BetPanel.tsx`, `ChatWindow.tsx`):** removed horizontal `lg:max-w-[min(100%,calc(100dvh-13.25rem))]` cap on `.ore-board-shell` (`lg:max-w-none w-full` + `lg:max-h-[calc(100dvh-12.75rem)]`) so 5×5 stone slabs expand into wide rectangular tiles across `col-span-8` with `0px` desktop page scroll; shifted `WinsTicker` bar right (`pl-7 sm:pl-9 pr-4` + `rounded-full overflow-hidden` in `MiningGrid.tsx`, `pl-3.5 pr-2` in `Header.tsx`, `pl-2.5` in `WinsTicker.tsx`); gave the 10 `Blocks Left` gems organic alternating mirror & micro-tilt (`h-7 w-[1.45rem] sm:h-8 sm:w-[1.6rem]`); added `ChatQuickBetDock` (`data-testid="chat-quick-bet-dock"`) directly below `#chat-panel-slot` (`min-[900px]:h-[14.25rem]`) inside `.ui-stone-console` when desktop `Chat` tab is open (wired to live `manualBetForm` & `handleManualAction`); highlighted active primary CTAs (`btn-stone-primary.webp` + royal amethyst-indigo-cyan glow), `STOP BOT` (`btn-stone-red.webp` + ruby glow), and `Reinvest & Bet` (`btn-stone-gold.webp` + amber-gold glow) while keeping idle `SELECT TILES` neutral stone.
- **Verification (`@qa-polish` sequential gate):** `eslint --max-warnings=0` across all `8` modified TS/TSX files PASS (`0` errors, `0` warnings); `tsc --noEmit` PASS (`0` errors); `8/8` sequential isolated business & standalone suites PASS (`hub-readonly-controls`, `chat-client-safety`, `wins-presentation`, `game-data-presentation`, `wallet-shell-actions`, `motion-dialog-accessibility`, `new-features-v11`, `check-security-followup --summary-only`); `6/6` dedicated `sharp`/SSR user-request probes PASS; protected SQLite DB (`data/lore.sqlite` SHA-256 `40CF07C52BFAA52B334EF341456F970787F6DC701FFE18AD3C572CB5056DBD70`) untouched; scratch temp files cleaned; `0` retained background tasks.

## 2026-12-01 User Visual & UX Polish Pass (Unified Dark-Grey Stone, Miner Vault, Volumetric Crystals, Static Desktop Hub, 0ms 1,000-Round Sliders, Embedded Chat & 16 Raster Avatars — Completed & Verified)
- **Unified Neutral Charcoal Stone, Volumetric 3D Sprites & 16 Raster Chat Avatars (`config/uiAssets.ts`, `public/assets/ui/*.webp`, `public/assets/avatars/*.webp`, `chatAvatars.tsx`, `ChatProfileModal.tsx`):** color-matched all stone UI panels (`parchment-bet.webp` `RGB=(35.6,37.4,39.9)` spread `4.34`, `panel-wallet.webp` `(37.8,39.5,43.0)` spread `5.23`, `panel-stone.webp`, `panel-chat.webp`, `panel-ticker.webp`, `btn-stone.webp`, `btn-chip.webp`, `nav-stone*.webp`) to `tile-base.webp` neutral dark-grey charcoal stone (`(37.4,39.2,48.0)`), trimmed `parchment-bet.webp` to a crisp `22px` stone rim (`~93.5%` recessed cavity), built wider carved-stone + recessed-walnut `sidebar-bg.webp` (`520×960`, `86.5%` inner wood width), added volumetric `crystal-{on,off}.webp`, animated status medallions (`status-{mining,sealing,keeper}.webp`), carved crimson `btn-stone-red.webp`, and 16 bespoke `128×128` `.webp` portraits (`0` `<svg>` in `chatAvatars.tsx`, custom base64 uploads preserved).
- **Miner Vault Console, Jackpot Title Safe-Zone, Sidebar Frame/Pin & Instant Legal Nav (`compactNumber.ts`, `HeaderWalletCard.tsx`, `HeaderJackpots.tsx`, `HeaderPoolChart.tsx`, `Header.tsx`, `Sidebar.tsx`, `LegalScrollLayout.tsx`, `Analytics.tsx`, `RewardsXpPanel.tsx`, `WinsTicker.tsx`):** added BigInt-exact `formatCompactTokenDisplay` / `formatCompactNumberString` (`<100K` exact; `>=100K` -> `K/M/B` with exact `title`), equipped `HeaderWalletCard` with identity/gas status + tactile `Demo`/`Sound`/`FX` switches + carved red stone `Out` button (`btn-stone-red.webp` + two-step `"Sure?"` confirmation), shifted `FORGE CORE`/`MOON VAULT` titles down off the top frame (`pt-2.5 sm:pt-3` + `translate-y-[3px]`), widened `Blocks Left` crystal slots + `RoundStatusMedallion`, widened `#lore-sidebar` (`19.25rem`/`20rem`) with centered purple `pinAmethyst` on `Rewards` (`Letter 3`), and wired `<Link href="/privacy" prefetch>` / `<Link href="/terms" prefetch>` + idle `router.prefetch` warm-up.
- **Static Non-Scrolling Desktop Hub, Safe-Zone Insets, 0ms Thumb-Centered 1,000-Round Sliders & Embedded Stone Chat (`hubNumbers.ts`, `LineaOreClient.tsx`, `HubContent.tsx`, `HubGameBoard.tsx`, `MiningGrid.tsx`, `HubSidePanel.tsx`, `BetPanel.tsx`, `useAutoMinerForm.ts`, `ChatWindow.tsx`, `FloatingActions.tsx`, `globals.css`):** locked desktop `activeTab === "hub"` `<main>` to `lg:h-dvh lg:overflow-hidden` (`0px` mouse-wheel shift; secondary tabs keep `lg:overflow-y-auto` + `<760px` height fallback), unified `BetPanel`/`HubSidePanel`/`ChatWindow` onto neutral dark-grey stone (`#16181c`/`#1f2227`) with `.ui-stone-console` safe-zone insets (`px-[9.5%] pt-[7–7.5%] pb-[7.5–8%]`), removed slider fill `transition-[width] duration-75` (`0ms` lag) using exact thumb-centered `calc(8.5px + (100% - 17px) * ratio)`, capped Auto-Miner UI slider at `1..1,000` rounds with `1, 3, 5, 10, 15, 25` tile & `10, 50, 100, 250, 500, 1,000` round presets, mounted `#chat-panel-slot` + `Chat` stone tab inside `.ui-stone-console` so desktop chat matches exact width and never covers `BetPanel`, and added K/M stake/readout formatting (`formatHubCompactAmount`).
- **Verification (`@qa-gate` sequential gate):** `eslint --max-warnings=0` across all 23 modified TS/TSX files PASS (`0` errors, `0` warnings); `tsc --noEmit` PASS (`0` errors); `15/15` sequential standalone & isolated business suites PASS (`motion-dialog-accessibility`, `privy-login-accessibility`, `new-features-v11`, `public-copy-presentation`, `round-presentation`, `wallet-shell-actions`, `wallet-funding-presentation`, `game-data-presentation`, `jackpot-banner-presentation`, `hub-readonly-controls`, `chat-client-safety`, `wins-presentation`, `notice-stack`, `ui-motion-readonly`, `check-security-followup --summary-only`); `4/4` dedicated user-request `sharp`/SSR/contract probes PASS; protected SQLite DB (`data/lore.sqlite` SHA-256 `40CF07C52BFAA52B334EF341456F970787F6DC701FFE18AD3C572CB5056DBD70`) and user dev server (`localhost:3000`) untouched; `0` retained background tasks.

## 2026-12-01 UI/UX Full Audit Execution (`ui_ux_full_audit_report.md`) — Sprints 1–4 Completed & Verified
- **Tracker:** Sprint 1 (P0 hotfixes — done & verified) -> Sprint 2 (Demo, Hub G2, Web3 Tx UX — done & verified) -> Sprint 3 (G2 design system & mobile — done & verified) -> Sprint 4 (perf, WebP, motion, cleanup — done & verified).
- **User decisions:** run sprints sequentially with verification after each stage; Sprint 2 keeps current `BetPanel` materials and tile colors (only fix `WIN` digit contrast + duplicate `MANUAL BET`/`BOT SETTINGS` headers); Sprint 4 WebP conversion (tiles `256×256`) and deletion of the unused legacy files are approved (`public/whitepaper.md` intentionally retained per `docs/release-candidate-current.md:27`).
- **Sprint 4 changes & verification:**
  - **WebP Asset Pipeline, Legacy Cleanup & Next/CSP Config (`config/uiAssets.ts`, `public/assets/ui/*.webp`, `MiningGrid.tsx`, `Header.tsx`, `next.config.mjs`, `proxy.ts`):** converted all 31 active UI PNGs to WebP (`2,906.24 KB` -> `313.27 KB`, `-89.2%`, resizing 4 tile sprites `400×400` -> `256×256`), deleted 27 approved unused legacy files (`-2,106.99 KB` across `public/assets/ui/`, `public/ui/`, `public/`, and `app/fonts/`, cutting total `public/` + `app/fonts/` disk footprint `-4.59 MB` / `-76.7%` and cold-boot Hub raster traffic `-2,411.93 KB` / `-87.0%`), removed unused `tile-purple`/`btn-wallet-wood` preloads and `Header` `roundNowMs` ~2s SSE double-renders + inline `style={{}}`, added `images.formats: ["image/avif", "image/webp"]` in `next.config.mjs`, and excluded `early-runtime.js`, `avif`, and `woff2` in `proxy.ts`.
  - **Motion Hygiene, Reduced-Motion Override & Chat/Overlay Polish (`useReducedMotion.ts`, `globals.css`, `Sidebar.tsx`, `MaintenanceOverlay.tsx`, `useChat.ts`, `ChatWindow.tsx`, `WinsTicker.tsx`):** set `html[data-motion="full"]` on explicit user animation override without tab-unmount stripping, kept `.animate-spin` active under reduced motion, removed competing CSS `transform`/`animate-slide-up` on `.ore-tile` & `Sidebar` `NavItem` + replaced static inline `style={{}}` (`Sidebar`, `WinsTicker`), added `.chat-send-cooldown-ring` & `@media (hover: hover) and (pointer: fine)` guards + `.lore-hud-number` line-height fix, replaced heavy GPU `blur-[100–150px]` orbs in `MaintenanceOverlay` with zero-blur G2 gradients, and restricted `useChat` send cooldown to HTTP `200`/`429` with `ChatWindow` `role="dialog"`, Escape focus return, and inline `role="alert"` error feedback.
  - **1 Hz Countdown & ~2s SSE Cascade Isolation (`useGameCountdown.ts`, `useGameData.ts`, `useGameLiveStateSnapshot.ts`, `lineaOreClientSectionBuilders.ts`):** stabilized section & sub-section prop builders (`sidebarProps`, `walletShellProps`, `pageTabContentProps`, `floatingActionsProps`, `headerProps`) so 1 Hz `timeLeft` ticks update only countdown consumers (`Header`) while `Sidebar`, `WalletShell`, `PageTabContent`, and `FloatingActions` retain referential identity across `React.memo`; deduplicated unchanged `setTimeLeft`/`setPollPhase` dispatches; reused array/tuple references in `useGameLiveStateSnapshot` (`fallbackTileData`, `fallbackTileUserCounts`, `fallbackIndexedTilePools`, `fallbackJackpotInfoRaw`, `fallbackCurrentEpochData`, `fallbackPreviousEpochData`) and `useGameData` (`tileViewData`, `historyViewData`, `currentRoundEvidence`, `jackpotInfo`) across unchanged ~2s SSE blocks.
  - **Deterministic Pool-Growth Chart & `NoticeStack` Pause (`useChartData.ts`, `NoticeStack.tsx`):** replaced artificial fixed sine wave `ORGANIC_WAVE_SHAPE` with a smooth, deterministic monotonic pool-growth curve anchored to pool state / round progress (valid SVG cubic Bezier `linePath` across cold-start `0` pool, live step-ups, and steady pools); added hover/focus/`document.hidden` (`visibilitychange`) auto-dismiss timer pause & remaining-time resume to `NoticeStack` (`React.memo`, portal `z-[400]`) and replaced static `style={{ top }}` with Tailwind safe-area arbitrary utility.
  - **Verification (Sprint 4 + cumulative):** `eslint --max-warnings=0` across all 42 Sprint 4 + Sprint 3 + shared UI TS/TSX/MJS files PASS (`0` errors, `0` warnings); `tsc --noEmit` PASS (`0` errors); `17/17` sequential standalone & isolated business suites PASS (`motion-dialog-accessibility`, `new-features-v11`, `public-copy-presentation`, `unified-activity-ledger`, `round-presentation`, `wallet-actions-hook-behavior`, `notice-stack`, `ui-motion-readonly`, `chat-client-safety`, `game-data-presentation`, `wins-presentation`, `history-presentation`, `wallet-shell-actions`, `hub-readonly-controls`, `jackpot-banner-presentation`, `tutorial-public-copy`, `check-security-followup --summary-only`); `6/6` Sprint 4 invariant & regression probes PASS; protected SQLite DB (`data/lore.sqlite` SHA-256 `40CF07C5...`) and dev server (`localhost:3000`) untouched.
- **Sprint 3 changes & verification (verified in `#14`):**
  - **G2 Design System & Secondary Screens (`SecondaryPageHeader.tsx`, `UiPanel.tsx`, `UiTable.tsx`, `UiIconButton.tsx`, `UiSkeleton.tsx`, `UiButton.tsx`, `UiTabs.tsx`, `PageTabPanels.tsx`, `WhitePaper.tsx`, `Analytics.tsx`, `AnalyticsDepositsPanel.tsx`, `Leaderboards.tsx`, `RewardsXpPanel.tsx`, `FAQ.tsx`, `FirstVisitTutorial.tsx`):** unified all secondary pages onto G2 dark stone & forged bronze (`0` legacy `#06060f`–`#151724` hexes, `0` `slate-*`/`gray-*`/`indigo-*` utilities, `0` `(V11 economy)` strings, `0` `transition-all`); wired Cinzel `<h1>` `SecondaryPageHeader` across `Analytics`, `Leaderboards`, `RewardsXpPanel`, and `FAQ`; rebuilt `WhitePaper` with G2 codex panels, ToC (`#intro`..`#transparent-play`), `0` OS emojis, and Next.js `<Link>` for `/privacy` & `/terms`; updated `AnalyticsDepositsPanel` & `Analytics` to render `—` prior to initial deposit load; upgraded `FAQ` accordions to smooth CSS Grid `0fr -> 1fr`.
  - **390px Mobile HUD & 5×5 Keyboard Roving `tabIndex` (`MobileTabNav.tsx`, `Header.tsx`, `LineaOreClient.tsx`, `MiningGrid.tsx`):** made `MobileTabNav` opaque G2 stone (`bg-[#120e17]/98`) with visible `"Rewards"` label (replacing `"XP"`); hid jackpots & pool chart on mobile (`max-[899px]:hidden`) on non-Hub tabs via `activeTab` while preserving Skip-to-Main `<a href="#lore-main-content">` and `<main aria-label=...>` contracts; added WAI-ARIA 5×5 roving `tabIndex` (`1` tile `tabIndex={0}`, `24` tiles `tabIndex={-1}`) + `ArrowRight`/`ArrowLeft`/`ArrowDown`/`ArrowUp`/`Home`/`End` keyboard navigation on `MiningGrid`.
  - **Verification (Sprint 3):** `eslint --max-warnings=0` across all 29 modified + shared files PASS (`0` errors, `0` warnings); `tsc --noEmit` PASS (`0` errors); `11/11` isolated standalone & business suites PASS (`test-new-features-v11`, `test-motion-dialog-accessibility`, `test-public-copy-presentation`, `test-unified-activity-ledger`, `history-presentation`, `wins-presentation`, `ui-motion-readonly`, `tutorial-public-copy`, `wallet-shell-actions`, `game-data-presentation`, `check-security-followup --summary-only`); protected SQLite DB untouched.
- **Sprint 2 changes:**
  - **Demo Mode (`useDemoMode.ts`, `useLineaOreClientRuntime.ts`, `Header.tsx`, `PageTabContent.tsx`, `HubContent.tsx`, `MiningGrid.tsx`, `WinsTicker.tsx`, `useManualBetForm.ts`, `HubSidePanel.tsx`):** lifted `useDemoHubSimulation` into `useLineaOreClientRuntime` (with passive fallback guard in `HubContent`), added explicit `Try Demo` / `Exit Demo` toggle right on the Hub toolbar (`data-testid="hub-try-demo"`), synced `Header` (`Demo #N`, `Demo timer`, `Practice`, `Total pool`, zero rollover) and `WinsTicker` with Demo state, zeroed live `isDailyJackpot`/`isWeeklyJackpot` flags in Demo, hid `HubBalanceWarning` in Demo, isolated Demo manual bet `localStorage` (`DEMO_MANUAL_BET_AMOUNT_KEY`), and moved Demo balance delta pill inline (`ml-2`).
  - **Hub G2 & `1536×780` Laptop Fit (`MiningGrid.tsx`, `BetPanel.tsx`, `HubSidePanel.tsx`, `Sidebar.tsx`, `globals.css`):** added dark radial vignette behind winner tile digit + explicit `Win` / `You won` badge (`data-testid="tile-winner-badge"`) without altering `BetPanel` materials or `selected`/`hasMyBet`/`Heatmap` colors; renamed tab to `Manual Bet` and removed duplicate inner `Manual Bet` / `Bot Settings` titlebars; added `@media (min-width: 900px) and (max-height: 820px)` rules, `lg:pb-14` rail clearance above `FloatingActions`, and `overflow-y-auto` on `#lore-sidebar`.
  - **Web3 Tx UX & Wallet Safety (`useMining*.ts`, `useMiningReinvest.ts`, `BetPanel.tsx`, `HubContent.tsx`, `HubSidePanel.tsx`, `BackupGate.tsx`, `useWalletActions.ts`, `WalletSettingsTransferPanels.tsx`):** wired explicit manual bet stages (`Approving LINEA 1/2 -> Signing bet 2/2 -> Confirming...`) + clickable `Lineascan ↗` link, switched `useMiningReinvest` error reporting to `getBetErrorMessage` + tx hash link, added pre-click `Low ETH for gas` warning and clean-wallet `Approve + bet (2 steps)` fee hint, added claimable `+X.XX LINEA` amount to `Reinvest & Bet` and `alreadyBetInCurrentRound` guard on mobile `Reinvest & Bet`, added `I already saved my key` + `Log out` to `BackupGate`, cleared `"0.0"` withdraw defaults to `""`, and added 2-step recipient/amount confirmation (`withdraw-confirm-step`) before Privy silent withdrawals.
  - **Sprint 2 Polish (`Header.tsx`, `HeaderPoolChart.tsx`, `Sidebar.tsx`, `HubSidePanel.tsx`):** added `header-jackpots-skeleton` to prevent `+62px` cold-start CLS, removed `#0 / 00:00` cold-start flash (`Sync` / `--:--`), fixed right-edge SVG clip (`overflow-visible`) in `HeaderPoolChart`, polished `Sidebar` (`Hot Tiles` + `Most wins - last 40 rounds` preserved, removed `[#7] #7` duplicate, replaced fake `0 wins` with skeleton, made rows clickable to select tiles on Hub, raised micro-fonts to `>=11-12px`, removed `Retry` button in `verified` state), and bound `MobileMiningActionBar` strictly to `activeMode` with `IntersectionObserver` auto-hide when `#bet-panel` is visible.
- **Verification (Sprint 2):** `eslint` across all 27 changed TS/TSX files PASS (`0` errors, `0` warnings); `tsc --noEmit` PASS (`0` errors); `test-new-features-v11` (4/4), `test-motion-dialog-accessibility`, `test-privy-login-accessibility`, `test-public-copy-presentation`, `test-wallet-actions-hook-behavior` (20 cases), `test-round-presentation` (11 cases), `test-mining-tx-recovery-identity` PASS; 11 isolated business sub-suites (`game-data-presentation`, `wallet-funding-presentation`, `wallet-shell-actions`, `chat-client-safety`, `tutorial-public-copy`, `hub-readonly-controls`, `ui-motion-readonly`, `jackpot-banner-presentation`, `wins-presentation`, `mining-runtime-safety`, `wallet-runtime`) PASS; 12/12 Sprint 2 behavioral & SSR probes PASS; protected SQLite SHA-256 verified untouched before/after.
- **Verification (Sprint 1):** `eslint` on 27 changed files PASS (0 errors/warnings); `tsc --noEmit` PASS; `test-unified-activity-ledger`, `test-new-features-v11`, `test-motion-dialog-accessibility`, `test-wallet-actions-hook-behavior` (20 cases) PASS; business sub-suites notice-stack, wallet-funding, wallet-models, wallet-shell, chat-safety, mining-safety PASS; behavioral probe (floor math, draft inputs, slider scale, SSR markup of legal pages/NoticeStack/UiTabs/Analytics/TransferPanels/BackupGate) 10/10 PASS. Pre-existing baseline failures left untouched: `test-mobile-mining-action.ts:419` (`backdrop-blur-md`), `test-business-wallet-presentation.mjs:205` (`h-11` vs `h-10` on `#bet-amount-per-tile`), `test-business-direct-route-ssr.mjs` (mock list lacks `ForegroundCrystals`).
- **Sprint 1 changes:** shared `LegalScrollLayout` for `/privacy` + `/terms` (light-on-dark, readable); `NoticeStack` portaled to `body` at `z-[400]` + inline withdraw/deposit/export-key feedback in wallet settings and `BackupGate`; ETH/LINEA `Max` and Manual `Max` computed by floor from raw wei (ETH keeps `0.0005` reserve); desktop `ChatWindow` no longer collapses to `140px` or covers Demo buttons; `Auto-Miner` `Targets`/`Rounds` draft inputs (no more `115` on Backspace), non-linear rounds slider to `MAX_AUTO_MINER_CYCLES`, `5/10/25/50/100` presets; `AnalyticsActivityPanel` skeleton on `all`; `RewardsXpPanel` `Verifying...`/`Unverified` states + Lineascan link; `:focus-visible` on `.lore-slider` + Hub buttons; `UiTabs` parchment badge contrast; `OfflineBanner` fixed `z-[210]` opaque.

## 2026-12-01 Raster-Asset-Driven Tabletop UI Rebuild (Completed & Verified)
- **Direction:** Replaced all CSS-gradient/box-shadow/inline-SVG stone, parchment, crack, crystal, and winch fakes with a clean raster-asset-driven layout backed by one central asset map (`config/uiAssets.ts`) pointing to `/public/assets/ui/` and a deduplicated off-DOM probe helper (`app/components/ui/RasterAsset.tsx`) with zero broken-image fallbacks when artwork files are not yet present.
- **Step 1 (Fonts, Backdrop, Top Header):** Downloaded local `Spectral` WOFF2 weights (`500/600/700`) alongside local `Cinzel` (`600 900`) in `app/fonts/` (`app/layout.tsx`, `app/globals.css`), wired `#F3ECE1` warm stone text (`.lore-stone-text`) and `#1E1610` dark parchment ink (`.lore-parchment-text`), switched `PageBackdrop.tsx` to fullscreen `bg-lattice.webp`, and rebuilt `HeaderJackpots.tsx` (`crest-forge.png`, `crest-moon.png`), `Header.tsx` (`Blocks Left` strictly as 10 `crystal-on.png`/`crystal-off.png` icons), `HeaderPoolChart.tsx`, and `HeaderWalletCard.tsx`.
- **Step 2 (5×5 Crystal Lattice):** Stripped `WinnerShatterOverlay` inline SVG from `MiningGrid.tsx`, wired all 5 raster tile states (`tile-base.png`, `tile-veins.png`, `tile-selected.png`, `tile-purple.png`, `tile-resonant.png`), kept only live tile telemetry (`#id`, players+icon, center stake, multiplier), and added smooth Balatro/Hearthstone lift/tilt dynamics (`±1.5deg`, `scale(1.03)`, `z-10`, disabled under `reducedMotion`).
- **Step 3 (Sidebar, Bet Scroll, Chat, Shared UI & Legal):** Rebuilt `Sidebar.tsx` (`kael-header.png`, 6 `nav-stone.png` plaques, and 3 separately tilted `parchment-note.png` cards at `-2deg` / `1.5deg` / `-1deg` in `#1E1610` dark ink), `HubSidePanel.tsx` & `BetPanel.tsx` (removed `WinchCrankSpool` inline SVG, mounted `parchment-bet.png` + tactile chips + `btn-stone.png` CTA with strict `#1E1610` parchment contrast), cleaned `UiButton.tsx`, `UiTabs.tsx`, `UiPanel.tsx`, `FloatingActions.tsx`, `ChatToggleButton.tsx`, `ChatWindow.tsx`, `LineaOreClient.tsx`, `FAQ.tsx`, `app/privacy/page.tsx`, and `app/terms/page.tsx`, created `public/assets/ui/README.md`, and hardened `ErrorCatcher.tsx` + `logger.ts` against non-`ErrorEvent` resource errors.
- **Step 5 (Full `motion` Physics, Unified Stone Pebbles, Foreground Crystals, 3D Wax Seals & 8+4 Layout Polish):** Installed `motion` (wrapped app in `MotionConfig`), switched tabletop backdrop (`bg-lattice.webp`) to clean warm oak planks + compact foreground corner crystal overlays (`crystals-{tl,bl,br}.png` on `z-[35]`), replaced all 5 tiles with 100% identical symmetric rounded 3D stone pebbles (`tile-{base,veins,selected,purple,resonant}.png` + `motion.button` spring hover/tilt/tap), replaced the black `Waiting for winners...` strip with sculpted walnut-and-bronze `panel-ticker.png`, widened the right rail from `9+3` to `8+4` (`371px` wide Wallet, Ring-Binder Journal & Miner Chat; `142×123px` `1.15:1` stone pebbles), widened `parchment-bet.png` via 3-slice (`+21px` clearance right of binder rings), unified `Manual` & `Auto-Miner` journal height (`392px === 392px` closed, `304px === 304px` chat open — `0px` diff!), wired spring winch crank + smooth compression + `motion.div` chat rise, rebuilt sidebar letters with seamless `note-clean.png` + non-squished `1:1` 3D `wax-seal-{red,gold}.png` & `pin-amethyst.png`, and kept decoded sprites pinned in `RasterAsset.tsx` (`visibleBrokenImgs: 0` on instant tile click).
- **Step 6 (Realistic Solid-Stone & Stacked-Parchment G2 Overhaul):** Widened hub layout (`max-w-[1760px]` in `LineaOreClient.tsx`), removed opaque CSS rectangular fills behind torn parchment letters, stacked bet sheets, stone HUD bars, and wood-bronze ticker (`app/globals.css`), rebuilt solid realistic chiseled obsidian/basalt tiles without cartoon outlines (`tile-{base,veins,purple,selected,resonant}.png`), chiseled riveted rectangular nav plaques (`nav-stone.png`, `nav-stone-active.png`), realistic riveted stone `Wallet` (`panel-wallet.png`) and seamless stone HUD (`panel-stone.png`) without white vertical `border-x` dividers in `Header.tsx`, upgraded `HeaderPoolChart.tsx` wave sparkline, expanded `Hot tiles` in `Sidebar.tsx` to display 5 tiles (`hotTiles.slice(0, 5)`), replaced the ring-binder + wooden winch spool in `HubSidePanel.tsx` / `BetPanel.tsx` with a static natural stacked-parchment sheet pile (`parchment-bet.png`, unified `348px` height across Manual/Auto-Miner/Chat with responsive `px-[11.5%]` safe margins at `1440px` and `1920px+`), and turned `ChatToggleButton.tsx` into an exact `40×40` square icon button matching `[X]` and `[GitHub]`.
- **Step 7 (Authentic G2 Solid Chiseled Stones, Shatter Reveal, Demo Heatmap, Grimoire+Winch & Rewards Fix):** Installed audited pure-markdown Emil Kowalski motion skills (`emil-design-eng`, `emil-animate`, `emil-animation-performance`) in `~/.gemini/config/skills/` and wired `--ease-out` / `.lore-pressable` / stationary hover hitboxes across the UI; generated and chroma-extracted 9 fresh hand-painted G2 assets (`tile-{base,veins,selected,purple,resonant}.png`, solid chiseled `panel-stone.png`, tall faceted `crystal-{on,off}.png`, leather-bound layered parchment `parchment-bet.png`, and interactive `winch-spool.png`) compressed 3–5× (`36–95 KB` per tile) with GPU pre-warm in `MiningGrid.tsx` and immediate first-paint rendering in `RasterAsset.tsx`. Shifted Hub right (`40px` oak gap from Sidebar in `LineaOreClient.tsx`), fixed the Chromium Skia `drop-shadow + transform` text-occlusion & flicker bug on `Rewards` / `Protocol stats` / `Hot tiles` by moving `drop-shadow` strictly onto `<RasterLayer>` and using stationary outer hitboxes + clickable `Rewards ->` tab navigation (`Sidebar.tsx`), removed the rectangular pill around `#69` in `Header.tsx`, upgraded `HeaderPoolChart.tsx` + `useChartData.ts` to G2's luminous cyan-to-violet mountain-wave area chart, fixed Demo Mode Heatmap (`Cold -> Cool -> Warm -> Hot` relative inside-stone thermal wash + inline legend), removed bottom winning-tile captions (`Round win`/`Your win`/`loreMsg`) while making `tile-resonant.png` shatter outward with animated golden embers, upgraded `Manual`/`Auto-Miner` with the leather grimoire, interactive spring-rotating winch crank, antique bronze sliders, and locked `364px` height (`0px` jump), and fixed `ChatWindow.tsx` opaque dark stone backdrop + below-`#bet-panel` positioning.
- **Verification (Step 7):** `eslint` (`0` errors, `0` warnings across all 13 modified UI files), 4 presentation suites (`game-data`, `jackpot-banner`, `wallet`, `public`) PASS, `test-motion-dialog-accessibility.ts` PASS, `git diff --check` PASS, and full live Playwright visual QA (`1440×900` Demo Manual / Heatmap / Shatter Reveal / Auto-Miner + `1536×780` laptop DPI + `1920×1080` Chat Open): `pageErrors: []`, `brokenImgs: []`, `overflowX: 0`, `hubGapFromSidebarPx: 40`, `heightDiffManualToAuto: 0` (`364px`), `heatmapSpread: {cold:5, cool:8, warm:7, hot:3}`, `hasBottomRoundWinRibbon: false`, `hasFloatingLoreToast: false`, `rewardsHitboxShiftPx: 0`, `openedRewardsTab: "Rewards & XP"`, `laptop780.rewardsFitsViewport: true`.
- **Step 8 (Cohesive Gothic Sidebar Shield, Foreground Crystals, Stone Wallet, Stone Bet Console, Filled 1000-Round Sliders & Identical-Shape 4-State Tiles):** Replaced boxy sidebar backdrop with gothic winged dark-stone & walnut shield (`sidebar-bg.png`), lifted `ForegroundCrystals` to `z-[45]` so bottom-left amethyst cluster protrudes volumetrically over the sidebar stone rim without blocking `Rewards`/`Privacy`, rebuilt `panel-wallet.png` as a unified solid carved slate stone matching `Epoch` & `Total pool`, replaced the parchment book + spinning winch with a cohesive carved dark-slate stone console (`parchment-bet.png`, `btn-stone.png`, `btn-chip.png`, `UiTabs` `stone` variant) featuring luminous cyan-to-amethyst filled progress sliders in `Auto-Miner` with `MAX_AUTO_MINER_SLIDER_ROUNDS = 1000`, unified all 4 tile states onto the exact same square carved stone silhouette (`base` dark grey -> `selected` cool steel-blue + tilt -> `hasMyBet` electric blue-cyan cracks -> `winner` square dark stone fractured with molten yellow-orange cracks), replaced noisy Heatmap overlays with a calm single-axis dark-stone thermal wash + thin glowing bottom bar, and updated `Hot Tiles` parchment with `"Most wins - last 40 rounds"` + single-line `#id` / `N wins` rows.
- **Verification (Step 8):** `eslint` (`0` errors, `0` warnings), all 5 presentation/accessibility suites PASS, `git diff --check` PASS, and 5-state live Playwright visual QA (`selected`, `placed blue cracks`, `clean heatmap`, `square molten winner`, `Auto-Miner 1000-round filled sliders`): `pageErrors: []`, `brokenImgs: []`, `overflowX: 0`, `cyclesSliderMax: "1000"`, `hasHotTilesSubtitle: true`, `hasExplicitWinsWord: true`, `hasBottomRibbon: false`, `heightDiffManualToAuto: 1px`. Note: `scripts/test-mobile-mining-action.ts:419` still asserts legacy `min-[900px]:backdrop-blur-md` on `gameplay-stage`, and `app/api/season-xp/route.ts:294` has a pre-existing unrelated TS error (`loadCurrentSeasonXpBoard`).

## 2026-12-01 G2 Living Crystal Altar UI Overhaul (Superseded by Raster-Asset Rebuild above)
- **Direction:** Full hand-crafted dark-fantasy tabletop aesthetic (**G2**) uniting Kael's Crystal Lattice lore with carved wood/obsidian/bronze frames, aged parchment ledgers, and custom transparent WebP emblems (`public/ui/g2/{lore-kael-crest,forge-core-emblem,moon-vault-emblem}.webp`).
- **Key Upgrades:**
  - **Sidebar & Claim Seal (`Sidebar.tsx`):** Kael hooded-miner `LORE` crest, 6 carved wood/bronze navigation buttons, pinned parchment `Protocol stats` and `Hot Tiles` cards, and a gleaming golden-and-emerald wax-sealed `CLAIM` button explicitly reporting the count of winning rounds (`N winning round(s)` + `Claim all N rounds in 1 tx`) alongside per-round rows.
  - **Slim Jackpots & Aligned Header (`HeaderJackpots.tsx`, `Header.tsx`, `HeaderPoolChart.tsx`, `HeaderWalletCard.tsx`):** Slimmed `FORGE CORE` / `MOON VAULT` forged banners to free vertical space, aligned `Epoch + 10 glowing crystal-shard Blocks Left`, `Total pool` filled cyan-to-violet wave chart, and `Wallet (Settings + Out)` on one crisp horizontal level.
  - **Larger 5×5 Obsidian Grid & Shatter Win Animation (`MiningGrid.tsx`, `globals.css`):** Expanded 5×5 board height, added icy-cyan hairline crystal veins for funded tiles, faceted amethyst corners for selected tiles, subtly lifted emerald-jade slabs for player bets, and `WinnerShatterOverlay` (animated SVG fracture cracks + bursting stone/gold shards + sparks, fully `reduced-motion` compliant).
  - **Leather Ring-Binder Bet Journal, Spinning Winch Crank & Chat (`HubSidePanel.tsx`, `BetPanel.tsx`, `FloatingActions.tsx`, `ChatToggleButton.tsx`, `ChatWindow.tsx`):** Wrapped `Manual` / `Auto-Miner` inside a leather-bound parchment journal with an interactive `WinchCrankSpool` that rotates on bet nudges and winds `+360deg` / `-360deg` to smoothly hoist/compress the journal whenever `Miner Chat` opens/closes directly beneath it; styled the bottom-right `[X] [GitHub] [Chat]` dock.
  - **Site-wide Consistency (`UiTable.tsx`, `UiPanel.tsx`, `UiButton.tsx`, `UiTabs.tsx`, `Analytics.tsx`, `RewardsXpPanel.tsx`, `Leaderboards.tsx`, `WhitePaper.tsx`, `FAQ.tsx`, `app/privacy/page.tsx`, `app/terms/page.tsx`):** Unified all secondary tabs and transformed `/privacy` and `/terms` into leather-bound parchment grimoire scrolls.
- **Verification:** `eslint` across all 28 modified files (`0` errors, `0` warnings), `test-motion-dialog-accessibility.ts` PASS, 10/10 UI/SSR/wallet/jackpot/wins/chat/history/dialog suites PASS, `git diff --check` PASS, and live Playwright visual audit on `http://localhost:3000` (closed chat, open chat, `/privacy`).

## 2026-11-30 Obsidian Forge Flagship Hybrid UI Pass (Completed & Verified)
- **Direction:** Hybrid synthesis uniting the original Obsidian Violet/Emerald/Cyan atmosphere with Monolith Forge's warm Molten Gold accents, 2-font typography (`Inter` + `Cinzel`), and volumetric 2026 glass-obsidian polish (`#07080F` base, aurora + radial-masked micro-dot lattice, frosted `.hud-glass` surfaces, top specular hairlines, shimmer-sweep prism CTAs).
- **Key Upgrades:** Sculpted 3D obsidian `MiningGrid` tiles with golden aura + live pool-share energy vein bars for funded tiles, charged amethyst-prism selected tiles with glowing dot indicators, crisp multiplier pills, luminous `FORGE CORE` / `MOON VAULT` jackpot cards (`unoptimized` direct PNG rendering fixed missing chest icons), glowing violet-cyan pool sparkline, amethyst-to-gold `LORE` brand lockup, and a desktop `Round outlook` card in `HubSidePanel` (live active tiles, win coverage %, estimated LINEA payout range including rollover, and V11 94%/3%/0.95% split bar). Fixed 1280px readout truncation (`20.00 LINEA`) in `BetPanel`.
- **Verification:** `eslint` PASS (`0` errors, `0` new warnings across all edited files), `test-motion-dialog-accessibility.ts` PASS, 4 core UI presentation suites + full 10 UI/SSR/wallet/jackpot/chat/history suites PASS, and headless Playwright screenshots on live `http://localhost:3000` (`1440×900` & `1280×800`) verified `0px` horizontal overflow, visible jackpot chests, crisp non-truncated readouts, and above-the-fold 5×5 fit. Note: `tsc --noEmit` reported 0 errors in all UI files and 1 unrelated pre-existing TS error in `app/api/season-xp/route.ts:294` (`loadCurrentSeasonXpBoard`).

## 2026-11-30 Monolith Forge UI Redesign (Stages 1–5 Completed & Verified)
- **Direction:** Warm Volcanic Charcoal (`#0B0A09` / `#13110F` / `#1B1815`) + Forge Amber (`#F59E0B`) primary & Oxidized Teal (`#2DD4BF`) secondary accents; strict 2-font system (`Inter` with `tabular-nums lining-nums` + `Cinzel` display wordmark/vault titles; removed `Rajdhani`).
- **Stage 1 (Tokens & Primitives):** `app/layout.tsx`, `app/globals.css`, `app/components/PageBackdrop.tsx`, `app/components/ui/{tokens,UiPanel,UiButton,UiBadge,UiIconButton,UiInput,UiSkeleton,UiTable,UiTabs}.tsx`. Removed GPU blur orbs/crystal particle background noise; added `@media (prefers-reduced-motion: reduce)` alongside `html[data-motion="reduced"]`.
- **Stage 2 (Shell, Nav, Header):** `app/LineaOreClient.tsx`, `app/components/{Sidebar,MobileTabNav,Header,WinsTicker,NoticeStack,FloatingActions}.tsx`, `app/components/header/{HeaderJackpots,HeaderPoolChart,HeaderWalletCard}.tsx`, `app/lib/jackpotVisualTheme.ts`. Compacted header rhythm so the full 5×5 board fits above the fold at `1440×900` (`gridBottom: 778px`) and `1280×800` (`gridBottom: 749px`); added mobile brand top bar and preserved all Privy/wallet/data-testid contracts.
- **Stage 3 (Mining Hub):** `app/components/{HubContent,HubGameBoard,HubSidePanel,MiningGrid,BetPanel}.tsx`. Removed card-in-card stage nesting, applied clear 5-state Forge Amber / Oxidized Teal tile semantics, legible controls/multipliers, and fixed 1280px preset/readout spacing after screenshot audit.
- **Stage 4 (Secondary Screens, Modals, Chat):** `app/components/{Analytics,RewardsXpPanel,Leaderboards,WalletSettingsModal,FAQ,WhitePaper,FirstVisitTutorial,BackupGate}.tsx`, `app/components/wallet/WalletSettingsOverviewPanel.tsx`, `app/components/chat/{ChatToggleButton,ChatWindow}.tsx`.
- **Stage 5 (Verification):** `typecheck` PASS (`0` errors), `eslint` PASS (`0` errors across all redesigned files, `0` newly introduced warnings), `build:summary` PASS (`compiled: true`, `proxy: true`, `0` errors, `0` warnings), `test-motion-dialog-accessibility.ts` PASS, 9/9 UI/SSR/wallet/jackpot/chat/history suites PASS, and headless Playwright visual audit on production build (`1440×900`, `1280×800`, `390×844`) verified `0px` horizontal overflow, `0` `pageErrors`, strictly 2 loaded font families (`interDigits` + `loreTitle`), above-the-fold 5×5 grid fit, and screenshot inspection. Note: `test-admin-session-security.mjs` inside `test:logic:summary` hit an unrelated Windows sandbox `EPERM` on `rmSync` in `AppData\Local\Temp`.

## 2026-11-30 Full Project Audit Backlog Execution (In Progress — Waves 1, 2 & 3 Completed)
- **Wave 1 (P0: T01–T06 — Completed & Verified):**
  - **T01 (`useGameCoreReads.ts`, `useGameGridReads.ts`, `useGameEffectiveState.ts`, `useGameData.ts`):** Masked cached wagmi hook `data` to `undefined` when `!liveContractReadsEnabled` and switched epoch selection to `resolveLatestPositiveEpoch` (`max(actualCurrentEpoch, fallbackCurrentEpoch)`) + `pickFresherEpochTuple` so stopping Auto-Miner or recovering SSE never freezes the UI on stale RPC cache.
  - **T02 (`HubContent.tsx`, `HubSidePanel.tsx`, `BetPanel.tsx`, `useAutoMinerForm.ts`):** Fully isolated Auto-Miner in Demo Mode (`effectiveHandleAutoMine` blocks real on-chain starts, entering Demo Mode stops any active Auto-Miner, and desktop/mobile Auto-Miner controls lock with `DEMO MANUAL ONLY` / `DEMO ONLY`).
  - **T03 (`useAutoMinerForm.ts`, `BetPanel.tsx`, `HubSidePanel.tsx`, `useMiningGuards.ts`, `useMiningLifecycle.ts`):** Added `&& !isAutoMining` guards across `isRevealing`, `!liveStateReady`, `readOnlyReason`, `actionInFlightRef`, and wallet/RPC readiness checks so `STOP BOT` is always immediately clickable.
  - **T04 (`bot.ts`):** Re-verified `epoch > pending.epoch || (epoch === pending.epoch && isResolved)` via `readAgreedKeeperEligibility` upon `pendingResolve` revert and cleared `pendingResolve` immediately without triggering the 5-minute `PENDING_RESOLVE_REVERT_RETRY_MS` freeze when a player's bet already settled the round.
  - **T05 (`app/api/_lib/rpcLogRange.ts`, `jackpotsService.ts`, `publicReadModelPolicy.ts`, `recent-wins/data.ts`, `live-state/shared.ts`, `deposits/route.ts`, `scripts/indexer.ts`, `server/storage.ts`):** Extracted shared `extractExplicitProviderMaxBlockRange` + `resolveReducedRpcLogChunk` (`MIN_CHUNK = 50n <= 100n`) for 100-block free-tier RPC caps, and prevented 2-minute repeated empty jackpot chain scans via `hasActiveIndexerLease()` + `jackpotVerifiedThroughBlock`.
  - **T06 (`app/api/bootstrap-resolve/{shared,route}.ts`, `server/storage.ts`, `app/api/_lib/externalRateLimit.ts`):** Released SQLite/Redis keeper locks in `finally` (`releaseResolveLock`) so two-step `commitResolve -> revealResolve` and receipt retries are not self-throttled for 5 minutes, and routed `sendRawTransaction` through `getBootstrapBroadcastClient()` (`getPreferredLineaRpcs`, `publicnode` first on Sepolia).
- **Wave 2 (P1: T07–T12 — Completed & Verified):**
  - **T07 (`useRewardScanner.ts`, `useDeepRewardScan.ts`, `useWalletAncillaryData.ts`, `usePageAncillaryData.ts`, `useLineaOreHubRuntime.ts`, `usePrivyWallet.ts`, `useLineaOreClientRuntime.ts`, `PageTabContent.tsx`, view-prop builders):** Added `writeContractAsync` fallback (`decodeFunctionData` -> `claimAll`) + explicit wallet-not-ready warnings across `claimReward`/`claimAll`/`claimOne`/`claimAllDeep`, and wired `useSwitchChain` + EIP-3085 `4902` (`switchExternalWalletChain`) wrong-network banner & auto-switch before `writeContractAsync`.
  - **T08 (`useLineaOreHubRuntime.ts`, `useMiningReinvest.ts`, `BetPanel.tsx`, `HubSidePanel.tsx`, `useMiningGuards.ts`, `useDemoMode.ts`):** Switched round-end bet/reinvest target-epoch advancement to `blocksLeft <= 0` (with wall-clock fallback when `blocksLeft == null`) and enforced `MIN_BET_PER_TILE_LINEA = 1` across `scaleManualBetAmount`, `sanitizeLastBet`, `MobileMiningActionBar` `formatExactMobileBetTotal`, and `placeDemoBet`.
  - **T09 (`useGameEpochPresentation.ts`, `useGameLiveStateSnapshot.ts`, `useManualBetForm.ts`, `useAutoMinerForm.ts`, `BetPanel.tsx`, `HubSidePanel.tsx`, `useGameCountdown.ts`, `useGameData.ts`, `useMiningGuards.ts`):** Gated reveal animation to single-epoch step (`actualCurrentEpoch === visualEpochBigInt + 1n`), shortened client `live-state` snapshot TTL to 2m, removed `isRevealing` betting/input locks, isolated `setPollPhase` to block countdown when available, and removed duplicate pending-bet toasts.
  - **T10 (`server/storage.ts`, `app/api/season-xp/route.ts`):** Added per-epoch incremental `LeaderboardEpochIndex` (`0.034ms` p95 materialized read & `<1ms` dirty-epoch update vs full 110k-row scan inside `BEGIN IMMEDIATE`), coalesced revision bumps inside `commitIndexerChunk`/`runIndexerStorageTransaction` + gated no-op cursor/meta writes, and separated `getSeasonXpDataRevision()` with async event-loop-yielding singleflight board caching.
  - **T11 (`app/api/_lib/trustedAuthOrigin.ts`, `app/api/season-xp/route.ts`, `app/api/mining-hour/route.ts`, `app/api/admin/processes/route.ts`):** Enforced `Origin`/`Referer` validation in `isSameOriginBrowserRequest` even when `Sec-Fetch-Site` is absent and wired `403` CSRF checks onto `POST/DELETE /api/season-xp`, `POST /api/mining-hour`, and `POST /api/admin/processes`.
  - **T12 (`scripts/deploy-v11-mainnet.ts`, `scripts/verify-v11-mainnet-deployment-manifest.mjs`, `scripts/analyze-live-canary-proof.mjs`, `scripts/run-testnet-soak-supervisor.mjs`):** Raised min `epochDuration` to `30s`, verified `treasuryRecipient` contract bytecode in `--check-rpc`, added post-deploy `constructorArgs` + `currentEpoch === 1n` + `normalizedExecutableRuntimeSha256` assertions, fixed `${epoch}:${resolveAction}` & `managed-soak` `previewSha256` rules in `analyze-live-canary-proof.mjs`, and aligned V11.2 soak supervisor defaults.
- **Wave 3 (P2: T13–T16 — Completed & Verified):**
  - **T13 (`HeaderWalletCard.tsx`, `HeaderPoolChart.tsx`, `BetPanel.tsx`, `HubSidePanel.tsx`, `MiningGrid.tsx`, `UiTabs.tsx`, `Analytics.tsx`, `AnalyticsActivityPanel.tsx`, `Leaderboards.tsx`):** Upgraded mobile touch targets (`Settings`, `Out`, `Reload`, `Mute`, `Clear`, `Exit Demo`, `Reveal now`, `Reset 1,000`, `Reinvest & Bet`, `Betting mode` tabs) to `44×44px`, added two-step `"Sure?"` logout confirmation on `Out`, expanded `375px` mobile 5×5 board aspect/tile legibility (`Round win`/`Your win`/`Near-miss` single-line fit without overlap), and linked `aria-controls` / `role="tabpanel"` / `aria-labelledby` across all `UiTabs` surfaces.
  - **T14 (`HeaderJackpots.tsx`, `RewardsXpPanel.tsx`, `useAutoMinerForm.ts`, `useDemoMode.ts`, `FAQ.tsx`, `WhitePaper.tsx`, `public/whitepaper.md`):** Preserved `HeaderJackpots` `AWARDED` state in V11.2 when `pool <= 0` and updated `Surge/Grand Jackpot` `alt` text; added `AbortController`, multi-week `userClaims` sum, and truthful `0 XP` copy for connected wallets in `RewardsXpPanel`; added `autoMinerStorageReady` (`persistAutoMinerInputsAfterRestore`) in `useAutoMinerForm`; cleaned Demo Mode exit state and moved `triggerReveal()` out of React `setTimeLeft` updater in `useDemoMode`; updated stale `2h/72h` jackpot descriptions to V11.2 `epochBlocks` active-round pity.
  - **T15 (`public/ui/obsidian-crystal-bg.webp`, removed 7 unused `public/ui/icon-*.jpg`, `PageTabPanels.tsx`, `HubContent.tsx`, `useGameLiveStateSnapshot.ts`, `ChatProfileModal.tsx`, `HubGameBoard.tsx`, `hubFeeEstimate.ts`, `audit-chain-indexer-window.mjs`, `playtest-wallet.ts`):** Removed `3.84 MB` of unused `icon-*.jpg` files and compressed `obsidian-crystal-bg.jpg` (`603 KB`) to `obsidian-crystal-bg.webp` (`33.8 KB`); split `FAQ`, `Leaderboards`, and `WhitePaper` via `next/dynamic` while preserving synchronous Node SSR on direct routes; gated `/api/mining-hour` polling on page visibility with `AbortController`; stabilized SSE `useEffect` deps in `useGameLiveStateSnapshot`; scoped `useLayoutEffect` deps in `ChatProfileModal`; eliminated all 10 ESLint `no-unused-vars` warnings.
  - **T16 (`scripts/indexer.ts`, `app/api/claim-candidates/route.ts`):** Queried and persisted `JackpotWon` / `jackpotBonus` during `runEpochReconcile`, preserved all epochs `1..N` in `scoped_user_activity` on multi-epoch `BetsReinvested`, and added `try/catch` + `logRouteError` + `503 no-store` to `GET /api/claim-candidates`.
- **Next:** Wave 4 (P3: T17–T18 — `check:summary`, `build:isolated`, `docs/current_state.md`, live local E2E with isolated DB, and `git commit` only after explicit user confirmation).

## 2026-11-30 V11.2 Full Audit & Optimization Waves (Completed & Verified)
- **Scope:** Implemented the approved 4-wave optimization & hardening plan (`audit_and_optimization_report.md`) in small verified steps on isolated temporary SQLite paths.
  - **Step 1 (Wave 1A):** V11.2 `epochBlocks` Mainnet manifest binding (`30` blocks) + keeper (`bot.ts`) & `/api/bootstrap-resolve` block-anchored timing, 60s `wait_reveal` lock cap, and unfinalized-receipt `200 pending` response.
  - **Step 2 (Wave 1B):** Privy Sepolia broadcast RPC separation (`publicnode` first) + `multicall.wait = 16`, `useRewardScanner` incremental `[startEpoch..cachedLastScanned]` scan & `getClaimableSummary` fast-path, and Auto-Miner single-use in-memory `"retry-wait"` continuation + `EoaNonceLockError` / `PendingMiningTxSafetyError` / `claimSeasonReward` nonce-lock hardening.
  - **Step 3 (Wave 2):** V11 Near-Miss reward summary & single-multicall batching (`rewardSummary.ts`), indexer event accuracy (`jackpotBonus`, exact `epochsClaimed`, `BetsReinvested` dedup), Fetch Metadata CSRF (`isSameOriginBrowserRequest`), 7-day chat `absoluteExpiresAt`, `DELETE /api/chat/auth`, EIP-1271/ERC-6492 signature bounds, per-bucket `localFallbackBuckets`, and `run-bot-forever.mjs` `shell: false` + exit-code-`78` halt.
  - **Step 4 (Wave 3):** SQLite `PRAGMA journal_size_limit`, composite indexes & clean-startup trigger precheck, memoized `lastValidatedLeaderboardCache` (`0.06ms` p95 vs `262ms` raw across `110k` rows) + `deferLeaderboardRebuildDepth`, shared O(1) `/api/season-xp` cache + rank-#1 Merkle dust fix, unified `/api/live-stream` SSE broadcaster + 1.5s singleflight `/api/live-state` + `eth_getLogs` delta cache, static `/api/*` CSP without per-request nonce in `proxy.ts`, and cached OG art data-URL resolution in `/api/jackpots/og`.
  - **Step 5 (Wave 4):** React 19 render isolation (`useChartData` isolated inside `HeaderPoolChart`, `Header` 1s double-render & timeout churn eliminated, `HubContent` countdown re-renders eliminated via ref-backed `useMiningReinvest` & `useLineaOreHubRuntime` callbacks, memoized `normalizeV11EpochTuple` & `useGameTileUserCounts`, pure `useGameUserBets`, singleton `AudioContext` + storage-key filtering, lazy `Analytics` sub-tabs), Web3 RPC deduplication (`linea_estimateGas` object response fix, `lineaToken()` memoization, `userTileBets` deduplication, `{from,to}` transfer log filter, `seasonWeekClaimed` multicall, SSE-aware round-end refetch guard), and Next.js `turbopack.resolveAlias` (`./config/emptyModuleStub.mjs`; kept `optimizePackageImports` off for `viem`/`wagmi`/`@privy-io/react-auth` due to Next.js 16 `--webpack` `@vercel/nft` BigInt trace incompatibility).
  - **Step 6 (Verification):** `run-hermetic-build.mjs` (`npm run build`) PASS (`33/33` pages, `36` routes + `Proxy`, `exit 0`), `test-contract-v11.mjs` PASS (`16,564` B runtime, V11.2 block-anchored invariants), `test-new-features-v11.mjs` PASS (`4/4`), `check-contract-compilation-provenance.mjs --target=v11` PASS (`manifestMatches: true`), `tsc --noEmit` PASS (`0` errors), `eslint` PASS (`656` files, `0` errors; `0` warnings on all modified files), `test-api-route-matrix.ts` PASS (`9` routes, `85` black-box requests, `5` fault mutants, 2-process limiter), `test-leaderboard-materialization.ts` / `test-global-stats-materialization.ts` / `test-season-xp-prune.ts` / `test-indexer-event-storage.ts` PASS, all non-git business-logic & P1 sub-suites PASS (`test-v10-preview-env-boundary` skipped only due to worktree `.git` parent outside Windows sandbox), owned temp dirs cleaned, `0` retained background tasks.

## 2026 AAA Obsidian Crystal UI/UX Polish & Full Audit (Completed & Verified)
- **Wave 1:** Generated 7 bespoke 3D obsidian-crystal PNG/JPG assets (`public/ui/obsidian-crystal-bg.jpg`, `icon-mining.jpg`, `icon-analytics.jpg`, `icon-rewards.jpg`, `icon-leaderboard.jpg`, `icon-whitepaper.jpg`, `icon-faq.jpg`, `icon-vault.jpg`), upgraded `PageBackdrop.tsx` & `CrystalParticles.tsx` with drifting ambient nebula orbs + crystal sanctuary art, removed `Sepolia` badge next to `LORE` in `Sidebar.tsx` and replaced nav/stats SVGs with 3D icon badges.
- **Wave 2:** Fixed Header vertical rhythm (`6px` Jackpots->HUD vs `16px` HUD->Stage), enlarged Mute icon (`h-5 w-5` inside `h-8 w-8` glowing button + `aria-pressed`), enlarged Wallet address/LINEA/ETH + animated live balance/gas decrease & increase delta pops (`HeaderWalletCard.tsx` + Demo balance delta in `HubSidePanel.tsx`), cleaned `MiningGrid.tsx` (removed `Live Grid` caption, tactile Heatmap switch, dead-center larger stake numbers, borderless multipliers, clean bottom padding without clipping), equalized `Manual Bet` (`410px`, no `Keep ETH for gas`, untruncated `Coldest 5` / `Repeat Last` / `Clear`) & `Auto-Miner` (`410px` with interactive `.lore-slider` range sliders), aligned left-docked `ChatWindow.tsx` (`410px` exact height match, solid opaque backdrop, `0px` game overlap), and added auto-close Chat on tab switch (`useAppShellState.ts`).
- **Wave 3:** Fixed `WalletSettingsModal.tsx` `shrink-0` header & section tabs overlap, upgraded Sound/Animation/Demo controls to animated Obsidian Crystal switches + `Test Sound` button (`WalletSettingsOverviewPanel.tsx`), upgraded Web Audio harmonic synthesis & fixed StrictMode mute double-toggle / cross-component render warning (`useSound.ts`), wired missing `reveal`/`win` + Demo Mode sounds (`usePageRuntimeEffects.ts`, `HubContent.tsx`), and hardened `exportEmbeddedWallet` error reporting (`buildLineaOreClientRuntimeViewProps.ts`).
- **Verification:** `eslint` (`0` errors on all 19 edited files), 6 business-logic presentation/wallet/chat/route suites PASS, `test:new-features` 4/4 PASS, live Browser QA on `http://localhost:3000` (`1440×900`, `1280×800`, `390×844`) PASS (`0` console/React errors, `0px` Demo shift, `0px` horizontal overflow, `6px < 16px` header rhythm, `410px` height parity across Manual/Auto-Miner/Chat, audio toggle verified, Chat auto-close verified).

## V11.1 Full Audit & Optimization (Waves A → B → C, `comprehensive_project_audit_optimization` @ `d3904936b`)

- **Wave A:** Removed `firebase-rules.json`, dead `Firebase ` branch (`app/api/deposits/route.ts`), dead `summarizeLogSource` (`app/api/admin/ops/route.ts`), broken `.ambient-shell`/`.ambient-panel` CSS (`app/globals.css`), and 2 duplicate Hub backdrop `<Image>` layers; compressed 7 PNG assets in `public/` from `16.82 MB` → `1.02 MB` (`-93.9%`). Preserved all `proof:*` launch-gate scripts.
- **Wave B:** Fixed all 6 `viem.getLogs` raw-`topics` bugs via typed `getAbiItem`/`event`/`args` (and raw `eth_getLogs` + `formatLog` in `scripts/indexer.ts`), fixed `/api/activity` claim event ID normalization (`_` → `:`), deferred leaderboard rebuild inside `commitIndexerChunk`, bounded/pruned `scoped_indexer_block_checkpoints`, added `getRecentEpochs(limit)` + `idx_rate_limits_reset_at` + graceful SQLite shutdown hooks for indexer lease release, fixed V11 `1.5%/1.5%` jackpot fallback & `jackpotsService` stale cache, hardened SSE `/api/live-stream` concurrency/cleanup, added `season-xp` route cache & strict `DELETE` parsing, added `DELETE /api/admin/auth` rate limit, hardened `/api/jackpots/og`, added V11.1 revert mappings (`unexpectedepoch`, `revealwindowstillactive`), clamped `deploy-v11-mainnet.ts` priority fee, added second default Linea Mainnet RPC, and documented mainnet env vars in `.env.example`.
- **Wave C:** Set interactive mainnet pending-tx finality default to `2n` (`miningTxPath.ts`), unblocked email-only Privy ETH/LINEA withdrawals with validated custom recipient input (`WalletSettingsTransferPanels.tsx`, `useWalletActions.ts`), added EIP-3085 `wallet_addEthereumChain` fallback on `4902`, removed `eth_sign` fallback (`AdminOpsClient.tsx`), added V11.1 `getClaimableSummary` Near-Miss pass (`useDeepRewardScan.ts`), added receipt status + AFK targetEpoch checks (`useMiningReinvest.ts`, `useLineaOreClientRuntime.ts`), scoped all 6 remaining `localStorage` keys by chain/contract, portaled modals to `document.body`, added mobile `Reinvest & Bet` + `Clear` (`HubSidePanel.tsx`), split `ChatWindow` & `JackpotBanner` via `next/dynamic`, eliminated flat 400ms chart allocations / 1s Hub MiningHour re-renders / SSE cold-boot reconnect / duplicate `pendingResolverRewards` RPC, added clickable Lineascan links in `NoticeStack` & `WhitePaper`, added Near-Miss orthogonal tile highlight in `MiningGrid`, fixed Satori SVG in `opengraph-image.tsx`, and synced `WhitePaper.tsx`, `FAQ.tsx`, `RewardsXpPanel.tsx`, and `public/whitepaper.md` to V11.1.
- **Verification:** `tsc --noEmit` PASS (`0` errors), `eslint` PASS (`652` files, `0` errors), `run-hermetic-build.mjs` PASS (`33/33` routes), `18/18` targeted business-logic suites PASS, `39/41` P1 hardening steps PASS including `test-contract-v11.mjs` (`preview-env-boundary` and `sqlite-scope-backup` blocked only by Windows sandbox parent-`.git` / `fs.linkSync` restrictions), `git diff --check` PASS.
- **Wave D (V11.2 contract hardening — completed & verified):** `contracts/LineaOreV11.sol` upgraded to block-anchored V11.2 (`runtimeBytes 16020`, final gas pass: claim flags packed into the per-user bet slot so claimAll/reinvest never touch fresh storage slots, ABI-compatible `rewardClaimed`/`nearMissClaimed`/`userEpochBets` getters kept; early-exit tile-pool loop in `_applyBitmapBets`): betting closes at fixed `epochEndBlock` (`ceil(epochDuration/2s)` blocks), entropy block is `epochEndBlock + 1`, and the next bet on `epoch + 1` (Auto-Miner/player) or `resolveEpoch` settles the round in 1 tx with the full 0.05% resolver reward; `commitResolve`/`recommitResolve`/`revealResolve` remain only as the >255-block fallback (fixes `T-1.1`, keeper bot is a rare fallback). Plus `MIN_BET_PER_TILE = 1 ether` + `BetBelowMinimum()` and jackpot gate `uniqueBettors >= 2` with active-round pity (`120`/`4320`, fixes `T-1.2`). Regenerated `config/generated/lineaOreV11Abi.ts`, `contracts/LineaOreV11.compilation.json`, and pending `config/lineaV11MainnetDeploymentManifest.json`; `config/lineaV11SepoliaDeploymentManifest.json` intentionally left on live V11.1 Sepolia (`0x04ea2a64...`) until a V11.2 redeploy. Synced `bot.ts`, `bootstrap-resolve/route.ts`, `live-round-canary.ts`, mining/bet-form/epoch-timing hooks, `utils.ts`/`constants.ts`, FAQ/WhitePaper/`public/whitepaper.md`, `test-bootstrap-resolve-lock.mjs`, and rewrote `test-contract-v11.mjs` for block timing with exploit-blocking tests. Verification: `test-contract-v11` PASS (Surge pity at active round 118 <= 120), compilation provenance + mainnet manifest PASS, 14/14 targeted suites PASS, `tsc` 0 errors, `eslint` 0 errors, hermetic build 33/33 routes, `git diff --check` PASS. Not run (no network): solc advisory DB fetch, `npm audit`.
  - **Live Linea Sepolia V11.2 (configurable `epochBlocks = 10`) + Block Countdown UI (2026-11-29):** Upgraded `LineaOreV11.sol` (`runtimeBytes 16564`) with explicit timelocked `epochBlocks` (`MIN_EPOCH_BLOCKS = 5`, `MAX_EPOCH_BLOCKS = 600`, `queueEpochBlocks` / `applyEpochBlocks`, 5th constructor arg `_epochBlocks`), replacing `LINEA_BLOCK_TIME_SECONDS = 2`. Added live block-countdown HUD in `Header.tsx` (`header-blocks-countdown` + segmented progress strip + `+1 BLK` sealing state), `/api/live-state`, `useGameCoreReads`, `useGameGridReads`, `useGameEffectiveState`, `useGameData`, and `roundPresentation.ts`. Redeployed to Linea Sepolia: `0x5447fbc8db5f9a0ad749acb1562b7458769b40c6` (block `33913826`, tx `0x04bbac77748e7f059b4aff42b7d01407f69400e3ad5786938436281aea340d2b`, gas `3,808,526`, `epochBlocks = 10`; previous `0x427a8bf3...` archived in `historicalContractAddresses`). Live E2E + isolated temp-SQLite `indexer.ts` passed (`44.5s` solo 10-block round, `BetBelowMinimum`, AFK wake `170,906` gas, 1-tx next-bet auto-resolve `229,283` gas, 1-tx reinvest `234,566` gas, `claimAll` `57,530` gas, keeper `resolveEpoch` `102,820` gas; `15` logs -> `6` bets, `5` epochs, `2` claims, `0` errors).
  - *Previous 30-block Sepolia deployment (`0x427a8bf3661d9786b16630061675b28f1c454515`, block `33913168`, `16020` B) archived.*

## V11.1 Gas Optimization & 1-Tx Auto-Resolve Milestone

- Upgraded [LineaOreV11.sol](file:///c:/Users/bogda/linea-miner-main/contracts/LineaOreV11.sol) to V11.1 (`runtimeBytes: 15623`, `viaIR: false`):
  - Single-tx `resolveEpoch(epoch)` using `blockhash(lastBetBlock + 1)` + atomic next-bet auto-resolve on `expectedEpoch == currentEpoch + 1` (plus emergency `commitResolve`/`recommitResolve`/`revealResolve` fallback after `>255` blocks dormant).
  - Strictly 1 bitmap bet per wallet per epoch (`AlreadyBetInEpoch`), single-slot `UserEpochBet`, packed `uint128` tile pools (`_tilePoolsPacked`) & packed epoch/pool slots, single `BatchBetPlaced` event, simplified `_pullTokens`, and backward-compatible `userTileBets(epoch, tileId, user)` view.
- Deployed V11.1 to Linea Sepolia (`0x04Ea2A646699Ca02dfc87bF3aEcE1900687B0EE0`, tx `0x1fe77e798112bf348ab0482d453aa89d931668d1f7564b47ad7fcb66aa1cf11e`, block `33890447`) and updated `config/publicConfig.ts`, `config/lineaV11SepoliaDeploymentManifest.json` (`0x9fd7501d426c72fd8eeb6cc4f765547877e05e82` archived in `historicalContractAddresses`), and tests.
- All local verification suites passed (`typecheck`, `eslint`, `run-hermetic-build`, `test-contract-v11`, `business-logic-isolated-runner`, `run-p1-hardening-tests --include-evm`) and multi-wallet Sepolia E2E passed (`AFK` wake, 6-wallet `BatchBetPlaced`, `AlreadyBetInEpoch`, next-bet auto-resolve, `resolveEpoch`, `reinvestBetsBitmapForEpoch`, `claimAll`, `claimResolverRewards`, temp-DB `indexer.ts`, Season XP Merkle publish/claim, and `pruneSeasonData`).
- Closed dependency advisories (`proof:deps` / `proof:deps:all`: `0` high/critical via `js-yaml 4.3.2` and `zod 4.6.7`), formally verified all `7` `solc 0.8.36` compiler advisories non-applicable (`proof:contract-compiler-advisories:v11:summary`: `0` applicable bugs), migrated stale V10 docs/scripts/checklists to V11 + mainnet-first `public/whitepaper.md`, added `scripts/deploy-v11-mainnet.ts` + `config/lineaV11MainnetDeploymentManifest.json` (`pending-deployment`, chain `59144`, LINEA token `0x1789e0043623282D5DCc7F213d703C6D8BAfBB04`) + `scripts/verify-v11-mainnet-deployment-manifest.mjs`, consolidated clean commits with `sourceArtifactGitSha` binding, and sealed provenance via `npm run build:sealed`.
- Remaining external gates: Mainnet deployment/multisig setup, `ERR_CERT_COMMON_NAME_INVALID` hosted TLS fix, 50-epoch Sepolia soak on `0x04Ea2A64...`, and external `G1–G14` production/QA evidence.

Current truth is in [`current_state.md`](current_state.md). The active queue is
[`remaining-worklist.md`](remaining-worklist.md); long-running testnet work is
in [`testnet-hardening-plan.md`](testnet-hardening-plan.md).

## Continuation point

- Branch `codex/repo-cleanup`; current `HEAD` is
  `13522de026b1d73bdd0cb0ded7c1348f2e6ff7a2`. The working tree is dirty and
  the Preview/consent hardening packet is uncommitted. It is local mutable
  evidence, not final immutable-SHA, sealed-provenance, clean-checkout,
  deployment, or hosted proof.
- The historical `318`-path snapshot is not the current commit scope; it grew
  to an already-committed `320`-path candidate. The new HEAD-bound manifest has
  `68` release paths, excludes and preserves `31` generated evidence paths, and
  has `0` staged. Current local commit permission is not granted.
- The current P1.10 audit is `5775/6314` behavioral (`91.46%`) with `539`
  source operands across `113` modules. Direct coordinator fan-out is `74`
  imports, `2` side-effect imports, and `74` calls; the audit self-test passes
  `7/7`.
- The current cleanup dry-run is green: `0` matched and `0` would-delete; all
  `4` configured whole targets were absent/skipped, while protected `.tmp`
  recovery-prefix children were excluded. Exact-path cleanup removed `2092` ignored
  cache/debug files (`286147895` bytes), then removed TypeScript's regenerated
  four `.next` copies (`12` files, `85692` bytes), five old `.serena` cache/log files
  (`73911` bytes), and six unreferenced old summary/console files (`10998`
  bytes); an empty `output/` directory was also removed. Total exact removal is
  `2115` files / `286318496` bytes. The exact runtime/dependencies, current
  test/release evidence, recovery assets, browser state, project data, and
  SQLite files were excluded.
- No commit, push, deploy, hosted change, wallet/RPC, signing, or chain action
  occurred, and no actual Preview was generated. The only external read was
  the guest HTTPS probe already recorded below; it stopped at the TLS error.
- The turn-start protected trio was exact (`258048`-byte base,
  `280192`-byte WAL, `32768`-byte SHM), but a diagnostic common-suite import was
  mistakenly run without an owned temporary `LORE_DB_PATH`. Import-time storage
  initialization opened the configured protected path.
- The current state is stable across two read-only checks but changed: base
  `319488` bytes / SHA-256 `4EA3ECB92D5EFD081030F1C10E84C444E75460E628BB216FD063E72941BF38F7`;
  WAL and SHM absent. This is consistent with a checkpoint, but exact equality
  with the lost turn-start logical state is not claimed.
- `.tmp/protected-db-recovery-exact-20260823/` remains untouched. Its base
  matches the turn-start base, but its older `90672`-byte WAL and SHM do not
  reproduce the turn-start sidecars. Do not restore or mutate protected/recovery
  files without a separately reviewed plan and new exact approval. Run no
  DB-adjacent gate or server against this path; use owned OS-temp SQLite only.
- A forensic comparison used exact-verified disposable OS-temp copies only;
  originals remained byte-identical and the temp directory was removed. Both
  copies passed `quick_check`/`integrity_check`. Current is a logical superset of
  the available older recovery state: its `78` pages / schema `72` / `37` rows
  include all older data plus two `meta` rows and empty schema additions, versus
  recovery's `74` pages / schema `66` / `35` rows. Blind rollback would lose
  newer state and still would not reconstruct the missing turn-start WAL.
- Existing backup tools open their SQLite source; there is no exact lost-WAL or
  safe in-place protected-path recovery tool. The permission-gated first step is
  a raw no-overwrite current-base snapshot outside the repository after proving
  quiescence and pinning pre/post identities. SQLite work must stay on clones;
  any protected-path replacement requires another exact approval.

## Current verified local work

1. Global stats returns a fail-closed `503`/`no-store` response instead of
   fabricated zeros. Cached global values are explicitly stale until a
   successful current-epoch read.
2. Wallet UI now distinguishes unknown balances from real zero: null/malformed
   cache is unavailable, Header renders `Unavailable`, wallet settings uses `Unavailable`,
   transfer RPC errors suppress totals and offer retry, and a literal zero stays
   visible.
3. The Header skeleton is now conditional on a genuinely pending empty read;
   it no longer persists after a completed RPC no-data/error result.
4. Manual bet storage now waits for browser restore before first persistence,
   preserving saved amounts instead of overwriting them with the default.
5. Local campaign child commands disable rebuildable `tsx` cache, restore the
   environment fail-closed, and fail closed on launch anomalies.
6. Direct wallet-model and presentation tests, Header unavailable SSR coverage,
   the focused wallet-funding test, full isolated business runner, TypeScript,
   ESLint, script parse, and diff checks passed at the relevant local commits;
   protected DB snapshots remained exact.
7. An earlier uncommitted P1.10 snapshot reported `5576/6285` behavioral
   assertions (`88.72%`) with `709` source operands across `109` modules;
   coordinator fan-out was `86/2/86` and the self-test passed `7` cases. This
   snapshot is superseded by item 26. Preview
   execution tests run through both standalone P1 and the business-suite export
   without registering tests on inert import; focused release operations pass.
8. Bounded cleanup removed about `1.00 GiB` of old Node/npm caches plus
   `.next`, `tsconfig.tsbuildinfo`, and `4.4 MiB` of eleven aged `.tmp` outputs.
   No project data, campaign record, browser profile, protected SQLite, staged
   recovery set, or active runtime was removed.
9. Hub CTA now separates guest login from authenticated embedded-wallet setup:
   users wait while wallet state syncs, then get `CREATE WALLET` without a
   duplicate login action. Desktop and mobile actions share the existing
   in-flight guard.

10. Deposit and blockchain-round histories now retain a last verified snapshot
    (or remain null) after an API/RPC error and render an explicit unavailable
    or stale state rather than a false empty history.

11. Jackpot-share now requires the canonical finalized event identity
    `event=<txHash>:<logIndex>`: indexer/storage retain the event key,
    block hash, and finalized target; page and OG content derive entirely from
    that stored event. A legacy `tx` link is accepted only when it resolves
    exactly one canonical event, otherwise it fails closed. Generic
    `/jackpot-win` was removed from sitemap/robots because it has no canonical
    event identity.
12. Direct public URLs now pass their server-selected tab into the first app-shell
    render, and FAQ, White Paper, and Leaderboards are statically imported so
    SSR returns their requested content rather than Hub or a loading fallback.
13. The Hub onboarding checklist now exposes only the next safe existing action:
    login or wallet creation, Wallet Settings for backup/funding, or scroll to
    bet preparation. Unknown ETH never counts as gas-ready, and first-bet
    browser markers are scoped to the wallet address.

14. A new `scoped_user_activity` ledger now stores canonical indexed bets and reward/rebate claim events with user/block/event indexes and reorg rollback. Its API and Analytics panel explicitly label coverage `partial`: rows are durable once indexed, but existing raw history is not silently backfilled. The panel preserves loading, unavailable, stale, empty, and Explorer-link states rather than implying an empty complete history.

15. The local V10 Preview/consent packet now uses one exact canonical envelope
    binding target, provenance, roles, wallet set, caps, UUID challenge, matrix
    admission, log, and authorization. For the plan with `rounds=6` it permits
    at most `3` approvals, `12` bets, and `5` resolves (`20` writes),
    `maxAffectedEpochs=11`, `34600000000000000` wei native gas, and
    `maxFailures=1`.
16. Preview publication is atomic and bounded, rereads the canonical log, and
    parses fence-aware exact Markdown. A repository-local one-shot tombstone
    and single-flight lease are created before RPC; provenance and a second
    strict checker run before the first write. A global transactional
    multi-clone/host ledger is still required, and coherent local artifact
    tampering is not cryptographically prevented.
17. Focused verification passed: Preview environment `30/30`, envelope `9/9`,
    analyzer `10/10`, one-shot store `10/10`, enforcement `2/2`, fee policy,
    focused release operations, TypeScript, `19` syntax checks, and diff
    hygiene. The full explicit public environment was not confirmed and the dirty tree
    keeps `authorizationReady=false`; this is not live campaign evidence.
18. Final review now rejects credential-like, multiline, arbitrary, or URL RPC
    labels before JSONL creation, rereads resolver nonce state immediately at
    the write sink, and keeps the V10-only Preview contract from disabling the
    separate managed-soak profile.
19. The Preview child-env inspector now exposes one fixed public-only schema
    with `null` for absent bindings. Local inspection proves the epoch-bound
    flag is exactly `1`, the redacted RPC label is valid, and all execute gates
    are `0`; explicit network/address/token/deploy/indexer bindings remain
    absent, while tracked defaults and the offline manifest remain canonical.
20. Seventeen focused P1.10 seams replaced `66` source-regex assertions with
    executed SSR, timestamp/grace/nonce, canary-profile/integer,
    rebate-normalization/cache, sanitized Preview-child, wallet-cache/address,
    FAQ/White Paper, manual/Auto-Miner form, runtime-health, reward-scanner,
    signoff finality, error-boundary SSR, hermetic-build CLI, wallet retry/config,
    and public read-model route boundaries. The exact audit/self-test, all
    latest focused runners, syntax checks, and TypeScript passed.
21. A cohesive wallet boundary wrapper now owns action/external wallet tests in
    their original order. Direct coordinator fan-out fell from `93/2/93` to
    `92/2/92` without changing the assertion totals or test semantics.
22. A public-experience wrapper now owns metadata, public presentation,
    direct-route SSR, and FAQ/public-copy tests in their exact synchronous order.
    Direct coordinator fan-out fell from `92/2/92` to `89/2/89` without changing
    leaf assertion semantics.
23. A production-runtime wrapper now owns env, config, strict, and network-matrix
    tests in their exact synchronous order. Direct coordinator fan-out fell from
    `89/2/89` to `86/2/86` without changing leaf assertion semantics.
24. The earlier read-only trusted-toolchain search found no exact npm `11.5.1`
    in NVM, `D:\`, workspace-adjacent, resolver fallback, or cache locations.
    A separate existing isolated runtime was later identified under
    `.tmp-npm-runtime-115/` and verified as Node `24.5.0` with npm `11.5.1`.
    Nothing was downloaded or installed in this packet, and the resolver/version
    pin was not weakened.
25. A synchronous release-proof wrapper now owns release documentation, mainnet
    proof policy/output, and chain-proof policy in their exact order. Direct
    coordinator fan-out fell from `86/2/86` to `83/2/83` without changing leaf
    assertions.
26. An earlier P1.10 packet moved the official audit from `5576/6285` with `709`
    source operands to `5638/6303` with `665`: net `-44` source operands and
    `+62` behavioral assertions. Focused hermetic/SSR/runtime tests passed for
    release-artifact boundaries, wallet presentation, rebate freshness, runtime
    recovery, mobile mining actions, public metadata, and Preview child-env.
    The standalone fee-policy test also replaced two source assertions with
    executed hook behavior; it is outside the official coordinator totals.
27. The exact isolated runtime passed the complete Preview environment suite
    `30/30`, `npm 11.5.1` typecheck, and the full release-operations runner with
    an owned OS-temp `LORE_DB_PATH`. The ordinary system Node correctly failed
    the trusted-runtime gate and is not counted as a pass.
28. A launch-proof guard wrapper preserves the exact command-map, readiness,
    redaction, template, and process-model order while reducing coordinator
    fan-out to `79/2/79`. A later exact-order client runtime/content wrapper
    reduced it to `76/2/76`; the operations-health wrapper reduces it to
    `74/2/74`. Chat/client and runtime-health seams now execute
    behavior instead of four structural operands.
29. The full isolated business suite passed on the current dirty worktree after
    correcting the synchronous HTTP negative assertion and making three CLI
    dotenv loads direct-execution-only. A synthetic dotenv regression proves
    ordinary imports do not inject signing variables. This is mutable local
    evidence, not immutable-SHA proof.
30. Bounded cleanup removed `286318496` bytes total across ignored cache/debug
    files, regenerated `.next`, old `.serena` cache/log files, and six
    unreferenced old summaries/logs; recovery assets, current test/release
    evidence, and the exact runtime itself were retained.
31. The protected DB incident described above remains unresolved. The later
    isolated suite protected only the post-incident snapshot and cannot be used
    as evidence that the starting trio remained unchanged.
32. `ErrorCatcher` now exposes pure Privy timeout classification and event
    suppression helpers. Focused executed tests replace four structural
    operands (one duplicated elsewhere) while preserving listener semantics;
    two real dynamic-import wiring contracts remain source-based.
33. Copy-only SQLite forensics established that current is valid and newer than
    the available recovery state, but cannot prove or reconstruct the lost
    turn-start WAL. No original or recovery SQLite file was opened by SQLite.
34. The jackpot Share-on-X URL/text is now built by an exported pure helper;
    four source assertions became exact executable endpoint/query/text tests.
35. P1.17 now uses schema `4`: one raw `setInterval(100)` chain spans 15s
    visible, 90s native-hidden, and 15s visible recovery with trusted transition
    history, a foreground witness, and normalized Chromium switch evidence.
    Collector passes `87/87`; verifier passes `85/85` and rejects broken
    continuity, weak controls, hidden Long Task saturation,
    unthrottled/frozen cadence, truncation, API request-count mismatches, and
    summary tampering. Zero requests remain a truthful count rather than an
    observed-polling claim. These are mechanism self-tests, not browser evidence.
36. Privy `3.27.2`'s `Submit` and 24x24 controls are already formally accepted
    as an upstream-only exception. The focused app-owned accessibility boundary
    passes `17` cases; public-HTTPS embedded-modal QA remains open.
37. The latest P1.10 packet moved the audit from `5638/6303` behavioral with
    `665` source operands to `5668/6314` with `646`: net `-19` source operands
    and `+30` behavioral assertions. Exact runtime calls or SSR now cover
    Auto-Miner storage failure/cleanup, manual-bet signing/pending/confirmed
    notices, runtime-health route/auth wiring, BackupGate recovery copy, funding
    addresses/copy states, manual/Auto-Miner presentation, and truthful
    AdminOps read-only `on`/`off`/`unknown` state. Health-probe identity failures
    now compare only a boolean and cannot dump `process.env`. Focused runners,
    audit self-test `7/7`, exact Node `24.5.0` / npm `11.5.1` TypeScript, and
    diff hygiene pass; no browser, network, wallet, or DB gate is represented.
38. A follow-up Wallet Settings packet replaced seven component-source operands
    with seven assertions over the existing modal's server-rendered output. The
    audit moved from `5668/6314` behavioral with `646` source operands to
    `5675/6314` with `639` (`89.88%`). The executed checks cover complete dialog
    semantics, dynamic-viewport and scroll containment, the support-log action,
    all five mobile section tabs with one selected and 44px/focus treatment, and
    normalized-address resolver-row deduplication. Production code and the
    66-path manifest set were unchanged; four focused wallet runners and the
    audit self-test `7/7` pass without browser, network, wallet, or DB use.
39. The V10 Preview environment test retained its two intentional startup-order
    source assertions while removing `24` classifier false positives. A fixture
    module variable now has a non-colliding name, and two inline Preview artifact
    mutation callbacks were extracted without changing their reads, writes, or
    failure expectations. The audit moved from `5675/6314` behavioral with `639`
    source operands to `5699/6314` with `615` (`90.26%`). The complete hermetic
    Preview environment runner passed `30/30` on exact Node `24.5.0`; it used
    temporary fixture clones and no repository DB, network, wallet, or signing.
40. A test-only metadata/cache packet replaced ten remaining source operands
    one-for-one with executable behavior. Root layout metadata now runs in
    isolated admission environments; canonical jackpot selection uses the real
    exported verifier; the public CTA is checked through SSR. Deposit,
    achievements, and chat-session caches now prove canonical uppercase-address
    handling, while rebate, claim-plan, deposit, and achievements paths also
    reject malformed addresses before accepting or reading scoped state. The
    audit moved from `5699/6314` behavioral with `615` source operands to
    `5709/6314` with `605` (`90.42%`). Focused metadata and chat/cache runners,
    audit self-test `7/7`, and independent reviews pass without production-code,
    network, DB, wallet, or signing changes.
41. A test-only wallet-model packet replaced four source operands with direct
    behavior checks for unsafe hashless nonce/time evidence, canonical pending
    storage keys across write/read/clear, malformed scoped cleanup, and required
    transfer-cache provenance. The malformed-scope case uses a sentinel latch to
    prove both false returns preserve the same actor's in-memory latch and exact
    storage/readback, then clears the sentinel through its valid key. The audit
    is now `5713/6314` behavioral
    with `601` source operands (`90.48%`); the focused wallet-model runner and
    audit self-test `7/7` pass without production-code, network, DB, wallet, or
    signing changes.
42. A test-only direct-route/chat-auth packet replaced four source operands
    one-for-one. The `/faq`, `/whitepaper`, and `/leaderboards` entrypoints now
    execute in an isolated SSR child with a mocked shared page and a hard network
    ban; `useAppShellState` proves the server-selected first tab directly. Chat
    auth now executes strict timestamp and exact `/chat` URI rejection matrices
    while retaining the route-to-helper wiring assertions. The audit is now
    `5717/6314` behavioral with `597` source operands (`90.54%`); both focused
    runners and the audit self-test `7/7` pass without production-code, network,
    DB, browser, wallet, or signing changes. Because the direct-route test was
    previously clean, the exact manifest expands from `66` to `67` paths with
    `0` staged; its generated-evidence exclusion remains unchanged.
43. After rebuilding the exact `113`-module audit graph, a wallet-model packet
    replaced two more source operands one-for-one. The real mining execution
    hook now proves an ambiguous silent-send error is rethrown before a duplicate
    wallet fallback; the real achievements hook removes corrupt and structurally
    invalid scoped cache entries during synchronous initialization and restores
    the prior global storage descriptor. The audit is now `5719/6314` behavioral
    with `595` source operands (`90.58%`); the focused wallet-model runner and
    audit self-test `7/7` pass without production-code, network, DB, browser,
    wallet, or signing changes.
44. A test-only JackpotBanner packet replaced its five remaining source
    operands one-for-one with an isolated child probe of the real component.
    It proves the on-chain fallback passes the canonical generated daily,
    weekly, and resolved event objects and formats the resolved amount exactly;
    two open-state renders make zero `Math.random` calls and match exactly; the
    rendered close control keeps `h-12`/`w-12`, and the dialog description is
    linked to the exact won amount, epoch, and tile text. The audit is now
    `5724/6314` behavioral with `590` source operands (`90.66%`); the focused
    runner and audit self-test `7/7` pass without production-code, network, DB,
    browser, wallet, or signing changes.
45. A two-file test-only packet moved the audit from `5724/6314` behavioral
    with `590` source operands to `5733/6314` with `581` (`90.80%`). The
    wallet-shell runner now executes lazy tab fallback semantics in a fresh
    child process, proves legacy public auto-resolve environment flags stay
    inert, and rejects coercible or unbounded retry values. The isolated panel
    probe avoids resolved-dynamic-import state leaking between runner calls;
    two calls separated by `100ms` pass in one process. Six release-operations
    restoration/marker comparisons now read through a byte-identical helper so
    the audit no longer mistakes fixture behavior for source inspection. Syntax,
    diff hygiene, the audit, and audit self-test `7/7` pass; no production code,
    DB, network, browser, wallet, signing, or chain action was used. The full
    release-operations runner was not repeated for the classification-only
    helper substitution.
46. A test-only error-boundary packet replaced six more source operands
    one-for-one with executable isolated probes. The real sound hook removes
    corrupt settings and invalid muted state; the real ErrorCatcher forwards
    normalized, bounded, redacted arguments; and the real global error effect
    emits only sanitized name, message, and digest. Five architectural source
    guards remain. The audit is now `5739/6314` behavioral with `575` source
    operands (`90.89%`). The focused runner passes twice consecutively, syntax
    and diff hygiene pass, and the audit self-test remains `7/7`; no product,
    DB, network, browser, wallet, signing, or chain path was used.
47. A test-only jackpot/rebate packet replaced four source operands one-for-one
    with executable behavior. The real disabled `useRebate` hook SSR exposes
    `fresh` while an instrumented transport records zero network access; real
    deposits, rebates, and jackpots GET failure paths return exact sanitized
    `500`/`no-store` payloads and call their limiter/logger boundaries. The
    route child mocks storage and dataBridge, poisons the public client, and
    binds `LORE_DB_PATH` to a unique absent temp parent so a mock regression
    cannot open the protected DB. The audit is now `5743/6314` behavioral with
    `571` source operands (`90.96%`). The focused runner passes twice, syntax,
    diff hygiene, audit self-test `7/7`, protected DB, and temp-path absence
    checks pass; no production, network, browser, wallet, signing, or chain
    action occurred.
48. A test-only runtime-health/AdminOps packet replaced two source operands
    one-for-one with executable behavior. An isolated child invokes all nine
    current AdminOps callbacks, proves the six JSON-reading method/route seams
    use the bounded response helper, and records zero direct `.json()` or
    global-network calls. Its fake provider makes `personal_sign` fail and
    `eth_sign` succeed, proving the warning receives only the mocked sanitizer
    result; no real wallet or signature is used. The broad architectural
    `.json()` source guard remains. The audit is now `5745/6314` behavioral
    with `569` source operands (`90.99%`). The focused runner passes twice,
    syntax, diff hygiene, audit self-test `7/7`, independent P0/P1/P2 review,
    and protected DB checks pass; no production code, DB, network, browser,
    wallet, signing, or chain action occurred.
49. A one-file direct-route SSR packet replaced the remaining three source
    operands in that module one-for-one with executable behavior. A fresh child
    imports real LorePage and LineaOreClient while mocking only server data,
    presentation children, and the runtime hook. It proves the real `hub`
    defaults, explicit `faq`/`whitepaper` propagation, exact runtime inputs, and
    rendering from a distinct `analytics` runtime sentinel rather than directly
    from the input prop. The module is now `8/8` behavioral with zero source
    operands; the global audit is `5748/6314` behavioral with `566` source
    operands (`91.04%`). Focused x2, syntax, diff hygiene, audit self-test
    `7/7`, and independent P0/P1/P2 review pass with zero child network calls;
    production code, DB, browser, wallet, signing, and chain state were not used.
50. The existing isolated jackpot/rebate route harness replaced three more
    source operands one-for-one with executable behavior. Real route handlers
    now prove the normal `api-rebates` `20/60s` limiter, the additional exact
    `api-rebates-exact` `6/60s` limiter, and no-store `429` responses on both
    branches. Rebate history rejects `limit=65`, passes exact
    `{ beforeEpoch: null, limit: 64 }` page options, and performs one mocked
    `multicall` with `allowFailure:false`; its private failure becomes the
    generic no-store `503`. The audit is now `5751/6314` behavioral with `563`
    source operands (`91.08%`). Focused x2, syntax, diff hygiene, audit
    self-test `7/7`, protected DB/poison-path checks, and independent P0/P1/P2
    review pass. Production code, real DB/RPC/network, browser, wallet, signing,
    and chain state were not used.
51. The existing chat/client runner replaced two rewards address-normalization
    source operands one-for-one with executable behavior. A fresh child imports
    the real reward summary before substituting the route loader, so the summary
    proves checksum-to-lowercase normalization before one mocked storage read
    and two mocked multicalls, while the real rewards route passes lowercase to
    its mocked loader exactly once. Malformed users are rejected before further
    reads; recovery and fetch calls remain zero. A unique missing-parent
    `LORE_DB_PATH` plus `TSX_DISABLE_CACHE=1` fails closed against storage-import
    drift and remains absent before/after every child. The audit is now
    `5753/6314` behavioral with `561` source operands (`91.11%`). Focused x2,
    syntax, diff hygiene, audit self-test `7/7`, protected DB/poison-path checks,
    and independent P0/P1/P2 review pass without production, real DB/provider,
    browser, wallet, signing, or chain activity.
52. The existing API recovery/storage runner replaced six deposits source
    operands one-for-one with a fresh executable child over the real route. It
    proves exact `GET`/`api-deposits`/`20`/`60000` limiter inputs, no-store
    short-circuiting before downstream effects, checksum-to-lowercase bounded
    storage access, safe reward-epoch narrowing, and corrupt block-number
    tolerance without recovery, RPC, fetch, or protected-DB access. The module
    is `32/6/26`; the global audit moved to `5759/6314` behavioral with `555`
    source operands (`91.21%`). Focused x2, persistence x2, syntax, diff hygiene,
    audit self-test `7/7`, poison-path checks, and independent review pass.
53. The wallet-shell-actions runner replaced five source operands with real
    Wallet Settings SSR/focus-trap wiring and an isolated `useAutoResolve`
    execution. A zero pool stops before fetch; a funded pool performs the exact
    precheck, guard, no-store POST, bounded `readJsonResponse`, pending log,
    guard refresh, and `90000ms` backoff sequence without direct
    `response.json()` or wallet writes. The module is `103/4/99`; the global
    audit moved to `5764/6314` behavioral with `550` source operands (`91.29%`).
    Focused x2 and the standard safety gates pass with no real network, DB,
    browser, wallet, signing, or chain activity.
54. The wallet-model runner replaced six transfer source operands with a fresh
    child executing the real `useWalletTransfers.fetch` hook. One self-transfer
    event is duplicated across outgoing/incoming scans while a second event
    sharing its transaction hash appears only in the incoming scan; both remain
    exactly two event-keyed rows. Real viem
    topics bind the checksum address, malformed addresses perform no
    RPC/storage work, and a
    value above the safe-integer boundary preserves exact display text while
    clamping compatibility numbers. A test-only finally cleanup now releases
    both pending-actor latches created by the pre-existing mining-path fixture,
    so the complete runner is reentrant without adding a production reset. The
    module is `185/14/171`; the global audit moved to `5770/6314` behavioral
    with `544` source operands (`91.38%`). Focused same-parent x2, syntax, diff
    hygiene, audit self-test, globals/env, protected DB, and poison checks pass.
    Separate fulfilled-query malformed outgoing/incoming scenarios now prove
    both decode skips persist partial zero-row coverage. This removes a
    transitive source-derived matcher the shallow classifier previously missed,
    so semantic coverage improves while the official count remains unchanged.
55. The public-api-read-model runner replaced its final five source operands.
    The isolated SQLite child proves persisted meta/getter revision `9`; the
    real leaderboard route and forwarding policy spy prove revision reads and
    cache-key inputs for `300`, `400`, `401`, and `402`. The module is now
    `121/121` behavioral with zero source operands; the global audit is
    `5775/6314` behavioral with `539` source operands (`91.46%`). Focused x2,
    syntax, diff hygiene, audit self-test, protected DB/temp/poison checks, and
    zero-network assertions pass; no production or live path was changed.
56. The error-boundary runner replaced four `app/error.tsx` source assertions
    with a fresh child that invokes the real `ErrorPage` effect for ordinary and
    chunk-load failures. It proves exact Sentry/logger calls, bounded/redacted
    payloads, one guarded reload, and zero network calls. The module is
    `89/1/88`; focused same-parent x2, syntax, isolation, DB, and independent
    P0/P1/P2 review pass.
57. The wallet-model runner replaced eight source assertions with real
    `useWalletTransfers`, `usePageWalletOverview`, and `useGameDerivedState`
    outputs. Outgoing failure, shortened fallback range, and failed fallback
    chunk all publish `partial/partial`, while the full scan publishes
    `live/full`; raw bigint values above the safe-integer boundary retain exact
    token, ETH, header, and game display strings. Under schema v1 the exact
    module delta was `185/14/171 -> 185/6/179`; schema v2 counts one additional
    behavioral assert and reports `186/6/180`. Focused fresh-process and
    same-parent x2 plus two independent reviews pass without network, wallet,
    browser, RPC, or protected-DB access.
58. The release-operations runner replaced four live-canary source guards with
    inspection-mode executions of the real `live-round-canary.ts`. Separate
    children accept `MANUAL`, `AUTOMINER_A`, `AUTOMINER_B`, and `AUTOMINER_C`,
    reject an unknown/empty/duplicate role set, enforce inclusive integer
    bounds, and reject non-canonical or unsafe integers before any operational
    effect. Independent review found and the corrective packet closed an
    initial A/B coverage gap. The schema-v1 exact delta was
    `794/296/498 -> 794/292/502`; schema v2 reports `794/310/484` because it now
    identifies `18` pre-existing transitive source-derived assertions. Focused
    x2, the all-role corrective probe, syntax, isolation, and review pass with
    exact zero/false wallet/network/write receipts.
59. The existing wallet-boundary wrapper now owns the error-shell, dialog, and
    wallet-funding runners after action/external in their original order. The
    main coordinator removes exactly the matching three imports and calls, so
    fan-out falls from `74/2/74` to `71/2/71` without changing leaf assertions
    or execution order. Focused x2 passed with fetch poison, and the isolated
    business summary completed with `childExitCode=0` and zero assertion
    failures.
60. `audit-p1-behavior.mjs` now emits schema v2. It covers the full Node 24
    assert surface, direct/named/aliased APIs, and fails closed on unknown
    dot/computed/named forms. Scope-aware taint preserves all `522` valid v1
    direct-source cases, removes one property-key false positive, adds `31`
    confirmed transparent transitive cases, and does not cross imported,
    Preview, campaign, spawn, CLI, or other effectful return boundaries. The
    exact current audit is `5808/6344` behavioral, `536` source (`91.55%`),
    `113` modules, coordinator `71/2/71`; audit x2 and self-test x2 (`17/17`)
    pass. Independent corrective review found no remaining P0/P1/P2.
61. The frozen jackpot/rebate exact5 packet (`9CA4F5...`) exercises the real
    rebates route in fresh children: safe cache-key/watermark handling,
    bigint-safe claimable/recent filtering, exact-multicall fallback, and no
    parent DB/fetch leakage. Schema v2 reports `102/15/87`; independent review
    found no P0/P1/P2 issue.
62. The frozen release CLI configuration exact4 packet (`DA09766...`) executes
    real inspection-only CLI children for Sepolia-only canary admission plus
    bounded canonical diagnostics values. Schema v2 reports `794/306/488`;
    focused x2 passed with no wallet, RPC, network, or write effect. Independent
    review found no P0/P1/P2 issue.
63. A bounded cleanup apply removed `0 B`: `.tmp-npm-runtime-115` was active
    and retained, protected `.tmp` recovery children and historical artifacts
    stayed retained, and the protected SQLite base was unchanged.
64. The reward-scanner exact8 packet (`C45433A8...`) replaces eight source
    checks with fresh-child execution of the real `useRewardScanner` hook. It
    proves explorer-linked confirmation, exact receipt intent/timeout, short
    preparation copy, the latest hash after two batch transactions, synchronous
    claim locking, wallet-switch cancellation, and invalidated cache state both
    before and after receipt certainty. Module `118/17/101`, focused x2, audit
    `5808/6344` with `536` source operands (`91.55%`), self-test `17/17`, syntax,
    diff hygiene, isolation, protected DB, and independent P0/P1 review pass.
    The synthetic synchronous React primitive runtime is not browser scheduler
    or lifecycle evidence.

## Pre-document verification snapshot

- The isolated business suite passed at `786b8692b` after stale-fixture fixes.
  `7905dc764` adds a later recovery-identity assertion only; it does not turn
  the earlier business-suite result into final current-SHA evidence.
- At pre-document source `7905dc764`, P1 hardening passed `42/42` in
  `139491ms`; `typegen` plus `tsc`, standalone V10 and V9 local invariants,
  global-stats `10000+`, leaderboard `110003`, and the hermetic wrapper passed.
  These are local mutable-lineage results only.
- Local read-only Playwright smoke passed with screenshot
  `artifacts/smoke-browser/sha7905-current-readonly.png`; it did not create a
  wallet, sign, approve, bet, claim, or send a transaction. It is not launch,
  hosted, or live-wallet proof.
- P1.17 self-tests passed again on the current working tree: collector `87/87`
  (schema `4`, maximum duration `7200000`) and verifier `85/85` (schema `4`).
  They do not replace the final immutable clean-SHA seal pair, headed
  native-hidden two-hour run, browser evidence, or strict verification.

## Latest local corrective work

- Reward scanning now fails closed on incomplete or untrusted data: the P0 path
  records strict/full verification and cache provenance rather than presenting a
  partial cache as a complete reward result. Desktop and mobile status UI expose
  the resulting loading/stale/error/partial state, and the mobile P1 review
  received its corrective follow-up.
- Deposit history now preserves canonical indexed-block provenance end-to-end: successful reads are explicitly `partial`, the v3 cache validates it, and Analytics distinguishes loading, partial, stale, and unavailable snapshots. A partial empty index is not presented as a complete empty history; focused route, read-model, and presentation checks cover the contract.
- The local accessibility pass includes the `d042` corrective work. A local,
  read-only Playwright activity check also passed for the available flow; its
  external bootstrap stayed intentionally read-only and limited by the absence
  of an external authenticated/runtime fixture. It is neither production nor
  browser-launch proof.
- Dependencies were restored with `npm ci` for the local verification path. No
  wallet, signing, approval, bet, claim, deployment, or other chain write
  occurred. The protected SQLite base, WAL, and SHM remained unchanged.
- This is local mutable-worktree evidence only. It does not establish a full
  campaign pass, immutable-SHA seal, hosted readiness, or real wallet flow.
- Transfer history now records explicit full/partial scan coverage and saved-list
  truncation in a v2 cache; v1 is ignored rather than upgraded. A fallback window
  gap, failed log chunk, or decode skip yields observed lower-bound totals, while a
  real zero over the full range remains full. Cached capped lists disclose that
  totals came from the full last check and the UI says `Last checked` rather than
  implying current or complete rows. Focused model/SSR checks are local only; no
  network, wallet, or database action occurred.

- Wallet setup is runtime-owned across Hub, Sidebar, and Wallet Settings: one safe shared attempt lock exposes creating/error state, prevents duplicate creation requests across surfaces, retains retry after a rejected attempt, and releases only after wallet sync/connection. A generation token invalidates stale Promise settlement after reset, so it cannot overwrite a newer attempt. Local presentation and TypeScript checks passed; no wallet or chain action was performed.
- Current local canary-proof P1 hardening passed the focused release-operations
  suite (with an isolated temporary `LORE_DB_PATH`) and `npm.cmd run typecheck`:
  `live-round-canary.ts` now records the
  approval receipt `txStatus`; strict V10 proof accepts an approval only with
  `txStatus: "success"`, a real hash, and `round: -1`. Bound JSONL evidence
  also requires admission-first ordering, the exact role/mode control plane,
  phase-ordered runtime/wallet-preflight/approval/bet records, a single terminal
  SYSTEM summary reconciled to observed bets, and one exact primary/repeat
  receipt pair per V10 round. This is local source/test work only: it neither
  proves on-chain resolve calldata/from/receipt provenance nor invents a
  resolver-state-change budget outside the admitted ERC20 role caps.

## Campaign status

- `local-20260821-final-r3` iterations 1–3 completed all seven isolated gates.
- Iteration 4 stopped on the stale test expectation in
  `test-business-wallet-models.mjs`: old expected fake zero strings, actual
  correct unavailable `null` values. This was repaired in `ef0359c95`; a direct
  isolated business rerun passed afterwards.
- The campaign process has exited. Its first three iterations are historical
  regression evidence for mutable earlier code, not current/final-SHA proof.
- Before a new campaign, capture its exact starting SHA, preserve the DB
  snapshot, and ensure disk headroom; do not start it merely to replace a failed
  log. The runner now disables `tsx` cache per child command and fail-closes
  launch anomalies/environment-restore failures, but the stopped campaign is still not final evidence.

## Open local work

- P1.10 behavior extraction remains partial.
- The current Preview/consent implementation packet is locally complete; only
  its live campaign, external topology, and authorization evidence remain open.
- Real Redis/Valkey execution remains open for `RATE_LIMIT_SCRIPT`,
  `KEEPER_DAILY_BUDGET_SCRIPT`, and `ROTATE_SESSION_SCRIPT`. The production
  engine/version/immutable image digest and Upstash-compatible REST parity are
  unspecified. No Redis/Valkey binary, process, or service was found; Docker
  client `29.5.2` exists but its service/engine is stopped. Local JavaScript
  models and a raw container alone do not satisfy this gate.
- Header balance provenance now carries wagmi fetching/error/stale/updated-at metadata:
  a known balance remains visible on refresh, stale data, or RPC error, and the card
  exposes an explicit state plus any trusted last-updated timestamp. It does not infer
  offline status from an arbitrary RPC error.
- Final immutable-SHA detached `npm ci`, build/prelaunch, supported security
  scan, and hosted CI cycle is open; the dirty working tree invalidates older
  final-SHA/sealed claims.
- Explicit permission for the current `69`-path local commit manifest remains
  required. The historical 318/320 scope cannot authorize it.
- P1.17 needs a final canonical/profile sealed pair and a real physical
  native-hidden two-hour loopback run.
- A new local campaign and supported security scan are blocked by disk and/or
  entitlement, not by a false green claim.

## External boundary

- V9 remains a compatibility baseline until independently evidenced V10
  cutover. Randomness redesign remains deliberately deferred.
- The current Sepolia V10 target is
  `0x985c71613bb73fac5653c253a8ba37cd0ec8ab9a` at block `31678224`.
  Runtime/canary use requires `NEXT_PUBLIC_CONTRACT_REQUIRES_EPOCH_BOUND_BETS=1`
  and the epoch-bound selector. The offline manifest/provenance verifier passed
  at local `HEAD` `13522de026b1d73bdd0cb0ded7c1348f2e6ff7a2`; this used no
  network or wallet and remains local evidence only.
- G1–G14 remain `0/14`; `25` external/status blockers and `41` recorded
  mainnet-environment failures remain open.
- Hosted TLS/HTTPS, Privy origins, real replicas/Redis/DB restore, a shared
  transactional cross-host consent ledger, monitoring, physical mobile
  wallets, signed canary, recovery/soak campaigns, and final sign-off require
  external evidence.
- A fresh guest browser probe on 2026-08-23 still failed at
  `ERR_CERT_COMMON_NAME_INVALID`; no safety interstitial was bypassed, so this
  does not provide production or Privy QA evidence.
- No actual Preview or `authorizationReady` result exists. A clean immutable
  SHA, exact public configuration, fresh exact Preview, and separately bound
  consent are mandatory before any future chain write.


### Session Update (2026-11-28)
- **Completed (V11 Items 1–5)**:
  - **Item 1 (P1 Hardening & Business Logic)**: Fixed `scripts/test-admin-session-security.mjs`, `scripts/test-auto-miner-persistence-security.mjs`, `scripts/check-v10-dry-run-preview.mjs`, `scripts/create-v10-canary-dry-run-preview.mjs`, `scripts/test-v10-preview-env-boundary.mjs`, `scripts/test-business-wallet-models.mjs`, `scripts/test-business-release-operations.mjs`, and `scripts/test-business-prelaunch-status.mjs`.
  - **Item 2 (Season XP & Post-Season Prune)**: Refactored `app/lib/seasonXp.ts` (1x recalculation per `(user, epoch)`, clean `rareHits >= 5x` handling decimal LINEA and wei fixtures, `allMiners` un-capped Merkle tree, 30-day `SEASON_MERKLE_HISTORY_META_KEY`), updated `app/lib/miningHour.ts`, `app/api/mining-hour/route.ts`, `app/api/season-xp/route.ts` (removed `.slice(-500)`, wired `miningHourEpochSet`, added `prune-season`/`DELETE`), added SSR-safe `claimSeasonReward` claim UI in `app/components/RewardsXpPanel.tsx` (+ PageTab/Runtime prop wiring), and added `pruneSeasonData` + `GLOBAL_STATS_ARCHIVE_BASELINE_META_KEY` + chunked SQL queries in `server/storage.ts` + isolated temp-DB unit test `scripts/test-season-xp-prune.ts`.
  - **Item 3 (V11 UI / API / Indexer / Storage / Docs)**: Integrated `reinvestBetsBitmapForEpoch` via `app/hooks/useMiningReinvest.ts` + `BetPanel.tsx`; renamed `Daily`/`Weekly`/`D+W` to `Surge (2h)`/`Grand (72h)`/`S+G` across UI/API/tests while keeping `public/*.png` and keeper budget identifiers intact; fixed `BetPlaced` topic filters + dRPC chunk splitting in `app/api/deposits/route.ts` and `app/api/live-state/shared.ts`; fixed `users >= 1` for micro-bets in `useGameData.helpers.ts` & `MiningGrid.tsx`; fixed `HeaderJackpots.tsx` V11 Unix-timestamp windows; fixed `Sidebar.tsx` Rewards contrast (`text-amber-200`); added `nearMissClaimed` checks in `useRewardScanner.ts` & `useDeepRewardScan.ts`; separated `winAmount`/`nearMissAmount` in `scripts/indexer.ts`, `scripts/indexerRewardClaimAdapter.ts`, `server/db.ts`, and `server/storage.ts`; fixed `scripts/indexer.ts` `parseResolvedEpochWinningTile` to index V11 empty/AFK epochs (`winningTile = 0`, `totalPool == 0`, `rewardPool == 0`) without infinite `reconcile` scans; rewrote `public/whitepaper.md` for V11; updated `WhitePaper.tsx`, `FirstVisitTutorial.tsx`, and `app/terms/page.tsx`.
  - **Item 5 (Live Multi-Wallet Sepolia E2E on `0x9fd7501d426c72fd8eeb6cc4f765547877e05e82`)**: Executed ERC-20 approvals, AFK wakeup (`Epoch 1 -> 2`), simultaneous bets + micro-bet across all 6 wallets (`.env.live-test-wallets` + `TEST_WALLET_PRIVATE_KEY`), `commitResolve` (`0xb7e3...f94a`) + `revealResolve` (`0x31c0...217b`) on `Epoch 2` (winning tile 25, `totalPool: 4.812`), `reinvestBetsBitmapForEpoch` (`Epoch 2 -> 3`), `claimAll([2])`, `Epoch 3` settlement (winning tile 8), isolated temp-DB indexing via `scripts/indexer.ts` (3 epochs, 28 bets, 3 claims with separated `winAmount`/`nearMissAmount`), `publishSeasonMerkleRoot` (`0xf80e...021d`) + `claimSeasonReward` across all 6 wallets (total `0.05007` LINEA), and post-season `pruneSeasonData` preserving global aggregates, chat, Mining Hour, and `<30d` Merkle snapshot. Mainnet TLS (`ERR_CERT_COMMON_NAME_INVALID`) left untouched as instructed.

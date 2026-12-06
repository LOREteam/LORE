---
name: "LORE — Linea Mining Game"
version: "1.0"
theme: "dark"
materialLanguage: "raster-first dark indie tabletop"
stack:
  framework: "Next.js 16 (App Router)"
  ui: "React 19"
  styling: "Tailwind CSS v4"
  motion: "motion v14 + CSS keyframes"
  fonts: "Local WOFF2 (CSP font-src 'self' data:)"
tokens:
  colors:
    background:
      base: "#0d0c10"
      surface: "rgba(20, 18, 24, 0.86)"
      surfaceSolid: "#141218"
      elevated: "rgba(28, 25, 33, 0.9)"
      elevatedSolid: "#1c1921"
      overlay: "rgba(34, 30, 40, 0.94)"
      overlaySolid: "#221e28"
      stoneFallback: "rgba(31, 34, 39, 0.92)"
      hudDock: "rgba(22, 24, 28, 0.88)"
      consoleInput: "#16181c"
      consoleReadout: "rgba(22, 24, 28, 0.94)"
    foreground:
      primary: "#f3ece1"
      secondary: "#cbbda9"
      muted: "#938677"
      uiMuted: "#cbbca8"
      uiHelper: "#b4a390"
      uiDim: "#a49380"
    parchment:
      fallback: "#c8ab7c"
      surface: "#e6d5b8"
      tabActive: "#dfcaa2"
      ink: "#1e1610"
      inkMuted: "#4b392a"
    borders:
      subtle: "rgba(243, 236, 225, 0.12)"
      strong: "rgba(243, 236, 225, 0.24)"
      accent: "rgba(192, 132, 252, 0.42)"
      bronze: "#8c6b4d"
      modalBronze: "rgba(155, 116, 79, 0.55)"
      stoneFrame: "rgba(69, 74, 84, 0.45)"
    accents:
      violet: "#a855f7"
      gold: "#eab308"
      cyan: "#22d3ee"
      emerald: "#10b981"
      amber: "#f59e0b"
      focusRing: "rgba(252, 211, 77, 0.85)"
    semantic:
      primaryFill: "#1b3a2e"
      secondaryFill: "#201a24"
      ghostFill: "#17141d"
      successFill: "#143026"
      dangerFill: "#461b1f"
      warningFill: "#3a2a14"
      skyFill: "#152d38"
      lockedFill: "#221f27"
      pendingFill: "#332615"
  typography:
    display: "Cinzel (--font-lore-title), Georgia, 'Times New Roman', serif"
    body: "Spectral (--font-lore-digits), Georgia, 'Times New Roman', serif"
    numeric: "Spectral (--font-lore-digits) with tabular-nums lining-nums"
  radii:
    sm: "8px (rounded-lg)"
    md: "12px (rounded-xl)"
    lg: "16px (rounded-2xl)"
    pill: "9999px (rounded-full)"
  motion:
    easeOut: "cubic-bezier(0.23, 1, 0.32, 1)"
    easeInOut: "cubic-bezier(0.77, 0, 0.175, 1)"
    easeDrawer: "cubic-bezier(0.32, 0.72, 0, 1)"
  zIndex:
    crystalParticles: 0
    gameplayStage: 1
    stickyTableHead: 10
    headerOverlays: "10-30"
    desktopSidebar: 30
    cornerCrystals: 45
    confettiAndTooltips: 50
    mobileHudNav: 180
    mobileMineAction: 190
    mobileHudChat: 200
    offlineBanner: 210
    chatAndTutorial: 260
    mobileSidebarBackdrop: 270
    mobileSidebarDrawer: 280
    chatProfileModal: 310
    walletSettingsModal: 320
    backupGate: 360
    noticeStack: 400
---

# DESIGN.md — LORE (`linea-miner`)

## Overview

**LORE (Linea + ORE)** is an on-chain 5×5 mining game, jackpot vault, and rewards workspace on Linea.

- **Material Language:** Raster-first dark indie tabletop. Obsidian and chiseled slate-stone surfaces are paired with warm parchment control panels and luminous mineral accents (amethyst violet, Surge gold, crystal cyan, emerald). Real raster WebP artwork from `/public/assets/ui/` provides primary textures; CSS fallbacks remain clean, flat, or subtly elevated without faking stone or parchment gradients.
- **Product Intent & Opening Format:** Workspace-first interactive game. The application opens directly into the live 5×5 mining board (`HubGameBoard`), jackpot/epoch header (`Header`), and bet console (`HubSidePanel` / `BetPanel`) rather than a marketing hero.
- **Color Scheme:** Forced dark (`color-scheme: dark` on `html`).

## Colors

All normative color tokens are defined in `app/globals.css` (`:root` and `@theme inline`) and `app/components/ui/tokens.ts`.

### Base & Surface Tokens

| Token / Source | Value | Usage |
| --- | --- | --- |
| `--bg-base` / `--color-background` | `#0d0c10` | Root document and lattice backdrop base |
| `--color-surface` | `#141218` | Solid base card / tab bar surface |
| `--bg-surface` | `rgba(20, 18, 24, 0.86)` | Translucent base surface over backdrop |
| `--color-surface-raised` | `#1c1921` | Raised solid container |
| `--bg-elevated` | `rgba(28, 25, 33, 0.9)` | Elevated translucent panel |
| `--color-surface-overlay` | `#221e28` | Solid overlay surface |
| `--bg-overlay` | `rgba(34, 30, 40, 0.94)` | Translucent overlay / popover surface |
| `.ui-stone-surface` | `rgba(31, 34, 39, 0.92)` | Clean stone structural fallback (`chain-feed-chip`) |
| `.hud-dock` | `rgba(22, 24, 28, 0.88)` | HUD dock container |
| `.console-input` | `#16181c` | Console input background |
| `.console-readout` | `rgba(22, 24, 28, 0.94)` | Console readout / status strip |
| `uiTokens.inputBase` | `#191418` | Standard `UiInput` background |
| `uiTokens.modalSurface` | `#231b1f` → `#171217` (`bg-linear-to-b`) | Modal dialog surface gradient |

### Foreground & Ink Tokens

| Token / Source | Value | Usage |
| --- | --- | --- |
| `--fg-primary` / `--color-foreground` | `#f3ece1` | Primary warm ivory text on dark/stone surfaces |
| `--fg-secondary` | `#cbbda9` | Secondary body text, subtitles, inactive ghost labels |
| `--fg-muted` | `#938677` | Muted metadata |
| `uiTokens.mutedText` / `sectionLabel` | `#cbbca8` | Section labels and muted UI text |
| `uiTokens.helperText` | `#b4a390` | Helper descriptions and subtle icon buttons |
| `uiTokens.dimText` | `#a49380` | Low-emphasis hints |
| `uiTokens.inputBase` placeholder | `#8f7f70` | Input placeholder text |

### Parchment Contrast System

| Token / Source | Value | Usage |
| --- | --- | --- |
| `--parchment-fallback` | `#c8ab7c` | Fallback parchment tone |
| `UiPanel surface="parchment"` | `#e6d5b8` | Light parchment panel surface |
| `UiTabs variant="parchment"` (active) | `#dfcaa2` | Active parchment tab surface |
| `--ink-parchment` (`.lore-parchment-text`) | `#1e1610` | Primary high-contrast ink on parchment |
| `--ink-parchment-muted` | `#4b392a` | Secondary muted ink on parchment |

### Border & Frame Tokens

| Token / Source | Value | Usage |
| --- | --- | --- |
| `--border-subtle` / `--color-border-subtle` | `rgba(243, 236, 225, 0.12)` | Hairline dividers on dark surfaces |
| `--border-strong` | `rgba(243, 236, 225, 0.24)` | Emphasized neutral dividers |
| `--border-accent` / `--color-border-accent` | `rgba(192, 132, 252, 0.42)` | Amethyst-accented frame border |
| Bronze frame (`UiPanel`, `UiButton`, `UiInput`, `UiTable`) | `#8c6b4d` (`26%`–`55%` opacity) | Warm bronze metallic UI borders |
| `uiTokens.modalSurface` border | `rgba(155, 116, 79, 0.55)` (`#9b744f/55`) | Modal outer frame |
| Stone frame (`.ui-stone-surface`, `.console-*`) | `rgba(69, 74, 84, 0.45–0.5)` | Chiseled slate-stone border |

### Luminous Mineral & Semantic Accents

| Token / Source | Value | Semantic Role |
| --- | --- | --- |
| `--accent-violet` | `#a855f7` | Amethyst highlight; `::selection` uses `rgba(168, 85, 247, 0.36)` |
| `--accent-gold` | `#eab308` | Surge/Daily jackpot (`rgba(234, 179, 8, 0.34)` border) |
| `--accent-cyan` | `#22d3ee` | Sky info actions, active stone tab top highlight, slider glow (`#67e8f9` → `#4f46e5`) |
| `--accent-emerald` | `#10b981` | Primary mine/confirm CTA (`#1b3a2e`), success states (`#143026`, `#12221c`) |
| `--accent-amber` | `#f59e0b` | Warnings (`#3a2a14`, `#241a11`), pending tx (`#332615`), focus ring (`amber-300/80`, `rgba(252, 211, 77, 0.85)`) |
| Danger red | `#461b1f` (button), `#251316` (panel), `red-400`/`red-500` | Destructive actions, revert/error alerts |

## Typography

Strict **2-font local WOFF2 system** (`app/layout.tsx`, `app/fonts/README.md`) to satisfy CSP `font-src 'self' data:` and avoid external font requests.

| Role | Font Family | CSS Variable / Class | Weights | Rules |
| --- | --- | --- | --- | --- |
| **Display** | `Cinzel` (`Cinzel-latin.woff2`) | `--font-lore-title`, `.lore-display` | `600–900` (variable) | Default `letter-spacing: 0.03em`; `SecondaryPageHeader` H1 uses `tracking-[-0.02em]`; `SubPanelHeader` H2 uses `tracking-[0.01em]`. |
| **Body & UI** | `Spectral` (`Spectral-{500,600,700}-latin.woff2`) | `--font-lore-digits` (applied on `body`) | `500`, `600`, `700` | `font-feature-settings: "liga" 1, "kern" 1`, `-webkit-font-smoothing: antialiased`. |
| **Numeric / HUD** | `Spectral` | `.lore-nums`, `.lore-hud`, `.lore-hud-number` | `500`, `600`, `700` | Mandatory `font-variant-numeric: tabular-nums lining-nums` and `font-feature-settings: "kern" 1, "tnum" 1, "lnum" 1`. `.lore-hud-number` uses `letter-spacing: -0.015em; line-height: 1.12; padding-block: 0.03em`. |

### Type Scale & Surface Text Helpers

- **Root size:** `html { font-size: 16px; }`.
- **Hierarchy:**
  - Page H1 (`SecondaryPageHeader`): `text-xl sm:text-2xl` (`20px` → `24px`), bold `Cinzel`.
  - Panel H2 (`SubPanelHeader`): `text-[15px]`, bold `Cinzel`.
  - Primary controls & body (`UiButton sm`/`md`, `UiTabs`, `UiTableHead`, subtitles): `text-[13px]`–`text-sm` (`13px–14px`).
  - Compact badges & `xs` buttons (`UiBadge xs`, `UiButton xs`, inline validation): `text-xs` (`12px`).
  - Mobile nav labels (`MobileTabNav`): `text-[10.5px] sm:text-[11px]` with `leading-none`.
- **Line length:** Reading subtitles and prose are constrained to `max-w-[65ch]`.
- **Surface contrast helpers:**
  - `.lore-stone-text`: `#f3ece1` with `text-shadow: 0 1px 3px rgba(0, 0, 0, 0.8)` for legibility over raster stone buttons.
  - `.lore-parchment-text`: `#1e1610` for dark ink on parchment.

## Layout

### Application Shell & Grid

- **Desktop / Tablet Shell:** Persistent left `#lore-sidebar` (`w-[19.75rem]` mobile drawer, `lg:w-[20.25rem]`, `xl:w-[21.25rem]`) paired with `#lore-main-content`.
- **Hub Workspace (`HubContent`):** Single-column stack below `900px`; 12-column grid at `min-[900px]:grid-cols-12` (`gap-2.5`) pairing the 5×5 `MiningGrid` stage with `HubSidePanel`.
- **Touch Targets:** Mobile `UiIconButton` (`sm` / `md`) and `MobileTabNav` items enforce `min-h-11 min-w-11` (`44px × 44px`). Interactive controls use `touch-manipulation select-none`.

### Responsive Breakpoints & Safe Areas

| Breakpoint / Query | Behavior (`app/globals.css` & components) |
| --- | --- |
| `< 768px` (`max-width: 767px`) | `.ui-table-scroll` renders left/right scroll-shadow gradients (`background-attachment: local, scroll`). |
| `< 900px` (`max-width: 899px`) | `.lore-slider` hit area expands from `18px` to `44px`; `.mobile-mine-action` sticky CTA is visible (`min-[900px]:hidden`). |
| `< 1024px` (`lg:hidden`) | `.mobile-hud-nav` and `.mobile-hud-chat` anchor above `env(safe-area-inset-bottom)` (`max(0.55rem, env(safe-area-inset-bottom))`). Sidebar becomes a slide-over drawer. |
| `min-width: 900px` & `max-height: 820px` | Compacts `.ore-board-shell`, `.ui-stone-console`, `.jackpot-vault-card`, and sidebar crest height (`8.5rem`). |
| `min-width: 1024px` & `max-height: 780px` | Compacts `#lore-sidebar` crest (`7rem`), nav button height (`2.05rem`), and parchment note height (`8.25rem`). |
| `min-width: 1024px` & `max-height: 759px` | Enables `overflow-y: auto` on `#lore-main-content[data-hub-locked="true"]`. |
| `min-width: 1024px` & `max-height: 750px` | Hides `.sidebar-lattice-pulse`, further compacts crest (`5.5rem`), nav buttons (`1.85rem`), and parchment (`7.4rem`). |

## Elevation and Depth

### Shadow & Focus Tokens

- `uiTokens.shadow.panelInset`: `shadow-[inset_0_1px_0_rgba(255,232,198,0.1)]`
- `uiTokens.shadow.insetHighlight`: `shadow-[inset_0_1px_0_rgba(255,232,198,0.08)]`
- `uiTokens.shadow.cardGlow`: `shadow-[0_10px_24px_rgba(4,2,6,0.45)]`
- `uiTokens.modalSurface`: `shadow-[inset_0_1px_0_rgba(255,232,198,0.12),0_24px_64px_rgba(4,2,6,0.78)]`
- `uiTokens.focusRing`: `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 focus-visible:ring-offset-1 focus-visible:ring-offset-[#161114]`
- `.lore-slider:focus-visible`: `outline: 2px solid rgba(252, 211, 77, 0.85); outline-offset: 2px;`

### Verified Z-Index Layer Stack

| Z-Index | Layer / Component |
| --- | --- |
| `0` | `CrystalParticles` fixed ambient canvas |
| `1` | `.gameplay-stage > *`, `.control-panel > *` |
| `10–30` | `UiTableHead` (`z-10`), `Header` inner overlays (`z-10`–`z-30`), desktop `Sidebar` (`lg:z-[30]`) |
| `45` | Foreground corner crystals (`crystals-tl/bl/br` in `PageBackdrop`) |
| `50` | `Confetti` canvas, inline hover tooltips |
| `180` | `.mobile-hud-nav` (`MobileTabNav`) |
| `190` | `.mobile-mine-action` (`HubSidePanel` mobile action bar) |
| `200` | `.mobile-hud-chat` (`FloatingActions`) |
| `210` | `OfflineBanner` |
| `260` | `ChatWindow`, `FirstVisitTutorial` (hides z-180..200 via `html[data-tutorial-open="true"]`) |
| `270–280` | Mobile `Sidebar` backdrop (`270`) and drawer (`280`) |
| `310` | `ChatProfileModal` |
| `320` | `WalletSettingsModal` |
| `360` | `BackupGate` |
| `400` | `NoticeStack` global top toast stack |

## Shapes

| Token | Tailwind / CSS | Usage |
| --- | --- | --- |
| `uiTokens.radius.sm` | `rounded-lg` (`8px`) | `UiBadge`, `UiButton xs`, `UiIconButton xs`/`sm`, `UiSkeleton sm` |
| `uiTokens.radius.md` | `rounded-xl` (`12px`) | `UiPanel`, `UiButton sm`/`md`, `UiIconButton md`, `UiInput`, `UiTable`, `SecondaryPageHeader`, `MobileTabNav` items, modals |
| `uiTokens.radius.lg` | `rounded-2xl` (`16px`) | Outer console overlays, large stage containers |
| Pill | `rounded-full` (`9999px`) | `UiBadge pill`, `.lore-slider` track and thumb, scrollbar thumb |

## Components

All shared primitives live in `app/components/ui/` and `app/globals.css`.

- **`UiButton` (`app/components/ui/UiButton.tsx`):**
  - Variants: `primary`, `secondary` (default), `ghost`, `success`, `danger`, `warning`, `sky`, `locked`, `pending`.
  - Sizes: `xs` (`px-2.5 py-1 text-xs rounded-lg`), `sm` (`px-3 py-1.5 text-[13px] rounded-xl`), `md` (`px-4 py-2 text-sm rounded-xl`).
  - States: `loading` renders an inline spinner + `aria-busy="true"` and disables clicks; `disabled:opacity-55`; `active:scale-[0.985]`; optional `fullWidth` and `uppercase`.
- **`UiIconButton` (`app/components/ui/UiIconButton.tsx`):**
  - Requires `aria-label`. Sets `aria-pressed={active || undefined}` and `aria-busy={loading || undefined}`.
  - Variants: `ghost` (default), `subtle`, `secondary`, `primary`, `danger`, `sky`, `warning`.
  - Sizes: `xs` (`h-8 w-8`), `sm` (`min-h-11 min-w-11 sm:h-9 sm:w-9`), `md` (`min-h-11 min-w-11 h-11 w-11`).
- **`UiPanel` (`app/components/ui/UiPanel.tsx`):**
  - Surfaces: `stone` (default) | `parchment`.
  - Tones (when `stone`): `default`, `accent`, `subtle`, `warning`, `danger`, `success`.
  - Padding: `none`, `xs` (`p-2.5`), `sm` (`p-3.5`), `md` (`p-4`, default).
- **`UiInput` (`app/components/ui/UiInput.tsx`):**
  - Tones: `default`, `success`, `warning`, `danger` (sets `aria-invalid="true"`).
  - Auto-generates `id` and wires `aria-describedby` to an inline `role="alert"` `errorText` span.
- **`UiBadge` (`app/components/ui/UiBadge.tsx`):**
  - Tones: `default`, `violet`, `sky`, `amber`, `emerald`, `fuchsia`, `danger`, `success`, `warning`.
  - Sizes: `xs` (default), `sm`. Supports `dot`, `pulseDot` (`animate-synced-pulse`), `pill`, and `uppercase`.
- **`UiTabs` (`app/components/ui/UiTabs.tsx`):**
  - Variants: `violet` (default), `sky`, `parchment`, `stone`. Sizes: `sm`, `md`.
  - Full WAI-ARIA `tablist`/`tab` keyboard navigation (`ArrowRight`, `ArrowLeft`, `Home`, `End`, skipping disabled tabs).
- **`UiTable` (`app/components/ui/UiTable.tsx`):**
  - Composed of `UiTable`, `UiTableHead`, `UiTableBody`, `UiTableRow`.
  - Tones: `violet` (default), `sky`, `amber`.
  - `role="region"` with `tabIndex={0}` for keyboard scrolling, sticky `UiTableHead`, zebra rows (`#1b171f` / `#151219`), `hover:bg-amber-400/[0.07]`, `isNew` `.animate-row-enter`.
- **`UiSkeleton` (`app/components/ui/UiSkeleton.tsx`):**
  - `aria-hidden="true"`, `animate-pulse bg-[#f3ece1]/[0.07]`, `rounded`: `sm` | `md` | `lg` | `full`.
- **`SecondaryPageHeader` & `SubPanelHeader` (`app/components/ui/SecondaryPageHeader.tsx`):**
  - Standardized page/section headers with `Cinzel` headings, optional `badge`, `actions`, and `max-w-[65ch]` subtitles.
- **`.lore-slider` (`app/globals.css`):**
  - Custom range input with `17px` radial cyan-to-indigo thumb (`#ffffff` → `#67e8f9` → `#4f46e5`), `18px` desktop / `44px` mobile hit area, and hover/active scale gated by `(hover: hover) and (pointer: fine)`.
- **`RasterLayer` (`app/components/ui/RasterAsset.tsx`):**
  - Immediate non-blocking WebP renderer with decoded image keep-alive cache (`decodedSpriteKeepAlive`) and graceful `onError` fallback when an optional asset is absent.

## Do's and Don'ts

- **Do** reuse `app/components/ui/*` primitives (`UiButton`, `UiPanel`, `UiInput`, `UiTabs`, `UiTable`, `UiBadge`, `UiSkeleton`) instead of creating ad-hoc styled duplicates.
- **Do** use `.lore-nums` / `.lore-hud` / `.lore-hud-number` (`tabular-nums lining-nums`) for all balances, round timers, multipliers, and jackpot pools.
- **Do** gate pointer hover enhancements behind `@media (hover: hover) and (pointer: fine)` and preserve `44px` minimum touch targets on mobile.
- **Don't** add external Google Fonts links or a third font family; stick to local `Cinzel` and `Spectral` WOFF2 assets.
- **Don't** fake stone or parchment textures with CSS gradients; rely on `/public/assets/ui/` raster layers or clean solid/translucent surface tokens.
- **Don't** add decorative eyebrow kickers, fake "LIVE" status chips, or nested card-in-card borders.
- **Don't** bypass or override the `z-index` stack or `html[data-motion="reduced"]` contract.

---

## Motion & Reduced-Motion Contract

- **Easing Tokens (`app/globals.css`):**
  - `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`
  - `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)`
  - `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)`
- **Interactive Feedback:** `.lore-pressable` transitions `transform` and `filter` over `150ms` (`active:scale(0.97)`). `UiButton` uses `active:scale-[0.985]`; `UiIconButton` uses `active:scale-[0.96]`.
- **Purposeful Keyframes:** Gameplay and feedback animations (`winner-burst`, `shatter-ring`, `shatter-ember`, `crystal-breathe`, `balance-delta-up/down`, `balance-flash-up/down`, `lore-toast`, `ticker`) use GPU-friendly properties (`transform`, `opacity`). `.chain-feed` pauses `.animate-ticker` on `:hover` and `:focus-within`.
- **Protected Reduced-Motion Contract (`app/globals.css` + `app/hooks/useReducedMotion.ts`):**
  - Both `html[data-motion="reduced"]` and `@media (prefers-reduced-motion: reduce)` (when `html:not([data-motion="full"])`) collapse animations (`0.001ms`, `iteration-count: 1`) and transitions (`0s`) and reset `scroll-behavior: auto`.
  - `.animate-spin` is explicitly preserved at `1.5s infinite` so async wallet/transaction loading spinners remain readable.
  - `.lore-notice-countdown` is hidden under `html[data-motion="reduced"]`.

## Raster Asset System

- **Registry:** `config/uiAssets.ts` (`UI_ASSETS_BASE_PATH = "/assets/ui"`) and documented in `public/assets/ui/README.md`.
- **Asset Groups:**
  - `background`: `bg-lattice.webp`, `crystals-tl.webp`, `crystals-bl.webp`, `crystals-br.webp`.
  - `header`: `crest-forge.webp`, `crest-moon.webp`, `banner-forge.webp`, `banner-moon.webp`, `vessel-forge.webp`, `vessel-moon.webp`, `crystal-on.webp`, `crystal-off.webp`, `timer-bar-empty.webp`, `timer-bar-lit.webp`, `timer-bar-urgent.webp`, `status-mining.webp`, `status-sealing.webp`, `status-keeper.webp`, `panel-stone.webp`, `panel-wallet.webp`, `panel-ticker.webp`.
  - `tiles`: `tile-base.webp`, `tile-veins.webp`, `tile-veins-{1..10}.webp`, `tile-selected.webp`, `tile-resonant.webp`, `tile-resonant-personal.webp`.
  - `sidebar`: `sidebar-bg.webp`, `kael-header.webp`, `nav-stone.webp`, `nav-stone-active.webp`, `parchment-note.webp`, `note-clean.webp`, `pin-amethyst.webp`, `wax-seal-red.webp`, `wax-seal-gold.webp`, `hot-coin.webp`, `btn-claim.webp`.
  - `betPanel`: `parchment-bet.webp`, `parchment-bet-manual.webp`, `parchment-bet-auto.webp`, `parchment-bet-chat.webp`, `btn-stone.webp`, `btn-stone-primary.webp`, `btn-stone-gold.webp`, `btn-stone-red.webp`, `btn-chip.webp`.
- **Rendering Rule:** Always render via `RasterLayer` and warm critical sprites with `preloadRasterAssets` so state transitions (such as tile selection) paint immediately without blank flashes or errors if an optional WebP is missing.

## Web3 & Live-State UI Contracts

- **Transaction & Wallet States:** All wallet and on-chain action UIs must surface clear, distinct states (`preparing`, `signing`, `pending`, `success`, `failed`, `rejected`, `degraded/stale`) without silent no-ops or duplicate submissions.
- **Live Game Freshness:** Frequent real-time game state, timer, and round-resolution updates are core product behavior; visual updates must preserve live polling/streaming loops and avoid layout shift (`tabular-nums`, fixed container geometry).
- **Viewport & Mobile Web3 Verification:** UI changes must keep reward/jackpot numbers legible, overlays/side panels unobstructed, and horizontal overflow at zero across desktop (`1440px`, `1280px`) and mobile (`375px–390px`) viewports.

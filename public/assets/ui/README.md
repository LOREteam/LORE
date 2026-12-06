# LORE UI Raster Assets (`/public/assets/ui/`)

Drop ready-made WebP artwork into this directory using the filenames configured in `config/uiAssets.ts`. Missing files fall back cleanly without errors.

## Core Files

| File | Element | Recommended Size | Notes |
| --- | --- | --- | --- |
| `bg-lattice.webp` | Fullscreen background | `1920x1080` (16:9) | Cover backdrop behind entire app |
| `crest-forge.webp` | Surge Jackpot emblem | `220x220` (1:1) | Transparent WebP |
| `crest-moon.webp` | Grand Jackpot emblem | `220x220` (1:1) | Transparent WebP |
| `crystal-on.webp` | Blocks Left active crystal | `120x220` | Transparent WebP, 10-slot row |
| `crystal-off.webp` | Blocks Left inactive crystal | `120x220` | Transparent WebP, 10-slot row |
| `tile-base.webp` | 5x5 grid neutral empty tile | `256x256` (1:1) | Default carved stone tile |
| `tile-veins.webp` | 5x5 grid tile with player bet | `256x256` (1:1) | Stone tile with glowing mineral veins |
| `tile-selected.webp` | 5x5 grid selected tile | `256x256` (1:1) | Highlighted player tile |
| `tile-resonant.webp` | 5x5 grid winning / resonant tile | `256x256` (1:1) | Winning tile texture |
| `kael-header.webp` | Left sidebar KAEL + LORE crest | `440x440` | Transparent WebP |
| `nav-stone.webp` | Sidebar navigation stone plaque | `480x104` | Base stone nav button |
| `parchment-note.webp` | Sidebar notes fallback | `360x340` | Light parchment (`#1E1610` ink text) |
| `parchment-bet.webp` | Right bet scroll panel | `680x780` | Light parchment (`#1E1610` ink text) |
| `btn-stone.webp` | Primary stone CTA (`SELECT TILES` / `BET`) | `540x132` | Stone/runic button (`#F3ECE1` text) |

## Optional Slot Assets (Fallback Automatically)

- `crystals-tl.webp`, `crystals-bl.webp`, `crystals-br.webp` — Foreground jewel-like corner crystal clusters (`z-[45]`)
- `panel-ticker.webp` (`1120x84`) — Sculpted walnut-and-bronze Wins Ticker & Heatmap bar above the 5×5 board
- `sidebar-bg.webp` (`460x960`) — Hanging forged-iron & walnut wood sidebar shield panel
- `note-clean.webp` (`380x382`) — Seamless torn parchment letter sheet (without embedded pins or seals)
- `pin-amethyst.webp` (`72x92`) — Standalone 1:1 3D amethyst tack pin
- `wax-seal-red.webp` (`144x164`) — Standalone 1:1 3D crimson wax seal with ribbons
- `wax-seal-gold.webp` (`144x164`) — Standalone 1:1 3D antique gold wax seal with ribbons
- `hot-coin.webp` (`128x128`) — Round obsidian-and-bronze medallion coin for Hot Tiles
- `panel-wallet.webp` (`720x340`) — 2-row riveted bronze-cornered stone wallet vault frame
- `banner-forge.webp` (`960x168`) — Sculpted Surge Jackpot banner with pointed ears
- `banner-moon.webp` (`960x168`) — Sculpted Grand Jackpot banner with pointed ears
- `panel-stone.webp` (`900x230`) — Chiseled slate stone HUD bar & Demo panel texture
- `nav-stone-active.webp` (`480x104`) — Active glowing amethyst sidebar plaque with right crystal (falls back to `nav-stone.webp`)
- `btn-claim.webp` (`440x120`) — Rewards claim button texture (falls back to `btn-stone.webp`)
- `btn-chip.webp` (`220x74`) — 3D beveled cream-bone bet preset chip texture
- `panel-chat.webp` (`560x680`) — Miner Chat stone panel texture

/**
 * Central raster UI asset registry for the LORE tabletop visual system.
 *
 * Drop ready PNG/WebP artwork into `/public/assets/ui/` using the exact
 * filenames below and the Mining Hub UI will render them automatically.
 * When any file is absent, components gracefully fall back to a clean minimal
 * placeholder without crashing or faking stone/parchment via CSS gradients.
 */

export const UI_ASSETS_BASE_PATH = "/assets/ui" as const;

export const UI_ASSETS = {
  background: {
    lattice: `${UI_ASSETS_BASE_PATH}/bg-lattice.webp`,
    crystalsTl: `${UI_ASSETS_BASE_PATH}/crystals-tl.webp`,
    crystalsBl: `${UI_ASSETS_BASE_PATH}/crystals-bl.webp`,
    crystalsBr: `${UI_ASSETS_BASE_PATH}/crystals-br.webp`,
  },
  header: {
    crestForge: `${UI_ASSETS_BASE_PATH}/crest-forge.webp`,
    crestMoon: `${UI_ASSETS_BASE_PATH}/crest-moon.webp`,
    bannerForge: `${UI_ASSETS_BASE_PATH}/banner-forge-v2.webp`,
    bannerMoon: `${UI_ASSETS_BASE_PATH}/banner-moon-v2.webp`,
    vesselForge: `${UI_ASSETS_BASE_PATH}/vessel-forge.webp`,
    vesselMoon: `${UI_ASSETS_BASE_PATH}/vessel-moon.webp`,
    timerBarEmpty: `${UI_ASSETS_BASE_PATH}/timer-bar-empty.webp`,
    timerBarLit: `${UI_ASSETS_BASE_PATH}/timer-bar-lit.webp`,
    timerBarUrgent: `${UI_ASSETS_BASE_PATH}/timer-bar-urgent.webp`,
    statusMining: `${UI_ASSETS_BASE_PATH}/status-mining.webp`,
    statusSealing: `${UI_ASSETS_BASE_PATH}/status-sealing.webp`,
    statusKeeper: `${UI_ASSETS_BASE_PATH}/status-keeper.webp`,
    panelStone: `${UI_ASSETS_BASE_PATH}/panel-stone.webp`,
    panelWallet: `${UI_ASSETS_BASE_PATH}/panel-wallet.webp`,
    panelTicker: `${UI_ASSETS_BASE_PATH}/panel-ticker.webp`,
  },
  tiles: {
    base: `${UI_ASSETS_BASE_PATH}/tile-base-v2.webp`,
    veins: `${UI_ASSETS_BASE_PATH}/tile-veins-v7-1.webp`,
    veinVariants: [
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-1.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-2.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-3.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-4.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-5.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-6.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-7.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-8.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-9.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-10.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-11.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-12.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-13.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-14.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-15.webp`,
    ],
    veinMasks: [
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-1-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-2-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-3-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-4-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-5-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-6-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-7-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-8-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-9-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-10-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-11-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-12-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-13-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-14-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-v7-15-mask.webp`,
    ],
    selected: `${UI_ASSETS_BASE_PATH}/tile-selected-v2.webp`,
    sweep: `${UI_ASSETS_BASE_PATH}/tile-sweep-v2.webp`,
    resonant: `${UI_ASSETS_BASE_PATH}/tile-resonant-v4-1.webp`,
    resonantVariants: [
      `${UI_ASSETS_BASE_PATH}/tile-resonant-v4-1.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-v4-2.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-v4-3.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-v4-4.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-v4-5.webp`,
    ],
    resonantMasks: [
      `${UI_ASSETS_BASE_PATH}/tile-resonant-v4-1-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-v4-2-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-v4-3-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-v4-4-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-v4-5-mask.webp`,
    ],
    resonantPersonal: `${UI_ASSETS_BASE_PATH}/tile-resonant-personal-v4-1.webp`,
    resonantPersonalVariants: [
      `${UI_ASSETS_BASE_PATH}/tile-resonant-personal-v4-1.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-personal-v4-2.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-personal-v4-3.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-personal-v4-4.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-personal-v4-5.webp`,
    ],
    resonantPersonalMasks: [
      `${UI_ASSETS_BASE_PATH}/tile-resonant-personal-v4-1-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-personal-v4-2-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-personal-v4-3-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-personal-v4-4-mask.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-resonant-personal-v4-5-mask.webp`,
    ],
    vfxShatterAmber: `${UI_ASSETS_BASE_PATH}/vfx-shatter-amber.webp?v=2`,
    vfxShatterGeode: `${UI_ASSETS_BASE_PATH}/vfx-shatter-geode.webp?v=2`,
    vfxDustSmoke: `${UI_ASSETS_BASE_PATH}/vfx-dust-smoke.webp`,
    vfxRocks: [
      `${UI_ASSETS_BASE_PATH}/vfx-rock-1.webp`,
      `${UI_ASSETS_BASE_PATH}/vfx-rock-2.webp`,
      `${UI_ASSETS_BASE_PATH}/vfx-rock-3.webp`,
      `${UI_ASSETS_BASE_PATH}/vfx-rock-4.webp`,
    ],
    vfxCrystals: {
      cyan1: `${UI_ASSETS_BASE_PATH}/vfx-crystal-cyan-1.webp`,
      cyan2: `${UI_ASSETS_BASE_PATH}/vfx-crystal-cyan-2.webp`,
      gold: `${UI_ASSETS_BASE_PATH}/vfx-crystal-gold-1.webp`,
      amber: `${UI_ASSETS_BASE_PATH}/vfx-crystal-amber-1.webp`,
    },
  },
  sidebar: {
    panelBg: `${UI_ASSETS_BASE_PATH}/sidebar-bg.webp`,
    kaelHeader: `${UI_ASSETS_BASE_PATH}/kael-header.webp`,
    navStone: `${UI_ASSETS_BASE_PATH}/nav-stone.webp`,
    navStoneActive: `${UI_ASSETS_BASE_PATH}/nav-stone-active.webp`,
    parchmentNote: `${UI_ASSETS_BASE_PATH}/parchment-note.webp`,
    noteClean: `${UI_ASSETS_BASE_PATH}/note-clean.webp`,
    pinAmethyst: `${UI_ASSETS_BASE_PATH}/pin-amethyst.webp`,
    waxSealRed: `${UI_ASSETS_BASE_PATH}/wax-seal-red.webp`,
    waxSealGold: `${UI_ASSETS_BASE_PATH}/wax-seal-gold.webp`,
    hotCoin: `${UI_ASSETS_BASE_PATH}/hot-coin.webp`,
    kaelCodex: `${UI_ASSETS_BASE_PATH}/kael-codex.webp`,
  },
  betPanel: {
    parchmentBet: `${UI_ASSETS_BASE_PATH}/parchment-bet.webp`,
    parchmentBetManual: `${UI_ASSETS_BASE_PATH}/parchment-bet-manual.webp`,
    parchmentBetAuto: `${UI_ASSETS_BASE_PATH}/parchment-bet-auto.webp`,
    parchmentBetChat: `${UI_ASSETS_BASE_PATH}/parchment-bet-chat.webp`,
    btnStone: `${UI_ASSETS_BASE_PATH}/btn-stone.webp`,
    btnStoneConnect: `${UI_ASSETS_BASE_PATH}/btn-stone-connect-v2.webp`,
    btnStonePrimary: `${UI_ASSETS_BASE_PATH}/btn-stone-primary.webp`,
    btnStoneGold: `${UI_ASSETS_BASE_PATH}/btn-stone-gold.webp`,
    btnStoneRed: `${UI_ASSETS_BASE_PATH}/btn-stone-red.webp`,
    btnChip: `${UI_ASSETS_BASE_PATH}/btn-chip.webp`,
    tabStoneIdle: `${UI_ASSETS_BASE_PATH}/tab-stone-idle.webp`,
    tabStoneActiveGold: `${UI_ASSETS_BASE_PATH}/tab-stone-active-gold.webp`,
    tabStoneActiveCyan: `${UI_ASSETS_BASE_PATH}/tab-stone-active-cyan.webp`,
  },
} as const;

export type TileAssetKey = Exclude<
  keyof typeof UI_ASSETS.tiles,
  | "veinVariants"
  | "veinMasks"
  | "resonantVariants"
  | "resonantMasks"
  | "resonantPersonalVariants"
  | "resonantPersonalMasks"
  | "vfxRocks"
  | "vfxCrystals"
>;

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
    bannerForge: `${UI_ASSETS_BASE_PATH}/banner-forge.webp`,
    bannerMoon: `${UI_ASSETS_BASE_PATH}/banner-moon.webp`,
    vesselForge: `${UI_ASSETS_BASE_PATH}/vessel-forge.webp`,
    vesselMoon: `${UI_ASSETS_BASE_PATH}/vessel-moon.webp`,
    crystalOn: `${UI_ASSETS_BASE_PATH}/crystal-on.webp`,
    crystalOff: `${UI_ASSETS_BASE_PATH}/crystal-off.webp`,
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
    base: `${UI_ASSETS_BASE_PATH}/tile-base.webp`,
    veins: `${UI_ASSETS_BASE_PATH}/tile-veins.webp`,
    veinVariants: [
      `${UI_ASSETS_BASE_PATH}/tile-veins-1.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-2.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-3.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-4.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-5.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-6.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-7.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-8.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-9.webp`,
      `${UI_ASSETS_BASE_PATH}/tile-veins-10.webp`,
    ],
    selected: `${UI_ASSETS_BASE_PATH}/tile-selected.webp`,
    resonant: `${UI_ASSETS_BASE_PATH}/tile-resonant.webp`,
    resonantPersonal: `${UI_ASSETS_BASE_PATH}/tile-resonant-personal.webp`,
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
    btnClaim: `${UI_ASSETS_BASE_PATH}/btn-claim.webp`,
  },
  betPanel: {
    parchmentBet: `${UI_ASSETS_BASE_PATH}/parchment-bet.webp`,
    parchmentBetManual: `${UI_ASSETS_BASE_PATH}/parchment-bet-manual.webp`,
    parchmentBetAuto: `${UI_ASSETS_BASE_PATH}/parchment-bet-auto.webp`,
    parchmentBetChat: `${UI_ASSETS_BASE_PATH}/parchment-bet-chat.webp`,
    btnStone: `${UI_ASSETS_BASE_PATH}/btn-stone.webp`,
    btnStonePrimary: `${UI_ASSETS_BASE_PATH}/btn-stone-primary.webp`,
    btnStoneGold: `${UI_ASSETS_BASE_PATH}/btn-stone-gold.webp`,
    btnStoneRed: `${UI_ASSETS_BASE_PATH}/btn-stone-red.webp`,
    btnChip: `${UI_ASSETS_BASE_PATH}/btn-chip.webp`,
  },
  chat: {
    panelChat: `${UI_ASSETS_BASE_PATH}/panel-chat.webp`,
  },
} as const;

export type TileAssetKey = Exclude<keyof typeof UI_ASSETS.tiles, "veinVariants">;

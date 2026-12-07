// Secure random number generator using crypto API
function getSecureRandomNumber(max: number): number {
  const array = new Uint32Array(1);
  crypto.getRandomValues(array);
  return array[0] % max;
}

export function pickRandom<T>(arr: readonly T[]): T {
  return arr[getSecureRandomNumber(arr.length)];
}

// ── Loading / spinner states ────────────────────────────────────────

export const loadingQuotes = [
  "The Lattice hums… synchronizing…",
  "Crystals aligning… patience, miner",
  "Kael once waited three epochs for a sign…",
  "The chain remembers… loading your path",
  "Deep in the mines, data flows like ore…",
  "The crystal veins pulse with new data…",
  "Echoes from the Lattice… almost there",
  "Ore fragments coalescing…",
  "The mines stir beneath the chain…",
  "Reading the ancient ledger of the Lattice…",
  "The grid stirs… data seeps from the veins…",
  "Patience, miner. The chain yields its secrets slowly",
  "Crystal nodes awakening…",
  "Tracing the veins of the Lattice…",
  "The mines breathe. Data follows",
] as const;

export const searchingQuotes = [
  "Scanning the deep shafts…",
  "Crystal sonar pulsing…",
  "Kael's lantern sweeps the tunnels…",
  "Probing forgotten veins of the Lattice…",
  "The echoes return… searching…",
  "Sifting the ore for unclaimed crystals…",
  "The Lattice yields its hidden rewards…",
  "Tracing every claim through the chain…",
  "Dust settles. The scanner reads the veins…",
  "Hunting for echoes in the mine's depths…",
] as const;

// ── Leaderboard lore epithets ───────────────────────────────────────

export const leaderboardLore: Record<string, { title: string; quote: string }> = {
  biggestWin:    { title: "Crystal Breaker",       quote: "One swing. One fortune. The Lattice bowed" },
  luckiest:     { title: "Fortune's Child",        quote: "The crystals whisper their names in the dark" },
  oneTile:      { title: "Precision Miner",        quote: "One tile. One truth. The Lattice reveals all" },
  mostWins:     { title: "Lattice Veteran",        quote: "The chain remembers every victory" },
  whales:       { title: "Deep Shaft Dweller",     quote: "The deeper you mine, the louder the Lattice hums" },
  underdog:     { title: "Shadow Miner",           quote: "Against all odds, the crystal answered" },
  luckyTile:    { title: "The Lattice's Favorite", quote: "Some tiles hold ancient resonance" },
};

// ── Empty states ────────────────────────────────────────────────────

export const emptyStates = {
  leaderboard: [
    "The mines are silent… no miners have ventured deep enough yet",
    "The Lattice sleeps. No names carved in crystal",
    "The shafts are empty. The chain awaits its first legends",
  ] as const,
  luckyTileGrid: [
    "No echoes from the Lattice in this range. The crystals sleep",
    "The tiles hold no wins yet in this span",
    "The grid is still. No lucky vein in sight",
  ] as const,
  leaderboardTab: [
    "Open this tab and let the Lattice reveal who dared to mine",
    "The chain remembers every miner. Let it show you who leads",
  ] as const,
  analytics: [
    "The ore veins lie untapped. Begin mining to trace your path",
    "No history yet. Stake your claim and the chain will remember",
    "The mines await your first swing. Analytics will follow",
  ] as const,
  rewards: [
    "The Lattice holds no unclaimed crystals for you… yet",
    "No rewards pulse in your name. Stake and wait",
    "The chain owes you nothing – yet. Keep mining",
  ] as const,
  chat: [
    "The echo chamber awaits its first voice…",
    "The mines are silent. Speak, miner",
  ] as const,
  chatSub: [
    "Speak into the void – Kael is listening",
    "Your words will echo through the Lattice",
  ] as const,
  transfers: [
    "No ore has moved through these tunnels",
    "The chain holds no record of your transfers here",
  ] as const,
};

// ── Maintenance overlay ─────────────────────────────────────────────

export const maintenance = {
  heading:   "The Crystal Lattice is Restructuring",
  body:      "Deep beneath the chain, the Lattice shifts and realigns. Kael watches over the mines while the crystals reform. The ore will flow again soon…",
  status:    "Lattice Recalibration in Progress",
  brand:     "LORE · The Chain Remembers",
} as const;

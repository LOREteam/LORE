"use client";

export const KAEL_REACTION_EVENT = "lore:kael-reaction";
export const CRYSTAL_RAIN_EVENT = "lore:crystal-rain";
export const VICTORY_CARD_OPEN_EVENT = "lore:open-victory-card";

export type KaelReactionKind = "idle" | "tension" | "bet" | "win" | "jackpot" | "easter" | "poke";

export interface KaelReactionDetail {
  kind: KaelReactionKind;
}

export interface CrystalRainDetail {
  source: "kael-7click" | "konami" | "crystals";
}

export type VictoryCardKind = "regular" | "surge" | "grand";

export interface VictoryCardPayload {
  kind: VictoryCardKind;
  amountText: string;
  epoch: string | null;
  tileId: number | null;
  eventId?: string | null;
}

export function dispatchKaelReaction(detail: KaelReactionDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<KaelReactionDetail>(KAEL_REACTION_EVENT, { detail }));
}

export function dispatchCrystalRain(source: CrystalRainDetail["source"]): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<CrystalRainDetail>(CRYSTAL_RAIN_EVENT, { detail: { source } }));
}

export function dispatchOpenVictoryCard(detail: VictoryCardPayload): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<VictoryCardPayload>(VICTORY_CARD_OPEN_EVENT, { detail }));
}

export const MINING_HOUR_META_KEY = "admin:mining-hour:v1";
export const MINING_HOUR_EPOCHS_META_KEY = "admin:mining-hour:epochs:v1";
export const MINING_HOUR_WINDOWS_META_KEY = "admin:mining-hour:windows:v1";
export const MINING_HOUR_MIN_DURATION_MIN = 5;
export const MINING_HOUR_MAX_DURATION_MIN = 720;

export interface MiningHourWindow {
  startsAtMs: number;
  endsAtMs: number;
}

export interface MiningHourConfig {
  enabled: boolean;
  title: string;
  startsAtIso: string;
  durationMinutes: number;
  bonusNote: string;
  updatedAt: number;
}

export type MiningHourPhase = "disabled" | "upcoming" | "live" | "ended";

export interface MiningHourStatus {
  phase: MiningHourPhase;
  config: MiningHourConfig;
  startsAtMs: number | null;
  endsAtMs: number | null;
  startsInSec: number | null;
  endsInSec: number | null;
}

export interface MiningHourBannerPresentation {
  phase: "upcoming" | "live";
  badge: string;
  title: string;
  countdownText: string;
  bonusNote: string;
}

export function createDefaultMiningHourConfig(now = Date.now()): MiningHourConfig {
  return {
    enabled: false,
    title: "LORE Mining Hour",
    startsAtIso: new Date(now).toISOString(),
    durationMinutes: 60,
    bonusNote: "Peak liquidity window · Fast rounds · Jackpot sprint",
    updatedAt: now,
  };
}

function clampDurationMinutes(value: unknown, fallback = 60): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(
    MINING_HOUR_MIN_DURATION_MIN,
    Math.min(MINING_HOUR_MAX_DURATION_MIN, Math.round(num)),
  );
}

function normalizeIsoTimestamp(value: unknown, fallbackMs: number): string {
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed) && parsed > 0) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date(fallbackMs).toISOString();
}

function normalizeText(value: unknown, fallback: string, maxLength: number): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLength);
}

export function normalizeMiningHourConfig(
  input: unknown,
  now = Date.now(),
): MiningHourConfig {
  const defaults = createDefaultMiningHourConfig(now);
  if (!input || typeof input !== "object") return defaults;
  const raw = input as Partial<MiningHourConfig>;
  return {
    enabled: raw.enabled === true,
    title: normalizeText(raw.title, defaults.title, 80),
    startsAtIso: normalizeIsoTimestamp(raw.startsAtIso, now),
    durationMinutes: clampDurationMinutes(raw.durationMinutes, defaults.durationMinutes),
    bonusNote: normalizeText(raw.bonusNote, defaults.bonusNote, 120),
    updatedAt:
      typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0
        ? Math.floor(raw.updatedAt)
        : now,
  };
}

export function getMiningHourStatus(
  config: MiningHourConfig | null | undefined,
  now = Date.now(),
): MiningHourStatus {
  const normalized = normalizeMiningHourConfig(config, now);
  if (!normalized.enabled) {
    return {
      phase: "disabled",
      config: normalized,
      startsAtMs: null,
      endsAtMs: null,
      startsInSec: null,
      endsInSec: null,
    };
  }
  const startsAtMs = Date.parse(normalized.startsAtIso);
  if (!Number.isFinite(startsAtMs)) {
    return {
      phase: "disabled",
      config: normalized,
      startsAtMs: null,
      endsAtMs: null,
      startsInSec: null,
      endsInSec: null,
    };
  }
  const endsAtMs = startsAtMs + normalized.durationMinutes * 60_000;
  if (now < startsAtMs) {
    return {
      phase: "upcoming",
      config: normalized,
      startsAtMs,
      endsAtMs,
      startsInSec: Math.max(1, Math.ceil((startsAtMs - now) / 1000)),
      endsInSec: null,
    };
  }
  if (now < endsAtMs) {
    return {
      phase: "live",
      config: normalized,
      startsAtMs,
      endsAtMs,
      startsInSec: 0,
      endsInSec: Math.max(1, Math.ceil((endsAtMs - now) / 1000)),
    };
  }
  return {
    phase: "ended",
    config: normalized,
    startsAtMs,
    endsAtMs,
    startsInSec: 0,
    endsInSec: 0,
  };
}

export function formatMiningHourCountdown(totalSec: number | null): string {
  if (totalSec == null || !Number.isFinite(totalSec) || totalSec <= 0) return "0s";
  const sec = Math.floor(totalSec);
  const hours = Math.floor(sec / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  const seconds = sec % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

export function getMiningHourBannerPresentation(
  status: MiningHourStatus | null | undefined,
): MiningHourBannerPresentation | null {
  if (!status) return null;
  if (status.phase === "live") {
    return {
      phase: "live",
      badge: "MINING HOUR LIVE",
      title: status.config.title,
      countdownText: `${formatMiningHourCountdown(status.endsInSec)} left`,
      bonusNote: status.config.bonusNote,
    };
  }
  if (status.phase === "upcoming") {
    return {
      phase: "upcoming",
      badge: "NEXT MINING HOUR",
      title: status.config.title,
      countdownText: `Starts in ${formatMiningHourCountdown(status.startsInSec)}`,
      bonusNote: status.config.bonusNote,
    };
  }
  return null;
}

export function toLocalDatetimeInputValue(isoString: string): string {
  const ms = Date.parse(isoString);
  const date = Number.isFinite(ms) ? new Date(ms) : new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function normalizeMiningHourEpochIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const valid = new Set<number>();
  for (const item of input) {
    const parsed = typeof item === "number" ? item : Number.parseInt(String(item ?? "").trim(), 10);
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      valid.add(parsed);
    }
  }
  return Array.from(valid).sort((a, b) => a - b).map(String);
}

export function normalizeMiningHourWindows(input: unknown): MiningHourWindow[] {
  if (!Array.isArray(input)) return [];
  const windows: MiningHourWindow[] = [];
  for (const entry of input) {
    if (!entry || typeof entry !== "object") continue;
    const candidate = entry as Partial<MiningHourWindow>;
    if (
      typeof candidate.startsAtMs === "number" &&
      Number.isFinite(candidate.startsAtMs) &&
      candidate.startsAtMs > 0 &&
      typeof candidate.endsAtMs === "number" &&
      Number.isFinite(candidate.endsAtMs) &&
      candidate.endsAtMs > candidate.startsAtMs
    ) {
      windows.push({
        startsAtMs: Math.floor(candidate.startsAtMs),
        endsAtMs: Math.floor(candidate.endsAtMs),
      });
    }
  }
  return windows.sort((a, b) => a.startsAtMs - b.startsAtMs).slice(-200);
}

export function upsertMiningHourWindow(
  existing: unknown,
  nextWindow: MiningHourWindow,
): MiningHourWindow[] {
  const normalized = normalizeMiningHourWindows(existing);
  if (
    !Number.isFinite(nextWindow.startsAtMs) ||
    !Number.isFinite(nextWindow.endsAtMs) ||
    nextWindow.endsAtMs <= nextWindow.startsAtMs
  ) {
    return normalized;
  }
  const cleanNext = {
    startsAtMs: Math.floor(nextWindow.startsAtMs),
    endsAtMs: Math.floor(nextWindow.endsAtMs),
  };
  const deduped = normalized.filter(
    (entry) => !(entry.startsAtMs === cleanNext.startsAtMs && entry.endsAtMs === cleanNext.endsAtMs),
  );
  deduped.push(cleanNext);
  return deduped.sort((a, b) => a.startsAtMs - b.startsAtMs).slice(-200);
}

export function isTimestampInMiningHourWindows(
  timestampMs: number,
  windows: readonly MiningHourWindow[],
): boolean {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return false;
  return windows.some((window) => timestampMs >= window.startsAtMs && timestampMs <= window.endsAtMs);
}

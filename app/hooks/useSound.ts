"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const STORAGE_KEY = "lore:sound-muted";
const SOUND_SETTINGS_KEY = "lore:sound-settings";
const SOUND_STATE_UPDATED_EVENT = "lore:sound-state-updated";

function broadcastSoundStateUpdate() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SOUND_STATE_UPDATED_EVENT));
}

export type SoundName = "bet" | "autoBet" | "reveal" | "win" | "myWin" | "tick";

export const SOUND_LABELS: Record<SoundName, string> = {
  bet: "Manual bet",
  autoBet: "Auto-miner bet",
  reveal: "Epoch reveal",
  win: "Round winner (other)",
  myWin: "My block wins",
  tick: "Timer (last 10 sec)",
};

const DEFAULT_SOUND_SETTINGS: Record<SoundName, boolean> = {
  bet: true,
  autoBet: true,
  reveal: true,
  win: true,
  myWin: true,
  tick: true,
};

function loadSoundSettings(): Record<SoundName, boolean> {
  if (typeof localStorage === "undefined") return { ...DEFAULT_SOUND_SETTINGS };
  try {
    const raw = localStorage.getItem(SOUND_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SOUND_SETTINGS };
    const obj = JSON.parse(raw) as unknown;
    if (!obj || typeof obj !== "object") {
      localStorage.removeItem(SOUND_SETTINGS_KEY);
      return { ...DEFAULT_SOUND_SETTINGS };
    }
    const out = { ...DEFAULT_SOUND_SETTINGS };
    const settings = obj as Partial<Record<SoundName, unknown>>;
    for (const k of Object.keys(out) as SoundName[]) {
      if (typeof settings[k] === "boolean") out[k] = settings[k];
    }
    return out;
  } catch {
    try {
      localStorage.removeItem(SOUND_SETTINGS_KEY);
    } catch {
      // ignore storage cleanup failures
    }
    return { ...DEFAULT_SOUND_SETTINGS };
  }
}

function saveSoundSettings(settings: Record<SoundName, boolean>) {
  try {
    localStorage.setItem(SOUND_SETTINGS_KEY, JSON.stringify(settings));
  } catch {}
}

const SOUND_DEFS: Record<
  SoundName,
  { freq: number[]; dur: number[]; type: OscillatorType; overtone?: OscillatorType; gain: number }
> = {
  bet:     { freq: [392, 587.33], dur: [65, 95], type: "triangle", overtone: "sine", gain: 0.13 },
  autoBet: { freq: [349.23, 440, 523.25], dur: [65, 70, 120], type: "sine", overtone: "triangle", gain: 0.08 },
  reveal:  { freq: [329.63, 440, 554.37, 659.25], dur: [70, 70, 75, 130], type: "triangle", overtone: "sine", gain: 0.11 },
  win:     { freq: [523.25, 659.25, 783.99, 1046.5], dur: [85, 85, 95, 210], type: "sine", overtone: "triangle", gain: 0.13 },
  myWin:   { freq: [523.25, 659.25, 783.99, 987.77, 1046.5, 1318.5], dur: [75, 75, 80, 85, 110, 260], type: "triangle", overtone: "sine", gain: 0.16 },
  tick:    { freq: [784, 1046.5], dur: [45, 55], type: "sine", gain: 0.045 },
};

function playWebAudioChord(
  ctx: AudioContext,
  def: { freq: number[]; dur: number[]; type: OscillatorType; overtone?: OscillatorType; gain: number },
) {
  let t = ctx.currentTime + 0.005;
  for (let i = 0; i < def.freq.length; i++) {
    const durSec = def.dur[i] / 1000;
    const osc = ctx.createOscillator();
    const gainNode = ctx.createGain();
    osc.type = def.type;
    osc.frequency.setValueAtTime(def.freq[i], t);
    gainNode.gain.setValueAtTime(0.0001, t);
    gainNode.gain.linearRampToValueAtTime(def.gain, t + 0.012);
    gainNode.gain.exponentialRampToValueAtTime(0.0008, t + durSec);
    osc.connect(gainNode).connect(ctx.destination);
    osc.onended = () => {
      try {
        osc.disconnect();
        gainNode.disconnect();
      } catch {}
    };
    osc.start(t);
    osc.stop(t + durSec + 0.01);

    if (def.overtone) {
      const shimmer = ctx.createOscillator();
      const shimmerGain = ctx.createGain();
      shimmer.type = def.overtone;
      shimmer.frequency.setValueAtTime(def.freq[i] * 2, t);
      shimmerGain.gain.setValueAtTime(0.0001, t);
      shimmerGain.gain.linearRampToValueAtTime(def.gain * 0.28, t + 0.01);
      shimmerGain.gain.exponentialRampToValueAtTime(0.0005, t + durSec);
      shimmer.connect(shimmerGain).connect(ctx.destination);
      shimmer.onended = () => {
        try {
          shimmer.disconnect();
          shimmerGain.disconnect();
        } catch {}
      };
      shimmer.start(t);
      shimmer.stop(t + durSec + 0.01);
    }

    t += durSec * 0.88;
  }
}

let sharedAudioContext: AudioContext | null = null;

function soundSettingsEqual(
  left: Record<SoundName, boolean>,
  right: Record<SoundName, boolean>,
): boolean {
  return (Object.keys(DEFAULT_SOUND_SETTINGS) as SoundName[]).every(
    (key) => left[key] === right[key],
  );
}

export function useSound() {
  const [muted, setMuted] = useState(true);
  const [soundSettings, setSoundSettingsState] = useState<Record<SoundName, boolean>>(DEFAULT_SOUND_SETTINGS);
  const mutedRef = useRef(muted);
  const soundSettingsRef = useRef(soundSettings);
  mutedRef.current = muted;
  soundSettingsRef.current = soundSettings;

  const ensureAudioContext = useCallback(() => {
    if (typeof window === "undefined") return null;
    if (!sharedAudioContext || sharedAudioContext.state === "closed") {
      const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return null;
      sharedAudioContext = new AudioCtor();
    }
    if (sharedAudioContext.state === "suspended") {
      void sharedAudioContext.resume().catch(() => {});
    }
    return sharedAudioContext;
  }, []);

  const syncFromStorage = useCallback(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      const nextMuted = stored === "false" ? false : true;
      if (stored !== null && stored !== "true" && stored !== "false") {
        localStorage.removeItem(STORAGE_KEY);
      }
      if (mutedRef.current !== nextMuted) {
        mutedRef.current = nextMuted;
        setMuted(nextMuted);
      }
    } catch {}
    const nextSettings = loadSoundSettings();
    if (!soundSettingsEqual(soundSettingsRef.current, nextSettings)) {
      soundSettingsRef.current = nextSettings;
      setSoundSettingsState(nextSettings);
    }
  }, []);

  useEffect(() => {
    syncFromStorage();
    if (typeof window === "undefined") return;
    const handleStorage = (event: StorageEvent) => {
      if (
        event.key !== null &&
        event.key !== STORAGE_KEY &&
        event.key !== SOUND_SETTINGS_KEY
      ) {
        return;
      }
      syncFromStorage();
    };
    window.addEventListener(SOUND_STATE_UPDATED_EVENT, syncFromStorage);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(SOUND_STATE_UPDATED_EVENT, syncFromStorage);
      window.removeEventListener("storage", handleStorage);
    };
  }, [syncFromStorage]);

  const setSoundEnabled = useCallback((name: SoundName, enabled: boolean) => {
    const next = { ...soundSettingsRef.current, [name]: enabled };
    soundSettingsRef.current = next;
    setSoundSettingsState(next);
    saveSoundSettings(next);
    broadcastSoundStateUpdate();
  }, []);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    try { localStorage.setItem(STORAGE_KEY, String(next)); } catch {}
    broadcastSoundStateUpdate();
    if (!next) {
      try {
        const ctx = ensureAudioContext();
        if (ctx) {
          playWebAudioChord(ctx, { freq: [523.25, 783.99], dur: [55, 110], type: "sine", overtone: "triangle", gain: 0.09 });
        }
      } catch {}
    }
  }, [ensureAudioContext]);

  const play = useCallback((name: SoundName, options?: { force?: boolean }) => {
    if (!options?.force && mutedRef.current) return;
    if (!options?.force && !soundSettingsRef.current[name]) return;
    try {
      const ctx = ensureAudioContext();
      if (!ctx) return;

      playWebAudioChord(ctx, SOUND_DEFS[name]);

      if ((name === "win" || name === "myWin") && typeof navigator !== "undefined" && navigator.vibrate) {
        navigator.vibrate(name === "myWin" ? [50, 30, 80] : [50]);
      }
    } catch {}
  }, [ensureAudioContext]);

  const previewSound = useCallback((name: SoundName = "myWin") => {
    if (mutedRef.current) {
      mutedRef.current = false;
      setMuted(false);
      try { localStorage.setItem(STORAGE_KEY, "false"); } catch {}
      broadcastSoundStateUpdate();
    }
    play(name, { force: true });
  }, [play]);

  return { play, previewSound, muted, toggleMute, soundSettings, setSoundEnabled };
}

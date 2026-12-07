"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  REDUCED_MOTION_CHANGE_EVENT,
  REDUCED_MOTION_STORAGE_KEY,
  readReducedMotionPreference,
  subscribeToReducedMotionPreference,
  subscribeToSystemReducedMotion,
} from "../lib/reducedMotionRuntime";

export function useReducedMotion() {
  // Keep the first SSR and client render identical; load the real preference after mount.
  const [reducedMotion, setReducedMotionState] = useState(false);
  const [explicitPreference, setExplicitPreference] = useState(false);
  const [motionReady, setMotionReady] = useState(false);
  const explicitPreferenceRef = useRef(false);
  const unsubscribeSystemPreferenceRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const preference = readReducedMotionPreference({ storage: window.localStorage, media });
    explicitPreferenceRef.current = preference.explicit;
    setExplicitPreference(preference.explicit);
    setReducedMotionState(preference.reduced);
    setMotionReady(true);

    const unsubscribeExplicitPreference = subscribeToReducedMotionPreference(window, (reduced) => {
      explicitPreferenceRef.current = true;
      unsubscribeSystemPreferenceRef.current?.();
      unsubscribeSystemPreferenceRef.current = null;
      setExplicitPreference(true);
      setReducedMotionState(reduced);
      setMotionReady(true);
    });
    if (!preference.explicit) {
      unsubscribeSystemPreferenceRef.current = subscribeToSystemReducedMotion(
        media,
        () => explicitPreferenceRef.current,
        setReducedMotionState,
      );
    }
    return () => {
      unsubscribeSystemPreferenceRef.current?.();
      unsubscribeSystemPreferenceRef.current = null;
      unsubscribeExplicitPreference();
    };
  }, []);

  useEffect(() => {
    if (!motionReady || !explicitPreference) return;

    try {
      localStorage.setItem(REDUCED_MOTION_STORAGE_KEY, String(reducedMotion));
    } catch {
      // Ignore storage errors.
    }
  }, [explicitPreference, reducedMotion, motionReady]);

  useEffect(() => {
    if (!motionReady || typeof document === "undefined") return;

    const root = document.documentElement;
    if (reducedMotion) {
      root.setAttribute("data-motion", "reduced");
    } else if (explicitPreference) {
      root.setAttribute("data-motion", "full");
    } else {
      root.removeAttribute("data-motion");
    }
  }, [explicitPreference, motionReady, reducedMotion]);

  const setReducedMotion = useCallback((enabled: boolean) => {
    explicitPreferenceRef.current = true;
    unsubscribeSystemPreferenceRef.current?.();
    unsubscribeSystemPreferenceRef.current = null;
    setExplicitPreference(true);
    setMotionReady(true);
    setReducedMotionState(enabled);
    window.dispatchEvent(new CustomEvent(REDUCED_MOTION_CHANGE_EVENT, { detail: enabled }));
  }, []);

  return useMemo(
    () => ({ reducedMotion, setReducedMotion, motionReady }),
    [reducedMotion, setReducedMotion, motionReady],
  );
}

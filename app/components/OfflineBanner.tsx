"use client";

import React, { useState, useEffect } from "react";

export const OfflineBanner = React.memo(function OfflineBanner() {
  // Start as null so server and client first paint match (no navigator on server).
  // After mount, set from navigator.onLine to avoid hydration mismatch.
  const [isOnline, setIsOnline] = useState<boolean | null>(null);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  if (isOnline === null || isOnline) return null;

  return (
    <div
      className="fixed inset-x-0 top-0 z-[210] w-full border-b border-amber-400/50 bg-[#2a1d0f]/98 px-3 py-2 text-center text-xs font-bold uppercase tracking-wider text-amber-100 shadow-lg shadow-black/50"
      role="status"
      aria-live="polite"
    >
      No internet connection. Data may be outdated.
    </div>
  );
});

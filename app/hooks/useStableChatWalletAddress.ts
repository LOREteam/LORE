"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  normalizeChatWalletCandidates,
  persistStableChatWalletAddress,
  selectStableChatWalletAddress,
} from "../lib/chatWalletRuntime";

export function useStableChatWalletAddress(...addresses: Array<string | null | undefined>) {
  const candidatesKey = addresses
    .map((value) => (typeof value === "string" ? value.trim().toLowerCase() : ""))
    .join("|");
  const candidates = useMemo(
    () => normalizeChatWalletCandidates(addresses),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [candidatesKey],
  );

  const [stableAddress, setStableAddress] = useState<`0x${string}` | null>(() => {
    return selectStableChatWalletAddress(
      typeof window === "undefined" ? null : window.localStorage,
      candidates,
    );
  });
  const lastPersistedRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const next = selectStableChatWalletAddress(
      typeof window === "undefined" ? null : window.localStorage,
      candidates,
      stableAddress,
    );

    if (next !== stableAddress) {
      setStableAddress(next);
    }

    if (typeof window !== "undefined" && lastPersistedRef.current !== next) {
      lastPersistedRef.current = next;
      persistStableChatWalletAddress(window.localStorage, next);
    }
  }, [candidates, stableAddress]);

  return stableAddress;
}

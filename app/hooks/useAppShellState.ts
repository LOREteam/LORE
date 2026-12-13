"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TabId } from "../lib/types";
import type { NoticeItem, NoticeTone } from "../components/NoticeStack";
import { APP_CHAIN_ID, CONTRACT_ADDRESS, GRID_SIZE } from "../lib/constants";
import { log } from "../lib/logger";

const VALID_TABS: TabId[] = ["hub", "analytics", "rewards", "leaderboards", "whitepaper", "faq"];
const DIRECT_TAB_PATHS: Partial<Record<TabId, string>> = {
  faq: "/faq",
  whitepaper: "/whitepaper",
  leaderboards: "/leaderboards",
};
export const HOT_TILES_STORAGE_KEY = `lore:hot-tiles:v1:${APP_CHAIN_ID}:${CONTRACT_ADDRESS.toLowerCase()}`;
export const ACTIVE_TAB_STORAGE_KEY = "lore:active-tab:v1";
const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

type HotTile = { tileId: number; wins: number };

function parsePositiveSafeInteger(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = BigInt(value);
  if (parsed > MAX_SAFE_INTEGER_BIGINT) return null;
  return Number(parsed);
}

export function normalizeCachedHotTile(item: unknown): HotTile | null {
  if (!item || typeof item !== "object") return null;
  const value = item as Record<string, unknown>;
  const tileId = parsePositiveSafeInteger(value.tileId);
  const wins = parsePositiveSafeInteger(value.wins);
  if (tileId === null || tileId > GRID_SIZE) return null;
  if (wins === null) return null;
  return { tileId, wins };
}

export function readSavedAppShellTab(
  storage: Pick<Storage, "getItem" | "removeItem">,
): TabId | null {
  try {
    const raw = storage.getItem(ACTIVE_TAB_STORAGE_KEY);
    if (raw === null) return null;
    if (VALID_TABS.includes(raw as TabId)) return raw as TabId;
    storage.removeItem(ACTIVE_TAB_STORAGE_KEY);
    return null;
  } catch {
    return null;
  }
}

function loadSavedTab(): TabId | null {
  if (typeof window === "undefined") return null;
  return readSavedAppShellTab(window.localStorage);
}

export function resolveRequestedAppShellTab(
  location: Pick<Location, "pathname" | "hash">,
  savedTab: TabId | null,
): TabId {
  const path = location.pathname.replace(/\/+$/, "") || "/";
  const routeTab = (Object.entries(DIRECT_TAB_PATHS) as Array<[TabId, string]>).find(([, candidate]) => candidate === path)?.[0];
  if (routeTab) return routeTab;
  if (path === "/analytics") return "analytics";
  if (path === "/rewards") return "rewards";
  const hash = location.hash.replace("#", "");
  if (VALID_TABS.includes(hash as TabId)) {
    return hash as TabId;
  }
  return savedTab ?? "hub";
}

function readRequestedTab(): TabId {
  if (typeof window === "undefined") return "hub";
  return resolveRequestedAppShellTab(window.location, loadSavedTab());
}

export function getAppShellTabDestination(tab: TabId): string {
  return DIRECT_TAB_PATHS[tab] ?? (tab === "hub" ? "/" : `/#${tab}`);
}

function saveActiveTab(tab: TabId) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ACTIVE_TAB_STORAGE_KEY, tab);
  } catch {
    // ignore storage failures
  }
}

export function readCachedAppShellHotTiles(
  storage: Pick<Storage, "getItem" | "removeItem">,
): HotTile[] {
  try {
    const raw = storage.getItem(HOT_TILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown[];
    if (!Array.isArray(parsed)) {
      storage.removeItem(HOT_TILES_STORAGE_KEY);
      return [];
    }
    return parsed
      .map(normalizeCachedHotTile)
      .filter((item): item is HotTile => item !== null)
      .slice(0, 5);
  } catch {
    try {
      storage.removeItem(HOT_TILES_STORAGE_KEY);
    } catch {
      // ignore storage failures
    }
    return [];
  }
}

function loadCachedHotTiles(): HotTile[] {
  if (typeof window === "undefined") return [];
  return readCachedAppShellHotTiles(window.localStorage);
}

export function persistAppShellHotTiles(
  storage: Pick<Storage, "removeItem" | "setItem">,
  hotTiles: HotTile[],
): void {
  try {
    if (hotTiles.length === 0) {
      storage.removeItem(HOT_TILES_STORAGE_KEY);
      return;
    }
    storage.setItem(HOT_TILES_STORAGE_KEY, JSON.stringify(hotTiles));
  } catch {
    // ignore storage failures
  }
}

export function createAppMountDiagnostic(
  location: Pick<Location, "pathname">,
  tab: TabId,
  now = new Date(),
) {
  return { path: location.pathname, tab, time: now.toISOString() };
}

export function useAppShellState(initialTab: TabId = "hub") {
  const [activeTab, setActiveTab] = useState<TabId>(initialTab);
  const [chatOpen, setChatOpen] = useState(false);
  const [isPageVisible, setIsPageVisible] = useState(true);
  const [isWalletSettingsOpen, setIsWalletSettingsOpen] = useState(false);
  const [backupGateVersion, setBackupGateVersion] = useState(0);
  const [visibleHotTiles, setVisibleHotTiles] = useState<HotTile[]>([]);
  const [notices, setNotices] = useState<NoticeItem[]>([]);
  const noticeIdRef = useRef(1);
  const noticeTimeoutsRef = useRef<Map<number, number>>(new Map());
  const lastPersistedHotTilesSigRef = useRef<string | null>(null);

  useEffect(() => {
    log.info("App", "mounted", createAppMountDiagnostic(window.location, readRequestedTab()));
    const syncFromHash = () => {
      const next = readRequestedTab();
      setActiveTab((current) => (current === next ? current : next));
      if (next !== "hub") {
        setChatOpen(false);
      }
    };
    window.addEventListener("hashchange", syncFromHash);
    window.addEventListener("popstate", syncFromHash);

    return () => {
      window.removeEventListener("hashchange", syncFromHash);
      window.removeEventListener("popstate", syncFromHash);
    };
  }, []);

  useEffect(() => {
    const noticeTimeouts = noticeTimeoutsRef.current;
    return () => {
      for (const timeoutId of noticeTimeouts.values()) {
        clearTimeout(timeoutId);
      }
      noticeTimeouts.clear();
    };
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibility = () => {
      const visible = document.visibilityState === "visible";
      setIsPageVisible(visible);
      document.documentElement.dataset.pageVisible = visible ? "true" : "false";
    };
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      delete document.documentElement.dataset.pageVisible;
    };
  }, []);

  const handleTabChange = useCallback((tab: TabId) => {
    setActiveTab(tab);
    if (tab !== "hub") {
      setChatOpen(false);
    }
    saveActiveTab(tab);
    const destination = getAppShellTabDestination(tab);
    const currentLocation =
      typeof window !== "undefined" ? `${window.location.pathname}${window.location.hash}` : "";
    if (currentLocation !== destination && typeof history.pushState === "function") {
      history.pushState(null, "", destination);
    } else {
      history.replaceState(null, "", destination);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOpenTabEvent = (event: Event) => {
      const candidate = (event as CustomEvent<TabId>).detail;
      if (VALID_TABS.includes(candidate)) {
        handleTabChange(candidate);
      }
    };
    window.addEventListener("lore:open-tab", handleOpenTabEvent);
    return () => {
      window.removeEventListener("lore:open-tab", handleOpenTabEvent);
    };
  }, [handleTabChange]);

  useLayoutEffect(() => {
    setActiveTab((current) => {
      const next = readRequestedTab();
      return current === next ? current : next;
    });
    const cachedHotTiles = loadCachedHotTiles();
    lastPersistedHotTilesSigRef.current = cachedHotTiles
      .map((item) => `${item.tileId}:${item.wins}`)
      .join(",");
    setVisibleHotTiles(cachedHotTiles);
  }, []);

  const syncHotTiles = useCallback((hotTiles: HotTile[]) => {
    const signature = hotTiles.map((item) => `${item.tileId}:${item.wins}`).join(",");
    if (hotTiles.length === 0) {
      setVisibleHotTiles((current) => (current.length === 0 ? current : []));
      if (lastPersistedHotTilesSigRef.current !== "") {
        lastPersistedHotTilesSigRef.current = "";
        persistAppShellHotTiles(window.localStorage, hotTiles);
      }
      return;
    }
    setVisibleHotTiles((current) => {
      const unchanged =
        current.length === hotTiles.length &&
        current.every((item, index) =>
          item.tileId === hotTiles[index]?.tileId && item.wins === hotTiles[index]?.wins,
        );
      return unchanged ? current : hotTiles;
    });
    if (lastPersistedHotTilesSigRef.current !== signature) {
      lastPersistedHotTilesSigRef.current = signature;
      persistAppShellHotTiles(window.localStorage, hotTiles);
    }
  }, []);

  const dismissNotice = useCallback((id: number) => {
    const timeoutId = noticeTimeoutsRef.current.get(id);
    if (timeoutId) {
      clearTimeout(timeoutId);
      noticeTimeoutsRef.current.delete(id);
    }
    setNotices((current) => current.filter((notice) => notice.id !== id));
  }, []);

  const notify = useCallback((message: string, tone: NoticeTone = "info") => {
    const id = noticeIdRef.current++;
    const timeoutId = window.setTimeout(() => {
      noticeTimeoutsRef.current.delete(id);
      setNotices((current) => current.filter((notice) => notice.id !== id));
    }, tone === "danger" ? 7000 : 5000);
    noticeTimeoutsRef.current.set(id, timeoutId);

    setNotices((current) => {
      const matching = current.filter(
        (item) => item.message === message && item.tone === tone,
      );
      const filtered = current.filter(
        (item) => !(item.message === message && item.tone === tone),
      );
      const evicted = filtered.slice(0, Math.max(0, filtered.length - 1));
      for (const removed of [...matching, ...evicted]) {
        const prevTimeoutId = noticeTimeoutsRef.current.get(removed.id);
        if (prevTimeoutId !== undefined) {
          clearTimeout(prevTimeoutId);
          noticeTimeoutsRef.current.delete(removed.id);
        }
      }
      return [...filtered.slice(-1), { id, message, tone }];
    });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleAchievementUnlocked = (event: Event) => {
      const detail = (event as CustomEvent<{ title?: string; icon?: string }>).detail;
      if (!detail?.title) return;
      notify(`Achievement unlocked: ${detail.title}`, "success");
    };
    window.addEventListener("lore:achievement-unlocked", handleAchievementUnlocked);
    return () => {
      window.removeEventListener("lore:achievement-unlocked", handleAchievementUnlocked);
    };
  }, [notify]);

  const openWalletSettings = useCallback(() => setIsWalletSettingsOpen(true), []);
  const closeWalletSettings = useCallback(() => setIsWalletSettingsOpen(false), []);
  const handleBackupConfirm = useCallback(() => setBackupGateVersion((value) => value + 1), []);

  return useMemo(
    () => ({
      activeTab,
      chatOpen,
      isPageVisible,
      isWalletSettingsOpen,
      backupGateVersion,
      visibleHotTiles,
      notices,
      setChatOpen,
      handleTabChange,
      dismissNotice,
      notify,
      syncHotTiles,
      openWalletSettings,
      closeWalletSettings,
      handleBackupConfirm,
    }),
    [
      activeTab,
      chatOpen,
      isPageVisible,
      isWalletSettingsOpen,
      backupGateVersion,
      visibleHotTiles,
      notices,
      setChatOpen,
      handleTabChange,
      dismissNotice,
      notify,
      syncHotTiles,
      openWalletSettings,
      closeWalletSettings,
      handleBackupConfirm,
    ],
  );
}

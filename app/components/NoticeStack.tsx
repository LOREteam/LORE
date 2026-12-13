"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type NoticeTone = "info" | "success" | "warning" | "danger";

export interface NoticeItem {
  id: number;
  message: string;
  tone: NoticeTone;
}

const toneMap: Record<
  NoticeTone,
  {
    borderClass: string;
    inlayClass: string;
    sealClass: string;
    progressClass: string;
    label: string;
  }
> = {
  info: {
    borderClass: "border-[#2f6880]/85",
    inlayClass:
      "bg-gradient-to-b from-[#67e8f9] via-[#06b6d4] to-[#155e75] shadow-[0_0_10px_rgba(34,211,238,0.4)]",
    sealClass: "border-[#367894]/75 bg-[#13242d] text-[#bae6fd]",
    progressClass: "bg-gradient-to-r from-[#06b6d4]/90 via-[#67e8f9]/95 to-[#06b6d4]/35",
    label: "Info",
  },
  success: {
    borderClass: "border-[#2b6e55]/85",
    inlayClass:
      "bg-gradient-to-b from-[#6ee7b7] via-[#10b981] to-[#065f46] shadow-[0_0_10px_rgba(16,185,129,0.4)]",
    sealClass: "border-[#317f62]/75 bg-[#122820] text-[#a7f3d0]",
    progressClass: "bg-gradient-to-r from-[#10b981]/90 via-[#6ee7b7]/95 to-[#10b981]/35",
    label: "Success",
  },
  warning: {
    borderClass: "border-[#855c2b]/85",
    inlayClass:
      "bg-gradient-to-b from-[#fde68a] via-[#d97706] to-[#78350f] shadow-[0_0_10px_rgba(245,158,11,0.4)]",
    sealClass: "border-[#966830]/75 bg-[#2a1f12] text-[#fde68a]",
    progressClass: "bg-gradient-to-r from-[#d97706]/90 via-[#fde68a]/95 to-[#d97706]/35",
    label: "Warning",
  },
  danger: {
    borderClass: "border-[#7c353b]/85",
    inlayClass:
      "bg-gradient-to-b from-[#fca5a5] via-[#dc2626] to-[#7f1d1d] shadow-[0_0_10px_rgba(239,68,68,0.45)]",
    sealClass: "border-[#8f3d44]/75 bg-[#2b1518] text-[#fecdd3]",
    progressClass: "bg-gradient-to-r from-[#dc2626]/90 via-[#fca5a5]/95 to-[#dc2626]/35",
    label: "Error",
  },
};

function renderToneIcon(tone: NoticeTone) {
  switch (tone) {
    case "danger":
      return (
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" className="shrink-0">
          <path
            d="M6 0.9L11.1 6L6 11.1L0.9 6L6 0.9Z"
            fill="rgba(220,38,38,0.26)"
            stroke="#fca5a5"
            strokeWidth="1.15"
            strokeLinejoin="round"
          />
          <path d="M6 3.5V6.5" stroke="#fff1f2" strokeWidth="1.35" strokeLinecap="round" />
          <circle cx="6" cy="8.45" r="0.7" fill="#fff1f2" />
        </svg>
      );
    case "warning":
      return (
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" className="shrink-0">
          <path
            d="M6 1.1L10.9 9.85C11.12 10.25 10.83 10.75 10.37 10.75H1.63C1.17 10.75 0.88 10.25 1.1 9.85L6 1.1Z"
            fill="rgba(217,119,6,0.28)"
            stroke="#fcd34d"
            strokeWidth="1.15"
            strokeLinejoin="round"
          />
          <path d="M6 4.4V7.05" stroke="#fef3c7" strokeWidth="1.35" strokeLinecap="round" />
          <circle cx="6" cy="8.85" r="0.68" fill="#fef3c7" />
        </svg>
      );
    case "success":
      return (
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" className="shrink-0">
          <path
            d="M6 0.95L10.45 3.45V8.55L6 11.05L1.55 8.55V3.45L6 0.95Z"
            fill="rgba(16,185,129,0.26)"
            stroke="#6ee7b7"
            strokeWidth="1.15"
            strokeLinejoin="round"
          />
          <path
            d="M3.85 6.1L5.3 7.55L8.25 4.55"
            stroke="#ecfdf5"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "info":
      return (
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" className="shrink-0">
          <path
            d="M6 0.9L10.35 3.6L8.95 10.65H3.05L1.65 3.6L6 0.9Z"
            fill="rgba(6,182,212,0.25)"
            stroke="#67e8f9"
            strokeWidth="1.15"
            strokeLinejoin="round"
          />
          <circle cx="6" cy="3.85" r="0.7" fill="#e0f2fe" />
          <path d="M6 5.6V8.65" stroke="#e0f2fe" strokeWidth="1.35" strokeLinecap="round" />
        </svg>
      );
  }
}

const DEFAULT_NOTICE_DURATION_MS: Record<NoticeTone, number> = {
  info: 5_000,
  success: 5_000,
  warning: 5_000,
  danger: 7_000,
};

const MIN_RESUME_REMAINING_MS = 350;
const MAX_RETAINED_NOTICES = 4;

const EXPLORER_TX_URL_RE = /(https:\/\/(?:sepolia\.)?lineascan\.build\/tx\/0x[0-9a-fA-F]{64})/;

function renderNoticeMessage(message: string) {
  const match = message.match(EXPLORER_TX_URL_RE);
  if (!match) return message;
  const url = match[1];
  const cleanedText = message
    .replace(url, "")
    .replace(/\s*\(\s*\)\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return (
    <>
      {cleanedText}
      {cleanedText ? " " : ""}
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-0.5 rounded-xs font-semibold text-[#f0cf88] underline decoration-[#f0cf88]/60 underline-offset-2 transition-colors hover:text-[#fff3d1] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#e2c286]"
      >
        View on Lineascan ↗
      </a>
    </>
  );
}

interface NoticeTimerEntry {
  remainingMs: number;
  startedAt: number | null;
  timeoutId: ReturnType<typeof setTimeout> | null;
  dismissed: boolean;
}

interface NoticeStackProps {
  notices: NoticeItem[];
  onDismiss: (id: number) => void;
}

export const NoticeStack = React.memo(function NoticeStack({
  notices,
  onDismiss,
}: NoticeStackProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isDocumentHidden, setIsDocumentHidden] = useState(() =>
    typeof document !== "undefined" ? Boolean(document.hidden) : false,
  );
  const [heldNotices, setHeldNotices] = useState<NoticeItem[]>([]);

  const timersRef = useRef<Map<number, NoticeTimerEntry>>(new Map());
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const isPaused = isHovered || isFocused || isDocumentHidden;
  const isPausedRef = useRef(isPaused);
  isPausedRef.current = isPaused;

  useEffect(() => {
    if (typeof document === "undefined") return;
    const handleVisibilityChange = () => {
      setIsDocumentHidden(Boolean(document.hidden));
    };
    handleVisibilityChange();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const entry of timers.values()) {
        if (entry.timeoutId !== null) {
          clearTimeout(entry.timeoutId);
        }
      }
      timers.clear();
    };
  }, []);

  // Retain active notices when paused so upstream timeouts do not hide toasts mid-hover or while hidden.
  useEffect(() => {
    if (!isPaused) return;
    setHeldNotices((prev) => {
      const incomingIds = new Set(notices.map((item) => item.id));
      const incomingSignatures = new Set(notices.map((item) => `${item.tone}:${item.message}`));
      const mergedById = new Map<number, NoticeItem>();
      for (const item of prev) {
        const supersededByDuplicate =
          !incomingIds.has(item.id) && incomingSignatures.has(`${item.tone}:${item.message}`);
        if (!supersededByDuplicate && !timersRef.current.get(item.id)?.dismissed) {
          mergedById.set(item.id, item);
        }
      }
      for (const item of notices) {
        if (!timersRef.current.get(item.id)?.dismissed) {
          mergedById.set(item.id, item);
        }
      }
      const next = [...mergedById.values()].slice(-MAX_RETAINED_NOTICES);
      const unchanged =
        next.length === prev.length &&
        next.every(
          (item, index) =>
            item.id === prev[index]?.id &&
            item.message === prev[index]?.message &&
            item.tone === prev[index]?.tone,
        );
      return unchanged ? prev : next;
    });
  }, [isPaused, notices]);

  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<number>>(() => new Set());

  const visibleNotices = useMemo(() => {
    if (heldNotices.length === 0) {
      if (dismissedIds.size === 0) return notices;
      return notices.filter((item) => !dismissedIds.has(item.id));
    }
    const incomingIds = new Set(notices.map((item) => item.id));
    const incomingSignatures = new Set(notices.map((item) => `${item.tone}:${item.message}`));
    const byId = new Map<number, NoticeItem>();
    for (const item of heldNotices) {
      const supersededByDuplicate =
        !incomingIds.has(item.id) && incomingSignatures.has(`${item.tone}:${item.message}`);
      if (!supersededByDuplicate && !dismissedIds.has(item.id)) {
        byId.set(item.id, item);
      }
    }
    for (const item of notices) {
      if (!dismissedIds.has(item.id)) {
        byId.set(item.id, item);
      }
    }
    return [...byId.values()].slice(-MAX_RETAINED_NOTICES);
  }, [dismissedIds, heldNotices, notices]);

  useEffect(() => {
    if (visibleNotices.length === 0) {
      setIsHovered(false);
      setIsFocused(false);
    }
  }, [visibleNotices.length]);

  useEffect(() => {
    const timers = timersRef.current;
    const visibleIds = new Set(visibleNotices.map((item) => item.id));

    for (const [id, entry] of timers.entries()) {
      if (!visibleIds.has(id)) {
        if (entry.timeoutId !== null) {
          clearTimeout(entry.timeoutId);
        }
        timers.delete(id);
      }
    }

    for (const notice of visibleNotices) {
      if (!timers.has(notice.id)) {
        timers.set(notice.id, {
          remainingMs: DEFAULT_NOTICE_DURATION_MS[notice.tone],
          startedAt: null,
          timeoutId: null,
          dismissed: false,
        });
      }
    }

    const now = Date.now();
    if (isPaused) {
      for (const entry of timers.values()) {
        if (entry.timeoutId !== null) {
          clearTimeout(entry.timeoutId);
          entry.timeoutId = null;
        }
        if (entry.startedAt !== null) {
          const elapsed = Math.max(0, now - entry.startedAt);
          entry.remainingMs = Math.max(MIN_RESUME_REMAINING_MS, entry.remainingMs - elapsed);
          entry.startedAt = null;
        }
      }
      return;
    }

    for (const notice of visibleNotices) {
      const entry = timers.get(notice.id);
      if (!entry || entry.dismissed || entry.timeoutId !== null) continue;
      const delayMs = Math.max(MIN_RESUME_REMAINING_MS, entry.remainingMs);
      entry.startedAt = now;
      entry.timeoutId = setTimeout(() => {
        const current = timers.get(notice.id);
        if (current) {
          current.timeoutId = null;
          current.startedAt = null;
        }
        timers.delete(notice.id);
        setHeldNotices((prev) =>
          prev.some((item) => item.id === notice.id)
            ? prev.filter((item) => item.id !== notice.id)
            : prev,
        );
        onDismissRef.current(notice.id);
      }, delayMs);
    }
  }, [isPaused, visibleNotices]);

  const handleDismiss = useCallback((id: number) => {
    const entry = timersRef.current.get(id);
    if (entry) {
      if (entry.timeoutId !== null) {
        clearTimeout(entry.timeoutId);
        entry.timeoutId = null;
      }
      entry.dismissed = true;
      timersRef.current.delete(id);
    }
    setDismissedIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      if (next.size > 64) {
        const oldest = next.values().next().value;
        if (oldest !== undefined) next.delete(oldest);
      }
      return next;
    });
    setHeldNotices((prev) =>
      prev.some((item) => item.id === id) ? prev.filter((item) => item.id !== id) : prev,
    );
    onDismissRef.current(id);
  }, []);

  const handleMouseEnter = useCallback(() => {
    setIsHovered(true);
  }, []);

  const handleMouseLeave = useCallback(() => {
    setIsHovered(false);
  }, []);

  const handleFocusCapture = useCallback(() => {
    setIsFocused(true);
  }, []);

  const handleBlurCapture = useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    const nextFocused = event.relatedTarget as Node | null;
    if (!nextFocused || !event.currentTarget.contains(nextFocused)) {
      setIsFocused(false);
    }
  }, []);

  if (visibleNotices.length === 0) return null;

  const stackNode = (
    <div
      aria-label="Notifications"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
      className="pointer-events-none no-scrollbar fixed top-[max(0.625rem,calc(env(safe-area-inset-top,0px)_+_0.5rem))] left-1/2 z-[400] flex max-h-[36dvh] w-[min(26rem,calc(100vw-1.25rem))] -translate-x-1/2 flex-col items-center gap-1.5 overflow-y-auto px-1"
    >
      {visibleNotices.map((notice) => {
        const tone = toneMap[notice.tone];
        return (
          <div
            key={notice.id}
            role={notice.tone === "danger" ? "alert" : "status"}
            aria-live={notice.tone === "danger" ? "assertive" : "polite"}
            aria-atomic="true"
            className={`animate-row-enter pointer-events-auto relative w-full shrink-0 overflow-hidden rounded-[11px] border bg-[linear-gradient(180deg,rgba(33,36,43,0.985)_0%,rgba(20,22,27,0.992)_100%)] shadow-[0_12px_28px_rgba(0,0,0,0.82),inset_0_1px_0_rgba(255,255,255,0.09),inset_0_-1px_0_rgba(0,0,0,0.7)] ${tone.borderClass}`}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-white/16 via-white/8 to-transparent"
            />
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0 left-0 w-[3px] ${tone.inlayClass}`}
            />
            <div className="flex items-center gap-2 py-1.5 pl-3.5 pr-1">
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <span
                  className={`inline-flex h-[22px] shrink-0 items-center gap-1 rounded-[6px] border px-1.5 text-[11px] leading-none font-bold tracking-[0.02em] shadow-[inset_0_1px_2px_rgba(0,0,0,0.65)] ${tone.sealClass}`}
                >
                  {renderToneIcon(notice.tone)}
                  <span>{tone.label}</span>
                </span>
                <p className="min-w-0 flex-1 py-0.5 text-[13px] leading-[18px] font-medium text-[#f3ece1] [text-shadow:0_1px_2px_rgba(0,0,0,0.85)] break-words">
                  {renderNoticeMessage(notice.message)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleDismiss(notice.id)}
                className="group -my-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[#afa699] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e2c286]"
                aria-label="Dismiss notice"
              >
                <span
                  aria-hidden="true"
                  className="flex h-7 w-7 items-center justify-center rounded-[7px] border border-[#3d424d]/85 bg-[#17191e]/95 text-[#afa699] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-[background-color,border-color,color,transform] duration-150 group-hover:border-[#656c7a] group-hover:bg-[#242830] group-hover:text-[#f5efe6] group-active:scale-95"
                >
                  <svg
                    aria-hidden="true"
                    width="12"
                    height="12"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                  >
                    <line x1="4.25" y1="4.25" x2="11.75" y2="11.75" />
                    <line x1="11.75" y1="4.25" x2="4.25" y2="11.75" />
                  </svg>
                </span>
              </button>
            </div>
            <span
              aria-hidden="true"
              className={`lore-notice-countdown pointer-events-none absolute right-0 bottom-0 left-[3px] h-[2px] origin-left motion-reduce:hidden ${tone.progressClass}`}
              style={{
                animation: `lore-notice-countdown ${DEFAULT_NOTICE_DURATION_MS[notice.tone]}ms linear forwards`,
                animationPlayState: isPaused ? "paused" : "running",
              }}
            />
          </div>
        );
      })}
    </div>
  );

  if (
    typeof document !== "undefined" &&
    typeof HTMLElement !== "undefined" &&
    document.body instanceof HTMLElement
  ) {
    return createPortal(stackNode, document.body);
  }
  return stackNode;
});

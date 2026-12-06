"use client";

import React from "react";

export const CHAT_PANEL_ID = "lore-chat-panel";

interface ChatToggleButtonProps {
  open: boolean;
  unread: number;
  onToggle: () => void;
}

export function ChatToggleButton({ open, unread, onToggle }: ChatToggleButtonProps) {
  const ariaLabel = open ? "Close chat" : "Open chat";
  const titleLabel = open ? "Close chat" : "Open chat";

  return (
    <button
      type="button"
      onClick={onToggle}
      className={`relative flex h-11 w-11 lg:h-10 lg:w-10 shrink-0 items-center justify-center rounded-xl border transition-colors duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d0c10] ${
        open
          ? "border-purple-400/60 bg-[#261a36] text-purple-100 hover:border-purple-300/80 hover:bg-[#312147]"
          : "border-[#f3ece1]/16 bg-[#1b1821] text-[#cbbda9] hover:border-[#f3ece1]/32 hover:bg-[#25212d] hover:text-[#f3ece1]"
      }`}
      aria-label={ariaLabel}
      aria-controls={CHAT_PANEL_ID}
      aria-expanded={open}
      title={titleLabel}
    >
      {open ? (
        <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 16 16" fill="none">
          <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 19 18" fill="none">
          <path
            d="M1.5 2.75C1.5 1.784 2.284 1 3.25 1h12.5C16.716 1 17.5 1.784 17.5 2.75v8.5c0 .966-.784 1.75-1.75 1.75H11l-1.5 2.5L8 13H3.25C2.284 13 1.5 12.216 1.5 11.25v-8.5z"
            fill="currentColor"
          />
          <circle cx="6.25" cy="7" r="1.15" fill="#1b1821" />
          <circle cx="9.5" cy="7" r="1.15" fill="#1b1821" />
          <circle cx="12.75" cy="7" r="1.15" fill="#1b1821" />
        </svg>
      )}

      {!open && unread > 0 && (
        <>
          <span className="sr-only">{unread} unread messages</span>
          <span aria-hidden="true" className="lore-nums tabular-nums absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full border border-[#151116] bg-emerald-500 px-1.5 text-xs font-black leading-none text-[#061f16] shadow-sm">
            {unread > 99 ? "99+" : unread}
          </span>
        </>
      )}
    </button>
  );
}

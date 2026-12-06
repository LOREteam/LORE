"use client";

import React from "react";
import dynamic from "next/dynamic";
import type { ChatQuickBetProps } from "./chat/ChatWindow";

const LazyChatWidget = dynamic(() => import("./chat/ChatWidget").then((mod) => mod.ChatWidget), {
  loading: () => (
    <button
      type="button"
      className="flex h-11 w-11 lg:h-10 lg:w-10 shrink-0 items-center justify-center rounded-xl border border-[#454a54]/50 bg-[#1f2227] text-[#cbbda9]"
      aria-label="Open chat"
      title="Open chat"
      disabled
    >
      <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 19 18" fill="none">
        <path
          d="M1.5 2.75C1.5 1.784 2.284 1 3.25 1h12.5C16.716 1 17.5 1.784 17.5 2.75v8.5c0 .966-.784 1.75-1.75 1.75H11l-1.5 2.5L8 13H3.25C2.284 13 1.5 12.216 1.5 11.25v-8.5z"
          fill="currentColor"
          opacity="0.85"
        />
      </svg>
    </button>
  ),
});

interface FloatingActionsProps {
  walletAddress: string | null;
  onChatOpenChange: (open: boolean) => void;
  chatOpen?: boolean;
  quickBet?: ChatQuickBetProps;
}

export const FloatingActions = React.memo(function FloatingActions({ walletAddress, onChatOpenChange, chatOpen = false, quickBet }: FloatingActionsProps) {
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const handleSetChatOpen = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (typeof detail === "boolean") {
        onChatOpenChange(detail);
      }
    };
    window.addEventListener("lore:set-chat-open", handleSetChatOpen);
    return () => {
      window.removeEventListener("lore:set-chat-open", handleSetChatOpen);
    };
  }, [onChatOpenChange]);

  return (
    <div
      className="mobile-hud-chat fixed right-2 z-[200] sm:right-4"
      data-chat-open={chatOpen ? "true" : "false"}
    >
      <div className="hud-dock flex items-center gap-1.5 rounded-none border-0 bg-transparent p-0 lg:rounded-2xl lg:border lg:p-1.5">
        <a
          href="https://x.com/Linea_Ore"
          target="_blank"
          rel="noopener noreferrer"
          className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#454a54]/50 bg-[#1f2227] text-[#cbbda9] transition-colors duration-150 hover:border-[#68707e]/80 hover:bg-[#2a2e35] hover:text-[#f3ece1] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 lg:flex"
          title="X (Twitter) @Linea_Ore"
          aria-label="Linea Ore on X"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
          </svg>
        </a>
        <a
          href="https://github.com/LOREteam/LORE"
          target="_blank"
          rel="noopener noreferrer"
          className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#454a54]/50 bg-[#1f2227] text-[#cbbda9] transition-colors duration-150 hover:border-[#68707e]/80 hover:bg-[#2a2e35] hover:text-[#f3ece1] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80 lg:flex"
          title="LORE on GitHub"
          aria-label="LORE on GitHub"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 .5C5.65.5.5 5.8.5 12.33c0 5.23 3.3 9.67 7.88 11.23.58.11.79-.26.79-.58 0-.29-.01-1.23-.02-2.23-3.2.71-3.88-1.39-3.88-1.39-.52-1.37-1.28-1.73-1.28-1.73-1.05-.74.08-.73.08-.73 1.16.08 1.78 1.22 1.78 1.22 1.03 1.82 2.69 1.29 3.35.99.1-.77.4-1.29.72-1.59-2.55-.3-5.23-1.31-5.23-5.81 0-1.28.44-2.33 1.17-3.15-.12-.3-.51-1.52.11-3.17 0 0 .95-.31 3.12 1.2a10.48 10.48 0 0 1 5.68 0c2.16-1.51 3.11-1.2 3.11-1.2.62 1.65.23 2.87.12 3.17.73.82 1.17 1.87 1.17 3.15 0 4.51-2.69 5.51-5.25 5.81.42.37.78 1.08.78 2.19 0 1.58-.01 2.86-.01 3.25 0 .32.2.7.8.58a11.87 11.87 0 0 0 7.87-11.23C23.5 5.8 18.35.5 12 .5Z" />
          </svg>
        </a>
        <LazyChatWidget walletAddress={walletAddress} onOpenChange={onChatOpenChange} open={chatOpen} quickBet={quickBet} />
      </div>
    </div>
  );
});

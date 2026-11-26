"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import type { ChatProfile } from "../../hooks/useChatProfile";
import type { ChatMessage } from "../../lib/chatMessages";
import { CHAT_RATE_LIMIT_MS } from "../../lib/chatRateLimit";
import { ChatMessageRow } from "./ChatMessage";
import { ChatProfileModal } from "./ChatProfileModal";
import { emptyStates } from "../../lib/loreTexts";
import { LoreText } from "../LoreText";
import { isOwnChatMessageSender } from "../../lib/chatWalletRuntime";

const CHAT_VERIFY_FAILED = "Verification failed. Try again or refresh the page.";
const CHAT_VERIFY_ERROR = "Verification error. Try again or refresh the page.";
export const CHAT_PANEL_ID = "lore-chat-panel";

export async function resolveChatVerificationError(
  onEnsureAuth: () => Promise<boolean>,
): Promise<string | null> {
  try {
    return await onEnsureAuth() ? null : CHAT_VERIFY_FAILED;
  } catch {
    return CHAT_VERIFY_ERROR;
  }
}

interface ChatToggleButtonProps {
  open: boolean;
  unread: number;
  onToggle: () => void;
}

export function ChatToggleButton({ open, unread, onToggle }: ChatToggleButtonProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-violet-300/18 bg-violet-600 shadow-lg shadow-violet-500/20 transition-all duration-200 hover:-translate-y-0.5 hover:bg-violet-500 hover:shadow-violet-500/28 active:translate-y-0 active:scale-95 focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#070712]"
      aria-label={open ? "Close chat" : "Open chat"}
      aria-controls={CHAT_PANEL_ID}
      aria-expanded={open}
      title={open ? "Close chat" : "Open chat"}
    >
      {open ? (
        <svg aria-hidden="true" className="h-3.5 w-3.5 sm:h-4 sm:w-4" viewBox="0 0 16 16" fill="none">
          <path d="M4 4l8 8M12 4l-8 8" stroke="white" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <svg aria-hidden="true" className="h-3.5 w-3.5 sm:h-4 sm:w-4" viewBox="0 0 19 18" fill="none">
          <path
            d="M1.5 2.75C1.5 1.784 2.284 1 3.25 1h12.5C16.716 1 17.5 1.784 17.5 2.75v8.5c0 .966-.784 1.75-1.75 1.75H11l-1.5 2.5L8 13H3.25C2.284 13 1.5 12.216 1.5 11.25v-8.5z"
            fill="white"
            opacity="0.95"
          />
          <circle cx="6.25" cy="7" r="1.15" fill="#0a0a1c" />
          <circle cx="9.5" cy="7" r="1.15" fill="#0a0a1c" />
          <circle cx="12.75" cy="7" r="1.15" fill="#0a0a1c" />
        </svg>
      )}

      {!open && unread > 0 && (
        <span className="absolute -right-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-red-500 px-1 text-[8px] font-bold text-white sm:h-4.5 sm:min-w-4.5 sm:text-[10px]">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </button>
  );
}

interface Props {
  messages: ChatMessage[];
  walletAddress: string | null;
  profile: ChatProfile;
  displayName: string;
  connected: boolean;
  authReady: boolean;
  onEnsureAuth: () => Promise<boolean>;
  sendCooldownRemainingMs: number;
  isSending: boolean;
  onSend: (text: string, name: string | null, avatar: string | null) => Promise<boolean>;
  onUpdateProfile: (updates: Partial<ChatProfile>) => void;
  onClose: () => void;
  variant?: "embedded" | "floating";
}

export const ChatWindow = React.memo(function ChatWindow({
  messages,
  walletAddress,
  profile,
  displayName,
  connected,
  authReady,
  onEnsureAuth,
  sendCooldownRemainingMs,
  isSending,
  onSend,
  onUpdateProfile,
  onClose,
  variant = "embedded",
}: Props) {
  const [input, setInput] = useState("");
  const [showProfile, setShowProfile] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [isDesktopViewport, setIsDesktopViewport] = useState(false);
  const [desktopFloatingStyle, setDesktopFloatingStyle] = useState<React.CSSProperties | null>(null);
  const [embeddedDesktopHeight, setEmbeddedDesktopHeight] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const scrollToBottom = useCallback(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    if (stickToBottom.current) scrollToBottom();
  }, [messages, scrollToBottom]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const updateViewport = () => {
      setIsDesktopViewport(window.innerWidth >= 900);
    };
    updateViewport();
    window.addEventListener("resize", updateViewport);
    return () => {
      window.removeEventListener("resize", updateViewport);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !isDesktopViewport) return;
    if (variant !== "floating") return;

    let frameId = 0;
    const fallbackStyle = {
      width: "22rem",
      height: "min(27rem, calc(100dvh - 11rem))",
      right: "0.75rem",
      bottom: "4.5rem",
    } satisfies React.CSSProperties;

    const measureFloatingRect = () => {
      const dock = document.querySelector(".hud-dock");
      if (!(dock instanceof HTMLElement)) {
        setDesktopFloatingStyle(fallbackStyle);
        return;
      }

      const dockRect = dock.getBoundingClientRect();
      const betPanel = document.getElementById("bet-panel");
      const betPanelRect = betPanel instanceof HTMLElement ? betPanel.getBoundingClientRect() : null;
      const dockGapPx = 8;
      const nextBottom = Math.max(window.innerHeight - dockRect.top + dockGapPx, 12);
      const maxAvailableHeight = Math.max(dockRect.top - 24, 280);
      const targetHeight = betPanelRect && betPanelRect.width > 0
        ? Math.min(500, Math.max(dockRect.top - betPanelRect.top - dockGapPx, 320), maxAvailableHeight)
        : Math.min(440, maxAvailableHeight);
      const targetRight = Math.max(window.innerWidth - dockRect.right, 12);
      const rightColumnSpan = betPanelRect && betPanelRect.width > 0
        ? Math.round(dockRect.right - betPanelRect.left)
        : 0;
      const targetWidthPx = rightColumnSpan > 0
        ? Math.min(352, Math.max(rightColumnSpan, 208))
        : null;
      setDesktopFloatingStyle({
        height: `${targetHeight}px`,
        right: `${targetRight}px`,
        width: targetWidthPx ? `${targetWidthPx}px` : "clamp(17.5rem, 21vw, 21.5rem)",
        bottom: `${nextBottom}px`,
      });
    };

    const scheduleMeasure = () => {
      window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(measureFloatingRect);
    };

    const walletCard = document.getElementById("header-wallet-card");
    const dock = document.querySelector(".hud-dock");
    const betPanel = document.getElementById("bet-panel");
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            scheduleMeasure();
          });

    if (walletCard instanceof HTMLElement) resizeObserver?.observe(walletCard);
    if (dock instanceof HTMLElement) resizeObserver?.observe(dock);
    if (betPanel instanceof HTMLElement) resizeObserver?.observe(betPanel);
    measureFloatingRect();
    window.addEventListener("resize", scheduleMeasure);
    return () => {
      window.cancelAnimationFrame(frameId);
      resizeObserver?.disconnect();
      window.removeEventListener("resize", scheduleMeasure);
    };
  }, [isDesktopViewport, variant]);

  useEffect(() => {
    if (typeof window === "undefined" || !isDesktopViewport) return;
    if (variant !== "embedded") return;

    let frameId = 0;
    const dockGapPx = 4;

    const measureEmbeddedHeight = () => {
      const node = rootRef.current;
      const dock = document.querySelector(".hud-dock");
      if (!(node instanceof HTMLElement) || !(dock instanceof HTMLElement)) {
        setEmbeddedDesktopHeight(null);
        return;
      }

      const rootRect = node.getBoundingClientRect();
      const dockRect = dock.getBoundingClientRect();
      const nextHeight = Math.max(dockRect.top - rootRect.top - dockGapPx, 360);
      setEmbeddedDesktopHeight(`${nextHeight}px`);
    };

    const scheduleMeasure = () => {
      window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(measureEmbeddedHeight);
    };

    const dock = document.querySelector(".hud-dock");
    const parent = rootRef.current?.parentElement ?? null;
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            scheduleMeasure();
          });

    if (dock instanceof HTMLElement) resizeObserver?.observe(dock);
    if (parent instanceof HTMLElement) resizeObserver?.observe(parent);
    measureEmbeddedHeight();
    window.addEventListener("resize", scheduleMeasure);
    return () => {
      window.cancelAnimationFrame(frameId);
      resizeObserver?.disconnect();
      window.removeEventListener("resize", scheduleMeasure);
    };
  }, [isDesktopViewport, variant]);

  const handleScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  }, []);

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if (!text) return;
    setInput("");
    const sent = await onSend(text, profile.name, profile.customAvatar ?? profile.avatar);
    if (!sent) setInput(text);
  }, [input, onSend, profile]);

  const handleOpenProfile = useCallback(() => {
    setShowProfile(true);
  }, []);

  const handleCloseProfile = useCallback(() => {
    setShowProfile(false);
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        void handleSend();
      }
    },
    [handleSend],
  );

  const sendLocked = sendCooldownRemainingMs > 0;
  const sendCooldownSeconds = Math.max(1, Math.ceil(sendCooldownRemainingMs / 1000));
  const sendButtonTitle = sendLocked
    ? `Message cooldown active (${sendCooldownSeconds}s)`
    : isSending
      ? "Sending message"
      : "Send message";
  const sendCooldownCircumference = 2 * Math.PI * 18;
  const containerShadowClass =
    variant === "floating"
      ? "shadow-[0_24px_72px_rgba(2,6,23,0.5)]"
      : "shadow-[inset_0_1px_0_rgba(255,255,255,0.02)]";

  return (
    <div
      id={CHAT_PANEL_ID}
      ref={rootRef}
      className={`flex flex-col overflow-hidden rounded-xl border border-violet-500/22 bg-[#090914]/97 ${containerShadowClass} backdrop-blur-xl animate-slide-up ${
        variant === "embedded"
          ? "max-[899px]:h-full max-[899px]:min-h-141 max-[899px]:pb-27 min-[900px]:h-[calc(100dvh-17rem)] min-[900px]:min-h-90"
          : "fixed z-210"
      }`}
      style={
        variant === "floating"
          ? isDesktopViewport
            ? desktopFloatingStyle ?? {
                width: "clamp(17.5rem, 21vw, 21.5rem)",
                height: "min(27.5rem, calc(100dvh - 11rem))",
                right: "1rem",
                bottom: "4.5rem",
              }
            : {
                left: "0.5rem",
                right: "0.5rem",
                width: "auto",
                maxWidth: "24rem",
                marginLeft: "auto",
                height: "min(30rem, calc(100dvh - 10.5rem))",
                bottom: "max(4.6rem, calc(env(safe-area-inset-bottom, 0px) + 4.45rem))",
              }
          : variant === "embedded" && isDesktopViewport && embeddedDesktopHeight
            ? { height: embeddedDesktopHeight }
            : undefined
      }
    >
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-x-5 top-0 h-px bg-linear-to-r from-transparent via-violet-400/35 to-transparent" />
      </div>

      <div className="relative flex items-center gap-2 border-b border-violet-500/14 px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-[1rem] font-semibold tracking-[-0.02em] text-slate-100">Chat</span>
            <span
              aria-hidden="true"
              className={`h-2.5 w-2.5 rounded-full ${connected ? "bg-emerald-400 shadow-[0_0_14px_rgba(52,211,153,0.7)]" : "bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.55)]"}`}
              title={connected ? "Connected" : "Connecting..."}
            />
            <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
              {connected ? "Chat connected" : "Chat connecting"}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="chat-profile-open"
            onClick={handleOpenProfile}
            aria-label="Profile"
            title="Profile"
            className="flex h-10 w-10 max-[899px]:h-11 max-[899px]:w-11 shrink-0 items-center justify-center rounded-xl border border-transparent text-slate-500 transition-all duration-200 hover:border-violet-500/20 hover:bg-white/4 hover:text-violet-300"
          >
            <svg aria-hidden="true" width="17" height="17" viewBox="0 0 17 17" fill="none">
              <circle cx="8.5" cy="5.5" r="2.9" fill="currentColor" opacity="0.85" />
              <path
                d="M2.5 15.5c0-3.038 2.686-5.5 6-5.5s6 2.462 6 5.5"
                stroke="currentColor"
                strokeWidth="1.55"
                strokeLinecap="round"
                fill="none"
              />
            </svg>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat panel"
            title="Close chat"
            className="flex h-10 w-10 max-[899px]:h-11 max-[899px]:w-11 shrink-0 items-center justify-center rounded-xl border border-transparent text-slate-500 transition-all duration-200 hover:border-violet-500/20 hover:bg-white/4 hover:text-slate-200"
          >
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={listRef} onScroll={handleScroll} className="no-scrollbar flex-1 overflow-y-auto px-2 py-2.5">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-10 text-center italic">
              <div className="space-y-2 text-sm leading-relaxed text-slate-600">
                <div><LoreText items={emptyStates.chat} /></div>
                <div className="text-slate-700"><LoreText items={emptyStates.chatSub} /></div>
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <ChatMessageRow key={msg.id} message={msg} isOwn={isOwnChatMessageSender(msg.sender, walletAddress)} />
            ))
          )}
        </div>

        <div className="border-t border-violet-500/14 px-3 pb-2.5 pt-2">
          {walletAddress ? (
            authReady ? (
              <div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    maxLength={280}
                    placeholder={`Message as ${displayName}`}
                    aria-label="Chat message"
                    className="h-11 min-w-0 flex-1 rounded-xl border border-violet-500/14 bg-[#1a1a30] px-4 text-[15px] text-slate-100 placeholder:text-slate-500 shadow-[inset_0_1px_0_rgba(255,255,255,0.02)] focus:outline-none focus:border-violet-500/38"
                  />
                  <button
                    type="button"
                    data-testid="chat-send-action"
                    onClick={() => {
                      void handleSend();
                    }}
                    disabled={!input.trim() || sendLocked || isSending}
                    aria-label={sendButtonTitle}
                    className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-violet-600 text-white transition-all duration-200 hover:bg-violet-500 active:scale-95 disabled:pointer-events-none disabled:opacity-55"
                    title={sendButtonTitle}
                  >
                  {(sendLocked || isSending) && (
                    <svg
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-0 h-full w-full -rotate-90 ${isSending && !sendLocked ? "animate-spin" : ""}`}
                      viewBox="0 0 44 44"
                      fill="none"
                    >
                      <circle cx="22" cy="22" r="18" stroke="rgba(255,255,255,0.16)" strokeWidth="2.5" />
                      <circle
                        cx="22"
                        cy="22"
                        r="18"
                        className={sendLocked ? "chat-send-cooldown-ring" : ""}
                        stroke="rgba(216,180,254,0.95)"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeDasharray={sendCooldownCircumference}
                        strokeDashoffset={sendLocked ? 0 : sendCooldownCircumference * 0.72}
                        style={{ animationDuration: sendLocked ? `${CHAT_RATE_LIMIT_MS}ms` : undefined }}
                      />
                    </svg>
                  )}
                  <svg
                    aria-hidden="true"
                    className={`relative z-10 transition-opacity ${sendLocked || isSending ? "opacity-75" : "opacity-100"}`}
                    width="17"
                    height="17"
                    viewBox="0 0 17 17"
                    fill="none"
                  >
                    <path
                      d="M2 2.5L15 8.5L2 14.5V10L10.5 8.5L2 7V2.5Z"
                      fill="currentColor"
                      stroke="currentColor"
                      strokeWidth="0.6"
                      strokeLinejoin="round"
                    />
                  </svg>
                  </button>
                </div>
                <div aria-live="polite" className="h-4 pt-1 text-right text-[10px] font-semibold uppercase tracking-wider text-violet-200/65">
                  {sendLocked ? `Cooldown ${sendCooldownSeconds}s` : "\u00A0"}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setVerifyError(null);
                    void resolveChatVerificationError(onEnsureAuth).then(setVerifyError);
                  }}
                  className="h-11 w-full rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-violet-500"
                >
                  Verify wallet to chat
                </button>
                {verifyError && (
                  <p className="text-center text-[11px] text-red-400/80">{verifyError}</p>
                )}
              </div>
            )
          ) : (
            <div className="flex h-11 items-center justify-center rounded-xl border border-dashed border-violet-500/14 bg-[#161627] px-2.5 text-[12px] whitespace-nowrap text-slate-500">
              Connect wallet to chat
            </div>
          )}
        </div>
      </div>

      {showProfile && (
        <ChatProfileModal
          profile={profile}
          walletAddress={walletAddress}
          onSave={onUpdateProfile}
          onClose={handleCloseProfile}
        />
      )}
    </div>
  );
});

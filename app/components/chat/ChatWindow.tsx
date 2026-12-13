"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { m } from "motion/react";
import type { ChatProfile } from "../../hooks/useChatProfile";
import { useDialogFocusTrap } from "../../hooks/useDialogFocusTrap";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import type { ChatMessage } from "../../lib/chatMessages";
import { CHAT_RATE_LIMIT_MS } from "../../lib/chatRateLimit";
import { ChatMessageRow } from "./ChatMessage";
import { emptyStates } from "../../lib/loreTexts";
import { LoreText } from "../LoreText";

const ChatProfileModal = dynamic(
  () => import("./ChatProfileModal").then((mod) => mod.ChatProfileModal),
  { ssr: false },
);
import { isOwnChatMessageSender } from "../../lib/chatWalletRuntime";
import { requestWalletLogin } from "../../lib/walletLoginRequest";
import { cn } from "../../lib/cn";
import type { TabId } from "../../lib/types";
import { useManualBetForm, type ManualBetFormState } from "../../hooks/useManualBetForm";
import {
  BTN_STONE_PRIMARY_SRC,
  PARCHMENT_BET_CHAT_SRC,
  StoneConsoleBackdrop,
  deriveManualMiningAction,
  deriveWalletCta,
  pickColdestTiles,
  pickRandomTiles,
  scaleManualBetAmount,
  type BetPanelTileView,
} from "../BetPanel";
import { UiButton } from "../ui/UiButton";
import { UiIconButton } from "../ui/UiIconButton";
import { UiInput } from "../ui/UiInput";
import { uiTokens } from "../ui/tokens";
import { UI_ASSETS } from "../../../config/uiAssets";
import { RasterLayer } from "../ui/RasterAsset";

import { CHAT_PANEL_ID, ChatToggleButton } from "./ChatToggleButton";

const CHAT_VERIFY_FAILED = "Verification failed. Try again or refresh the page.";
const CHAT_VERIFY_ERROR = "Verification error. Try again or refresh the page.";
const CHAT_SEND_FAILED = "Could not send message. Check your connection and try again.";
const CHAT_SEND_COOLDOWN_ERROR = "Sending too fast. Wait a moment and try again.";
export { CHAT_PANEL_ID, ChatToggleButton };

export async function resolveChatVerificationError(
  onEnsureAuth: () => Promise<boolean>,
): Promise<string | null> {
  try {
    return await onEnsureAuth() ? null : CHAT_VERIFY_FAILED;
  } catch {
    return CHAT_VERIFY_ERROR;
  }
}

export interface ChatQuickBetProps {
  activeTab?: TabId;
  onGoToHub?: () => void;
  selectedTilesCount: number;
  manualBetForm?: ManualBetFormState;
  formattedBalance?: string | null;
  tokenBalanceWei?: bigint | null;
  alreadyBetInCurrentRound?: boolean;
  demoMode?: boolean;
  handleManualMineWithGuard: (betAmountStr: string) => Promise<void>;
  onQuickPickTiles: (tileIds: number[]) => void;
  tileViewData?: readonly BetPanelTileView[];
  isPending: boolean;
  isRevealing: boolean;
  isAutoMining: boolean;
  liveStateReady: boolean;
  coldBootDefaults: boolean;
  walletAuthenticated: boolean;
  walletConnected: boolean;
  embeddedWalletSyncing: boolean;
  walletSetupCreating: boolean;
  readOnlyReason?: string | null;
  onCreateEmbeddedWallet: () => Promise<void>;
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
  sendError?: string | null;
  onSend: (text: string, name: string | null, avatar: string | null) => Promise<boolean>;
  onUpdateProfile: (updates: Partial<ChatProfile>) => void;
  onClose: () => void;
  variant?: "embedded" | "floating";
  quickBet?: ChatQuickBetProps;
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
  sendError: externalSendError = null,
  onSend,
  onUpdateProfile,
  onClose,
  variant = "embedded",
  quickBet,
}: Props) {
  const { reducedMotion } = useReducedMotion();
  const [input, setInput] = useState("");
  const [showProfile, setShowProfile] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [localSendError, setLocalSendError] = useState<string | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [isDesktopViewport, setIsDesktopViewport] = useState(false);
  const [mobileKeyboardInset, setMobileKeyboardInset] = useState(0);
  const [desktopFloatingStyle, setDesktopFloatingStyle] = useState<React.CSSProperties | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const stickToBottom = useRef(true);
  const effectiveSendError = externalSendError ?? localSendError;

  const handleClosePanel = useCallback(() => {
    const previousFocus = previousFocusRef.current;
    onClose();
    if (variant === "floating" && previousFocus?.isConnected) {
      window.requestAnimationFrame(() => {
        previousFocus.focus();
      });
    }
  }, [onClose, variant]);

  useEffect(() => {
    if (variant !== "floating" || typeof document === "undefined") return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [variant]);

  const scrollToBottom = useCallback(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    if (stickToBottom.current) {
      setShowJumpToLatest(false);
      scrollToBottom();
    }
  }, [messages, scrollToBottom]);

  const isMobileModalDialog = variant === "floating" && !isDesktopViewport && !showProfile;
  const dialogTrapRef = useDialogFocusTrap<HTMLDivElement>(isMobileModalDialog, handleClosePanel);
  const setChatRootNode = useCallback(
    (node: HTMLDivElement | null) => {
      rootRef.current = node;
      dialogTrapRef.current = node;
    },
    [dialogTrapRef],
  );

  useEffect(() => {
    if (variant !== "floating" || !isDesktopViewport || showProfile) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      handleClosePanel();
    };
    window.addEventListener("keydown", handleEscape);
    return () => {
      window.removeEventListener("keydown", handleEscape);
    };
  }, [handleClosePanel, isDesktopViewport, showProfile, variant]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const updateViewport = () => {
      const desktop = window.innerWidth >= 900;
      setIsDesktopViewport(desktop);
      if (desktop || !window.visualViewport) {
        setMobileKeyboardInset(0);
        return;
      }
      const vv = window.visualViewport;
      const inset = Math.max(0, Math.round(window.innerHeight - (vv.height + vv.offsetTop)));
      setMobileKeyboardInset(inset > 80 ? inset : 0);
    };
    updateViewport();
    window.addEventListener("resize", updateViewport);
    window.visualViewport?.addEventListener("resize", updateViewport);
    window.visualViewport?.addEventListener("scroll", updateViewport);
    return () => {
      window.removeEventListener("resize", updateViewport);
      window.visualViewport?.removeEventListener("resize", updateViewport);
      window.visualViewport?.removeEventListener("scroll", updateViewport);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !isDesktopViewport) return;
    if (variant !== "floating") return;

    let frameId = 0;
    const fallbackStyle = {
      width: "min(25.5rem, calc(100vw - 2rem))",
      height: "min(38rem, calc(100dvh - 7rem))",
      right: "1rem",
      bottom: "4.6rem",
    } satisfies React.CSSProperties;

    const measureFloatingRect = () => {
      const dock = document.querySelector(".mobile-hud-chat") ?? document.querySelector(".hud-dock");
      if (!(dock instanceof HTMLElement)) {
        setDesktopFloatingStyle(fallbackStyle);
        return;
      }

      const dockRect = dock.getBoundingClientRect();
      const betPanel = document.getElementById("bet-panel");
      const betPanelRect = betPanel instanceof HTMLElement ? betPanel.getBoundingClientRect() : null;
      const demoBanner = document.querySelector('[data-testid="demo-mode-banner"]');
      const demoBannerRect = demoBanner instanceof HTMLElement ? demoBanner.getBoundingClientRect() : null;
      const dockGapPx = 8;
      const nextBottom = Math.max(window.innerHeight - dockRect.top + dockGapPx, 12);
      const maxAvailableHeight = Math.max(dockRect.top - dockGapPx - 20, 280);
      const targetRight = Math.max(window.innerWidth - dockRect.right, 12);
      const hasBetPanel = Boolean(betPanelRect && betPanelRect.width > 0 && betPanelRect.height > 0);
      const railBottom = Math.max(
        hasBetPanel && betPanelRect ? betPanelRect.bottom : 0,
        demoBannerRect && demoBannerRect.height > 0 ? demoBannerRect.bottom : 0,
      );
      const topGapPx = 10;
      const spaceBelowRail = railBottom > 0 ? Math.floor(dockRect.top - dockGapPx - railBottom - topGapPx) : 0;

      if (hasBetPanel && betPanelRect && spaceBelowRail >= 384) {
        setDesktopFloatingStyle({
          height: `${Math.min(608, spaceBelowRail)}px`,
          left: `${betPanelRect.left}px`,
          width: `${betPanelRect.width}px`,
          bottom: `${nextBottom}px`,
        });
        return;
      }

      const popoverHeight = Math.min(608, maxAvailableHeight);
      setDesktopFloatingStyle({
        height: `${popoverHeight}px`,
        right: `${targetRight}px`,
        width: hasBetPanel && betPanelRect
          ? `${Math.max(352, Math.round(betPanelRect.width))}px`
          : "min(25.5rem, calc(100vw - 2rem))",
        bottom: `${nextBottom}px`,
      });
    };

    const scheduleMeasure = () => {
      if (frameId !== 0) return;
      frameId = window.requestAnimationFrame(() => {
        frameId = 0;
        measureFloatingRect();
      });
    };

    const walletCard = document.getElementById("header-wallet-card");
    const dock = document.querySelector(".mobile-hud-chat") ?? document.querySelector(".hud-dock");
    const betPanel = document.getElementById("bet-panel");
    const demoBannerNode = document.querySelector('[data-testid="demo-mode-banner"]');
    const sidebar = document.getElementById("lore-sidebar");
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            scheduleMeasure();
          });

    if (walletCard instanceof HTMLElement) resizeObserver?.observe(walletCard);
    if (dock instanceof HTMLElement) resizeObserver?.observe(dock);
    if (betPanel instanceof HTMLElement) resizeObserver?.observe(betPanel);
    if (demoBannerNode instanceof HTMLElement) resizeObserver?.observe(demoBannerNode);
    if (sidebar instanceof HTMLElement) resizeObserver?.observe(sidebar);
    measureFloatingRect();
    const midTimer = window.setTimeout(scheduleMeasure, 240);
    const settleTimer = window.setTimeout(scheduleMeasure, 540);
    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("scroll", scheduleMeasure, { passive: true });
    return () => {
      window.clearTimeout(midTimer);
      window.clearTimeout(settleTimer);
      if (frameId !== 0) window.cancelAnimationFrame(frameId);
      resizeObserver?.disconnect();
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("scroll", scheduleMeasure);
    };
  }, [isDesktopViewport, variant]);

  const scrollRafRef = useRef(0);
  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== 0) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = 0;
      }
    };
  }, []);

  const handleScroll = useCallback(() => {
    if (scrollRafRef.current !== 0) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      const el = listRef.current;
      if (!el) return;
      const isAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      if (stickToBottom.current !== isAtBottom) {
        stickToBottom.current = isAtBottom;
        setShowJumpToLatest(!isAtBottom);
      }
    });
  }, []);

  const handleJumpToLatest = useCallback(() => {
    stickToBottom.current = true;
    setShowJumpToLatest(false);
    scrollToBottom();
  }, [scrollToBottom]);

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if (!text) return;
    if (sendCooldownRemainingMs > 0) {
      setLocalSendError(CHAT_SEND_COOLDOWN_ERROR);
      return;
    }
    setLocalSendError(null);
    setInput("");
    try {
      const sent = await onSend(text, profile.name, profile.customAvatar ?? profile.avatar);
      if (!sent) {
        setInput(text);
        setLocalSendError(CHAT_SEND_FAILED);
      }
    } catch {
      setInput(text);
      setLocalSendError(CHAT_SEND_FAILED);
    }
  }, [input, onSend, profile, sendCooldownRemainingMs]);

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
        if (e.nativeEvent.isComposing || e.keyCode === 229) {
          return;
        }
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

  const chatConsoleBody = (
    <div className="relative z-10 flex min-h-0 flex-1 flex-col gap-1.5">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#454a54]/60 bg-[#121418]/96 p-1.5 shadow-[inset_0_2px_8px_rgba(0,0,0,0.85),0_4px_10px_rgba(0,0,0,0.42)]">
        <div className="flex items-center gap-1.5 border-b border-[#454a54]/45 px-2 py-0.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="lore-display lore-stone-text text-xs font-bold uppercase tracking-[0.05em]">
              Miner Chat
            </span>
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${connected ? "bg-emerald-400" : "bg-amber-400"}`}
              title={connected ? "Connected" : "Connecting..."}
            />
            <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
              {connected ? "Chat connected" : "Chat connecting"}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-0.5">
          <UiIconButton
            data-testid="chat-profile-open"
            onClick={handleOpenProfile}
            aria-label="Profile"
            title="Profile"
            variant="subtle"
            size="md"
            className="h-11 w-11 min-h-11 min-w-11 text-[#dfd4c3] hover:bg-[#2a2e35]/80 hover:text-amber-200"
          >
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 17 17" fill="none">
              <circle cx="8.5" cy="5.5" r="2.9" fill="currentColor" opacity="0.85" />
              <path
                d="M2.5 15.5c0-3.038 2.686-5.5 6-5.5s6 2.462 6 5.5"
                stroke="currentColor"
                strokeWidth="1.55"
                strokeLinecap="round"
                fill="none"
              />
            </svg>
          </UiIconButton>
          <UiIconButton
            onClick={handleClosePanel}
            aria-label="Close chat panel"
            title="Close chat"
            variant="subtle"
            size="md"
            className="h-11 w-11 min-h-11 min-w-11 text-[#dfd4c3] hover:bg-[#2a2e35]/80 hover:text-[#fff8ec]"
          >
            <svg aria-hidden="true" width="12" height="12" viewBox="0 0 14 14" fill="none">
              <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </UiIconButton>
        </div>
      </div>

      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          <div ref={listRef} onScroll={handleScroll} className="no-scrollbar h-full overflow-x-hidden overflow-y-auto px-2 py-1">
            {messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-2 text-center italic">
                <div className="space-y-0.5 text-xs leading-tight text-[#dfd4c3]">
                  <div className="line-clamp-1"><LoreText items={emptyStates.chat} /></div>
                  <div className="line-clamp-1 text-xs text-[#cbbda9]"><LoreText items={emptyStates.chatSub} /></div>
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <ChatMessageRow key={msg.id} message={msg} isOwn={isOwnChatMessageSender(msg.sender, walletAddress)} />
              ))
            )}
          </div>

          {showJumpToLatest && messages.length > 0 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex justify-center px-2">
              <button
                type="button"
                onClick={handleJumpToLatest}
                className={`lore-pressable touch-manipulation select-none pointer-events-auto inline-flex max-[899px]:min-h-11 min-h-8 items-center gap-1 rounded-full border border-[#454a54]/65 bg-[#1f2227]/96 px-3.5 py-1 text-xs font-semibold text-[#f3ece1] shadow-lg shadow-black/60 transition-colors hover:border-amber-300/60 hover:bg-[#2a2e35] ${uiTokens.focusRing}`}
              >
                <svg aria-hidden="true" className="h-3 w-3" viewBox="0 0 12 12" fill="none">
                  <path d="M6 2.5v7M2.5 6.5L6 10l3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Jump to latest
              </button>
            </div>
          )}
        </div>

        <div className="rounded-b-lg border-t border-[#454a54]/50 bg-[#171a20]/80 px-2 py-1.5">
          {walletAddress ? (
            authReady ? (
              <div>
                <div className="flex items-center gap-1.5">
                  <UiInput
                    type="text"
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value);
                      if (localSendError) setLocalSendError(null);
                    }}
                    onKeyDown={handleKeyDown}
                    maxLength={280}
                    placeholder={`Message as ${displayName}`}
                    aria-label="Chat message"
                    wrapperClassName="min-w-0 flex-1"
                    className="h-11 min-[900px]:h-8 border-[#454a54]/55 bg-[#111317] px-2.5 text-[13px] text-[#f3ece1] placeholder:text-[#9ca3af]"
                  />
                  <UiButton
                    type="button"
                    variant="primary"
                    size="sm"
                    data-testid="chat-send-action"
                    onClick={() => {
                      void handleSend();
                    }}
                    disabled={!input.trim() || sendLocked || isSending}
                    aria-label={sendButtonTitle}
                    className={`relative h-11 w-11 min-[900px]:h-8 min-[900px]:w-8 shrink-0 overflow-hidden p-0 ${sendLocked ? "disabled:opacity-90" : ""}`}
                    title={sendButtonTitle}
                  >
                  {(sendLocked || isSending) && (
                    <svg
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-0 h-full w-full -rotate-90 ${isSending && !sendLocked ? "animate-spin" : ""}`}
                      viewBox="0 0 44 44"
                      fill="none"
                    >
                      <circle cx="22" cy="22" r="18" stroke="rgba(255,255,255,0.2)" strokeWidth="3.2" />
                      <circle
                        cx="22"
                        cy="22"
                        r="18"
                        className={sendLocked ? "chat-send-cooldown-ring" : ""}
                        stroke="#67e8f9"
                        strokeWidth="3.2"
                        strokeLinecap="round"
                        strokeDasharray={sendCooldownCircumference}
                        strokeDashoffset={sendLocked ? 0 : sendCooldownCircumference * 0.72}
                        style={{ animationDuration: sendLocked ? `${CHAT_RATE_LIMIT_MS}ms` : undefined }}
                      />
                    </svg>
                  )}
                  <svg
                    aria-hidden="true"
                    className={`relative z-10 transition-opacity ${sendLocked || isSending ? "opacity-65" : "opacity-100"}`}
                    width="15"
                    height="15"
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
                  </UiButton>
                </div>
                <div
                  aria-live="polite"
                  className={
                    input.length >= 200
                      ? "flex items-center justify-end gap-2 pt-1 text-xs font-semibold"
                      : "sr-only"
                  }
                >
                  <span className="sr-only">
                    {sendLocked ? `Cooldown ${sendCooldownSeconds}s` : ""}
                  </span>
                  {input.length >= 200 && (
                    <span className={`lore-nums tabular-nums ${input.length >= 260 ? "text-amber-200" : "text-[#cbbda9]"}`}>
                      {input.length}/280
                    </span>
                  )}
                </div>
                {effectiveSendError && (
                  <p role="alert" className="pt-1 text-xs font-medium leading-snug text-rose-200">
                    {effectiveSendError}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <UiButton
                  type="button"
                  variant="primary"
                  size="sm"
                  fullWidth
                  onClick={() => {
                    setVerifyError(null);
                    void resolveChatVerificationError(onEnsureAuth).then(setVerifyError);
                  }}
                  className="h-11 min-[900px]:h-8 text-xs"
                >
                  Verify wallet to chat
                </UiButton>
                {verifyError && (
                  <p role="alert" className="text-center text-xs text-rose-200">{verifyError}</p>
                )}
              </div>
            )
          ) : (
            <UiButton
              type="button"
              variant="secondary"
              size="sm"
              fullWidth
              onClick={requestWalletLogin}
              className="h-11 min-[900px]:h-8 border-dashed text-xs"
            >
              Connect wallet to chat
            </UiButton>
          )}
        </div>

      </div>
      </div>

      {quickBet && (
        <div className="flex shrink-0 flex-col pt-0.5">
          <ChatQuickBetRow quickBet={quickBet} />
        </div>
      )}
    </div>
  );

  return (
    <m.div
      id={CHAT_PANEL_ID}
      ref={setChatRootNode}
      role={variant === "floating" ? "dialog" : "region"}
      aria-modal={variant === "floating" ? (!isDesktopViewport ? "true" : "false") : undefined}
      aria-label="Miner Chat"
      tabIndex={variant === "floating" ? -1 : undefined}
      initial={variant === "floating" && !reducedMotion ? { opacity: 0, y: 12, scale: 0.97 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={reducedMotion ? { duration: 0 } : { duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
      className={`flex w-full min-w-0 max-w-full box-border flex-col ${
        variant === "embedded"
          ? "relative h-full max-h-full min-h-0 flex-1 overflow-visible border-0 bg-transparent shadow-none"
          : "ui-stone-console fixed z-[260] origin-bottom-right overflow-visible border-0 bg-transparent p-0"
      }`}
      style={
        variant === "floating"
          ? isDesktopViewport
            ? desktopFloatingStyle ?? {
                width: "min(25.5rem, calc(100vw - 2rem))",
                height: "min(38rem, calc(100dvh - 7rem))",
                right: "1rem",
                bottom: "4.6rem",
              }
            : {
                width: "min(25.5rem, calc(100vw - 1rem))",
                right: "0.5rem",
                left: "auto",
                height:
                  mobileKeyboardInset > 0
                    ? `min(34rem, calc(100dvh - ${mobileKeyboardInset}px - 1.5rem))`
                    : "min(34rem, calc(100dvh - 9.5rem))",
                bottom:
                  mobileKeyboardInset > 0
                    ? `${mobileKeyboardInset + 8}px`
                    : "max(4.6rem, calc(env(safe-area-inset-bottom, 0px) + 4.45rem))",
              }
          : undefined
      }
    >
      {variant === "floating" && (
        <StoneConsoleBackdrop
          mode="chat"
          src={PARCHMENT_BET_CHAT_SRC}
          fallbackSrc={UI_ASSETS.betPanel.parchmentBet}
          className="drop-shadow-[0_16px_28px_rgba(0,0,0,0.85)]"
        />
      )}
      {variant === "floating" ? (
        <div className="relative z-10 flex h-full w-full min-h-0 flex-1 flex-col px-[1.35rem] pt-[1.1rem] pb-[1.15rem]">
          {chatConsoleBody}
        </div>
      ) : (
        chatConsoleBody
      )}

      {showProfile && (
        <ChatProfileModal
          profile={profile}
          walletAddress={walletAddress}
          onSave={onUpdateProfile}
          onClose={handleCloseProfile}
        />
      )}
    </m.div>
  );
});

const CHIP_BTN_BASE_CLASS =
  `lore-pressable lore-nums touch-manipulation select-none relative inline-flex min-h-11 min-[900px]:min-h-0 min-[900px]:h-7 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[#454a54]/55 bg-[#1f2227]/95 px-2 min-[900px]:px-1.5 text-xs min-[900px]:text-[11px] font-bold leading-none text-[#f3ece1] hover:border-[#68707e]/80 hover:bg-[#2a2e35] hover:brightness-110 disabled:pointer-events-none disabled:opacity-45 ${uiTokens.focusRing}`;

const ChatQuickBetRow = React.memo(function ChatQuickBetRow({
  quickBet,
}: {
  quickBet: ChatQuickBetProps;
}) {
  const internalForm = useManualBetForm({
    formattedBalance: quickBet.formattedBalance ?? null,
    balanceWei: quickBet.tokenBalanceWei ?? null,
    walletConnected: quickBet.walletConnected,
    liveStateReady: quickBet.liveStateReady,
    readOnlyReason: quickBet.readOnlyReason ?? null,
    alreadyBetInCurrentRound: quickBet.alreadyBetInCurrentRound ?? false,
    selectedTilesCount: quickBet.selectedTilesCount,
    isPending: quickBet.isPending,
    isRevealing: quickBet.isRevealing,
    isAutoMining: quickBet.isAutoMining,
    demoMode: quickBet.demoMode ?? false,
  });
  const form = quickBet.manualBetForm ?? internalForm;
  const quickActionInFlightRef = useRef(false);

  const isSecondaryTab = Boolean(quickBet.activeTab && quickBet.activeTab !== "hub");
  const showContextualPicks = isSecondaryTab && quickBet.selectedTilesCount === 0;

  const manualAction = deriveManualMiningAction({
    coldBootDefaults: quickBet.coldBootDefaults,
    isDisabled: form.isDisabled,
    isPending: quickBet.isPending,
    liveStateReady: quickBet.liveStateReady,
    readOnlyReason: quickBet.readOnlyReason,
    selectedTilesCount: quickBet.selectedTilesCount,
    walletAuthenticated: quickBet.walletAuthenticated,
    walletConnected: quickBet.walletConnected,
    embeddedWalletSyncing: quickBet.embeddedWalletSyncing,
    walletSetupCreating: quickBet.walletSetupCreating,
  });
  const walletCta = deriveWalletCta({
    walletConnected: quickBet.walletConnected,
    walletAuthenticated: quickBet.walletAuthenticated,
    embeddedWalletSyncing: quickBet.embeddedWalletSyncing,
    walletSetupCreating: quickBet.walletSetupCreating,
  });

  const betInputDisabled = Boolean(quickBet.readOnlyReason) || quickBet.isPending || quickBet.isAutoMining;
  const quickPickDisabled =
    Boolean(quickBet.readOnlyReason) ||
    !quickBet.liveStateReady ||
    quickBet.isPending ||
    quickBet.isRevealing ||
    quickBet.isAutoMining;
  const isPrimaryActionable = !manualAction.disabled && manualAction.variant === "primary";

  const compactActionLabel = quickBet.isPending
    ? "..."
    : quickBet.readOnlyReason
      ? "Paused"
      : walletCta === "login"
        ? "Log in"
        : walletCta === "create"
          ? "Setup"
          : walletCta === "creating" || walletCta === "syncing" || (!quickBet.liveStateReady && !quickBet.coldBootDefaults)
            ? "Sync"
            : quickBet.selectedTilesCount > 0
              ? "Bet"
              : "Pick";

  const actionTitle = manualAction.disabled
    ? (form.disabledReason ?? manualAction.label)
    : quickBet.selectedTilesCount > 0
      ? `Bet on ${quickBet.selectedTilesCount} ${quickBet.selectedTilesCount === 1 ? "tile" : "tiles"} (${form.totalBetDisplay} LINEA total)`
      : manualAction.label;

  const handleQuickBetClick = () => {
    if (walletCta === "login") {
      requestWalletLogin();
      return;
    }
    if (walletCta === "create") {
      if (!quickBet.walletSetupCreating) {
        void quickBet.onCreateEmbeddedWallet();
      }
      return;
    }
    if (walletCta === "ready" && !manualAction.disabled && !quickActionInFlightRef.current) {
      quickActionInFlightRef.current = true;
      void quickBet.handleManualMineWithGuard(form.betAmount).finally(() => {
        quickActionInFlightRef.current = false;
      });
    }
  };

  return (
    <div
      data-testid="chat-quick-bet-dock"
      className="relative flex min-w-0 shrink-0 items-center gap-1.5 rounded-xl border border-[#8c6d42]/55 bg-[linear-gradient(180deg,rgba(40,32,24,0.97)_0%,rgba(22,18,15,0.99)_100%)] px-2.5 py-2 shadow-[0_6px_14px_rgba(0,0,0,0.62),inset_0_1px_0_rgba(251,191,36,0.22)]"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-3 top-0 h-px bg-gradient-to-r from-transparent via-amber-300/60 to-transparent"
      />
      <div className="relative min-w-[4.4rem] flex-1">
        <input
          type="text"
          inputMode="decimal"
          aria-label="Quick bet amount per tile"
          aria-invalid={form.betAmountError ? true : undefined}
          title={
            form.betAmountError ??
            (form.manualInsufficient
              ? `Need ${form.totalBetDisplay} LINEA (top up ${form.lineaDeficitDisplay} LINEA)`
              : "Quick bet stake per tile (LINEA)")
          }
          value={form.betAmount}
          onChange={(e) => form.setBetAmount(e.target.value.slice(0, 20))}
          disabled={betInputDisabled}
          maxLength={20}
          className={cn(
            "console-input lore-nums h-11 min-[900px]:h-7 w-full min-w-0 box-border rounded-md border pl-2 pr-11 text-xs font-bold text-[#f3ece1] shadow-[inset_0_1px_4px_rgba(0,0,0,0.82)] transition-colors disabled:cursor-not-allowed disabled:opacity-55",
            uiTokens.focusRing,
            form.betAmountError || form.manualInsufficient
              ? "border-red-400/60 focus:border-red-300"
              : "border-[#454a54]/55 focus:border-[#78808f]",
          )}
        />
        <span
          aria-hidden="true"
          className="lore-display pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] font-bold tracking-[0.04em] text-amber-300/90"
        >
          LINEA
        </span>
      </div>

      {showContextualPicks ? (
        <>
          <button
            type="button"
            data-testid="chat-quick-pick-1"
            disabled={quickPickDisabled}
            onClick={() => quickBet.onQuickPickTiles(pickRandomTiles(1))}
            title="Pick 1 random tile"
            className={CHIP_BTN_BASE_CLASS}
          >
            <RasterLayer src={UI_ASSETS.betPanel.btnChip} fit="fill" />
            <span className="lore-stone-text relative z-10">1 rnd</span>
          </button>
          <button
            type="button"
            data-testid="chat-quick-pick-3"
            disabled={quickPickDisabled}
            onClick={() => quickBet.onQuickPickTiles(pickRandomTiles(3))}
            title="Pick 3 random tiles"
            className={CHIP_BTN_BASE_CLASS}
          >
            <RasterLayer src={UI_ASSETS.betPanel.btnChip} fit="fill" />
            <span className="lore-stone-text relative z-10">3 rnd</span>
          </button>
          <button
            type="button"
            data-testid="chat-quick-pick-cold-5"
            disabled={quickPickDisabled}
            onClick={() => quickBet.onQuickPickTiles(pickColdestTiles(quickBet.tileViewData, 5))}
            title="Pick the 5 lowest-pool tiles"
            className={CHIP_BTN_BASE_CLASS}
          >
            <RasterLayer src={UI_ASSETS.betPanel.btnChip} fit="fill" />
            <span className="lore-stone-text relative z-10">Cold 5</span>
          </button>
          {quickBet.onGoToHub && (
            <button
              type="button"
              data-testid="chat-quick-bet-hub"
              onClick={quickBet.onGoToHub}
              title="Open Mining Hub 5×5 grid"
              className={CHIP_BTN_BASE_CLASS}
            >
              <RasterLayer src={UI_ASSETS.betPanel.btnChip} fit="fill" />
              <span className="lore-stone-text relative z-10 text-amber-200">Hub &#8599;</span>
            </button>
          )}
        </>
      ) : (
        <>
          <button
            type="button"
            disabled={betInputDisabled}
            onClick={() => form.setBetAmount(scaleManualBetAmount(form.betAmount, 0.5))}
            title="Halve stake per tile"
            className={CHIP_BTN_BASE_CLASS}
          >
            <RasterLayer src={UI_ASSETS.betPanel.btnChip} fit="fill" />
            <span className="lore-stone-text relative z-10">0.5&times;</span>
          </button>
          <button
            type="button"
            disabled={betInputDisabled}
            onClick={() => form.setBetAmount(scaleManualBetAmount(form.betAmount, 2))}
            title="Double stake per tile"
            className={CHIP_BTN_BASE_CLASS}
          >
            <RasterLayer src={UI_ASSETS.betPanel.btnChip} fit="fill" />
            <span className="lore-stone-text relative z-10">2&times;</span>
          </button>
          <button
            type="button"
            data-testid="chat-quick-bet-clear"
            disabled={quickPickDisabled || quickBet.selectedTilesCount === 0}
            onClick={() => quickBet.onQuickPickTiles([])}
            aria-label={
              quickBet.selectedTilesCount > 0
                ? `Clear ${quickBet.selectedTilesCount} selected tiles`
                : "No tiles selected"
            }
            title={
              quickBet.selectedTilesCount > 0
                ? `${quickBet.selectedTilesCount} selected (${form.totalBetDisplay} LINEA) — click to clear`
                : "Select tiles on the 5×5 grid"
            }
            className={CHIP_BTN_BASE_CLASS}
          >
            <RasterLayer src={UI_ASSETS.betPanel.btnChip} fit="fill" />
            <span className="lore-stone-text relative z-10">
              {quickBet.selectedTilesCount > 0 ? `${quickBet.selectedTilesCount}t \u00b7 \u2715` : "0t"}
            </span>
          </button>
          <button
            type="button"
            data-testid="chat-quick-bet-action"
            disabled={manualAction.disabled}
            onClick={handleQuickBetClick}
            title={actionTitle}
            aria-label={actionTitle}
            className={cn(
              "lore-display lore-pressable touch-manipulation select-none relative inline-flex min-h-11 min-[900px]:min-h-0 min-[900px]:h-7 shrink-0 items-center justify-center overflow-visible rounded-md border-0 bg-transparent px-3 min-[900px]:px-2.5 text-xs min-[900px]:text-[11px] font-bold uppercase tracking-[0.04em] drop-shadow-[0_2px_6px_rgba(0,0,0,0.6)] transition-[filter,transform] disabled:cursor-not-allowed disabled:opacity-65",
              uiTokens.focusRing,
              isPrimaryActionable
                ? "text-[#fff9ef] hover:brightness-112"
                : "text-[#cbbda9]",
            )}
          >
            <RasterLayer
              src={isPrimaryActionable ? BTN_STONE_PRIMARY_SRC : UI_ASSETS.betPanel.btnStone}
              fallbackSrc={UI_ASSETS.betPanel.btnStone}
              fit="fill"
            />
            <span className="lore-stone-text relative z-10 flex items-center gap-1">
              {quickBet.isPending && (
                <svg className="h-3 w-3 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
              )}
              <span>{compactActionLabel}</span>
            </span>
          </button>
          {isSecondaryTab && quickBet.onGoToHub && (
            <button
              type="button"
              data-testid="chat-quick-bet-hub"
              onClick={quickBet.onGoToHub}
              title="Open Mining Hub 5×5 grid"
              className={CHIP_BTN_BASE_CLASS}
            >
              <RasterLayer src={UI_ASSETS.betPanel.btnChip} fit="fill" />
              <span className="lore-stone-text relative z-10 text-amber-200">Hub &#8599;</span>
            </button>
          )}
        </>
      )}
    </div>
  );
});

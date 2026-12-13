"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  normalizeChatMessageAvatar,
  normalizeChatMessages,
  sortChatMessagesAsc,
  type ChatMessage,
} from "../lib/chatMessages";
import { getChatPollDelayMs } from "../lib/chatPollDelay";
import { CHAT_RATE_LIMIT_MS, parseChatRetryAfterMs } from "../lib/chatRateLimit";
import {
  CHAT_MESSAGES_LIMIT as MESSAGES_LIMIT,
  createChatSendCooldown,
  createOptimisticMessageId,
  getChatSendCooldownRemaining,
  persistChatMessageCache,
  readChatMessageCache,
  warnChatNetworkOnce as applyChatNetworkWarning,
} from "../lib/chatRuntimePolicy";
import { normalizeChatAuthAddress } from "../lib/chatAuth";
import { reconcileChatSendAttempt } from "../lib/chatSendState";
import { fetchWithTimeout } from "../lib/fetchWithTimeout";
import { log } from "../lib/logger";
import { readJsonResponse } from "../lib/readJsonResponse";
import { readWalletChatBadge } from "../components/analytics/analyticsAchievements";
import { type ChatAuthControls, useChatAuth } from "./useChatAuth";

export type { ChatMessage } from "../lib/chatMessages";

export { CHAT_RATE_LIMIT_MS } from "../lib/chatRateLimit";

const MAX_TEXT_LENGTH = 280;

class ChatRateLimitError extends Error {
  readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.name = "ChatRateLimitError";
    this.retryAfterMs = retryAfterMs;
  }
}

function areMessagesEqual(a: ChatMessage[], b: ChatMessage[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (
      left.id !== right.id ||
      left.text !== right.text ||
      left.sender !== right.sender ||
      left.senderName !== right.senderName ||
      left.senderAvatar !== right.senderAvatar ||
      (left.senderBadgeId ?? null) !== (right.senderBadgeId ?? null) ||
      left.timestamp !== right.timestamp
    ) {
      return false;
    }
  }
  return true;
}

function isNetworkFetchError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return msg.includes("failed to fetch") || msg.includes("networkerror") || msg.includes("network request failed");
}

function isChatAuthError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return msg.includes("http 401") || msg.includes("chat auth required");
}

function isChatRateLimitError(err: unknown): err is ChatRateLimitError {
  return err instanceof ChatRateLimitError;
}

function warnChatNetworkOnce(tag: string, ref: { current: number }, err: unknown): boolean {
  return applyChatNetworkWarning(tag, ref, err, Date.now(), (scope, warningTag, error) => {
    log.warn(scope, warningTag, error);
  });
}

function loadCachedMessages(): ChatMessage[] {
  if (typeof localStorage === "undefined") return [];
  return readChatMessageCache(localStorage);
}

function saveCachedMessages(messages: ChatMessage[]) {
  if (typeof localStorage === "undefined") return;
  persistChatMessageCache(localStorage, messages);
}

async function fetchMessages(signal?: AbortSignal): Promise<ChatMessage[]> {
  const res = await fetchWithTimeout("/api/chat/messages", { cache: "no-store", signal });
  const json = await readJsonResponse<{ messages?: ChatMessage[]; error?: string }>(res);
  if (!json) {
    throw new Error(`Empty response from /api/chat/messages (HTTP ${res.status})`);
  }
  if (!res.ok || json.error) {
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  return normalizeChatMessages(json.messages).slice(-MESSAGES_LIMIT);
}

async function postMessage(payload: Record<string, unknown>, signal?: AbortSignal): Promise<ChatMessage | null> {
  const res = await fetchWithTimeout("/api/chat/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify(payload),
    signal,
  });
  const json = await readJsonResponse<{ ok?: boolean; message?: ChatMessage; error?: string; retryAfter?: unknown }>(res);
  if (res.status === 429) {
    throw new ChatRateLimitError(json?.error || "Too many requests", parseChatRetryAfterMs(json?.retryAfter));
  }
  if (!res.ok) {
    throw new Error(json?.error || `Chat write HTTP ${res.status}`);
  }
  if (json?.error) throw new Error(json.error);
  return json?.message ?? null;
}

export function useChat(walletAddress: string | null, options?: { open?: boolean; auth?: ChatAuthControls }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [connected, setConnected] = useState(false);
  const [isPageVisible, setIsPageVisible] = useState(true);
  const [sendCooldownRemainingMs, setSendCooldownRemainingMs] = useState(0);
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const open = options?.open ?? false;
  const sendingRef = useRef(false);
  const lastSentRef = useRef(0);
  const sendCooldownUntilRef = useRef(0);
  const messagesRef = useRef(messages);
  const pollWarnAtRef = useRef(0);
  const sendWarnAtRef = useRef(0);
  const mountedRef = useRef(false);
  const localAuth = useChatAuth(options?.auth ? null : walletAddress, "Verify wallet for chat");
  const { authReady, ensureChatAuth, refreshAuth, clearAuth } = options?.auth ?? localAuth;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const commitMessages = useCallback((nextMessages: ChatMessage[]) => {
    if (!mountedRef.current) return;
    const next = sortChatMessagesAsc(nextMessages).slice(-MESSAGES_LIMIT);
    messagesRef.current = next;
    setMessages(next);
    saveCachedMessages(next);
  }, []);

  const mergeLocalPendingMessages = useCallback((serverMessages: ChatMessage[]) => {
    const pending = messagesRef.current.filter((message) => message.id.startsWith("local:"));
    if (pending.length === 0) return serverMessages;
    const serverIds = new Set(serverMessages.map((message) => message.id));
    return [
      ...serverMessages,
      ...pending.filter((message) => !serverIds.has(message.id)),
    ];
  }, []);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    const cached = loadCachedMessages();
    if (cached.length > 0 && messagesRef.current.length === 0) {
      messagesRef.current = cached;
      setMessages(cached);
    }
  }, []);

  useEffect(() => {
    const syncVisibility = () => {
      setIsPageVisible(document.visibilityState === "visible");
    };
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, []);

  useEffect(() => {
    if (sendCooldownRemainingMs <= 0) return;
    const remaining = getChatSendCooldownRemaining(sendCooldownUntilRef.current, Date.now());
    if (remaining <= 0) {
      setSendCooldownRemainingMs(0);
      return;
    }
    const timer = window.setTimeout(() => {
      setSendCooldownRemainingMs(getChatSendCooldownRemaining(sendCooldownUntilRef.current, Date.now()));
    }, Math.min(remaining, 1000));
    return () => {
      window.clearTimeout(timer);
    };
  }, [sendCooldownRemainingMs]);

  const startSendCooldown = useCallback((durationMs: number) => {
    const now = Date.now();
    const cooldown = createChatSendCooldown(durationMs, now);
    lastSentRef.current = cooldown.startedAt;
    sendCooldownUntilRef.current = cooldown.cooldownUntil;
    if (mountedRef.current) {
      setSendCooldownRemainingMs(cooldown.remainingMs);
    }
  }, []);

  useEffect(() => {
    if (!open || !isPageVisible) return;
    const controller = new AbortController();
    let pollRunning = false;
    let cancelled = false;
    let failureCount = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const getNextPollDelay = () => {
      return getChatPollDelayMs({ failureCount, isPageVisible, open });
    };

    async function poll() {
      if (pollRunning) return;
      pollRunning = true;
      try {
        const msgs = await fetchMessages(controller.signal);
        if (controller.signal.aborted || !mountedRef.current) return;
        const nextMessages = mergeLocalPendingMessages(msgs);
        if (!areMessagesEqual(messagesRef.current, nextMessages)) {
          commitMessages(nextMessages);
        }
        if (mountedRef.current) setConnected(true);
        pollWarnAtRef.current = 0;
        failureCount = 0;
      } catch (err) {
        if (controller.signal.aborted || !mountedRef.current) return;
        setConnected(false);
        failureCount = Math.min(3, failureCount + 1);
        if (isNetworkFetchError(err)) {
          warnChatNetworkOnce("[Chat] Poll network unavailable:", pollWarnAtRef, err);
        } else {
          warnChatNetworkOnce("[Chat] Poll failed:", pollWarnAtRef, err);
        }
      } finally {
        pollRunning = false;
      }
    }

    const schedule = (delayMs: number) => {
      timer = setTimeout(async () => {
        if (cancelled) return;
        await poll();
        if (cancelled) return;
        schedule(getNextPollDelay());
      }, delayMs);
    };

    void poll().finally(() => {
      if (!cancelled) schedule(getNextPollDelay());
    });

    return () => {
      cancelled = true;
      controller.abort();
      pollRunning = false;
      if (timer) clearTimeout(timer);
    };
  }, [commitMessages, isPageVisible, mergeLocalPendingMessages, open]);

  const sendMessage = useCallback(
    async (text: string, senderName: string | null, senderAvatar: string | null) => {
      if (sendingRef.current) return false;
      const normalizedWallet = normalizeChatAuthAddress(walletAddress);
      if (!normalizedWallet) return false;
      const trimmed = text.trim().slice(0, MAX_TEXT_LENGTH);
      if (!trimmed) return false;

      const now = Date.now();
      const cooldownRemainingMs = getChatSendCooldownRemaining(sendCooldownUntilRef.current, now);
      if (cooldownRemainingMs > 0) {
        setSendCooldownRemainingMs(cooldownRemainingMs);
        return false;
      }

      sendingRef.current = true;
      setIsSending(true);
      setSendError(null);

      const payload: Record<string, unknown> = {
        text: trimmed,
        sender: normalizedWallet,
        timestamp: { ".sv": "timestamp" },
      };
      if (senderName) payload.senderName = senderName;
      const normalizedAvatar = normalizeChatMessageAvatar(senderAvatar);
      if (normalizedAvatar) payload.senderAvatar = normalizedAvatar;
      const localBadgeId = readWalletChatBadge(normalizedWallet)?.id ?? null;
      if (localBadgeId) payload.senderBadgeId = localBadgeId;
      const optimisticMessage: ChatMessage = {
        id: createOptimisticMessageId(now),
        text: trimmed,
        sender: normalizedWallet,
        senderName: senderName || null,
        senderAvatar: normalizedAvatar || null,
        ...(localBadgeId ? { senderBadgeId: localBadgeId } : {}),
        timestamp: now,
      };
      const addOptimisticMessage = () => {
        if (messagesRef.current.some((message) => message.id === optimisticMessage.id)) return;
        commitMessages([...messagesRef.current, optimisticMessage]);
      };
      const replaceOptimisticMessage = (message: ChatMessage | null) => {
        if (!message) return;
        commitMessages(reconcileChatSendAttempt(messagesRef.current, optimisticMessage, { ok: true, message }));
      };

      try {
        const authOk = await ensureChatAuth();
        if (!authOk) {
          if (mountedRef.current) {
            setSendError("Wallet verification required to send messages.");
          }
          return false;
        }
        if (!mountedRef.current) return false;

        addOptimisticMessage();
        let savedMessage: ChatMessage | null = null;
        try {
          savedMessage = await postMessage(payload);
        } catch (err) {
          if (!isChatAuthError(err)) throw err;

          const refreshed = await refreshAuth();
          if (refreshed) {
            savedMessage = await postMessage(payload);
          } else {
            clearAuth();
            const reauthed = await ensureChatAuth();
            if (!reauthed) throw err;
            savedMessage = await postMessage(payload);
          }
        }

        replaceOptimisticMessage(savedMessage);
        startSendCooldown(CHAT_RATE_LIMIT_MS);
        if (mountedRef.current) {
          setConnected(true);
          setSendError(null);
        }
        sendWarnAtRef.current = 0;
        return true;
      } catch (err) {
        commitMessages(reconcileChatSendAttempt(messagesRef.current, optimisticMessage, { ok: false, error: err }));
        if (isChatRateLimitError(err)) {
          startSendCooldown(err.retryAfterMs);
          if (mountedRef.current) {
            setSendError("Sending too fast. Please wait a moment and retry.");
          }
          warnChatNetworkOnce("[Chat] Send rate limited:", sendWarnAtRef, err);
        } else if (isNetworkFetchError(err)) {
          if (mountedRef.current) {
            setConnected(false);
            setSendError("Network unavailable. Check your connection and retry.");
          }
          warnChatNetworkOnce("[Chat] Send network unavailable:", sendWarnAtRef, err);
        } else {
          if (mountedRef.current) {
            setConnected(false);
            setSendError("Message could not be sent. Please try again.");
          }
          warnChatNetworkOnce("[Chat] Send failed:", sendWarnAtRef, err);
        }
        return false;
      } finally {
        sendingRef.current = false;
        if (mountedRef.current) {
          setIsSending(false);
        }
      }
    },
    [walletAddress, clearAuth, commitMessages, ensureChatAuth, refreshAuth, startSendCooldown],
  );

  return { messages, sendMessage, connected, authReady, ensureChatAuth, sendCooldownRemainingMs, isSending, sendError };
}

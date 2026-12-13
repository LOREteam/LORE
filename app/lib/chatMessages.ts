import { isSupportedChatAvatarUrl, sanitizeChatAvatarValue } from "./chatAvatar";

export interface ChatMessage {
  id: string;
  text: string;
  sender: string;
  senderName: string | null;
  senderAvatar: string | null;
  senderBadgeId?: string | null;
  timestamp: number;
}

const MAX_AVATAR_LENGTH = 8_000;

export function normalizeChatMessageAvatar(value: unknown) {
  const sanitized = sanitizeChatAvatarValue(value, MAX_AVATAR_LENGTH);
  if (sanitized !== null) return sanitized;
  return typeof value === "string" && isSupportedChatAvatarUrl(value) ? value : null;
}

export function sortChatMessagesAsc(messages: ChatMessage[]) {
  return messages.toSorted((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
    return a.id.localeCompare(b.id);
  });
}

export function normalizeChatMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  return sortChatMessagesAsc(
    value
      .map((item) => {
        const v = (item ?? {}) as Record<string, unknown>;
        const timestamp = typeof v.timestamp === "number" ? v.timestamp : Number(v.timestamp ?? 0);
        const senderBadgeId = typeof v.senderBadgeId === "string" && v.senderBadgeId.trim() ? v.senderBadgeId.trim() : null;
        return {
          id: typeof v.id === "string" ? v.id : "",
          text: typeof v.text === "string" ? v.text : "",
          sender: typeof v.sender === "string" ? v.sender : "",
          senderName: typeof v.senderName === "string" ? v.senderName : null,
          senderAvatar: normalizeChatMessageAvatar(v.senderAvatar),
          ...(senderBadgeId ? { senderBadgeId } : {}),
          timestamp: Number.isFinite(timestamp) ? timestamp : Number.NaN,
        } satisfies ChatMessage;
      })
      .filter((message) => message.id && message.sender && message.text && Number.isFinite(message.timestamp)),
  );
}

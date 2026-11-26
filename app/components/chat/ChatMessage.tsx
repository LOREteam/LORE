"use client";

import React, { memo } from "react";
import type { ChatMessage as ChatMessageType } from "../../hooks/useChat";
import { ChatAvatar, type AvatarId } from "./chatAvatars";
import { isSupportedChatAvatarDataUrl } from "../../lib/chatAvatar";
import {
  dispatchCopyBet,
  isBotSender,
  parseCopyBetTiles,
  stripCopyBetTag,
} from "../../lib/chatBotAnnouncements";
import { rarityTextColor, readWalletChatBadge } from "../analytics/analyticsAchievements";

interface Props {
  message: ChatMessageType;
  isOwn: boolean;
}

function formatTimestamp(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function shortenAddr(addr: string): string {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export const ChatMessageRow = memo(function ChatMessageRow({ message, isOwn }: Props) {
  const isBot = isBotSender(message.sender);
  const name = isBot ? "LORE Bot" : message.senderName || shortenAddr(message.sender);
  const ts = typeof message.timestamp === "number" ? formatTimestamp(message.timestamp) : "";
  const chatBadge = isBot ? null : readWalletChatBadge(message.sender);
  const copyTiles = parseCopyBetTiles(message.text);
  const displayText = copyTiles.length > 0 ? stripCopyBetTag(message.text) : message.text;

  const avatarStr = message.senderAvatar;
  const customSrc = isSupportedChatAvatarDataUrl(avatarStr) ? avatarStr : null;
  const avatarId = customSrc ? null : (avatarStr as AvatarId | null);

  return (
    <div className={`flex gap-2.5 px-3 py-2 ${isOwn ? "flex-row-reverse" : ""}`}>
      <ChatAvatar
        avatarId={avatarId}
        customSrc={customSrc}
        walletAddress={message.sender}
        size={28}
        className="shrink-0 mt-0.5"
      />
      <div className={`min-w-0 max-w-[82%] ${isOwn ? "items-end" : ""}`}>
        <div className={`mb-1 flex items-baseline gap-1.5 text-[10px] ${isOwn ? "flex-row-reverse" : ""}`}>
          <span className={`font-medium truncate ${isBot ? "text-amber-300 font-bold" : isOwn ? "text-violet-400" : "text-slate-400"}`}>
            {name}
          </span>
          {isBot && (
            <span
              data-testid="chat-bot-badge"
              className="shrink-0 rounded-full border border-amber-400/35 bg-amber-500/15 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider text-amber-200"
            >
              BOT
            </span>
          )}
          {chatBadge && (
            <span
              data-testid="chat-achievement-badge"
              className={`shrink-0 rounded-full border border-white/10 bg-white/5 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider ${rarityTextColor[chatBadge.rarity]}`}
              title={`Unlocked achievement: ${chatBadge.title}`}
            >
              {chatBadge.icon} {chatBadge.title}
            </span>
          )}
          {ts && <span className="text-slate-600 tabular-nums">{ts}</span>}
        </div>
        <div
          className={`wrap-break-word rounded-2xl px-3 py-2 text-[13px] leading-snug shadow-[inset_0_1px_0_rgba(255,255,255,0.02)] ${
            isBot
              ? "rounded-tl-md border border-amber-400/30 bg-amber-500/10 text-amber-100"
              : isOwn
                ? "rounded-tr-md bg-violet-600/28 text-violet-100"
                : "rounded-tl-md border border-white/4 bg-white/4.5 text-slate-300"
          }`}
        >
          <div>{displayText}</div>
          {copyTiles.length > 0 && (
            <button
              type="button"
              data-testid="chat-copy-bet"
              onClick={() => dispatchCopyBet(copyTiles)}
              className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-cyan-200 transition-colors hover:bg-cyan-500/25"
            >
              Copy Bet ({copyTiles.map((tile) => `#${tile}`).join(", ")})
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

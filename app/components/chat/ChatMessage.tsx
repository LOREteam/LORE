"use client";

import React, { memo } from "react";
import type { ChatMessage as ChatMessageType } from "../../hooks/useChat";
import { ChatAvatar, type AvatarId } from "./chatAvatars";
import { isSupportedChatAvatarDataUrl, isSupportedChatAvatarUrl } from "../../lib/chatAvatar";
import {
  dispatchCopyBet,
  isBotSender,
  parseCopyBetTiles,
  stripCopyBetTag,
} from "../../lib/chatBotAnnouncements";
import {
  getAchievementIconSrc,
  rarityTextColor,
  readWalletChatBadge,
  resolveAchievementBadgeById,
} from "../analytics/analyticsAchievements";
import { RasterIcon } from "../ui/RasterAsset";
import { uiTokens } from "../ui/tokens";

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
  const chatBadge = isBot
    ? null
    : (resolveAchievementBadgeById(message.senderBadgeId) ?? readWalletChatBadge(message.sender));
  const copyTiles = parseCopyBetTiles(message.text);
  const displayText = copyTiles.length > 0 ? stripCopyBetTag(message.text) : message.text;

  const avatarStr = message.senderAvatar;
  const customSrc = isSupportedChatAvatarDataUrl(avatarStr) || isSupportedChatAvatarUrl(avatarStr) ? avatarStr : null;
  const avatarId = customSrc ? null : (avatarStr as AvatarId | null);

  return (
    <div className={`flex w-full min-w-0 gap-2 px-2 py-1.5 ${isOwn ? "flex-row-reverse" : ""}`}>
      <ChatAvatar
        avatarId={avatarId}
        customSrc={customSrc}
        walletAddress={message.sender}
        size={26}
        className="shrink-0 mt-0.5"
      />
      <div className={`min-w-0 flex-1 flex flex-col ${isOwn ? "items-end" : "items-start"}`}>
        <div className={`mb-1 flex max-w-full items-baseline gap-1.5 text-xs ${isOwn ? "flex-row-reverse" : ""}`}>
          <span className={`font-medium truncate ${isBot ? "text-amber-300 font-bold" : isOwn ? "text-violet-300" : "text-slate-300"}`}>
            {name}
          </span>
          {isBot && (
            <span
              data-testid="chat-bot-badge"
              className="shrink-0 rounded-full border border-amber-400/35 bg-amber-500/15 px-1.5 py-0.5 text-xs font-bold uppercase leading-none tracking-wider text-amber-200"
            >
              BOT
            </span>
          )}
          {chatBadge && (
            <span
              data-testid="chat-achievement-badge"
              className={`inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-[#1c1f26]/90 px-1.5 py-0.5 text-xs font-bold uppercase leading-none tracking-wider ${rarityTextColor[chatBadge.rarity]}`}
              title={`Unlocked achievement: ${chatBadge.title}`}
            >
              <RasterIcon
                src={getAchievementIconSrc(chatBadge.id)}
                alt=""
                className="h-3.5 w-3.5 shrink-0"
                fallback={
                  <span
                    aria-hidden="true"
                    className="inline-block h-2 w-2 rounded-full bg-current opacity-85"
                  />
                }
              />
              <span>{chatBadge.title}</span>
            </span>
          )}
          {ts && <span className="lore-nums shrink-0 text-slate-400 tabular-nums">{ts}</span>}
        </div>
        <div
          className={`max-w-full min-w-0 overflow-hidden whitespace-pre-wrap wrap-anywhere rounded-2xl px-2.5 py-1.5 text-[13px] leading-snug shadow-[inset_0_1px_0_rgba(255,255,255,0.02)] ${
            isBot
              ? "rounded-tl-md border border-amber-400/30 bg-amber-500/10 text-amber-100"
              : isOwn
                ? "rounded-tr-md bg-violet-600/28 text-violet-100"
                : "rounded-tl-md border border-white/4 bg-white/4.5 text-slate-300"
          }`}
        >
          <div className="max-w-full min-w-0 wrap-anywhere">{displayText}</div>
          {copyTiles.length > 0 && (
            <button
              type="button"
              data-testid="chat-copy-bet"
              onClick={() => dispatchCopyBet(copyTiles)}
              className={`lore-pressable touch-manipulation select-none mt-2 inline-flex max-[899px]:min-h-11 min-h-9 items-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-cyan-200 transition-colors hover:bg-cyan-500/25 ${uiTokens.focusRing}`}
            >
              Copy Bet ({copyTiles.map((tile) => `#${tile}`).join(", ")})
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

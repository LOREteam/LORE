"use client";

import { memo } from "react";
import { CHAT_AVATAR_IDS, isPresetChatAvatarId, type ChatAvatarId } from "../../lib/chatAvatar";

export const AVATAR_IDS = CHAT_AVATAR_IDS;
export type AvatarId = ChatAvatarId;

export function isAvatarId(value: string | null | undefined): value is AvatarId {
  return isPresetChatAvatarId(value);
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function resolveWalletAvatar(walletAddress: string | undefined): {
  resolvedId: AvatarId;
  accentHue: number;
  monogram: string;
} {
  const normalized = (walletAddress ?? "wallet-fallback").trim().toLowerCase();
  const seed = hashString(normalized);
  const resolvedId = AVATAR_IDS[seed % AVATAR_IDS.length];
  const accentHue = seed % 360;
  const cleanHex = normalized.startsWith("0x") ? normalized.slice(2) : normalized;
  const monogram = (cleanHex.slice(0, 2) || "LR").toUpperCase();
  return { resolvedId, accentHue, monogram };
}

export type ChatAvatarProps = {
  avatarId?: AvatarId | null;
  customSrc?: string | null;
  walletAddress?: string;
  size?: number;
  className?: string;
};

const STONE_AVATAR_FRAME_CLASS =
  "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[26%] border border-[#8c6b4d]/55 bg-[#1f2126] shadow-[inset_0_1px_0_rgba(255,236,204,0.22),inset_0_-1px_2px_rgba(0,0,0,0.72),0_4px_12px_rgba(0,0,0,0.52)] select-none";

export const ChatAvatar = memo(function ChatAvatar({
  avatarId = null,
  customSrc = null,
  walletAddress,
  size = 32,
  className,
}: ChatAvatarProps) {
  if (customSrc) {
    return (
      <span
        className={`${STONE_AVATAR_FRAME_CLASS} ${className ?? ""}`}
        style={{ width: size, height: size }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={customSrc}
          alt="avatar"
          width={size}
          height={size}
          loading="eager"
          decoding="async"
          draggable={false}
          className="block h-full w-full object-cover"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[26%] ring-1 ring-inset ring-white/12"
        />
      </span>
    );
  }

  if (avatarId && isAvatarId(avatarId)) {
    const resolvedId: AvatarId = avatarId;
    return (
      <span
        className={`${STONE_AVATAR_FRAME_CLASS} ${className ?? ""}`}
        style={{ width: size, height: size }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`/assets/avatars/${resolvedId}.webp`}
          alt="avatar"
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="block h-full w-full object-cover"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[26%] ring-1 ring-inset ring-[#f3ece1]/14"
        />
      </span>
    );
  }

  const { resolvedId, accentHue, monogram } = resolveWalletAvatar(walletAddress);
  return (
    <span
      className={`${STONE_AVATAR_FRAME_CLASS} ${className ?? ""}`}
      style={{
        width: size,
        height: size,
        borderColor: `hsla(${accentHue}, 52%, 62%, 0.58)`,
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/assets/avatars/${resolvedId}.webp`}
        alt="avatar"
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        draggable={false}
        className="block h-full w-full object-cover brightness-95"
      />
      {size >= 36 && (
        <span
          aria-hidden="true"
          className="lore-nums pointer-events-none absolute bottom-0.5 right-0.5 rounded bg-[#14161a]/90 px-1 py-[1px] text-[8px] font-bold leading-none tracking-tight text-[#f3ece1] ring-1 ring-[#8c6b4d]/45"
        >
          {monogram}
        </span>
      )}
    </span>
  );
});

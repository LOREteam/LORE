"use client";

import React, { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChatProfile } from "../../hooks/useChatProfile";
import { ChatAvatar, AVATAR_IDS, isAvatarId, type AvatarId } from "./chatAvatars";
import { resizeImageToBase64, validateCustomAvatarFile } from "../../lib/chatAvatarUpload";
import { useDialogFocusTrap } from "../../hooks/useDialogFocusTrap";
import { UiButton } from "../ui/UiButton";
import { UiIconButton } from "../ui/UiIconButton";
import { UiInput } from "../ui/UiInput";
import { uiTokens } from "../ui/tokens";

const AVATAR_LABELS: Record<AvatarId, string> = {
  "miner-helmet": "Crystal Miner",
  "crossed-picks": "Runic Picks",
  "crystal-cluster": "Amethyst Cluster",
  "mine-cart": "Molten Cart",
  dynamite: "Rune Charge",
  "gold-ingot": "Linea Gold",
  "wall-torch": "Cavern Torch",
  "drill-bit": "Arcane Drill",
  "mega-diamond": "Prism Diamond",
  "fire-gem": "Phoenix Gem",
  "shield-pick": "Guardian Shield",
  potion: "Alchemist Flask",
  "dragon-eye": "Dragon Eye",
  "crown-gems": "Obsidian Crown",
  skull: "Crystal Skull",
  "lantern-glow": "Spirit Lantern",
};

interface Props {
  profile: ChatProfile;
  walletAddress: string | null;
  onSave: (updates: Partial<ChatProfile>) => void;
  onClose: () => void;
}

export function ChatProfileModal({ profile, walletAddress, onSave, onClose }: Props) {
  const [name, setName] = useState(profile.name ?? "");
  const [avatar, setAvatar] = useState<string | null>(profile.customAvatar ? null : profile.avatar);
  const [customAvatar, setCustomAvatar] = useState<string | null>(profile.customAvatar ?? null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const dialogRef = useDialogFocusTrap<HTMLDivElement>(true, onClose, "#profile-name");
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastScrollTopRef = useRef(0);
  const restoreFrameARef = useRef<number | null>(null);
  const restoreFrameBRef = useRef<number | null>(null);
  const titleId = React.useId();
  const descriptionId = React.useId();
  const avatarLabelId = React.useId();
  const customAvatarInputId = React.useId();

  const restoreScrollPosition = useCallback((scrollTop: number) => {
    lastScrollTopRef.current = scrollTop;
    if (restoreFrameARef.current !== null) cancelAnimationFrame(restoreFrameARef.current);
    if (restoreFrameBRef.current !== null) cancelAnimationFrame(restoreFrameBRef.current);
    restoreFrameARef.current = requestAnimationFrame(() => {
      restoreFrameBRef.current = requestAnimationFrame(() => {
        if (scrollAreaRef.current) {
          scrollAreaRef.current.scrollTop = lastScrollTopRef.current;
        }
      });
    });
  }, []);

  const handleScrollArea = useCallback(() => {
    if (scrollAreaRef.current) {
      lastScrollTopRef.current = scrollAreaRef.current.scrollTop;
    }
  }, []);

  useLayoutEffect(() => {
    const scrollArea = scrollAreaRef.current;
    if (!scrollArea) return;
    if (Math.abs(scrollArea.scrollTop - lastScrollTopRef.current) > 2) {
      scrollArea.scrollTop = lastScrollTopRef.current;
    }
  }, [avatar, customAvatar, uploading, uploadError]);

  React.useEffect(() => {
    return () => {
      if (restoreFrameARef.current !== null) cancelAnimationFrame(restoreFrameARef.current);
      if (restoreFrameBRef.current !== null) cancelAnimationFrame(restoreFrameBRef.current);
    };
  }, []);

  const handleSave = useCallback(() => {
    onSave({
      name: name.trim() || null,
      avatar: customAvatar ? null : avatar,
      customAvatar,
    });
    onClose();
  }, [avatar, customAvatar, name, onClose, onSave]);

  const selectPreset = useCallback((id: string | null) => {
    const scrollTop = scrollAreaRef.current?.scrollTop ?? 0;
    setAvatar(id);
    setCustomAvatar(null);
    setUploadError(null);
    if (fileRef.current) fileRef.current.value = "";
    restoreScrollPosition(scrollTop);
  }, [restoreScrollPosition]);

  const handleCustomAvatarClear = useCallback(() => {
    const scrollTop = scrollAreaRef.current?.scrollTop ?? 0;
    setCustomAvatar(null);
    setUploadError(null);
    if (fileRef.current) fileRef.current.value = "";
    restoreScrollPosition(scrollTop);
  }, [restoreScrollPosition]);

  const handleFileChange = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const scrollTop = scrollAreaRef.current?.scrollTop ?? 0;

    const validationError = validateCustomAvatarFile(file);
    if (validationError) {
      setUploadError(validationError);
      event.target.value = "";
      restoreScrollPosition(scrollTop);
      return;
    }

    setUploading(true);
    setUploadError(null);

    try {
      const dataUrl = await resizeImageToBase64(file, 64);
      setCustomAvatar(dataUrl);
      setAvatar(null);
    } catch {
      setUploadError("Could not process that image.");
    } finally {
      setUploading(false);
      event.target.value = "";
      restoreScrollPosition(scrollTop);
    }
  }, [restoreScrollPosition]);

  const modalNode = (
    <div className="fixed inset-0 z-[310] flex items-center justify-center p-3 animate-fade-in sm:p-4">
      <div className="absolute inset-0 bg-black/78 backdrop-blur-md" onClick={onClose} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        className={`relative z-10 flex max-h-[calc(100dvh-1.5rem)] w-full max-w-md min-h-0 flex-col overflow-hidden ${uiTokens.radius.lg} border border-[#525864]/55 bg-linear-to-b from-[#262930] to-[#191b20] text-[#f3ece1] shadow-[inset_0_1px_0_rgba(255,244,224,0.12),0_26px_68px_rgba(0,0,0,0.82)] animate-slide-up sm:max-h-[calc(100dvh-2rem)]`}
      >
        <p id={descriptionId} className="sr-only">
          Update your public chat name and avatar.
        </p>
        <div className="flex items-center justify-between border-b border-[#454a54]/55 bg-[#202329]/90 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div aria-hidden="true" className="h-4 w-1.5 rounded-full bg-amber-400/80 shadow-[0_0_8px_rgba(251,191,36,0.4)]" />
            <span id={titleId} className="lore-display text-sm font-bold tracking-[0.04em] text-[#f3ece1]">
              Profile Settings
            </span>
          </div>
          <UiIconButton
            onClick={onClose}
            aria-label="Close"
            title="Close"
            variant="subtle"
            size="md"
            className="h-11 w-11 min-h-11 min-w-11 text-[#cbbda9] hover:bg-white/8 hover:text-[#f3ece1]"
          >
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </UiIconButton>
        </div>

        <div
          ref={scrollAreaRef}
          onScroll={handleScrollArea}
          className="flex-1 min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 py-3.5"
        >
          <div>
            <label
              htmlFor="profile-name"
              className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#d8cab6]"
            >
              Display Name
            </label>
            <UiInput
              id="profile-name"
              type="text"
              maxLength={20}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={
                walletAddress
                  ? `${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}`
                  : "Anon"
              }
              className="border-[#4b515c]/65 bg-[#15171b] text-[#f3ece1] placeholder:text-[#968b7d] focus:border-amber-400/65"
            />
            <p className="lore-nums tabular-nums mt-1 text-xs text-[#b8aa97]">{name.length}/20</p>
          </div>

          <div>
            <label
              htmlFor={customAvatarInputId}
              className="mb-2 block text-xs font-bold uppercase tracking-wider text-[#d8cab6]"
            >
              Custom Avatar
            </label>
            <div className="flex items-center gap-3 rounded-2xl border border-[#454a54]/60 bg-[#17191e] px-3 py-3 shadow-[inset_0_2px_6px_rgba(0,0,0,0.5)]">
              <div
                className={`shrink-0 rounded-2xl border p-1.5 transition-colors duration-150 ${
                  customAvatar
                    ? "border-amber-400/75 bg-amber-500/12 shadow-[0_0_18px_rgba(245,158,11,0.22)]"
                    : "border-[#454a54]/55 bg-[#202329]"
                }`}
              >
                <ChatAvatar
                  customSrc={customAvatar}
                  avatarId={customAvatar ? null : (isAvatarId(avatar) ? avatar : null)}
                  walletAddress={walletAddress ?? undefined}
                  size={52}
                />
              </div>

              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[#f3ece1]">
                  {customAvatar ? "Custom avatar selected" : "Upload your own image"}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#cbbda9]">
                  JPG, PNG, GIF, or WEBP up to 5 MB. Cropped to a crisp square portrait.
                </p>
                {uploadError ? (
                  <p className="mt-1 text-xs font-medium text-rose-300" role="alert">
                    {uploadError}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="mt-2 flex gap-2">
              <UiButton
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                variant="secondary"
                size="sm"
                className="max-[899px]:min-h-11 min-h-10 border-[#525864]/65 bg-[#25282f] text-xs text-[#f3ece1] hover:bg-[#2d313a]"
              >
                {uploading ? "Processing..." : customAvatar ? "Change image" : "Upload image"}
              </UiButton>
              {customAvatar ? (
                <UiButton
                  onClick={handleCustomAvatarClear}
                  disabled={uploading}
                  variant="ghost"
                  size="sm"
                  className="max-[899px]:min-h-11 min-h-10 text-xs text-[#cbbda9] hover:bg-white/6 hover:text-[#f3ece1]"
                >
                  Remove
                </UiButton>
              ) : null}
            </div>

            <input
              id={customAvatarInputId}
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/jpg,image/webp,image/gif"
              onChange={handleFileChange}
              className="hidden"
            />
          </div>

          <div>
            <span id={avatarLabelId} className="mb-2 block text-xs font-bold uppercase tracking-wider text-[#d8cab6]">
              LORE Portraits
            </span>
            <div role="group" aria-labelledby={avatarLabelId} className="grid grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => selectPreset(null)}
                title="Wallet identity"
                aria-label="Use wallet identity avatar"
                aria-pressed={!avatar && !customAvatar}
                className={`lore-pressable touch-manipulation select-none group flex h-[4.5rem] flex-col items-center justify-center gap-1 border transition-colors duration-150 ${uiTokens.radius.md} ${uiTokens.focusRing} ${
                  !avatar && !customAvatar
                    ? "border-amber-400/80 bg-[#2b2720] shadow-[inset_0_1px_0_rgba(254,243,199,0.2),0_0_16px_rgba(245,158,11,0.2)]"
                    : "border-[#454a54]/55 bg-[#1d2025] hover:border-[#8c6b4d]/65 hover:bg-[#252830]"
                }`}
              >
                <div className="flex h-12 w-12 items-center justify-center">
                  <ChatAvatar avatarId={null} walletAddress={walletAddress ?? undefined} size={48} />
                </div>
              </button>

              {AVATAR_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectPreset(id)}
                  title={AVATAR_LABELS[id]}
                  aria-label={`Select ${id} avatar`}
                  aria-pressed={avatar === id && !customAvatar}
                  className={`lore-pressable touch-manipulation select-none group flex h-[4.5rem] flex-col items-center justify-center gap-1 border transition-colors duration-150 ${uiTokens.radius.md} ${uiTokens.focusRing} ${
                    avatar === id && !customAvatar
                      ? "border-amber-400/80 bg-[#2b2720] shadow-[inset_0_1px_0_rgba(254,243,199,0.2),0_0_16px_rgba(245,158,11,0.2)]"
                      : "border-[#454a54]/55 bg-[#1d2025] hover:border-[#8c6b4d]/65 hover:bg-[#252830]"
                  }`}
                >
                  <div className="flex h-12 w-12 items-center justify-center">
                    <ChatAvatar avatarId={id as AvatarId} size={48} className="transition-transform duration-150 group-hover:scale-[1.04]" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="border-t border-[#454a54]/55 bg-[#202329]/90 px-4 py-3">
          <UiButton
            data-testid="chat-profile-save"
            onClick={handleSave}
            variant="primary"
            size="md"
            fullWidth
            className="min-h-11"
            disabled={uploading}
          >
            Save
          </UiButton>
        </div>
      </div>
    </div>
  );

  if (typeof document !== "undefined" && typeof HTMLElement !== "undefined" && document.body instanceof HTMLElement) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
}

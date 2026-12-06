"use client";

import React from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { useChatWidgetRuntime } from "../../hooks/useChatWidgetRuntime";
import { ChatToggleButton } from "./ChatToggleButton";
import type { ChatQuickBetProps } from "./ChatWindow";

const LazyChatWindow = dynamic(
  () => import("./ChatWindow").then((mod) => mod.ChatWindow),
  { ssr: false },
);

interface Props {
  walletAddress: string | null;
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
  quickBet?: ChatQuickBetProps;
}

export const ChatWidget = React.memo(function ChatWidget({ walletAddress, onOpenChange, open: controlledOpen, quickBet }: Props) {
  const {
    open,
    unread,
    portalReady,
    mountTarget,
    messages,
    profile,
    displayName,
    connected,
    authReady,
    ensureChatAuth,
    sendCooldownRemainingMs,
    isSending,
    updateProfile,
    handleToggle,
    handleClose,
    handleSend,
  } = useChatWidgetRuntime({ walletAddress, onOpenChange, open: controlledOpen });

  return (
    <>
      {open && portalReady && mountTarget && createPortal(
        <LazyChatWindow
          messages={messages}
          walletAddress={walletAddress}
          profile={profile}
          displayName={displayName}
          connected={connected}
          authReady={authReady}
          onEnsureAuth={ensureChatAuth}
          sendCooldownRemainingMs={sendCooldownRemainingMs}
          isSending={isSending}
          onSend={handleSend}
          onUpdateProfile={updateProfile}
          onClose={handleClose}
          variant={mountTarget.id === "chat-panel-slot" ? "embedded" : "floating"}
          quickBet={quickBet}
        />,
        mountTarget,
      )}

      <ChatToggleButton open={open} unread={unread} onToggle={handleToggle} />
    </>
  );
});

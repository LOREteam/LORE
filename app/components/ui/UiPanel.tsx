import React from "react";
import { cn } from "../../lib/cn";
import { uiTokens } from "./tokens";

type UiPanelTone = "default" | "accent" | "subtle" | "warning" | "danger" | "success";
type UiPanelPadding = "none" | "xs" | "sm" | "md";
type UiPanelSurface = "stone" | "parchment";

const toneClasses: Record<UiPanelTone, string> = {
  default:
    "border-[#8c6b4d]/40 bg-[#181a20]/95 shadow-[inset_0_1px_0_rgba(255,232,198,0.1),0_10px_24px_rgba(0,0,0,0.5)]",
  accent:
    "border-amber-300/42 bg-[#20222a]/95 shadow-[inset_0_1px_0_rgba(255,236,204,0.14),0_10px_24px_rgba(0,0,0,0.52)]",
  subtle:
    "border-[#7a644e]/28 bg-[#14161c]/92 shadow-[inset_0_1px_0_rgba(255,232,198,0.06)]",
  warning:
    "border-amber-400/45 bg-[#241b12]/95 shadow-[inset_0_1px_0_rgba(254,240,138,0.12)]",
  danger:
    "border-red-500/45 bg-[#251417]/95 shadow-[inset_0_1px_0_rgba(254,202,202,0.1)]",
  success:
    "border-emerald-400/45 bg-[#12221c]/95 shadow-[inset_0_1px_0_rgba(167,243,208,0.12)]",
};

const surfaceOverrideClasses: Record<UiPanelSurface, string> = {
  stone: "",
  parchment:
    "border-[#8c6b4d]/55 bg-[#e6d5b8] text-[#1e1610] shadow-[inset_0_1px_0_rgba(255,250,240,0.45),0_10px_24px_rgba(0,0,0,0.5)]",
};

const paddingClasses: Record<UiPanelPadding, string> = {
  none: "p-0",
  xs: "p-2.5",
  sm: "p-3.5",
  md: "p-4",
};

export interface UiPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: UiPanelTone;
  padding?: UiPanelPadding;
  surface?: UiPanelSurface;
}

export function UiPanel({
  tone = "default",
  padding = "md",
  surface = "stone",
  className,
  children,
  ...props
}: UiPanelProps) {
  return (
    <div
      className={cn(
        uiTokens.panelBase,
        uiTokens.radius.md,
        surface === "parchment" ? surfaceOverrideClasses.parchment : toneClasses[tone],
        paddingClasses[padding],
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

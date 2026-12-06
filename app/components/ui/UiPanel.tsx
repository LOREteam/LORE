import React from "react";
import { cn } from "../../lib/cn";
import { uiTokens } from "./tokens";

type UiPanelTone = "default" | "accent" | "subtle" | "warning" | "danger" | "success";
type UiPanelPadding = "none" | "xs" | "sm" | "md";
type UiPanelSurface = "stone" | "parchment";

const toneClasses: Record<UiPanelTone, string> = {
  default:
    "border-[#8c6b4d]/38 bg-[#18141d]/94 shadow-[inset_0_1px_0_rgba(255,232,198,0.08),0_10px_24px_rgba(4,2,6,0.45)]",
  accent:
    "border-amber-300/38 bg-[#211922]/94 shadow-[inset_0_1px_0_rgba(255,232,198,0.12),0_10px_24px_rgba(4,2,6,0.48)]",
  subtle:
    "border-[#8c6b4d]/26 bg-[#141119]/90 shadow-[inset_0_1px_0_rgba(255,232,198,0.05)]",
  warning:
    "border-amber-400/45 bg-[#241a11]/94",
  danger:
    "border-red-500/45 bg-[#251316]/94",
  success:
    "border-emerald-400/45 bg-[#12221c]/94",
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

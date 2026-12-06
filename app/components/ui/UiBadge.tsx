import React from "react";
import { cn } from "../../lib/cn";
import { uiTokens } from "./tokens";

type UiBadgeTone =
  | "default"
  | "violet"
  | "sky"
  | "amber"
  | "emerald"
  | "fuchsia"
  | "danger"
  | "success"
  | "warning";

type UiBadgeSize = "xs" | "sm";

const toneClasses: Record<UiBadgeTone, string> = {
  default: "border-[#8c6b4d]/38 bg-[#221b20] text-[#dfd0bc]",
  violet: "border-violet-400/42 bg-violet-500/18 text-violet-100",
  sky: "border-cyan-400/40 bg-cyan-500/16 text-cyan-100",
  amber: "border-amber-400/45 bg-amber-500/18 text-amber-100",
  emerald: "border-emerald-400/42 bg-emerald-500/16 text-emerald-100",
  fuchsia: "border-fuchsia-400/40 bg-fuchsia-500/16 text-fuchsia-100",
  danger: "border-red-500/42 bg-red-500/18 text-red-100",
  success: "border-emerald-400/42 bg-emerald-500/16 text-emerald-100",
  warning: "border-amber-400/45 bg-amber-500/18 text-amber-100",
};

const sizeClasses: Record<UiBadgeSize, string> = {
  xs: "px-2 py-0.5 text-xs leading-tight",
  sm: "px-2.5 py-1 text-[13px] leading-tight",
};

export interface UiBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: UiBadgeTone;
  size?: UiBadgeSize;
  uppercase?: boolean;
  dot?: boolean;
  pulseDot?: boolean;
  pill?: boolean;
}

export function UiBadge({
  tone = "default",
  size = "xs",
  uppercase = false,
  dot = false,
  pulseDot = false,
  pill = false,
  className,
  children,
  ...props
}: UiBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 border font-semibold",
        pill ? "rounded-full" : uiTokens.radius.sm,
        toneClasses[tone],
        sizeClasses[size],
        uppercase && "tracking-[0.04em]",
        className,
      )}
      {...props}
    >
      {dot && (
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full bg-current opacity-90",
            pulseDot && "animate-synced-pulse",
          )}
          aria-hidden="true"
        />
      )}
      {children}
    </span>
  );
}

import React from "react";
import { cn } from "../../lib/cn";
import { uiTokens } from "./tokens";

type UiButtonVariant =
  | "primary"
  | "secondary"
  | "ghost"
  | "success"
  | "danger"
  | "warning"
  | "sky"
  | "locked"
  | "pending";

type UiButtonSize = "xs" | "sm" | "md";

const variantClasses: Record<UiButtonVariant, string> = {
  primary:
    "border-amber-300/55 bg-linear-to-b from-[#1f4e4a] via-[#173c39] to-[#0f2927] text-[#fff6e3] shadow-[inset_0_1px_0_rgba(254,240,138,0.28),0_3px_8px_rgba(0,0,0,0.48)] hover:border-amber-200/80 hover:brightness-114 hover:text-white",
  secondary:
    "border-[#8c6b4d]/45 bg-linear-to-b from-[#282a32] to-[#1a1c22] text-[#f3ece1] shadow-[inset_0_1px_0_rgba(255,236,204,0.14),0_2px_6px_rgba(0,0,0,0.45)] hover:border-amber-300/55 hover:brightness-110 hover:text-white",
  ghost:
    "border-[#6f665a]/32 bg-[#17191f]/90 text-[#d3c5b2] shadow-[inset_0_1px_0_rgba(255,240,214,0.06)] hover:border-[#9e7d5c]/50 hover:bg-[#22252d] hover:text-[#fff6e6]",
  success:
    "border-emerald-400/55 bg-linear-to-b from-[#183d30] to-[#102920] text-emerald-100 shadow-[inset_0_1px_0_rgba(167,243,208,0.22),0_2px_6px_rgba(0,0,0,0.45)] hover:border-emerald-300/80 hover:brightness-112 hover:text-white",
  danger:
    "border-red-400/55 bg-linear-to-b from-[#542126] to-[#391418] text-red-100 shadow-[inset_0_1px_0_rgba(254,202,202,0.2),0_2px_6px_rgba(0,0,0,0.48)] hover:border-red-300/80 hover:brightness-112 hover:text-white",
  warning:
    "border-amber-300/58 bg-linear-to-b from-[#453117] to-[#2c1e0d] text-amber-100 shadow-[inset_0_1px_0_rgba(254,240,138,0.26),0_2px_6px_rgba(0,0,0,0.48)] hover:border-amber-200/80 hover:brightness-112 hover:text-amber-50",
  sky:
    "border-cyan-400/50 bg-linear-to-b from-[#1a3746] to-[#11242e] text-cyan-100 shadow-[inset_0_1px_0_rgba(165,243,252,0.22),0_2px_6px_rgba(0,0,0,0.45)] hover:border-cyan-300/75 hover:brightness-112 hover:text-white",
  locked:
    "border-[#5c5650]/35 bg-[#202229] text-[#bfb3a2] hover:bg-[#272a32]",
  pending:
    "border-amber-400/45 bg-[#332615] text-amber-200 hover:bg-[#3f2f1a]",
};

const sizeClasses: Record<UiButtonSize, string> = {
  xs: "px-2.5 py-1 text-xs rounded-lg",
  sm: cn("px-3 py-1.5 text-[13px]", uiTokens.radius.md),
  md: cn("px-4 py-2 text-sm", uiTokens.radius.md),
};

export interface UiButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: UiButtonVariant;
  size?: UiButtonSize;
  fullWidth?: boolean;
  loading?: boolean;
  uppercase?: boolean;
}

export function UiButton({
  variant = "secondary",
  size = "sm",
  fullWidth = false,
  loading = false,
  uppercase = false,
  className,
  disabled,
  children,
  type = "button",
  ...props
}: UiButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex items-center justify-center gap-2 border font-semibold transition-[color,background-color,border-color,filter,transform] duration-150 active:scale-[0.985] disabled:opacity-55 disabled:cursor-not-allowed touch-manipulation select-none",
        uiTokens.focusRing,
        variantClasses[variant],
        sizeClasses[size],
        uppercase && "tracking-[0.04em]",
        fullWidth && "w-full",
        className,
      )}
      {...props}
    >
      {loading && (
        <svg className="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3.5" className="opacity-30" />
          <path d="M4 12a8 8 0 0 1 8-8" stroke="currentColor" strokeWidth="3.5" className="opacity-90" />
        </svg>
      )}
      {children}
    </button>
  );
}

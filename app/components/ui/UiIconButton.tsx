import React from "react";
import { cn } from "../../lib/cn";
import { uiTokens } from "./tokens";

type UiIconButtonVariant = "ghost" | "secondary" | "primary" | "danger" | "sky" | "warning" | "subtle";
type UiIconButtonSize = "xs" | "sm" | "md";

const variantClasses: Record<UiIconButtonVariant, string> = {
  ghost:
    "border-[#8c6b4d]/32 bg-[#1c1721] text-[#cbbda9] hover:border-amber-300/45 hover:bg-[#261f2c] hover:text-[#f3ece1]",
  subtle:
    "border-transparent bg-transparent text-[#b4a390] hover:bg-[#f3ece1]/[0.07] hover:text-[#f3ece1]",
  secondary:
    "border-[#8c6b4d]/45 bg-[#231b26] text-[#f3ece1] hover:border-amber-300/60 hover:bg-[#2d2331] hover:text-white",
  primary:
    "border-amber-300/55 bg-[#3a2815] text-amber-50 hover:border-amber-200/80 hover:bg-[#4b341b] hover:text-white",
  danger: "border-red-400/45 bg-[#38161a] text-red-100 hover:border-red-300/70 hover:bg-[#491c21]",
  sky: "border-cyan-400/40 bg-[#142a34] text-cyan-100 hover:border-cyan-300/65 hover:bg-[#1b3845]",
  warning: "border-amber-400/45 bg-[#342513] text-amber-100 hover:border-amber-300/70 hover:bg-[#453119]",
};

const sizeClasses: Record<UiIconButtonSize, string> = {
  xs: "h-8 w-8 rounded-lg",
  sm: "min-h-11 min-w-11 sm:min-h-9 sm:min-w-9 sm:h-9 sm:w-9 rounded-lg",
  md: cn("min-h-11 min-w-11 h-11 w-11", uiTokens.radius.md),
};

export interface UiIconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  "aria-label": string;
  variant?: UiIconButtonVariant;
  size?: UiIconButtonSize;
  active?: boolean;
  loading?: boolean;
}

export function UiIconButton({
  variant = "ghost",
  size = "md",
  active = false,
  loading = false,
  disabled,
  className,
  children,
  type = "button",
  ...props
}: UiIconButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-pressed={active || undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center border transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-55 touch-manipulation select-none",
        uiTokens.focusRing,
        variantClasses[variant],
        sizeClasses[size],
        active && "border-amber-300/65 bg-[#352618] text-[#fff8ec]",
        className,
      )}
      {...props}
    >
      {loading ? (
        <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3.5" className="opacity-30" />
          <path d="M4 12a8 8 0 0 1 8-8" stroke="currentColor" strokeWidth="3.5" className="opacity-90" />
        </svg>
      ) : (
        children
      )}
    </button>
  );
}

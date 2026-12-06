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
    "border-emerald-400/55 bg-[#1b3a2e] text-[#f3ece1] hover:border-emerald-300/80 hover:bg-[#224839] hover:text-white",
  secondary:
    "border-[#8c6b4d]/38 bg-[#201a24] text-[#f3ece1] hover:border-amber-300/55 hover:bg-[#2a222f] hover:text-white",
  ghost:
    "border-[#f3ece1]/14 bg-[#17141d] text-[#cbbda9] hover:border-[#f3ece1]/28 hover:bg-[#221e2b] hover:text-[#f3ece1]",
  success:
    "border-emerald-400/50 bg-[#143026] text-emerald-100 hover:border-emerald-300/75 hover:bg-[#1a3e31] hover:text-white",
  danger:
    "border-red-400/55 bg-[#461b1f] text-red-100 hover:border-red-300/75 hover:bg-[#592227] hover:text-white",
  warning:
    "border-amber-400/50 bg-[#3a2a14] text-amber-100 hover:border-amber-300/75 hover:bg-[#4b361a] hover:text-amber-50",
  sky:
    "border-cyan-400/45 bg-[#152d38] text-cyan-100 hover:border-cyan-300/70 hover:bg-[#1c3b49] hover:text-white",
  locked:
    "border-[#f3ece1]/18 bg-[#221f27] text-[#cbbda9] hover:bg-[#292530]",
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
        "inline-flex items-center justify-center gap-2 border font-semibold transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.985] disabled:opacity-55 disabled:cursor-not-allowed touch-manipulation select-none",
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

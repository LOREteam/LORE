import React from "react";
import { cn } from "../../lib/cn";
import { uiTokens } from "./tokens";

type UiInputTone = "default" | "success" | "warning" | "danger";

const toneClasses: Record<UiInputTone, string> = {
  default: "border-[#8c6b4d]/45 focus:border-amber-300/70",
  success: "border-emerald-500/40 focus:border-emerald-400/75",
  warning: "border-amber-500/42 focus:border-amber-300/75",
  danger: "border-red-500/48 focus:border-red-400/75",
};

export interface UiInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  tone?: UiInputTone;
  errorText?: string;
  wrapperClassName?: string;
}

export function UiInput({
  tone = "default",
  className,
  wrapperClassName,
  errorText,
  id,
  ...props
}: UiInputProps) {
  const generatedId = React.useId();
  const inputId = id ?? generatedId;
  const errorId = errorText ? `${inputId}-error` : undefined;
  return (
    <div className={cn("flex flex-col gap-1 w-full", wrapperClassName)}>
      <input
        id={inputId}
        aria-invalid={tone === "danger" ? true : undefined}
        aria-describedby={errorId}
        className={cn(
          uiTokens.inputBase,
          uiTokens.radius.md,
          uiTokens.focusRing,
          toneClasses[tone],
          className,
        )}
        {...props}
      />
      {errorText && (
        <span id={errorId} className="text-xs text-red-300 leading-snug px-0.5" role="alert">
          {errorText}
        </span>
      )}
    </div>
  );
}

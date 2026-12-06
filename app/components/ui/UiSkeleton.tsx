import React from "react";
import { cn } from "../../lib/cn";
import { uiTokens } from "./tokens";

type UiSkeletonRounded = "sm" | "md" | "lg" | "full";

const roundedClasses: Record<UiSkeletonRounded, string> = {
  sm: uiTokens.radius.sm,
  md: uiTokens.radius.md,
  lg: uiTokens.radius.lg,
  full: "rounded-full",
};

export interface UiSkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  rounded?: UiSkeletonRounded;
}

export function UiSkeleton({
  rounded = "sm",
  className,
  ...props
}: UiSkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "animate-pulse bg-[#f3ece1]/[0.07]",
        roundedClasses[rounded],
        className,
      )}
      {...props}
    />
  );
}

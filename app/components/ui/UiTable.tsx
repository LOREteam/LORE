import React from "react";
import { cn } from "../../lib/cn";
import { uiTokens } from "./tokens";

type UiTableTone = "violet" | "sky" | "amber";

const frameToneClasses: Record<UiTableTone, string> = {
  violet: "border-[#8c6b4d]/40",
  sky: "border-cyan-400/32",
  amber: "border-amber-400/38",
};

export interface UiTableProps extends React.HTMLAttributes<HTMLDivElement> {
  "aria-label": string;
  tone?: UiTableTone;
  maxHeightClass?: string;
}

export function UiTable({
  tone = "violet",
  maxHeightClass,
  className,
  children,
  ...props
}: UiTableProps) {
  return (
    <div
      role="region"
      tabIndex={0}
      className={cn(
        "ui-table-scroll overflow-x-auto overflow-y-auto border bg-[#171319]",
        uiTokens.radius.md,
        uiTokens.focusRing,
        frameToneClasses[tone],
        maxHeightClass,
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function UiTableHead({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <thead
      className={cn(
        "sticky top-0 z-10 border-b border-[#8c6b4d]/32 bg-[#261e23] text-[13px] font-bold text-[#e7d6be]",
        className,
      )}
      {...props}
    >
      {children}
    </thead>
  );
}

export function UiTableBody({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <tbody className={cn("divide-y divide-[#8c6b4d]/18", className)} {...props}>
      {children}
    </tbody>
  );
}

export interface UiTableRowProps extends React.HTMLAttributes<HTMLTableRowElement> {
  index: number;
  isNew?: boolean;
}

export function UiTableRow({
  index,
  isNew = false,
  className,
  children,
  ...props
}: UiTableRowProps) {
  return (
    <tr
      className={cn(
        "transition-colors hover:bg-amber-400/[0.07]",
        index % 2 === 0 ? "bg-[#1b171f]" : "bg-[#151219]",
        isNew && "animate-row-enter",
        className,
      )}
      {...props}
    >
      {children}
    </tr>
  );
}
